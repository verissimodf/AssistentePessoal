// Relatório de duração dos testes do backend (Fase 1, item 1.10): torna visível
// teste lento e ajuda a caçar flakiness, sem workflow novo e sem dependência nova —
// usa o reporter JUnit embutido do node:test (nome, arquivo e tempo por caso).
//
// Uso:
//   node scripts/report-test-durations.mjs              # suíte backend inteira
//   node scripts/report-test-durations.mjs --top 30     # 30 casos mais lentos
//   node scripts/report-test-durations.mjs tests/jobs-queue.test.mjs
//   npm run test:durations
//
// O código de saída é o da suíte: relatório não mascara falha.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const unescapeXml = (s) =>
  s
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** Extrai [{ name, file, seconds }] da saída JUnit do node:test. */
export function parseJUnitDurations(xml) {
  const cases = [];
  const re = /<testcase name="([^"]*)" time="([\d.]+)" classname="[^"]*" file="([^"]*)"\/>/g;
  for (const m of String(xml).matchAll(re)) {
    cases.push({ name: unescapeXml(m[1]), seconds: Number(m[2]), file: unescapeXml(m[3]) });
  }
  return cases;
}

/** Ordena do mais lento ao mais rápido e agrega o total por arquivo. */
export function summarizeDurations(cases, root = ROOT) {
  const slowest = [...cases].sort((a, b) => b.seconds - a.seconds);
  const byFile = new Map();
  for (const c of cases) {
    const file = relative(root, c.file) || c.file;
    const agg = byFile.get(file) || { file, seconds: 0, cases: 0 };
    agg.seconds += c.seconds;
    agg.cases += 1;
    byFile.set(file, agg);
  }
  return { slowest, files: [...byFile.values()].sort((a, b) => b.seconds - a.seconds) };
}

const fmt = (s) => `${s.toFixed(2).padStart(8)}s`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  let top = 20;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--top") top = Math.max(1, Number(args[++i]) || 20);
    else files.push(args[i]);
  }
  const targets =
    files.length > 0
      ? files
      : readdirSync(join(ROOT, "tests"))
          .filter((f) => f.endsWith(".test.mjs"))
          .sort()
          .map((f) => join("tests", f));
  const r = spawnSync(
    process.execPath,
    ["--no-warnings", "--test", "--test-reporter=junit", ...targets],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const cases = parseJUnitDurations(r.stdout || "");
  if (!cases.length) {
    console.error("report-test-durations: nenhum caso lido da saída do runner.");
    if (r.stderr) console.error(r.stderr.trim());
    process.exit(r.status ?? 1);
  }
  const { slowest, files: fileTotals } = summarizeDurations(cases);
  console.log(`Casos mais lentos (top ${Math.min(top, slowest.length)} de ${cases.length}):`);
  for (const c of slowest.slice(0, top))
    console.log(`${fmt(c.seconds)}  ${relative(ROOT, c.file)} :: ${c.name}`);
  console.log(`\nArquivos mais lentos (soma dos casos, top ${Math.min(top, fileTotals.length)}):`);
  for (const f of fileTotals.slice(0, top))
    console.log(`${fmt(f.seconds)}  ${f.file} (${f.cases} casos)`);
  const total = cases.reduce((acc, c) => acc + c.seconds, 0);
  console.log(`\nTotal somado dos casos: ${total.toFixed(2)}s (paralelismo do runner à parte).`);
  process.exit(r.status ?? 0);
}
