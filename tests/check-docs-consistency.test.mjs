import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { countTestCases, runCheck } from "../scripts/check-docs-consistency.mjs";

// Fixture mínima e consistente: versão 2.3.4, schema 7, 3 testes backend
// (um deles .skip) e 2 frontend. Cada teste quebra um ponto por vez.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "docs-consistency-"));
  const write = (rel, content) => {
    mkdirSync(join(root, dirname(rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  };
  write("package.json", JSON.stringify({ name: "fixture", version: "2.3.4" }));
  write("server/package.json", JSON.stringify({ name: "fixture-server", version: "2.3.4" }));
  write(
    "server/migrations.js",
    "export const MIGRATIONS = [\n  {\n    version: 6,\n  },\n  {\n    version: 7,\n  },\n];\n",
  );
  write(
    "README.md",
    [
      "# Fixture — v2.3.4",
      "",
      "[![Version](https://img.shields.io/badge/version-2.3.4-blue.svg)](package.json)",
      "[![Test Suite](https://img.shields.io/badge/tests-3%20backend%20%2B%202%20frontend-success.svg)](tests/)",
      "[![Schema](https://img.shields.io/badge/schema-7-informational.svg)](server/migrations.js)",
      "",
      "Histórico datado: a release 1.0.0 tinha schema 2.",
      "",
    ].join("\n"),
  );
  write(
    "SECURITY.md",
    [
      "# Política de Segurança",
      "",
      "| Versão | Suportada |",
      "| ------ | --------- |",
      "| 2.3.x  | ✅ Sim     |",
      "| < 2.3  | ❌ Não     |",
      "",
    ].join("\n"),
  );
  write("docs/INDICE.md", "# Índice\n\nAtualizado (release **2.3.4**; schema **7**).\n");
  write(
    "roadmap.md",
    "# Roadmap\n\n## Estado atual (01/01/2027)\n\nRelease atual **2.3.4**, schema **7**.\n\n## Histórico\n\nRelease 1.0.0, schema 2.\n",
  );
  write(
    ".github/workflows/ci.yml",
    [
      "name: CI",
      "jobs:",
      "  testes:",
      "    steps:",
      "      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
      "      - uses: ./local-action",
      "",
    ].join("\n"),
  );
  write(
    "tests/exemplo.test.mjs",
    'test("um", () => {});\ntest("dois", () => {});\ntest.skip("três", () => {});\n',
  );
  write(
    "src/test/exemplo.test.tsx",
    'it("um", () => {});\ndescribe("grupo", () => {\n  it("dois", () => {});\n});\n',
  );
  return { root, write };
}

function execute(root) {
  const lines = [];
  const status = runCheck({
    root,
    log: (s) => lines.push(s),
    error: (s) => lines.push(s),
  });
  return { status, output: lines.join("\n") };
}

function withFixture(fn) {
  const { root, write } = fixture();
  try {
    fn(root, write);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("contagem estática conta declarações e ignora describe", () => {
  assert.equal(countTestCases('test("a", () => {});\n  it.skip("b", () => {});\n'), 2);
  assert.equal(countTestCases('describe("g", () => {\n  test("a", () => {});\n});\n'), 1);
  assert.equal(countTestCases('const x = "test( dentro de string";\n'), 0);
});

test("fixture consistente passa", () => {
  withFixture((root) => {
    const r = execute(root);
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /versão 2\.3\.4, schema 7, testes declarados 3 backend \+ 2 frontend/);
  });
});

test("falha em divergência de versão entre manifestos e documentos", () => {
  withFixture((root, write) => {
    write("server/package.json", JSON.stringify({ name: "fixture-server", version: "2.3.5" }));
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(r.output, /versão divergente entre manifestos/);
  });
  withFixture((root, write) => {
    write(
      "README.md",
      "# Fixture — v2.3.3\n\n[![Version](https://img.shields.io/badge/version-2.3.3-blue.svg)](package.json)\n" +
        "[![Test Suite](https://img.shields.io/badge/tests-3%20backend%20%2B%202%20frontend-success.svg)](tests/)\n" +
        "[![Schema](https://img.shields.io/badge/schema-7-informational.svg)](server/migrations.js)\n",
    );
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(r.output, /README\.md: título com a versão atual divergente; esperado .*v2\.3\.4/);
    assert.match(r.output, /README\.md: badge de versão divergente/);
  });
});

test("falha em divergência de schema", () => {
  withFixture((root, write) => {
    write("docs/INDICE.md", "# Índice\n\nAtualizado (release **2.3.4**; schema **6**).\n");
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(
      r.output,
      /docs\/INDICE\.md: cabeçalho .* divergente; esperado release \*\*2\.3\.4\*\*; schema \*\*7\*\*/,
    );
  });
});

test("falha em versão suportada divergente no SECURITY", () => {
  withFixture((root, write) => {
    write(
      "SECURITY.md",
      "# Política\n\n| Versão | Suportada |\n| ------ | --------- |\n| 2.2.x  | ✅ Sim     |\n| 2.3.x  | ✅ Sim     |\n",
    );
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(
      r.output,
      /SECURITY\.md: tabela de versões suportadas divergente; esperado somente "\| 2\.3\.x/,
    );
  });
});

test("falha em badge de testes divergente e diz o número esperado", () => {
  withFixture((root, write) => {
    write("tests/extra.test.mjs", 'test("quatro", () => {});\n');
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(r.output, /badge de testes divergente/);
    assert.match(r.output, /contagem atual: 4 backend \+ 2 frontend/);
  });
});

test("falha em Action sem SHA completo", () => {
  withFixture((root, write) => {
    write(
      ".github/workflows/ci.yml",
      "name: CI\njobs:\n  testes:\n    steps:\n      - uses: actions/checkout@v7\n",
    );
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(r.output, /Action "actions\/checkout@v7" não está fixada por SHA completo/);
  });
});

test("repositório real está consistente", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const r = execute(root);
  assert.equal(r.status, 0, r.output);
});
