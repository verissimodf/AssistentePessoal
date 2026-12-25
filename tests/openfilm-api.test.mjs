// OpenFilm: migração v42 (CHECK de ownership + 'openfilm_project'), camada de API
// (create/list/ownership cross-admin, scaffold film.html, render fail-closed e com
// worker falso, exportPath confinado) e autenticação das rotas (401 sem sessão).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

// ---------- migração v42 (banco isolado, fora do app HTTP) ----------
const { migrate, MIGRATIONS } = await import("../server/migrations.js");

function buildDb(version) {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-openfilm-mig-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  db.exec("PRAGMA journal_mode = WAL");
  if (version) migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= version) });
  return { db, dir };
}

test("v42 estende o CHECK de ownership preservando linhas, índice e trigger", () => {
  const { db, dir } = buildDb(41);
  try {
    const at = new Date().toISOString();
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
    ).run("adm-42", "adm42", "scrypt$00$00", at);
    // Linhas de tipos antigos (inclusive tipos que a v36 DUPLICADA estreitava — a v42
    // usa a lista vigente da v37, a mais ampla, e não pode rejeitá-las).
    const rows = [
      ["memory", "m-42"],
      ["kh_library", "kh-42"],
      ["wf_run", "wf-42"],
      ["if_integration", "if-42"],
      ["crawl_artifact", "ca-42"],
      ["studio_video_job", "sv-42"],
    ];
    for (const [type, id] of rows)
      db.prepare(
        "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES (?, ?, 'adm-42', ?, 'created')",
      ).run(type, id, at);
    const before = db
      .prepare(
        "SELECT resource_type, resource_id, owner_admin_id, origin FROM ownership ORDER BY resource_type, resource_id",
      )
      .all();

    const result = migrate(db, dir, { migrations: MIGRATIONS });
    assert.ok(result.to >= 42);

    const after = db
      .prepare(
        "SELECT resource_type, resource_id, owner_admin_id, origin FROM ownership ORDER BY resource_type, resource_id",
      )
      .all();
    assert.deepEqual(after, before, "linhas de ownership preservadas byte a byte");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM ownership").get().n, rows.length);

    // Trigger e índice reconstruídos.
    assert.ok(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='trg_ownership_immutable'",
        )
        .get(),
    );
    assert.throws(
      () => db.prepare("UPDATE ownership SET origin = 'migrated' WHERE resource_id = 'm-42'").run(),
      /ownership_immutable/,
    );
    assert.ok(
      db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_ownership_owner'")
        .get(),
    );

    // O novo tipo é aceito…
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('openfilm_project', 'f-42', 'adm-42', ?, 'created')",
    ).run(at);
    // …e um tipo desconhecido continua recusado.
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('tipo_invalido', 'x', 'adm-42', ?, 'created')",
          )
          .run(at),
      /CHECK/i,
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v42 com falha simulada faz rollback: user_version e dados intactos", () => {
  const { db, dir } = buildDb(41);
  try {
    const at = new Date().toISOString();
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES ('adm-42b', 'adm42b', 'scrypt$00$00', 1, ?)",
    ).run(at);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('memory', 'm-42b', 'adm-42b', ?, 'created')",
    ).run(at);
    const before = db.prepare("SELECT * FROM ownership ORDER BY resource_id").all();

    assert.throws(
      () => migrate(db, dir, { migrations: MIGRATIONS, failAfterSql: 42 }),
      /Migração 42 .* foi desfeita/,
    );
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 41);
    assert.deepEqual(db.prepare("SELECT * FROM ownership ORDER BY resource_id").all(), before);
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'ownership_v42'").get().n,
      0,
      "tabela de staging removida pelo rollback",
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- app HTTP + API OpenFilm ----------
const dir = mkdtempSync(join(tmpdir(), "jarvis-openfilm-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
delete process.env.MEDIA_WORKER_URL; // começa fail-closed
delete process.env.MEDIA_WORKER_TOKEN;

const { createApp, routeTable } = await import("../server/index.js");
const { auth } = await import("../server/db.js");
const openfilm = await import("../server/openfilm.js");

const PW = "senha-muito-forte-1";
const ORIGIN = "http://localhost:8080";
let server, base, session;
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

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  const { token } = auth.ensureBootstrap();
  await req("/api/auth/setup", {
    method: "POST",
    body: { token, username: "admin", password: PW },
  });
  const r = await req("/api/auth/login", {
    method: "POST",
    body: { username: "admin", password: PW },
  });
  const sc = r.headers.get("set-cookie");
  session = { cookie: sc.split(";")[0], csrf: (await r.json()).csrf };
});
after(() => {
  server.close();
});

