/**
 * Validação de entradas não confiáveis (revisão de segurança, fail-closed):
 *  - caminhos relativos só por regex estrita, sem "..", sem absoluto;
 *  - resolução com realpath + verificação `relative` contra a raiz real
 *    (rejeita escape por symlink — o alvo tem de continuar dentro da raiz);
 *  - áudio: WAV local obrigatório (assinatura RIFF/WAVE) + stream de áudio via ffprobe;
 *  - cores: apenas hex de 6 dígitos (#rrggbb) — nada é interpolado em HTML/CSS
 *    sem passar por aqui, então não há injeção de `</style>` etc.
 */

import { lstat, realpath, readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Regex para caminho relativo seguro dentro do projeto (arquivo gerado ou asset). */
const SAFE_REL = /^(?!\.)[\w][\w.\-/]*$/;
const MAX_PATH_LEN = 512;

export class UnsafeInputError extends Error {}

function fail(msg: string): never {
  throw new UnsafeInputError(msg);
}

/** Valida formato de caminho relativo (sem I/O). */
export function assertRelPath(rel: string, label = "caminho"): void {
  if (typeof rel !== "string" || rel.length === 0 || rel.length > MAX_PATH_LEN) {
    fail(`${label} inválido: vazio ou longo demais`);
  }
  if (isAbsolute(rel)) fail(`${label} absoluto não permitido: ${rel}`);
  if (!SAFE_REL.test(rel) || rel.split("/").includes("..")) {
    fail(`${label} fora do padrão seguro: ${rel}`);
  }
}

/**
 * Resolve `rel` dentro de `root` com prova real: realpath de ambos e
 * `relative()` — se o alvo (ou algum pai) for symlink para fora, o realpath
 * escapa da raiz e é rejeitado. Retorna o caminho real resolvido.
 */
export async function resolveInside(root: string, rel: string, label = "caminho"): Promise<string> {
  assertRelPath(rel, label);
  const rootReal = await realpath(root);
  const target = resolve(root, rel);
  const st = await lstat(target).catch(() => null);
  if (!st) fail(`${label} não existe: ${rel}`);
  // symlink direto no alvo é rejeitado antes mesmo do realpath
  if (st.isSymbolicLink()) fail(`${label} é symlink: ${rel}`);
  const targetReal = await realpath(target);
  const relBack = relative(rootReal, targetReal);
  if (relBack.startsWith("..") || isAbsolute(relBack)) {
    fail(`${label} escapa da raiz: ${rel} -> ${targetReal}`);
  }
  return targetReal;
}

const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** Cor da paleta: apenas hex de 6 dígitos. Sem default silencioso para entrada inválida. */
export function assertHexColor(value: string, label: string): string {
  if (typeof value !== "string" || !HEX6.test(value)) {
    fail(`${label} deve ser hex de 6 dígitos (#rrggbb), recebido: ${JSON.stringify(value)}`);
  }
  return value;
}

/** Assinatura RIFF/WAVE nos 12 primeiros bytes (sem depender de extensão). */
export async function assertWavSignature(file: string, label = "áudio"): Promise<void> {
  const fd = await readFile(file).catch(() => null);
  if (!fd) fail(`${label}: arquivo ilegível: ${file}`);
  if (fd!.length < 12) fail(`${label}: muito curto para ser WAV: ${file}`);
  const sig = fd!.subarray(0, 4).toString("latin1");
  const wave = fd!.subarray(8, 12).toString("latin1");
  if (sig !== "RIFF" || wave !== "WAVE") {
    fail(`${label}: não é WAV (RIFF/WAVE): ${file} (sig=${sig} ${wave})`);
  }
}

export interface ProbeResult {
  durationSec: number;
  hasAudio: boolean;
  codec: string | null;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** ffprobe (execFile SEM shell) — duração real + presença de stream de áudio. */
export async function probeMedia(file: string, ffprobe = "ffprobe"): Promise<ProbeResult> {
  const { stdout } = await run(ffprobe, [
    "-v",
    "error",
    "-print_format",
    "json",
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
    fail(`probe inválido para ${file} (duração=${info.format?.duration})`);
  }
  const audio = (info.streams ?? []).find((s) => s.codec_type === "audio");
  return { durationSec: round3(duration), hasAudio: !!audio, codec: audio?.codec_name ?? null };
}

/** Áudio fornecido pelo usuário (CLI): resolve realpath e exige WAV + stream de áudio. */
export async function loadProvidedAudio(
  file: string,
  label: string,
  ffprobe = "ffprobe",
): Promise<{ path: string; durationSec: number }> {
  if (typeof file !== "string" || file.length === 0 || file.length > MAX_PATH_LEN) {
    fail(`${label}: caminho inválido`);
  }
  const st = await lstat(file).catch(() => null);
  if (!st) fail(`${label} não existe: ${file}`);
  if (st.isSymbolicLink()) fail(`${label} é symlink: ${file}`);
  if (!st.isFile()) fail(`${label} não é arquivo regular: ${file}`);
  const real = await realpath(file);
  await assertWavSignature(real, label);
  const probe = await probeMedia(real, ffprobe);
  if (!probe.hasAudio) fail(`${label}: sem stream de áudio: ${real}`);
  return { path: real, durationSec: probe.durationSec };
}

export { join, relative, resolve, isAbsolute };
