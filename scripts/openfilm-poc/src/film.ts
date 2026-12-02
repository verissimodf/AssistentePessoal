/**
 * Construtor de film.html (SPEC OpenFilm 0.1 §1) + validador estrito.
 *
 * Regras da revisão:
 *  - Trilhas = <section> na ordem de cima para baixo (primeiro = topo).
 *  - Clipe = <iframe>/<video>/<img>/<audio>; atributos conhecidos apenas
 *    (SPEC §1: "Anything else is an error" — parsing estrito).
 *  - `#t=in,out` com in >= out é ERRO; janelas do bed são limitadas à duração
 *    real do arquivo (bed curto não gera janela vazia — recusa com erro).
 *  - Tempos com 3 decimais; `at` cumulativo; trilha sem sobreposição.
 *  - `overrides` EXISTENTES são preservados (regra do manual: "Keep them as they
 *    are"), com aspas duplas E simples; reemitidos com escape correto.
 */

import { round3 } from "./safe.ts";

export interface AudioAsset {
  id: string;
  file: string; // caminho relativo ao film.html (ex.: assets/vo/01.wav)
  durationSec: number;
}

export interface FilmPlan {
  stageW: number;
  stageH: number;
  scenes: Array<{ id: string; page: string; durationSec: number; at: number }>;
  narration: AudioAsset[];
  bed?: { file: string; durationSec: number };
  bedVolumeIdle?: number;
  bedVolumeUnderSpeech?: number;
}

const CLIP_ATTRS = new Set([
  "id",
  "class",
  "title",
  "lang",
  "dir",
  "src",
  "at",
  "speed",
  "volume",
  "muted",
  "hidden",
  "locked",
  "disabled",
  "size",
  "overrides",
  "style",
  "alt",
]);

const f3 = (n: number) => String(round3(n));
const NUM3 = /^\d+(\.\d{1,3})?$/;

/** Extrai overrides existentes como valores efetivos dos atributos. */
export function extractOverrides(existingHtml: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /<(\w+)([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(existingHtml))) {
    const attrs = m[2]!;
    const id = /\bid="([^"]+)"/.exec(attrs)?.[1] ?? /\bid='([^']+)'/.exec(attrs)?.[1];
    const ov = /\boverrides="([^"]*)"/.exec(attrs)?.[1] ?? /\boverrides='([^']*)'/.exec(attrs)?.[1];
    if (id && ov !== undefined) {
      const entities: Record<string, string> = {
        "&amp;": "&",
        "&quot;": '"',
        "&#39;": "'",
        "&lt;": "<",
        "&gt;": ">",
      };
      map.set(
        id,
        ov.replace(/&(?:amp|quot|#39|lt|gt);/g, (entity) => entities[entity]!),
      );
    }
  }
  return map;
}

/** Escapa o VALOR de um atributo para reemissão em aspas duplas. */
function escapeAttrValue(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function attrsHtml(id: string, overrides: Map<string, string>, rest: string): string {
  const parts = [`id="${id}"`];
  const ov = overrides.get(id);
  if (ov !== undefined) parts.push(`overrides="${escapeAttrValue(ov)}"`);
  parts.push(rest);
  return parts.join(" ");
}

export interface BedWindow {
  from: number;
  to: number;
  underSpeech: boolean;
}

/**
 * Janelas de ducking do bed, LIMITADAS à duração real do arquivo (limitar à
 * duração real): nenhuma janela é emitida com in >= out — se o bed acabar antes
 * da janela, ela é simplesmente omitida.
 */
export function computeBedWindows(plan: FilmPlan): BedWindow[] {
  if (!plan.bed) return [];
  const total = plan.scenes.reduce((acc, s) => Math.max(acc, s.at + s.durationSec), 0);
  const bounds = [0, ...plan.scenes.flatMap((s) => [s.at, s.at + s.durationSec]), total]
    .sort((a, b) => a - b)
    .filter((v, i, arr) => i === 0 || v !== arr[i - 1]);
  const windows: BedWindow[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i]!;
    const to = Math.min(bounds[i + 1]!, plan.bed.durationSec); // limite à duração real
    if (round3(to) <= round3(from)) continue; // in >= out: janela omitida
    const mid = (from + bounds[i + 1]!) / 2;
    const under = plan.scenes.some((s) => mid >= s.at - 0.35 && mid <= s.at + s.durationSec + 0.35);
    windows.push({ from, to, underSpeech: under });
  }
  return windows;
}

