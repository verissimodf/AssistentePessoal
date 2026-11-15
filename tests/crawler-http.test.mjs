// Coleta web nativa (Crawl4AI) — choke point HTTP: autenticação, CSRF, escopos, ownership,
// artefatos e importação sob `documents:write`. Servidor real em porta efêmera; motor duplo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-crawl-http-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
delete process.env.CRAWL4AI_API_TOKEN;
delete process.env.CRAWL4AI_URL;

const { createApp } = await import("../server/index.js");
const { db } = await import("../server/db.js");
const { createAuth, TOOL_SCOPES } = await import("../server/auth.js");
const { updateSettings } = await import("../server/settings.js");
const { setCrawlerEngineFetch, setCrawlerResolver, resetCrawlerState } =
  await import("../server/crawler.js");

const auth = createAuth(db, { dataDir: dir });
const PW = "senha-muito-forte-1";
const ORIGIN = "http://localhost:8080";
let server, base;
let ana = {},
  bia = {},
  ANA = null,
  BIA = null;

const req = (path, { method = "GET", body, cookie, csrf, origin = ORIGIN } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      ...(origin ? { origin } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { "x-jarvis-csrf": csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const jsonRes = (obj, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(obj),
});
const pageResult = (url) => ({
  success: true,
  url,
  status_code: 200,
  markdown: { fit_markdown: "", raw_markdown: "# Título\n\nConteúdo público verificável." },
  html: "<html><body>x</body></html>",
  links: { internal: [], external: [] },
  metadata: { title: "Título" },
});
const engine = async (url, options = {}) => {
  const parsed = new URL(url);
  if (parsed.pathname === "/health") return jsonRes({ status: "ok", version: "0.9.2" });
  if (parsed.pathname === "/crawl") {
    const target = JSON.parse(options.body).urls[0];
    return jsonRes({ results: [pageResult(target)] });
  }
  return jsonRes({}, 404);
};

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "ana", password: PW });
  const l1 = auth.login({ username: "ana", password: PW, ip: "127.0.0.1" });
  ana = { cookie: `jarvis_sid=${l1.sid}`, csrf: l1.csrf };
  ANA = auth.validateSession(l1.sid);
  const created = await req("/api/auth/admins", {
    method: "POST",
    cookie: ana.cookie,
    csrf: ana.csrf,
    body: { username: "bia", password: PW, currentPassword: PW },
  });
  assert.equal(created.status, 200);
  const l2 = auth.login({ username: "bia", password: PW, ip: "127.0.0.1" });
  bia = { cookie: `jarvis_sid=${l2.sid}`, csrf: l2.csrf };
  BIA = auth.validateSession(l2.sid);
  updateSettings(
    {
      integrations: {
        crawl4ai: {
          enabled: true,
          command: "http://crawl4ai:11235",
          apiKey: "token-de-teste-012345678abcdef0123456789abcdef0123456789abcdef0123456",
          engineVersion: "0.9.2",
          egressPolicy: "failclosed",
          engineImage: "crawl4ai-egress:failclosed-teste",
        },
      },
    },
    { adminId: ana.adminId ?? ANA.adminId },
  );
  setCrawlerEngineFetch(engine);
  setCrawlerResolver((hostname, options, cb) =>
    cb(null, [{ address: "93.184.216.34", family: 4 }]),
  );
});

after(() => {
  resetCrawlerState();
  server?.close();
});

test("status: disponível só com config global válida; token nunca aparece na resposta", async () => {
  const r = await req("/api/crawl/status", { cookie: ana.cookie });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.enabled, true);
  assert.equal(body.available, true);
  assert.equal(body.egressPolicy, "failclosed");
  assert.equal(body.engineVersion, "0.9.2");
  assert.ok(!JSON.stringify(body).includes("token-de-teste"));
});

