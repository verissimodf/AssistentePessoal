// tests/speech-sync.test.mjs
// Testes unitários para o módulo de sincronização temporal orientada por fala
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  normalizeTranscript,
  detectSpeechPauses,
  alignTimelineToSpeech,
  generateWordCues,
} from "../server/media/speech-sync.js";

const sampleTranscript = [
  {
    id: "seg_1",
    text: "Olá a todos",
    start: 0.5,
    end: 2.0,
    words: [
      { word: "Olá", start: 0.5, end: 1.0 },
      { word: "a", start: 1.0, end: 1.2 },
      { word: "todos", start: 1.2, end: 2.0 },
    ],
  },
  {
    id: "seg_2",
    text: "Hoje vamos conhecer a arquitetura do JARVIS",
    start: 2.8, // Pausa de 0.8s entre seg_1 e seg_2
    end: 6.2,
  },
  {
    id: "seg_3",
    text: "Tudo rodando localmente",
    start: 7.0, // Pausa de 0.8s entre seg_2 e seg_3
    end: 9.5,
  },
];

test("speech-sync: normalização e validação de transcrição", () => {
  const norm = normalizeTranscript(sampleTranscript);
  assert.equal(norm.length, 3);
  assert.equal(norm[0].text, "Olá a todos");
  assert.equal(norm[0].words.length, 3);

  // Whisper envelope { text, segments }
  const whisperEnv = {
    text: "Transcrição global",
    segments: sampleTranscript,
  };
  const normEnv = normalizeTranscript(whisperEnv);
  assert.equal(normEnv.length, 3);
});

test("speech-sync: detecção de pausas naturais para corte", () => {
  const pauses = detectSpeechPauses(sampleTranscript, 0.4);
  assert.equal(pauses.length, 2, "deve detectar as 2 pausas de 0.8s");
  assert.equal(pauses[0].afterSegmentId, "seg_1");
  assert.equal(pauses[0].beforeSegmentId, "seg_2");
  assert.equal(pauses[0].duration, 0.8);
  assert.equal(pauses[0].splitTime, 2.4);
});

test("speech-sync: alinhamento de timeline aos limites da fala", () => {
  const timeline = {
    pipelineId: "clip-factory",
    duration: 10,
    cuts: [
      { id: "cut_intro", type: "hero_title", in_seconds: 0, out_seconds: 4 },
      { id: "cut_body", type: "callout", in_seconds: 4, out_seconds: 7 },
      { id: "cut_conclusion", type: "hero_title", in_seconds: 7, out_seconds: 10 },
    ],
  };

  const aligned = alignTimelineToSpeech(timeline, sampleTranscript);
  assert.equal(aligned.cuts.length, 3);

  // Primeiro corte alinha com seg_1 (0.5s - 0.08s lead-in = 0.42s)
  assert.equal(aligned.cuts[0].in_seconds, 0.42);
  assert.equal(aligned.cuts[0].out_seconds, 2.12); // 2.0s + 0.12s tail

  // Segundo corte alinha com seg_2 (2.8s - 0.08s = 2.72s)
  assert.equal(aligned.cuts[1].in_seconds, 2.72);
  assert.equal(aligned.cuts[1].out_seconds, 6.32);

  // Terceiro corte alinha com seg_3 (7.0s - 0.08s = 6.92s)
  assert.equal(aligned.cuts[2].in_seconds, 6.92);
  assert.equal(aligned.cuts[2].out_seconds, 9.62);

  assert.ok(aligned.duration >= 10);
});

test("speech-sync: extração de word cues para legendas dinâmicas", () => {
  const cues = generateWordCues(sampleTranscript);
  assert.ok(cues.length >= 8);
  assert.equal(cues[0].word, "Olá");
  assert.equal(cues[0].start, 0.5);
  assert.equal(cues[0].end, 1.0);
});
