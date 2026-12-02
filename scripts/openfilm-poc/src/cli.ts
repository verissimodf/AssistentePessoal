/**
 * CLI do PoC: roteiro.json + áudios WAV locais obrigatórios -> pasta OpenFilm válida.
 *
 * Uso:
 *   node src/cli.ts --roteiro exemplo/roteiro.json --out /tmp/meu-film --audio-dir DIR [--bgm arquivo.wav]
 *
 * Regras da revisão (fail-closed):
 *  - A saída exige diretório INEXISTENTE (EEXIST): nunca sobrescreve projeto.
 *  - Staging irmão privado (0700) + renameat2 Linux RENAME_NOREPLACE;
 *    requer Python 3 e suporte do sistema/FS; na indisponibilidade falha fechado;
 *    em falha, staging é removido — nunca sobra árvore parcial no destino.
 *  - Entrada não confiável: paleta só hex6; caminhos validados (regex + realpath
 *    + relative contra a raiz); áudio WAV local obrigatório (RIFF/WAVE + stream
 *    de áudio verificado). SEM TTS por URL e SEM rede. execFile sem shell.
 *  - Legendas: WebVTT com cue simples (sem timestamps por palavra estimadas).
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile, copyFile, readFile, lstat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, join, basename, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { assertHexColor, assertRelPath, loadProvidedAudio, UnsafeInputError } from "./safe.ts";
import { toWebVTT, type Cue } from "./vtt.ts";
import { renderScene, type SceneSpec } from "./scene.ts";
import { buildFilmHtml, validateFilmHtml, type FilmPlan } from "./film.ts";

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
    roteiro: get("roteiro"),
    out: get("out"),
    audioDir: get("audio-dir"),
    bgm: get("bgm"),
  };
}

const SEG_RE = /^\d{2}$/;

async function assertAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
  const e = new Error(`EEXIST: destino já existe, recusando sobrescrever: ${path}`);
  (e as NodeJS.ErrnoException).code = "EEXIST";
  throw e;
}

async function renameNoReplace(from: string, to: string): Promise<void> {
  if (process.platform !== "linux") throw new Error("rename no-replace requer Linux");
  // Python expõe renameat2 da libc; ausência de suporte é erro, sem fallback.
  // Contrato de exit codes: 3 = EEXIST (destino existe), 4 = mecanismo indisponível,
  // 5 = outro errno. O errno não chega em error.code do execFile (sai como exit code).
  const script = `import ctypes, os, sys\nlibc = ctypes.CDLL(None, use_errno=True)\nf = getattr(libc, "renameat2", None)\nif f is None:\n print("renameat2 indisponivel: glibc < 2.28 / musl < 1.1.24 / kernel < 3.15 / FS sem RENAME_NOREPLACE", file=sys.stderr)\n sys.exit(4)\nf.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]\nf.restype = ctypes.c_int\nif f(-100, os.fsencode(sys.argv[1]), -100, os.fsencode(sys.argv[2]), 1) != 0:\n e = ctypes.get_errno()\n print("renameat2 errno %d (%s)" % (e, os.strerror(e)), file=sys.stderr)\n sys.exit(3 if e == 17 else 5)\n`;
  try {
    await promisify(execFile)("python3", ["-I", "-S", "-c", script, from, to]);
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { code?: number | string };
    if (err.code === 3) {
      const typed = new Error(`EEXIST: destino já existe (renameat2 no-replace): ${to}`);
      (typed as NodeJS.ErrnoException).code = "EEXIST";
      throw typed;
    }
    if (err.code === 4) {
      throw new Error(
        "publicação indisponível: renameat2 não suportado neste kernel/FS (necessário glibc ≥ 2.28, kernel ≥ 3.15, FS com RENAME_NOREPLACE); nenhuma saída foi produzida",
      );
    }
    throw e;
  }
}

/** Probe barato do mecanismo de publicação: falha rápido antes de construir o projeto. */
async function assertPublishMechanism(outParent: string): Promise<void> {
  if (process.platform !== "linux") throw new Error("rename no-replace requer Linux");
  const d = mkdtempSync(join(outParent, ".probe-publish-"));
  try {
    // Dummy "a" existe: rename a→b deve passar. Dummy "c" existe: c→b deve recusar (EEXIST).
    writeFileSync(join(d, "a"), "");
    writeFileSync(join(d, "c"), "");
    await renameNoReplace(join(d, "a"), join(d, "b"));
    await renameNoReplace(join(d, "c"), join(d, "b"));
    throw new Error("renameNoReplace não recusou destino existente (mecanismo indisponível)");
  } catch (e) {
    // renameNoReplace já tipa EEXIST (errno traduzido via exit code do Python).
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return; // mecanismo funciona
    throw e;
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.roteiro || !args.out || !args.audioDir) {
    console.error(
      "uso: node src/cli.ts --roteiro arquivo.json --out pasta --audio-dir DIR [--bgm arquivo.wav]\n" +
        "      (áudio WAV local é obrigatório; não há TTS por URL nem rede)",
    );
    process.exit(2);
  }

  // ---- 1) Entradas não confiáveis, validadas antes de qualquer escrita ----
  const roteiroReal = resolve(args.roteiro);
  const roteiroSt = await lstat(roteiroReal).catch(() => null);
  if (!roteiroSt || !roteiroSt.isFile() || roteiroSt.isSymbolicLink()) {
    throw new UnsafeInputError(`--roteiro deve ser arquivo regular sem symlink: ${args.roteiro}`);
  }
  const roteiro = JSON.parse(await readFile(roteiroReal, "utf8")) as Roteiro;
  if (
    typeof roteiro.title !== "string" ||
    roteiro.title.length === 0 ||
    roteiro.title.length > 300
  ) {
    throw new UnsafeInputError("roteiro.title inválido");
  }
  if (!Array.isArray(roteiro.segments) || roteiro.segments.length === 0) {
    throw new UnsafeInputError("roteiro.segments vazio");
  }
  if (roteiro.segments.length > 1000) throw new UnsafeInputError("roteiro.segments grande demais");
  for (const [i, seg] of roteiro.segments.entries()) {
    if (typeof seg.title !== "string" || typeof seg.text !== "string" || !seg.text.trim()) {
      throw new UnsafeInputError(`segment ${i}: title/text inválidos`);
    }
    if (seg.title.length > 300 || seg.text.length > 20000) {
      throw new UnsafeInputError(`segment ${i}: texto longo demais`);
    }
  }
  const stageM = /^(3[0-9]{3}|[12]\d{3})x(3[0-9]{3}|[12]\d{3})$/.exec(roteiro.stage ?? "1920x1080");
  if (!stageM) throw new UnsafeInputError(`stage inválido: ${roteiro.stage}`);
  const [stageW, stageH] = [Number(stageM[1]), Number(stageM[2])];
  const paletteIn = roteiro.palette ?? {};
  // hex6 obrigatório para o que vier; default só quando ausente
  const palette = {
    accent:
      paletteIn.accent !== undefined
        ? assertHexColor(paletteIn.accent, "palette.accent")
        : "#7fd4ff",
    background:
      paletteIn.background !== undefined
        ? assertHexColor(paletteIn.background, "palette.background")
        : "#0b0f14",
    foreground:
      paletteIn.foreground !== undefined
        ? assertHexColor(paletteIn.foreground, "palette.foreground")
        : "#e8eef5",
  };

  // ---- 2) Destino deve NÃO existir (EEXIST fail-closed; diagnóstico amigável —
  // a recusa autoritativa é o renameat2 RENAME_NOREPLACE no fim, à prova de TOCTOU) ----
  const outAbs = resolve(args.out);
  await assertAbsent(outAbs);
  const outParent = dirname(outAbs);
  if (!existsSync(outParent)) throw new UnsafeInputError(`pai do destino não existe: ${outParent}`);
  // Falha rápido se o mecanismo de publicação (renameat2 no-replace) não estiver disponível —
  // antes de construir nada. O rename real no fim continua sendo a recusa autoritativa.
  await assertPublishMechanism(outParent);

  // ---- 3) Áudios: WAV locais obrigatórios (RIFF/WAVE + stream verificado) ----
  const audioDirReal = resolve(args.audioDir);
  const audioDirSt = await lstat(audioDirReal).catch(() => null);
  if (!audioDirSt || !audioDirSt.isDirectory() || audioDirSt.isSymbolicLink()) {
    throw new UnsafeInputError(`--audio-dir deve ser diretório real: ${args.audioDir}`);
  }
  const segments: Array<{
    seg: Roteiro["segments"][number];
    nn: string;
    audioPath: string;
    durationSec: number;
  }> = [];
  for (const [i, seg] of roteiro.segments.entries()) {
    const nn = String(i + 1).padStart(2, "0");
    if (!SEG_RE.test(nn)) throw new UnsafeInputError(`índice de segmento inválido: ${nn}`);
    const provided = join(audioDirReal, `${nn}.wav`);
    const audio = await loadProvidedAudio(provided, `narração ${nn}`);
    segments.push({ seg, nn, audioPath: audio.path, durationSec: audio.durationSec });
  }

  // ---- 4) Staging irmão privado + rename atomicamente no-replace ----
  const staging = join(outParent, `.${basename(outAbs)}.staging-${randomBytes(6).toString("hex")}`);
  let renamed = false;
  let stagingCreated = false;
  try {
    await mkdir(staging, { mode: 0o700 });
    stagingCreated = true;
    await mkdir(join(staging, "scenes"));
    await mkdir(join(staging, "assets", "vo"), { recursive: true });

    const scenes: FilmPlan["scenes"] = [];
    const narration: FilmPlan["narration"] = [];
    let at = 0;

    for (const { seg, nn, audioPath, durationSec } of segments) {
      // Copia o WAV validado (já realpath'd; conteúdo conferido RIFF/WAVE + ffprobe).
      await copyFile(audioPath, join(staging, "assets", "vo", `${nn}.wav`));

      // Cena determinística (frame(t)); SEM transcrição na cena (legendas ficam no VTT).
      const sceneId = `scene-${nn}`;
      const spec: SceneSpec = {
        id: sceneId,
        title: seg.title,
        durationSec,
        ...palette,
      };
      const page = `scenes/seg-${nn}.html`;
      assertRelPath(page, "página de cena");
      await writeFile(join(staging, page), renderScene(spec));

      // WebVTT: cue simples + NOTE de proveniência (sem timestamps por palavra estimadas).
      const cues: Cue[] = [{ startSec: 0, endSec: durationSec, text: seg.text }];
      await writeFile(join(staging, "assets", "vo", `${nn}.vtt`), toWebVTT(cues));

      scenes.push({ id: sceneId, page, durationSec, at });
      narration.push({ id: `vo-${nn}`, file: `assets/vo/${nn}.wav`, durationSec });
      at = Math.round((at + durationSec) * 1000) / 1000;
    }

    // Bed opcional: também WAV validado; janelas #t= limitadas à duração real.
    let bed: FilmPlan["bed"];
    if (args.bgm) {
      const bgm = await loadProvidedAudio(args.bgm, "bed");
      const name = basename(args.bgm);
      assertRelPath(name, "nome do bed");
      await copyFile(bgm.path, join(staging, "assets", name));
      bed = { file: `assets/${name}`, durationSec: bgm.durationSec };
    }

    const html = buildFilmHtml({
      stageW,
      stageH,
      scenes,
      narration,
      bed,
      bedVolumeIdle: 0.35,
      bedVolumeUnderSpeech: 0.1,
    });
    const errors = validateFilmHtml(html);
    if (errors.length > 0) throw new Error(`film.html gerado inválido: ${errors.join("; ")}`);
    await writeFile(join(staging, "film.html"), html);

    // renameat2 Linux RENAME_NOREPLACE: EEXIST se o destino passar a existir
    // entre o check e agora (TOCTOU), atômico no kernel; sem fallback inseguro.
    // assertAbsent é apenas diagnóstico amigável — a recusa real é o no-replace.
    await renameNoReplace(staging, outAbs);
    renamed = true;
    console.log(
      JSON.stringify(
        {
          ok: true,
          out: outAbs,
          segments: roteiro.segments.length,
          totalDurationSec: at,
          captions: "webvtt (cue simples, proveniência estimada em NOTE; sem word tags)",
        },
        null,
        2,
      ),
    );
  } finally {
    if (stagingCreated && !renamed) await rm(staging, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e instanceof UnsafeInputError ? `entrada recusada: ${e.message}` : e);
  process.exit(1);
});
