// tests/craft-floor.test.mjs
// Testes unitários para o módulo de Floor vs Taste e auditoria de qualidade audiovisual
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  PLATFORM_SAFE_AREAS,
  AUDIO_SPECS,
  calculateRelativeLuminance,
  calculateContrastRatio,
  calculateMinimumReadingTime,
  verifyCraftFloor,
  sanitizeTimelineToFloor,
} from "../server/media/craft-floor.js";

test("craft-floor: plataformas e safe areas mapeadas corretamente", () => {
  const expectedPlatforms = [
    "tiktok",
    "reels",
    "shorts",
    "feed-4-5",
    "square-1-1",
    "landscape-16-9",
  ];
  for (const p of expectedPlatforms) {
    const area = PLATFORM_SAFE_AREAS[p];
    assert.ok(area, `plataforma ${p} deve estar mapeada`);
    assert.ok(area.clearZones.top > 0, `${p} deve ter clearZone top`);
    assert.ok(area.clearZones.bottom > 0, `${p} deve ter clearZone bottom`);
    assert.ok(area.clearZones.right > 0, `${p} deve ter clearZone right`);
  }

  // Especificações exatas do floor.md do RAEA
  assert.equal(PLATFORM_SAFE_AREAS.tiktok.clearZones.top, 108);
  assert.equal(PLATFORM_SAFE_AREAS.tiktok.clearZones.bottom, 320);
  assert.equal(PLATFORM_SAFE_AREAS.reels.clearZones.top, 210);
  assert.equal(PLATFORM_SAFE_AREAS.reels.clearZones.bottom, 310);
  assert.equal(PLATFORM_SAFE_AREAS.shorts.clearZones.top, 120);
  assert.equal(PLATFORM_SAFE_AREAS.shorts.clearZones.bottom, 300);
});

test("craft-floor: especificações de áudio EBU R128 e ducking", () => {
  assert.equal(AUDIO_SPECS.targetLufs, -14.0);
  assert.equal(AUDIO_SPECS.maxTruePeakDb, -1.0);
  assert.equal(AUDIO_SPECS.minSpeechToBedDuckDb, 12.0);
});

test("craft-floor: cálculo de luminância e razão de contraste WCAG", () => {
  // Branco vs Preto puro = 21:1
  const maxContrast = calculateContrastRatio("#ffffff", "#000000");
  assert.ok(Math.abs(maxContrast - 21) < 0.1);

  // Cinza escuro sobre preto
  const lowContrast = calculateContrastRatio("#1a1a1a", "#000000");
  assert.ok(lowContrast < 3.0, "cinza escuro sobre preto deve ter contraste baixo");

  // Amarelo sobre branco = baixo contraste
  const yellowOnWhite = calculateContrastRatio("#ffff00", "#ffffff");
  assert.ok(yellowOnWhite < 3.0, "amarelo sobre branco viola WCAG");
});

test("craft-floor: cálculo de tempo mínimo de leitura", () => {
  // 1 palavra: 0.3 + 1.0 = 1.3s
  assert.equal(calculateMinimumReadingTime("Atenção"), 1.3);

  // 10 palavras: 10 * 0.3 + 1.0 = 4.0s
  const tenWords = "Esta é uma frase de teste com dez palavras aqui";
  assert.equal(calculateMinimumReadingTime(tenWords), 4.0);

  // Vazio: 0
  assert.equal(calculateMinimumReadingTime(""), 0);
});

test("craft-floor: auditoria detecta violações P1 de tempo de leitura e contraste", () => {
  const badTimeline = {
    pipelineId: "clip-factory",
    duration: 5,
    cuts: [
      {
        id: "rushed-text",
        type: "text_card",
        in_seconds: 0,
        out_seconds: 1.0, // Apenas 1 segundo para 12 palavras!
        text: "Este texto longo não pode ser lido em apenas um segundo por nenhum humano.",
        color: "#222222", // Baixo contraste contra fundo escuro!
        backgroundColor: "#111111",
      },
    ],
  };

  const report = verifyCraftFloor(badTimeline, { platform: "shorts" });
  assert.equal(report.passed, false, "deve reprovar timeline com problemas graves");
  assert.ok(report.findings.some((f) => f.rule === "reading-time" && f.level === "P1"));
  assert.ok(report.findings.some((f) => f.rule === "color-contrast" && f.level === "P1"));
  assert.ok(report.score < 80);
});

test("craft-floor: auto-sanitização ajusta tempos e contraste automaticamente", () => {
  const badTimeline = {
    pipelineId: "clip-factory",
    duration: 1,
    cuts: [
      {
        id: "cut1",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 0.5,
        text: "Uma frase importante com várias palavras para ler com atenção",
        color: "#222222",
        backgroundColor: "#111111",
      },
    ],
  };

  const sanitized = sanitizeTimelineToFloor(badTimeline);
  assert.ok(sanitized.duration >= 3.0, "duração total deve ser expandida");
  assert.ok(sanitized.cuts[0].out_seconds - sanitized.cuts[0].in_seconds >= 3.0);
  assert.equal(sanitized.cuts[0].color, "#ffffff", "cor deve ser auto-corrigida para branco");

  // Re-auditoria da timeline sanitizada deve ser aprovada
  const report = verifyCraftFloor(sanitized, { platform: "shorts" });
  assert.equal(report.passed, true, "timeline sanitizada deve ser aprovada no floor");
});
