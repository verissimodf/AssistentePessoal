import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function boot(dir) {
  const env = { ...process.env, JARVIS_DATA_DIR: dir };
  delete env.JARVIS_MASTER_KEY;
  return spawnSync(
    process.execPath,
    ["--input-type=module", "-e", "await import('./server/db.js')"],
    { cwd: process.cwd(), env, encoding: "utf8" },
  );
}

test("fresh boot accepts the actual entrypoint's Gigabrain directory and empty voices", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-boot-"));
  try {
    mkdirSync(join(dir, "gigabrain"));
    writeFileSync(join(dir, "gigabrain", "config.json"), "{}");
    mkdirSync(join(dir, "voices"));
    const child = boot(dir);
    assert.equal(child.status, 0, child.stderr);
    assert.ok(existsSync(join(dir, "master.key")));
    assert.ok(existsSync(join(dir, "jarvis.db")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing key refuses before SQLite touches an existing database", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-boot-"));
  try {
    const path = join(dir, "jarvis.db");
    const setup = boot(dir);
    assert.equal(setup.status, 0, setup.stderr);
    rmSync(join(dir, "master.key"));
    const original = readFileSync(path);
    const before = readdirSync(dir);
    const child = boot(dir);
    assert.equal(child.signal, null);
    assert.equal(typeof child.status, "number");
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /master_key_missing/);
    assert.deepEqual(readFileSync(path), original);
    assert.deepEqual(readdirSync(dir), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unknown data and SQLite sidecars prevent replacement keys", () => {
  for (const name of ["jarvis.db-wal", "backup.db"]) {
    const dir = mkdtempSync(join(tmpdir(), "jarvis-boot-"));
    try {
      writeFileSync(join(dir, name), "synthetic");
      const child = boot(dir);
      assert.equal(child.signal, null);
      assert.equal(typeof child.status, "number");
      assert.notEqual(child.status, 0);
      assert.match(child.stderr, /master_key_missing/);
      assert.deepEqual(readdirSync(dir), [name]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