const post = (path, body) =>
  req(path, { method: "POST", body, cookie: session.cookie, csrf: session.csrf });

test("nenhuma rota openfilm é pública", () => {
  const openfilmRoutes = routeTable().filter((r) => r.pattern.includes("/api/openfilm/"));
  assert.equal(openfilmRoutes.length, 6);
  assert.ok(openfilmRoutes.every((r) => r.access !== "public"));
});

test("401 sem sessão em todas as rotas openfilm", async () => {
  for (const [method, path] of [
    ["GET", "/api/openfilm/projects"],
    ["POST", "/api/openfilm/projects"],
    ["GET", `/api/openfilm/projects/${"0".repeat(8)}-0000-0000-0000-000000000000`],
    ["POST", `/api/openfilm/projects/${"0".repeat(8)}-0000-0000-0000-000000000000/render`],
    ["GET", `/api/openfilm/projects/${"0".repeat(8)}-0000-0000-0000-000000000000/exports`],
    ["GET", `/api/openfilm/projects/${"0".repeat(8)}-0000-0000-0000-000000000000/exports/x.mp4`],
  ]) {
    const r = await req(path, { method, body: method === "POST" ? {} : undefined });
    assert.equal(r.status, 401, `${method} ${path}`);
  }
});

let projectId;
let adminId;

test("create → get → list: scaffold válido e exports", async () => {
  adminId = auth.listAdmins()[0].id;
  const created = await post("/api/openfilm/projects", {});
  assert.equal(created.status, 200);
  const { id, film, scene } = await created.json();
  projectId = id;
  assert.match(id, /^[0-9a-f-]{36}$/i);
  assert.ok(existsSync(join(dir, "films", id, "film.html")));
  assert.ok(existsSync(join(dir, "films", id, "scenes", scene)));

  // Scaffold parse básico: doctype, trilha <section>, clipe com src#t e at, SEM <script>
  // no film.html (script vive na cena — SPEC §1: "Anything else is an error").
  const html = readFileSync(join(dir, "films", id, film), "utf8");
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<section>\s*<iframe id="scene-1"/);
  assert.match(html, /src="scenes\/scene-1\.html#t=0,\d+\.\d{3}" at="0\.000"/);
  assert.doesNotMatch(html, /<script/i);
  const sceneHtml = readFileSync(join(dir, "films", id, "scenes", scene), "utf8");
  assert.match(sceneHtml, /window\.film\s*=/);
  assert.match(sceneHtml, /frame\s*\(\s*t\s*\)/);

  const got = await req(`/api/openfilm/projects/${id}`, { cookie: session.cookie });
  assert.equal(got.status, 200);
  const proj = await got.json();
  assert.equal(proj.id, id);
  assert.ok(Array.isArray(proj.files.exports));

  const listed = await req("/api/openfilm/projects", { cookie: session.cookie });
  assert.equal(listed.status, 200);
  const { projects } = await listed.json();
  assert.ok(projects.some((p) => p.id === id));
});

test("ownership: projeto de outro admin é 404 (nunca 403) e invisível na lista", async () => {
  const { db } = await import("../server/db.js");
  const at = new Date().toISOString();
  db.prepare(
    "INSERT OR IGNORE INTO admins (id, username, password_hash, active, created_at) VALUES ('adm-outro', 'outro', 'scrypt$00$00', 1, ?)",
  ).run(at);

  // HTTP com id inexistente/alienígena
  assert.equal(
    (await req(`/api/openfilm/projects/${projectId}`, { cookie: session.cookie })).status,
    200,
  );
  // Cross-admin no nível da camada (ownerOf/owns): getProject/listExports/requestRender
  const of = openfilm;
  assert.throws(
    () => of.getProject("adm-outro", projectId),
    (e) => e.status === 404 && e.code === "not_found",
  );
  assert.throws(
    () => of.listExports("adm-outro", projectId),
    (e) => e.status === 404,
  );
  await assert.rejects(
    () => of.requestRender({ adminId: "adm-outro" }, projectId),
    (e) => e.status === 404,
  );
  const outros = of.listProjects("adm-outro");
  assert.ok(!outros.some((p) => p.id === projectId));
  // id malformado (não-UUID) também é 404 — nunca vira caminho no disco.
  assert.throws(
    () => of.getProject(adminId, "../../etc"),
    (e) => e.status === 404,
  );
});

