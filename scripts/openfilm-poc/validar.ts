/**
 * Validador independente do projeto gerado — VERIFICAÇÃO POR PROVA REAL.
 * Cada check é prova concreta (ffprobe, parsing real, lstat/realpath) ou FAIL.
 *
 * Veredito é PASS de SUBCONJUNTO, com limites declarados no final:
 *  - NÃO valida o JavaScript das cenas (só presença de frame(t)/duration);
 *  - NÃO é conformidade geral com a SPEC OpenFilm (estética, Studio, render).
 */

import { readFile, lstat } from "node:fs/promises";
import { join, isAbsolute, relative, resolve } from "node:path";
import { realpath } from "node:fs/promises";
import { probeMedia } from "./src/safe.ts";
import { validateFilmHtml } from "./src/film.ts";
import { parseVtt } from "./src/vtt.ts";

export interface ValidationResult {
  pass: boolean;
  checks: string[];
  limits: string[];
}

const EPS = 0.002;

export async function validateProject(
  root: string,
  ffprobe = "ffprobe",
): Promise<ValidationResult> {
  const checks: string[] = [];
  let failed = false;
  const check = (name: string, ok: boolean, detail = "") => {
    checks.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
    if (!ok) failed = true;
  };

  // 0) Raiz: diretório real, sem symlink
  const rootReal = await realpath(root).catch(() => null);
  check("raiz do projeto existe (realpath)", rootReal !== null, rootReal ?? root);

  if (rootReal) {
    const rootSt = await lstat(rootReal).catch(() => null);
    check("raiz não é symlink", !!rootSt && !rootSt.isSymbolicLink());

    // helper: arquivo citado em src= deve existir DENTRO da raiz, sem symlink nem traversal
    const safeAsset = async (src: string): Promise<string | null> => {
      const [rel] = src.split("#");
      if (
        !rel ||
        isAbsolute(rel) ||
        rel.split("/").includes("..") ||
        !/^[\w][\w.\-/]*$/.test(rel)
      ) {
        return null;
      }
      const target = join(rootReal!, rel);
      const st = await lstat(target).catch(() => null);
      if (!st || st.isSymbolicLink()) return null;
      const targetReal = await realpath(target).catch(() => null);
      if (!targetReal) return null;
      const back = relative(rootReal!, targetReal);
      if (back.startsWith("..") || isAbsolute(back)) return null;
      return targetReal;
    };

    // 1) film.html: validação estrita do builder
    const html = await readFile(join(rootReal, "film.html"), "utf8").catch(() => null);
    check("film.html presente", html !== null);
    if (html === null) return finish();

    const errs = validateFilmHtml(html);
    check("film.html sem erros estritos (SPEC §1)", errs.length === 0, errs.join("; ") || "ok");

    // 2) Formato canônico do builder
    const sceneLine =
      /^ {2}<iframe id="scene-(\d{2})" src="scenes\/seg-\1\.html#t=0,(\d+(?:\.\d{1,3})?)" at="(\d+(?:\.\d{1,3})?)"( overrides="[^"]*")?><\/iframe>$/;
    const audioLine =
      /^ {2}<audio id="vo-(\d{2})" src="assets\/vo\/\1\.wav" at="(\d+(?:\.\d{1,3})?)"( overrides="[^"]*")?><\/audio>$/;
    const bedLine =
      /^ {2}<audio id="bed-(\d+)" src="assets\/[\w.-]+#t=(\d+(?:\.\d{1,3})?),(\d+(?:\.\d{1,3})?)" at="(\d+(?:\.\d{1,3})?)" volume="(0(?:\.\d{1,3})?|1(?:\.0{1,3})?)"><\/audio>$/;
    const scenesRaw = [...html.matchAll(/ {2}<iframe .*<\/iframe>/g)].map((m) => m[0]);
    check(
      "cenas no formato canônico do builder",
      scenesRaw.length > 0 && scenesRaw.every((l) => sceneLine.test(l)),
    );
    const audiosRaw = [...html.matchAll(/ {2}<audio id="vo-.*<\/audio>/g)].map((m) => m[0]);
    check(
      "narração no formato canônico do builder",
      audiosRaw.length > 0 && audiosRaw.every((l) => audioLine.test(l)),
    );
    const bedsRaw = [...html.matchAll(/ {2}<audio id="bed-.*<\/audio>/g)].map((m) => m[0]);
    check(
      "bed (se houver) no formato canônico do builder",
      bedsRaw.every((l) => bedLine.test(l)),
    );

    check(
      "viewport do palco (meta SPEC)",
      /<meta name="viewport" content="width=\d{3,4}, height=\d{3,4}">/.test(html),
    );

    // 3) Cenas: existência, prova de duração real (ffprobe do áudio == cena == página)
    const sceneRe = /<iframe id="scene-(\d{2})" src="([^"#]+)#t=0,([\d.]+)" at="([\d.]+)"/g;
    const scenes: Array<{ nn: string; page: string; dur: number; at: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = sceneRe.exec(html))) {
      scenes.push({ nn: m[1]!, page: m[2]!, dur: Number(m[3]), at: Number(m[4]) });
    }
    check("≥1 cena", scenes.length > 0);

    for (const s of scenes) {
      const pagePath = await safeAsset(s.page);
      check(
        `cena ${s.nn}: arquivo existe dentro da raiz (sem traversal/symlink)`,
        pagePath !== null,
        s.page,
      );
      if (!pagePath) continue;
      const src = await readFile(pagePath, "utf8");
      check(`cena ${s.nn}: tem window.film.frame(t)`, /frame\(t\)/.test(src));
      const pageDur = Number(src.match(/duration:\s*([\d.]+)/)?.[1] ?? NaN);
      check(
        `cena ${s.nn}: duration: da página == duração do clipe #t`,
        Math.abs(pageDur - s.dur) < EPS,
        `página=${pageDur} clipe=${s.dur}`,
      );
      // prova real: duração do WAV narrado == duração da cena
      const wavRel = `assets/vo/${s.nn}.wav`;
      const wavPath = await safeAsset(wavRel);
      if (!wavPath) {
        check(`cena ${s.nn}: WAV da narração presente dentro da raiz`, false, wavRel);
        continue;
      }
      const probe = await probeMedia(wavPath, ffprobe);
      check(
        `cena ${s.nn}: duração REAL (ffprobe) == duração da cena`,
        Math.abs(probe.durationSec - s.dur) < EPS,
        `ffprobe=${probe.durationSec}s cena=${s.dur}s`,
      );
      // `at` do áudio == `at` da cena
      const audioAt = Number(
        (audioLine.exec(
          audiosRaw.find((l) => audioLine.test(l) && l.includes(`id="vo-${s.nn}"`)) ?? "",
        ) ?? [])[2] ?? NaN,
      );
      check(
        `cena ${s.nn}: at do áudio == at da cena`,
        Math.abs(audioAt - s.at) < EPS,
        `áudio=${audioAt} cena=${s.at}`,
      );
      // VTT: parse real
      const vttRaw = await readFile(wavPath.replace(/\.wav$/, ".vtt"), "utf8").catch(() => null);
      check(`VTT ${s.nn}: existe ao lado do WAV`, vttRaw !== null);
      if (vttRaw !== null) {
        const parsed = parseVtt(vttRaw);
        check(
          `VTT ${s.nn}: parseia com timestamps válidos (HH:MM:SS.mmm)`,
          parsed.errors.length === 0,
          parsed.errors.join("; ") || "ok",
        );
        check(`VTT ${s.nn}: primeiro cue começa em 0`, parsed.cues[0]?.startSec === 0);
        check(
          `VTT ${s.nn}: último cue termina na duração real do áudio`,
          Math.abs((parsed.cues.at(-1)?.endSec ?? -1) - probe.durationSec) < EPS,
          `fim=${parsed.cues.at(-1)?.endSec} real=${probe.durationSec}`,
        );
        check(
          `VTT ${s.nn}: NOTE de proveniência (timing estimado) presente`,
          parsed.notes.length > 0,
        );
        // tags por palavra: se existirem, devem ser estritamente crescentes (aqui não devem existir)
        const tags = [...vttRaw.matchAll(/<(\d{2,}:\d{2}:\d{2}\.\d{3})>/g)].map((x) => x[1]!);
        let mono = true;
        for (let i = 1; i < tags.length; i++) if (tags[i]! <= tags[i - 1]!) mono = false;
        check(`VTT ${s.nn}: word tags (se houver) estritamente crescentes`, mono);
      }
    }

    // 4) Continuidade: cenas contíguas, sem sobreposição, começando em 0
    check("primeira cena começa em at=0", scenes[0]?.at === 0);
    let contiguous = true;
    for (let i = 1; i < scenes.length; i++) {
      const prevEnd = scenes[i - 1]!.at + scenes[i - 1]!.dur;
      if (Math.abs(prevEnd - scenes[i]!.at) >= EPS) contiguous = false;
    }
    check("cenas contíguas (at cumulativo, sem sobreposição)", contiguous);

    // 5) Bed: janelas dentro da duração REAL do arquivo, com in < out
    if (bedsRaw.length > 0) {
      const bedSrc = /id="bed-\d+" src="([^"#]+)/.exec(html)?.[1];
      const bedPath = bedSrc ? await safeAsset(bedSrc) : null;
      check("bed: arquivo presente dentro da raiz", bedPath !== null, bedSrc ?? "?");
      if (bedPath) {
        const probe = await probeMedia(bedPath, ffprobe);
        check("bed: tem stream de áudio (ffprobe)", probe.hasAudio);
        let windowsOk = true;
        for (const line of bedsRaw) {
          const [, , inT, outT] = bedLine.exec(line) ?? [];
          if (!inT || !outT) {
            windowsOk = false;
            continue;
          }
          if (!(Number(outT) > Number(inT))) windowsOk = false;
          if (Number(outT) > probe.durationSec + EPS) windowsOk = false; // fora da duração real
        }
        check("bed: todas as janelas #t com in<out e dentro da duração real", windowsOk);
      }
    }

    // 6) Todos os src= citados resolvem dentro da raiz (varredura completa)
    let allInside = true;
    for (const [, src] of html.matchAll(/\bsrc="([^"]+)"/g)) {
      if (!(await safeAsset(src))) allInside = false;
    }
    check("todos os src= resolvem dentro da raiz (sem path traversal/symlink)", allInside);
  }

  return finish();

  function finish(): ValidationResult {
    const limits = [
      "LIMITES: veredito é PASS de subconjunto — valida estrutura do film.html, durações reais (ffprobe),",
      "sincronia at (cena×áudio), continuidade, VTT parseado, janelas do bed e integridade de caminhos.",
      "NÃO valida o JavaScript das cenas (apenas presença de frame(t)/duration) e NÃO é conformidade geral com a SPEC OpenFilm.",
    ];
    return { pass: !failed, checks, limits };
  }
}

// CLI: node validar.ts <pasta-do-filme> (só executa quando este arquivo é o entrypoint)
const argv1 = process.argv[1] ?? "";
const out = process.argv[2];
if (argv1.endsWith("validar.ts") && !out) {
  console.error("uso: node validar.ts <pasta-do-filme>");
  process.exit(2);
}
if (argv1.endsWith("validar.ts") && out) {
  const res = await validateProject(resolve(out));
  console.log(res.checks.join("\n"));
  console.log("");
  console.log(res.limits.join("\n"));
  console.log(res.pass ? "\nVEREDITO: PASS (subconjunto)" : "\nVEREDITO: FAIL");
  process.exit(res.pass ? 0 : 1);
}
