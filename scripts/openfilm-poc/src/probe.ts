/**
 * Probe de mídia via ffprobe (padrão do repo: server/studio-video.js:685 e media-worker/worker.mjs:19).
 * Retorna duração em segundos com 3 decimais (SPEC OpenFilm §1: tempos em segundos, ms).
 */

export interface MediaProbe {
  durationSec: number;
  hasAudio: boolean;
  codec: string | null;
}

export async function probeMedia(file: string, ffprobe = "ffprobe"): Promise<MediaProbe> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const { stdout } = await run(ffprobe, [
    "-v", "error",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string }>;
  };
  const duration = Number(info.format?.duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`probe_invalid: ${file} (duração=${info.format?.duration})`);
  }
  const audio = (info.streams ?? []).find((s) => s.codec_type === "audio");
  return {
    durationSec: round3(duration),
    hasAudio: !!audio,
    codec: audio?.codec_name ?? null,
  };
}

/** SPEC §1: tempos em segundos com 3 decimais, arredondados individualmente. */
export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