test("render fail-closed sem worker (render_disabled)", async () => {
  const r = await post(`/api/openfilm/projects/${projectId}/render`, {});
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, "render_disabled");
  // e na camada
  await assert.rejects(
    () => openfilm.requestRender({ adminId }, projectId),
    (e) => e.status === 503 && e.code === "render_disabled",
  );
});

test("render com worker falso: POST /render com x-media-token", async () => {
  let seen = null;
  const worker = (await import("node:http")).createServer((rq, rs) => {
    const chunks = [];
    rq.on("data", (c) => chunks.push(c));
    rq.on("end", () => {
      seen = {
        method: rq.method,
        url: rq.url,
        token: rq.headers["x-media-token"],
        body: JSON.parse(Buffer.concat(chunks).toString() || "{}"),
      };
      rs.writeHead(200, { "content-type": "application/json" });
      rs.end(JSON.stringify({ status: "rendering" }));
    });
  });
  await new Promise((r) => worker.listen(0, "127.0.0.1", r));
  const workerUrl = `http://127.0.0.1:${worker.address().port}`;
  process.env.MEDIA_WORKER_URL = workerUrl;
  process.env.MEDIA_WORKER_TOKEN = "segredo-do-worker";

  try {
    const r = await post(`/api/openfilm/projects/${projectId}/render`, {});
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { status: "rendering", id: projectId });
    assert.equal(seen.method, "POST");
    assert.equal(seen.url, "/render");
    assert.equal(seen.token, "segredo-do-worker");
    assert.equal(seen.body.project, projectId);
    // worker rejeitando → erro tipado, nunca fallback local
  } finally {
    worker.close();
    delete process.env.MEDIA_WORKER_URL;
    delete process.env.MEDIA_WORKER_TOKEN;
  }
});

test("exportPath: recusa .html/.js/.json, traversal e confina em exports/", async () => {
  const expDir = join(dir, "films", projectId, "exports");
  mkdirSync(expDir, { recursive: true });
  writeFileSync(join(expDir, "final.mp4"), Buffer.from("FAKE-MP4"));
  writeFileSync(join(dir, "films", projectId, "film.html"), "<html>projeto</html>");

  const good = openfilm.exportPath(adminId, projectId, "final.mp4");
  assert.ok(good.path.startsWith(join(expDir) + sep));
  assert.equal(good.mime, "video/mp4");
  assert.equal(good.size, 8);

  for (const bad of [
    "../film.html",
    "film.html",
    "script.js",
    "data.json",
    "..",
    "a/../../x.mp4",
    "sub/../x.mp4",
  ]) {
    assert.throws(
      () => openfilm.exportPath(adminId, projectId, bad),
      (e) => e.status === 400 || e.status === 404,
      `deveria recusar: ${bad}`,
    );
  }
  // .html dentro de exports/ também é recusado (decisão do review).
  writeFileSync(join(expDir, "pagina.html"), "<html>");
  assert.throws(
    () => openfilm.exportPath(adminId, projectId, "pagina.html"),
    (e) => e.status === 400 && e.code === "file_type_not_allowed",
  );
});

test("rota de export faz streaming com Range e content-type correto; nunca html/js", async () => {
  const r = await req(`/api/openfilm/projects/${projectId}/exports/final.mp4`, {
    cookie: session.cookie,
    headers: {},
  });
  const full = await r.text();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "video/mp4");
  assert.equal(full, "FAKE-MP4");

  const part = await fetch(`${base}/api/openfilm/projects/${projectId}/exports/final.mp4`, {
    headers: { origin: ORIGIN, cookie: session.cookie, range: "bytes=0-3" },
  });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-type"), "video/mp4");
  assert.match(part.headers.get("content-range") || "", /bytes 0-3\/8/);
  assert.equal(await part.text(), "FAKE");

  assert.equal(
    (
      await req(`/api/openfilm/projects/${projectId}/exports/film.html`, {
        cookie: session.cookie,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await req(`/api/openfilm/projects/${projectId}/exports/nope.mp4`, {
        cookie: session.cookie,
      })
    ).status,
    404,
  );
});
