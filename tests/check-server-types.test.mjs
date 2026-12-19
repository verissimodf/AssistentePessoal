// Trava de tipos do backend (Fase 1, item 1.1): os módulos com `// @ts-check`
// (server/jsconfig.json) não podem regredir. Roda na suíte do backend para o CI
// falhar em erro de tipo sem editar .github/workflows/*.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findTsc, runTypeCheck } from "../scripts/check-server-types.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("módulos verificados têm @ts-check e estão no jsconfig", () => {
  const config = JSON.parse(readFileSync(join(ROOT, "server", "jsconfig.json"), "utf8"));
  const checked = config.include.filter((f) => f !== "types.js");
  assert.ok(checked.length >= 8, "cobertura mínima do Pacote A");
  for (const file of checked) {
    const src = readFileSync(join(ROOT, "server", file), "utf8");
    assert.ok(
      src.startsWith("// @ts-check"),
      `${file} está no jsconfig mas perdeu o // @ts-check`,
    );
  }
});

test("tsc não encontra erro de tipo nos módulos verificados", (t) => {
  if (!findTsc(ROOT)) {
    // Ambiente só-backend sem as devDependencies da raiz: o CI instala (npm ci na
    // raiz) e lá a trava vale. Skip condicional registrado em docs/INVENTARIO-SKIPS.md.
    t.skip("typescript não instalado (rode npm ci na raiz)");
    return;
  }
  const { status, output } = runTypeCheck(ROOT);
  assert.equal(status, 0, `erros de tipo no backend:\n${output}`);
});
