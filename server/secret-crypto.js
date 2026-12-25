// Local AES-256-GCM helpers shared by settings and versioned data migrations.
// Kept independent from db.js so the database migration runner can use it without an import cycle.
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
  linkSync,
  unlinkSync,
  openSync,
  closeSync,
  fsyncSync,
  rmdirSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const defaultDataDir =
  process.env.JARVIS_DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");

// Only known, independent bootstrap artifacts can precede the application's first key.
// Everything else, including SQLite sidecars and backups, makes restoration ambiguous.
// Unknown content (or known names holding unexpected files) blocks key creation.
const FRESH_DIR_INDEPENDENT = new Set([
  "gigabrain", // inicializado pelo entrypoint antes da API
  "voices", // criado vazio pelo boot
  "bin", // artefatos de ferramentas locais (ex.: bin/rea de diagnóstico)
  "tutorials", // volume do media worker
  "studio", // volume do media worker
  "whisper-models", // volume do sidecar STT
  "films", // volume do media worker (OpenFilm)
  "computer-use", // volume do sidecar computer-use
]);
function isFreshDataDir(dataDir, ignoreInitializerLock = false, ownCandidate = null) {
  let entries;
  try {
    entries = readdirSync(dataDir);
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
  return entries.every((name) => {
    if (ignoreInitializerLock && name === ".master-key-lock") return true;
    if (!FRESH_DIR_INDEPENDENT.has(name)) return false;
    const path = join(dataDir, name);
    if (!lstatSync(path).isDirectory()) return false;
    if (name === "gigabrain")
      return !readdirSync(path).some(
        (entry) => entry.startsWith(".master-key-") && entry !== ownCandidate,
      );
    return readdirSync(path).length === 0;
  });
}

// A crashed initializer leaves its lock and candidate in place for manual recovery.
// Never infer that a lock is stale from a PID or timeout.
function waitForKeyInitializer(dataDir) {
  const lock = join(dataDir, ".master-key-lock");
  const end = Date.now() + 5000;
  while (existsSync(lock)) {
    if (Date.now() >= end) throw new Error("master_key_unavailable");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

function syncDirectory(path) {
  // Windows/NTFS does not support opening directories with O_RDONLY + fsync.
  if (process.platform === "win32") return;
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Derives a 32-byte AES-256 key from `JARVIS_MASTER_KEY`:
 * - `hex:<64-hex>` or raw `<64-hex>` decodes directly as 32 bytes (identical to `data/master.key`),
 *   so moving a generated `master.key` into `JARVIS_MASTER_KEY` decrypts existing secrets seamlessly.
 * - Any other non-empty passphrase falls back to SHA-256 for backward compatibility.
 */
function decodeConfiguredMasterKey(configured) {
  const trimmed = String(configured).trim();
  if (/^hex:[a-f0-9]{64}$/i.test(trimmed)) return Buffer.from(trimmed.slice(4), "hex");
  if (/^[a-f0-9]{64}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  return createHash("sha256").update(configured).digest();
}

function masterKey({
  dataDir = defaultDataDir,
  createKey = false,
  hasEncryptedState,
  onCreated,
} = {}) {
  const configured = process.env.JARVIS_MASTER_KEY;
  if (configured) return decodeConfiguredMasterKey(configured);

  const keyFile = join(dataDir, "master.key");
  waitForKeyInitializer(dataDir);
  if (!existsSync(keyFile)) {
    if (!createKey) throw new Error("master_key_missing");
    if (!isFreshDataDir(dataDir)) {
      waitForKeyInitializer(dataDir);
      if (existsSync(keyFile))
        return masterKey({ dataDir, createKey, hasEncryptedState, onCreated });
      throw new Error("master_key_missing");
    }
    const dataDirExisted = existsSync(dataDir);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    if (!dataDirExisted) syncDirectory(dirname(dataDir));
    const lock = join(dataDir, ".master-key-lock");
    try {
      mkdirSync(lock, { mode: 0o700 });
    } catch (error) {
      if (error?.code !== "EEXIST") throw new Error("master_key_unavailable");
      waitForKeyInitializer(dataDir);
      return masterKey({ dataDir, createKey, hasEncryptedState, onCreated });
    }
    let complete = false;
    try {
      syncDirectory(dataDir);
      // A competing initializer may have completed just before the lock was acquired.
      if (!existsSync(keyFile)) {
        if (
          !isFreshDataDir(dataDir, true) ||
          (typeof hasEncryptedState === "function" && hasEncryptedState())
        ) {
          throw new Error("master_key_missing");
        }
        const staging = join(dataDir, "gigabrain");
        mkdirSync(staging, { recursive: true, mode: 0o700 });
        syncDirectory(dataDir);
        const candidate = `.master-key-${randomBytes(16).toString("hex")}`;
        const temporary = join(staging, candidate);
        const fd = openSync(temporary, "wx", 0o600);
        try {
          writeFileSync(fd, randomBytes(32).toString("hex"));
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
        syncDirectory(staging);
        // Ignore only our own candidate; all other pre-existing state must still block creation.
        if (!isFreshDataDir(dataDir, true, candidate)) {
          throw new Error("master_key_missing");
        }
        linkSync(temporary, keyFile);
        syncDirectory(dataDir);
        onCreated?.();
        unlinkSync(temporary);
        syncDirectory(staging);
      }
      complete = true;
    } catch (error) {
      if (error?.message === "master_key_missing") throw error;
      throw new Error("master_key_unavailable");
    } finally {
      // On failure, retain lock and any candidate: neither can be safely classified as disposable.
      if (complete) {
        rmdirSync(lock);
        syncDirectory(dataDir);
      }
    }
  }

  let stored;
  try {
    stored = readFileSync(keyFile, "utf8").trim();
  } catch {
    throw new Error("master_key_unavailable");
  }
  if (!/^[a-f0-9]{64}$/i.test(stored)) throw new Error("master_key_invalid");
  // A publisher could have acquired the lock immediately after our first check.
  waitForKeyInitializer(dataDir);
  return Buffer.from(stored, "hex");
}

/** Read-only bootstrap guard, before any other process can mutate the data directory. */
export function preflightMasterKey({ dataDir = defaultDataDir } = {}) {
  if (process.env.JARVIS_MASTER_KEY || existsSync(join(dataDir, "master.key"))) {
    masterKey({ dataDir });
  } else if (!isFreshDataDir(dataDir)) {
    throw new Error("master_key_missing");
  }
}

/** Ensures the key exists (creating it only for a genuine fresh installation).
 *  Returns "created" | "existing" so the caller can audit creation without key material. */
export function ensureMasterKey(options = {}) {
  let created = false;
  masterKey({
    ...options,
    createKey: true,
    onCreated: () => {
      created = true;
    },
  });
  return created ? "created" : "existing";
}

/** Deriva uma chave de 32 bytes para um uso específico (HMAC de URLs efêmeras, etc.). */
export function deriveKey(label, options = {}) {
  return createHash("sha256").update(masterKey(options)).update(String(label)).digest();
}

export function encrypt(text, options = {}) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(options), iv);
  const encrypted = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return `enc:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${encrypted.toString("base64")}`;
}

export function decrypt(value, options = {}) {
  if (typeof value !== "string" || !value.startsWith("enc:")) return value;
  try {
    const parts = value.split(":");
    if (parts.length !== 4) throw new Error("invalid_ciphertext");
    const [, iv, tag, data] = parts;
    const decipher = createDecipheriv("aes-256-gcm", masterKey(options), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    throw new Error("ciphertext_invalid_or_key_unavailable");
  }
}
