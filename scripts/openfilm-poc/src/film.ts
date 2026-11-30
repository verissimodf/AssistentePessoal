/**
 * Construtor de film.html (SPEC OpenFilm 0.1 §1) + validador estrito.
 *
 * Regras aplicadas:
 *  - Trilhas = <section> na ordem de cima para baixo (primeiro = topo).
 *  - Clipe = <iframe>/<video>/<img>/<audio>; atributos conhecidos apenas
 *    (SPEC §1: "Anything else is an error" — parsing estrito).
 *  - Tempos com 3 decimais; `at` cumulativo; trilha sem sobreposição.
 *  - `overrides` EXISTENTES são preservados (regra do manual: "Keep them as they are"):
 *    ao reconstruir, o builder lê o film.html atual e recoloca o atributo por id.
 */

import { round3 } from "./probe.ts";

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
  /** volume do bed fora/perto da fala e durante a fala (mistura é do host, SPEC §Sound). */
  bedVolumeIdle?: number;
  bedVolumeUnderSpeech?: number;
}

const CLIP_ATTRS = new Set([
  "id", "class", "title", "lang", "dir", "src", "at", "speed", "volume", "muted",
  "hidden", "locked", "disabled", "size", "overrides", "style", "alt",
]);
// data-* e aria-* são permitidos (SPEC §1); a checagem os trata à parte.

const f3 = (n: number) => String(round3(n));

/** Extrai overrides existentes de um film.html atual: Map<id, valorDoAtributo>. */
export function extractOverrides(existingHtml: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /<(\w+)([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(existingHtml))) {
    const attrs = m[2];
    const id = /\bid="([^"]+)"/.exec(attrs)?.[1];
    const ov = /\boverrides="([^"]*)"/.exec(attrs)?.[1];
    if (id && ov !== undefined) map.set(id, ov);
  }
  return map;
}

function attrsHtml(id: string, overrides: Map<string, string>, rest: string): string {
  const parts = [`id="${id}"`];
  const ov = overrides.get(id);
  if (ov !== undefined) parts.push(`overrides="${ov.replace(/"/g, "&quot;")}"`);
  parts.push(rest);
  return parts.join(" ");
}

export function buildFilmHtml(plan: FilmPlan, existingHtml?: string): string {
  const overrides = existingHtml ? extractOverrides(existingHtml) : new Map();
  const total = plan.scenes.reduce((acc, s) => Math.max(acc, s.at + s.durationSec), 0);

  // Trilha 1 (topo): páginas-cena.
  const sceneClips = plan.scenes.map((s) =>
    `  <iframe ${attrsHtml(s.id, overrides, `src="${s.page}#t=0,${f3(s.durationSec)}" at="${f3(s.at)}"`)}></iframe>`
  ).join("\n");

  // Trilha 2: narração (um clipe de áudio por segmento, at = início da cena).
  const narrationClips = plan.narration.map((a) => {
    const scene = plan.scenes.find((s) => s.id === a.id.replace(/^vo-/, "scene-"));
    const at = scene ? scene.at : 0;
    return `  <audio ${attrsHtml(a.id, overrides, `src="${a.file}" at="${f3(at)}"`)}></audio>`;
  }).join("\n");

  // Trilha 3 (fundo): bed com janelas de volume declarativas (sem ffmpeg — o host mistura).
  let bedClips = "";
  if (plan.bed) {
    const windows: Array<{ from: number; to: number; underSpeech: boolean }> = [];
    const bounds = [0, ...plan.scenes.flatMap((s) => [s.at, s.at + s.durationSec]), total]
      .sort((a, b) => a - b)
      .filter((v, i, arr) => i === 0 || v !== arr[i - 1]);
    for (let i = 0; i < bounds.length - 1; i++) {
      const mid = (bounds[i] + bounds[i + 1]) / 2;
      const under = plan.scenes.some(
        (s) => mid >= s.at - 0.35 && mid <= s.at + s.durationSec + 0.35,
      );
      windows.push({ from: bounds[i], to: bounds[i + 1], underSpeech: under });
    }
    const vIn = f3(plan.bedVolumeIdle ?? 0.35);
    const vUnder = f3(plan.bedVolumeUnderSpeech ?? 0.1);
    bedClips = windows.map((w, i) => {
      const vol = w.underSpeech ? vUnder : vIn;
      return `  <audio id="bed-${i}" src="${plan.bed!.file}#t=${f3(w.from)},${f3(Math.min(w.to, plan.bed!.durationSec))}" at="${f3(w.from)}" volume="${vol}"></audio>`;
    }).join("\n");
  }

  const tracks = [sceneClips, narrationClips, bedClips].filter(Boolean).join("\n</section>\n<section>\n");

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

/** Validação estrita (SPEC §1): atributos conhecidos, tempos a 3 decimais, sem transition. */
export function validateFilmHtml(html: string): string[] {
  const errors: string[] = [];
  if (/<script/i.test(html.replace(/^\s*<!doctype/i, ""))) {
    // film.html não tem script (o head é o filme's own, sem script — manual/SPEC).
    errors.push("film.html contém <script> (SPEC: head sem script)");
  }
  if (/transition\s*:/i.test(html)) errors.push("transition é erro (progresso é história)");
  const clipRe = /<(iframe|video|img|audio)\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = clipRe.exec(html))) {
    const tag = m[1].toLowerCase();
    const attrRe = /([a-zA-Z-]+)(?:="([^"]*)")?/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(m[2]))) {
      const name = a[1].toLowerCase();
      if (name.startsWith("data-") || name.startsWith("aria-")) continue;
      if (!CLIP_ATTRS.has(name)) {
        errors.push(`atributo desconhecido "${name}" em <${tag} id=…> (SPEC §1: erro estrito)`);
      }
      if ((name === "at") && a[2] && !/^\d+(\.\d{1,3})?$/.test(a[2])) {
        errors.push(`at="${a[2]}" não tem 3 decimais ou menos`);
      }
    }
    if (tag !== "iframe" && !/src="/.test(m[2])) errors.push(`<${tag}> sem src`);
  }
  return errors;
}
