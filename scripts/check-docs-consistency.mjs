// Trava anti-defasagem da documentação canônica (Fase 0, itens 0.2 + 0.5).
//
// Fontes verdadeiras: versão em package.json e server/package.json (devem ser
// iguais) e schema máximo declarado em server/migrations.js. Os pontos
// canônicos verificados estão listados em CANONICAL abaixo; referências
// históricas explicitamente datadas fora desses pontos não são verificadas.
//
// Contagem de testes (decisão D2: números atualizados a cada release): o badge
// do README deve refletir o número de casos declarados, contados de forma
// estática e determinística — declarações `test(...)`/`it(...)` (incluindo
// .skip/.todo/.only/.concurrent) no início de uma linha, em tests/*.test.mjs
// (backend, mesmo glob do CI) e src/**/*.{test,spec}.{ts,tsx} (frontend,
// mesmo include do vitest.config.ts). Não executamos as suítes
// aqui: a contagem é rápida, reproduzível em qualquer máquina e o CI já roda
// os runners de verdade em outros passos. Limitação conhecida: casos gerados
// dinamicamente (laços, .each) contam como uma declaração; se a suíte adotar
// geração dinâmica em massa, ajuste countTestCases e o badge no mesmo PR.
//
// Escape para falso positivo: se um ponto canônico mudar de formato de forma
// legítima, ajuste a expressão correspondente em CANONICAL neste arquivo, no
// mesmo PR que muda o documento, e cubra o formato novo em
// tests/check-docs-consistency.test.mjs. Não desative a verificação inteira.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

