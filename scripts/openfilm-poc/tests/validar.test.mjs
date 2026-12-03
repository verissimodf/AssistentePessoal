/** Testes do validador: fixture válida PASSA; adulterações FAILAM com prova. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { makeWavPcm } from "./helpers.mjs";
import { validateProject } from "../validar.ts";

const run = promisify(execFile);
const CLI = new URL("../src/cli.ts", import.meta.url).pathname;

let work, audioDir, out;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "openfilm-val-"));
  audioDir = join(work, "audios");
  await mkdir(audioDir);
  await writeFile(join(audioDir, "01.wav"), makeWavPcm({ seconds: 1.2 }));
  await writeFile(join(audioDir, "02.wav"), makeWavPcm({ seconds: 0.8 }));
  out = join(work, "film");
  const roteiro = join(work, "roteiro.json");
  await writeFile(
    roteiro,
    JSON.stringify({
      title: "validador",
      segments: [
        { title: "Um", text: "fala um" },
        { title: "Dois", text: "fala dois" },
      ],
    }),
  );
  await run("node", [CLI, "--roteiro", roteiro, "--out", out, "--audio-dir", audioDir]);
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

test("fixture válida: PASSA", async () => {
  const res = await validateProject(out);
  assert.equal(res.pass, true, res.checks.filter((c) => c.startsWith("FAIL")).join("\n"));
  assert.ok(res.limits.some((l) => l.includes("NÃO valida o JavaScript")));
});

test("adulteração: duração da cena ≠ duração real do áudio -> FAIL", async () => {
  const html = await readFile(join(out, "film.html"), "utf8");
  const tampered = html.replace("#t=0,1.2", "#t=0,9.999").replace('at="1.2"', 'at="9.999"');
  await writeFile(join(out, "film.html"), tampered);
  const res = await validateProject(out);
  assert.equal(res.pass, false);
  assert.match(res.checks.join("\n"), /duração REAL \(ffprobe\)/);
});

test("adulteração: at do áudio ≠ at da cena -> FAIL", async () => {
  const html = await readFile(join(out, "film.html"), "utf8");
  await writeFile(
    join(out, "film.html"),
    html.replace(
      '<audio id="vo-02" src="assets/vo/02.wav" at="1.2">',
      '<audio id="vo-02" src="assets/vo/02.wav" at="0.5">',
    ),
  );
  const res = await validateProject(out);
  assert.equal(res.pass, false);
  assert.match(res.checks.join("\n"), /at do áudio == at da cena/);
});

test("adulteração: path traversal em src -> FAIL", async () => {
  const html = await readFile(join(out, "film.html"), "utf8");
  await writeFile(join(out, "film.html"), html.replace("scenes/seg-01.html", "../escape.html"));
  const res = await validateProject(out);
  assert.equal(res.pass, false);
  assert.match(res.checks.join("\n"), /traversal|dentro da raiz/);
});

test("adulteração: symlink dentro do projeto -> FAIL", async () => {
  const real = join(work, "evil.html");
  await writeFile(real, "<h1>fora</h1>");
  await rm(join(out, "scenes/seg-01.html"));
  await symlink(real, join(out, "scenes/seg-01.html"));
  const res = await validateProject(out);
  assert.equal(res.pass, false);
  assert.match(res.checks.join("\n"), /dentro da raiz|symlink/);
});

test("adulteração: VTT corrompido -> FAIL (parse real)", async () => {
  await writeFile(join(out, "assets/vo/01.vtt"), "WEBVTT\n\n1\nlixeira --> sem tempo\nx\n");
  const res = await validateProject(out);
  assert.equal(res.pass, false);
  assert.match(res.checks.join("\n"), /timestamps válidos/);
});

test("adulteração: formato não-canônico do builder -> FAIL", async () => {
  const html = await readFile(join(out, "film.html"), "utf8");
  await writeFile(
    join(out, "film.html"),
    html.replace('<iframe id="scene-01" ', '<iframe data-x="1" id="scene-01" '),
  );
  const res = await validateProject(out);
  assert.equal(res.pass, false);
  assert.match(res.checks.join("\n"), /formato canônico|erros estritos/);
});

test("via CLI: validar.ts termina 0 na fixture válida e 1 na adulterada", async () => {
  const ok = await run("node", [new URL("../validar.ts", import.meta.url).pathname, out]);
  assert.match(ok.stdout, /VEREDITO: PASS/);
  const html = await readFile(join(out, "film.html"), "utf8");
  await writeFile(join(out, "film.html"), html.replace("#t=0,0.8", "#t=0,5.5"));
  await assert.rejects(
    () => run("node", [new URL("../validar.ts", import.meta.url).pathname, out]),
    (e) => e.code === 1 && /VEREDITO: FAIL/.test(e.stdout),
  );
});
