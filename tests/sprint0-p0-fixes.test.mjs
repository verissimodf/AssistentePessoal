// Sprint 0 (P0) — targeted unit tests for Ownership 40/40, deleteResearch, Secret Crypto,
// OAuth/Calendar/Integrations/read_calendar, Knowledge Hub (FTS5+RAG/HTML/tags),
// OTel optional, cli-doctor read-only, and boot.mjs JARVIS_PORT.
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";

const DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-sprint0-"));
process.env.JARVIS_DATA_DIR = DATA_DIR;
process.env.JARVIS_NO_LISTEN = "1";
process.env.JARVIS_MASTER_KEY = "sprint0-test-passphrase";
delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

const { db, now, uid } = await import("../server/db.js");
const { createAuth } = await import("../server/auth.js");
const auth = createAuth(db, { dataDir: DATA_DIR });
const {
  TYPES,
  FS_TYPES,
  assignNew,
  ownerOf,
  ownershipReport,
  legacyInventory,
  transferResources,
  createPurgeJob,
  executePurge,
} = await import("../server/ownership.js");
const { createResearch, deleteResearch } = await import("../server/research.js");
const { ensureMasterKey, encrypt, decrypt } = await import("../server/secret-crypto.js");
const { beginOAuth } = await import("../server/oauth.js");
const { getCalendarProvider, registerCalendarProvider, createCalendarEvent } =
  await import("../server/calendar.js");
const { createIntegration, checkIntegration } = await import("../server/integrations.js");
const { callTool } = await import("../server/tools.js");
const { createLibrary, createNotebook, createSource, createNote, khSearch, sanitizeFts5Query } =
  await import("../server/knowledge.js");
const { normalizeFetchedPayload } = await import("../server/kh-fetch.js");
const { initTelemetry, isTelemetryInitialized } = await import("../server/telemetry.js");

// Seed three admins using createAuth
auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "sprint0_a",
  password: "S0-StrongPass-A!99",
});
const sessA = auth.validateSession(
  auth.login({ username: "sprint0_a", password: "S0-StrongPass-A!99", ip: "127.0.0.1" }).sid,
);
const adminA = { id: sessA.adminId };
const adminB = auth.createAdmin(sessA, {
  username: "sprint0_b",
  password: "S0-StrongPass-B!99",
  currentPassword: "S0-StrongPass-A!99",
});

// ---------- 0.2 Ownership 40/40 + deleteResearch ----------

test("0.2: ownershipReport and legacyInventory cover all 40 v42 types including non-tabular openfilm_project", () => {
  assert.ok(Object.keys(TYPES).length >= 39, "at least 39 SQLite-backed resource types");
  assert.equal(
    Object.keys(FS_TYPES).length,
    1,
    "1 filesystem-only resource type (openfilm_project)",
  );

  // Create an unowned openfilm_project directory on disk
  const unownedFilmId = randomUUID();
  mkdirSync(join(DATA_DIR, "films", unownedFilmId), { recursive: true });

  const report = ownershipReport();
  assert.ok(Object.keys(report).length >= 40, "ownershipReport covers at least 40 types");
  assert.equal(report.openfilm_project.total, 1);
  assert.equal(report.openfilm_project.owned, 0);
  assert.equal(report.openfilm_project.unowned, 1);

  const legacy = legacyInventory();
  assert.ok(Object.keys(legacy).length >= 40, "legacyInventory covers at least 40 types");
  assert.ok(
    legacy.openfilm_project.some((entry) => entry.id === unownedFilmId),
    "unowned openfilm_project appears in legacyInventory",
  );
});

