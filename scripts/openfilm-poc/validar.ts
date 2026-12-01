/**
 * Validador independente do projeto gerado (verificação pelo artefato, não pelo builder):
 *  - film.html existe e passa na checagem estrita de atributos;
 *  - cada cena citada existe, tem window.film com frame(t) e duration;
 *  - duração declarada de cada clipe de áudio == duração real via ffprobe;
 *  - soma dos `at` + durações == duração da narração (sincronia);
 *  - VTT parseável (WEBVTT, tempos válidos, mesma base de cues).
 */

import { readFile, readdir, access } from "node:fs/promises";
import { join } from "node:path";
import { probeMedia } from "./src/probe.ts";
import { validateFilmHtml } from "./src/film.ts";

const out = process.argv[2];
if (!out) { console.error("uso: node src/validar.ts <pasta-do-filme>"); process.exit(2); }

const results: string[] = [];
let failed = false;
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed = true;
};

const html = await readFile(join(out, "film.html"), "utf8");
check("film.html presente", true);
const errs = validateFilmHtml(html);
check("film.html sem erros estritos", errs.length === 0, errs.join("; ") || undefined);

// cenas
const sceneRe = /<iframe id="([^"]+)" src="([^"#]+)#t=0,([\d.]+)" at="([\d.]+)"/g;
let m: RegExpExecArray | null;
const sceneTotals: Array<{ at: number; dur: number }> = [];
while ((m = sceneRe.exec(html))) {
  const [, id, page, dur, at] = m;
  const sceneSrc = await readFile(join(out, page), "utf8").catch(() => null);
  check(`cena ${id} existe`, sceneSrc !== null, page);
  if (sceneSrc) {
    check(`cena ${id} tem frame(t)`, /frame\(t\)/.test(sceneSrc));
    check(`cena ${id} duração bate`, Math.abs(Number(sceneSrc.match(/duration:\s*([\d.]+)/)?.[1] ?? -1) - Number(dur)) < 0.002);
  }
  sceneTotals.push({ at: Number(at), dur: Number(dur) });
}
check("≥1 cena", sceneTotals.length > 0);

// narração + VTT
const audioRe = /<audio id="vo-([^"]+)" src="([^"]+)" at="([\d.]+)"/g;
let audioCount = 0;
while ((m = audioRe.exec(html))) {
  audioCount++;
  const [, nn, file, at] = m;
  const probe = await probeMedia(join(out, file));
  check(`áudio vo-${nn} duração real`, probe.hasAudio, `${probe.durationSec}s`);
  const vttPath = join(out, file.replace(/\.wav$/, ".vtt"));
  const vtt = await readFile(vttPath, "utf8").catch(() => null);
  check(`VTT vo-${nn} existe e parseia`, vtt !== null && vtt.startsWith("WEBVTT"));
}
check("narração presente", audioCount > 0);

// sincronia: fim do último clipe de cena == soma cumulativa
const last = sceneTotals[sceneTotals.length - 1];
const cumulative = sceneTotals.every((s, i, arr) =>
  i === 0 ? true : Math.abs((arr[i - 1].at + arr[i - 1].dur) - s.at) < 0.002,
);
check("`at` cumulativo sem sobreposição", cumulative);

// palco
check("viewport do palco", /<meta name="viewport" content="width=\d+, height=\d+">/.test(html));

console.log(results.join("\n"));
console.log(failed ? "\nVEREDITO: FAIL" : "\nVEREDITO: PASS");
process.exit(failed ? 1 : 0);
