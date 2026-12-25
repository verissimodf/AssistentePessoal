// @ts-check
// Observabilidade operacional LOCAL (Fase 1, item 1.5; decisão F2).
//
// Princípios inegociáveis:
// - Nada sai da máquina: métricas vivem em memória, readiness é lida do SQLite
//   local e a única exposição é rota restrita à sessão administrativa. Não há
//   exportador, telemetria externa nem formato Prometheus neste pacote.
// - Só contadores e durações: nunca conteúdo, corpo, query string, URL com IDs,
//   endereço de e-mail, nome de usuário ou segredo. Rota é o PADRÃO registrado
//   (ex.: /api/memories/:id), ferramenta é o nome do catálogo.
// - Cardinalidade limitada: teto de séries; série nova acima do teto é
//   descartada e contada em `droppedSeries` (descarte visível, nunca silencioso).
// - Coleta fail-open: registrar métrica/log nunca pode quebrar requisição nem
//   ferramenta — toda a coleta é envolvida em try/catch interno.
// - Janela em buckets de 1 minuto esparsos, retenção de 24 h; snapshots de
//   1 h e 24 h são calculados dos mesmos buckets.
import { randomUUID } from "node:crypto";

export const METRIC_LIMITS = Object.freeze({
  maxSeries: 512,
  bucketMs: 60_000,
  retentionBuckets: 1440, // 24 h
  // Tetos acima de 10 s: etapas de voz (cold-start de TTS ~40 s) precisam de p95 útil.
  histogramBoundsMs: [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000],
});

const ROUTE_NAME_RE = /^[A-Z]{3,7} \/api\/[a-zA-Z0-9\-_/:]+$/;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
/** Etapas de voz medidas (Fase 1, item 1.7): allowlist fechada, sem conteúdo. */
export const VOICE_STAGES = Object.freeze([
  "stt_validate",
  "stt_service",
  "stt_total",
  "generation",
  "tts_queue",
  "tts_synth",
  "tts_total",
  "turn_first_audio",
]);
const PROVIDER_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const SENSITIVE_KEY_RE =
  /key|token|password|secret|cookie|authorization|credential|body|content|prompt|email|address/i;

/**
 * @typedef {{ count: number, errors: number, unknown: number, sumMs: number,
 *   maxMs: number, hist: number[] }} Bucket
 * @typedef {{ kind: string, name: string, buckets: Map<number, Bucket> }} Series
 */

const emptyBucket = () => ({
  count: 0,
  errors: 0,
  unknown: 0,
  sumMs: 0,
  maxMs: 0,
  hist: new Array(METRIC_LIMITS.histogramBoundsMs.length + 1).fill(0),
});

/**
 * Coletor de métricas em memória. Relógio injetável para teste determinístico.
 * @param {{ now?: () => number, maxSeries?: number }} [opts]
 */
