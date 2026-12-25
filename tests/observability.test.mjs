// Observabilidade local (Fase 1, item 1.5 / Pacote D): métricas em memória com
// janela e cardinalidade limitada, readiness degradada simulada, log estruturado
// sem conteúdo e rotas novas restritas à sessão administrativa.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-observability-"));
process.env.JARVIS_NO_LISTEN = "1";

const { createMetrics, collectReadiness, structuredLog } =
  await import("../server/observability.js");
const { createApp } = await import("../server/index.js");
const { auth, db } = await import("../server/db.js");
const { targetVersion } = await import("../server/migrations.js");
await import("../server/settings.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "ana",
  password: "senha-muito-forte-1",
});
const login = auth.login({ username: "ana", password: "senha-muito-forte-1", ip: "127.0.0.1" });
const adminId = auth.validateSession(login.sid).adminId;

test("métricas registram latência/erro por padrão de rota e ferramenta, sem conteúdo", () => {
  let t = Date.parse("2026-12-19T12:00:00Z");
  const m = createMetrics({ now: () => t });
  m.record("route", "GET /api/memories/:id", { durationMs: 40 });
  m.record("route", "GET /api/memories/:id", { durationMs: 900, error: true });
  m.record("tool", "recall", { durationMs: 120 });
  m.record("tool", "send_email", { durationMs: 300, unknown: true });
  // Nome com ID/query/conteúdo não entra: só padrão de rota e nome de catálogo.
  m.record("route", "GET /api/memories/segredo-123?token=x", { durationMs: 1 });
  m.record("tool", "ferramenta com espaço", { durationMs: 1 });
  const snap = m.snapshot(60);
  assert.equal(snap.totals.routes.count, 2);
  assert.equal(snap.totals.routes.errors, 1);
  assert.equal(snap.totals.tools.unknown, 1);
  assert.equal(snap.droppedInvalid, 2);
  assert.equal(snap.slowestRoutes[0].name, "GET /api/memories/:id");
  assert.ok(snap.slowestRoutes[0].p95Ms >= 500);
  assert.ok(!JSON.stringify(snap).includes("segredo"));
  // Janela: 2 h depois, a janela de 1 h esvazia e a de 24 h mantém.
  t += 2 * 3600_000;
  assert.equal(m.snapshot(60).totals.routes.count, 0);
  assert.equal(m.snapshot(1440).totals.routes.count, 2);
  // Retenção: depois de 25 h nada resta.
  t += 23 * 3600_000;
  assert.equal(m.snapshot(1440).totals.routes.count, 0);
});

test("cardinalidade tem teto e descarte é contado, nunca silencioso", () => {
  const m = createMetrics({ now: () => 0, maxSeries: 2 });
  m.record("tool", "a_tool", { durationMs: 1 });
  m.record("tool", "b_tool", { durationMs: 1 });
  m.record("tool", "c_tool", { durationMs: 1 });
  m.record("tool", "a_tool", { durationMs: 1 }); // série existente continua
  const snap = m.snapshot(60);
  assert.equal(snap.seriesCount, 2);
  assert.equal(snap.droppedSeries, 1);
  assert.equal(snap.totals.tools.count, 3);
});

test("log estruturado remove chaves sensíveis e não carrega conteúdo", () => {
  const lines = [];
  const sink = {
    log: (l) => lines.push(l),
    warn: (l) => lines.push(l),
    error: (l) => lines.push(l),
  };
  structuredLog(
    "error",
    "http.internal_error",
    {
      correlationId: "abc12345",
      pattern: "/api/memories/:id",
      status: 500,
      apiKey: "sk-segredo",
      body: "conteúdo do usuário",
      email: "ana@exemplo.com",
    },
    sink,
  );
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.pattern, "/api/memories/:id");
  assert.ok(!lines[0].includes("sk-segredo"));
  assert.ok(!lines[0].includes("conteúdo"));
  assert.ok(!lines[0].includes("ana@exemplo"));
});

