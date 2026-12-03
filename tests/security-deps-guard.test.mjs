import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, runGuard } from "../scripts/security-deps-guard.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "deps-guard-"));
  mkdirSync(join(root, "server"));
  const manifest = { name: "fixture", version: "1.0.0", dependencies: { sample: "^1.0.0" } };
  for (const dir of ["", "server"]) {
    writeFileSync(join(root, dir, "package.json"), JSON.stringify(manifest));
    writeFileSync(
      join(root, dir, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": manifest, "node_modules/sample": { version: "1.0.0" } },
      }),
    );
  }
  return root;
}
function execute(
  root,
  { network = false, updates = { sample: { wanted: "1.2.0", latest: "2.0.0" } } } = {},
) {
  const lines = [];
  const commands = [];
  const runner = (command, args, cwd) => {
    commands.push({ command, args, cwd });
    if (command === "git") return { status: 0, stdout: "package.json\0" };
    if (args[0] === "audit")
      return network
        ? { status: 1, stdout: JSON.stringify({ error: { code: "ENOTFOUND" } }) }
        : {
            status: 0,
            stdout: JSON.stringify({
              metadata: {
                vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 },
              },
            }),
          };
    return { status: 1, stdout: JSON.stringify(updates) };
  };
  const status = runGuard({
    root,
    execute: runner,
    log: (s) => lines.push(s),
    error: (s) => lines.push(s),
  });
  return { status, output: lines.join("\n"), commands };
}
test("Windows invoca npm-cli.js com Node e argv, sem shell; falhas propagam", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  const cli = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
  const args = ["audit", "--json", "literal & echo nao-executar"];
  let observed;
  const result = run("npm", args, "C:\\projeto", {
    platform: "win32",
    execPath: node,
    environment: { npm_execpath: cli },
    exists: (path) => path === cli,
    spawn: (command, argv, options) => {
      observed = { command, argv, options };
      return { status: 7, stdout: "" };
    },
  });
  assert.equal(result.status, 7);
  assert.equal(observed.command, node);
  assert.deepEqual(observed.argv, [cli, ...args]);
  assert.equal(observed.options.shell, false);
  const fallback = run("npm", args, "C:\\projeto", {
    platform: "win32",
    execPath: node,
    environment: {},
    exists: (path) => path === cli,
    spawn: (command, argv) => ({ status: 0, command, argv }),
  });
  assert.equal(fallback.command, node);
  assert.deepEqual(fallback.argv, [cli, ...args]);
  const missing = run("npm", args, "C:\\projeto", {
    platform: "win32",
    execPath: node,
    environment: {},
    exists: () => false,
    spawn: () => {
      throw new Error("não executar");
    },
  });
  assert.equal(missing.error.code, "NPM_CLI_NOT_FOUND");
});
test("classifica upgrade e audita ambos os projetos", () => {
  const root = fixture();
  try {
    const r = execute(root);
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /lock=1\.0\.0 permitida=1\.2\.0 latest=2\.0\.0 classe=major/);
    assert.equal(r.commands.filter((c) => c.args[0] === "audit").length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("falha fechada em erro de registro e divergência de lock", () => {
  const root = fixture();
  try {
    writeFileSync(join(root, "server/package-lock.json"), "{}");
    const r = execute(root, { network: true });
    assert.equal(r.status, 1);
    assert.match(r.output, /rede\/registro/);
    assert.match(r.output, /manifesto\/lock inválido/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("detecção de segredo não revela o valor", () => {
  const root = fixture();
  const secret = "ghp_" + "A".repeat(36);
  try {
    const file = join(root, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    manifest.example = secret;
    writeFileSync(file, JSON.stringify(manifest));
    const r = execute(root);
    assert.equal(r.status, 1);
    assert.match(r.output, /possível segredo/);
    assert.equal(r.output.includes(secret), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("saída npm maliciosa não injeta controles nem segredos", () => {
  const root = fixture();
  const secret = "ghp_" + "B".repeat(36);
  try {
    const r = execute(root, {
      updates: {
        sample: { wanted: secret, latest: `1.2.3\n::error::${secret}\u001b[31m` },
        [`evil\n${secret}`]: { latest: secret },
      },
    });
    assert.equal(r.status, 1);
    assert.equal(r.output.includes(secret), false);
    assert.equal(r.output.includes("\u001b"), false);
    assert.equal(r.output.includes("::error::"), false);
    assert.match(r.output, /permitida=\? latest=\? classe=indeterminado/);
    assert.match(r.output, /entrada inválida/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