export function createMetrics({
  now = () => Date.now(),
  maxSeries = METRIC_LIMITS.maxSeries,
} = {}) {
  /** @type {Map<string, Series>} */
  const series = new Map();
  const startedAt = now();
  let droppedSeries = 0;
  let droppedInvalid = 0;

  const bucketIndex = (t) => Math.floor(t / METRIC_LIMITS.bucketMs);

  function prune(s, currentBucket) {
    const floor = currentBucket - METRIC_LIMITS.retentionBuckets + 1;
    for (const idx of s.buckets.keys()) if (idx < floor) s.buckets.delete(idx);
  }

  /**
   * @param {string} kind "route" | "tool" | "voice"
   * @param {string} name padrão de rota (com método) ou nome da ferramenta
   * @param {{ durationMs: number, error?: boolean, unknown?: boolean }} sample
   */
  function record(kind, name, { durationMs, error = false, unknown = false }) {
    try {
      const valid =
        (kind === "route" && ROUTE_NAME_RE.test(name)) ||
        (kind === "tool" && TOOL_NAME_RE.test(name)) ||
        (kind === "voice" && VOICE_STAGES.includes(name));
      if (!valid || !Number.isFinite(durationMs) || durationMs < 0) {
        droppedInvalid += 1;
        return;
      }
      const key = `${kind}\n${name}`;
      let s = series.get(key);
      if (!s) {
        if (series.size >= maxSeries) {
          droppedSeries += 1;
          return;
        }
        s = { kind, name, buckets: new Map() };
        series.set(key, s);
      }
      const idx = bucketIndex(now());
      prune(s, idx);
      let b = s.buckets.get(idx);
      if (!b) {
        b = emptyBucket();
        s.buckets.set(idx, b);
      }
      const ms = Math.min(durationMs, 3_600_000);
      b.count += 1;
      if (error) b.errors += 1;
      if (unknown) b.unknown += 1;
      b.sumMs += ms;
      if (ms > b.maxMs) b.maxMs = ms;
      const bounds = METRIC_LIMITS.histogramBoundsMs;
      let h = bounds.findIndex((bound) => ms <= bound);
      if (h === -1) h = bounds.length;
      b.hist[h] += 1;
    } catch {
      // Fail-open: métrica jamais derruba o caminho medido.
    }
  }

  /** @param {Bucket} agg */
  function summarize(agg) {
    const bounds = METRIC_LIMITS.histogramBoundsMs;
    let p95Ms = null;
    if (agg.count > 0) {
      const target = Math.ceil(agg.count * 0.95);
      let seen = 0;
      for (let i = 0; i < agg.hist.length; i += 1) {
        seen += agg.hist[i];
        if (seen >= target) {
          // Aproximação por histograma: teto do bucket (último = max observado).
          p95Ms = i < bounds.length ? bounds[i] : Math.round(agg.maxMs);
          break;
        }
      }
    }
    return {
      count: agg.count,
      errors: agg.errors,
      errorRate: agg.count ? Number((agg.errors / agg.count).toFixed(4)) : 0,
      unknown: agg.unknown,
      avgMs: agg.count ? Math.round(agg.sumMs / agg.count) : 0,
      p95Ms,
      maxMs: Math.round(agg.maxMs),
    };
  }

  /**
   * Snapshot agregado da janela (minutos). Listas ordenadas para responder
   * "o que está lento" (p95) e "o que está falhando" (erros) sem ler log.
   * @param {number} [windowMinutes]
   */
  function snapshot(windowMinutes = 60) {
    const minutes = [60, 1440].includes(windowMinutes) ? windowMinutes : 60;
    const current = bucketIndex(now());
    const floor = current - minutes + 1;
    /** @type {Array<Record<string, unknown>>} */
    const routes = [];
    /** @type {Array<Record<string, unknown>>} */
    const tools = [];
    const voice = [];
    const totals = {
      routes: { count: 0, errors: 0, unknown: 0 },
      tools: { count: 0, errors: 0, unknown: 0 },
      voice: { count: 0, errors: 0, unknown: 0 },
    };
    for (const s of series.values()) {
      prune(s, current);
      const agg = emptyBucket();
      for (const [idx, b] of s.buckets) {
        if (idx < floor) continue;
        agg.count += b.count;
        agg.errors += b.errors;
        agg.unknown += b.unknown;
        agg.sumMs += b.sumMs;
        if (b.maxMs > agg.maxMs) agg.maxMs = b.maxMs;
        for (let i = 0; i < agg.hist.length; i += 1) agg.hist[i] += b.hist[i];
      }
      if (!agg.count) continue;
      const row = { name: s.name, ...summarize(agg) };
      if (s.kind === "route") {
        routes.push(row);
        totals.routes.count += agg.count;
        totals.routes.errors += agg.errors;
        totals.routes.unknown += agg.unknown;
      } else if (s.kind === "voice") {
        voice.push(row);
        totals.voice.count += agg.count;
        totals.voice.errors += agg.errors;
        totals.voice.unknown += agg.unknown;
      } else {
        tools.push(row);
        totals.tools.count += agg.count;
        totals.tools.errors += agg.errors;
        totals.tools.unknown += agg.unknown;
      }
    }
    const byP95 = (a, b) => Number(b.p95Ms ?? 0) - Number(a.p95Ms ?? 0);
    const byErrors = (a, b) => Number(b.errors) - Number(a.errors) || byP95(a, b);
    return {
      generatedAt: new Date(now()).toISOString(),
      uptimeSeconds: Math.max(0, Math.round((now() - startedAt) / 1000)),
      windowMinutes: minutes,
      totals: {
        routes: {
          ...totals.routes,
          errorRate: totals.routes.count
            ? Number((totals.routes.errors / totals.routes.count).toFixed(4))
            : 0,
        },
        tools: {
          ...totals.tools,
          errorRate: totals.tools.count
            ? Number((totals.tools.errors / totals.tools.count).toFixed(4))
            : 0,
        },
        voice: {
          ...totals.voice,
          errorRate: totals.voice.count
            ? Number((totals.voice.errors / totals.voice.count).toFixed(4))
            : 0,
        },
      },
      // Ordem canônica das etapas (não por p95): leitura do funil de voz.
      voiceStages: VOICE_STAGES.map((name) => voice.find((r) => r.name === name)).filter(Boolean),
      slowestRoutes: [...routes].sort(byP95).slice(0, 10),
      errorRoutes: routes
        .filter((r) => Number(r.errors) > 0)
        .sort(byErrors)
        .slice(0, 10),
      slowestTools: [...tools].sort(byP95).slice(0, 10),
      errorTools: tools
        .filter((t) => Number(t.errors) > 0 || Number(t.unknown) > 0)
        .sort(byErrors)
        .slice(0, 10),
      seriesCount: series.size,
      maxSeries,
      droppedSeries,
      droppedInvalid,
    };
  }

  return { record, snapshot };
}

