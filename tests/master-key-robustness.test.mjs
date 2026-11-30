// Robustez da master.key (revisão aprovada): criação só em instalação genuinamente nova.
// Cada cenário roda em processo Node próprio — settings.js/db.js são singletons por processo e o
// ciclo de vida da chave (criar / recusar / recriar) precisa ser observado a partir de cold start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, statSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const childEnv = () => {
  const env = { ...process.env, JARVIS_DATA_DIR: "", JARVIS_NO_LISTEN: "1" };
  delete env.JARVIS_MASTER_KEY;
  return env;
};

function runChild(dataDir, script) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: process.cwd(),
    env: { ...childEnv(), JARVIS_DATA_DIR: dataDir },
    encoding: "utf8",
  });
}

const freshDir = (label) => mkdtempSync(join(tmpdir(), `jarvis-master-key-${label}-`));

const assertPrivateKeyMode = (path) => {
  // Windows ACLs não viram bits POSIX no Node; Linux CI confere 0600 exato.
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
};

test("(a) diretório novo cria master.key com modo 600", () => {
  const dataDir = freshDir("novo");
  const child = runChild(dataDir, `await import('./server/settings.js');`);
  assert.equal(child.status, 0, child.stderr);
  const keyFile = join(dataDir, "master.key");
  assert.equal(existsSync(keyFile), true);
  assertPrivateKeyMode(keyFile);
  assert.equal(readFileSync(keyFile, "utf8").trim().length, 64);
});

test("(b) settings cifradas + arquivo ausente → master_key_missing sem criar arquivo", async () => {
  const dataDir = freshDir("cifrado");
  // Instalação "antiga": chave criada, segredo cifrado gravado em global_settings, chave apagada.
  const setup = runChild(
    dataDir,
    `
    await import('./server/settings.js');
    const { db } = await import('./server/db.js');
    db.prepare("INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)").run(
      JSON.stringify({ providers: { ollama: { apiKey: "enc:QUJD:REVG:R0hJ" } } }),
    );
    const { rmSync } = await import('node:fs');
    rmSync(process.env.JARVIS_DATA_DIR + '/master.key');
  `,
  );
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(existsSync(join(dataDir, "master.key")), false);

  const child = runChild(dataDir, `await import('./server/settings.js');`);
  assert.notEqual(child.status, 0, "boot deve falhar fechado sem a chave");
  assert.match(child.stderr, /master_key_missing/);
  assert.equal(existsSync(join(dataDir, "master.key")), false, "nada é recriado silenciosamente");
});

test("(b2) admin ativo + arquivo ausente → master_key_missing sem criar arquivo", async () => {
  const dataDir = freshDir("admin");
  const setup = runChild(
    dataDir,
    `
    await import('./server/settings.js');
    const { db } = await import('./server/db.js');
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES ('a1','bootadmin','x',1,?)",
    ).run(new Date().toISOString());
    const { rmSync } = await import('node:fs');
    rmSync(process.env.JARVIS_DATA_DIR + '/master.key');
  `,
  );
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(existsSync(join(dataDir, "master.key")), false);

  const child = runChild(dataDir, `await import('./server/settings.js');`);
  assert.notEqual(child.status, 0, "boot deve falhar fechado sem a chave");
  assert.match(child.stderr, /master_key_missing/);
  assert.equal(existsSync(join(dataDir, "master.key")), false);
});

test("(c) operações em runtime falham sem recriar master.key removida", () => {
  const dataDir = freshDir("hmac");
  const child = runChild(
    dataDir,
    `
    const { recordApprovalProof, approvalProofValid } = await import('./server/approval-proof.js');
    const { deriveKey, encrypt, decrypt, ensureMasterKey } = await import('./server/secret-crypto.js');
    const assert = (await import('node:assert/strict')).default;
    const keyFile = process.env.JARVIS_DATA_DIR + '/master.key';
    ensureMasterKey(); // bootstrap: settings.js faz isso no arranque do serviço
    const { db } = await import('./server/db.js');
    db.prepare("INSERT INTO admins (id, username, password_hash, active, created_at) VALUES ('owner-1','hmacadmin','x',1,?)")
      .run(new Date().toISOString());
    db.prepare("INSERT INTO approvals (id, command, status, created_at) VALUES (?,'git status','pending',?)")
      .run('ap-1', new Date().toISOString());
    db.prepare("INSERT INTO approvals (id, command, status, created_at) VALUES (?,'git status','pending',?)")
      .run('ap-2', new Date().toISOString());
    recordApprovalProof('ap-1', 'owner-1', 'git status', null);
    if (!approvalProofValid('ap-1', 'owner-1', 'git status', null)) process.exit(2);
    const { rmSync } = await import('node:fs');
    const ciphertext = encrypt('segredo');
    rmSync(keyFile);
    assert.throws(() => deriveKey('runtime'), /master_key_missing/);
    assert.throws(() => encrypt('novo segredo'), /master_key_missing/);
    assert.throws(() => decrypt(ciphertext), /ciphertext_invalid_or_key_unavailable/);
    assert.throws(() => recordApprovalProof('ap-2', 'owner-1', 'git status', null), /master_key_missing/);
    const { existsSync } = await import('node:fs');
    assert.equal(existsSync(keyFile), false);
  `,
  );
  assert.equal(child.status, 0, child.stderr);
  assert.equal(existsSync(join(dataDir, "master.key")), false);
});

test("(d) bootstrap de instalação nova inalterado + audit sem material da chave", () => {
  const dataDir = freshDir("bootstrap");
  const child = runChild(
    dataDir,
    `
    const { encrypt, decrypt } = await import('./server/settings.js');
    const { db } = await import('./server/db.js');
    const events = db.prepare("SELECT detail FROM audit WHERE kind = 'master_key.created'").all();
    const keyFile = process.env.JARVIS_DATA_DIR + '/master.key';
    const { statSync, readFileSync } = await import('node:fs');
    console.log(JSON.stringify({
      events: events.length,
      detail: events[0]?.detail ?? null,
      roundtrip: decrypt(encrypt('sentinela-master-key')),
      mode: statSync(keyFile).mode & 0o777,
      len: readFileSync(keyFile, 'utf8').trim().length,
    }));
  `,
  );
  assert.equal(child.status, 0, child.stderr);
  const { events, detail, roundtrip, mode, len } = JSON.parse(
    child.stdout.trim().split("\n").at(-1),
  );
  assert.equal(events, 1, "exatamente um evento master_key.created na instalação nova");
  assert.equal(detail, "{}", "audit não contém material da chave");
  assert.equal(roundtrip, "sentinela-master-key");
  if (process.platform !== "win32") assert.equal(mode, 0o600);
  assert.equal(len, 64);
});