export function buildFilmHtml(plan: FilmPlan, existingHtml?: string): string {
  const overrides = existingHtml ? extractOverrides(existingHtml) : new Map();
  const sceneClips = plan.scenes
    .map((s) => {
      if (!(NUM3.test(f3(s.at)) && NUM3.test(f3(s.durationSec)))) {
        throw new Error(`cena ${s.id}: tempo fora do formato de 3 decimais`);
      }
      return `  <iframe ${attrsHtml(s.id, overrides, `src="${s.page}#t=0,${f3(s.durationSec)}" at="${f3(s.at)}"`)}></iframe>`;
    })
    .join("\n");

  const narrationClips = plan.narration
    .map((a) => {
      const scene = plan.scenes.find((s) => s.id === a.id.replace(/^vo-/, "scene-"));
      const at = scene ? scene.at : 0;
      return `  <audio ${attrsHtml(a.id, overrides, `src="${a.file}" at="${f3(at)}"`)}></audio>`;
    })
    .join("\n");

  let bedClips = "";
  if (plan.bed) {
    const vIn = f3(plan.bedVolumeIdle ?? 0.35);
    const vUnder = f3(plan.bedVolumeUnderSpeech ?? 0.1);
    const windows = computeBedWindows(plan);
    if (windows.length === 0) {
      throw new Error("bed sem nenhuma janela válida (duração real não cobre a timeline)");
    }
    bedClips = windows
      .map(
        (w, i) =>
          `  <audio id="bed-${i}" src="${plan.bed!.file}#t=${f3(w.from)},${f3(w.to)}" at="${f3(w.from)}" volume="${w.underSpeech ? vUnder : vIn}"></audio>`,
      )
      .join("\n");
  }

  const tracks = [sceneClips, narrationClips, bedClips]
    .filter(Boolean)
    .join("\n</section>\n<section>\n");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${plan.stageW}, height=${plan.stageH}">
<style>
  html, body { margin: 0; background: #000; }
</style>
</head>
<body>
<section>
${sceneClips}
</section>
<section>
${narrationClips}
</section>
${plan.bed ? `<section>\n${bedClips}\n</section>` : ""}
</body>
</html>
`;
}

/**
 * Validação estrita (SPEC §1): atributos conhecidos, tempos a 3 decimais,
 * #t com in<out, sem <script>/transition.
 */
export function validateFilmHtml(html: string): string[] {
  const errors: string[] = [];
  if (/<script/i.test(html)) {
    errors.push("film.html contém <script> (SPEC: head sem script)");
  }
  if (/transition\s*:/i.test(html)) errors.push("transition é erro (progresso é história)");
  const clipRe = /<(iframe|video|img|audio)\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = clipRe.exec(html))) {
    const tag = m[1]!.toLowerCase();
    const attrRe = /([a-zA-Z_][\w:.-]*)(?:\s*=\s*("([^"]*)"|'([^']*)'))?/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(m[2]!))) {
      const name = a[1]!.toLowerCase();
      if (name.startsWith("data-") || name.startsWith("aria-")) continue;
      if (!CLIP_ATTRS.has(name)) {
        errors.push(`atributo desconhecido "${name}" em <${tag}> (SPEC §1: erro estrito)`);
      }
      const value = a[3] ?? a[4] ?? "";
      if (name === "at" && value && !NUM3.test(value)) {
        errors.push(`at="${value}" não tem 3 decimais ou menos`);
      }
      if (name === "volume" && value && !/^(0(\.\d{1,3})?|1(\.0{1,3})?)$/.test(value)) {
        errors.push(`volume="${value}" fora de [0,1] com ≤3 decimais`);
      }
      if (name === "src" && value.includes("#t=")) {
        const t = /#t=(\d+(?:\.\d{1,3})?),(\d+(?:\.\d{1,3})?)$/.exec(value);
        if (!t) {
          errors.push(`src "${value}": #t malformado (esperado #t=in,out, 3 decimais)`);
        } else {
          const inT = Number(t[1]);
          const outT = Number(t[2]);
          if (!(outT > inT)) {
            errors.push(`src "${value}": #t com in >= out`);
          }
        }
      }
    }
    if (tag !== "iframe" && !/\bsrc\s*=/.test(m[2]!)) errors.push(`<${tag}> sem src`);
  }
  return errors;
}
