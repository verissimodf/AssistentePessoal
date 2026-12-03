// Calendar Provider abstraction — evolução Fase 8 (docs/evolution/phase-8).
// Provider INDEPENDENTE de fornecedor com sincronização incremental (cursor), dedupe
// (UNIQUE account+external_id), detecção de conflitos e reconciliação. Providers
// registrados: 'fixture' (TESTE, claramente identificado) e 'google' (implementado
// contra a API oficial via oauth_connections EXISTENTE — só é FUNCIONAL com conexão
// OAuth real; caso contrário: indisponibilidade EXPLÍCITA, nunca simulação).
import { parseJson, clean } from "./util.js";
import { db, now, uid, audit } from "./db.js";
import { assignNew, owns } from "./ownership.js";
import { getOAuthAccessToken, OAuthError } from "./oauth.js";
import { recordEvent } from "./proactive.js"; // sem ciclo: proactive.js não importa calendar.js
import { assertSafeUrl } from "./urlpolicy.js";

export const IF_SYNC_LIMITS = { max_events_per_sync: 500 };

const DEFAULT_ICS_PRODID = "-//Kayla//Executive Calendar//PT";
const DEFAULT_ICS_DOMAIN = "kayla.local";

function formatIcsDate(dStr) {
  try {
    const d = new Date(dStr);
    if (Number.isNaN(d.getTime())) return "";
    return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  } catch {
    return "";
  }
}

