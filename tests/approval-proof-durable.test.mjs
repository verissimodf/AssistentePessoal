// Prova HMAC durável de aprovações (v40): restart genuíno, adulteração, owner, legados e
// migração 38→39→40. Não comita dados; cada teste usa diretório temporário próprio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrate, snapshotContent } from "../server/migrations.js";

const dir = mkdtempSync(join(tmpdir(), "jarvis-proof-"));
process.env.JARVIS_DATA_DIR = dir;
const { db, auth, uid } = await import("../server/db.js");
const { updateSettings } = await import("../server/settings.js");
const { resolveApproval } = await import("../server/tools.js");
const { tickWfRuns } = await import("../server/workflow.js");
const { recordApprovalProof } = await import("../server/approval-proof.js");
const { createPendingApproval } = await import("../server/approval-queue.js");

const pw = "senha-muito-forte-1";
auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "ana", password: pw });
const login = auth.login({ username: "ana", password: pw });
const principal = auth.validateSession(login.sid);
auth.createAdmin(principal, { username: "bia", password: pw, currentPassword: pw });
const other = auth.validateSession(auth.login({ username: "bia", password: pw }).sid);
updateSettings(
  { host: { enabled: true, allowlist: "echo" } },
  { adminId: principal.adminId, allowGlobal: true },
);

const fixture = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "approval-proof-restart.mjs",
);
const childCreate = (ownerId) =>
  spawnSync(process.execPath, [fixture, dir, ownerId], { encoding: "utf8" });

const lastOutput = (id) => db.prepare("SELECT status, output FROM approvals WHERE id = ?").get(id);

test("aprovação nova sobrevive a restart genuíno de processo e executa", async () => {
  const r = childCreate(principal.adminId);
  assert.equal(r.status, 0, r.stderr);
  const id = r.stdout.trim();
  assert.match(id, /^.{8,}$/);
  // Prova existe e é válida após o processo criador ter encerrado.
  assert.equal(
    db.prepare("SELECT COUNT(*) n FROM approval_proofs WHERE approval_id = ?").get(id).n,
    1,
  );
  const res = await resolveApproval(id, true, principal);
  assert.equal(res.status, "done", `output: ${String(res.output).slice(0, 200)}`);
  assert.match(res.output, /restart-ok/);
});

