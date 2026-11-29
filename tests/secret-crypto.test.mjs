import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const dataDir = mkdtempSync(join(tmpdir(), "jarvis-secret-crypto-"));
process.env.JARVIS_DATA_DIR = dataDir;
process.env.JARVIS_NO_LISTEN = "1";
delete process.env.JARVIS_MASTER_KEY;

const { encrypt, decrypt } = await import("../server/settings.js");
const { ensureMasterKey } = await import("../server/secret-crypto.js");

function assertPrivateKeyMode(path) {
  // Windows ACLs are not represented as POSIX mode bits by Node; Linux CI checks 0600 exactly.
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
}

test("concurrent processes publish one complete key and report only one creation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-key-race-"));
  const script = `
    import { ensureMasterKey, encrypt } from './server/secret-crypto.js';
    process.send('ready');
    process.on('message', () => {
      try { process.send({ status: ensureMasterKey(), cipher: encrypt('race sentinel') }); process.disconnect(); }
      catch (error) { console.error(error.message); process.exit(1); }
    });`;
  const env = { ...process.env, JARVIS_DATA_DIR: dir };
  delete env.JARVIS_MASTER_KEY;
  const children = Array.from({ length: 16 }, () =>
    spawn(process.execPath, ["--input-type=module", "-e", script], {
      cwd: process.cwd(),
      env,
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    }),
  );
  const results = children.map(
    (child) =>
      new Promise((resolve, reject) => {
        let result,
          stderr = "";
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
        });
        child.on("error", reject);
        child.on("message", (message) => {
          if (message === "ready") {
            if (++ready === children.length) children.forEach((c) => c.send("go"));
          } else result = message;
        });
        child.on("exit", (code, signal) => {
          if (code !== 0 || signal || !result)
            reject(new Error(`child exit ${code} signal ${signal}: ${stderr}`));
          else resolve(result);
        });
      }),
  );
  let ready = 0;
  const all = await Promise.all(results);
  assert.equal(all.filter((result) => result.status === "created").length, 1);
  for (const result of all) assert.equal(decrypt(result.cipher, { dataDir: dir }), "race sentinel");
  assertPrivateKeyMode(join(dir, "master.key"));
});

test("encrypt refuses to create a replacement key when createKey is false", () => {
  const missingDir = mkdtempSync(join(tmpdir(), "jarvis-no-key-"));
  assert.throws(
    () => encrypt("pending payload", { dataDir: missingDir, createKey: false }),
    /master_key_missing/,
  );
  assert.equal(statSync(missingDir).isDirectory(), true);
});

test("settings still creates the local master key during normal service initialization", () => {
  assertPrivateKeyMode(join(dataDir, "master.key"));
});

test("encrypt rejects a malformed existing master key", () => {
  const malformedDir = mkdtempSync(join(tmpdir(), "jarvis-bad-key-"));
  writeFileSync(join(malformedDir, "master.key"), "not-a-256-bit-hex-key\n", { mode: 0o600 });
  assert.throws(
    () => encrypt("pending payload", { dataDir: malformedDir, createKey: false }),
    /master_key_invalid/,
  );
});

test("new data-directory keys retain AES-GCM round-trip and private file mode", () => {
  const isolatedDir = mkdtempSync(join(tmpdir(), "jarvis-new-key-"));
  const plaintext = "FORM_SECRET_SENTINEL: texto de formulário";
  assert.throws(() => encrypt(plaintext, { dataDir: isolatedDir }), /master_key_missing/);
  assert.equal(existsSync(join(isolatedDir, "master.key")), false);
  assert.equal(ensureMasterKey({ dataDir: isolatedDir }), "created");
  const ciphertext = encrypt(plaintext, { dataDir: isolatedDir });
  assert.notEqual(ciphertext, plaintext);
  assert.equal(decrypt(ciphertext, { dataDir: isolatedDir }), plaintext);
  assertPrivateKeyMode(join(isolatedDir, "master.key"));
  assert.equal(readFileSync(join(isolatedDir, "master.key"), "utf8").trim().length, 64);
});