test("0.2: transferResources syncs denormalized owner_admin_id on SQLite tables and preserves immutable ownership", () => {
  const lib = createLibrary(adminB.id, { name: "Transferable Library" });
  assert.equal(ownerOf("kh_library", lib.id), adminB.id);

  // Deactivate adminB so resources are eligible for transfer
  db.prepare("UPDATE admins SET active = 0 WHERE id = ?").run(adminB.id);
  try {
    const res = transferResources(adminA.id, {
      from: adminB.id,
      to: adminA.id,
      type: "kh_library",
      ids: [lib.id],
      correlationId: "s0-transfer-test",
    });
    assert.equal(res.ok, true);
    assert.equal(
      ownerOf("kh_library", lib.id),
      adminA.id,
      "ownership table updated via delete+insert",
    );

    const row = db.prepare("SELECT owner_admin_id FROM kh_libraries WHERE id = ?").get(lib.id);
    assert.equal(
      row.owner_admin_id,
      adminA.id,
      "denormalized owner_admin_id synced on kh_libraries",
    );
  } finally {
    db.prepare("UPDATE admins SET active = 1 WHERE id = ?").run(adminB.id);
  }
});

test("0.2: createPurgeJob + executePurge handles filesystem-only openfilm_project cleanly", () => {
  const filmId = randomUUID();
  const filmDir = join(DATA_DIR, "films", filmId);
  mkdirSync(filmDir, { recursive: true });
  writeFileSync(join(filmDir, "film.html"), "<html></html>");
  assignNew("openfilm_project", filmId, adminB.id);

  db.prepare("UPDATE admins SET active = 0 WHERE id = ?").run(adminB.id);
  try {
    const jobId = createPurgeJob(adminA.id, {
      from: adminB.id,
      type: "openfilm_project",
      ids: [filmId],
      correlationId: "s0-purge-film",
    });
    const result = executePurge(jobId, adminA.id);
    assert.equal(result.ok, true);
    assert.equal(result.removed, 1);
    assert.equal(ownerOf("openfilm_project", filmId), null, "ownership row dropped");
    assert.equal(existsSync(filmDir), false, "filesystem directory removed");
  } finally {
    db.prepare("UPDATE admins SET active = 1 WHERE id = ?").run(adminB.id);
  }
});

test("0.2: deleteResearch drops ownership row for research_project", () => {
  const project = createResearch(adminA.id, {
    title: "Sprint 0 Research Cleanup",
    question: "Does deleteResearch remove ownership?",
  });
  assert.equal(ownerOf("research_project", project.id), adminA.id);
  const deleted = deleteResearch(adminA.id, project.id);
  assert.equal(deleted, true);
  assert.equal(ownerOf("research_project", project.id), null, "no orphan ownership row remains");
});

// ---------- 0.3 Secret Crypto Hardening ----------

test("0.3: FRESH_DIR_INDEPENDENT allows empty films and computer-use directories on fresh install", () => {
  const freshDir = mkdtempSync(join(tmpdir(), "jarvis-fresh-crypto-"));
  const prevEnv = process.env.JARVIS_MASTER_KEY;
  delete process.env.JARVIS_MASTER_KEY;
  try {
    mkdirSync(join(freshDir, "films"), { recursive: true });
    mkdirSync(join(freshDir, "computer-use"), { recursive: true });
    const status = ensureMasterKey({ dataDir: freshDir });
    assert.equal(status, "created");
    assert.equal(existsSync(join(freshDir, "master.key")), true);
  } finally {
    if (prevEnv !== undefined) process.env.JARVIS_MASTER_KEY = prevEnv;
    rmSync(freshDir, { recursive: true, force: true });
  }
});