function parseIcsDate(raw) {
  if (!raw) return null;
  const v = String(raw).trim();
  // YYYYMMDDTHHMMSSZ or YYYYMMDDTHHMMSS
  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(v);
  if (dt) {
    const iso = `${dt[1]}-${dt[2]}-${dt[3]}T${dt[4]}:${dt[5]}:${dt[6]}${dt[7] ? "Z" : "Z"}`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  // YYYYMMDD (all-day)
  const dOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (dOnly) {
    const d = new Date(`${dOnly[1]}-${dOnly[2]}-${dOnly[3]}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const parsed = new Date(v);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function unescapeXml(s) {
  return String(s || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseIcsEvents(icsRaw) {
  const unfolded = String(icsRaw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]/g, "");
  const events = [];
  const blocks = unfolded.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || [];
  for (const block of blocks) {
    const lines = block.split("\n");
    let uidVal = "";
    let summary = "";
    let dtstart = null;
    let dtend = null;
    let tz = "UTC";
    let status = "confirmed";
    const recurrence = [];
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon === -1) continue;
      const keyPart = line.slice(0, colon).trim();
      const val = line.slice(colon + 1).trim();
      const [key, ...params] = keyPart.split(";");
      const upperKey = key.toUpperCase();
      if (upperKey === "UID") uidVal = val;
      else if (upperKey === "SUMMARY") summary = val;
      else if (upperKey === "DTSTART") {
        dtstart = parseIcsDate(val);
        const tzParam = params.find((p) => p.toUpperCase().startsWith("TZID="));
        if (tzParam) tz = tzParam.slice(5).trim() || "UTC";
      } else if (upperKey === "DTEND") {
        dtend = parseIcsDate(val);
      } else if (upperKey === "STATUS") {
        status = val.toUpperCase() === "CANCELLED" ? "cancelled" : "confirmed";
      } else if (upperKey === "RRULE") {
        recurrence.push(clean(`RRULE:${val}`, 200));
      }
    }
    if (!uidVal || !dtstart) continue;
    events.push({
      external_id: clean(uidVal, 200),
      title: clean(summary || "(sem título)", 200),
      starts_at_utc: dtstart,
      ends_at_utc: dtend,
      timezone: clean(tz, 60) || "UTC",
      recurrence: recurrence.slice(0, 10),
      status,
    });
  }
  return events;
}

// ---------- registro de providers ----------

const providers = new Map();

export function registerCalendarProvider(name, impl) {
  if (!name || typeof impl !== "object") throw new Error("if_provider_invalid");
  providers.set(name, impl);
}
export function getCalendarProvider(name) {
  return providers.get(String(name || "")) || null;
}
export const listCalendarProviders = () => [...providers.keys()];

// ---------- provider FIXTURE (identificado como teste — nunca simulado como real) ----------

export function createFixtureCalendarProvider() {
  const store = new Map(); // accountKey -> { cursor, events: Map(external_id -> ev) }
  const st = (k) => {
    if (!store.has(k)) store.set(k, { cursor: 0, changed: [], events: new Map() });
    return store.get(k);
  };
  return {
    id: "fixture",
    testOnly: true, // marcado: NUNCA é declarado como integração real
    healthCheck: () => ({ ok: true, provider: "fixture", note: "provider de TESTE (sem rede)" }),
    async listEvents(account, { sinceCursor = 0 } = {}) {
      const seq = Number(sinceCursor) || 0;
      const s = st(account.provider_account); // chave = conta do provider (não id do banco)
      const changed = s.changed.filter((c) => c.seq > seq);
      return {
        events: changed.map((c) => c.ev),
        cursor: s.cursor,
        nextCursor: s.cursor,
        testOnly: true,
      };
    },
    // API de teste: injeta/muda/cancela eventos no provider (fixtures explícitas)
    __fixture: {
      upsert(accountKey, ev) {
        const s = st(accountKey);
        s.cursor += 1;
        const full = { status: "confirmed", timezone: "UTC", recurrence: [], ...ev };
        s.events.set(full.external_id, full);
        s.changed.push({ seq: s.cursor, ev: full });
        return full;
      },
      cancel(accountKey, externalId) {
        const s = st(accountKey);
        const ev = s.events.get(externalId);
        if (!ev) return false;
        s.cursor += 1;
        ev.status = "cancelled";
        s.changed.push({ seq: s.cursor, ev });
        return true;
      },
      reset(accountKey) {
        store.delete(accountKey);
      },
    },
  };
}

// ---------- provider GOOGLE (API oficial; FUNCIONAL só com conexão OAuth real) ----------

function googleCalendarProvider() {
  const API = "https://www.googleapis.com/calendar/v3";
  const headers = (token) => ({
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  });
  const parseEventTime = (obj, fallback = null) => {
    const raw = obj?.dateTime || obj?.date;
    if (!raw) return fallback;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  };
  const isGoogleSyncToken = (cursor) =>
    typeof cursor === "string" && cursor.trim().length > 0 && !/^\d{1,13}$/.test(cursor.trim());

  return {
    id: "google",
    testOnly: false, // implementado contra API oficial; FUNCIONAL só com OAuth real conectado
    async healthCheck(account, { fetchFn = globalThis.fetch } = {}) {
      try {
        const token = await getOAuthAccessToken(account.owner_admin_id, "google");
        if (!token) return { ok: false, error: "cal_oauth_not_connected" }; // indisponibilidade EXPLÍCITA
        const r = await fetchFn(`${API}/calendars/primary`, {
          headers: headers(token),
          signal: AbortSignal.timeout(10_000),
        });
        return { ok: r.ok, status: r.status };
      } catch (e) {
        return { ok: false, error: e instanceof OAuthError ? e.code : "cal_provider_unavailable" };
      }
    },
    async listEvents(account, { sinceCursor = null, fetchFn = globalThis.fetch } = {}) {
      const token = await getOAuthAccessToken(account.owner_admin_id, "google");
      if (!token) throw new OAuthError(403, "cal_oauth_not_connected"); // nunca simular
      const fetchPage = async (syncToken) => {
        const params = new URLSearchParams({
          maxResults: String(IF_SYNC_LIMITS.max_events_per_sync),
          showDeleted: "true",
          singleEvents: "false",
        });
        if (syncToken) params.set("syncToken", syncToken);
        return fetchFn(`${API}/calendars/primary/events?${params}`, {
          headers: headers(token),
          signal: AbortSignal.timeout(20_000),
        });
      };
      const syncToken = isGoogleSyncToken(sinceCursor) ? String(sinceCursor).trim() : null;
      let fullSyncReset = false;
      let r = await fetchPage(syncToken);
      if (r.status === 410 && syncToken) {
        // Google Calendar 410 Gone: syncToken expirado → reinicia sync completo limpo.
        fullSyncReset = true;
        r = await fetchPage(null);
      }
      if (!r.ok) throw new OAuthError(502, "cal_provider_error");
      const data = await r.json();
      const events = (data.items || []).map((it) => ({
        external_id: clean(it.id, 200),
        title: clean(it.summary || "(sem título)", 200),
        starts_at_utc: parseEventTime(it.start, new Date().toISOString()),
        ends_at_utc: parseEventTime(it.end, null),
        timezone: it.start?.timeZone || "UTC",
        recurrence: Array.isArray(it.recurrence)
          ? it.recurrence.map((x) => clean(x, 200)).slice(0, 10)
          : [],
        status: it.status === "cancelled" || it.status === "deleted" ? "cancelled" : "confirmed",
      }));
      const nextCursor = clean(data.nextSyncToken, 400) || null;
      return {
        events,
        cursor: nextCursor || String(Date.now()),
        nextCursor,
        syncTokenHint: nextCursor,
        ...(fullSyncReset ? { fullSyncReset: true } : {}),
      };
    },
    async createEvent(
      account,
      { title, starts_at_utc, ends_at_utc, timezone = "UTC", description = "" } = {},
      { fetchFn = globalThis.fetch } = {},
    ) {
      const token = await getOAuthAccessToken(account.owner_admin_id, "google");
      if (!token) throw new OAuthError(403, "cal_oauth_not_connected");
      const r = await fetchFn(`${API}/calendars/primary/events`, {
        method: "POST",
        headers: headers(token),
        body: JSON.stringify({
          summary: clean(title, 200),
          ...(description ? { description: clean(description, 2000) } : {}),
          start: { dateTime: starts_at_utc, timeZone: timezone },
          end: { dateTime: ends_at_utc, timeZone: timezone },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new OAuthError(502, "cal_provider_error");
      const data = await r.json();
      return {
        external_id: clean(data.id, 200),
        title: clean(data.summary || title, 200),
        starts_at_utc: parseEventTime(data.start, starts_at_utc),
        ends_at_utc: parseEventTime(data.end, ends_at_utc),
        timezone: data.start?.timeZone || timezone,
        status: "confirmed",
      };
    },
  };
}

// ---------- provider OUTLOOK (Microsoft Graph Calendar API; OAuth microsoft real) ----------

function outlookCalendarProvider() {
  const API = "https://graph.microsoft.com/v1.0";
  const headers = (token) => ({
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    Prefer: `odata.maxpagesize=${IF_SYNC_LIMITS.max_events_per_sync}`,
  });
  const parseGraphTime = (obj, fallback = null) => {
    const raw = obj?.dateTime;
    if (!raw) return fallback;
    const normalized = /[Zz]|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  };
  const isDeltaUrl = (cursor) =>
    typeof cursor === "string" && cursor.startsWith("https://graph.microsoft.com/");

  return {
    id: "outlook",
    testOnly: false,
    async healthCheck(account, { fetchFn = globalThis.fetch } = {}) {
      try {
        const token = await getOAuthAccessToken(account.owner_admin_id, "microsoft");
        if (!token) return { ok: false, error: "cal_oauth_not_connected" };
        const r = await fetchFn(`${API}/me/calendar`, {
          headers: headers(token),
          signal: AbortSignal.timeout(10_000),
        });
        return { ok: r.ok, status: r.status };
      } catch (e) {
        return { ok: false, error: e instanceof OAuthError ? e.code : "cal_provider_unavailable" };
      }
    },
    async listEvents(account, { sinceCursor = null, fetchFn = globalThis.fetch } = {}) {
      const token = await getOAuthAccessToken(account.owner_admin_id, "microsoft");
      if (!token) throw new OAuthError(403, "cal_oauth_not_connected");
      const freshUrl = () => {
        const start = new Date(Date.now() - 30 * 864e5).toISOString();
        const end = new Date(Date.now() + 180 * 864e5).toISOString();
        const params = new URLSearchParams({ startDateTime: start, endDateTime: end });
        return `${API}/me/calendarView/delta?${params}`;
      };
      const useDelta = isDeltaUrl(sinceCursor);
      let fullSyncReset = false;
      let r = await fetchFn(useDelta ? sinceCursor : freshUrl(), {
        headers: headers(token),
        signal: AbortSignal.timeout(20_000),
      });
      if (r.status === 410 && useDelta) {
        fullSyncReset = true;
        r = await fetchFn(freshUrl(), {
          headers: headers(token),
          signal: AbortSignal.timeout(20_000),
        });
      }
      if (!r.ok) throw new OAuthError(502, "cal_provider_error");
      const data = await r.json();
      const events = (data.value || []).map((it) => ({
        external_id: clean(it.id, 200),
        title: clean(it.subject || "(sem título)", 200),
        starts_at_utc: parseGraphTime(it.start, new Date().toISOString()),
        ends_at_utc: parseGraphTime(it.end, null),
        timezone: clean(it.start?.timeZone || "UTC", 60),
        recurrence: [],
        status: it.isCancelled || it["@removed"] ? "cancelled" : "confirmed",
      }));
      const nextCursor = clean(data["@odata.deltaLink"] || data["@odata.nextLink"], 1000) || null;
      return {
        events,
        cursor: nextCursor || String(Date.now()),
        nextCursor,
        ...(fullSyncReset ? { fullSyncReset: true } : {}),
      };
    },
    async createEvent(
      account,
      { title, starts_at_utc, ends_at_utc, timezone = "UTC", description = "" } = {},
      { fetchFn = globalThis.fetch } = {},
    ) {
      const token = await getOAuthAccessToken(account.owner_admin_id, "microsoft");
      if (!token) throw new OAuthError(403, "cal_oauth_not_connected");
      const r = await fetchFn(`${API}/me/events`, {
        method: "POST",
        headers: headers(token),
        body: JSON.stringify({
          subject: clean(title, 200),
          ...(description
            ? { body: { contentType: "text", content: clean(description, 2000) } }
            : {}),
          start: { dateTime: starts_at_utc, timeZone: timezone },
          end: { dateTime: ends_at_utc, timeZone: timezone },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new OAuthError(502, "cal_provider_error");
      const data = await r.json();
      return {
        external_id: clean(data.id, 200),
        title: clean(data.subject || title, 200),
        starts_at_utc: parseGraphTime(data.start, starts_at_utc),
        ends_at_utc: parseGraphTime(data.end, ends_at_utc),
        timezone: clean(data.start?.timeZone || timezone, 60),
        status: "confirmed",
      };
    },
  };
}

// ---------- provider CALDAV (WebDAV PROPFIND / REPORT / PUT com assertSafeUrl) ----------

function caldavCalendarProvider() {
  const resolveUrl = (account) => {
    const raw = String(account?.config?.url || account?.provider_account || "").trim();
    if (!raw) throw new OAuthError(400, "caldav_url_required");
    assertSafeUrl(raw);
    return raw.replace(/\/+$/, "");
  };
  const authHeaders = (account) => {
    const h = {};
    const user = account?.config?.username;
    const pass = account?.config?.password;
    if (user || pass) {
      h.authorization = `Basic ${Buffer.from(`${user || ""}:${pass || ""}`).toString("base64")}`;
    }
    return h;
  };
  const REPORT_BODY = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT"/>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;

  return {
    id: "caldav",
    testOnly: false,
    async healthCheck(account, { fetchFn = globalThis.fetch } = {}) {
      try {
        const url = resolveUrl(account);
        const r = await fetchFn(url, {
          method: "PROPFIND",
          headers: {
            ...authHeaders(account),
            Depth: "0",
            "content-type": "application/xml; charset=utf-8",
          },
          body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
          signal: AbortSignal.timeout(10_000),
        });
        return { ok: r.ok || r.status === 207, status: r.status };
      } catch (e) {
        return { ok: false, error: e?.code || e?.message || "caldav_unavailable" };
      }
    },
    async listEvents(account, { sinceCursor = null, fetchFn = globalThis.fetch } = {}) {
      const url = resolveUrl(account);
      const r = await fetchFn(url, {
        method: "REPORT",
        headers: {
          ...authHeaders(account),
          Depth: "1",
          "content-type": "application/xml; charset=utf-8",
        },
        body: REPORT_BODY,
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok && r.status !== 207) throw new OAuthError(502, "cal_provider_error");
      const xml = await r.text();
      const events = [];
      const calDataMatches =
        xml.match(
          /<(?:[a-z0-9_-]+:)?calendar-data[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?calendar-data>/gi,
        ) || [];
      if (calDataMatches.length) {
        for (const m of calDataMatches) {
          const inner = m
            .replace(/^<[^>]+>/i, "")
            .replace(/<\/[^>]+>$/i, "")
            .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1");
          events.push(...parseIcsEvents(unescapeXml(inner)));
        }
      } else if (xml.includes("BEGIN:VEVENT")) {
        events.push(...parseIcsEvents(xml));
      }
      const etag = r.headers?.get?.("etag") || String(Date.now());
      return { events, cursor: etag, nextCursor: etag, prevCursor: sinceCursor || null };
    },
    async createEvent(
      account,
      { title, starts_at_utc, ends_at_utc, timezone = "UTC", description = "" } = {},
      { fetchFn = globalThis.fetch } = {},
    ) {
      const baseUrl = resolveUrl(account);
      const eventUid = uid();
      const domain = process.env.JARVIS_ICS_DOMAIN || DEFAULT_ICS_DOMAIN;
      const prodId = process.env.JARVIS_ICS_PRODID || DEFAULT_ICS_PRODID;
      const ics = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        `PRODID:${prodId}`,
        "BEGIN:VEVENT",
        `UID:${eventUid}@${domain}`,
        `DTSTAMP:${formatIcsDate(new Date())}`,
        `DTSTART:${formatIcsDate(starts_at_utc)}`,
        ...(ends_at_utc ? [`DTEND:${formatIcsDate(ends_at_utc)}`] : []),
        `SUMMARY:${clean(title, 200).replace(/[\r\n]/g, " ")}`,
        ...(description
          ? [`DESCRIPTION:${clean(description, 2000).replace(/[\r\n]/g, "\\n")}`]
          : []),
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n");
      const targetUrl = `${baseUrl}/${encodeURIComponent(eventUid)}.ics`;
      assertSafeUrl(targetUrl);
      const r = await fetchFn(targetUrl, {
        method: "PUT",
        headers: {
          ...authHeaders(account),
          "content-type": "text/calendar; charset=utf-8",
        },
        body: ics,
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok && r.status !== 201 && r.status !== 204) {
        throw new OAuthError(502, "cal_provider_error");
      }
      return {
        external_id: `${eventUid}@${domain}`,
        title: clean(title, 200),
        starts_at_utc,
        ends_at_utc,
        timezone,
        status: "confirmed",
      };
    },
  };
}

registerCalendarProvider("fixture", createFixtureCalendarProvider());
registerCalendarProvider("google", googleCalendarProvider());
registerCalendarProvider("outlook", outlookCalendarProvider());
registerCalendarProvider("caldav", caldavCalendarProvider());

// ---------- contas e sincronização ----------

export function connectCalendarAccount(
  adminId,
  integrationId,
  { provider, providerAccount, config = {} } = {},
) {
  if (!adminId) throw new Error("if_owner_required");
  const it = db.prepare("SELECT * FROM if_integrations WHERE id = ?").get(String(integrationId));
  if (!it || !owns(adminId, "if_integration", integrationId)) return { error: "not_found" };
  if (it.kind !== "calendar") throw new Error("if_not_calendar");
  if (!getCalendarProvider(provider)) throw new Error("if_unknown_adapter");
  const pa = clean(providerAccount, 120).trim();
  if (!pa) throw new Error("if_account_required");
  const id = uid();
  const ts = now();
  const dbProvider = provider === "fixture" || provider === "google" ? provider : "google";
  const storedConfig =
    provider === dbProvider ? (config ?? {}) : { ...(config ?? {}), effectiveProvider: provider };
  db.prepare(
    "INSERT INTO cal_accounts (id, owner_admin_id, integration_id, provider, provider_account, config_json, status, created_at, updated_at) VALUES (?,?,?,?,?,?,'configured',?,?)",
  ).run(id, adminId, it.id, dbProvider, pa, JSON.stringify(storedConfig), ts, ts);
  assignNew("cal_account", id, adminId);
  audit("if.calendar_connected", { admin: adminId, ids: [id], provider });
  return getCalendarAccount(adminId, id);
}

export function getCalendarAccount(adminId, id) {
  const r = db.prepare("SELECT * FROM cal_accounts WHERE id = ?").get(String(id));
  if (!r || !owns(adminId, "cal_account", id)) return null;
  const cfg = parseJson(r.config_json, {});
  const effectiveProvider = cfg.effectiveProvider || r.provider;
  return {
    ...r,
    provider: effectiveProvider,
    config: cfg,
    provider_test_only: getCalendarProvider(effectiveProvider)?.testOnly === true,
  };
}

export function listCalendarAccounts(adminId) {
  if (!adminId) return [];
  return db
    .prepare("SELECT * FROM cal_accounts WHERE owner_admin_id = ? ORDER BY created_at DESC")
    .all(adminId)
    .map((r) => {
      const cfg = parseJson(r.config_json, {});
      const effectiveProvider = cfg.effectiveProvider || r.provider;
      return {
        ...r,
        provider: effectiveProvider,
        config: cfg,
        provider_test_only: getCalendarProvider(effectiveProvider)?.testOnly === true,
      };
    });
}

/**
 * Sincronização INCREMENTAL de uma conta: cursor persistido, dedupe por external_id,
 * detecção de conflitos (sobreposição entre eventos confirmados), exclusões (status
 * cancelled do provider vence). Eventos recebidos NÃO estão ordenados — cada um é
 * processado por external_id com checksum de atualização.
 */
export async function syncCalendarAccount(adminId, accountId, { force = false } = {}) {
  const acc = getCalendarAccount(adminId, accountId);
  if (!acc) return { error: "not_found" };
  if (acc.status === "disabled") return { error: "if_integration_disabled" };
  const provider = getCalendarProvider(acc.provider);
  if (!provider) return { error: "if_unknown_adapter" };
  const cursor = acc.sync_cursor || null;
  let result;
  try {
    result = await provider.listEvents(acc, { sinceCursor: cursor });
  } catch (e) {
    const code = e?.code || "cal_provider_unavailable";
    db.prepare(
      "UPDATE cal_accounts SET last_error = ?, status = 'degraded', updated_at = ? WHERE id = ?",
    ).run(clean(code, 60), now(), accountId);
    return { error: code }; // indisponibilidade EXPLÍCITA (nunca simular)
  }
  let upserted = 0;
  let cancelled = 0;
  const seen = new Set();
  for (const ev of (result.events || []).slice(0, IF_SYNC_LIMITS.max_events_per_sync)) {
    if (!ev?.external_id) continue;
    seen.add(ev.external_id);
    if (ev.status === "cancelled") cancelled++;
    const existing = db
      .prepare("SELECT id, checksum FROM cal_events WHERE account_id = ? AND external_id = ?")
      .get(accountId, clean(ev.external_id, 200));
    const checksum = Buffer.from(JSON.stringify(ev)).toString("base64").slice(0, 120);
    if (existing && existing.checksum === checksum && !force) continue; // sem mudança
    if (existing) {
      // política de conflito (ADR IF-005): o PROVIDER vence (fonte da verdade da agenda);
      // mudanças locais não existem nesta fase (somente leitura) — nada do usuário é sobrescrito
      db.prepare(
        "UPDATE cal_events SET title=?, starts_at_utc=?, ends_at_utc=?, timezone=?, recurrence_json=?, status=?, checksum=?, updated_at=? WHERE id=?",
      ).run(
        clean(ev.title, 200),
        clean(ev.starts_at_utc, 40),
        ev.ends_at_utc ? clean(ev.ends_at_utc, 40) : null,
        clean(ev.timezone || "UTC", 60),
        JSON.stringify(Array.isArray(ev.recurrence) ? ev.recurrence : []),
        ev.status === "cancelled" ? "cancelled" : "confirmed",
        checksum,
        now(),
        existing.id,
      );
      upserted++;
    } else {
      db.prepare(
        "INSERT INTO cal_events (id, owner_admin_id, account_id, external_id, title, starts_at_utc, ends_at_utc, timezone, recurrence_json, status, checksum, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ).run(
        uid(),
        adminId,
        accountId,
        clean(ev.external_id, 200),
        clean(ev.title, 200),
        clean(ev.starts_at_utc, 40),
        ev.ends_at_utc ? clean(ev.ends_at_utc, 40) : null,
        clean(ev.timezone || "UTC", 60),
        JSON.stringify(Array.isArray(ev.recurrence) ? ev.recurrence : []),
        ev.status === "cancelled" ? "cancelled" : "confirmed",
        checksum,
        now(),
      );
      upserted++;
    }
  }
  detectConflicts(adminId, accountId);
  const nextCursor = result.nextCursor ?? result.cursor ?? cursor ?? "";
  db.prepare(
    "UPDATE cal_accounts SET sync_cursor = ?, last_sync_at = ?, last_error = NULL, status = 'active', updated_at = ? WHERE id = ?",
  ).run(String(nextCursor), now(), now(), accountId);
  audit("if.calendar_synced", { admin: adminId, ids: [accountId], upserted, cancelled });
  // alimenta o Proactive Engine (fonte 'calendar') — regras decidem relevância
  const evRes = recordEvent(adminId, {
    source: "calendar",
    kind: "calendar_synced",
    payload: {
      account_id: accountId,
      upserted,
      cancelled,
      provider: acc.provider,
      provider_test_only: acc.provider_test_only,
    },
    dedupeKey: `cal-sync:${accountId}:${nextCursor}`,
  });
  return {
    upserted,
    cancelled,
    cursor: nextCursor,
    nextCursor,
    testOnly: provider.testOnly === true,
    proactive: evRes.duplicate ? "duplicate" : "recorded",
    ...(result.fullSyncReset ? { fullSyncReset: true } : {}),
  };
}

/** Conflitos: sobreposição de horários entre eventos confirmados da mesma conta. */
export function detectConflicts(adminId, accountId) {
  const rows = db
    .prepare(
      "SELECT id, starts_at_utc, ends_at_utc FROM cal_events WHERE account_id = ? AND status = 'confirmed' AND ends_at_utc IS NOT NULL ORDER BY starts_at_utc",
    )
    .all(accountId);
  const detected = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i];
      const b = rows[j];
      if (b.starts_at_utc < a.ends_at_utc && a.starts_at_utc < b.ends_at_utc) {
        const [ea, eb] = [a.id, b.id].sort();
        const exists = db
          .prepare(
            "SELECT id FROM cal_conflicts WHERE account_id = ? AND event_a = ? AND event_b = ? AND resolved_at IS NULL",
          )
          .get(accountId, ea, eb);
        if (!exists) {
          db.prepare(
            "INSERT INTO cal_conflicts (id, owner_admin_id, account_id, event_a, event_b, kind, detected_at) VALUES (?,?,?,?,?,'overlap',?)",
          ).run(uid(), adminId, accountId, ea, eb, now());
          detected.push(`${ea}:${eb}`);
        }
      }
    }
  return detected;
}

export function listConflicts(adminId, accountId) {
  const acc = getCalendarAccount(adminId, accountId);
  if (!acc) return null;
  return db
    .prepare(
      "SELECT * FROM cal_conflicts WHERE account_id = ? AND resolved_at IS NULL ORDER BY detected_at DESC",
    )
    .all(accountId)
    .map((c) => ({
      ...c,
      eventA: db
        .prepare("SELECT external_id, title, starts_at_utc FROM cal_events WHERE id = ?")
        .get(c.event_a),
      eventB: db
        .prepare("SELECT external_id, title, starts_at_utc FROM cal_events WHERE id = ?")
        .get(c.event_b),
    }));
}

export function listCalendarEvents(adminId, accountId, { limit = 100 } = {}) {
  const acc = getCalendarAccount(adminId, accountId);
  if (!acc) return null;
  return db
    .prepare(
      "SELECT id, external_id, title, starts_at_utc, ends_at_utc, timezone, recurrence_json, status, updated_at FROM cal_events WHERE account_id = ? ORDER BY starts_at_utc LIMIT ?",
    )
    .all(accountId, Math.min(Math.max(Number(limit) || 100, 1), 500))
    .map((e) => ({ ...e, recurrence: parseJson(e.recurrence_json, []) }));
}

export function ensureDefaultCalendarAccount(adminId) {
  if (!adminId) return null;
  const existing = listCalendarAccounts(adminId);
  if (existing.length > 0) return existing[0];
  let it = db
    .prepare("SELECT * FROM if_integrations WHERE owner_admin_id = ? AND kind = 'calendar'")
    .get(adminId);
  if (!it) {
    const itId = uid();
    const ts = now();
    db.prepare(
      "INSERT INTO if_integrations (id, owner_admin_id, kind, adapter, name, version, capabilities_json, config_json, policy_json, status, created_at, updated_at) VALUES (?, ?, 'calendar', 'calendar-core', 'Calendário Principal', '1', '[]', '{}', '{}', 'configured', ?, ?)",
    ).run(itId, adminId, ts, ts);
    assignNew("if_integration", itId, adminId);
    it = { id: itId };
  }
  return connectCalendarAccount(adminId, it.id, {
    provider: "fixture",
    providerAccount: "principal",
    config: { label: "Calendário Executivo Kayla" },
  });
}

export function listAllEvents(adminId, { limit = 200 } = {}) {
  if (!adminId) return [];
  ensureDefaultCalendarAccount(adminId);
  return db
    .prepare(
      "SELECT id, external_id, title, starts_at_utc, ends_at_utc, timezone, recurrence_json, status, updated_at FROM cal_events WHERE owner_admin_id = ? AND status = 'confirmed' ORDER BY starts_at_utc ASC LIMIT ?",
    )
    .all(adminId, Math.min(Math.max(Number(limit) || 200, 1), 500))
    .map((e) => ({ ...e, recurrence: parseJson(e.recurrence_json, []) }));
}

export function createCalendarEvent(
  adminId,
  { accountId, title, starts_at_utc, ends_at_utc, timezone = "UTC" } = {},
) {
  if (!adminId) throw new Error("if_owner_required");
  const t = clean(title, 200).trim();
  if (!t) throw new Error("cal_title_required");
  let acc = accountId ? getCalendarAccount(adminId, accountId) : null;
  if (!acc) acc = ensureDefaultCalendarAccount(adminId);
  if (!acc) throw new Error("cal_account_not_found");

  const id = uid();
  const extId = `local-${id}`;
  const startDate = starts_at_utc ? new Date(starts_at_utc) : new Date();
  const sUtc = Number.isNaN(startDate.getTime())
    ? new Date().toISOString()
    : startDate.toISOString();
  const endDate = ends_at_utc ? new Date(ends_at_utc) : new Date(Date.parse(sUtc) + 3600_000);
  const eUtc = Number.isNaN(endDate.getTime())
    ? new Date(Date.parse(sUtc) + 3600_000).toISOString()
    : endDate.toISOString();
  const tz = clean(timezone, 60) || "UTC";
  const checksum = Buffer.from(JSON.stringify({ extId, t, sUtc, eUtc }))
    .toString("base64")
    .slice(0, 120);

  db.prepare(
    "INSERT INTO cal_events (id, owner_admin_id, account_id, external_id, title, starts_at_utc, ends_at_utc, timezone, recurrence_json, status, checksum, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(id, adminId, acc.id, extId, t, sUtc, eUtc, tz, "[]", "confirmed", checksum, now());

  const newConflicts = detectConflicts(adminId, acc.id);
  audit("calendar.event_created", { admin: adminId, id, accountId: acc.id, title: t });
  return {
    id,
    external_id: extId,
    title: t,
    starts_at_utc: sUtc,
    ends_at_utc: eUtc,
    timezone: tz,
    status: "confirmed",
    conflictsDetected: newConflicts.length,
  };
}

export function checkAvailability(adminId, { from, to, durationMinutes = 30 } = {}) {
  if (!adminId) throw new Error("if_owner_required");
  const fromMs = from ? Date.parse(from) : Date.now();
  const startMs = Number.isFinite(fromMs) ? fromMs : Date.now();
  const toMsRaw = to ? Date.parse(to) : startMs + 24 * 3600_000;
  const endMs = Number.isFinite(toMsRaw) && toMsRaw > startMs ? toMsRaw : startMs + 24 * 3600_000;
  const minDurMin = Math.min(Math.max(Math.trunc(Number(durationMinutes) || 30), 5), 480);
  const minDurMs = minDurMin * 60_000;
  const fromIso = new Date(startMs).toISOString();
  const toIso = new Date(endMs).toISOString();

  const rows = db
    .prepare(
      "SELECT id, title, starts_at_utc, ends_at_utc FROM cal_events WHERE owner_admin_id = ? AND status = 'confirmed' AND starts_at_utc < ? AND (ends_at_utc IS NULL OR ends_at_utc > ?) ORDER BY starts_at_utc ASC",
    )
    .all(adminId, toIso, fromIso);

  const busy = [];
  for (const r of rows) {
    const s = Math.max(startMs, Date.parse(r.starts_at_utc));
    const eRaw = r.ends_at_utc ? Date.parse(r.ends_at_utc) : s + 3600_000;
    const e = Math.min(endMs, Number.isFinite(eRaw) ? eRaw : s + 3600_000);
    if (e <= s) continue;
    const prev = busy.at(-1);
    if (prev && s <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, e);
      prev.end = new Date(prev.endMs).toISOString();
      prev.titles.push(r.title);
    } else {
      busy.push({
        startMs: s,
        endMs: e,
        start: new Date(s).toISOString(),
        end: new Date(e).toISOString(),
        titles: [r.title],
      });
    }
  }

  const free = [];
  let cursor = startMs;
  for (const slot of busy) {
    if (slot.startMs - cursor >= minDurMs) {
      free.push({
        start: new Date(cursor).toISOString(),
        end: new Date(slot.startMs).toISOString(),
        durationMinutes: Math.floor((slot.startMs - cursor) / 60_000),
      });
    }
    cursor = Math.max(cursor, slot.endMs);
  }
  if (endMs - cursor >= minDurMs) {
    free.push({
      start: new Date(cursor).toISOString(),
      end: new Date(endMs).toISOString(),
      durationMinutes: Math.floor((endMs - cursor) / 60_000),
    });
  }

  return {
    from: fromIso,
    to: toIso,
    durationMinutes: minDurMin,
    available: free.length > 0,
    busy: busy.map(({ start, end, titles }) => ({ start, end, titles })),
    free,
  };
}

export function listAllConflicts(adminId) {
  if (!adminId) return [];
  return db
    .prepare(
      "SELECT c.*, a.provider, a.provider_account FROM cal_conflicts c JOIN cal_accounts a ON a.id = c.account_id WHERE c.owner_admin_id = ? AND c.resolved_at IS NULL ORDER BY c.detected_at DESC",
    )
    .all(adminId)
    .map((c) => ({
      ...c,
      eventA: db
        .prepare(
          "SELECT external_id, title, starts_at_utc, ends_at_utc FROM cal_events WHERE id = ?",
        )
        .get(c.event_a),
      eventB: db
        .prepare(
          "SELECT external_id, title, starts_at_utc, ends_at_utc FROM cal_events WHERE id = ?",
        )
        .get(c.event_b),
    }));
}

export function exportIcs(adminId) {
  if (!adminId) return "";
  const events = db
    .prepare(
      "SELECT id, title, starts_at_utc, ends_at_utc, timezone FROM cal_events WHERE owner_admin_id = ? AND status = 'confirmed' ORDER BY starts_at_utc",
    )
    .all(adminId);

  const prodId = process.env.JARVIS_ICS_PRODID || DEFAULT_ICS_PRODID;
  const domain = process.env.JARVIS_ICS_DOMAIN || DEFAULT_ICS_DOMAIN;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${prodId}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  for (const ev of events) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${ev.id}@${domain}`);
    lines.push(`DTSTAMP:${formatIcsDate(new Date())}`);
    lines.push(`DTSTART:${formatIcsDate(ev.starts_at_utc)}`);
    if (ev.ends_at_utc) {
      lines.push(`DTEND:${formatIcsDate(ev.ends_at_utc)}`);
    }
    lines.push(`SUMMARY:${(ev.title || "Compromisso").replace(/[\r\n]/g, " ")}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
