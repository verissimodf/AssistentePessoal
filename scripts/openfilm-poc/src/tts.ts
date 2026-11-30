/**
 * Adaptador TTS fino (nota do advisor #2: voice.js/produção intocado).
 *
 * Dois modos:
 *  1. Áudio fornecido (arquivos já existentes) — caminho preferido do PoC.
 *  2. --tts-url: POST {text, voice} -> áudio (endpoint compatível XTTS/TTS-HTTP).
 * Sem nenhum dos dois: gera WAV silencioso proporcional ao texto (words/2.5 wps)
 * via ffmpeg anullsrc, para o PoC rodar offline de ponta a ponta.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { probeMedia, round3 } from "./probe.ts";

const run = promisify(execFile);
const WORDS_PER_SEC = 2.5;

export async function synthesizeSegment(
  text: string,
  outFile: string,
  opts: { audioFile?: string; ttsUrl?: string; voice?: string; ffmpeg?: string } = {},
): Promise<number> {
  await mkdir(join(outFile, ".."), { recursive: true });
  if (opts.audioFile) {
    await copyFile(opts.audioFile, outFile);
  } else if (opts.ttsUrl) {
    const res = await fetch(opts.ttsUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voice: opts.voice ?? "default" }),
    });
    if (!res.ok) throw new Error(`tts_http_${res.status}: ${await res.text()}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) throw new Error("tts_resposta_muito_curta");
    await writeFile(outFile, buf);
  } else {
    // Offline: silêncio estimado (só para validar o pipeline sem serviço externo).
    const words = text.split(/\s+/).filter(Boolean).length;
    const dur = Math.max(1.2, round3(words / WORDS_PER_SEC));
    await run(opts.ffmpeg ?? "ffmpeg", [
      "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
      "-t", String(dur), "-c:a", "pcm_s16le", outFile,
    ]);
  }
  return (await probeMedia(outFile)).durationSec;
}
