// Hub e dados exclusivos em /tmp: cópia manual, sem catálogo ou descoberta/provisionamento automático.
// Não demonstra imposição técnica de D9 nem valida sandbox; worker configurado não comprova isolamento.
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "openfilm-skill-test-"));
const hub = join(root, "hub");
const data = join(root, "data");
mkdirSync(join(hub, "skills", "openfilm-film"), { recursive: true });
mkdirSync(data);
const content = readFileSync(
  new URL("../skills/vendor/openfilm-film/SKILL.md", import.meta.url),
  "utf8",
);
writeFileSync(join(hub, "skills", "openfilm-film", "SKILL.md"), content);
const skillPath = "skills/openfilm-film/SKILL.md";
process.env.JARVIS_GLOBAL_SKILLS_DIR = hub;
process.env.JARVIS_DATA_DIR = data;
process.env.JARVIS_NO_LISTEN = "1";
delete process.env.MEDIA_WORKER_URL;
delete process.env.MEDIA_WORKER_TOKEN;

const { callTool } = await import("../server/tools.js");
const { loadSkill } = await import("../server/skills.js");
const { db } = await import("../server/db.js");
const { createProject, requestRender } = await import("../server/openfilm.js");
const ctx = (scopes, adminId = "skill-test-admin") => ({
  principal: { type: "bot", adminId, scopes },
  autonomy: "full",
  pending: [],
});

test.after(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

test("load_skill explícito lê a skill real somente com skills:read", async () => {
  assert.equal(existsSync(join(hub, "catalog.json")), false);
  const result = await callTool("load_skill", { skill: skillPath }, ctx(["skills:read"]));
  assert.ok(
    result.includes(content),
    "o conteúdo carregado deve ser o arquivo real copiado para o hub",
  );
  assert.equal(existsSync(join(hub, "catalog.json")), false);
  assert.match(result, /OpenFilm: projetos de filme/);
  assert.match(result, /sandbox verificado/);
  assert.match(result, /bloqueie a operação/);
  assert.match(
    await callTool("load_skill", { skill: skillPath }, ctx([])),
    /Permissão negada.*skills:read/,
  );
  assert.match(
    await callTool("load_skill", { skill: skillPath }, ctx(["skills:read"], null)),
    /administrador proprietário/,
  );
});

test("confinamento rejeita traversal e symlink para fora do hub", async () => {
  assert.match(
    await callTool("load_skill", { skill: "../../outside" }, ctx(["skills:read"])),
    /Erro de segurança/,
  );
  writeFileSync(join(root, "outside.md"), "outside secret marker");
  symlinkSync(join(root, "outside.md"), join(hub, "skills", "openfilm-film", "escape.md"));
  assert.throws(() => loadSkill("skills/openfilm-film/escape.md", hub), /path_traversal_detected/);
});

test("render sem worker configurado falha fechado para projeto próprio", async () => {
  db.prepare(
    "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
  ).run("skill-test-admin", "skill-test-admin", "test", new Date().toISOString());
  const principal = ctx(["media:generate"]).principal;
  const { id } = createProject(principal);
  await assert.rejects(
    requestRender(principal, id),
    (e) => e.code === "render_disabled" && e.status === 503,
  );
  assert.match(
    await callTool("openfilm_render", { id }, ctx(["media:generate"])),
    /render_disabled/,
  );
  assert.match(
    await callTool("openfilm_render", { id }, ctx([])),
    /Permissão negada.*media:generate/,
  );
  await assert.rejects(
    requestRender({ adminId: "other-admin" }, id),
    (e) => e.code === "not_found",
  );
});
