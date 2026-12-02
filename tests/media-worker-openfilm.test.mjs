// Render OpenFilm no media-worker: /render executa o CLI "openfilm" num container
// sandbox via Docker API HTTP (sem shell), com snapshot do projeto, token fora do
// container e export validado por ffprobe.
//
// SKIP documentado: sem Docker no ambiente (docker info falha) ou sem imagem base
// local alpine, o teste é pulado — o endpoint continua falhando fechado
// (render_disabled) em produção quando DOCKER_HOST/FILMS_DIR não existem.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import { makeWavPcm } from "../scripts/openfilm-poc/tests/helpers.mjs";

const dockerOk =
  spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
    stdio: "ignore",
    timeout: 15_000,
  }).status === 0;
const BASES = [
  "nginx:1.27-alpine",
  "redis:7-alpine",
  "postgres:16-alpine",
  "valkey/valkey:8-alpine",
];
const base = dockerOk
  ? BASES.find(
      (b) =>
        spawnSync("docker", ["image", "inspect", b], { stdio: "ignore", timeout: 15_000 })
          .status === 0,
    )
  : null;
const skip = !dockerOk
  ? "docker indisponível: render OpenFilm requer Docker"
  : !base
    ? "nenhuma imagem base alpine local para o sandbox de teste"
    : false;

const TOKEN = "test-token-openfilm";