/** Coletor singleton do processo (reinicia com o serviço; nada é persistido). */
export const metrics = createMetrics();

/** @param {{ method: string, pattern: string, status: number, durationMs: number }} s */
export function recordRouteMetric({ method, pattern, status, durationMs }) {
  // Health é sondada em loop pelo painel/proxy: contar só poluiria as listas.
  if (pattern === "/api/health") return;
  metrics.record("route", `${method} ${pattern}`, {
    durationMs,
    error: status >= 500,
    unknown: status === 429,
  });
}

/** @param {{ name: string, outcome: string, durationMs: number }} s */
export function recordToolMetric({ name, outcome, durationMs }) {
  metrics.record("tool", name, {
    durationMs,
    error: outcome === "error" || outcome === "denied",
    unknown: outcome === "unknown",
  });
}

/**
 * Amostra de etapa de voz (item 1.7): só nome da etapa (allowlist), duração e
 * erro. Nunca transcrição, áudio, texto ou ID de turno/usuário. Fail-open.
 * @param {string} stage
 * @param {{ durationMs?: number, error?: boolean }} [sample]
 */
export function recordVoiceMetric(stage, { durationMs, error = false } = {}) {
  try {
    metrics.record("voice", stage, { durationMs: durationMs ?? Number.NaN, error });
  } catch {
    // Fail-open: medir nunca quebra a voz.
  }
}

/** ID de correlação curto para amarrar log estruturado de uma requisição/ferramenta. */
export function newCorrelationId() {
  return randomUUID().slice(0, 8);
}

/**
 * Log estruturado (uma linha JSON) sem conteúdo: só campos primitivos de
 * chaves conhecidas/seguras, strings truncadas, chaves sensíveis removidas.
 * Fail-open como o resto da coleta.
 * @param {string} level
 * @param {string} event
 * @param {Record<string, unknown>} [fields]
 * @param {{ log: Function, warn: Function, error: Function }} [sink]
 */