test("readiness reflete filas, unknown, e-mail e provedores sem segredos", () => {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO durable_jobs (id, idempotency_key, bot_id, trigger_type, occurrence_key,
       encrypted_payload, status, available_at, created_at, updated_at)
     VALUES ('job-obs-1', 'obs-1', 'bot-x', 'daily', 'occ-1', 'enc:x',
             'needs_reconciliation', ?, ?, ?)`,
  ).run(nowIso, nowIso, nowIso);
  db.prepare(
    "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('job', 'job-obs-1', ?, ?, 'created')",
  ).run(adminId, nowIso);
  db.prepare(
    `INSERT INTO mail_accounts (id, owner_admin_id, provider, transport, address,
       connection_state, credential_enc, created_at, updated_at)
     VALUES ('mail-obs-1', ?, 'gmail', 'imap', 'ana@exemplo.com', 'reconnect', 'enc:segredo', ?, ?)`,
  ).run(adminId, nowIso, nowIso);
  db.prepare(
    `INSERT INTO mail_outgoing (id, account_id, owner_admin_id, state, fingerprint, message_id,
       created_at, updated_at, expires_at)
     VALUES ('out-obs-1', 'mail-obs-1', ?, 'unknown', 'fp', '<m@x>', ?, ?, ?)`,
  ).run(adminId, nowIso, nowIso, nowIso);

  const r = collectReadiness({
    db,
    adminId,
    schemaExpected: targetVersion(),
    providers: {
      ollama: { enabled: true, hasKey: false, model: "qwen2.5:7b", apiKey: "sk-segredo" },
      openai: { enabled: true, hasKey: true, model: "gpt-x" },
    },
  });
  assert.equal(r.ready, true);
  assert.equal(r.status, "degraded");
  assert.equal(r.database.schema, targetVersion());
  assert.equal(r.queues.jobs.needsReconciliation, 1);
  assert.equal(r.queues.unknown, 1);
  assert.equal(r.mailArchive.byState.reconnect, 1);
  assert.equal(r.mailArchive.outgoingUnknown, 1);
  assert.ok(r.attention.includes("jobs_needs_reconciliation"));
  assert.ok(r.attention.includes("email_envio_unknown"));
  const text = JSON.stringify(r);
  assert.ok(!text.includes("ana@exemplo.com"), "endereço não vaza");
  assert.ok(!text.includes("sk-segredo"), "segredo não vaza");
  assert.deepEqual(
    r.providers.map((p) => [p.id, p.configured]),
    [
      ["ollama", true],
      ["openai", true],
    ],
  );
  // Outro dono não vê as filas/contas deste admin.
  const other = collectReadiness({ db, adminId: "outro-admin", schemaExpected: targetVersion() });
  assert.equal(other.queues.jobs.needsReconciliation, 0);
  assert.equal(other.mailArchive.accounts, 0);
});

test("readiness com banco quebrado degrada sem lançar", () => {
  const broken = {
    prepare() {
      throw new Error("db fechado");
    },
  };
  const r = collectReadiness({ db: broken, adminId, schemaExpected: targetVersion() });
  assert.equal(r.ready, false);
  assert.equal(r.status, "down");
  assert.equal(r.queues.status, "error");
});

let server, base;
before(async () => {
  server = createApp();
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("readiness/métricas negam anônimo e respondem à sessão admin", async () => {
  for (const path of ["/api/readiness", "/api/metrics"]) {
    const anon = await fetch(base + path, { headers: { origin: "http://localhost:8080" } });
    assert.equal(anon.status, 401, path);
  }
  const headers = { origin: "http://localhost:8080", cookie: `jarvis_sid=${login.sid}` };
  const ready = await fetch(base + "/api/readiness", { headers });
  assert.equal(ready.status, 200);
  const readyBody = await ready.json();
  assert.equal(readyBody.database.schema, targetVersion());
  assert.ok(ready.headers.get("x-correlation-id"));
  const met = await fetch(base + "/api/metrics?window=1440", { headers });
  assert.equal(met.status, 200);
  const metBody = await met.json();
  assert.equal(metBody.windowMinutes, 1440);
  assert.ok(metBody.totals.routes.count >= 1, "a própria readiness foi medida");
  assert.ok(
    metBody.slowestRoutes.every((r) => !/\d{4,}/.test(r.name)),
    "métrica guarda padrão, não URL com ID",
  );
});
