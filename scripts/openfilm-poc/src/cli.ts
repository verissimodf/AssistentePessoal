/**
 * CLI do PoC: roteiro.json (+ áudios opcionais ou --tts-url) -> pasta OpenFilm válida.
 *
 * Uso:
 *   node src/cli.ts --roteiro exemplo/roteiro.json --out /tmp/meu-film [--audio-dir DIR] [--tts-url URL] [--bgm arquivo.mp3]
 *
 * Saída (projeto OpenFilm):
 *   <out>/film.html
 *   <out>/scenes/seg-01.html …
 *   <out>/assets/vo/01.wav + 01.vtt   (WebVTT ao lado do áudio — SPEC §Words)
 *   <out>/assets/bgm.mp3              (opcional)
 */

import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { probeMedia } from "./probe.ts";
import { toWebVTT, type Cue } from "./vtt.ts";
import { renderScene, type SceneSpec } from "./scene.ts";
import { buildFilmHtml, validateFilmHtml, type FilmPlan } from "./film.ts";
import { synthesizeSegment } from "./tts.ts";

interface Roteiro {
  title: string;
  stage?: string; // "1920x1080"
  palette?: { accent?: string; background?: string; foreground?: string };
  segments: Array<{ title: string; text: string }>;
}

function parseArgs(argv: string[]) {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    roteiro: get("roteiro")!,
    out: get("out")!,
    audioDir: get("audio-dir"),
    ttsUrl: get("tts-url"),
    bgm: get("bgm"),
  };
}

const WORDS_PER_SEC = 2.5;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.roteiro || !args.out) {
    console.error("uso: node src/cli.ts --roteiro arquivo.json --out pasta [--audio-dir DIR] [--tts-url URL] [--bgm arq]");
    process.exit(2);
  }
  const roteiro = JSON.parse(await readFile(args.roteiro, "utf8")) as Roteiro;
  const [stageW, stageH] = (roteiro.stage ?? "1920x1080").split("x").map(Number);
  const palette = {
    accent: roteiro.palette?.accent ?? "#7fd4ff",
    background: roteiro.palette?.background ?? "#0b0f14",
    foreground: roteiro.palette?.foreground ?? "#e8eef5",
  };

  await mkdir(join(args.out, "scenes"), { recursive: true });
  await mkdir(join(args.out, "assets", "vo"), { recursive: true });

  const scenes: FilmPlan["scenes"] = [];
  const narration: FilmPlan["narration"] = [];
  let at = 0;

  for (let i = 0; i < roteiro.segments.length; i++) {
    const seg = roteiro.segments[i];
    const nn = String(i + 1).padStart(2, "0");
    const audioFile = join(args.out, "assets", "vo", `${nn}.wav`);

    // 1) TTS -> arquivo persistido (adaptador fino; produção intocada).
    const provided = args.audioDir
      ? join(args.audioDir, `${nn}.wav`)
      : undefined;
    const durationSec = await synthesizeSegment(seg.text, audioFile, {
      audioFile: provided,
      ttsUrl: args.ttsUrl,
    });

    // 2) Cena determinística (frame(t)) com duração = duração real do áudio.
    const sceneId = `scene-${nn}`;
    const spec: SceneSpec = {
      id: sceneId,
      title: seg.title,
      caption: seg.text,
      durationSec,
      ...palette,
    };
    const page = `scenes/seg-${nn}.html`;
    await writeFile(join(args.out, page), renderScene(spec));

    // 3) WebVTT ao lado do áudio (SPEC §Words), palavras distribuídas pela duração real
    //    (mesma abordagem de generateWordCues em server/media/speech-sync.js).
    const words = seg.text.split(/\s+/).filter(Boolean);
    const per = durationSec / Math.max(1, words.length);
    const cues: Cue[] = [{
      startSec: 0,
      endSec: durationSec,
      text: seg.text,
      wordStarts: words.map((_, j) => Math.min(durationSec, j * per)),
    }];
    await writeFile(join(args.out, "assets", "vo", `${nn}.vtt`), toWebVTT(cues));

    scenes.push({ id: sceneId, page, durationSec, at });
    narration.push({ id: `vo-${nn}`, file: `assets/vo/${nn}.wav`, durationSec });
    at = Math.round((at + durationSec) * 1000) / 1000;
  }

  // 4) Bed opcional: mesmo arquivo, janelas #t= com volume declarativo.
  let bed: FilmPlan["bed"];
  if (args.bgm) {
    const dest = join(args.out, "assets", basename(args.bgm));
    await copyFile(args.bgm, dest);
    bed = { file: `assets/${basename(args.bgm)}`, durationSec: (await probeMedia(dest)).durationSec };
  }

  // 5) film.html (preserva overrides se já existir) + validação estrita.
  const filmPath = join(args.out, "film.html");
  const existing = await readFile(filmPath, "utf8").catch(() => undefined);
  const html = buildFilmHtml(
    {
      stageW, stageH, scenes, narration, bed,
      bedVolumeIdle: 0.35, bedVolumeUnderSpeech: 0.1,
    },
    existing,
  );
  await writeFile(filmPath, html);

  const errors = validateFilmHtml(html);
  const total = at;
  console.log(JSON.stringify({
    ok: errors.length === 0,
    out: args.out,
    segments: roteiro.segments.length,
    totalDurationSec: total,
    errors,
  }, null, 2));
  process.exit(errors.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
