import { initTelemetry, shutdownTelemetry } from "./telemetry.js";
import { registerKnowledgeGraphRoutes } from "./routes/knowledge-graph.js";
import { registerHarnessRoutes } from "./routes/harness.js";
import { registerCoreRoutes } from "./routes/core.js";
import { registerMediaRoutes } from "./routes/media.js";
import { registerSocialRoutes } from "./routes/social.js";
import { registerEngineeringRoutes } from "./routes/engineering.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerSettingsChatRoutes } from "./routes/settings-chat.js";
import { registerContentRoutes } from "./routes/content.js";
import { registerSkillsBotsRoutes } from "./routes/skills-bots.js";
import { registerWorkforceRoutes } from "./routes/workforce.js";
import { registerKhRoutes } from "./routes/kh.js";
import { registerWorkflowsPoliciesRoutes } from "./routes/workflows-policies.js";
import { registerComputerRoutes } from "./routes/computer.js";
import { registerMultimodalRoutes } from "./routes/multimodal.js";
import { registerProactiveRoutes } from "./routes/proactive.js";
import { registerIntegrationsRoutes } from "./routes/integrations.js";
import { registerResearchLearnRoutes } from "./routes/research-learn.js";
import { registerAdminVoiceRoutes } from "./routes/admin-voice.js";
import { registerMailRoutes } from "./routes/mail.js";
import { registerAgentmailRoutes } from "./routes/agentmail.js";
import { registerCostRoutes } from "./routes/cost.js";
import { registerOpenfilmRoutes } from "./routes/openfilm.js";
import { registerMcpClientRoutes } from "./routes/mcp-client.js";
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { promises as dnsPromises } from "node:dns";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { db, auth, audit, DATA_DIR } from "./db.js";
import { runAuditRetention } from "./audit-retention.js";
import { AuthError, can, isVerifiedAdmin } from "./auth.js";
import { createRateLimiter, limitsFromEnv, routeClass } from "./rate-limit.js";
import {
  SESSION_COOKIE,
  cookieBootWarning,
  cookieConfigFromEnv,
  sessionCookieHeader,
} from "./session-cookie.js";
import { getSettings } from "./settings.js";
import { runAgent } from "./llm.js";
import { cleanupCrawls, recoverCrawls } from "./crawler.js";
import { recoverTutorialJobs } from "./tutorials.js";
import { recoverStudioJobs } from "./studio.js";
import { recoverVideoJobs } from "./studio-video.js";
import { startScheduler, triggerByText } from "./bots.js";
import { recoverWorkforceRuns } from "./workforce.js";
import { recoverKhJobs } from "./knowledge.js";
import { recoverWfRuns, tickWfRuns } from "./workflow.js";
import { tickCiSessions, registerCiWorkflowNodes } from "./computer.js";
import { recoverMmTurns, tickMmSessions } from "./multimodal.js";
import { tickProactive, recoverProactive, registerWorkflowEventSink } from "./proactive.js";
import { forwardIntegrationEvents } from "./integrations.js";
import { startTelegramPolling, sendMessage, describeSend, sendFingerprint } from "./comms.js";
import { setMailTransport } from "./mail-service.js";
import { startMailArchivePolling } from "./mail-archive-service.js";
import { setDraftStore } from "./mail-drafts.js";
import { APP_VERSION, GIT_COMMIT } from "./build-info.js";
import { newCorrelationId, recordRouteMetric, structuredLog } from "./observability.js";

