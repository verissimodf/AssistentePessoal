// Mídia autenticada do Estúdio precisa de CORS quando o painel está em outra origem/porta
// (dev :8080 → API :7777). Sem isso o navegador bloqueia imagem/vídeo mesmo com sessão.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const dir = mkdtempSync(join(tmpdir(), "jarvis-studio-cors-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { db, auth } = await import("../server/db.js");
const { assignNew } = await import("../server/ownership.js");
const { createApp } = await import("../server/index.js");
const { studioRoot } = await import("../server/studio.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "cors-admin",
  password: "senha-muito-forte-9",
});
const admin = db.prepare("SELECT id FROM admins WHERE username='cors-admin'").get().id;

const folder = join(studioRoot(), "uploads");
mkdirSync(folder, { recursive: true });
const id = randomUUID();
const path = join(folder, `${id}.png`);
const bytes = Buffer.alloc(2048, 7);
writeFileSync(path, bytes);
db.prepare(
  `INSERT INTO studio_assets(id,owner_admin_id,job_id,kind,name,path,mime,bytes,width,height,sha256,meta_json,created_at)
   VALUES(?,?,NULL,'image',?,?, 'image/png', ?,96,64,'x','{}',?)`,
).run(id, admin, `${id}.png`, path, bytes.length, new Date().toISOString());
assignNew("studio_asset", id, admin);

const app = createApp();
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

const login = await fetch(`${base}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: "cors-admin", password: "senha-muito-forte-9" }),
});
assert.equal(login.status, 200);
const cookie = String(login.headers.get("set-cookie") || "").split(";")[0];
assert.ok(cookie);

test("GET de ativo ecoa CORS para origem confiável", async () => {
  const r = await fetch(`${base}/api/studio/assets/${id}`, {
    headers: { cookie, origin: "http://127.0.0.1:8080" },
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.equal(r.headers.get("access-control-allow-origin"), "http://127.0.0.1:8080");
  assert.equal(r.headers.get("access-control-allow-credentials"), "true");
  assert.equal((await r.arrayBuffer()).byteLength, bytes.length);
});

test("Range também recebe CORS (seek do player)", async () => {
  const r = await fetch(`${base}/api/studio/assets/${id}`, {
    headers: { cookie, origin: "http://127.0.0.1:8080", range: "bytes=0-99" },
  });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), `bytes 0-99/${bytes.length}`);
  assert.equal(r.headers.get("access-control-allow-origin"), "http://127.0.0.1:8080");
});

test("origem não confiável não recebe CORS", async () => {
  const r = await fetch(`${base}/api/studio/assets/${id}`, {
    headers: { cookie, origin: "https://evil.example" },
  });
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test.after(() => server.close());