test("0.3: JARVIS_MASTER_KEY 64-hex and hex:<64-hex> match master.key while passphrases stay SHA-256 compatible", () => {
  const keyDir = mkdtempSync(join(tmpdir(), "jarvis-hex-crypto-"));
  const prevEnv = process.env.JARVIS_MASTER_KEY;
  const rawHex = randomBytes(32).toString("hex");
  try {
    delete process.env.JARVIS_MASTER_KEY;
    writeFileSync(join(keyDir, "master.key"), rawHex, { mode: 0o600 });
    const cipherFromFile = encrypt("segredo-compat-64hex", { dataDir: keyDir });

    // Decrypt using raw 64-hex in JARVIS_MASTER_KEY
    process.env.JARVIS_MASTER_KEY = rawHex;
    assert.equal(decrypt(cipherFromFile, { dataDir: keyDir }), "segredo-compat-64hex");

    // Decrypt using explicit hex:<64-hex> prefix
    process.env.JARVIS_MASTER_KEY = `hex:${rawHex}`;
    assert.equal(decrypt(cipherFromFile, { dataDir: keyDir }), "segredo-compat-64hex");

    // Arbitrary passphrase still works via SHA-256
    process.env.JARVIS_MASTER_KEY = "my-legacy-passphrase-not-hex";
    const cipherFromPass = encrypt("segredo-passphrase", { dataDir: keyDir });
    assert.equal(decrypt(cipherFromPass, { dataDir: keyDir }), "segredo-passphrase");
  } finally {
    if (prevEnv !== undefined) process.env.JARVIS_MASTER_KEY = prevEnv;
    else delete process.env.JARVIS_MASTER_KEY;
    rmSync(keyDir, { recursive: true, force: true });
  }
});

// ---------- 0.4 Calendar, OAuth, Integrations & read_calendar ----------

test("0.4: Google OAuth includes calendar.readonly (read) and calendar.events (includeSend)", () => {
  const env = {
    GOOGLE_OAUTH_CLIENT_ID: "cid-test",
    GOOGLE_OAUTH_CLIENT_SECRET: "csec-test",
    GOOGLE_OAUTH_REDIRECT_URI: "http://127.0.0.1:7777/api/oauth/callback",
  };
  const readOnly = beginOAuth(adminA.id, "google", { includeSend: false, env });
  const readScopes = new URL(readOnly.authorizationUrl).searchParams.get("scope").split(" ");
  assert.ok(readScopes.includes("https://www.googleapis.com/auth/calendar.readonly"));
  assert.ok(!readScopes.includes("https://www.googleapis.com/auth/calendar.events"));

  const withSend = beginOAuth(adminA.id, "google", { includeSend: true, env });
  const sendScopes = new URL(withSend.authorizationUrl).searchParams.get("scope").split(" ");
  assert.ok(sendScopes.includes("https://www.googleapis.com/auth/calendar.readonly"));
  assert.ok(sendScopes.includes("https://www.googleapis.com/auth/calendar.events"));
});