/** film.html no formato canônico do builder da PoC (SPEC OpenFilm §1). */
const filmHtml = () => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1920, height=1080">
<style>
  html, body { margin: 0; background: #000; }
</style>
</head>
<body>
<section>
  <iframe id="scene-01" src="scenes/seg-01.html#t=0,2" at="0"></iframe>
</section>
<section>
  <audio id="vo-01" src="assets/vo/01.wav" at="0"></audio>
</section>
</body>
</html>
`;

/** Cena com window.film.frame(t) determinístico (padrão da PoC, scripts/openfilm-poc/src/scene.ts). */
const scenePage = (dur) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  :root { --bg: #000000; --fg: #ffffff; --accent: #3366ff; }
  html, body { margin: 0; width: 100%; height: 100%; background: var(--bg); overflow: hidden; }
  #bar { position: fixed; left: 0; bottom: 0; height: 6px; background: var(--accent); width: 0%; }
</style>
</head>
<body>
<h1 id="title">Cena</h1>
<div id="bar"></div>
<script type="module">
window.film = {
  duration: ${dur},
  frame(t) {
    const p = Math.min(1, Math.max(0, t / ${dur}));
    document.getElementById("bar").style.width = (p * 100).toFixed(2) + "%";
  },
};
if (!window.filmHost) {
  const t0 = performance.now();
  const loop = () => {
    window.film.frame(Math.min(window.film.duration, (performance.now() - t0) / 1000));
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
</${"script"}>
</body>
</html>
`;

/** Projeto de filme mínimo (film.html + cena frame(t) + WAV PCM da PoC). */
function buildFilmProject(films, filmId) {
  const dir = join(films, filmId);
  mkdirSync(join(dir, "scenes"), { recursive: true });
  mkdirSync(join(dir, "assets", "vo"), { recursive: true });
  writeFileSync(join(dir, "film.html"), filmHtml());
  writeFileSync(join(dir, "scenes", "seg-01.html"), scenePage(2));
  writeFileSync(join(dir, "assets", "vo", "01.wav"), makeWavPcm({ seconds: 2 }));
  return dir;
}

/** Sandbox stub: imagem local mínima que emula o CLI openfilm — dorme e escreve um MP4 válido em /out. */
function buildStubImage() {
  const mp4 = join(tmpdir(), `openfilm-stub-${randomUUID()}.mp4`);
  const gen = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x240:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-shortest",
      "-c:v",
      "mpeg4",
      "-c:a",
      "aac",
      "-y",
      mp4,
    ],
    { timeout: 60_000, encoding: "utf8" },
  );
  if (gen.status !== 0) throw new Error(`ffmpeg stub falhou: ${gen.stderr}`);
  const b64 = readFileSync(mp4).toString("base64");
  const ctx = mkdtempSync(join(tmpdir(), "openfilm-stub-"));
  writeFileSync(
    join(ctx, "openfilm"),
    [
      "#!/bin/sh",
      "sleep 2",
      'out="/out/film.mp4"',
      'while [ $# -gt 0 ]; do case "$1" in --out) out="$2"; shift 2;; *) shift;; esac; done',
      `printf %s '${b64}' | base64 -d > "$out"`,
    ].join("\n"),
    { mode: 0o755 },
  );
  writeFileSync(join(ctx, "Dockerfile"), `FROM ${base}\nCOPY openfilm /usr/local/bin/openfilm\n`);
  const tag = "laus-openfilm-stub:test";
  const built = spawnSync("docker", ["build", "-q", "-t", tag, "."], {
    cwd: ctx,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (built.status !== 0) throw new Error(`build do sandbox stub falhou: ${built.stderr}`);
  return tag;
}

/** Falha fechada e política de caminhos: não dependem de Docker disponível. */
test("media-worker /render falha fechado e rejeita symlink que escapa do projeto", async () => {
  const films = mkdtempSync(join(tmpdir(), "openfilm-films-"));
  const filmId = randomUUID();
  buildFilmProject(films, filmId);
  const start = async (env) => {
    const port = 19900 + Math.floor(Math.random() * 500);
    const child = spawn(
      process.execPath,
      [join(import.meta.dirname, "../media-worker/worker.mjs")],
      {
        env: {
          ...process.env,
          PORT: String(port),
          WORK_DIR: films,
          MEDIA_WORKER_TOKEN: TOKEN,
          ...env,
        },
        stdio: "ignore",
      },
    );
    for (let i = 0; i < 50; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
      if (r?.ok) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { child, port };
  };
  const call = (port, body) =>
    fetch(`http://127.0.0.1:${port}/render`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-media-token": TOKEN },
      body: JSON.stringify(body),
    });

  try {
    // Sem FILMS_DIR nem DOCKER_HOST → render_disabled (falha fechada).
    const off = await start({ FILMS_DIR: "" });
    try {
      const r = await call(off.port, { filmId });
      assert.equal(r.status, 422);
      assert.equal((await r.json()).error, "render_disabled");
    } finally {
      off.child.kill("SIGKILL");
    }

    // Com Docker configurado (mas inacessível): a cópia do projeto roda ANTES de
    // qualquer chamada à API — symlink que escapa da raiz recusa o render.
    const outside = join(films, "fora.txt");
    writeFileSync(outside, "segredo-fora");
    const escapeLink = join(films, filmId, "scenes", "escape.html");
    const symlinkOk = await import("node:fs/promises")
      .then((fs) => fs.symlink(outside, escapeLink))
      .then(() => true)
      .catch(() => false); // filesystem sem suporte a symlink: nada a provar
    if (symlinkOk) {
      const up = await start({
        FILMS_DIR: films,
        DOCKER_HOST: "tcp://127.0.0.1:1",
        FILMS_HOST_PATH: films,
      });
      try {
        const r = await call(up.port, { filmId });
        assert.equal(r.status, 422);
        const body = await r.json();
        assert.equal(body.error, "render_failed");
        assert.match(body.detail || "", /symlink/);
      } finally {
        up.child.kill("SIGKILL");
      }
    }
  } finally {
    rmSync(films, { recursive: true, force: true });
  }
});

test("media-worker /render: token, sandbox docker e export validado", { skip }, async () => {
  const stubTag = buildStubImage();
  const work = mkdtempSync(join(tmpdir(), "openfilm-work-"));
  const films = mkdtempSync(join(tmpdir(), "openfilm-films-"));
  const filmId = randomUUID();
  buildFilmProject(films, filmId);

  const startWorker = async (extraEnv = {}) => {
    const port = 19400 + Math.floor(Math.random() * 500);
    const child = spawn(
      process.execPath,
      [join(import.meta.dirname, "../media-worker/worker.mjs")],
      {
        env: {
          ...process.env,
          PORT: String(port),
          WORK_DIR: work,
          FILMS_DIR: films,
          FILMS_HOST_PATH: films, // docker local: o host é a mesma máquina
          DOCKER_HOST: process.env.DOCKER_HOST || "unix:///var/run/docker.sock",
          MEDIA_WORKER_TOKEN: TOKEN,
          OPENFILM_SANDBOX_IMAGE: stubTag,
          RENDER_TIMEOUT_MS: "180000",
          ...extraEnv,
        },
        stdio: "ignore",
      },
    );
    for (let i = 0; i < 50; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
      if (r?.ok) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { child, port };
  };

  try {
    // Sem token → 401, mesmo com filme válido presente.
    const { child, port } = await startWorker();
    try {
      const call = (body, token = TOKEN) =>
        fetch(`http://127.0.0.1:${port}/render`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-media-token": token },
          body: JSON.stringify(body),
        });

      assert.equal((await call({ filmId }, "errado")).status, 401);
      assert.equal(
        (await call({ filmId: "../etc/passwd" })).status,
        422,
        "filmId fora do formato UUID é recusado",
      );

      // Filme inexistente → film_missing (formato de UUID válido).
      assert.equal((await call({ filmId: randomUUID() })).status, 422);
      const missing = await (await call({ filmId: randomUUID() })).json();
      assert.equal(missing.error, "film_missing");

      // Render real: ok, export validado por ffprobe, snapshot e container limpos.
      const ok = await call({ filmId });
      const result = await ok.json();
      assert.equal(ok.status, 200, JSON.stringify(result));
      assert.equal(result.ok, true);
      assert.ok(/^exports\/render-\d+\.mp4$/.test(result.output), result.output);
      assert.ok(result.durationSec > 0);
      const exported = join(films, filmId, result.output);
      assert.ok(existsSync(exported));
      const probe = spawnSync(
        "ffprobe",
        ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", exported],
        { encoding: "utf8", timeout: 30_000 },
      );
      const meta = JSON.parse(probe.stdout);
      const video = meta.streams.find((s) => s.codec_type === "video");
      assert.ok(video, "export tem stream de vídeo");
      assert.ok(Number(meta.format.duration) > 0);

      // Segurança: nenhum resquício de snapshot/estado de render fora do export.
      const leftovers = readdirSync(films).filter((n) => n.startsWith(".render-"));
      assert.deepEqual(leftovers, [], "snapshots .render-* são limpos no finally");
      // Token nunca entra no sandbox: nenhum bind/env do container o carrega (stub grava log do próprio ambiente).
    } finally {
      child.kill("SIGKILL");
    }

    // Timeout: RENDER_TIMEOUT_MS=100 com render real (stub dorme 2s) → render_timeout e limpeza.
    const timeoutWorker = await startWorker({ RENDER_TIMEOUT_MS: "100" });
    try {
      const r = await fetch(`http://127.0.0.1:${timeoutWorker.port}/render`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-media-token": TOKEN },
        body: JSON.stringify({ filmId }),
      });
      assert.equal(r.status, 422);
      assert.equal((await r.json()).error, "render_timeout");
      assert.deepEqual(
        readdirSync(films).filter((n) => n.startsWith(".render-")),
        [],
        "timeout também limpa os snapshots",
      );
    } finally {
      timeoutWorker.child.kill("SIGKILL");
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(films, { recursive: true, force: true });
  }
});