// Identidade da ÁRVORE construída (injetada no build por `scripts/write-build-info.mjs`).
// `APP_VERSION` é o manifesto do repositório; o commit vem SÓ do `--build-arg GIT_SHA` e pode
// ser `unknown` — nunca é inferido do branch atual, que não corresponde necessariamente à imagem.
const VERSION = APP_VERSION;
const BUILD_COMMIT = GIT_COMMIT;
// Jobs de tutorial interrompidos por restart não ficam "processing" para sempre.
recoverTutorialJobs();
// Jobs do Estúdio seguem a mesma regra: nenhum "processing" eterno e fila retomada.
recoverStudioJobs();
// Vídeo é reconciliado em segundo plano: um worker fora do ar não pode atrasar o boot.
setImmediate(() => {
  recoverVideoJobs().catch(() => {});
});
const COOKIE = SESSION_COOKIE;
// Item 0.6 (D5): modo auto por padrão — Secure no HTTPS efetivo (socket TLS ou
// X-Forwarded-Proto de proxy confiável), sem Secure no HTTP deliberado da LAN/tailnet.
// JARVIS_COOKIE_SECURE=1/0 força ligado/desligado. Ver server/session-cookie.js.
const COOKIE_CONFIG = cookieConfigFromEnv();
// F-004: teto de ingress por credencial. Fica aqui (e não em cada rota) para que uma rota nova
// nasça limitada. `0` em JARVIS_RATE_LIMIT_DEFAULT/LLM desliga a classe — útil quando um proxy
// externo já aplica o limite.
const RATE_LIMITER = createRateLimiter({ limits: limitsFromEnv(process.env) });
const MAX_BODY = 1_000_000;
const MAX_UPLOAD = Number(process.env.JARVIS_MAX_UPLOAD) || 25_000_000;

