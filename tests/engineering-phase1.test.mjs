import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";

// Setup test environment BEFORE importing modules
const dir = mkdtempSync(join(tmpdir(), "engineering-phase1-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_MASTER_KEY = "test-only-master-key-for-fixture";
process.env.JARVIS_NO_LISTEN = "1";
// Add mock rea binary to PATH
const bin = join(dir, "bin");
mkdirSync(bin);
const fixture = readFileSync(fileURLToPath(new URL("./bin/rea", import.meta.url)), "utf8");
writeFileSync(join(bin, "rea"), fixture.replace(/\r\n/g, "\n"), { mode: 0o755 });
if (process.platform === "win32") {
  writeFileSync(join(bin, "rea.cmd"), '@echo off\r\nnode "%~dp0rea" %*\r\n');
}
process.env.PATH = [bin, process.env.PATH].join(delimiter);

// Dynamic imports to ensure env var is set
const { db } = await import("../server/db.js");
const { migrate } = await import("../server/migrations.js");
const { createApp } = await import("../server/index.js");
const { createAuth } = await import("../server/auth.js");
const { reaResolvePath, parseReaRoots, reaFingerprint } = await import("../server/tools.js");
const {
  runInvestigation,
  finalizeReaInvestigation,
  executeReaAnalysis,
  getInvestigation,
  getEvidence,
  listEvidenceByInvestigation,
} = await import("../server/engineering.js");

// Initialize database
db.exec("PRAGMA foreign_keys = ON");
migrate(db, dir);

// Fresh install lands on v42 (v38 repair + v39 hidden + v40 durable proofs + v41 wf proofs
// + v42 openfilm ownership) for databases that skipped the second Engineering block in v36.
const userVersion = db.prepare("PRAGMA user_version").get();
assert.equal(userVersion.user_version, 42, "migration 42 should be applied");

const auth = createAuth(db, { dataDir: dir, audit: () => {} });

// Enable REA integration in global settings
db.prepare(
  "INSERT INTO global_settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
).run(
  JSON.stringify({
    integrations: {
      rea: { enabled: true, command: "rea analyze-javascript-application {path} --json" },
    },
  }),
);

const app = createApp();
await new Promise((r) => app.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${app.address().port}`;

async function request(method, path, cookies = "", body = null, extraHeaders = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== null ? { "content-type": "application/json" } : {}),
      ...(cookies ? { cookie: cookies } : {}),
      ...extraHeaders,
    },
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  let responseBody;
  const text = await res.text();
  try {
    responseBody = text ? JSON.parse(text) : null;
  } catch {
    responseBody = text;
  }
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, body: responseBody, headers: res.headers, setCookie };
}

const testPassword = randomUUID();

// Create admins
const bootstrap1 = await auth.ensureBootstrap();
const admin1 = await auth.setupFirstAdmin({
  token: bootstrap1.token,
  username: "ana",
  password: testPassword,
});
const admin2 = await auth.createAdmin(
  { adminId: admin1.id },
  { username: "bia", password: testPassword, currentPassword: testPassword },
);

// Create REA target fixture in allowed root
const reaTargetDir = join(dir, "rea", "targets");
mkdirSync(reaTargetDir, { recursive: true });

// Create a minimal synthetic Electron app structure for REA
const syntheticApp = join(reaTargetDir, "synthetic-app");
mkdirSync(syntheticApp, { recursive: true });

// Create package.json
writeFileSync(
  join(syntheticApp, "package.json"),
  JSON.stringify(
    {
      name: "synthetic-electron-test",
      version: "1.0.0",
      main: "main.js",
      dependencies: { electron: "^28.0.0" },
    },
    null,
    2,
  ),
);

// Create main.js with IPC handlers
writeFileSync(
  join(syntheticApp, "main.js"),
  `
const { app, BrowserWindow, ipcMain } = require('electron');

function createWindow() {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  win.loadFile('index.html');
  return win;
}

ipcMain.handle('get-app-version', () => app.getVersion());
ipcMain.handle('get-platform', () => process.platform);
ipcMain.handle('native:calculate', (_, a, b) => a + b);
ipcMain.handle('native:process-data', (_, data) => JSON.parse(data));

app.whenReady().then(createWindow);
`,
);

// Create index.html
writeFileSync(
  join(syntheticApp, "index.html"),
  `
<!DOCTYPE html>
<html>
<body>
  <script>
    window.electron = {
      getAppVersion: () => ipcRenderer.invoke('get-app-version'),
      getPlatform: () => ipcRenderer.invoke('get-platform'),
      calculate: (a, b) => ipcRenderer.invoke('native:calculate', a, b),
      processData: (data) => ipcRenderer.invoke('native:process-data', JSON.stringify(data))
    };
  </script>
</body>
</html>
`,
);

describe("Engineering Phase 1 - REA Tracer Slice", () => {
  let cookies1, csrf1, cookies2, csrf2, proj, inv, evidenceId, evidenceDigest;

  test("admin authentication and CSRF tokens", async () => {
    const login1 = await request("POST", "/api/auth/login", "", {
      username: "ana",
      password: testPassword,
    });
    assert.equal(login1.status, 200);
    cookies1 = login1.setCookie || "";
    csrf1 = login1.body?.csrf;
    assert.ok(csrf1);

    const login2 = await request("POST", "/api/auth/login", "", {
      username: "bia",
      password: testPassword,
    });
    cookies2 = login2.setCookie || "";
    csrf2 = login2.body?.csrf;
    assert.ok(csrf2);
  });

  test("create engineering project", async () => {
    const projRes = await request(
      "POST",
      "/api/engineering/projects",
      cookies1,
      {
        name: "Synthetic Electron Test",
        repo_path: syntheticApp,
        repo_type: "git",
        default_branch: "main",
      },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(projRes.status, 200);
    assert.ok(projRes.body.project?.id);
    proj = projRes.body.project;
  });

  test("create REA investigation", async () => {
    const invRes = await request(
      "POST",
      "/api/engineering/investigations",
      cookies1,
      {
        project_id: proj.id,
        type: "rea_analyze",
        target: syntheticApp,
        engine_version: "rea@latest",
        config_json: { deep: true },
      },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(invRes.status, 200);
    assert.ok(invRes.body.investigation?.id);
    assert.equal(invRes.body.investigation.type, "rea_analyze");
    inv = invRes.body.investigation;
  });

  test("run REA investigation - returns approval", async () => {
    const runRes = await request(
      "POST",
      `/api/engineering/investigations/${inv.id}/run`,
      cookies1,
      {},
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(runRes.status, 200);
    assert.ok(runRes.body.approvalId, "should return approvalId");
    assert.ok(runRes.body.evidenceId, "should return evidenceId");
    // Store for later tests
    inv.approvalId = runRes.body.approvalId;
    inv.evidenceId = runRes.body.evidenceId;
  });

  test("investigation status is running after run request", async () => {
    const getInv = await request("GET", `/api/engineering/investigations/${inv.id}`, cookies1);
    assert.equal(getInv.status, 200);
    assert.equal(getInv.body.investigation.status, "running");

    // Uma segunda solicitação durante o processamento não pode enfileirar outra
    // aprovação nem criar outra evidência.
    const secondRun = await request(
      "POST",
      `/api/engineering/investigations/${inv.id}/run`,
      cookies1,
      {},
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(secondRun.status, 400);
    assert.equal(secondRun.body?.error, "investigation_not_runnable");

    const stillRunning = await request(
      "GET",
      `/api/engineering/investigations/${inv.id}`,
      cookies1,
    );
    assert.equal(stillRunning.body.investigation.status, "running");
  });

  test("approve REA analysis and verify evidence creation", async () => {
    // Use the approval ID from the first run
    const approvalId = inv.approvalId;
    assert.ok(approvalId);

    // Approve the analysis
    const approveRes = await request(
      "POST",
      `/api/approvals/${approvalId}`,
      cookies1,
      { approve: true },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(approveRes.status, 200);

    // Wait for async execution to complete. O provedor é controlado (mock) e a
    // finalização é atômica; 10s é folga suficiente para provar a transição sem
    // mascarar uma investigação que ficou presa em running.
    let finalInv;
    let terminal = false;
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 200));
      finalInv = await request("GET", `/api/engineering/investigations/${inv.id}`, cookies1);
      terminal =
        finalInv.body.investigation?.status === "completed" ||
        finalInv.body.investigation?.status === "failed";
      if (terminal) break;
    }

    console.log("Final investigation status:", finalInv.body.investigation?.status);
    console.log("Evidence ID:", finalInv.body.investigation?.evidence_id);
    console.log("Evidence digest:", finalInv.body.investigation?.evidence_digest);

    assert.ok(terminal, "investigation should reach completed or failed within 10s");
    // Verify investigation completed
    assert.equal(finalInv.status, 200);
    assert.equal(finalInv.body.investigation.status, "completed");
    assert.equal(finalInv.body.investigation.error, null);
    assert.ok(finalInv.body.investigation.evidence_id);
    assert.ok(finalInv.body.investigation.evidence_digest);
    evidenceId = finalInv.body.investigation.evidence_id;
    evidenceDigest = finalInv.body.investigation.evidence_digest;

    // A relação canônica está em evidence.investigation_id; o evidence_id exposto
    // pela API é derivado dela.
    const linked = db.prepare("SELECT investigation_id FROM evidence WHERE id = ?").get(evidenceId);
    assert.ok(linked, "evidence row should exist");
    assert.equal(linked.investigation_id, inv.id);
  });

  test("evidence exists with valid SHA-256 and ownership", async () => {
    const ev = await getEvidence(admin1.id, evidenceId);
    assert.ok(ev, "evidence should exist");
    assert.equal(ev.kind, "rea_report");
    assert.equal(ev.format, "json");
    assert.ok(ev.sha256 && ev.sha256.length === 64, "SHA-256 should be valid hex");
    assert.ok(ev.bytes > 0, "evidence should have content");
    assert.ok(existsSync(join(dir, ev.storage_path)), "evidence file should exist on disk");

    // Verify hash matches file content
    const fileContent = readFileSync(join(dir, ev.storage_path), "utf8");
    const computedHash = createHash("sha256").update(fileContent).digest("hex");
    assert.equal(ev.sha256, computedHash, "stored hash should match file content");

    // Verify ownership
    const ownership = db
      .prepare(
        "SELECT owner_admin_id FROM ownership WHERE resource_type = 'evidence' AND resource_id = ?",
      )
      .get(evidenceId);
    assert.ok(ownership);
    assert.equal(ownership.owner_admin_id, admin1.id);

    // List evidence by investigation
    const listEv = await listEvidenceByInvestigation(admin1.id, inv.id);
    assert.ok(Array.isArray(listEv));
    assert.ok(listEv.length >= 1, "should have at least one evidence");
    const ourEv = listEv.find((e) => e.id === evidenceId);
    assert.ok(ourEv, "our evidence should be in the list");

    // A listagem também deriva evidence_id da relação canônica.
    const listInv = await request(
      "GET",
      `/api/engineering/investigations?project_id=${proj.id}`,
      cookies1,
    );
    const listed = listInv.body.investigations.find((i) => i.id === inv.id);
    assert.ok(listed);
    assert.equal(listed.evidence_id, evidenceId);
  });

  test("create learning from REA evidence", async () => {
    const learnRes = await request(
      "POST",
      "/api/engineering/learnings",
      cookies1,
      {
        project_id: proj.id,
        repo_path: syntheticApp,
        revision: "abc123",
        scope: "user",
        title: "REA Analysis of Synthetic Electron App",
        body_md: "Analysis of synthetic Electron app using REA.",
        symbols_json: '["main", "ipc", "nativeModule"]',
        provenance: "rea",
      },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(learnRes.status, 200);
    assert.ok(learnRes.body.learning?.id);
  });

  test("promote learning to repo scope", async () => {
    // Get the learning ID
    const learnings = await request("GET", "/api/engineering/learnings", cookies1);
    const learnId = learnings.body.learnings[0].id;

    const promoteRes = await request(
      "POST",
      `/api/engineering/learnings/${learnId}/promote`,
      cookies1,
      {
        repo_path: syntheticApp,
        revision: "def456",
        promote_to_repo: true,
      },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(promoteRes.status, 200);
  });

  test("create decision linked to actual evidence ID", async () => {
    // Get the learning ID
    const learnings = await request("GET", "/api/engineering/learnings", cookies1);
    const learnId = learnings.body.learnings[0].id;

    const decRes = await request(
      "POST",
      "/api/engineering/decisions",
      cookies1,
      {
        project_id: proj.id,
        learning_id: learnId,
        title: "Use REA for Electron App Analysis",
        body_md: "Decision to use REA for Electron app analysis based on results.",
        type: "architectural",
        evidence_ids_json: JSON.stringify([evidenceId]),
      },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(decRes.status, 200);
    assert.ok(decRes.body.decision?.id);
  });

  test("approve decision", async () => {
    const decisions = await request("GET", "/api/engineering/decisions", cookies1);
    const decId = decisions.body.decisions[0].id;

    const approveRes = await request(
      "POST",
      `/api/engineering/decisions/${decId}/approve`,
      cookies1,
      {},
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.decision?.status, "approved");
  });

  test("multi-admin isolation - admin2 cannot access admin1's resources", async () => {
    // Projects
    const list1 = await request("GET", "/api/engineering/projects", cookies1);
    const list2 = await request("GET", "/api/engineering/projects", cookies2);
    assert.equal(list1.body.projects.length, 1);
    assert.equal(list2.body.projects.length, 0);

    // Project
    const getProj = await request("GET", `/api/engineering/projects/${proj.id}`, cookies2);
    assert.equal(getProj.status, 404);

    // Investigation
    const getInv2 = await request("GET", `/api/engineering/investigations/${inv.id}`, cookies2);
    assert.equal(getInv2.status, 404);

    // Evidence
    const ev = await getEvidence(admin2.id, evidenceId);
    assert.equal(ev, null);

    // Learning
    const listLearn = await request("GET", "/api/engineering/learnings", cookies2);
    assert.equal(listLearn.body.learnings.length, 0);

    // Decision
    const listDec = await request("GET", "/api/engineering/decisions", cookies2);
    assert.equal(listDec.body.decisions.length, 0);
  });

  test("session recovery - decisions persist in new session", async () => {
    const app2 = createApp();
    await new Promise((r) => app2.listen(0, "127.0.0.1", r));
    const base2 = `http://127.0.0.1:${app2.address().port}`;

    const login3 = await fetch(base2 + "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "ana", password: testPassword }),
    });
    const cookies3 = login3.headers.get("set-cookie") || "";
    const csrf3 = (await login3.json()).csrf;

    const getDec = await fetch(base2 + "/api/engineering/decisions", {
      headers: { cookie: cookies3, "x-jarvis-csrf": csrf3 },
    });
    const decResult = await getDec.json();
    assert.equal(getDec.status, 200);
    assert.ok(Array.isArray(decResult.decisions));
    assert.equal(decResult.decisions.length, 1);
    assert.equal(decResult.decisions[0].status, "approved");

    app2.close();
  });

  test("idempotent re-run does not duplicate evidence", async () => {
    // Check investigation status before re-run
    const statusCheck = await request("GET", `/api/engineering/investigations/${inv.id}`, cookies1);
    console.log("Investigation status before re-run:", JSON.stringify(statusCheck.body, null, 2));

    const approvalsBefore = db.prepare("SELECT COUNT(*) AS n FROM approvals").get().n;
    const evidenceBefore = db.prepare("SELECT COUNT(*) AS n FROM evidence").get().n;

    // Try to run again - should not create duplicate
    const runRes2 = await request(
      "POST",
      `/api/engineering/investigations/${inv.id}/run`,
      cookies1,
      {},
      { "x-jarvis-csrf": csrf1 },
    );
    console.log(
      "Idempotent run response:",
      JSON.stringify({ status: runRes2.status, body: runRes2.body }, null, 2),
    );
    // Since investigation is completed, it should fail
    const hasError =
      runRes2.status === 400 ||
      runRes2.body?.success === false ||
      runRes2.body?.error ||
      runRes2.body?.code;
    console.log("Has error:", hasError);
    assert.ok(hasError, "should indicate error for completed investigation");

    // Verify evidence and approval counts unchanged
    const listEv = await listEvidenceByInvestigation(admin1.id, inv.id);
    assert.equal(listEv.length, 1, "should still have exactly one evidence");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM approvals").get().n,
      approvalsBefore,
      "a re-run não pode criar outra aprovação",
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM evidence").get().n,
      evidenceBefore,
      "a re-run não pode criar outra evidência",
    );
  });

  test("falha de persistência encerra em failed sem evidência órfã", async () => {
    const invRes = await request(
      "POST",
      "/api/engineering/investigations",
      cookies1,
      {
        project_id: proj.id,
        type: "rea_analyze",
        target: syntheticApp,
        engine_version: "rea@test-failure",
        config_json: { deep: true },
      },
      { "x-jarvis-csrf": csrf1 },
    );
    assert.equal(invRes.status, 200);
    const inv2 = invRes.body.investigation;

    const run = await runInvestigation(admin1.id, inv2.id);
    assert.equal(run.success, true);
    assert.ok(run.approvalId);
    assert.ok(run.evidenceId);

    const content = JSON.stringify({
      evidence_id: "controlled-provider-evidence",
      subject: { name: "synthetic-app", digest: { sha256: "a".repeat(64) } },
      normalized_result: { summary: {}, statistics: {} },
    });
    mkdirSync(join(dir, "rea"), { recursive: true });
    const file = `rea-${run.evidenceId}.json`;
    writeFileSync(join(dir, "rea", file), content);
    const sha256 = createHash("sha256").update(content).digest("hex");

    // Falha controlada na persistência da evidência: a transação precisa reverter
    // o INSERT e o fluxo precisa aplicar o estado terminal `failed`, nunca `running`.
    db.exec(
      "CREATE TRIGGER fail_evidence_insert BEFORE INSERT ON evidence BEGIN SELECT RAISE(ABORT, 'forced_evidence_failure'); END;",
    );
    let result;
    try {
      result = await finalizeReaInvestigation(
        admin1.id,
        {
          investigationId: inv2.id,
          evidenceId: run.evidenceId,
          file,
          path: syntheticApp,
          fingerprint: "not-used-by-finalize",
        },
        {
          providerEvidenceId: "controlled-provider-evidence",
          sha256,
          bytes: Buffer.byteLength(content, "utf8"),
          subjectSha256: null,
          exitCode: 0,
        },
      );
    } finally {
      db.exec("DROP TRIGGER IF EXISTS fail_evidence_insert;");
    }

    assert.equal(result.success, false);
    assert.match(result.error, /forced_evidence_failure/);
    const after = getInvestigation(admin1.id, inv2.id);
    assert.equal(after.status, "failed");
    assert.match(after.error, /forced_evidence_failure/);
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM evidence WHERE investigation_id = ?")
      .get(inv2.id).n;
    assert.equal(count, 0, "a transação deve reverter o INSERT da evidência");
  });
});

// Teardown
after(async () => {
  await new Promise((resolve, reject) => app.close((error) => (error ? reject(error) : resolve())));
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
