// Cold-start regressions use synthetic databases only; no real credentials or state are inspected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function run(dir, script) {
  const env = { ...process.env, JARVIS_DATA_DIR: dir, JARVIS_NO_LISTEN: "1" };
  delete env.JARVIS_MASTER_KEY;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
  });
}

const cases = {
  "OAuth state": `db.prepare("INSERT INTO oauth_states VALUES ('state','inactive','google',?,0,'later','now')").run(cipher);`,
  "OAuth connection": `db.prepare("INSERT INTO oauth_connections VALUES ('conn','google','user','example.invalid','',?,'[]','connected','now','now')").run(cipher);`,
  job: `db.prepare("INSERT INTO durable_jobs (id,idempotency_key,bot_id,trigger_type,occurrence_key,encrypted_payload,status,available_at,created_at,updated_at) VALUES ('job','key','bot','daily','day',?,'queued','now','now','now')").run(cipher);`,
  integration: `db.prepare("INSERT INTO if_integrations (id,owner_admin_id,kind,adapter,name,created_at,updated_at) VALUES ('integration','inactive','webhook','test','test','now','now')").run();
    db.prepare("INSERT INTO if_producers (id,owner_admin_id,integration_id,name,secret_encrypted,created_at) VALUES ('producer','inactive','integration','test',?,'now')").run(cipher);`,
  browser: `db.prepare("INSERT INTO approvals (id,command,status,created_at) VALUES ('approval','browser','pending','now')").run();
    db.prepare("INSERT INTO approval_actions (approval_id,action,created_at) VALUES ('approval',?,'now')").run(JSON.stringify({ params: { encryptedText: cipher } }));`,
  "approval proof": `db.prepare("INSERT INTO approvals (id,command,status,created_at) VALUES ('approval','test','pending','now')").run();
    db.prepare("INSERT INTO approval_proofs (approval_id,proof,owner_admin_id,created_at) VALUES ('approval','synthetic-proof','inactive','now')").run();`,
  "inactive admin only": "",
};

for (const [name, fixture] of Object.entries(cases)) {
  test(`missing key refuses existing ${name} with no active admins`, () => {
    const dir = mkdtempSync(join(tmpdir(), "jarvis-fresh-"));
    try {
      const setup = run(
        dir,
        `
        const { encrypt } = await import('./server/settings.js');
        const { db } = await import('./server/db.js');
        db.prepare("INSERT INTO admins (id,username,password_hash,active,created_at) VALUES ('inactive','inactive','synthetic',0,'now')").run();
        const cipher = encrypt('synthetic');
        ${fixture}
      `,
      );
      assert.equal(setup.status, 0, setup.stderr);
      rmSync(join(dir, "master.key"));
      const boot = run(dir, "await import('./server/settings.js')");
      assert.equal(boot.signal, null);
      assert.equal(typeof boot.status, "number");
      assert.notEqual(boot.status, 0);
      assert.match(boot.stderr, /master_key_missing/);
      assert.equal(existsSync(join(dir, "master.key")), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("new database creates a key; an existing empty database is not demonstrably new", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-fresh-"));
  try {
    const fresh = run(dir, "await import('./server/settings.js')");
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.equal(existsSync(join(dir, "master.key")), true);
    rmSync(join(dir, "master.key"));
    const restart = run(dir, "await import('./server/settings.js')");
    assert.notEqual(restart.status, 0);
    assert.match(restart.stderr, /master_key_missing/);
    assert.equal(existsSync(join(dir, "master.key")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("orphaned SQLite journal prevents new key creation", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-fresh-"));
  try {
    writeFileSync(join(dir, "jarvis.db-journal"), "synthetic");
    const boot = run(dir, "await import('./server/settings.js')");
    assert.notEqual(boot.status, 0);
    assert.match(boot.stderr, /master_key_missing/);
    assert.equal(existsSync(join(dir, "master.key")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