export function structuredLog(level, event, fields = {}, sink = console) {
  try {
    /** @type {Record<string, unknown>} */
    const safe = {};
    for (const [k, v] of Object.entries(fields || {})) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k) || SENSITIVE_KEY_RE.test(k)) continue;
      if (typeof v === "string") safe[k] = v.slice(0, 120);
      else if (typeof v === "number" && Number.isFinite(v)) safe[k] = v;
      else if (typeof v === "boolean" || v === null) safe[k] = v;
    }
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event: String(event).slice(0, 64),
      ...safe,
    });
    if (level === "error") sink.error(line);
    else if (level === "warn") sink.warn(line);
    else sink.log(line);
  } catch {
    // Log nunca quebra o caminho logado.
  }
}

// ---------- readiness ----------

const ageSeconds = (iso, nowMs) => {
  const t = Date.parse(String(iso || ""));
  return Number.isFinite(t) ? Math.max(0, Math.round((nowMs - t) / 1000)) : null;
};

/**
 * Readiness detalhada (sessão administrativa): banco, filas do dono,
 * provedores configurados e arquivo de e-mail do dono — só estados e
 * contagens, nenhum conteúdo/segredo/endereço. Seção que falha vira
 * `status: "error"` e degrada o conjunto, sem derrubar a leitura.
 * @param {{ db: any, adminId: string, now?: () => number,
 *   providers?: Record<string, any>, schemaExpected?: number|null,
 *   uptimeSeconds?: number }} args
 */
