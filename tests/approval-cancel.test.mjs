import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";

const dir = mkdtempSync(join(tmpdir(), "approval-cancel-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
const { db, auth } = await import("../server/db.js");
const { createApp } = await import("../server/index.js");
const { createPendingApproval } = await import("../server/approval-queue.js");
const { resolveApproval, cancelApproval, callTool } = await import("../server/tools.js");
const { updateSettings } = await import("../server/settings.js");
auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "ana",
  password: "senha-muito-forte-1",
});
const login = auth.login({ username: "ana", password: "senha-muito-forte-1", ip: "127.0.0.1" });
const principal = auth.validateSession(login.sid);
auth.createAdmin(principal, {
  username: "bia",
  password: "senha-muito-forte-1",
  currentPassword: "senha-muito-forte-1",
});
const biaLogin = auth.login({ username: "bia", password: "senha-muito-forte-1", ip: "127.0.0.1" });
const bia = auth.validateSession(biaLogin.sid);
updateSettings({ host: { enabled: true } }, { adminId: principal.adminId, allowGlobal: true });

test(
  "cancelamento exige owner verificado e CSRF, encerra grupo e preserva estado terminal",
  { skip: process.platform === "win32" && "Teste de grupo de processos POSIX (sh)" },
  async () => {
    const marker = join(dir, "child-survived");
    const ready = join(dir, "child-ready");
    const id = createPendingApproval({
      ownerId: principal.adminId,
      command: `printf 'saida-parcial\\n'; touch '${ready}'; (sleep 1; touch '${marker}') & wait`,
    });
    const running = resolveApproval(id, true, principal);
    for (let i = 0; i < 100 && !existsSync(ready); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(existsSync(ready));
    await assert.rejects(cancelApproval(id, { adminId: principal.adminId }), { code: "not_found" });
    await assert.rejects(cancelApproval(id, bia), { code: "not_found" });
    const app = createApp();
    await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
    try {
      const url = `http://127.0.0.1:${app.address().port}/api/approvals/${id}/cancel`;
      const headers = { origin: "http://localhost:8080", cookie: `jarvis_sid=${login.sid}` };
      assert.equal((await fetch(url, { method: "POST", headers })).status, 403);
      const response = await fetch(url, {
        method: "POST",
        headers: { ...headers, "x-jarvis-csrf": login.csrf },
      });
      assert.equal(response.status, 200);
      const cancelled = await response.json();
      assert.equal(cancelled.outcome, "unknown");
      assert.match(cancelled.output, /saida-parcial/);
      assert.ok(cancelled.output.length <= 2000);
      const resolved = await running;
      assert.equal(resolved.status, "interrupted");
      assert.match(resolved.output, /saida-parcial/);
      const stored = db.prepare("SELECT status, output FROM approvals WHERE id = ?").get(id);
      assert.equal(stored.status, "interrupted");
      assert.match(stored.output, /saida-parcial/);
      assert.deepEqual(
        {
          ...db
            .prepare("SELECT state, verification FROM execution_evidence WHERE approval_id = ?")
            .get(id),
        },
        { state: "unknown", verification: "unknown" },
      );
      await assert.rejects(cancelApproval(id, principal), { code: "not_running" });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      assert.equal(existsSync(marker), false);
    } finally {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
  },
);

test("cancelamento não espera indefinidamente pipe herdado por processo fora do grupo", async (t) => {
  if (process.platform !== "linux") return t.skip("requer setsid no Linux");
  const ready = join(dir, "escaped-ready");
  const exited = join(dir, "escaped-exited");
  const script = `require('fs').writeFileSync(${JSON.stringify(ready)}, String(process.pid)); setTimeout(() => { require('fs').writeFileSync(${JSON.stringify(exited)}, 'exit'); }, 3000)`;
  const encoded = Buffer.from(script).toString("base64");
  const id = createPendingApproval({
    ownerId: principal.adminId,
    command: `setsid '${process.execPath}' -e 'eval(Buffer.from("${encoded}","base64").toString())' & wait`,
  });
  const running = resolveApproval(id, true, principal);
  let pid;
  try {
    for (let i = 0; i < 200 && !existsSync(ready); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(existsSync(ready));
    pid = Number((await import("node:fs")).readFileSync(ready, "utf8"));
    const start = Date.now();
    const cancelled = await cancelApproval(id, principal);
    assert.ok(Date.now() - start < 2200, "cancelamento deve respeitar prazo");
    assert.equal(cancelled.outcome, "unknown");
    assert.equal((await running).status, "interrupted");
    const before = { ...db.prepare("SELECT status, output FROM approvals WHERE id = ?").get(id) };
    for (let i = 0; i < 400 && !existsSync(exited); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(existsSync(exited));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(
      { ...db.prepare("SELECT status, output FROM approvals WHERE id = ?").get(id) },
      before,
    );
    assert.deepEqual(
      db
        .prepare("SELECT state FROM execution_evidence WHERE approval_id = ?")
        .all(id)
        .map((r) => r.state),
      ["unknown"],
    );
  } finally {
    if (!pid && existsSync(ready))
      pid = Number((await import("node:fs")).readFileSync(ready, "utf8"));
    if (pid && !existsSync(exited)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
    }
    await running;
  }
});

test("cancelamento externo é incerto e conclusão tardia não sobrescreve estado", async () => {
  let respond, received;
  const requestReceived = new Promise((resolve) => {
    received = resolve;
  });
  const stub = createServer((req, res) => {
    respond = () => res.end(JSON.stringify({ conversation_id: "x", status: "running" }));
    req.resume();
    req.on("end", received);
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  try {
    updateSettings(
      {
        integrations: {
          openhands: {
            enabled: true,
            kind: "http",
            command: `http://127.0.0.1:${stub.address().port}`,
          },
        },
      },
      { adminId: principal.adminId, allowGlobal: true },
    );
    const ctx = { autonomy: "confirm", pending: [], principal };
    await callTool("openhands_task", { task: "teste" }, ctx);
    const id = ctx.pending[0].id;
    const running = resolveApproval(id, true, principal);
    await requestReceived;
    const cancelled = await cancelApproval(id, principal);
    assert.equal(cancelled.outcome, "unknown");
    assert.match(cancelled.output, /operação externa pode continuar/);
    assert.deepEqual(
      {
        ...db
          .prepare("SELECT state, verification FROM execution_evidence WHERE approval_id = ?")
          .get(id),
      },
      { state: "unknown", verification: "unknown" },
    );
    respond();
    const resolved = await running;
    assert.equal(resolved.status, "interrupted");
    assert.match(resolved.output, /operação externa pode continuar/);
    assert.equal(
      db.prepare("SELECT status FROM approvals WHERE id = ?").get(id).status,
      "interrupted",
    );
    assert.deepEqual(
      db
        .prepare("SELECT state FROM execution_evidence WHERE approval_id = ?")
        .all(id)
        .map((r) => r.state),
      ["unknown"],
    );
  } finally {
    stub.closeAllConnections();
    await new Promise((resolve) => stub.close(resolve));
  }
});
