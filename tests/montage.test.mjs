// tests/montage.test.mjs
// Testes unitários para o orquestrador OpenMontage integrado ao JARVIS
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-test-montage-"));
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
  listMontagePipelines,
  getMontagePipeline,
  validateMontageTimeline,
  generateMontageTimeline,
  createMontageRenderJob,
  getMontageJob,
  listMontageJobs,
  setMontageRenderer,
} = await import("../server/montage.js");

const { callTool, TOOL_DEFS } = await import("../server/tools.js");
const { TOOL_SCOPES } = await import("../server/auth.js");
const { TOOL_META } = await import("../server/diagnostics.js");

test("montage: catálogo de pipelines e modelos de cena", () => {
  const pipelines = listMontagePipelines();
  assert.ok(Array.isArray(pipelines), "deve retornar lista de pipelines");
  assert.ok(pipelines.length >= 5, "deve conter no mínimo 5 pipelines pré-configurados");

  const expectedIds = [
    "screen-demo",
    "animated-explainer",
    "cinematic",
    "documentary-montage",
    "clip-factory",
  ];
  for (const id of expectedIds) {
    const p = getMontagePipeline(id);
    assert.ok(p, `pipeline '${id}' deve estar registrado`);
    assert.ok(p.name, `pipeline '${id}' deve ter nome`);
    assert.ok(p.aspectRatio, `pipeline '${id}' deve ter aspectRatio definido`);
    assert.ok(Array.isArray(p.sampleCuts), `pipeline '${id}' deve ter sampleCuts`);
    assert.ok(p.sampleCuts.length > 0, `pipeline '${id}' sampleCuts não pode ser vazio`);
  }
});

test("montage: validação e parsing rigoroso da timeline", () => {
  // Erro em timeline vazia ou inválida
  assert.throws(() => validateMontageTimeline(null), /objeto válido/);
  assert.throws(() => validateMontageTimeline({ cuts: [] }), /pelo menos 1 corte/);

  // Timeline válida com múltiplos tipos de cortes OpenMontage
  const raw = {
    pipelineId: "screen-demo",
    title: "Teste OpenMontage",
    cuts: [
      {
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 3.5,
        text: "Título Hero",
        subtitle: "Subtítulo Hero",
      },
      {
        type: "terminal_scene",
        in_seconds: 3.5,
        out_seconds: 9,
        terminalTitle: "bash",
        prompt: "jarvis$",
        steps: [{ type: "cmd", cmd: "status" }],
      },
      {
        type: "callout",
        in_seconds: 9,
        out_seconds: 14,
        title: "Aviso",
        text: "Conteúdo do callout",
        callout_type: "tip",
      },
      {
        type: "comparison",
        in_seconds: 14,
        out_seconds: 20,
        title: "Antes vs Depois",
        leftLabel: "Antigo",
        leftValue: "100",
        rightLabel: "Novo",
        rightValue: "10",
      },
      {
        type: "progress_bar",
        in_seconds: 20,
        out_seconds: 25,
        title: "Meta",
        progress: 0.85,
        progressLabel: "85%",
      },
    ],
  };

  const validated = validateMontageTimeline(raw);
  assert.equal(validated.title, "Teste OpenMontage");
  assert.equal(validated.duration, 25);
  assert.equal(validated.cuts.length, 5);
  assert.equal(validated.cuts[0].type, "hero_title");
  assert.equal(validated.cuts[1].type, "terminal_scene");
  assert.equal(validated.cuts[4].progress, 0.85);
});

test("montage: geração automática de timeline a partir de tópico", () => {
  const generated = generateMontageTimeline({
    topic: "Arquitetura Zero-Trust",
    pipelineId: "animated-explainer",
    durationSeconds: 30,
  });

  assert.equal(generated.pipelineId, "animated-explainer");
  assert.equal(generated.duration, 30);
  assert.ok(generated.cuts.length >= 3);
  assert.ok(
    generated.cuts[0].text.includes("Zero-Trust"),
    "o primeiro corte deve incorporar o tópico fornecido",
  );
});

test("montage: ciclo de vida do render job e isolamento de ownership", async () => {
  let rendered = false;
  setMontageRenderer(async ({ outputPath }) => {
    writeFileSync(outputPath, "fake-mp4-content");
    rendered = true;
  });

  const timeline = generateMontageTimeline({
    topic: "Soberania Computacional",
    pipelineId: "cinematic",
    durationSeconds: 20,
  });

  const job = await createMontageRenderJob({
    timeline,
    pipelineId: "cinematic",
    title: "Filme Soberania",
    adminId: ADMIN.adminId,
  });

  assert.equal(job.title, "Filme Soberania");
  assert.equal(job.duration, 20);

  // Aguarda tick de renderização injetada
  await new Promise((r) => setTimeout(r, 60));

  const fetched = getMontageJob(ADMIN.adminId, job.id);
  assert.ok(fetched);
  assert.equal(fetched.id, job.id);
  assert.equal(fetched.status, "ready");
  assert.equal(rendered, true);

  // Outro admin não deve ver o job (Zero-Trust)
  const otherAdminJob = getMontageJob("outro-admin-id", job.id);
  assert.equal(otherAdminJob, null);

  const list = listMontageJobs(ADMIN.adminId);
  assert.ok(list.some((j) => j.id === job.id));

  const otherList = listMontageJobs("outro-admin-id");
  assert.equal(otherList.length, 0);

  setMontageRenderer(null);
});