test("CSRF e schema fechado: mutação sem token é 403; script/proxy é 400", async () => {
  const noCsrf = await req("/api/crawl/runs", {
    method: "POST",
    cookie: ana.cookie,
    body: { url: "https://example.test/docs" },
  });
  assert.equal(noCsrf.status, 403);
  assert.equal((await noCsrf.json()).error, "csrf");
  for (const field of [
    { script: "alert(1)" },
    { proxy: "http://127.0.0.1:3128" },
    { session_id: "x" },
  ]) {
    const bad = await req("/api/crawl/runs", {
      method: "POST",
      cookie: ana.cookie,
      csrf: ana.csrf,
      body: { url: "https://example.test/docs", ...field },
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, "crawl_request_unknown_field");
  }
  const privateIp = await req("/api/crawl/runs", {
    method: "POST",
    cookie: ana.cookie,
    csrf: ana.csrf,
    body: { url: "http://169.254.169.254/latest/meta-data" },
  });
  assert.equal(privateIp.status, 400);
});

test("execução E2E pelo ponto de entrada HTTP com artefatos e isolamento entre admins", async () => {
  const created = await req("/api/crawl/runs", {
    method: "POST",
    cookie: ana.cookie,
    csrf: ana.csrf,
    body: { url: "https://example.test/docs", label: "http" },
  });
  assert.equal(created.status, 200);
  const { run } = await created.json();
  assert.ok(run.id);

  let view = null;
  for (let i = 0; i < 150; i++) {
    const r = await req(`/api/crawl/runs/${run.id}`, { cookie: ana.cookie });
    view = await r.json();
    if (["completed", "partial", "failed", "cancelled"].includes(view.status)) break;
    await new Promise((res) => setTimeout(res, 20));
  }
  assert.equal(view.status, "completed");
  assert.equal(view.pages_completed, 1);

  const pages = await (await req(`/api/crawl/runs/${run.id}/pages`, { cookie: ana.cookie })).json();
  assert.equal(pages.items.length, 1);
  assert.equal(pages.items[0].status, "completed");
  assert.ok(!("links_json" in pages.items[0]));
  assert.ok(Array.isArray(pages.items[0].links));

  const arts = await (
    await req(`/api/crawl/runs/${run.id}/artifacts`, { cookie: ana.cookie })
  ).json();
  assert.ok(arts.items.some((a) => a.kind === "page_markdown"));
  const art = arts.items.find((a) => a.kind === "page_markdown");
  const raw = await req(`/api/crawl/artifacts/${art.id}`, { cookie: ana.cookie });
  assert.equal(raw.status, 200);
  assert.match(raw.headers.get("content-type") || "", /text\/markdown/);
  assert.match(await raw.text(), /Conteúdo web não confiável/);

  // Outro proprietário: 404 uniforme em tudo, inclusive no artefato.
  assert.equal((await req(`/api/crawl/runs/${run.id}`, { cookie: bia.cookie })).status, 404);
  assert.equal((await req(`/api/crawl/runs/${run.id}/pages`, { cookie: bia.cookie })).status, 404);
  assert.equal(
    (await req(`/api/crawl/runs/${run.id}/artifacts`, { cookie: bia.cookie })).status,
    404,
  );
  assert.equal((await req(`/api/crawl/artifacts/${art.id}`, { cookie: bia.cookie })).status, 404);
  assert.equal(
    (
      await req(`/api/crawl/runs/${run.id}/cancel`, {
        method: "POST",
        cookie: bia.cookie,
        csrf: bia.csrf,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await req(`/api/crawl/runs/${run.id}/import`, {
        method: "POST",
        cookie: bia.cookie,
        csrf: bia.csrf,
      })
    ).status,
    404,
  );
  const biaList = await (await req("/api/crawl/runs", { cookie: bia.cookie })).json();
  assert.ok(!biaList.items.some((x) => x.id === run.id));
});

test("importação exige documents:write (token só com web recebe 403)", async () => {
  const created = await req("/api/crawl/runs", {
    method: "POST",
    cookie: ana.cookie,
    csrf: ana.csrf,
    body: { url: "https://example.test/import" },
  });
  const { run } = await created.json();
  let view = null;
  for (let i = 0; i < 150; i++) {
    view = await (await req(`/api/crawl/runs/${run.id}`, { cookie: ana.cookie })).json();
    if (["completed", "partial", "failed", "cancelled"].includes(view.status)) break;
    await new Promise((res) => setTimeout(res, 20));
  }
  const webOnly = auth.createServiceToken(ANA, { name: "scraper", scopes: ["web"] });
  const denied = await req(`/api/crawl/runs/${run.id}/import`, {
    method: "POST",
    cookie: `jarvis_sid=${webOnly.token}`,
    body: {},
  });
  // Token de serviço não usa cookie: envie como bearer para o choke point real.
  const deniedBearer = await fetch(`${base}/api/crawl/runs/${run.id}/import`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      authorization: `Bearer ${webOnly.token}`,
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(deniedBearer.status, 403);
  assert.equal((await deniedBearer.json()).need, "documents:write");
  // A sessão de ana (todos os escopos) importa com sucesso.
  const ok = await req(`/api/crawl/runs/${run.id}/import`, {
    method: "POST",
    cookie: ana.cookie,
    csrf: ana.csrf,
    body: {},
  });
  assert.equal(ok.status, 200);
  const out = await ok.json();
  assert.ok(out.document.id);
  assert.equal(out.pages, 1);
  // Scope de ferramenta coerente com a rota.
  assert.equal(TOOL_SCOPES.crawl_web, "web");
  assert.equal(TOOL_SCOPES.crawl_import, "documents:write");
  // `denied` só existe para provar que cookie de serviço não autentica.
  assert.ok(denied.status === 401 || denied.status === 403);
});

test("limpeza é restrita à sessão administrativa verificada", async () => {
  const token = auth.createServiceToken(ANA, { name: "job", scopes: ["web"] });
  const denied = await fetch(`${base}/api/crawl/cleanup`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      authorization: `Bearer ${token.token}`,
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(denied.status, 403);
  const ok = await req("/api/crawl/cleanup", {
    method: "POST",
    cookie: ana.cookie,
    csrf: ana.csrf,
    body: {},
  });
  assert.equal(ok.status, 200);
  assert.ok(typeof (await ok.json()).removed === "number");
});
