// Fase 1 — Backend Verification Suite:
// 1. /api/chat/stream token-by-token NDJSON (delta, tool_start, tool_end) + backward compat + /api/chat fallback
// 2. Microsoft OAuth Calendar scopes (Calendars.Read / Calendars.ReadWrite)
// 3. Google Calendar incremental syncToken + 410 reset, Outlook Graph, CalDAV (+ SSRF), neutral ICS
// 4. create_calendar_event & check_availability tools (conflicts, owner isolation, TOOL_SCOPES) + /api/calendar/availability
// 5. cal_account ownership transfer cascading cal_events & cal_conflicts owner_admin_id
// 6. mail-cloudflare.js zero hardcoded Laytech defaults
// 7. mail-imap.js genuine RFC 2045/2046 MIME multipart parser (alternative, mixed, nested, base64, QP, charsets, RFC 2047)
// 8. D9 confirm === "ENVIAR" strictly preserved
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const dir = mkdtempSync(join(tmpdir(), "jarvis-fase1-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { auth, db, now, agents } = await import("../server/db.js");
const { updateSettings } = await import("../server/settings.js");
const { createApp } = await import("../server/index.js");
const { beginOAuth, completeOAuth } = await import("../server/oauth.js");
const {
  getCalendarProvider,
  listCalendarProviders,
  connectCalendarAccount,
  createCalendarEvent,
  checkAvailability,
  exportIcs,
  listAllConflicts,
} = await import("../server/calendar.js");
const { createIntegration } = await import("../server/integrations.js");
const { assignNew, transferResources } = await import("../server/ownership.js");
const { callTool, TOOL_DEFS } = await import("../server/tools.js");
const { TOOL_SCOPES } = await import("../server/auth.js");
const { DEFAULT_MAILFLARE_URL, DEFAULT_MAIL_FROM, createCloudflareMailTransport } =
  await import("../server/mail-cloudflare.js");
const { rawToBody, parseMimeMessage, decodeRfc2047 } = await import("../server/mail-imap.js");
const { createMailService, MailError } = await import("../server/mail.js");

const PW = "senha-muito-forte-fase1";
const ORIGIN = "http://localhost:8080";
let server, base, SA, SB, adminA, adminB, providerFixture;

let streamMode = "sse-tokens";
let llmTurn = 0;

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (!url.includes("/chat/completions")) return realFetch(input, init);
  const reqBody = init?.body ? JSON.parse(String(init.body)) : {};
  llmTurn++;

  if (streamMode === "sse-tokens") {
    assert.equal(reqBody.stream, true, "streaming request should pass stream: true");
    return makeSseResponse([
      'data: {"choices":[{"delta":{"role":"assistant","content":"Olá "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Kayla"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" HUD!"}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
  }

  if (streamMode === "sse-tool-then-text") {
    if (llmTurn % 2 === 1) {
      return makeSseResponse([
        'data: {"choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_avail_1","type":"function","function":{"name":"check_availability","arguments":"{\\"durationMinutes\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"30}"}}]}}]}\n\n',
        "data: [DONE]\n\n",
      ]);
    }
    return makeSseResponse([
      'data: {"choices":[{"delta":{"content":"Agenda "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"verificada."}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
  }

  // Non-streaming fallback (POST /api/chat)
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content: "resposta-fallback-chat" } }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

const req = (path, { method = "GET", body, s } = {}) =>
  realFetch(base + path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(s ? { cookie: s.cookie, "x-jarvis-csrf": s.csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

async function login(username, password) {
  const r = await req("/api/auth/login", { method: "POST", body: { username, password } });
  assert.equal(r.status, 200);
  const j = await r.json();
  return {
    cookie: (r.headers.get("set-cookie") || "").split(";")[0],
    csrf: j.csrf,
    id: j.admin.id,
  };
}

before(async () => {
  const { startProviderFixture } = await import("./provider-fixture.mjs");
  providerFixture = await startProviderFixture((...args) => globalThis.fetch(...args));
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;

  auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "adminA", password: PW });
  SA = await login("adminA", PW);
  adminA = SA.id;

  const createdB = auth.createAdmin(
    { adminId: adminA },
    { username: "adminB", password: PW, currentPassword: PW },
  );
  SB = await login("adminB", PW);
  adminB = SB.id || createdB.id;

  updateSettings(
    {
      providers: {
        ollama: { enabled: true, model: "stub-stream-model", baseUrl: providerFixture.base },
      },
    },
    { adminId: adminA },
  );
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise((r) => server.close(r));
  await providerFixture.close();
});

// ---------- 1. Token-by-token Streaming + Structured Tool Events + Fallback ----------

test("1.1 /api/chat/stream emits token-by-token delta events and keeps backward compat + x-accel-buffering", async () => {
  streamMode = "sse-tokens";
  llmTurn = 0;
  const r = await req("/api/chat/stream", {
    method: "POST",
    s: SA,
    body: { message: "teste streaming tokens", clientMsgId: randomUUID() },
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/x-ndjson");
  assert.equal(r.headers.get("x-accel-buffering"), "no");

  const events = (await r.text())
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

  const deltas = events.filter((e) => e.type === "delta");
  assert.equal(deltas.length, 3, "should emit 3 distinct token delta events");
  assert.equal(deltas.map((d) => d.text).join(""), "Olá Kayla HUD!");
  assert.ok(events.some((e) => e.type === "progress" && typeof e.step === "number"));
  const finalEv = events.at(-1);
  assert.equal(finalEv.type, "final");
  assert.equal(finalEv.exchange.reply, "Olá Kayla HUD!");
});

test("1.2 /api/chat/stream emits structured tool_start and tool_end around tool execution + deltas on final turn", async () => {
  // Create an agent with check_availability enabled
  const agentId = randomUUID();
  agents.save({
    id: agentId,
    name: "AgendaAgent",
    provider: "ollama",
    model: "stub-stream-model",
    instructions: "Você verifica a agenda.",
    tools: ["check_availability"],
    active: true,
  });
  assignNew("agent", agentId, adminA);

  streamMode = "sse-tool-then-text";
  llmTurn = 0;
  const r = await req("/api/chat/stream", {
    method: "POST",
    s: SA,
    body: { message: "tenho horário livre?", agentId, clientMsgId: randomUUID() },
  });
  assert.equal(r.status, 200);
  const events = (await r.text())
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

  const startIdx = events.findIndex((e) => e.type === "tool_start");
  const endIdx = events.findIndex((e) => e.type === "tool_end");
  const legacyToolIdx = events.findIndex(
    (e) => e.type === "progress" && e.tool === "check_availability",
  );
  assert.ok(startIdx >= 0, "tool_start event must be emitted");
  assert.ok(endIdx > startIdx, "tool_end must follow tool_start");
  assert.ok(legacyToolIdx > startIdx, "legacy progress tool event preserved");

  assert.equal(events[startIdx].tool, "check_availability");
  assert.deepEqual(events[startIdx].args, { durationMinutes: 30 });
  assert.equal(events[endIdx].tool, "check_availability");
  assert.equal(events[endIdx].ok, true);
  assert.equal(typeof events[endIdx].durationMs, "number");
  assert.ok(events[endIdx].durationMs >= 0);

  const deltas = events.filter((e) => e.type === "delta");
  assert.equal(deltas.map((d) => d.text).join(""), "Agenda verificada.");
  assert.equal(events.at(-1).type, "final");
  assert.equal(events.at(-1).exchange.reply, "Agenda verificada.");
});

test("1.3 POST /api/chat remains intact as non-streaming fallback", async () => {
  streamMode = "json-fallback";
  const r = await req("/api/chat", {
    method: "POST",
    s: SA,
    body: { message: "oi fallback", clientMsgId: randomUUID() },
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.reply, "resposta-fallback-chat");
});

// ---------- 2. Microsoft OAuth Calendar Scopes ----------

test("2. SCOPE.microsoft includes Calendars.Read and Calendars.ReadWrite when includeSend is true", () => {
  const env = {
    MICROSOFT_OAUTH_CLIENT_ID: "ms-client",
    MICROSOFT_OAUTH_CLIENT_SECRET: "ms-secret",
    MICROSOFT_OAUTH_REDIRECT_URI: "https://kayla.example/api/oauth/callback",
  };
  const readOnly = beginOAuth(adminA, "microsoft", { includeSend: false, env });
  const readScopes = new URL(readOnly.authorizationUrl).searchParams.get("scope").split(" ");
  assert.ok(readScopes.includes("Calendars.Read"), "read scope must include Calendars.Read");
  assert.ok(
    !readScopes.includes("Calendars.ReadWrite"),
    "read-only must not include Calendars.ReadWrite",
  );

  const withWrite = beginOAuth(adminA, "microsoft", { includeSend: true, env });
  const writeScopes = new URL(withWrite.authorizationUrl).searchParams.get("scope").split(" ");
  assert.ok(writeScopes.includes("Calendars.Read"));
  assert.ok(writeScopes.includes("Calendars.ReadWrite"));
  assert.ok(writeScopes.includes("Mail.Send"));
});

// ---------- 3. Calendar Providers: Google syncToken/410, Outlook Graph, CalDAV, Neutral ICS ----------

async function seedOAuthConnection(adminId, provider) {
  const env =
    provider === "google"
      ? {
          GOOGLE_OAUTH_CLIENT_ID: "g-id",
          GOOGLE_OAUTH_CLIENT_SECRET: "g-sec",
          GOOGLE_OAUTH_REDIRECT_URI: "https://kayla.example/cb",
        }
      : {
          MICROSOFT_OAUTH_CLIENT_ID: "ms-id",
          MICROSOFT_OAUTH_CLIENT_SECRET: "ms-sec",
          MICROSOFT_OAUTH_REDIRECT_URI: "https://kayla.example/cb",
        };
  const started = beginOAuth(adminId, provider, { includeSend: true, env });
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await completeOAuth({
    state,
    code: "test-code",
    env,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.includes("/token")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: `${provider}-init-access`,
            refresh_token: `${provider}-refresh-tok`,
            scope: "Calendars.ReadWrite",
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: `${provider}-u1`,
          email: `${provider}@example.test`,
          mail: `${provider}@example.test`,
          userPrincipalName: `${provider}@example.test`,
        }),
      };
    },
  });
}

test("3.1 Google Calendar incremental syncToken + HTTP 410 Gone full-sync reset + createEvent", async () => {
  await seedOAuthConnection(adminA, "google");
  const google = getCalendarProvider("google");
  assert.ok(listCalendarProviders().includes("google"));
  assert.ok(listCalendarProviders().includes("outlook"));
  assert.ok(listCalendarProviders().includes("caldav"));

  // Mock OAuth token refresh endpoint via global fetch? Better: set env + mock token fetch
  process.env.GOOGLE_OAUTH_CLIENT_ID = "g-id";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "g-sec";
  process.env.GOOGLE_OAUTH_REDIRECT_URI = "https://kayla.example/cb";

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "g-access-tok" }), { status: 200 });
    }
    return origFetch(url);
  };

  try {
    const requestedUrls = [];
    const mockCalFetch = async (url, init = {}) => {
      requestedUrls.push({ url: String(url), method: init.method || "GET" });
      if (String(url).includes("syncToken=expired_tok")) {
        return new Response("Gone", { status: 410 });
      }
      if (init.method === "POST") {
        return new Response(
          JSON.stringify({
            id: "g-ev-new",
            summary: "Reunião Google",
            start: { dateTime: "2026-12-10T10:00:00Z", timeZone: "UTC" },
            end: { dateTime: "2026-12-10T11:00:00Z", timeZone: "UTC" },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          nextSyncToken: "sync_tok_v2",
          items: [
            {
              id: "g-1",
              summary: "Standup",
              start: { dateTime: "2026-12-10T09:00:00Z", timeZone: "UTC" },
              end: { dateTime: "2026-12-10T09:30:00Z", timeZone: "UTC" },
              status: "confirmed",
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await google.listEvents(
      { owner_admin_id: adminA },
      { sinceCursor: "expired_tok", fetchFn: mockCalFetch },
    );
    assert.equal(res.fullSyncReset, true, "410 Gone should trigger fullSyncReset");
    assert.equal(res.nextCursor, "sync_tok_v2");
    assert.equal(res.events.length, 1);
    assert.equal(res.events[0].starts_at_utc, "2026-12-10T09:00:00.000Z");
    assert.ok(requestedUrls[0].url.includes("syncToken=expired_tok"));
    assert.ok(!requestedUrls[1].url.includes("syncToken="));

    const created = await google.createEvent(
      { owner_admin_id: adminA },
      {
        title: "Reunião Google",
        starts_at_utc: "2026-12-10T10:00:00Z",
        ends_at_utc: "2026-12-10T11:00:00Z",
      },
      { fetchFn: mockCalFetch },
    );
    assert.equal(created.external_id, "g-ev-new");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("3.2 Outlook Graph provider: healthCheck, listEvents deltaLink + 410 reset, createEvent", async () => {
  await seedOAuthConnection(adminA, "microsoft");
  process.env.MICROSOFT_OAUTH_CLIENT_ID = "ms-id";
  process.env.MICROSOFT_OAUTH_CLIENT_SECRET = "ms-sec";
  process.env.MICROSOFT_OAUTH_REDIRECT_URI = "https://kayla.example/cb";

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("login.microsoftonline.com")) {
      return new Response(JSON.stringify({ access_token: "ms-access-tok" }), { status: 200 });
    }
    return origFetch(url);
  };

  try {
    const outlook = getCalendarProvider("outlook");
    const mockFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith("/me/calendar")) return new Response("{}", { status: 200 });
      if (u.includes("expired-delta")) return new Response("Gone", { status: 410 });
      if (init.method === "POST" && u.endsWith("/me/events")) {
        return new Response(
          JSON.stringify({
            id: "ms-ev-1",
            subject: "Board Review",
            start: { dateTime: "2026-12-11T14:00:00", timeZone: "UTC" },
            end: { dateTime: "2026-12-11T15:00:00", timeZone: "UTC" },
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          "@odata.deltaLink":
            "https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=tok2",
          value: [
            {
              id: "ms-1",
              subject: "Sync Outlook",
              start: { dateTime: "2026-12-11T10:00:00", timeZone: "UTC" },
              end: { dateTime: "2026-12-11T10:45:00", timeZone: "UTC" },
              isCancelled: false,
            },
          ],
        }),
        { status: 200 },
      );
    };

    const health = await outlook.healthCheck({ owner_admin_id: adminA }, { fetchFn: mockFetch });
    assert.equal(health.ok, true);

    const synced = await outlook.listEvents(
      { owner_admin_id: adminA },
      { sinceCursor: "https://graph.microsoft.com/v1.0/expired-delta", fetchFn: mockFetch },
    );
    assert.equal(synced.fullSyncReset, true);
    assert.equal(synced.events.length, 1);
    assert.equal(synced.events[0].title, "Sync Outlook");
    assert.match(synced.nextCursor, /deltatoken=tok2/);

    const created = await outlook.createEvent(
      { owner_admin_id: adminA },
      {
        title: "Board Review",
        starts_at_utc: "2026-12-11T14:00:00Z",
        ends_at_utc: "2026-12-11T15:00:00Z",
      },
      { fetchFn: mockFetch },
    );
    assert.equal(created.external_id, "ms-ev-1");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("3.3 CalDAV provider: PROPFIND healthCheck, REPORT ICS parsing, PUT createEvent, and SSRF guard", async () => {
  const caldav = getCalendarProvider("caldav");
  const account = {
    owner_admin_id: adminA,
    config: {
      url: "https://caldav.example.org/calendars/user/default",
      username: "u",
      password: "p",
    },
  };
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method });
    if (init.method === "PROPFIND") return new Response("<multistatus/>", { status: 207 });
    if (init.method === "REPORT") {
      const xml = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
        <d:response><d:propstat><d:prop>
          <c:calendar-data>BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:cdav-1@example.org\r\nSUMMARY:CalDAV Meeting\r\nDTSTART:20261212T130000Z\r\nDTEND:20261212T140000Z\r\nSTATUS:CONFIRMED\r\nEND:VEVENT\r\nEND:VCALENDAR</c:calendar-data>
        </d:prop></d:propstat></d:response>
      </d:multistatus>`;
      return new Response(xml, { status: 207, headers: { etag: '"etag-1"' } });
    }
    if (init.method === "PUT") return new Response("", { status: 201 });
    return new Response("not found", { status: 404 });
  };

  const health = await caldav.healthCheck(account, { fetchFn: mockFetch });
  assert.equal(health.ok, true);
  assert.equal(calls[0].method, "PROPFIND");

  const list = await caldav.listEvents(account, { fetchFn: mockFetch });
  assert.equal(list.events.length, 1);
  assert.equal(list.events[0].external_id, "cdav-1@example.org");
  assert.equal(list.events[0].title, "CalDAV Meeting");
  assert.equal(list.events[0].starts_at_utc, "2026-12-12T13:00:00.000Z");

  const created = await caldav.createEvent(
    account,
    {
      title: "Novo CalDAV",
      starts_at_utc: "2026-12-12T15:00:00Z",
      ends_at_utc: "2026-12-12T16:00:00Z",
    },
    { fetchFn: mockFetch },
  );
  assert.equal(created.title, "Novo CalDAV");
  assert.equal(calls.at(-1).method, "PUT");

  // SSRF guard: private IP must be blocked
  const ssrfHealth = await caldav.healthCheck(
    { owner_admin_id: adminA, config: { url: "http://127.0.0.1:8080/cal" } },
    { fetchFn: mockFetch },
  );
  assert.equal(ssrfHealth.ok, false);
});

test("3.4 exportIcs uses neutral portable defaults (zero hardcoded laytech) and honors env overrides", () => {
  createCalendarEvent(adminA, {
    title: "Evento Neutro",
    starts_at_utc: "2026-12-15T10:00:00Z",
    ends_at_utc: "2026-12-15T11:00:00Z",
  });
  const icsDefault = exportIcs(adminA);
  assert.ok(!/laytech/i.test(icsDefault), "exportIcs must not contain hardcoded laytech");
  assert.ok(icsDefault.includes("PRODID:-//Kayla//Executive Calendar//PT"));
  assert.ok(icsDefault.includes("@kayla.local"));

  process.env.JARVIS_ICS_PRODID = "-//Acme//Calendar//EN";
  process.env.JARVIS_ICS_DOMAIN = "acme.example";
  try {
    const icsCustom = exportIcs(adminA);
    assert.ok(icsCustom.includes("PRODID:-//Acme//Calendar//EN"));
    assert.ok(icsCustom.includes("@acme.example"));
  } finally {
    delete process.env.JARVIS_ICS_PRODID;
    delete process.env.JARVIS_ICS_DOMAIN;
  }
});

// ---------- 4. create_calendar_event & check_availability Tools + Scope + Isolation ----------

test("4. create_calendar_event & check_availability: conflict detection, owner isolation, TOOL_SCOPES, HTTP route", async () => {
  assert.ok(TOOL_DEFS.create_calendar_event);
  assert.ok(TOOL_DEFS.check_availability);
  assert.equal(TOOL_SCOPES.create_calendar_event, "integrations:write");
  assert.equal(TOOL_SCOPES.check_availability, "comms:read");

  const principalA = auth.validateSession(SA.cookie.split("=").slice(1).join("="));
  const principalB = auth.validateSession(SB.cookie.split("=").slice(1).join("="));
  assert.ok(principalA && principalB, "real verified session principals");

  // Create two overlapping events for Admin A
  const ev1 = JSON.parse(
    await callTool(
      "create_calendar_event",
      {
        title: "Bloco Foco",
        starts_at_utc: "2026-12-20T09:00:00Z",
        ends_at_utc: "2026-12-20T10:00:00Z",
      },
      { principal: principalA },
    ),
  );
  assert.equal(ev1.title, "Bloco Foco");

  const ev2 = JSON.parse(
    await callTool(
      "create_calendar_event",
      {
        title: "Call Urgente",
        starts_at_utc: "2026-12-20T09:30:00Z",
        ends_at_utc: "2026-12-20T10:30:00Z",
      },
      { principal: principalA },
    ),
  );
  assert.ok(ev2.conflictsDetected >= 1, "overlapping event must record conflict in cal_conflicts");
  assert.ok(listAllConflicts(adminA).length >= 1);

  // Check availability for Admin A between 08:00 and 12:00
  const availA = JSON.parse(
    await callTool(
      "check_availability",
      { from: "2026-12-20T08:00:00Z", to: "2026-12-20T12:00:00Z", durationMinutes: 30 },
      { principal: principalA },
    ),
  );
  assert.equal(availA.available, true);
  assert.equal(availA.busy.length, 1, "overlapping busy slots merged into 09:00-10:30");
  assert.equal(availA.busy[0].start, "2026-12-20T09:00:00.000Z");
  assert.equal(availA.busy[0].end, "2026-12-20T10:30:00.000Z");
  assert.equal(availA.free.length, 2, "08:00-09:00 and 10:30-12:00 are free");

  // Owner isolation: Admin B sees 0 busy slots in the same window
  const availB = JSON.parse(
    await callTool(
      "check_availability",
      { from: "2026-12-20T08:00:00Z", to: "2026-12-20T12:00:00Z", durationMinutes: 30 },
      { principal: principalB },
    ),
  );
  assert.equal(availB.busy.length, 0);
  assert.equal(availB.free.length, 1);

  // Scope enforcement: service principal lacking integrations:write is denied create_calendar_event
  const readOnlyToken = { type: "token", adminId: adminA, scopes: ["comms:read"] };
  const deniedCreate = await callTool(
    "create_calendar_event",
    { title: "Forbidden", starts_at_utc: "2026-12-20T11:00:00Z" },
    { principal: readOnlyToken },
  );
  assert.match(deniedCreate, /permiss|autoriza|escopo|negad|forbidden/i);

  // Scope enforcement: token without comms:read is denied check_availability
  const noReadToken = { type: "token", adminId: adminA, scopes: ["web"] };
  const deniedAvail = await callTool(
    "check_availability",
    { from: "2026-12-20T08:00:00Z", to: "2026-12-20T12:00:00Z" },
    { principal: noReadToken },
  );
  assert.match(deniedAvail, /permiss|autoriza|escopo|negad|forbidden/i);

  // Authenticated HTTP route GET /api/calendar/availability
  const unauthRes = await req("/api/calendar/availability");
  assert.equal(unauthRes.status, 401);
  const authRes = await req(
    "/api/calendar/availability?from=2026-12-20T08:00:00Z&to=2026-12-20T12:00:00Z&durationMinutes=30",
    { s: SA },
  );
  assert.equal(authRes.status, 200);
  const authBody = await authRes.json();
  assert.equal(authBody.busy.length, 1);
  assert.equal(authBody.free.length, 2);
});

// ---------- 5. M0 Follow-up: cal_account Transfer Cascades cal_events & cal_conflicts ----------

test("5. transferResources(cal_account) cascades owner_admin_id to cal_events and cal_conflicts", () => {
  const integ = createIntegration(adminB, {
    kind: "calendar",
    adapter: "fixture",
    name: "Cal Transfer Test",
  });
  const acc = connectCalendarAccount(adminB, integ.id, {
    provider: "fixture",
    providerAccount: "transfer-acct",
  });
  const ev1 = createCalendarEvent(adminB, {
    accountId: acc.id,
    title: "Transferred Event 1",
    starts_at_utc: "2026-12-22T10:00:00Z",
    ends_at_utc: "2026-12-22T11:00:00Z",
  });
  const ev2 = createCalendarEvent(adminB, {
    accountId: acc.id,
    title: "Transferred Event 2 (Overlap)",
    starts_at_utc: "2026-12-22T10:30:00Z",
    ends_at_utc: "2026-12-22T11:30:00Z",
  });

  // Deactivate source adminB per transferResources invariant, then transfer cal_account to adminA
  db.prepare("UPDATE admins SET active = 0 WHERE id = ?").run(adminB);
  const res = transferResources(adminA, {
    from: adminB,
    to: adminA,
    type: "cal_account",
    ids: [acc.id],
    confirm: "TRANSFERIR",
  });
  assert.equal(res.ok, true);

  const row1 = db.prepare("SELECT owner_admin_id FROM cal_events WHERE id = ?").get(ev1.id);
  const row2 = db.prepare("SELECT owner_admin_id FROM cal_events WHERE id = ?").get(ev2.id);
  assert.equal(row1.owner_admin_id, adminA, "cal_events.owner_admin_id must cascade to adminA");
  assert.equal(row2.owner_admin_id, adminA);

  const conflicts = db
    .prepare("SELECT owner_admin_id FROM cal_conflicts WHERE account_id = ?")
    .all(acc.id);
  assert.ok(conflicts.length >= 1);
  assert.ok(
    conflicts.every((c) => c.owner_admin_id === adminA),
    "cal_conflicts.owner_admin_id must cascade to adminA",
  );
});

// ---------- 6. Portable Email (mail-cloudflare.js) ----------

test("6. mail-cloudflare.js has zero hardcoded Laytech defaults and respects env vars", async () => {
  assert.ok(
    !/laytech/i.test(DEFAULT_MAILFLARE_URL),
    "DEFAULT_MAILFLARE_URL must not contain laytech",
  );
  assert.ok(!/laytech/i.test(DEFAULT_MAIL_FROM), "DEFAULT_MAIL_FROM must not contain laytech");

  const transport = createCloudflareMailTransport({
    fetchClient: async (url, init) => ({
      ok: true,
      status: 200,
      async json() {
        return { id: "sent-portable-1", url, body: init?.body };
      },
    }),
  });

  // Without URL configured, fails closed with ENOTFOUND
  await assert.rejects(
    () => transport.list({ type: "cloudflare", enabled: true }, { limit: 5, offset: 0 }),
    (e) => e.code === "ENOTFOUND",
  );

  // Honors MAILFLARE_URL and MAIL_FROM env vars
  process.env.MAILFLARE_URL = "https://mail.portable.example";
  process.env.MAIL_FROM = "ops@portable.example";
  try {
    let capturedBody = null;
    const t2 = createCloudflareMailTransport({
      fetchClient: async (_url, init) => {
        capturedBody = init?.body ? JSON.parse(init.body) : null;
        return {
          ok: true,
          status: 200,
          async json() {
            return { id: "ok-1" };
          },
        };
      },
    });
    await t2.send(
      { type: "cloudflare", enabled: true, mailboxId: "mbx-1" },
      { to: "dest@example.test", subject: "Hi", text: "Hello" },
    );
    assert.equal(capturedBody.from, "ops@portable.example");
  } finally {
    delete process.env.MAILFLARE_URL;
    delete process.env.MAIL_FROM;
  }
});

// ---------- 7. Genuine RFC 2045/2046 MIME Multipart Parser (mail-imap.js) ----------

test("7. mail-imap.js MIME parser handles multipart/alternative, multipart/mixed, nested, base64, quoted-printable, charsets & RFC 2047", () => {
  // 7a. multipart/alternative prefers text/plain over text/html
  const altMsg = [
    "From: Alice <alice@example.test>",
    "Subject: =?UTF-8?B?UmV1bmnDo28gZGUgQ29uc2VsaG8=?=",
    'Content-Type: multipart/alternative; boundary="ALT_B"',
    "",
    "--ALT_B",
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("Olá! Confirmação da reunião às 15h.", "utf8").toString("base64"),
    "--ALT_B",
    'Content-Type: text/html; charset="utf-8"',
    "",
    "<p>Olá HTML</p>",
    "--ALT_B--",
  ].join("\r\n");

  const parsedAlt = parseMimeMessage(altMsg);
  assert.equal(parsedAlt.headers.subject, "Reunião de Conselho");
  assert.equal(parsedAlt.text, "Olá! Confirmação da reunião às 15h.");
  assert.equal(parsedAlt.html, "<p>Olá HTML</p>");
  assert.equal(rawToBody(altMsg), "Olá! Confirmação da reunião às 15h.");

  // 7b. multipart/alternative with HTML only falls back to stripped HTML
  const htmlOnlyAlt = [
    'Content-Type: multipart/alternative; boundary="H_B"',
    "",
    "--H_B",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<html><head><style>p{color:red}</style></head><body><h1>Aviso</h1><p>Corpo &amp; detalhes.</p></body></html>",
    "--H_B--",
  ].join("\r\n");
  const bodyHtml = rawToBody(htmlOnlyAlt);
  assert.ok(bodyHtml.includes("Aviso"));
  assert.ok(bodyHtml.includes("Corpo & detalhes."));
  assert.ok(!bodyHtml.includes("<h1>") && !bodyHtml.includes("color:red"));

  // 7c. Nested multipart/mixed > multipart/alternative + attachment skipped + quoted-printable ISO-8859-1
  const nestedMsg = [
    'Content-Type: multipart/mixed; boundary="OUTER"',
    "",
    "--OUTER",
    'Content-Type: multipart/alternative; boundary="INNER"',
    "",
    "--INNER",
    'Content-Type: text/plain; charset="iso-8859-1"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "Aten=E7=E3o: caf=E9 =\r\nconfirmado!",
    "--INNER",
    'Content-Type: text/html; charset="utf-8"',
    "",
    "<p>Ignored when plain exists</p>",
    "--INNER--",
    "--OUTER",
    'Content-Type: application/pdf; name="contrato.pdf"',
    'Content-Disposition: attachment; filename="contrato.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    "JVBERi0xLjQ=",
    "--OUTER--",
  ].join("\r\n");

  assert.equal(rawToBody(nestedMsg), "Atenção: café confirmado!");

  // 7d. RFC 2047 Q-encoding helper
  assert.equal(decodeRfc2047("=?ISO-8859-1?Q?Relat=F3rio_mensal?="), "Relatório mensal");
});

// ---------- 8. D9 confirm === "ENVIAR" Preserved ----------

test('8. D9 human confirmation (confirm === "ENVIAR") remains strictly enforced in mail.js', async () => {
  let sentCount = 0;
  const service = createMailService({
    transport: {
      kind: "mock",
      async list() {
        return { messages: [], total: 0 };
      },
      async read() {
        return { id: "1", body: "" };
      },
      async search() {
        return { messages: [], total: 0 };
      },
      async send() {
        sentCount++;
        return { messageId: "m-1" };
      },
    },
    resolveAccount: () => ({
      type: "gmail",
      enabled: true,
      user: "a@example.test",
      appPassword: "pw",
    }),
    audit: () => {},
  });

  await assert.rejects(
    () =>
      service.send(adminA, "gmail", {
        to: "b@example.test",
        subject: "Teste D9",
        body: "Corpo",
        confirm: "SIM",
      }),
    (e) => e instanceof MailError && e.status === 400 && e.code === "confirmation_required",
  );
  assert.equal(sentCount, 0, "must never send without exact ENVIAR confirmation");

  const ok = await service.send(adminA, "gmail", {
    to: "b@example.test",
    subject: "Teste D9",
    body: "Corpo",
    confirm: "ENVIAR",
  });
  assert.equal(ok.messageId, "m-1");
  assert.equal(sentCount, 1);
});
