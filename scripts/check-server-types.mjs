// Verificação de tipos do backend (Fase 1, item 1.1): roda o tsc sobre os módulos
// com `// @ts-check` listados em server/jsconfig.json (JSDoc + checkJs incremental,
// sem TypeScript no runtime e sem build novo).
//
// Uso: node scripts/check-server-types.mjs   (ou: npm run typecheck:server)
// Saída: 0 = sem erros de tipo; 1 = erros de tipo (detalhe do tsc em seguida);
//        2 = typescript não encontrado (instale as dependências da raiz: npm ci).
// A trava automática é tests/check-server-types.test.mjs, na suíte do backend —
// assim o CI falha em erro de tipo sem precisar editar .github/workflows/*.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Localiza o binário do tsc: raiz primeiro (devDependency), depois server/. */
export function findTsc(root = ROOT) {
  const candidates = [
    join(root, "node_modules", "typescript", "bin", "tsc"),
    join(root, "server", "node_modules", "typescript", "bin", "tsc"),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

export function runTypeCheck(root = ROOT) {
  const tsc = findTsc(root);
  if (!tsc) return { status: 2, output: "" };
  const r = spawnSync(process.execPath, [tsc, "-p", join(root, "server", "jsconfig.json")], {
    cwd: root,
    encoding: "utf8",
  });
  return { status: r.status ?? 1, output: `${r.stdout || ""}${r.stderr || ""}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { status, output } = runTypeCheck();
  if (!findTsc(ROOT)) {
    console.error(
      "check-server-types: typescript não encontrado. Rode `npm ci` na raiz do repo " +
        "(typescript é devDependency) e tente de novo.",
    );
    process.exit(2);
  }
  if (status !== 0) {
    console.error("check-server-types: erros de tipo nos módulos verificados do backend:\n");
    console.error(output.trim());
    console.error(
      "\nCorrija com anotação JSDoc (ver server/types.js). Se o erro revelar bug real, " +
        "corrija o mínimo e destaque no PR — não esconda com @ts-ignore.",
    );
    process.exit(1);
  }
  console.log("check-server-types: OK (módulos @ts-check do backend sem erros de tipo)");
}
