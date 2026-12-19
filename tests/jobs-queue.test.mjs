// Filas dedicadas (Fase 1, item 1.10): jobs duráveis agendados (server/jobs.js) e
// fila de aprovações (server/approval-queue.js) como unidades. Complementa
// bot-scheduler.test.mjs (concorrência/agenda) focando idempotência do enqueue,
// estados terminais, reconciliação sem retry cego e prova fresca de aprovação.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-jobs-queue-"));
process.env.JARVIS_NO_LISTEN = "1";

const { bots, db } = await import("../server/db.js");
// Chave mestra antes do admin (mesmo padrão de policies.test.mjs): sem ela o
// arranque fail-closed recusa e encrypt/prova HMAC não têm chave.
await import("../server/settings.js");
const { createAuth } = await import("../server/auth.js");
const auth = createAuth(db, { dataDir: process.env.JARVIS_DATA_DIR });
auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "ana",
  password: "senha-muito-forte-1",
});
const adminId = auth.validateSession(
  auth.login({ username: "ana", password: "senha-muito-forte-1", ip: "127.0.0.1" }).sid,
).adminId;

const { assignNew } = await import("../server/ownership.js");
const jobs = await import("../server/jobs.js");
const approvals = await import("../server/approval-queue.js");

// Runner controlável por teste; o primeiro registro vence (semântica do módulo),
// então registramos um despachante que delega para a função do teste corrente.
let runnerImpl = async () => ({ status: "done", id: "run-default" });
jobs.setBotRunner((bot, reason, trigger, opts) => runnerImpl(bot, reason, trigger, opts));

function addBot(id, { owned = true, enabled = true } = {}) {
  const bot = bots.save({ id, name: id, goal: "teste", enabled, autonomy: "confirm" });
  if (owned) assignNew("bot", id, adminId);
  return bot;
}
const jobRow = (id) => db.prepare("SELECT * FROM durable_jobs WHERE id = ?").get(id);

test("enqueue é idempotente por ocorrência e guarda payload cifrado", () => {
  const bot = addBot("jq-idempotente");
  const first = jobs.enqueueScheduledBot(bot, "agenda 08:00", "daily", "2026-12-19");
  const replay = jobs.enqueueScheduledBot(bot, "agenda 08:00", "daily", "2026-12-19");
  assert.equal(first.inserted, true);
  assert.equal(replay.inserted, false);
  assert.equal(replay.id, first.id);
  const row = jobRow(first.id);
  assert.equal(row.status, "queued");
  assert.match(row.encrypted_payload, /^enc:/);
  assert.ok(!row.encrypted_payload.includes("agenda"), "motivo não vaza em texto claro");
});

test("enqueue de bot sem dono não cria job (ownership explícita)", () => {
  const bot = addBot("jq-sem-dono", { owned: false });
  assert.equal(jobs.enqueueScheduledBot(bot, "x", "daily", "2026-12-19"), null);
  assert.equal(
    db.prepare("SELECT COUNT(*) n FROM durable_jobs WHERE bot_id = ?").get(bot.id).n,
    0,
  );
});

test("processamento com sucesso marca succeeded e lista só para o dono", async () => {
  const bot = addBot("jq-sucesso");
  const { id } = jobs.enqueueScheduledBot(bot, "rodar", "daily", "occ-1");
  runnerImpl = async () => ({ status: "done", id: "run-1" });
  const out = await jobs.processScheduledJob(id);
  assert.equal(out.status, "done");
  assert.equal(jobRow(id).status, "succeeded");
  assert.equal(jobRow(id).run_id, "run-1");
  assert.ok(jobs.listScheduledJobs(adminId).some((j) => j.id === id));
  assert.deepEqual(jobs.listScheduledJobs("outro-admin"), []);
  assert.deepEqual(jobs.listScheduledJobs(null), []);
});

test("bot desabilitado cancela o job sem chamar o runner", async () => {
  const bot = addBot("jq-desabilitado", { enabled: false });
  const { id } = jobs.enqueueScheduledBot(bot, "rodar", "daily", "occ-2");
  let calls = 0;
  runnerImpl = async () => {
    calls++;
    return { status: "done" };
  };
  const out = await jobs.processScheduledJob(id);
  assert.equal(out.status, "cancelled");
  assert.equal(calls, 0);
  assert.equal(jobRow(id).last_error, "bot_unavailable");
});

test("erro após entrar no loop vira needs_reconciliation, nunca retry cego", async () => {
  const bot = addBot("jq-incerto");
  const { id } = jobs.enqueueScheduledBot(bot, "rodar", "daily", "occ-3");
  runnerImpl = async (_bot, _reason, _trigger, opts) => {
    opts.onRunCreated("run-incerto");
    throw new Error("queda no meio");
  };
  const out = await jobs.processScheduledJob(id);
  assert.equal(out.status, "needs_reconciliation");
  assert.equal(jobRow(id).status, "needs_reconciliation");
  // Não volta para a fila sozinho: processar de novo não reivindica o job.
  assert.equal(await jobs.processScheduledJob(id), null);
});

test("drain concorrente não processa em paralelo", async () => {
  const bot = addBot("jq-drain");
  const { id } = jobs.enqueueScheduledBot(bot, "rodar", "daily", "occ-4");
  let release;
  runnerImpl = () => new Promise((resolve) => (release = () => resolve({ status: "done" })));
  const first = jobs.drainScheduledJobs(id);
  const second = await jobs.drainScheduledJobs(id);
  assert.equal(second, undefined);
  release();
  await first;
  assert.equal(jobRow(id).status, "succeeded");
});

test("aprovação pendente nasce com prova fresca e esquece sob comando", () => {
  const id = approvals.createPendingApproval({
    ownerId: adminId,
    command: "echo oi",
    action: { kind: "host_command", command: "echo oi" },
  });
  const stored = db
    .prepare("SELECT action FROM approval_actions WHERE approval_id = ?")
    .get(id)?.action;
  assert.ok(stored);
  assert.equal(approvals.isFreshApproval(id, adminId, "echo oi", stored), true);
  assert.equal(approvals.isFreshApproval(id, adminId, "echo tchau", stored), false);
  assert.equal(approvals.isFreshApproval(id, "outro-admin", "echo oi", stored), false);
  approvals.forgetFreshApproval(id);
  assert.equal(approvals.isFreshApproval(id, adminId, "echo oi", stored), false);
});

test("aprovação correlacionada a workflow inexistente é recusada sem gravar", () => {
  const before = db.prepare("SELECT COUNT(*) n FROM approvals").get().n;
  assert.throws(
    () =>
      approvals.createPendingApproval({
        ownerId: adminId,
        command: "echo oi",
        correlation: "run-que-nao-existe",
        workflowRunId: "run-que-nao-existe",
      }),
    /wf_approval_run_not_running/,
  );
  assert.equal(db.prepare("SELECT COUNT(*) n FROM approvals").get().n, before);
});
