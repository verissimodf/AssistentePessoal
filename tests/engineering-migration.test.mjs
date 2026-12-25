// Engineering Lab migration test (Phase 1 - v36)
// Uses the same pattern as existing backend tests (node:test with dynamic imports at top level)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";

const freshDir = mkdtempSync(join(tmpdir(), "engineering-migration-fresh-"));
const testDb = new DatabaseSync(join(freshDir, "test.db"));
testDb.exec("PRAGMA foreign_keys = ON");

const dir = mkdtempSync(join(tmpdir(), "engineering-migration-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { migrate, backupAndVerify, currentVersion, targetVersion, MIGRATIONS } =
  await import("../server/migrations.js");
const { backupAndVerify: backupAndVerifyFn } = await import("../server/migrations.js");
const { db } = await import("../server/db.js");

const now = () => new Date().toISOString();
const uid = () => "test_" + Math.random().toString(36).slice(2, 10);

// Shared admin for tests that need it
const sharedAdminId = uid("shared_admin");
db.prepare(
  "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
).run(sharedAdminId, sharedAdminId, "hash", now());

test("targetVersion returns at least 42", () => {
  assert.ok(targetVersion() >= 42);
});

test("migrates fresh database from 0 to targetVersion", () => {
  const result = migrate(testDb, freshDir);
  assert.strictEqual(result.from, 0);
  assert.strictEqual(result.to, targetVersion());
  assert.ok(result.backup);
  assert.ok(existsSync(result.backup));

  // Verify all 5 new tables exist
  const tables = ["engineering_projects", "investigations", "evidence", "learnings", "decisions"];
  for (const t of tables) {
    const exists = testDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(t);
    assert.ok(exists, `Table ${t} should exist`);
  }

  // Verify ownership table includes new resource types
  const ownershipCheck = testDb
    .prepare(
      `
    SELECT sql FROM sqlite_master WHERE type='table' AND name='ownership'
  `,
    )
    .get();
  assert.ok(ownershipCheck.sql.includes("engineering_project"));
  assert.ok(ownershipCheck.sql.includes("investigation"));
  assert.ok(ownershipCheck.sql.includes("evidence"));
  assert.ok(ownershipCheck.sql.includes("learning"));
  assert.ok(ownershipCheck.sql.includes("decision"));

  // Verify indexes exist
  const indexes = [
    "idx_eng_projects_owner",
    "idx_eng_projects_repo",
    "idx_investigations_project",
    "idx_investigations_owner",
    "idx_investigations_idempotency",
    "idx_evidence_investigation",
    "idx_evidence_owner",
    "idx_learnings_owner",
    "idx_learnings_project",
    "idx_learnings_repo",
    "idx_decisions_owner",
    "idx_decisions_project",
  ];
  for (const idx of indexes) {
    const exists = testDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?")
      .get(idx);
    assert.ok(exists, `Index ${idx} should exist`);
  }
});

test("Scenario B — banco v37 afetado: repara engenharia e preserva dados", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "engineering-repair-"));
  const legacy = new DatabaseSync(join(dataDir, "test.db"));
  try {
    legacy.exec("PRAGMA foreign_keys = ON");
    const skipped = MIGRATIONS.filter(
      (migration) => migration.version <= 37 && !migration.name.startsWith("engenharia:"),
    );
    migrate(legacy, dataDir, { migrations: skipped });
    assert.equal(currentVersion(legacy), 37);
    const table = legacy.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    );
    assert.equal(table.get("engineering_projects"), undefined);
    legacy
      .prepare(
        "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
      )
      .run("legacy", "legacy", "hash", now());

    const result = migrate(legacy, dataDir);
    assert.equal(result.to, targetVersion());
    assert.ok(existsSync(result.backup));
    for (const name of [
      "engineering_projects",
      "investigations",
      "evidence",
      "learnings",
      "decisions",
    ]) {
      assert.equal(table.get(name)?.name, name);
    }
    assert.equal(
      legacy.prepare("SELECT username FROM admins WHERE id = ?").get("legacy").username,
      "legacy",
    );
    assert.deepEqual(legacy.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(migrate(legacy, dataDir).backup, null);
  } finally {
    legacy.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

function makeLegacyDb({ version, label }) {
  const dataDir = mkdtempSync(join(tmpdir(), `engineering-${label}-`));
  const legacy = new DatabaseSync(join(dataDir, "test.db"));
  legacy.exec("PRAGMA foreign_keys = ON");
  // `kv` é criada pelo bootstrap de server/db.js em instalações reais; o fixture de migração
  // monta o banco diretamente e precisa da tabela preservada para a prova de retenção.
  legacy.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const selected = MIGRATIONS.filter(
    (migration) => migration.version <= version && !migration.name.startsWith("engenharia:"),
  );
  migrate(legacy, dataDir, { migrations: selected });
  assert.equal(currentVersion(legacy), version);
  return { dataDir, legacy };
}

function assertEngineeringTables(db) {
  for (const name of [
    "engineering_projects",
    "investigations",
    "evidence",
    "learnings",
    "decisions",
  ]) {
    assert.equal(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
        ?.name,
      name,
      `tabela ${name}`,
    );
  }
}

test("Scenario A — banco v36 afetado: upgrade cria engenharia e preserva dados", () => {
  const { dataDir, legacy } = makeLegacyDb({ version: 36, label: "v36" });
  try {
    legacy
      .prepare(
        "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
      )
      .run("legacy-a", "legacy-a", "hash", now());
    legacy.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run("preservar", "valor-a");
    assert.equal(
      legacy.prepare("SELECT name FROM sqlite_master WHERE name = 'engineering_projects'").get(),
      undefined,
      "v36 afetado não tem engenharia",
    );

    const result = migrate(legacy, dataDir);
    assert.equal(result.to, targetVersion());
    assert.ok(result.backup && existsSync(result.backup));
    assertEngineeringTables(legacy);
    assert.equal(
      legacy.prepare("SELECT value FROM kv WHERE key = 'preservar'").get().value,
      "valor-a",
    );
    assert.equal(
      legacy.prepare("SELECT username FROM admins WHERE id = 'legacy-a'").get().username,
      "legacy-a",
    );
    assert.deepEqual(legacy.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    legacy.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("Scenario C — tabelas já existentes: v38 é idempotente e não altera dados", () => {
  const { dataDir, legacy } = makeLegacyDb({ version: 37, label: "existing" });
  try {
    legacy
      .prepare(
        "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
      )
      .run("legacy-c", "legacy-c", "hash", now());
    const v38 = MIGRATIONS.find((migration) => migration.version === 38);
    assert.ok(v38);
    legacy.exec(v38.sql);
    legacy
      .prepare(
        `INSERT INTO engineering_projects
         (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("proj-c", "legacy-c", "Projeto C", "/tmp/c", "git", "main", now(), now());

    const result = migrate(legacy, dataDir);
    assert.equal(result.to, targetVersion());
    assert.equal(
      legacy.prepare("SELECT COUNT(*) AS n FROM engineering_projects").get().n,
      1,
      "não duplica a tabela nem os dados",
    );
    assert.equal(
      legacy.prepare("SELECT name FROM engineering_projects WHERE id = 'proj-c'").get().name,
      "Projeto C",
    );
    const again = migrate(legacy, dataDir);
    assert.equal(again.backup, null, "v38 repetida é no-op");
    assert.equal(legacy.prepare("SELECT COUNT(*) AS n FROM engineering_projects").get().n, 1);
    assert.deepEqual(legacy.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    legacy.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("Scenario E — falha simulada em v38 faz rollback e preserva backup", () => {
  const { dataDir, legacy } = makeLegacyDb({ version: 37, label: "rollback" });
  try {
    legacy
      .prepare(
        "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
      )
      .run("legacy-e", "legacy-e", "hash", now());
    legacy.prepare("INSERT INTO kv (key, value) VALUES (?, ?)").run("preservar", "valor-e");

    let failure;
    try {
      migrate(legacy, dataDir, { failAfterSql: 38 });
    } catch (e) {
      failure = e;
    }
    assert.ok(failure, "a falha simulada deve propagar");
    assert.match(failure.message, /falha simulada|Migração 38/);
    assert.equal(currentVersion(legacy), 37, "rollback mantém a versão anterior");
    assert.equal(
      legacy.prepare("SELECT name FROM sqlite_master WHERE name = 'engineering_projects'").get(),
      undefined,
      "DDL de v38 foi revertido",
    );
    assert.ok(
      existsSync(join(dataDir, "backups")) &&
        readdirSync(join(dataDir, "backups")).some((file) => file.endsWith(".db")),
      "backup verificado permanece disponível",
    );

    const retry = migrate(legacy, dataDir);
    assert.equal(retry.to, targetVersion());
    assertEngineeringTables(legacy);
    assert.equal(
      legacy.prepare("SELECT value FROM kv WHERE key = 'preservar'").get().value,
      "valor-e",
    );
    assert.deepEqual(legacy.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    legacy.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("enforces foreign key constraints", () => {
  const adminId = sharedAdminId;
  const projId = uid("proj");
  const invId = uid("inv");
  const evId = uid("ev");

  // Insert project
  db.prepare(
    `
    INSERT INTO engineering_projects (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(projId, adminId, "Test Project", "/tmp/test", "git", "main", now(), now());

  // Try to insert investigation without valid project_id - should fail
  assert.throws(() => {
    db.prepare(
      `
      INSERT INTO investigations (id, project_id, owner_admin_id, type, target, engine_version, started_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      invId,
      "nonexistent_project",
      adminId,
      "craft_study",
      "target",
      "craft@1.0",
      now(),
      now(),
    );
  }, /FOREIGN KEY constraint failed/);

  // Try to insert evidence without valid investigation_id - should fail
  assert.throws(() => {
    db.prepare(
      `
      INSERT INTO evidence (id, investigation_id, owner_admin_id, kind, format, sha256, bytes, storage_path, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      evId,
      "nonexistent_inv",
      adminId,
      "craft_inventory",
      "json",
      "abc123",
      100,
      "/path",
      now(),
    );
  }, /FOREIGN KEY constraint failed/);
});

test("enforces CHECK constraints on status enums", () => {
  const adminId = sharedAdminId;
  const projId = uid("proj");

  // Insert project
  db.prepare(
    `
    INSERT INTO engineering_projects (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(projId, adminId, "Test Project", "/tmp/test", "git", "main", now(), now());

  // Invalid investigation status
  assert.throws(() => {
    db.prepare(
      `
      INSERT INTO investigations (id, project_id, owner_admin_id, type, target, engine_version, status, started_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      uid("inv"),
      projId,
      adminId,
      "craft_study",
      "target",
      "craft@1.0",
      "invalid_status",
      now(),
      now(),
    );
  }, /CHECK constraint failed/);

  // Invalid learning scope
  assert.throws(() => {
    db.prepare(
      `
      INSERT INTO learnings (id, owner_admin_id, scope, title, body_md, provenance, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(uid("learn"), adminId, "invalid_scope", "Title", "Body", "human", now(), now());
  }, /CHECK constraint failed/);

  // Invalid decision type
  assert.throws(() => {
    db.prepare(
      `
      INSERT INTO decisions (id, owner_admin_id, title, body_md, type, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(uid("dec"), adminId, "Title", "Body", "invalid_type", now(), now());
  }, /CHECK constraint failed/);
});

test("enforces unique idempotency key per project", () => {
  const adminId = sharedAdminId;
  const proj1Id = uid("proj1");
  const proj2Id = uid("proj2");

  // Insert projects
  db.prepare(
    `
    INSERT INTO engineering_projects (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(proj1Id, adminId, "Test Project", "/tmp/test", "git", "main", now(), now());

  const inv1Id = uid("inv1");
  const inv2Id = uid("inv2");
  const inv3Id = uid("inv3");

  // First investigation with idempotency key
  db.prepare(
    `
    INSERT INTO investigations (id, project_id, owner_admin_id, type, target, engine_version, idempotency_key, started_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(inv1Id, proj1Id, adminId, "craft_study", "target", "craft@1.0", "same_key", now(), now());

  // Second with same key and project - should fail
  assert.throws(() => {
    db.prepare(
      `
      INSERT INTO investigations (id, project_id, owner_admin_id, type, target, engine_version, idempotency_key, started_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      inv2Id,
      proj1Id,
      adminId,
      "craft_study",
      "target2",
      "craft@1.0",
      "same_key",
      now(),
      now(),
    );
  }, /UNIQUE constraint failed/);

  // Same key, different project - should succeed
  db.prepare(
    `
    INSERT INTO engineering_projects (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(proj2Id, adminId, "Test Project 2", "/tmp/test2", "git", "main", now(), now());

  db.prepare(
    `
    INSERT INTO investigations (id, project_id, owner_admin_id, type, target, engine_version, idempotency_key, started_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(inv3Id, proj2Id, adminId, "craft_study", "target3", "craft@1.0", "same_key", now(), now());
});

test("verifies backupAndVerify produces valid copy", () => {
  const adminId = sharedAdminId;

  // Insert one test project
  const projId = uid("proj");
  db.prepare(
    `
    INSERT INTO engineering_projects (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(projId, adminId, "Test Project", "/tmp/test", "git", "main", now(), now());

  // Count before backup
  const countBefore = db
    .prepare("SELECT COUNT(*) n FROM engineering_projects WHERE id = ?")
    .get(projId).n;
  assert.strictEqual(countBefore, 1);

  const backup = backupAndVerify(db, dir, "test");
  assert.ok(existsSync(backup));

  // Verify backup has same data
  const backupDb = new DatabaseSync(backup, { readOnly: true });
  const count = backupDb
    .prepare("SELECT COUNT(*) n FROM engineering_projects WHERE id = ?")
    .get(projId).n;
  assert.strictEqual(count, 1);
  backupDb.close();
});