export function collectReadiness({
  db,
  adminId,
  now = () => Date.now(),
  providers = {},
  schemaExpected = null,
  uptimeSeconds = Math.round(process.uptime()),
}) {
  const nowMs = now();
  /** @type {string[]} */
  const attention = [];

  let database;
  try {
    db.prepare("SELECT 1 AS ok").get();
    const schema = Number(db.prepare("PRAGMA user_version").get().user_version);
    const schemaOk = schemaExpected === null || schema === schemaExpected;
    if (!schemaOk) attention.push("schema_divergente");
    database = { status: schemaOk ? "ok" : "degraded", schema, schemaExpected };
  } catch {
    database = { status: "error", schema: null, schemaExpected };
    attention.push("banco_indisponivel");
  }

  let queues;
  try {
    const jobRows = db
      .prepare(
        `SELECT j.status AS status, COUNT(*) AS n, MIN(j.created_at) AS oldest
           FROM durable_jobs j
           JOIN ownership o ON o.resource_type = 'job' AND o.resource_id = j.id
          WHERE o.owner_admin_id = ?
          GROUP BY j.status`,
      )
      .all(adminId);
    const jobs = { queued: 0, running: 0, awaitingApproval: 0, needsReconciliation: 0, failed: 0 };
    let oldestQueuedAt = null;
    for (const r of jobRows) {
      if (r.status === "queued") {
        jobs.queued = r.n;
        oldestQueuedAt = r.oldest;
      } else if (r.status === "running") jobs.running = r.n;
      else if (r.status === "awaiting_approval") jobs.awaitingApproval = r.n;
      else if (r.status === "needs_reconciliation") jobs.needsReconciliation = r.n;
      else if (r.status === "failed") jobs.failed = r.n;
    }
    const approvalRows = db
      .prepare(
        `SELECT a.status AS status, COUNT(*) AS n, MIN(a.created_at) AS oldest
           FROM approvals a
           JOIN ownership o ON o.resource_type = 'approval' AND o.resource_id = a.id
          WHERE o.owner_admin_id = ?
          GROUP BY a.status`,
      )
      .all(adminId);
    let approvalsPending = 0;
    let oldestPendingAt = null;
    for (const r of approvalRows) {
      if (r.status === "pending") {
        approvalsPending = r.n;
        oldestPendingAt = r.oldest;
      }
    }
    const oldestQueuedAgeSeconds = ageSeconds(oldestQueuedAt, nowMs);
    if (jobs.needsReconciliation > 0) attention.push("jobs_needs_reconciliation");
    if (oldestQueuedAgeSeconds !== null && oldestQueuedAgeSeconds > 900)
      attention.push("fila_jobs_parada");
    queues = {
      status: jobs.needsReconciliation > 0 ? "degraded" : "ok",
      jobs: { ...jobs, oldestQueuedAgeSeconds },
      approvals: {
        pending: approvalsPending,
        oldestPendingAgeSeconds: ageSeconds(oldestPendingAt, nowMs),
      },
      unknown: jobs.needsReconciliation,
    };
  } catch {
    queues = { status: "error", jobs: null, approvals: null, unknown: 0 };
    attention.push("filas_indisponiveis");
  }

  const providerList = [];
  for (const [id, cfg] of Object.entries(providers || {})) {
    if (!PROVIDER_ID_RE.test(id) || !cfg || typeof cfg !== "object") continue;
    providerList.push({
      id,
      enabled: !!cfg.enabled,
      configured: !!cfg.hasKey || (typeof cfg.model === "string" && cfg.model.length > 0),
      hasKey: !!cfg.hasKey,
      model: typeof cfg.model === "string" ? cfg.model.slice(0, 64) : null,
    });
  }
  providerList.sort((a, b) => a.id.localeCompare(b.id));

  let mailArchive;
  try {
    const accounts = db
      .prepare(
        `SELECT provider, connection_state AS state, enabled, COUNT(*) AS n,
                MAX(last_sync_at) AS lastSyncAt
           FROM mail_accounts WHERE owner_admin_id = ?
          GROUP BY provider, connection_state, enabled`,
      )
      .all(adminId);
    const syncJobs = db
      .prepare(
        `SELECT s.state AS state, COUNT(*) AS n
           FROM mail_sync_jobs s
           JOIN mail_accounts a ON a.id = s.account_id
          WHERE a.owner_admin_id = ? AND s.state IN ('running','paused','paused_budget','error')
          GROUP BY s.state`,
      )
      .all(adminId);
    const outgoingUnknown = Number(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM mail_outgoing WHERE owner_admin_id = ? AND state = 'unknown'",
        )
        .get(adminId).n,
    );
    const byState = { connected: 0, reconnect: 0, disabled: 0, error: 0 };
    let total = 0;
    let lastSyncAt = null;
    for (const r of accounts) {
      total += r.n;
      if (r.state in byState) byState[/** @type {keyof typeof byState} */ (r.state)] += r.n;
      if (r.lastSyncAt && (!lastSyncAt || r.lastSyncAt > lastSyncAt)) lastSyncAt = r.lastSyncAt;
    }
    const sync = { running: 0, paused: 0, pausedBudget: 0, error: 0 };
    for (const r of syncJobs) {
      if (r.state === "running") sync.running = r.n;
      else if (r.state === "paused") sync.paused = r.n;
      else if (r.state === "paused_budget") sync.pausedBudget = r.n;
      else if (r.state === "error") sync.error = r.n;
    }
    if (byState.reconnect > 0 || byState.error > 0 || sync.error > 0)
      attention.push("email_arquivo_atencao");
    if (outgoingUnknown > 0) attention.push("email_envio_unknown");
    mailArchive = {
      status:
        byState.reconnect > 0 || byState.error > 0 || sync.error > 0 || outgoingUnknown > 0
          ? "degraded"
          : "ok",
      accounts: total,
      byState,
      sync,
      outgoingUnknown,
      lastSyncAgeSeconds: ageSeconds(lastSyncAt, nowMs),
    };
  } catch {
    mailArchive = {
      status: "error",
      accounts: 0,
      byState: null,
      sync: null,
      outgoingUnknown: 0,
      lastSyncAgeSeconds: null,
    };
    attention.push("email_arquivo_indisponivel");
  }

  const down = database.status === "error";
  return {
    generatedAt: new Date(nowMs).toISOString(),
    ready: !down,
    status: down ? "down" : attention.length ? "degraded" : "ok",
    attention,
    uptimeSeconds,
    database,
    queues,
    providers: providerList,
    mailArchive,
  };
}