test("0.4: googleCalendarProvider.listEvents parses it.start.dateTime and it.start.date instead of it.updated", async () => {
  // Seed a mock connected Google OAuth row for adminA
  const connId = uid();
  const ts = now();
  db.prepare(
    `INSERT INTO oauth_connections (id, provider, provider_user_id, email, account_label, encrypted_refresh_token, scopes, status, created_at, updated_at)
     VALUES (?, 'google', 'g-u1', 'a@example.com', 'a@example.com', ?, '["https://www.googleapis.com/auth/calendar.readonly"]', 'connected', ?, ?)`,
  ).run(connId, encrypt("fake-refresh-token"), ts, ts);
  assignNew("integration_connection", connId, adminA.id);

  const origFetch = globalThis.fetch;
  const prevCid = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const prevCsec = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const prevRedir = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  process.env.GOOGLE_OAUTH_CLIENT_ID = "cid-test";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "csec-test";
  process.env.GOOGLE_OAUTH_REDIRECT_URI = "http://127.0.0.1:7777/api/oauth/callback";

  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "ya29.fake", expires_in: 3600 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        items: [
          {
            id: "ev-dt",
            summary: "Reunião Sprint 0",
            created: "2025-01-01T00:00:00Z",
            updated: "2025-01-02T00:00:00Z",
            start: { dateTime: "2026-12-10T14:00:00Z", timeZone: "UTC" },
            end: { dateTime: "2026-12-10T15:00:00Z", timeZone: "UTC" },
            status: "confirmed",
          },
          {
            id: "ev-allday",
            summary: "Feriado",
            created: "2025-01-01T00:00:00Z",
            updated: "2025-01-02T00:00:00Z",
            start: { date: "2026-12-25" },
            end: { date: "2026-12-26" },
            status: "confirmed",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  try {
    const provider = getCalendarProvider("google");
    const { events } = await provider.listEvents({ owner_admin_id: adminA.id });
    assert.equal(events[0].starts_at_utc, "2026-12-10T14:00:00.000Z");
    assert.equal(events[0].ends_at_utc, "2026-12-10T15:00:00.000Z");
    assert.equal(events[1].starts_at_utc, "2026-12-25T00:00:00.000Z");
    assert.equal(events[1].ends_at_utc, "2026-12-26T00:00:00.000Z");
  } finally {
    globalThis.fetch = origFetch;
    if (prevCid !== undefined) process.env.GOOGLE_OAUTH_CLIENT_ID = prevCid;
    else delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    if (prevCsec !== undefined) process.env.GOOGLE_OAUTH_CLIENT_SECRET = prevCsec;
    else delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    if (prevRedir !== undefined) process.env.GOOGLE_OAUTH_REDIRECT_URI = prevRedir;
    else delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
  }
});

test("0.4: checkIntegration is async and awaits async calendar provider healthCheck", async () => {
  registerCalendarProvider("async-test-cal", {
    id: "async-test-cal",
    testOnly: true,
    async healthCheck() {
      await new Promise((r) => setTimeout(r, 10));
      return { ok: true, latencyMs: 10 };
    },
    async listEvents() {
      return { events: [], cursor: Date.now() };
    },
  });

  const integ = createIntegration(adminA.id, {
    kind: "calendar",
    adapter: "async-test-cal",
    name: "Async Health Calendar",
  });
  const checked = await checkIntegration(adminA.id, integ.id);
  assert.equal(checked.health.ok, true, "awaited async healthCheck result must set health.ok=true");
  assert.equal(checked.health.latencyMs, 10);
});

test("0.4: read_calendar queries cal_events (owner-isolated) and returns upcoming events", async () => {
  const start = new Date(Date.now() + 2 * 3600_000).toISOString();
  const end = new Date(Date.now() + 3 * 3600_000).toISOString();
  createCalendarEvent(adminA.id, {
    title: "Daily Sprint 0 Review",
    starts_at_utc: start,
    ends_at_utc: end,
  });

  const sessB = auth.validateSession(
    auth.login({ username: "sprint0_b", password: "S0-StrongPass-B!99", ip: "127.0.0.1" }).sid,
  );

  const outA = await callTool("read_calendar", {}, { principal: sessA });
  assert.ok(
    outA.includes("Daily Sprint 0 Review"),
    `expected event in read_calendar output, got: ${outA}`,
  );

  const outB = await callTool("read_calendar", {}, { principal: sessB });
  assert.ok(!outB.includes("Daily Sprint 0 Review"), "adminB must never see adminA cal_events");
});

// ---------- 0.5 Knowledge Hub P0 Fixes ----------

test("0.5: FTS5+RAG fusion matches on chunk_id (score > 0.5, no duplicate) and escapes FTS5 operators", async () => {
  const lib = createLibrary(adminA.id, { name: "KH Fusion Lib" });
  const nb = createNotebook(adminA.id, { libraryId: lib.id, name: "KH Fusion Notebook" });
  const embedFn = async () => [0.8, 0.2, 0.1, 0.5];

  await createSource(adminA.id, {
    notebookId: nb.id,
    type: "text",
    title: "Arquitetura Quantum-Bridge",
    content:
      "O protocolo quantum-bridge usa fts5-indexação segura para busca híbrida determinística.",
    mime: "text/markdown",
    embedFn,
  });

  // 1) FTS5 + RAG fusion should match the exact same chunk_id (no duplicates, hybrid_fts_rag)
  const search = await khSearch(adminA.id, { query: "quantum", notebookId: nb.id });
  assert.equal(search.modes.fts, true);
  assert.equal(
    search.items.length,
    1,
    "FTS5 and RAG hits on the same chunk must fuse into 1 entry",
  );
  assert.equal(search.items[0].citation.mode, "hybrid_fts_rag");
  assert.ok(
    search.items[0].score > 0.5,
    `fused score should be > 0.5, got ${search.items[0].score}`,
  );

  // 2) Query with FTS5 syntax operators (-, :, ", ?, *, NOT) must not throw or disable FTS5
  assert.equal(
    sanitizeFts5Query('quantum-bridge: "test"? *NOT*'),
    '"quantum" "bridge" "test" "NOT"',
  );
  const punctuated = await khSearch(adminA.id, {
    query: 'quantum-bridge: "protocolo"? *',
    notebookId: nb.id,
  });
  assert.equal(punctuated.modes.fts, true, "FTS5 must remain active on punctuated queries");
  assert.ok(punctuated.items.length >= 1, "sanitized FTS5 query finds matching chunk");
});

test("0.5: URL ingestion of text/html converts to text/markdown and succeeds without HTTP 415", async () => {
  const norm = normalizeFetchedPayload(
    "<html><body><h1>Kayla</h1><script>evil()</script><p>Conteúdo HTML válido.</p></body></html>",
    "text/html; charset=utf-8",
  );
  assert.equal(norm.mime, "text/markdown");
  assert.ok(norm.buffer.toString("utf8").includes("Conteúdo HTML válido."));
  assert.ok(!norm.buffer.toString("utf8").includes("evil()"));

  const lib = createLibrary(adminA.id, { name: "KH URL Lib" });
  const nb = createNotebook(adminA.id, { libraryId: lib.id, name: "KH URL Notebook" });
  const res = await createSource(adminA.id, {
    notebookId: nb.id,
    type: "url",
    title: "Página HTML de Teste",
    url: "https://example.com/artigo",
    fetchFn: async () => ({
      buffer: Buffer.from(
        "<html><body><h1>Título</h1><p>Texto extraído com sucesso para indexação.</p></body></html>",
      ),
      mime: "text/html",
    }),
  });
  assert.equal(res.duplicate, false);
  assert.ok(
    res.source.ingest_status === "indexed" || res.source.ingest_status === "partial",
    `expected indexed/partial, got ${res.source.ingest_status} (${res.source.error_code})`,
  );
  assert.ok(res.source.document_id, "HTML URL source saved as document without HTTP 415");
});

test("0.5: createNote preserves normalized tags in provenance JSON", async () => {
  const lib = createLibrary(adminA.id, { name: "KH Notes Lib" });
  const nb = createNotebook(adminA.id, { libraryId: lib.id, name: "KH Notes Notebook" });
  const res = await createNote(adminA.id, {
    notebookId: nb.id,
    title: "Decisão de Arquitetura",
    content: "Usar FTS5 sanitizado e ownership 40/40.",
    tags: ["sprint0", "  arquitetura  ", "sprint0", ""],
  });
  assert.deepEqual(res.source.provenance.tags, ["sprint0", "arquitetura"]);
  assert.equal(res.source.provenance.created_via, "note");
});

// ---------- 0.6 Telemetry OTel Optional, Read-Only cli-doctor, boot.mjs ----------

test("0.6: initTelemetry stays disabled when OTEL_EXPORTER_OTLP_ENDPOINT is unset", async () => {
  delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  await initTelemetry();
  assert.equal(isTelemetryInitialized(), false);
});

test("0.6: cli-doctor.mjs is strictly read-only and creates 0 files in an empty JARVIS_DATA_DIR", () => {
  const emptyDir = mkdtempSync(join(tmpdir(), "jarvis-doctor-ro-"));
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", "scripts/cli-doctor.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, JARVIS_DATA_DIR: emptyDir },
      encoding: "utf8",
    });
    assert.ok(out.includes("DIAGNÓSTICO CONCLUÍDO COM SUCESSO"), "doctor exits cleanly");
    assert.deepEqual(
      readdirSync(emptyDir),
      [],
      "cli-doctor must create zero files in JARVIS_DATA_DIR",
    );
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("0.6: scripts/boot.mjs passes JARVIS_PORT to spawned backend process", () => {
  const bootSrc = readFileSync("scripts/boot.mjs", "utf8");
  assert.match(bootSrc, /JARVIS_PORT:\s*apiPort/);
});