test("adulteração de ação ou prova não executa", async () => {
  const mk = () => {
    const r = childCreate(principal.adminId);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  // Ação adulterada após a criação.
  const a = mk();
  db.prepare("UPDATE approval_actions SET action = ? WHERE approval_id = ?").run(
    JSON.stringify({ kind: "run_command", command: "echo pwned" }),
    a,
  );
  const deniedA = await resolveApproval(a, true, principal);
  assert.notEqual(deniedA.status, "done");
  assert.doesNotMatch(String(deniedA.output), /pwned/);

  // Prova adulterada com ação intacta.
  const b = mk();
  db.prepare("UPDATE approval_proofs SET proof = ? WHERE approval_id = ?").run("0".repeat(64), b);
  const deniedB = await resolveApproval(b, true, principal);
  assert.notEqual(deniedB.status, "done");
  assert.doesNotMatch(String(deniedB.output), /restart-ok/);

  // Prova removida (legado simulado em tempo de execução) não executa.
  const c = mk();
  db.prepare("DELETE FROM approval_proofs WHERE approval_id = ?").run(c);
  const deniedC = await resolveApproval(c, true, principal);
  assert.equal(deniedC.status, "denied");
  assert.doesNotMatch(String(deniedC.output), /restart-ok/);
  // Negação legítima continua permitida mesmo sem prova (sempre segura).
  const d = mk();
  db.prepare("DELETE FROM approval_proofs WHERE approval_id = ?").run(d);
  const deniedD = await resolveApproval(d, false, principal);
  assert.equal(deniedD.status, "denied");
});

test("aprovação fresh exige prova durável e chave válida no claim", async () => {
  const keyPath = join(dir, "master.key");
  const key = readFileSync(keyPath);
  for (const fault of ["proof_missing", "proof_tampered", "key_missing", "key_tampered"]) {
    const id = createPendingApproval({
      ownerId: principal.adminId,
      command: "echo fresh-must-not-run",
    });
    try {
      if (fault === "proof_missing")
        db.prepare("DELETE FROM approval_proofs WHERE approval_id = ?").run(id);
      if (fault === "proof_tampered")
        db.prepare("UPDATE approval_proofs SET proof = ? WHERE approval_id = ?").run(
          "0".repeat(64),
          id,
        );
      if (fault === "key_missing") unlinkSync(keyPath);
      if (fault === "key_tampered") writeFileSync(keyPath, "1".repeat(64));
      await assert.rejects(() => resolveApproval(id, true, principal), /already_resolved/, fault);
      assert.equal(lastOutput(id).status, "pending", fault);
      assert.doesNotMatch(String(lastOutput(id).output), /fresh-must-not-run/, fault);
      const denied = await resolveApproval(id, false, principal);
      assert.equal(denied.status, "denied", fault);
    } finally {
      writeFileSync(keyPath, key, { mode: 0o600 });
    }
  }
});

test("só o owner resolve; cross-owner é 404", async () => {
  const r = childCreate(principal.adminId);
  assert.equal(r.status, 0, r.stderr);
  const id = r.stdout.trim();
  await assert.rejects(() => resolveApproval(id, true, other), /not_found/);
  assert.equal(lastOutput(id).status, "pending"); // nada foi consumido
  await assert.doesNotReject(() => resolveApproval(id, false, principal));
});

test("resolve exige sessão humana ativa e owner, inclusive para negar", async () => {
  const id = createPendingApproval({ ownerId: principal.adminId, command: "echo guard-ok" });
  const revokedLogin = auth.login({ username: "ana", password: pw });
  const revoked = auth.validateSession(revokedLogin.sid);
  auth.revokeSession(revokedLogin.sid);
  const token = auth.createServiceToken(principal, { name: "approval-test", scopes: ["chat"] });
  const service = auth.validateServiceToken(token.token);
  assert.ok(service, "token de serviço criado e validado");
  assert.equal(service.adminId, principal.adminId);
  const impostors = [
    { adminId: principal.adminId, sessionHash: principal.sessionHash },
    { adminId: principal.adminId, type: "service" },
    service,
    { ...principal },
    revoked,
    other,
  ];
  for (const impostor of impostors) {
    for (const approve of [true, false]) {
      await assert.rejects(() => resolveApproval(id, approve, impostor), { status: 404 });
      assert.equal(lastOutput(id).status, "pending");
    }
  }
  const result = await resolveApproval(id, true, principal);
  assert.equal(result.status, "done");
  assert.match(result.output, /guard-ok/);
});

test("aprovação legada (migrada, sem prova) não executa", async () => {
  const id = uid();
  db.prepare(
    "INSERT INTO approvals (id, command, status, created_at) VALUES (?, ?, 'pending', ?)",
  ).run(id, "echo legacy", "t");
  db.prepare("INSERT INTO approval_actions (approval_id, action, created_at) VALUES (?, ?, ?)").run(
    id,
    JSON.stringify({ kind: "run_command", command: "echo legacy" }),
    "t",
  );
  db.prepare(
    "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('approval', ?, ?, 't', 'migrated')",
  ).run(id, principal.adminId);
  const res = await resolveApproval(id, true, principal);
  assert.equal(res.status, "denied");
  assert.doesNotMatch(String(res.output), /legacy/);
  assert.match(String(res.output), /não foi executado|não suportada/);
});

test("tick só retoma resolução com prova válida; sem prova falha fechado", async () => {
  const def = uid();
  db.prepare(
    "INSERT INTO wf_definitions (id, owner_admin_id, name, status, current_version, created_at, updated_at) VALUES (?, ?, 't', 'published', 1, 't', 't')",
  ).run(def, principal.adminId);
  const mkRun = (runId, approvalId) => {
    db.prepare(
      "INSERT INTO wf_runs (id, definition_id, definition_version, owner_admin_id, status, created_at, updated_at) VALUES (?, ?, 1, ?, 'waiting_approval', 't', 't')",
    ).run(runId, def, principal.adminId);
    db.prepare(
      "INSERT INTO wf_node_executions (id, run_id, node_id, node_type, status, approval_id, created_at, updated_at) VALUES (?, ?, ?, 'approval', 'waiting_approval', ?, 't', 't')",
    ).run(approvalId, runId, approvalId, approvalId);
  };
  const mkApproval = (id, run) => {
    db.prepare(
      "INSERT INTO approvals (id, command, status, created_at) VALUES (?, ?, 'pending', 't')",
    ).run(id, "aprovação de workflow");
    db.prepare(
      "INSERT INTO approval_actions (approval_id, action, correlation_id, created_at) VALUES (?, ?, ?, 't')",
    ).run(id, JSON.stringify({ kind: "approval", workflow_node: id }), run);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('approval', ?, ?, 't', 'created')",
    ).run(id, principal.adminId);
  };
  const make = () => {
    const id = uid(),
      run = uid();
    mkApproval(id, run);
    recordApprovalProof(
      id,
      principal.adminId,
      "aprovação de workflow",
      JSON.stringify({ kind: "approval", workflow_node: id }),
    );
    mkRun(run, id);
    return { id, run };
  };
  const atomic = make();
  db.exec(
    "CREATE TEMP TRIGGER fail_resolution BEFORE INSERT ON workflow_approval_resolutions BEGIN SELECT RAISE(ABORT, 'injected'); END",
  );
  try {
    await assert.rejects(() => resolveApproval(atomic.id, true, principal), /injected/);
    assert.equal(lastOutput(atomic.id).status, "pending");
  } finally {
    db.exec("DROP TRIGGER fail_resolution");
  }
  await resolveApproval(atomic.id, false, principal);
  const ok = make();
  await assert.rejects(() => resolveApproval(ok.id, true, other), /not_found/);
  await assert.rejects(
    () => resolveApproval(ok.id, true, { adminId: principal.adminId }),
    /not_found/,
  );
  assert.equal(lastOutput(ok.id).status, "pending");
  await resolveApproval(ok.id, true, principal);
  const copied = make();
  db.prepare("UPDATE approvals SET status='done' WHERE id=?").run(copied.id);
  db.prepare(
    "INSERT INTO workflow_approval_resolutions SELECT ?, proof FROM workflow_approval_resolutions WHERE approval_id=?",
  ).run(copied.id, ok.id);
  const forged = make();
  db.prepare("UPDATE approvals SET status='done' WHERE id=?").run(forged.id);
  const denied = make();
  await resolveApproval(denied.id, false, principal);
  assert.equal(lastOutput(denied.id).status, "denied");
  assert.ok(
    db
      .prepare("SELECT proof FROM workflow_approval_resolutions WHERE approval_id=?")
      .get(denied.id),
  );
  const okId = ok.id,
    okRun = ok.run,
    badRun = copied.run,
    noProofRun = forged.run;

  // A decisão e sua prova devem ser consumidas por outro processo, após restart real.
  const restart = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const {tickWfRuns} = await import('./server/workflow.js'); await tickWfRuns();`,
    ],
    {
      cwd: join(dirname(fileURLToPath(import.meta.url)), ".."),
      env: process.env,
      encoding: "utf8",
    },
  );
  assert.equal(restart.status, 0, restart.stderr);
  assert.equal(
    db.prepare("SELECT error_code FROM wf_runs WHERE id=?").get(denied.run).error_code,
    "approval_rejected",
  );
  assert.equal(
    db.prepare("SELECT status FROM wf_node_executions WHERE id = ?").get(okId).status,
    "completed",
  );
  assert.equal(
    db.prepare("SELECT error_code FROM wf_runs WHERE id = ?").get(badRun).error_code,
    "approval_proof_invalid",
  );
  assert.equal(
    db.prepare("SELECT error_code FROM wf_runs WHERE id = ?").get(noProofRun).error_code,
    "approval_proof_invalid",
  );
  const okRunRow = db.prepare("SELECT status, error_code FROM wf_runs WHERE id = ?").get(okRun);
  assert.notEqual(okRunRow.status, "waiting_approval");
  assert.notEqual(okRunRow.error_code, "approval_proof_invalid");
});

test("migração 38→39→40 é aditiva, preserva linhas e faz rollback em falha", () => {
  const d = mkdtempSync(join(tmpdir(), "jarvis-proof-mig-"));
  const x = new DatabaseSync(join(d, "test.db"));
  try {
    x.exec(`CREATE TABLE approvals (id TEXT PRIMARY KEY, command TEXT, status TEXT, output TEXT, created_at TEXT);
      CREATE TABLE audit (id INTEGER PRIMARY KEY, at TEXT, kind TEXT, detail TEXT);
      INSERT INTO approvals VALUES ('a','cmd','pending',NULL,'t');
      PRAGMA user_version=38;`);
    const before = snapshotContent(x);
    const seq = MIGRATIONS.filter((m) => m.version === 39 || m.version === 40);
    assert.throws(() => migrate(x, d, { migrations: seq, failAfterSql: 40 }), /desfeita/);
    // Cada migração é uma transação: v39 persiste, v40 falha e volta para 39.
    assert.equal(x.prepare("PRAGMA user_version").get().user_version, 39);
    assert.equal(
      x.prepare("SELECT name FROM sqlite_master WHERE name='approval_proofs'").get(),
      undefined,
    );
    assert.equal(
      x.prepare("SELECT name FROM sqlite_master WHERE name='approval_hidden'").get()?.name,
      "approval_hidden",
    );
    const result = migrate(x, d, { migrations: seq });
    assert.ok(result.backup);
    assert.deepEqual(snapshotContent(x), before);
    assert.equal(x.prepare("PRAGMA user_version").get().user_version, 40);
    assert.equal(migrate(x, d, { migrations: seq }).backup, null); // idempotente
    const v41 = MIGRATIONS.filter((m) => m.version === 41);
    assert.throws(() => migrate(x, d, { migrations: v41, failAfterSql: 41 }), /desfeita/);
    assert.equal(x.prepare("PRAGMA user_version").get().user_version, 40);
    assert.equal(
      x.prepare("SELECT name FROM sqlite_master WHERE name='workflow_approval_resolutions'").get(),
      undefined,
    );
    migrate(x, d, { migrations: v41 });
    assert.equal(x.prepare("PRAGMA user_version").get().user_version, 41);
    assert.deepEqual(snapshotContent(x), before);
    assert.equal(migrate(x, d, { migrations: v41 }).backup, null);
  } finally {
    x.close();
    rmSync(d, { recursive: true, force: true });
  }
});