/** Parse multipart enforcing the limit on bytes actually read (Content-Length may be absent/chunked). */
async function readLimitedForm(req, url, max) {
  let n = 0,
    over = false;
  const stream = new ReadableStream({
    start(c) {
      req.on("data", (chunk) => {
        n += chunk.length;
        if (n > max) {
          if (!over) {
            over = true;
            c.error(new AuthError(413, "payload_too_large"));
          }
          return;
        }
        c.enqueue(chunk);
      });
      req.on("end", () => {
        if (!over) c.close();
      });
      req.on("error", (e) => {
        if (!over) c.error(e);
      });
    },
  });
  const headers = Object.fromEntries(
    Object.entries(req.headers).filter(
      ([k]) => !["content-length", "transfer-encoding"].includes(k),
    ),
  );
  try {
    return await new Request(url, {
      method: req.method,
      headers,
      body: stream,
      duplex: "half",
    }).formData();
  } catch (e) {
    if (over) throw new AuthError(413, "payload_too_large");
    throw new AuthError(400, "invalid_form");
  }
}
const normalizeOrigin = (s) =>
  typeof s === "string"
    ? s
        .trim()
        .replace(/^["']|["']$/g, "")
        .replace(/\/+$/, "")
    : "";
const EXTRA_ORIGINS = (process.env.JARVIS_ALLOWED_ORIGINS || "")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);
// Preview hosts (Lovable) are a development convenience: any tenant of that origin could
// reach a local service. In production they are refused unless explicitly opted in.
const ALLOW_PREVIEW_ORIGINS =
  process.env.NODE_ENV !== "production" || process.env.JARVIS_ALLOW_LOVABLE_ORIGINS === "1";

export const originTrusted = (
  o,
  { allowPreview = ALLOW_PREVIEW_ORIGINS, extra = EXTRA_ORIGINS } = {},
) => {
  const norm = normalizeOrigin(o);
  return (
    !norm ||
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(norm) ||
    (allowPreview && /^https:\/\/[a-z0-9-]+\.(lovable\.app|lovableproject\.com)$/.test(norm)) ||
    extra.includes(norm)
  );
};
const trusted = (o) => originTrusted(o);
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function headers(origin, type, extra = {}) {
  return {
    "content-type": type,
    ...(origin
      ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" }
      : {}),
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-jarvis-csrf,authorization",
    "access-control-allow-private-network": "true",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    vary: "origin",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    ...extra,
  };
}
function send(res, status, body, origin, type = "application/json", extra) {
  res.writeHead(status, headers(origin, type, extra));
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
const cookieHeader = (sid, maxAge, req) => sessionCookieHeader(sid, maxAge, req, COOKIE_CONFIG);
const readCookie = (req) =>
  (req.headers.cookie || "")
    .split(/;\s*/)
    .map((c) => c.split("="))
    .find(([k]) => k === COOKIE)?.[1] || null;
const eq = (a, b) => {
  const x = Buffer.from(String(a || "")),
    y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

async function readJson(req) {
  let raw = "";
  for await (const c of req) {
    raw += c;
    if (raw.length > MAX_BODY) throw new AuthError(413, "payload_too_large");
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new AuthError(400, "invalid_json");
  }
}

/** Corpo BRUTO (Buffer) para rotas com verificação de assinatura (webhook Svix): re-serializar
 *  o JSON mudaria os bytes e quebraria o HMAC — o envelope é assinado sobre os bytes originais. */
async function readRawLimited(req, max) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > max) {
      if (chunks.length) chunks.length = 0;
      throw new AuthError(413, "payload_too_large");
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// ---------- routing ----------
// access: "public" | "session" (human admin only) | <scope string>
// opts.raw: a rota recebe o corpo bruto em `rawBody` (assinatura Svix) em vez do JSON parseado.
const routes = [];
const route = (method, pattern, access, fn, opts = {}) =>
  routes.push({
    method,
    pattern,
    access,
    raw: !!opts.raw,
    re: new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`),
    fn,
  });
export const routeTable = () =>
  routes.map(({ method, pattern, access }) => ({ method, pattern, access }));

// Helpers compartilhados com os módulos de rota (server/routes/*.js), extraídos no
// Pacote B da Fase 1 (item 1.2). O choke point de auth/CSRF/escopos/rate-limit
// continua sendo este arquivo: os módulos só registram rotas via `route`.
const me = (p) => p?.adminId || null;
const notFound = () => {
  throw new AuthError(404, "not_found");
};
const numParam = (v) => (v === null || v === "" ? undefined : Number(v));
const routeCtx = {
  me,
  notFound,
  numParam,
  trusted,
  cookieHeader,
  readCookie,
  VERSION,
  BUILD_COMMIT,
};
registerCoreRoutes(route, routeCtx);
registerMediaRoutes(route, routeCtx);
registerSocialRoutes(route, routeCtx);
registerEngineeringRoutes(route, routeCtx);
registerAuthRoutes(route, routeCtx);
registerSettingsChatRoutes(route, routeCtx);
registerContentRoutes(route, routeCtx);
registerSkillsBotsRoutes(route, routeCtx);
registerWorkforceRoutes(route, routeCtx);
registerKhRoutes(route, routeCtx);

// ---------- Knowledge Graph & Relationship Matrix (Fase 2/3 — modular router) ----------
registerKnowledgeGraphRoutes(route, { me, AuthError });
registerHarnessRoutes(route, { me, AuthError });
registerWorkflowsPoliciesRoutes(route, routeCtx);
registerComputerRoutes(route, routeCtx);
registerMultimodalRoutes(route, routeCtx);
registerProactiveRoutes(route, routeCtx);
registerIntegrationsRoutes(route, routeCtx);
registerResearchLearnRoutes(route, routeCtx);
registerAdminVoiceRoutes(route, routeCtx);
registerMailRoutes(route, routeCtx);
registerAgentmailRoutes(route, routeCtx);
registerCostRoutes(route, routeCtx);
registerOpenfilmRoutes(route, routeCtx);
registerMcpClientRoutes(route, routeCtx);

// ---------- authentication + authorization (single choke point) ----------
function authenticate(req) {
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
  if (bearer) return { principal: auth.validateServiceToken(bearer), via: "token" };
  return { principal: auth.validateSession(readCookie(req)), via: "cookie" };
}

export function createApp(opts = {}) {
  setMailTransport(opts.mailTransport); // default: the mock placeholder transport
  setDraftStore(opts.draftStore);

  // Ingresso: por padrão o serviço escuta no IP do próprio container na rede Docker
  // compartilhada, então QUALQUER container vizinho alcança a API. Quando a allowlist é
  // configurada (JARVIS_TRUSTED_PEERS / JARVIS_TRUSTED_PEER_HOSTS), só o proxy e o host
  // passam; o resto recebe 403 antes de qualquer autenticação.
  const OWN_IPS = new Set(
    Object.values(networkInterfaces())
      .flat()
      .filter(Boolean)
      .map((i) => String(i.address).replace(/^::ffff:/, "")),
  );
  const EXPLICIT_PEERS = new Set(
    (process.env.JARVIS_TRUSTED_PEERS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const PEER_HOSTS = (process.env.JARVIS_TRUSTED_PEER_HOSTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const PEER_ENFORCED = EXPLICIT_PEERS.size > 0 || PEER_HOSTS.length > 0;
  let peerHostIps = new Set();
  let peerHostAt = 0;
  async function peerAllowed(raw) {
    if (!PEER_ENFORCED) return true;
    const ip = String(raw || "").replace(/^::ffff:/, "");
    if (!ip || ip === "127.0.0.1" || ip === "::1" || OWN_IPS.has(ip)) return true;
    if (EXPLICIT_PEERS.has(ip)) return true;
    if (PEER_HOSTS.length) {
      if (Date.now() - peerHostAt > 30_000) {
        peerHostAt = Date.now();
        const found = new Set();
        await Promise.all(
          PEER_HOSTS.map(async (h) => {
            try {
              (await dnsPromises.resolve4(h)).forEach((x) => found.add(x));
            } catch {}
          }),
        );
        if (found.size) peerHostIps = found; // mantém o último conjunto válido
      }
      if (peerHostIps.has(ip)) return true;
    }
    return false;
  }
  const peerDenied = new Map();
  function notePeerDenied(ip) {
    const now = Date.now();
    const prev = peerDenied.get(ip);
    if (prev && now - prev.at < 60_000) {
      prev.n += 1;
      return;
    }
    audit("http.peer_denied", { ip: String(ip || "?"), suppressed: prev ? prev.n : 0 });
    if (!peerDenied.has(ip) && peerDenied.size >= 256)
      peerDenied.delete(peerDenied.keys().next().value);
    peerDenied.set(ip, { at: now, n: 0 });
  }

  const srv = createServer(async (req, res) => {
    // Pacote D (1.5): métrica + correlação no choke point único. Só padrão de
    // rota/método/status/duração — nunca URL, query, corpo ou cabeçalhos.
    // Coleta fail-open (server/observability.js): medir não quebra a requisição.
    const startedAt = performance.now();
    const correlationId = newCorrelationId();
    let matchedPattern = null;
    let statusCode = 0;
    const origWriteHead = res.writeHead.bind(res);
    res.writeHead = (code, ...rest) => {
      statusCode = code;
      return origWriteHead(code, ...rest);
    };
    res.setHeader("x-correlation-id", correlationId);
    res.once("finish", () => {
      const durationMs = performance.now() - startedAt;
      if (matchedPattern)
        recordRouteMetric({
          method: req.method,
          pattern: matchedPattern,
          status: statusCode,
          durationMs,
        });
      if (statusCode >= 500 || durationMs > 2000)
        structuredLog(statusCode >= 500 ? "error" : "warn", "http.request", {
          correlationId,
          method: req.method,
          pattern: matchedPattern || "unmatched",
          status: statusCode,
          durationMs: Math.round(durationMs),
        });
    });
    const origin = req.headers.origin;
    if (!(await peerAllowed(req.socket.remoteAddress))) {
      notePeerDenied(req.socket.remoteAddress);
      return send(res, 403, { error: "peer_not_allowed" }, undefined);
    }
    if (!trusted(origin)) return send(res, 403, { error: "origin_not_allowed" }, undefined);
    if (req.method === "OPTIONS") return send(res, 204, "", origin, "text/plain");
    const url = new URL(req.url, "http://127.0.0.1");
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (r) matchedPattern = r.pattern;
    if (!r) return send(res, 404, { error: "not_found" }, origin);
    try {
      let principal = null;
      if (r.access !== "public") {
        const a = authenticate(req);
        principal = a.principal;
        if (!principal) return send(res, 401, { error: "unauthenticated" }, origin);
        // CSRF: cookie sessions must echo the session-bound token on every state change.
        if (
          a.via === "cookie" &&
          MUTATING.has(req.method) &&
          !eq(req.headers["x-jarvis-csrf"], principal.csrf)
        ) {
          audit("authz.csrf_rejected", { route: r.pattern });
          return send(res, 403, { error: "csrf" }, origin);
        }
        const ok = r.access === "session" ? isVerifiedAdmin(principal) : can(principal, r.access);
        if (!ok) {
          audit("authz.denied", { route: r.pattern, need: r.access, principal: principal.type });
          return send(res, 403, { error: "forbidden", need: r.access }, origin);
        }
        // F-004: teto por credencial, depois da autorização — nunca é a única barreira de um
        // recurso, e rotas públicas (health/login) ficam fora. A chave é a credencial, não o IP:
        // um token comprometido não penaliza o admin nem outro dispositivo do mesmo NAT.
        const cls = routeClass(url.pathname);
        const limit = RATE_LIMITER.hit(principal.sessionHash ?? principal.tokenId ?? "anon", cls);
        if (!limit.allowed) {
          audit("http.rate_limited", { route: r.pattern, class: cls });
          res.setHeader("retry-after", String(limit.retryAfter));
          return send(
            res,
            429,
            { error: "rate_limited", retryAfter: limit.retryAfter, class: cls },
            origin,
          );
        }
      } else {
        // Rotas públicas não têm credencial, então o teto é por IP de origem. Sem isto, um
        // anônimo pode inundar /api/auth/login, /api/auth/setup e os webhooks — e cada
        // rejeição de webhook grava auditoria (append-only), crescendo o SQLite sem limite.
        const ip = req.socket.remoteAddress || "anon";
        const limit = RATE_LIMITER.hit(ip, "public");
        if (!limit.allowed) {
          audit("http.rate_limited", { route: r.pattern, class: "public" });
          res.setHeader("retry-after", String(limit.retryAfter));
          return send(
            res,
            429,
            { error: "rate_limited", retryAfter: limit.retryAfter, class: "public" },
            origin,
          );
        }
      }
      const ct = req.headers["content-type"] || "";
      let body = {},
        form = null,
        rawBody = null;
      if (ct.includes("multipart/form-data")) {
        if (Number(req.headers["content-length"] || 0) > MAX_UPLOAD)
          throw new AuthError(413, "payload_too_large");
        form = await readLimitedForm(req, url, MAX_UPLOAD);
      } else if (r.raw && req.method !== "GET" && req.method !== "DELETE") {
        if (Number(req.headers["content-length"] || 0) > MAX_BODY)
          throw new AuthError(413, "payload_too_large");
        rawBody = await readRawLimited(req, MAX_BODY);
      } else if (req.method !== "GET" && req.method !== "DELETE") body = await readJson(req);
      const m = url.pathname.match(r.re);
      const out = await r.fn({
        params: m.groups || {},
        query: url.searchParams,
        body,
        form,
        rawBody,
        principal,
        req,
        res,
      });
      if (out?.__stream) return; // resposta já concluída pelo handler (NDJSON de progresso)
      const extra = res.setCookie ? { "set-cookie": res.setCookie } : undefined;
      if (out?.__redirect) {
        res.writeHead(303, {
          location: out.__redirect,
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        });
        return res.end();
      }
      if (out?.__raw) return send(res, 200, out.__raw, origin, out.__type, extra);
      if (out?.__status)
        return send(
          res,
          out.__status,
          { ...out, __status: undefined },
          origin,
          "application/json",
          extra,
        );
      return send(res, 200, out ?? { ok: true }, origin, "application/json", extra);
    } catch (e) {
      if (
        e instanceof AuthError ||
        (e && typeof e.status === "number" && typeof e.code === "string")
      ) {
        if (e.status === 413) {
          res.setHeader("connection", "close"); // unread body: never reuse this socket
          try {
            req.resume();
          } catch {}
        }
        const extra = e.retryAfter ? { "retry-after": String(e.retryAfter) } : undefined;
        return send(
          res,
          e.status,
          {
            error: e.code,
            ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}),
            // P2-A: estado recuperável (ex.: `warming_up`) para o cliente orientar o usuário.
            ...(e.state ? { state: e.state } : {}),
          },
          origin,
          "application/json",
          extra,
        );
      }
      // Log estruturado sem conteúdo: padrão da rota (não a URL com IDs) e só a
      // classe do erro — mensagem pode conter dado do usuário/provedor.
      structuredLog("error", "http.internal_error", {
        correlationId,
        method: req.method,
        pattern: r.pattern,
        errorName: e?.name || "Error",
      });
      return send(res, 500, { error: "internal_error" }, origin);
    }
  });
  srv.keepAliveTimeout = 60_000;
  srv.headersTimeout = 65_000;
  return srv;
}

// ---------- main ----------
let activeServer = null;
const activeIntervals = [];
let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} recebido — encerrando graciosamente...`);
  const forceTimer = setTimeout(() => {
    console.warn("[shutdown] Timeout atingido — forçando encerramento.");
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  for (const timer of activeIntervals) {
    try {
      clearInterval(timer);
    } catch {
      /* ignore */
    }
  }
  activeIntervals.length = 0;

  if (activeServer) {
    await new Promise((resolveClose) => {
      try {
        activeServer.close(() => resolveClose());
        activeServer.closeIdleConnections?.();
      } catch {
        resolveClose();
      }
    });
    activeServer = null;
  }

  try {
    await shutdownTelemetry();
  } catch (e) {
    console.warn(`[shutdown] Erro ao encerrar telemetria: ${e?.message || e}`);
  }

  try {
    db.close();
  } catch {
    /* already closed or unavailable */
  }

  clearTimeout(forceTimer);
  process.exit(0);
}

const isMain = !!process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain && !process.env.JARVIS_NO_LISTEN) {
  (async () => {
    await initTelemetry(); // OpenTelemetry
    const PORT = Number(process.env.JARVIS_PORT || 7777);
    const HOST = process.env.JARVIS_HOST || "127.0.0.1";
    const boot = auth.ensureBootstrap();
    activeServer = createApp().listen(PORT, HOST, () => {
      console.log(`\n  J.A.R.V.I.S. local ativo em http://${HOST}:${PORT}`);
      console.log(
        "  Painel: http://localhost:8080  (o painel detecta este serviço automaticamente)",
      );
      // Item 0.6: produção sem `Secure` garantido nunca é silenciosa (modo never ou
      // auto sem proxy confiável configurado avisam; ver cookieBootWarning).
      const cookieWarning = cookieBootWarning();
      if (cookieWarning) console.warn(cookieWarning);
      if (boot) {
        console.log("\n  PRIMEIRO ACESSO: nenhum administrador cadastrado.");
        console.log(
          `  O código de configuração (uso único, válido por 15 min) está em: ${boot.file}`,
        );
        console.log(
          "  Abra o arquivo, copie o código e cole no painel. Ao reiniciar o serviço, um novo código é gerado.\n",
        );
      }
    });
    const trackInterval = (fn, ms) => {
      const handle = setInterval(fn, ms);
      handle.unref();
      activeIntervals.push(handle);
      return handle;
    };
    trackInterval(() => auth.purgeAttempts(), 3600_000);
    // PR-M1: polling do arquivo local de e-mail (sem IDLE/push; decisão E5). Só age em
    // contas conectadas e não pausadas; JARVIS_MAIL_ARCHIVE_POLL=0 desliga.
    const mailArchivePolling = startMailArchivePolling();
    if (mailArchivePolling) activeIntervals.push(mailArchivePolling);
    // Retenção da auditoria: arquiva e remove as linhas mais antigas quando a tabela passa do
    // teto (JARVIS_AUDIT_MAX_ROWS, padrão 200k). Sem teto, rota pública poderia encher o disco.
    const auditRetention = () => {
      try {
        runAuditRetention(db, DATA_DIR);
      } catch (e) {
        audit("audit.retention_failed", { error: String(e?.message || e).slice(0, 200) });
      }
    };
    auditRetention();
    trackInterval(auditRetention, 6 * 3600_000);
    startScheduler();
    recoverWorkforceRuns();
    recoverKhJobs();
    recoverWfRuns();
    // Coleta web: execuções órfãs viram partial/failed sem reexecutar efeito externo; a
    // retenção roda diariamente e remove artefatos isolados por proprietário.
    recoverCrawls();
    trackInterval(() => {
      try {
        cleanupCrawls();
      } catch {
        audit("crawl.cleanup_failed", { status: "failed" });
      }
    }, 24 * 3600_000);
    // Tick do Workflow Studio: retoma runs de aprovações resolvidas e waits expirados;
    // tick da Computer Intelligence: ações verification_pending após resolução D9.
    trackInterval(() => tickWfRuns().catch(() => {}), 20_000);
    trackInterval(() => tickCiSessions().catch(() => {}), 20_000);
    registerCiWorkflowNodes(); // nós computer_* no Workflow Engine (Fase 5)
    // Fase 6: turnos multimodais órfãos de reinício falham explicitamente; sessões ociosas
    // além do teto são fechadas e turnos travados falham com código estável (mm_turn_timeout).
    recoverMmTurns();
    trackInterval(() => tickMmSessions().catch(() => {}), 60_000);
    // Fase 7: inteligência proativa — sink de eventos do Workflow Engine, recuperação de
    // oportunidades em execução e tick durável (temporais/expirações/snoozes/reconciliação).
    registerWorkflowEventSink();
    recoverProactive();
    trackInterval(() => tickProactive().catch(() => {}), 30_000);
    // Fase 8: encaminhamento assíncrono de eventos externos aceitos (ingress responde 202
    // após aceitação durável; o Proactive Engine processa no tick — nunca na fila HTTP).
    trackInterval(() => forwardIntegrationEvents(null).catch(() => {}), 15_000);
    // P2: inbound messages run as the admin whose own settings hold the channel credentials.
    const activeAdmins = () =>
      db
        .prepare("SELECT id FROM admins WHERE active = 1")
        .all()
        .map((r) => r.id);
    startTelegramPolling(async (adminId, channel, text) => {
      const principal = {
        type: "channel",
        channel,
        adminId,
        scopes: ["chat", "web", "memories:read"],
      }; // no host/comms from an inbound message
      await Promise.all(triggerByText("message", text, adminId));
      const r = await runAgent({
        messages: [{ role: "user", content: text }],
        autonomy: "confirm",
        principal,
      });
      // Auto-resposta DESABILITADA por padrão: enviar sem aprovação humana é uma política explícita,
      // não um padrão. Só envia quando `comms.<canal>.autoReply === true` estiver configurado, e
      // ainda assim revalida canal+destinatário no momento do envio (impressão digital).
      const cfg = getSettings(adminId).comms?.[channel];
      if (cfg?.autoReply !== true) {
        audit("send_message(auto_reply_skipped)", { channel, reason: "policy_disabled" });
        return;
      }
      const d = describeSend(adminId, channel, r.reply);
      if (!d.ok) {
        audit("send_message(auto_reply_skipped)", { channel, reason: "channel_unavailable" });
        return;
      }
      await sendMessage(
        adminId,
        channel,
        r.reply + (r.pending.length ? "\n\n(Há uma ação aguardando sua aprovação no painel.)" : ""),
        sendFingerprint({
          ...d,
          text:
            r.reply +
            (r.pending.length ? "\n\n(Há uma ação aguardando sua aprovação no painel.)" : ""),
        }),
      );
    }, activeAdmins);
  })(); // fim do async IIFE do main
}

// Graceful shutdown — drain HTTP, clear timers, flush telemetry, close SQLite
process.on("SIGTERM", () => {
  void gracefulShutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void gracefulShutdown("SIGINT");
});
