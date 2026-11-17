// tests/capcut-export.test.mjs
// Testes unitários para o exportador de rascunhos para CapCut (Desktop e Mobile)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  generateCapCutDraft,
  exportCapCutDraftToDisk,
} from "../server/media/capcut-export.js";

const sampleTimeline = {
  pipelineId: "clip-factory",
  title: "Reel de IA Local",
  duration: 15,
  cuts: [
    {
      id: "intro",
      type: "hero_title",
      in_seconds: 0,
      out_seconds: 4,
      text: "IA LOCAL SEM CUSTO",
      subtitle: "Aprenda a rodar modelos abertos",
      backgroundColor: "#000000",
      color: "#f43f5e",
    },
    {
      id: "stat",
      type: "stat_card",
      in_seconds: 4,
      out_seconds: 10,
      stat: "R$ 0,00",
      subtitle: "Custo por mês",
      backgroundColor: "#111827",
      color: "#22c55e",
    },
    {
      id: "cta",
      type: "hero_title",
      in_seconds: 10,
      out_seconds: 15,
      text: "Acesse jarvis.laytech.com.br",
      backgroundColor: "#000000",
      color: "#ffffff",
    },
  ],
};

test("capcut-export: estrutura do draft_content.json gerado", () => {
  const { draftId, draftContent, metaInfo } = generateCapCutDraft({
    timeline: sampleTimeline,
    pipeline: { width: 1080, height: 1920, fps: 30, aspectRatio: "9:16" },
    title: "Meu Reel CapCut",
  });

  assert.ok(draftId, "deve gerar draftId único");
  assert.equal(draftContent.new_version, "8.5.0");
  assert.equal(draftContent.fps, 30);
  assert.equal(draftContent.canvas_config.width, 1080);
  assert.equal(draftContent.canvas_config.height, 1920);
  assert.equal(draftContent.canvas_config.ratio, "9:16");

  // Duração em microssegundos: 15s * 1.000.000 = 15.000.000 us
  assert.equal(draftContent.duration, 15_000_000);

  // Faixas (tracks): vídeo e texto
  assert.equal(draftContent.tracks.length, 2);
  assert.equal(draftContent.tracks[0].type, "video");
  assert.equal(draftContent.tracks[1].type, "text");

  // Materiais (canvases e textos)
  assert.equal(draftContent.materials.canvases.length, 3);
  assert.ok(draftContent.materials.texts.length >= 3);

  // Metadados
  assert.equal(metaInfo.draft_name, "Meu Reel CapCut");
  assert.equal(metaInfo.tm_duration, 15_000_000);
});

test("capcut-export: exportação física de arquivos no disco", () => {
  const tmp = mkdtempSync(join(tmpdir(), "capcut-export-test-"));
  const res = exportCapCutDraftToDisk({
    timeline: sampleTimeline,
    pipeline: { width: 1080, height: 1920, fps: 30 },
    title: "Projeto de Teste",
    outputDir: tmp,
  });

  assert.ok(existsSync(res.folderPath));
  assert.ok(existsSync(res.draftContentPath));
  assert.ok(existsSync(res.metaInfoPath));
  assert.ok(existsSync(join(res.folderPath, "assets")));

  const contentParsed = JSON.parse(readFileSync(res.draftContentPath, "utf8"));
  assert.equal(contentParsed.tracks.length, 2);
  assert.equal(contentParsed.duration, 15_000_000);
});
