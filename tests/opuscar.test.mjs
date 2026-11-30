// tests/opuscar.test.mjs
// Testes unitários para o motor Lemo-Opuscar integrado ao JARVIS
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-test-opuscar-"));
process.env.JARVIS_NO_LISTEN = "1";

const { db } = await import("../server/db.js");
// Fixture espelha o boot do servidor: chave mestra (settings.js) antes de criar admin — com admin
// e sem chave o arranque fail-closed recusa (master_key_missing).
await import("../server/settings.js");
const { createAuth } = await import("../server/auth.js");
const auth = createAuth(db, { dataDir: process.env.JARVIS_DATA_DIR });
auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "director",
  password: "senha-muito-forte-1",
});
const ADMIN = auth.validateSession(
  auth.login({ username: "director", password: "senha-muito-forte-1", ip: "127.0.0.1" }).sid,
);

const {
  OPUSCAR_STYLES,
  listOpuscarStyles,
  getOpuscarStyle,
  parseQMap,
  generateSrt,
  createOpuscarFilm,
  getOpuscarJob,
  listOpuscarJobs,
  setOpuscarRenderer,
} = await import("../server/video/opuscar.js");

test("opuscar: catálogo de estilos cinematográficos", () => {
  const styles = listOpuscarStyles();
  assert.ok(styles.length >= 8);

  const docStyle = getOpuscarStyle("dark-documentary");
  assert.equal(docStyle.fps, 24);
  assert.ok(docStyle.palette.length >= 4);
  assert.ok(docStyle.motion_grammar.includes("pushes"));

  const blueprint = getOpuscarStyle("blueprint");
  assert.equal(blueprint.theme, "cyan");

  const unknown = getOpuscarStyle("non-existent");
  assert.equal(unknown, null);
});

test("opuscar: validação e parsing do Q-Map", () => {
  assert.throws(() => parseQMap(null), /Q-Map deve ser um objeto/);

  const raw = {
    meta: { title: "Short Film", duration: 45, style: "ascii-crt" },
    cues: [{ time: 1.5, scene: "terminal_init" }],
    subtitles: [{ start: 1.0, end: 4.5, text: "System initializing..." }],
  };

  const parsed = parseQMap(raw);
  assert.equal(parsed.meta.title, "Short Film");
  assert.equal(parsed.meta.duration, 45);
  assert.equal(parsed.meta.style, "ascii-crt");
  assert.equal(parsed.cues.length, 1);
  assert.equal(parsed.subtitles.length, 1);
  assert.equal(parsed.subtitles[0].text, "System initializing...");
});

test("opuscar: geração formatada de arquivo SRT", () => {
  const subtitles = [
    { start: 0.5, end: 3.2, text: "Primeira fala do documentário" },
    { start: 4.0, end: 7.8, text: "Segunda fala com revelação dramática" },
  ];

  const srt = generateSrt(subtitles);
  assert.ok(srt.includes("1\n00:00:00,500 --> 00:00:03,200\nPrimeira fala do documentário"));
  assert.ok(srt.includes("2\n00:00:04,000 --> 00:00:07,800\nSegunda fala com revelação dramática"));
});

test("opuscar: criação de job e isolamento de ownership", async () => {
  let rendered = false;
  setOpuscarRenderer(async ({ outputPath }) => {
    writeFileSync(outputPath, "fake-mp4-stream");
    rendered = true;
  });

  const job = await createOpuscarFilm({
    qmap: {
      meta: { title: "Filme Teste", duration: 10, style: "blueprint" },
      subtitles: [{ start: 1, end: 3, text: "Renderizando..." }],
    },
    code: "<canvas id='stage'></canvas>",
    adminId: ADMIN.adminId,
  });

  assert.equal(job.title, "Filme Teste");
  assert.equal(job.style, "blueprint");

  // Aguarda tick de renderização injetada
  await new Promise((r) => setTimeout(r, 50));

  const fetched = getOpuscarJob(job.id, ADMIN.adminId);
  assert.equal(fetched.id, job.id);
  assert.equal(fetched.status, "ready");
  assert.equal(rendered, true);

  // Outro admin não deve ver o job
  const otherAdminJob = getOpuscarJob(job.id, "outro-admin-id");
  assert.equal(otherAdminJob, null);

  const list = listOpuscarJobs(ADMIN.adminId);
  assert.ok(list.some((j) => j.id === job.id));

  setOpuscarRenderer(null);
});

test("opuscar: execução de ferramentas via callTool (opuscar_list_styles e opuscar_render_film)", async () => {
  const { callTool } = await import("../server/tools.js");

  const stylesOut = await callTool("opuscar_list_styles", {}, { principal: ADMIN });
  assert.ok(stylesOut.includes("dark-documentary"));
  assert.ok(stylesOut.includes("blueprint"));

  setOpuscarRenderer(async ({ outputPath }) => {
    writeFileSync(outputPath, "test-stream");
  });

  const renderOut = await callTool(
    "opuscar_render_film",
    {
      qmap: {
        meta: { title: "Filme Tool", duration: 15, style: "ascii-crt" },
        subtitles: [],
      },
      code: "<code></code>",
    },
    { principal: ADMIN },
  );

  assert.ok(renderOut.includes("Filme Lemo-Opuscar criado com sucesso"));
  assert.ok(renderOut.includes("ascii-crt"));

  setOpuscarRenderer(null);
});

test("opuscar: fail-closed na ausência de renderizador real configurado (A-04)", async () => {
  setOpuscarRenderer(null);
  delete process.env.OPUSCAR_WORKER_URL;

  const job = await createOpuscarFilm({
    qmap: {
      meta: { title: "Filme Sem Renderer", duration: 10, style: "dark-documentary" },
      subtitles: [],
    },
    code: "<canvas></canvas>",
    adminId: ADMIN.adminId,
  });

  // Aguarda tentativa de renderização assíncrona
  await new Promise((r) => setTimeout(r, 100));

  const fetched = getOpuscarJob(job.id, ADMIN.adminId);
  assert.equal(fetched.status, "failed", "deve falhar e não fingir sucesso com tela monocromática");
  assert.match(fetched.error, /opuscar_renderer_unconfigured/);
});
