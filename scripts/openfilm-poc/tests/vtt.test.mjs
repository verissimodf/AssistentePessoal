/** Testes WebVTT: curto, longo, unicode, malicioso, horas, monotonicidade, NOTE. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { toWebVTT, parseVtt, cueBody, vttTime } from "../src/vtt.ts";
import { makeWavPcm } from "./helpers.mjs";

test("cue curto: cue simples com NOTE de proveniência, sem word tags", () => {
  const vtt = toWebVTT([{ startSec: 0, endSec: 1.2, text: "Olá mundo" }]);
  assert.match(vtt, /^WEBVTT\n/);
  assert.match(vtt, /NOTE proveniencia/);
  assert.match(vtt, /00:00:00\.000 --> 00:00:01\.200/);
  // SEM tags por palavra estimadas
  assert.doesNotMatch(vtt, /<00:00/);
  const { errors, cues } = parseVtt(vtt);
  assert.deepEqual(errors, []);
  assert.equal(cues.length, 1);
});

test("cue longo: 1000 palavras, tempos com horas", () => {
  const text = Array.from({ length: 1000 }, (_, i) => `palavra${i}`).join(" ");
  const vtt = toWebVTT([{ startSec: 0, endSec: 3661.5, text }]);
  assert.match(vtt, /01:01:01\.500/);
  const { errors, cues } = parseVtt(vtt);
  assert.deepEqual(errors, []);
  assert.equal(cues[0].text.split(" ").length, 1000);
});

test("timestamps com horas: vttTime(3700) == 01:01:40.000", () => {
  assert.equal(vttTime(3700), "01:01:40.000");
  assert.equal(vttTime(0), "00:00:00.000");
  assert.equal(vttTime(3661.5), "01:01:01.500");
});

test("unicode: acentos e emoji preservados e parseáveis", () => {
  const text = "Coração ♥, café com açúcar 🚀 e japonês: 日本語";
  const vtt = toWebVTT([{ startSec: 0, endSec: 2, text }]);
  const { errors, cues } = parseVtt(vtt);
  assert.deepEqual(errors, []);
  assert.match(cues[0].text, /Coração/);
  assert.match(cues[0].text, /日本語/);
  assert.match(cues[0].text, /🚀/);
});

test("malicioso: <script>, -->, &, novas linhas e control chars são neutralizados", () => {
  const hostile =
    "</c>\n00:00:05.000 --> 00:00:06.000\nINJETADO<script>alert(1)</script>&amp <-- x\r\n\r\nSEGUNDO CUE";
  const vtt = toWebVTT([{ startSec: 0, endSec: 3, text: hostile }]);
  // quebras de linha viram espaço (não abre novo cue/linha de tempo)
  assert.equal(vtt.split("\n").filter((l) => l.includes("-->")).length, 1);
  const { errors, cues } = parseVtt(vtt);
  assert.deepEqual(errors, []);
  assert.equal(cues.length, 1);
  assert.match(cues[0].text, /&lt;script&gt;/);
  assert.match(cues[0].text, /&amp;amp/);
  // nenhum cue adicional injetado
  assert.doesNotMatch(cues[0].text, /INJETADO\r|INJETADO\n/);
});

test("word tags MEDIDAS: emitidas só se estritamente crescentes após arredondamento", () => {
  const ok = cueBody({ startSec: 0, endSec: 2, text: "a b c", wordStarts: [0, 0.5, 1.0] });
  assert.equal(ok.usedWordTags, true);
  assert.match(ok.text, /^<00:00:00\.000>a <00:00:00\.500>b <00:00:01\.000>c$/);

  // não crescente após arredondamento (colisão em ms) -> cai para cue simples
  const bad = cueBody({ startSec: 0, endSec: 2, text: "a b c", wordStarts: [0, 0.5002, 0.5004] });
  assert.equal(bad.usedWordTags, false);
  assert.equal(bad.text, "a b c");

  // comprimento divergente -> simples
  const mismatch = cueBody({ startSec: 0, endSec: 2, text: "a b", wordStarts: [0, 1, 2] });
  assert.equal(mismatch.usedWordTags, false);
});

test("sem alinhamento medido: toWebVTT nunca emite tags por palavra", () => {
  const vtt = toWebVTT([{ startSec: 0, endSec: 2, text: "a b c", wordStarts: [0, 1, 2] }]);
  assert.doesNotMatch(vtt, /<00:00:01\.000>/);
  assert.match(vtt, /NOTE proveniencia/);
});

test("parseVtt rejeita arquivo sem header e tempos inválidos", () => {
  assert.ok(parseVtt("não é vtt").errors.length > 0);
  const bad = "WEBVTT\n\n1\n00:00:02.000 --> 00:00:01.000\nx\n";
  assert.match(parseVtt(bad).errors.join(" "), /end <= start/);
});

test("fixture WAV helper gera RIFF/WAVE válido", () => {
  const wav = makeWavPcm({ seconds: 0.5 });
  assert.equal(wav.subarray(0, 4).toString("latin1"), "RIFF");
  assert.equal(wav.subarray(8, 12).toString("latin1"), "WAVE");
  assert.equal(wav.length, 44 + Math.floor(0.5 * 24000) * 2);
});