// Pontos canônicos: arquivo -> lista de verificações. Cada verificação recebe
// { version, minor, schema, backendTests, frontendTests } e devolve
// { label, pattern, expected } onde pattern deve casar no conteúdo.
const CANONICAL = [
  {
    file: "README.md",
    checks: ({ version, schema, backendTests, frontendTests }) => [
      {
        label: "título com a versão atual",
        pattern: new RegExp(`^# .*v${escapeRegExp(version)}\\s*$`, "m"),
        expected: `título H1 terminando em v${version}`,
      },
      {
        label: "badge de versão",
        pattern: new RegExp(`badge/version-${escapeRegExp(version)}-`),
        expected: `badge/version-${version}-...`,
      },
      {
        label: "badge de schema",
        pattern: new RegExp(`badge/schema-${schema}-`),
        expected: `badge/schema-${schema}-...`,
      },
      {
        label: "badge de testes",
        pattern: new RegExp(
          `badge/tests-${backendTests}%20backend%20%2B%20${frontendTests}%20frontend-`,
        ),
        expected:
          `badge/tests-${backendTests}%20backend%20%2B%20${frontendTests}%20frontend-... ` +
          `(contagem atual: ${backendTests} backend + ${frontendTests} frontend; ` +
          `atualize o badge do README para esses números)`,
      },
    ],
  },
  {
    file: "docs/INDICE.md",
    checks: ({ version, schema }) => [
      {
        label: "cabeçalho com release e schema atuais",
        pattern: new RegExp(
          `release \\*\\*${escapeRegExp(version)}\\*\\*; schema \\*\\*${schema}\\*\\*`,
        ),
        expected: `release **${version}**; schema **${schema}**`,
      },
    ],
  },
  {
    file: "roadmap.md",
    checks: ({ version, schema }) => [
      {
        label: "seção Estado atual com release e schema atuais",
        pattern: new RegExp(
          `## Estado atual[\\s\\S]{0,400}?Release atual \\*\\*${escapeRegExp(version)}\\*\\*, schema \\*\\*${schema}\\*\\*`,
        ),
        expected: `Release atual **${version}**, schema **${schema}** logo após "## Estado atual"`,
      },
    ],
  },
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Conta declarações de caso de teste num conteúdo: test(...)/it(...) no
// início de uma linha (com indentação opcional), incluindo variantes
// .skip/.todo/.only/.concurrent. describe(...) não é caso e não conta.
export function countTestCases(content) {
  const matches = content.match(
    /^[ \t]*(?:test|it)(?:\.(?:skip|todo|only|concurrent))?\s*\(/gm,
  );
  return matches ? matches.length : 0;
}

function countTestsInDir(base, dir, suffixes, { recursive = false } = {}) {
  const full = join(base, dir);
  if (!existsSync(full)) return null;
  let total = 0;
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (entry.isDirectory() && recursive) {
      total += countTestsInDir(base, join(dir, entry.name), suffixes, { recursive }) ?? 0;
      continue;
    }
    if (!entry.isFile()) continue;
    if (!suffixes.some((suffix) => entry.name.endsWith(suffix))) continue;
    total += countTestCases(readFileSync(join(full, entry.name), "utf8"));
  }
  return total;
}

export function runCheck({ root: base = root, log = console.log, error = console.error } = {}) {
  let failed = false;
  function problem(message) {
    error(`FALHA: ${message}`);
    failed = true;
  }
  function read(rel) {
    try {
      return readFileSync(resolve(base, rel), "utf8");
    } catch {
      problem(`${rel}: arquivo não encontrado ou ilegível; restaure o arquivo ou ajuste CANONICAL em scripts/check-docs-consistency.mjs`);
      return null;
    }
  }

  // Fontes verdadeiras: versão e schema.
  let version = null;
  const versions = [];
  for (const rel of ["package.json", "server/package.json"]) {
    const raw = read(rel);
    if (raw === null) continue;
    try {
      versions.push([rel, JSON.parse(raw).version]);
    } catch {
      problem(`${rel}: JSON inválido; corrija o manifesto`);
    }
  }
  if (versions.length === 2) {
    if (versions[0][1] !== versions[1][1])
      problem(
        `versão divergente entre manifestos: package.json=${versions[0][1]} e server/package.json=${versions[1][1]}; iguale as duas versões`,
      );
    else version = versions[0][1];
  }
  if (version !== null && !/^\d+\.\d+\.\d+$/.test(version)) {
    problem(`versão "${version}" fora do formato X.Y.Z; corrija os manifestos`);
    version = null;
  }

  let schema = null;
  const migrations = read("server/migrations.js");
  if (migrations !== null) {
    const declared = [...migrations.matchAll(/^[ \t]+version: (\d+),/gm)].map((m) =>
      Number(m[1]),
    );
    if (declared.length === 0)
      problem("server/migrations.js: nenhuma migração declarada encontrada; verifique o formato das migrações");
    else schema = Math.max(...declared);
  }

  const backendTests = countTestsInDir(base, "tests", [".test.mjs"]);
  const frontendTests = countTestsInDir(
    base,
    "src",
    [".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"],
    { recursive: true },
  );
  if (backendTests === null) problem("tests/: diretório de testes do backend não encontrado");
  if (frontendTests === null) problem("src/: diretório do frontend não encontrado");

  if (version !== null && schema !== null && backendTests !== null && frontendTests !== null) {
    const minor = version.split(".").slice(0, 2).join(".");
    const facts = { version, minor, schema, backendTests, frontendTests };
    log(
      `Fontes verdadeiras: versão ${version}, schema ${schema}, testes declarados ${backendTests} backend + ${frontendTests} frontend`,
    );

    for (const { file, checks } of CANONICAL) {
      const content = read(file);
      if (content === null) continue;
      for (const check of checks(facts)) {
        if (!check.pattern.test(content))
          problem(
            `${file}: ${check.label} divergente; esperado ${check.expected}. ` +
              `Atualize o documento ou, se o formato mudou de propósito, ajuste CANONICAL em scripts/check-docs-consistency.mjs`,
          );
      }
    }

    // SECURITY.md: exatamente a linha atual suportada (decisão D1).
    const security = read("SECURITY.md");
    if (security !== null) {
      const supported = [...security.matchAll(/^\|\s*(\d+\.\d+)\.x\s*\|\s*✅/gm)].map(
        (m) => m[1],
      );
      if (supported.length !== 1 || supported[0] !== minor)
        problem(
          `SECURITY.md: tabela de versões suportadas divergente; esperado somente "| ${minor}.x | ✅ ..." ` +
            `(encontrado: ${supported.length ? supported.map((s) => `${s}.x`).join(", ") : "nenhuma linha suportada"}). ` +
            `Atualize a tabela para a linha atual ${minor}.x`,
        );
    }
  }

  // Item 0.5: toda Action externa fixada por SHA completo de 40 caracteres.
  const workflowsDir = join(base, ".github/workflows");
  if (!existsSync(workflowsDir)) {
    problem(".github/workflows/: diretório de workflows não encontrado");
  } else {
    for (const entry of readdirSync(workflowsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) continue;
      const rel = `.github/workflows/${entry.name}`;
      const content = readFileSync(join(workflowsDir, entry.name), "utf8");
      for (const match of content.matchAll(/^[ \t]*-?[ \t]*uses:[ \t]*([^\s#]+)/gm)) {
        const ref = match[1].replace(/^["']|["']$/g, "");
        if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
        if (!/@[0-9a-f]{40}$/.test(ref))
          problem(
            `${rel}: Action "${ref}" não está fixada por SHA completo de 40 caracteres; ` +
              `use o formato owner/repo@<sha-de-40> # vX.Y.Z (Dependabot atualiza o SHA)`,
          );
      }
    }
  }

  if (!failed) log("Documentação canônica consistente com versão, schema, testes e Actions.");
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runCheck();
