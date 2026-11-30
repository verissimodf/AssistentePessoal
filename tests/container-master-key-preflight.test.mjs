import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

test("entrypoint valida a chave antes de qualquer bootstrap persistente", () => {
  const temp = mkdtempSync(join(tmpdir(), "entrypoint-preflight-"));
  try {
    const bin = join(temp, "bin");
    mkdirSync(bin);
    // O entrypoint real usa /app na imagem; redireciona apenas esse cd para o checkout isolado.
    const bashEnv = join(temp, "bash-env");
    writeFileSync(
      bashEnv,
      'cd() { if [ "$1" = /app ]; then builtin cd "$TEST_ROOT"; else builtin cd "$@"; fi; }\n',
    );
    writeFileSync(
      join(bin, "gigabrain-codex-setup"),
      '#!/bin/sh\ntouch "$JARVIS_DATA_DIR/gigabrain/called"\n',
      { mode: 0o755 },
    );
    function run(dir, extra = {}) {
      const env = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BASH_ENV: bashEnv,
        TEST_ROOT: root,
        JARVIS_DATA_DIR: dir,
        JARVIS_BIND_IP: "0.0.0.0",
        ...extra,
      };
      if (!Object.hasOwn(extra, "JARVIS_MASTER_KEY")) delete env.JARVIS_MASTER_KEY;
      return spawnSync("bash", [join(root, "scripts/container-entrypoint.sh")], {
        env,
        encoding: "utf8",
      });
    }
    for (const scenario of ["missing", "invalid"]) {
      const dir = join(temp, scenario);
      mkdirSync(dir);
      writeFileSync(join(dir, "jarvis.db"), "synthetic database");
      if (scenario === "invalid") writeFileSync(join(dir, "master.key"), "invalid");
      const before = Object.fromEntries(
        readdirSync(dir).map((name) => [name, readFileSync(join(dir, name))]),
      );
      const result = run(dir);
      assert.equal(result.signal, null);
      assert.equal(typeof result.status, "number");
      assert.notEqual(result.status, 0);
      assert.match(
        result.stderr,
        scenario === "missing" ? /master_key_missing/ : /master_key_invalid/,
      );
      assert.deepEqual(readdirSync(dir).sort(), Object.keys(before).sort());
      for (const [name, content] of Object.entries(before))
        assert.deepEqual(readFileSync(join(dir, name)), content);
    }
    for (const scenario of ["fresh", "valid", "env"]) {
      const dir = join(temp, scenario);
      mkdirSync(dir);
      if (scenario !== "fresh") writeFileSync(join(dir, "jarvis.db"), "synthetic database");
      if (scenario === "valid") writeFileSync(join(dir, "master.key"), "a".repeat(64));
      const result = run(dir, scenario === "env" ? { JARVIS_MASTER_KEY: "test-key" } : {});
      assert.equal(result.signal, null);
      assert.equal(typeof result.status, "number");
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /endereço de bind inválido/);
      assert.ok(existsSync(join(dir, "gigabrain", "called")));
      if (scenario !== "valid")
        assert.ok(!existsSync(join(dir, "master.key")), "preflight não cria chave");
      if (scenario !== "fresh")
        assert.equal(readFileSync(join(dir, "jarvis.db"), "utf8"), "synthetic database");
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
