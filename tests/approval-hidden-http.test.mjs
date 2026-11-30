import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "approval-hidden-http-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
const { db, auth } = await import("../server/db.js");
const { createApp } = await import("../server/index.js");
const password = "senha-muito-forte-1";
auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "ana", password });
const ana = auth.login({ username: "ana", password, ip: "127.0.0.1" });
const principal = auth.validateSession(ana.sid);
auth.createAdmin(principal, { username: "bia", password, currentPassword: password });
const bia = auth.login({ username: "bia", password, ip: "127.0.0.1" });
for (const status of ["denied", "pending", "running"]) {
  db.prepare(
    "INSERT INTO approvals (id, command, status, output, created_at) VALUES (?, 'cmd', ?, 'proof', 't')",
  ).run(status, status);
  db.prepare(
    "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('approval', ?, ?, 't', 'created')",
  ).run(status, principal.adminId);
}

test("DELETE exige sessão, CSRF e owner; só oculta rejeitadas e é idempotente", async () => {
  const app = createApp();
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${app.address().port}/api/approvals/`;
  const headers = (login, csrf = true) => ({
    origin: "http://localhost:8080",
    cookie: `jarvis_sid=${login.sid}`,
    ...(csrf ? { "x-jarvis-csrf": login.csrf } : {}),
  });
  const del = (id, h) => fetch(url + id, { method: "DELETE", headers: h });
  try {
    assert.equal((await del("denied", { origin: "http://localhost:8080" })).status, 401);
    assert.equal((await del("denied", headers(ana, false))).status, 403);
    assert.equal((await del("denied", headers(bia))).status, 404);
    assert.equal((await del("missing", headers(ana))).status, 404);
    assert.equal((await del("pending", headers(ana))).status, 409);
    assert.equal((await del("running", headers(ana))).status, 409);
    assert.equal((await del("denied", headers(ana))).status, 200);
    assert.equal((await del("denied", headers(ana))).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM approval_hidden").get().n, 1);
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM audit WHERE kind='approval.hidden'").get().n,
      1,
    );
    assert.equal(
      db.prepare("SELECT output FROM approvals WHERE id='denied'").get().output,
      "proof",
    );
    const list = await (await fetch(url.slice(0, -1), { headers: headers(ana) })).json();
    assert.equal(
      list.approvals.some((item) => item.id === "denied"),
      false,
    );
  } finally {
    app.closeAllConnections();
    await new Promise((resolve) => app.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
