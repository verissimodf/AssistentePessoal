/** Testes end-to-end do CLI: geração segura (staging/EEXIST) + hostilidade. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink, readdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { makeWavPcm } from "./helpers.mjs";

const run = promisify(execFile);
const CLI = new URL("../src/cli.ts", import.meta.url).pathname;
const VALIDAR = new URL("../validar.ts", import.meta.url).pathname;

let work;
let audioDir;
let out;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "openfilm-poc-"));
  audioDir = join(work, "audios");
  await mkdir(audioDir);
  await writeFile(join(audioDir, "01.wav"), makeWavPcm({ seconds: 1.2 }));
  await writeFile(join(audioDir, "02.wav"), makeWavPcm({ seconds: 0.8 }));
  out = join(work, "film");
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

async function writeRoteiro(obj) {
  const p = join(work, "roteiro.json");
  await writeFile(p, JSON.stringify(obj));
  return p;
}

const roteiroOk = {
  title: "PoC teste",
  segments: [
    { title: "Um", text: "Primeira fala de teste." },
    { title: "Dois", text: "Segunda fala de teste." },
  ],
};

async function gen(roteiro = roteiroOk, extra = []) {
  const p = Array.isArray(roteiro) ? roteiro[0] : await writeRoteiro(roteiro);
  return run("node", [CLI, "--roteiro", p, "--out", out, "--audio-dir", audioDir, ...extra]);
}

test("gera projeto válido: film.html + cenas + WAV + VTT; validar.ts PASSA", async () => {
  await gen();
  assert.ok(existsSync(join(out, "film.html")));
  assert.ok(existsSync(join(out, "scenes/seg-01.html")));
  assert.ok(existsSync(join(out, "assets/vo/01.wav")));
  assert.ok(existsSync(join(out, "assets/vo/01.vtt")));
  const res = await run("node", [VALIDAR, out]);
  assert.match(res.stdout, /VEREDITO: PASS/);
});

test("saída EEXIST: segundo run recusa sobrescrever e projeto fica intacto", async () => {
  await gen();
  const before = readFileSync(join(out, "film.html"), "utf8");
  await assert.rejects(() => gen(), /EEXIST|recusando sobrescrever/);
  assert.equal(readFileSync(join(out, "film.html"), "utf8"), before);
});

test("sem árvore parcial em falha: roteiro inválido não cria destino nem sobra staging", async () => {
  const bad = { ...roteiroOk, palette: { accent: "red" } }; // cor fora de hex6
  await assert.rejects(() => gen(bad), /hex de 6 dígitos/);
  assert.equal(existsSync(out), false);
  const siblings = (await readdir(work)).filter((n) => n.includes("staging"));
  assert.deepEqual(siblings, []);
});

test("sem árvore parcial em falha: WAV faltando (03.wav) aborta antes do rename", async () => {
  const tres = {
    title: "x",
    segments: [...roteiroOk.segments, { title: "Tres", text: "falta áudio" }],
  };
  await assert.rejects(() => gen(tres), /narração 03/);
  assert.equal(existsSync(out), false);
  const siblings = (await readdir(work)).filter((n) => n.includes("staging"));
  assert.deepEqual(siblings, []);
});

test("paleta maliciosa: </style> injection em cor é recusado", async () => {
  const hostile = {
    ...roteiroOk,
    palette: { accent: "#7fd4ff; } </style><script>alert(1)</script>" },
  };
  await assert.rejects(() => gen(hostile), /hex de 6 dígitos/);
});

test("título malicioso: </style> e <script> no título são escapados na cena", async () => {
  const hostile = {
    ...roteiroOk,
    segments: [
      { title: "</style><script>alert(1)</script><img src=x onerror=alert(2)>", text: "x" },
    ],
  };
  await gen(hostile);
  const scene = readFileSync(join(out, "scenes/seg-01.html"), "utf8");
  assert.doesNotMatch(scene, /<script>alert/);
  assert.match(scene, /&lt;script&gt;/);
  const v = await run("node", [VALIDAR, out]);
  assert.match(v.stdout, /VEREDITO: PASS/);
});

test("não há rede no CLI: --tts-url foi removido (uso falha orientada)", async () => {
  const p = await writeRoteiro(roteiroOk);
  await assert.rejects(
    () => run("node", [CLI, "--roteiro", p, "--out", out, "--tts-url", "http://127.0.0.1:9/x"]),
    /audio-dir/,
  );
});

test("áudio não-WAV é recusado (RIFF/WAVE obrigatório)", async () => {
  await writeFile(join(audioDir, "01.wav"), Buffer.from("isto nao e um wav".repeat(10)));
  await assert.rejects(() => gen(), /não é WAV|RIFF\/WAVE/);
  assert.equal(existsSync(out), false);
});

test("symlink de áudio escapando do audio-dir é recusado", async () => {
  const outside = join(work, "fora.wav");
  await writeFile(outside, makeWavPcm({ seconds: 1 }));
  await rm(join(audioDir, "01.wav"));
  await symlink(outside, join(audioDir, "01.wav"));
  await assert.rejects(() => gen(), /symlink/);
});

test("cena não contém transcrição: texto da fala só existe no VTT", async () => {
  await gen();
  const scene = readFileSync(join(out, "scenes/seg-01.html"), "utf8");
  assert.doesNotMatch(scene, /Primeira fala/);
  const vtt = readFileSync(join(out, "assets/vo/01.vtt"), "utf8");
  assert.match(vtt, /Primeira fala/);
  assert.match(vtt, /NOTE proveniencia/);
  assert.doesNotMatch(vtt, /<00:00/); // sem word tags estimadas
});

test("--bgm WAV curto: film.html gerado sem janela #t inválida", async () => {
  const bgmPath = join(work, "bgm.wav");
  await writeFile(bgmPath, makeWavPcm({ seconds: 0.4 }));
  await gen(roteiroOk, ["--bgm", bgmPath]);
  const html = readFileSync(join(out, "film.html"), "utf8");
  for (const [, inT, outT] of html.matchAll(/#t=(\d+(?:\.\d{1,3})?),(\d+(?:\.\d{1,3})?)/g)) {
    assert.ok(Number(outT) > Number(inT), `#t in>=out: ${inT},${outT}`);
  }
  const v = await run("node", [VALIDAR, out]);
  assert.match(v.stdout, /VEREDITO: PASS/);
});
