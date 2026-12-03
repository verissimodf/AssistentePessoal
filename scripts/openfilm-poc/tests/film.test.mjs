/** Testes film.html: overrides (aspas duplas E simples), bed curto, attrs estritos. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFilmHtml,
  validateFilmHtml,
  extractOverrides,
  computeBedWindows,
} from "../src/film.ts";

const basePlan = {
  stageW: 1920,
  stageH: 1080,
  scenes: [
    { id: "scene-01", page: "scenes/seg-01.html", durationSec: 2.5, at: 0 },
    { id: "scene-02", page: "scenes/seg-02.html", durationSec: 2.5, at: 2.5 },
  ],
  narration: [
    { id: "vo-01", file: "assets/vo/01.wav", durationSec: 2.5 },
    { id: "vo-02", file: "assets/vo/02.wav", durationSec: 2.5 },
  ],
};

test("overrides existentes são preservados — aspas duplas E simples", () => {
  const existing = `<!doctype html>
<html><body>
<section>
  <iframe id="scene-01" overrides="top: 10px; left: 20px" src="old.html#t=0,1" at="0"></iframe>
  <iframe id='scene-02' overrides='width: 50%' src="old2.html#t=0,1" at="1"></iframe>
</section>
</body></html>`;
  const ov = extractOverrides(existing);
  assert.equal(ov.get("scene-01"), "top: 10px; left: 20px");
  assert.equal(ov.get("scene-02"), "width: 50%");

  const html = buildFilmHtml(basePlan, existing);
  assert.match(html, /overrides="top: 10px; left: 20px"/);
  assert.match(html, /overrides="width: 50%"/);
});

test("override com aspas duplas no valor é reemitido escapado", () => {
  const existing = `<section>\n  <iframe id="scene-01" overrides='font: "x"'>\n</section>`;
  const html = buildFilmHtml(basePlan, existing);
  assert.match(html, /overrides="font: &quot;x&quot;"/);
});

test("overrides mantêm valor efetivo em dois rebuilds (2×)", () => {
  // Entidades HTML no valor bruto (&, ", ', <, > e um &quot; já literal)
  const existing = `<iframe id="scene-01" overrides="&amp; &quot; &#39; &lt; &gt; &amp;quot;"></iframe>`;
  const expected = `& " ' < > &quot;`;
  let html = buildFilmHtml(basePlan, existing);
  for (let i = 0; i < 2; i++) {
    assert.equal(extractOverrides(html).get("scene-01"), expected);
    html = buildFilmHtml(basePlan, html);
  }
  assert.equal(extractOverrides(html).get("scene-01"), expected);
});

test("idempotência: gerar → saída como existingHtml → gerar de novo (2×), overrides idênticos em valor efetivo", () => {
  const withOverrides = (html) =>
    html.replace(
      'id="scene-01" ',
      'id="scene-01" overrides=\'top: 1px; font: "a" &amp; "b"; left: 2px\' ',
    );
  let html = withOverrides(buildFilmHtml(basePlan)); // 1ª geração
  const eff = () => {
    const m = extractOverrides(html);
    return [m.get("scene-01"), m.get("scene-02"), m.get("vo-01"), m.get("vo-02")];
  };
  const before = eff();
  for (let i = 0; i < 2; i++) {
    html = buildFilmHtml(basePlan, html); // saída vira existingHtml, gera de novo
    assert.deepEqual(eff(), before); // valor efetivo idêntico após cada rebuild
  }
  assert.equal(validateFilmHtml(html).length, 0);
});

test("bed curto: nenhuma janela #t com in>=out — janelas limitadas à duração real", () => {
  const plan = {
    ...basePlan,
    bed: { file: "assets/bgm.wav", durationSec: 1.0 }, // bed acaba antes da timeline (5s)
  };
  const windows = computeBedWindows(plan);
  assert.ok(windows.length > 0, "deve haver ao menos uma janela dentro do bed");
  for (const w of windows) {
    assert.ok(w.to > w.from, `janela inválida: ${w.from}..${w.to}`);
    assert.ok(w.to <= 1.0, `janela passa da duração real do bed: ${w.to}`);
  }
  const html = buildFilmHtml(plan);
  for (const line of html.split("\n").filter((l) => l.includes('id="bed-'))) {
    const [, inT, outT] = /#t=(\d+(?:\.\d{1,3})?),(\d+(?:\.\d{1,3})?)/.exec(line) ?? [];
    assert.ok(inT, `linha do bed sem #t: ${line}`);
    assert.ok(Number(outT) > Number(inT), `#t com in>=out: ${inT},${outT}`);
    assert.ok(Number(outT) <= 1.0);
  }
  assert.equal(validateFilmHtml(html).length, 0);
});

test("bed que não cobre nada (duração ~0) é recusado", () => {
  const plan = { ...basePlan, bed: { file: "assets/bgm.wav", durationSec: 0 } };
  assert.throws(() => buildFilmHtml(plan), /janela/);
});

test("at cumulativo e tempos com 3 decimais", () => {
  const html = buildFilmHtml(basePlan);
  assert.match(html, /<iframe id="scene-01" src="scenes\/seg-01\.html#t=0,2\.5" at="0"><\/iframe>/);
  assert.match(
    html,
    /<iframe id="scene-02" src="scenes\/seg-02\.html#t=0,2\.5" at="2\.5"><\/iframe>/,
  );
  assert.match(html, /<audio id="vo-02" src="assets\/vo\/02\.wav" at="2\.5"><\/audio>/);
});

test("validação estrita: atributo desconhecido, at malformado, volume fora de [0,1]", () => {
  assert.ok(validateFilmHtml('<iframe id="x" foo="1" src="a#t=0,1" at="0"></iframe>').length > 0);
  assert.ok(validateFilmHtml('<audio id="x" src="a" at="1.23456"></audio>').length > 0);
  assert.ok(validateFilmHtml('<audio id="x" src="a" at="0" volume="2"></audio>').length > 0);
  assert.ok(validateFilmHtml('<video id="x" src="a"></video>').length === 0);
});

test("validação estrita: #t com in>=out é erro; transition e <script> são erro", () => {
  assert.match(
    validateFilmHtml('<audio id="x" src="a#t=5,5" at="0"></audio>').join(" "),
    /in >= out/,
  );
  assert.match(
    validateFilmHtml('<audio id="x" src="a#t=6,5" at="0"></audio>').join(" "),
    /in >= out/,
  );
  assert.ok(validateFilmHtml("<style>a { transition: all 1s; }</style>").length > 0);
  assert.ok(validateFilmHtml("<script>x()</script>").length > 0);
});

test("film.html sem overrides é canônico", () => {
  const html = buildFilmHtml(basePlan);
  assert.equal(validateFilmHtml(html).length, 0);
  assert.doesNotMatch(html, /overrides=/);
});
