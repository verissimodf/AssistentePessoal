// Audit isolation: the append-only audit table has no owner column, so the API must derive
// ownership from the sanitized detail fields and never expose unowned/global events to a
// personal query. Two admins and their service tokens are exercised end-to-end.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-audit-owner-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { createApp } = await import("../server/index.js");
const { auth, db, audit } = await import("../server/db.js");

const PW = "senha-muito-forte-1";
const ORIGIN = "http://localhost:8080";
let server, base;
const A = {};
const B = {};
let tokenA, tokenB;

const req = (path, { method = "GET", body, s, bearer } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(s ? { cookie: s.cookie, "x-jarvis-csrf": s.csrf } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

async function login(username, password) {
  const r = await req("/api/auth/login", { method: "POST", body: { username, password } });
  assert.equal(r.status, 200);
  const j = await r.json();
  return { cookie: r.headers.get("set-cookie").split(";")[0], csrf: j.csrf };
}

const listAudit = async (opts) => {
  const r = await req("/api/audit", opts);
  assert.equal(r.status, 200);
  return r.json();
};

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;

  const bootstrap = await auth.ensureBootstrap();
  const adminA = await auth.setupFirstAdmin({
    token: bootstrap.token,
    username: "ana",
    password: PW,
  });
  const adminB = await auth.createAdmin(
    { adminId: adminA.id },
    { username: "bia", password: PW, currentPassword: PW },
  );
  A.id = adminA.id;
  B.id = adminB.id;
  Object.assign(A, await login("ana", PW));
  Object.assign(B, await login("bia", PW));

  assert.equal(
    (await req("/api/auth/reauth", { method: "POST", body: { password: PW }, s: A })).status,
    200,
  );
  assert.equal(
    (await req("/api/auth/reauth", { method: "POST", body: { password: PW }, s: B })).status,
    200,
  );

  const tokenARes = await req("/api/auth/tokens", {
    method: "POST",
    body: { name: "audit-a", scopes: ["audit:read"] },
    s: A,
  });
  assert.equal(tokenARes.status, 200);
  tokenA = (await tokenARes.json()).token;
  const tokenBRes = await req("/api/auth/tokens", {
    method: "POST",
    body: { name: "audit-b", scopes: ["audit:read"] },
    s: B,
  });
  assert.equal(tokenBRes.status, 200);
  tokenB = (await tokenBRes.json()).token;

  audit("test.a", { admin: A.id, status: "ok" });
  audit("test.b", { admin: B.id, status: "ok" });
  audit("test.by.a", { by: A.id });
  audit("test.adminId.a", { adminId: A.id });
  audit("test.transfer", { fromAdmin: A.id, toAdmin: B.id });
  audit("test.unowned", { status: "ok", count: 1 });
  audit("test.global", { status: "ok" });
  // Legacy row written directly, with the same sanitized JSON shape as historical events.
  db.prepare("INSERT INTO audit (at, kind, detail) VALUES (?, ?, ?)").run(
    "2025-01-01T00:00:00.000Z",
    "test.legacy.a",
    JSON.stringify({ admin: A.id }),
  );
});

after(() => server.close());

test("admin A only receives events attributable to A", async () => {
  const rows = await listAudit({ s: A });
  const kinds = new Set(rows.map((r) => r.kind));
  assert.ok(kinds.has("test.a"));
  assert.ok(kinds.has("test.by.a"));
  assert.ok(kinds.has("test.adminId.a"));
  assert.ok(kinds.has("test.transfer"), "transfer belongs to both participants");
  assert.ok(kinds.has("test.legacy.a"));
  assert.equal(kinds.has("test.b"), false);
  assert.equal(kinds.has("test.unowned"), false);
  assert.equal(kinds.has("test.global"), false);
});

test("admin B only receives events attributable to B", async () => {
  const rows = await listAudit({ s: B });
  const kinds = new Set(rows.map((r) => r.kind));
  assert.ok(kinds.has("test.b"));
  assert.ok(kinds.has("test.transfer"), "transfer belongs to both participants");
  assert.equal(kinds.has("test.a"), false);
  assert.equal(kinds.has("test.by.a"), false);
  assert.equal(kinds.has("test.adminId.a"), false);
  assert.equal(kinds.has("test.legacy.a"), false);
  assert.equal(kinds.has("test.unowned"), false);
  assert.equal(kinds.has("test.global"), false);
});

test("service token of A sees only A; service token of B sees only B", async () => {
  const a = new Set((await listAudit({ bearer: tokenA })).map((r) => r.kind));
  const b = new Set((await listAudit({ bearer: tokenB })).map((r) => r.kind));
  assert.ok(a.has("test.a"));
  assert.equal(a.has("test.b"), false);
  assert.ok(b.has("test.b"));
  assert.equal(b.has("test.a"), false);
  assert.equal(b.has("test.unowned"), false);
  assert.equal(b.has("test.global"), false);
});

test("unauthenticated and query-param escalation cannot read global audit", async () => {
  const anonymous = await req("/api/audit");
  assert.equal(anonymous.status, 401);

  const baseline = new Set((await listAudit({ s: A })).map((r) => r.kind));
  const r = await req(`/api/audit?scope=all&adminId=${encodeURIComponent(B.id)}`, { s: A });
  assert.equal(r.status, 200);
  const params = new Set((await r.json()).map((row) => row.kind));
  assert.equal(params.has("test.b"), false);
  assert.equal(params.has("test.unowned"), false);
  assert.equal(params.has("test.global"), false);
  assert.deepEqual([...params].sort(), [...baseline].sort());
});

test("reading audit does not mutate or delete append-only rows", async () => {
  const before = db.prepare("SELECT COUNT(*) AS n FROM audit").get().n;
  const first = await listAudit({ s: A });
  const second = await listAudit({ s: B });
  const after = db.prepare("SELECT COUNT(*) AS n FROM audit").get().n;
  assert.equal(after, before);
  assert.ok(first.length > 0);
  assert.ok(second.length > 0);
  const legacy = db
    .prepare("SELECT detail FROM audit WHERE kind = 'test.legacy.a' AND at = ?")
    .get("2025-01-01T00:00:00.000Z");
  assert.deepEqual(JSON.parse(legacy.detail), { admin: A.id });
});