test("montage: execução de ferramentas via callTool e verificação de escopos", async () => {
  // 1. Escopos e Metadados
  assert.equal(TOOL_SCOPES.montage_list_pipelines, "media:read");
  assert.equal(TOOL_SCOPES.montage_generate_timeline, "media:generate");
  assert.equal(TOOL_SCOPES.montage_render_video, "media:generate");

  assert.ok(TOOL_META.montage_list_pipelines, "deve ter metadata no diagnostics");
  assert.ok(TOOL_META.montage_generate_timeline, "deve ter metadata no diagnostics");
  assert.ok(TOOL_META.montage_render_video, "deve ter metadata no diagnostics");

  // 2. Execução: montage_list_pipelines
  const pipelinesJson = await callTool("montage_list_pipelines", {}, { principal: ADMIN });
  const pipelines = JSON.parse(pipelinesJson);
  assert.ok(Array.isArray(pipelines));
  assert.ok(pipelines.some((p) => p.id === "screen-demo"));

  // 3. Execução: montage_generate_timeline
  const timelineJson = await callTool(
    "montage_generate_timeline",
    { topic: "Deploy em Produção", pipelineId: "screen-demo", durationSeconds: 25 },
    { principal: ADMIN },
  );
  const timeline = JSON.parse(timelineJson);
  assert.equal(timeline.pipelineId, "screen-demo");
  assert.ok(timeline.cuts.length > 0);

  // 4. Execução: montage_render_video
  setMontageRenderer(async ({ outputPath }) => {
    writeFileSync(outputPath, "tool-mp4-content");
  });

  const renderRes = await callTool(
    "montage_render_video",
    { timeline, pipelineId: "screen-demo", title: "Vídeo de Produção" },
    { principal: ADMIN },
  );
  assert.ok(
    renderRes.includes("enfileirada com sucesso"),
    "deve retornar mensagem de sucesso com ID",
  );

  setMontageRenderer(null);

  // 5. Execução: montage_verify_floor
  assert.equal(TOOL_SCOPES.montage_verify_floor, "media:read");
  assert.ok(TOOL_META.montage_verify_floor);
  const floorReportRaw = await callTool(
    "montage_verify_floor",
    { timeline, platform: "landscape-16-9" },
    { principal: ADMIN },
  );
  const floorReport = JSON.parse(floorReportRaw);
  assert.equal(typeof floorReport.passed, "boolean");
  assert.ok(floorReport.score >= 0);
  assert.ok(Array.isArray(floorReport.findings));

  // 6. Execução: montage_align_speech
  assert.equal(TOOL_SCOPES.montage_align_speech, "media:generate");
  assert.ok(TOOL_META.montage_align_speech);
  const alignedRaw = await callTool(
    "montage_align_speech",
    {
      timeline,
      transcript: [
        { id: "s1", text: "Início", start: 0, end: 5 },
        { id: "s2", text: "Fim", start: 5, end: 12 },
      ],
    },
    { principal: ADMIN },
  );
  const aligned = JSON.parse(alignedRaw);
  assert.equal(aligned.cuts.length, timeline.cuts.length);

  // 7. Execução: montage_export_capcut
  assert.equal(TOOL_SCOPES.montage_export_capcut, "media:generate");
  assert.ok(TOOL_META.montage_export_capcut);
  const capcutRes = await callTool(
    "montage_export_capcut",
    { timeline, pipelineId: "screen-demo", title: "CapCut Export Test" },
    { principal: ADMIN },
  );
  assert.ok(capcutRes.includes("Rascunho CapCut exportado com sucesso"));
});

test("montage: fail-closed na ausência de renderizador real configurado (A-03)", async () => {
  setMontageRenderer(null);
  delete process.env.MONTAGE_WORKER_URL;

  const timeline = generateMontageTimeline({
    topic: "Teste Fail-Closed",
    pipelineId: "screen-demo",
    durationSeconds: 10,
  });

  const job = await createMontageRenderJob({
    timeline,
    pipelineId: "screen-demo",
    title: "Job Sem Renderer",
    adminId: ADMIN.adminId,
  });

  // Aguarda tentativa de renderização assíncrona
  await new Promise((r) => setTimeout(r, 100));

  const fetched = getMontageJob(ADMIN.adminId, job.id);
  assert.equal(fetched.status, "failed", "deve falhar e não fingir sucesso com tela monocromática");
  assert.match(fetched.error, /openmontage_renderer_unconfigured/);
});
