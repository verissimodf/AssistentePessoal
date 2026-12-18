// Fase 0, itens 0.4 (paridade npm+bun) e 0.3 (sem template MCP direto).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck, satisfies, parseJsonc } from "../scripts/check-lockfile-parity.mjs";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function fixture({ bunSpecs, bunResolved, npmVersion = "1.0.0" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "lock-parity-"));
  const manifest = {
    name: "app",
    version: "1.0.0",
    dependencies: { alpha: "^1.2.0", beta: "2.0.0" },
    devDependencies: { gamma: "^3.0.0" },
    overrides: { beta: "2.0.0" },
  };
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      name: "app",
      version: npmVersion,
      lockfileVersion: 3,
      packages: {
        "": {
          name: "app",
          version: npmVersion,
          dependencies: manifest.dependencies,
          devDependencies: manifest.devDependencies,
        },
        "node_modules/alpha": { version: "1.4.0" },
        "node_modules/beta": { version: "2.0.0" },
        "node_modules/gamma": { version: "3.1.0" },
      },
    }),
  );
  const specs = bunSpecs ?? manifest;
  const resolved = bunResolved ?? { alpha: "1.5.0", beta: "2.0.0", gamma: "3.1.0" };
  const packages = Object.fromEntries(
    Object.entries(resolved).map(([name, version]) => [name, [`${name}@${version}`, "", {}, ""]]),
  );
  writeFileSync(
    join(root, "bun.lock"),
    JSON.stringify({
      lockfileVersion: 2,
      workspaces: {
        "": {
          name: "app",
          dependencies: specs.dependencies,
          devDependencies: specs.devDependencies,
        },
      },
      packages,
      overrides: { beta: "2.0.0" },
    }).replace(/}$/, ",}"),
  );
  writeFileSync(join(root, "bunfig.toml"), "[install]\nminimumReleaseAge = 86400\n");
  mkdirSync(join(root, "server"));
  const serverManifest = { name: "srv", version: "1.0.0", dependencies: { delta: "^1.0.0" } };
  writeFileSync(join(root, "server/package.json"), JSON.stringify(serverManifest));
  writeFileSync(
    join(root, "server/package-lock.json"),
    JSON.stringify({
      name: "srv",
      version: "1.0.0",
      lockfileVersion: 3,
      packages: {
        "": { name: "srv", version: "1.0.0", dependencies: serverManifest.dependencies },
        "node_modules/delta": { version: "1.2.0" },
      },
    }),
  );
  return root;
}

function run(root) {
  const errors = [];
  const ok = runCheck({ root, log: () => {}, error: (line) => errors.push(line) });
  return { ok, errors };
}

test("satisfies cobre exato, ^, ~ e >= nos formatos do repo", () => {
  assert.equal(satisfies("2.0.0", "2.0.0"), true);
  assert.equal(satisfies("2.0.0", "2.0.1"), false);
  assert.equal(satisfies("^1.2.0", "1.9.9"), true);
  assert.equal(satisfies("^1.2.0", "2.0.0"), false);
  assert.equal(satisfies("^0.23.7", "0.23.9"), true);
  assert.equal(satisfies("^0.23.7", "0.24.0"), false);
  assert.equal(satisfies("~1.2.0", "1.2.9"), true);
  assert.equal(satisfies("~1.2.0", "1.3.0"), false);
  assert.equal(satisfies(">=26.0.0", "26.1.0"), true);
});

test("parseJsonc aceita vírgulas finais do bun.lock", () => {
  assert.deepEqual(parseJsonc('{"a":[1,2,],}'), { a: [1, 2] });
});

test("locks em paridade passam, mesmo com versão resolvida diferente dentro do range", () => {
  const { ok, errors } = run(fixture());
  assert.equal(ok, true, errors.join("\n"));
});

test("bun.lock defasado (spec divergente do manifesto) falha", () => {
  const root = fixture({
    bunSpecs: {
      dependencies: { alpha: "^1.0.0", beta: "2.0.0" },
      devDependencies: { gamma: "^3.0.0" },
    },
  });
  const { ok, errors } = run(root);
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /bun\.lock: dependencies divergem.*alpha/);
});

test("versão resolvida fora do range falha", () => {
  const root = fixture({ bunResolved: { alpha: "2.0.0", beta: "2.0.0", gamma: "3.1.0" } });
  const { ok, errors } = run(root);
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /alpha resolve 2\.0\.0, fora do spec/);
});

test("spec exato resolvendo diferente entre npm e bun falha", () => {
  const root = fixture({ bunResolved: { alpha: "1.5.0", beta: "2.0.1", gamma: "3.1.0" } });
  const { ok, errors } = run(root);
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /beta tem spec exato/);
});

test("package-lock com version divergente do manifesto falha", () => {
  const { ok, errors } = run(fixture({ npmVersion: "0.9.0" }));
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /package-lock\.json: name\/version/);
});

test("repositório real está em paridade npm+bun", () => {
  const { ok, errors } = run(repoRoot);
  assert.equal(ok, true, errors.join("\n"));
});

test("item 0.3: sem template MCP direto e configs locais no .gitignore", () => {
  assert.equal(existsSync(join(repoRoot, ".mcp.json.example")), false);
  assert.equal(existsSync(join(repoRoot, "opencode.json.example")), false);
  const gitignore = readFileSync(join(repoRoot, ".gitignore"), "utf8");
  assert.match(gitignore, /^\.mcp\.json$/m);
  assert.match(gitignore, /^opencode\.json$/m);
});
