import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  statSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { ensureMasterKey } from "../server/secret-crypto.js";

test("fsync failure blocks initialization and preserves a private candidate", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-key-fsync-"));
  const env = { ...process.env, JARVIS_DATA_DIR: dir };
  delete env.JARVIS_MASTER_KEY;
  try {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const original = fs.fsyncSync;
      fs.fsyncSync = (fd) => { if (fs.fstatSync(fd).isFile()) throw new Error('injected'); return original(fd); };
      syncBuiltinESMExports();
      const { ensureMasterKey } = await import('./server/secret-crypto.js');
      try { ensureMasterKey(); process.exitCode = 2; } catch (e) { if (e.message !== 'master_key_unavailable') process.exitCode = 3; }
    `,
      ],
      { cwd: process.cwd(), env, encoding: "utf8" },
    );
    assert.equal(child.signal, null);
    assert.equal(child.status, 0, child.stderr);
    assert.equal(existsSync(join(dir, "master.key")), false);
    assert.equal(existsSync(join(dir, ".master-key-lock")), true);
    const candidates = readdirSync(join(dir, "gigabrain")).filter((name) =>
      name.startsWith(".master-key-"),
    );
    assert.equal(candidates.length, 1);
    if (process.platform !== "win32")
      assert.equal(statSync(join(dir, "gigabrain", candidates[0])).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SIGKILL during initialization retains the lock and candidate without publishing a key", () => {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "jarvis-key-killed-"));
  const env = { ...process.env, JARVIS_DATA_DIR: dir };
  delete env.JARVIS_MASTER_KEY;
  try {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const original = fs.fsyncSync;
      fs.fsyncSync = (fd) => { original(fd); if (fs.fstatSync(fd).isFile()) process.kill(process.pid, 'SIGKILL'); };
      syncBuiltinESMExports();
      const { ensureMasterKey } = await import('./server/secret-crypto.js');
      ensureMasterKey();
    `,
      ],
      { cwd: process.cwd(), env, encoding: "utf8" },
    );
    assert.equal(child.signal, "SIGKILL");
    assert.equal(child.status, null);
    assert.equal(existsSync(join(dir, ".master-key-lock")), true);
    assert.equal(existsSync(join(dir, "master.key")), false);
    const candidates = readdirSync(join(dir, "gigabrain")).filter((name) =>
      name.startsWith(".master-key-"),
    );
    assert.equal(candidates.length, 1);
    assert.equal(statSync(join(dir, "gigabrain", candidates[0])).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("orphaned key candidate is preserved and prevents replacement after interrupted initialization", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-key-interruption-"));
  const candidate = join(dir, "gigabrain", `.master-key-${"a".repeat(32)}`);
  try {
    mkdirSync(join(dir, "gigabrain"));
    writeFileSync(candidate, "synthetic-recoverable-candidate", { mode: 0o600 });
    assert.throws(
      () => ensureMasterKey({ dataDir: dir }),
      /master_key_missing|master_key_unavailable/,
    );
    assert.equal(readFileSync(candidate, "utf8"), "synthetic-recoverable-candidate");
    assert.equal(existsSync(join(dir, "master.key")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
