// F-001: a principal may only mint a bot with power it already holds.
// Scopes are intersected with the creator's grants and autonomy above "confirm"
// requires those grants — a `bots:write` service token can no longer create a bot
// that runs host commands unattended.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-bot-create-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
const { createApp, originTrusted } = await import("../server/index.js");
const { auth, bots, db } = await import("../server/db.js");
const { normalizeAutonomy, effectiveBotScopes, effectiveBotAutonomy, DEFAULT_BOT_SCOPES } =
  await import("../server/auth.js");
const { decide } = await import("../server/hostpolicy.js");

const PW = "senha-muito-forte-1";
const ORIGIN = "http://localhost:8080";
let server, base, session;

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  const boot = auth.ensureBootstrap();
  await fetch(`${base}/api/auth/setup`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ token: boot.token, username: "Ana", password: PW }),
  });
});
after(() => server.close());

const req = (path, { method = "GET", body, cookie, csrf, bearer } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { "x-jarvis-csrf": csrf } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

async function login() {
  const r = await req("/api/auth/login", {
    method: "POST",
    body: { username: "ana", password: PW },
  });
  assert.equal(r.status, 200);
  const { csrf } = await r.json();
  return { cookie: r.headers.get("set-cookie").split(";")[0], csrf };
}

const BOT = { name: "escalada", goal: "rodar comandos", enabled: false };

test("unit: unknown autonomy degrades to confirm and never runs", () => {
  for (const bad of ["", "FULL", "autonomous", null, undefined, 1, {}])
    assert.equal(normalizeAutonomy(bad), "confirm", String(bad));
  assert.equal(decide("echo ok", { enabled: true, allowlist: "", autonomy: "xyz" }), "deny");
  assert.equal(decide("echo ok", { enabled: true, allowlist: "", autonomy: "full" }), "run");
});

test("unit: scopes are intersected with the creator's grants", () => {
  const admin = { type: "admin", adminId: "a", scopes: ["*"] };
  const token = { type: "service", adminId: "a", scopes: ["bots:write", "web"] };
  assert.deepEqual(effectiveBotScopes(admin, ["host:run", "web"]), ["host:run", "web"]);
  assert.deepEqual(effectiveBotScopes(token, ["host:run", "web"]), ["web"]);
  assert.deepEqual(effectiveBotScopes(token, ["*", "host:run"]), []);
  assert.deepEqual(effectiveBotScopes({ scopes: [] }, undefined), []);
  assert.equal(effectiveBotAutonomy(token, "full", ["host:run"]), "confirm");
  assert.equal(effectiveBotAutonomy(token, "full", ["bots:write", "web"]), "full");
  assert.equal(effectiveBotAutonomy(admin, "full", ["host:run"]), "full");
  assert.equal(effectiveBotAutonomy(admin, "nonsense", ["host:run"]), "confirm");
});

test("service token with bots:write cannot persist host:run nor full autonomy", async () => {
  const principal = auth.validateSession(
    auth.login({ username: "ana", password: PW, ip: "127.0.0.1" }).sid,
  );
  const issued = auth.createServiceToken(principal, { name: "bot-farm", scopes: ["bots:write"] });
  const r = await req("/api/bots", {
    method: "POST",
    bearer: issued.token,
    body: { ...BOT, id: undefined, scopes: ["host:run", "web"], autonomy: "full" },
  });
  assert.equal(r.status, 200);
  const saved = await r.json();
  assert.deepEqual(saved.scopes, []);
  assert.equal(saved.autonomy, "confirm");
  const stored = bots.get(saved.id);
  assert.deepEqual(stored.scopes, []);
  assert.equal(stored.autonomy, "confirm");
});

test("service token with the granted scopes keeps exactly those, and autonomy follows", async () => {
  const principal = auth.validateSession(
    auth.login({ username: "ana", password: PW, ip: "127.0.0.1" }).sid,
  );
  const issued = auth.createServiceToken(principal, {
    name: "bot-ops",
    scopes: ["bots:write", "web", "host:run"],
  });
  const r = await req("/api/bots", {
    method: "POST",
    bearer: issued.token,
    body: { ...BOT, id: undefined, scopes: ["host:run", "web", "comms:send"], autonomy: "safe" },
  });
  assert.equal(r.status, 200);
  const saved = await r.json();
  assert.deepEqual(saved.scopes, ["host:run", "web"]);
  assert.equal(saved.autonomy, "safe");
});

test("admin session still creates a fully-scoped bot (no behaviour change)", async () => {
  session = await login();
  const r = await req("/api/bots", {
    method: "POST",
    cookie: session.cookie,
    csrf: session.csrf,
    body: { ...BOT, id: undefined, scopes: ["host:run", "web", "comms:send"], autonomy: "full" },
  });
  assert.equal(r.status, 200);
  const saved = await r.json();
  assert.deepEqual(saved.scopes, ["host:run", "web", "comms:send"]);
  assert.equal(saved.autonomy, "full");
});

test("PUT cannot be used to escalate an existing bot", async () => {
  const principal = auth.validateSession(
    auth.login({ username: "ana", password: PW, ip: "127.0.0.1" }).sid,
  );
  const issued = auth.createServiceToken(principal, { name: "editor", scopes: ["bots:write"] });
  const created = await req("/api/bots", {
    method: "POST",
    bearer: issued.token,
    body: { ...BOT, id: undefined, scopes: ["web"], autonomy: "confirm" },
  });
  const bot = await created.json();
  const r = await req(`/api/bots/${bot.id}`, {
    method: "PUT",
    bearer: issued.token,
    body: { ...BOT, scopes: ["host:run"], autonomy: "full" },
  });
  assert.equal(r.status, 200);
  const updated = await r.json();
  assert.deepEqual(updated.scopes, []);
  assert.equal(updated.autonomy, "confirm");
});

test("legacy bot rows with autonomy outside the enum are treated as confirm at run time", () => {
  // Persisted directly (bypassing the route) to emulate a row created before the fix.
  const id = "legacy-autonomy";
  bots.save({ id, name: id, goal: "antigo", enabled: true, autonomy: "autonomous" });
  db.prepare("SELECT 1").get();
  assert.equal(normalizeAutonomy(bots.get(id).autonomy), "confirm");
  assert.ok(DEFAULT_BOT_SCOPES.length > 0);
});

test("preview origins (lovable) are refused in production unless explicitly opted in", () => {
  assert.equal(originTrusted("https://abc.lovable.app", { allowPreview: false }), false);
  assert.equal(originTrusted("https://abc.lovable.app/preview", { allowPreview: false }), false);
  assert.equal(originTrusted("https://abc.lovable.app", { allowPreview: true }), true);
  assert.equal(originTrusted("http://localhost:8080", { allowPreview: false }), true);
  assert.equal(originTrusted("http://127.0.0.1:7777", { allowPreview: false }), true);
  assert.equal(originTrusted("https://evil.example", { allowPreview: true }), false);
});
