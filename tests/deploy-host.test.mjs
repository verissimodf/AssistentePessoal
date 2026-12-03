import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const SCRIPT_SRC = join(REPO_ROOT, "scripts", "deploy-host.sh");

function runGit(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

describe("scripts/deploy-host.sh", () => {
  const dirs = [];
  after(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  function setupFixture() {
    const base = mkdtempSync(join(tmpdir(), "deploy-host-test-"));
    dirs.push(base);
    const remoteDir = join(base, "remote.git");
    const workDir = join(base, "work");

    runGit(base, ["init", "--bare", remoteDir]);
    runGit(base, ["clone", remoteDir, workDir]);

    mkdirSync(join(workDir, "scripts"), { recursive: true });
    mkdirSync(join(workDir, "server"), { recursive: true });
    cpSync(SCRIPT_SRC, join(workDir, "scripts", "deploy-host.sh"));
    writeFileSync(join(workDir, "package.json"), JSON.stringify({ version: "1.14.0" }, null, 2));
    writeFileSync(
      join(workDir, "server", "migrations.js"),
      "export const MIGRATIONS = [{ version: 42 }];\n",
    );
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "v1.14.0"]);
    runGit(workDir, ["tag", "-a", "v1.14.0", "-m", "v1.14.0"]);

    // Tag de arquivo que deve ser ignorada
    runGit(workDir, ["tag", "archive/old-branch"]);

    // Commit da v1.15.0 estável
    writeFileSync(join(workDir, "package.json"), JSON.stringify({ version: "1.15.0" }, null, 2));
    writeFileSync(
      join(workDir, "server", "migrations.js"),
      "export const MIGRATIONS = [{ version: 44 }];\n",
    );
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "v1.15.0"]);
    runGit(workDir, ["tag", "-a", "v1.15.0", "-m", "v1.15.0"]);

    // Pre-release mais alta que deve ser ignorada por padrão
    writeFileSync(
      join(workDir, "package.json"),
      JSON.stringify({ version: "1.16.0-rc.1" }, null, 2),
    );
    runGit(workDir, ["add", "."]);
    runGit(workDir, ["commit", "-m", "v1.16.0-rc.1"]);
    runGit(workDir, ["tag", "-a", "v1.16.0-rc.1", "-m", "rc"]);

    runGit(workDir, ["push", "--all", "origin"]);
    runGit(workDir, ["push", "--tags", "origin"]);

    return { workDir, remoteDir };
  }

  it("passa na verificação de sintaxe bash -n", () => {
    const res = spawnSync("bash", ["-n", SCRIPT_SRC], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
  });

  it("--check seleciona a maior tag SemVer estável (ignora pre-release e archive/*) e detecta atualização", () => {
    const { workDir } = setupFixture();
    runGit(workDir, ["checkout", "--detach", "v1.14.0"]);

    const res = spawnSync("bash", [join(workDir, "scripts", "deploy-host.sh"), "--check"], {
      cwd: workDir,
      encoding: "utf8",
      env: { ...process.env, DEPLOY_CONTAINER: "nonexistent-container-for-test" },
    });

    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Alvo estável: tag=v1\.15\.0/);
    assert.match(res.stdout, /Atualização estável disponível:.*-> v1\.15\.0/);
  });

  it("--check informa que já está atualizado quando HEAD está na última tag estável", () => {
    const { workDir } = setupFixture();
    runGit(workDir, ["checkout", "--detach", "v1.15.0"]);

    const res = spawnSync("bash", [join(workDir, "scripts", "deploy-host.sh"), "--check"], {
      cwd: workDir,
      encoding: "utf8",
      env: { ...process.env, DEPLOY_CONTAINER: "nonexistent-container-for-test" },
    });

    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Nenhuma atualização pendente.*v1\.15\.0/);
  });

  it("rejeita --tag com pre-release ou formato inválido", () => {
    const { workDir } = setupFixture();

    const res = spawnSync(
      "bash",
      [join(workDir, "scripts", "deploy-host.sh"), "--check", "--tag", "v1.16.0-rc.1"],
      {
        cwd: workDir,
        encoding: "utf8",
      },
    );

    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /não é uma versão estável SemVer/);
  });
});
