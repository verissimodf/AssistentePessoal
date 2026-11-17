// Tests for Hub 3: Executive Calendar and Agenda (calendar-executive.test.mjs)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-cal-exec-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { createApp } = await import("../server/index.js");
const { auth } = await import("../server/db.js");

const PW = "senha-muito-forte-agenda";
const ORIGIN = "http://localhost:8080";
let server, base;
const S = {};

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

const json = async (res) => ({ status: res.status, body: await res.json() });

async function login(u, t) {
  const r = await req("/api/auth/login", { method: "POST", body: { username: u, password: PW } });
  assert.equal(r.status, 200);
  const j = await r.json();
  Object.assign(t, {
    cookie: r.headers.get("set-cookie").split(";")[0],
    csrf: j.csrf,
    id: j.admin.id,
  });
}

before(async () => {
  const app = createApp();
  await new Promise((res) => {
    server = app.listen(0, "127.0.0.1", () => {
      base = `http://127.0.0.1:${server.address().port}`;
      res();
    });
  });

  auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "kayla", password: PW });
  await login("kayla", S);
});

after(() => server?.close());

test("calendar: creates event and auto-provisions default account", async () => {
  const res = await json(
    await req("/api/calendar/events", {
      method: "POST",
      s: S,
      body: {
        title: "Alinhamento Estratégico Kayla",
        starts_at_utc: "2026-11-20T14:00:00Z",
        ends_at_utc: "2026-11-20T15:00:00Z",
      },
    }),
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.title, "Alinhamento Estratégico Kayla");
  assert.equal(res.body.status, "confirmed");
});

test("calendar: lists all events sorted by starts_at_utc", async () => {
  const res = await json(await req("/api/calendar/events", { s: S }));
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body));
  assert.ok(res.body.length >= 1);
  assert.equal(res.body[0].title, "Alinhamento Estratégico Kayla");
});

test("calendar: detects conflicts between overlapping events", async () => {
  // Create an overlapping event
  await req("/api/calendar/events", {
    method: "POST",
    s: S,
    body: {
      title: "Reunião de Diretoria (Conflitante)",
      starts_at_utc: "2026-11-20T14:30:00Z",
      ends_at_utc: "2026-11-20T15:30:00Z",
    },
  });

  const conflicts = await json(await req("/api/calendar/conflicts", { s: S }));
  assert.equal(conflicts.status, 200);
  assert.ok(Array.isArray(conflicts.body));
  assert.ok(conflicts.body.length >= 1);
  assert.equal(conflicts.body[0].kind, "overlap");
});

test("calendar: exports standard RFC 5545 iCalendar data", async () => {
  const res = await req("/api/calendar/ics", { s: S });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("content-type")?.includes("text/calendar"));
  const text = await res.text();
  assert.ok(text.includes("BEGIN:VCALENDAR"));
  assert.ok(text.includes("Alinhamento Estratégico Kayla"));
  assert.ok(text.includes("END:VCALENDAR"));
});
