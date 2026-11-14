// Migração v37 (coleta web nativa): aditiva, com backup verificado, preservação de ownership
// (inclusive tipos pré-existentes como wf_definition/kh_library) e rollback em falha simulada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, currentVersion, MIGRATIONS } from "../server/migrations.js";

const UP_TO_36 = MIGRATIONS.filter((m) => m.version <= 36);

function dbAt36() {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-crawl-mig-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  const r = migrate(db, dir, { migrations: UP_TO_36 });
  assert.equal(r.to, 36);
  db.prepare(
    "INSERT INTO admins (id, username, password_hash, created_at) VALUES ('a1','ana','hash','2026-01-01T00:00:00.000Z')",
  ).run();
  for (const [type, id] of [
    ["media_task", "m1"],
    ["learning", "l1"],
  ]) {
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES (?,?,?,?,?)",
    ).run(type, id, "a1", "2026-01-01T00:00:00.000Z", "created");
  }
  return { db, dir };
}

test("v37 cria tabelas de coleta e preserva ownership de todos os tipos anteriores", () => {
  const { db, dir } = dbAt36();
  const r = migrate(db, dir);
  assert.equal(r.from, 36);
  assert.equal(r.to, MIGRATIONS.at(-1).version);
  assert.ok(existsSync(r.backup), "backup verificado deve existir");
  assert.ok(join(dir, "backups") && existsSync(join(dir, "backups")));
  assert.ok(readdirSync(join(dir, "backups")).some((f) => /^jarvis-.*\.db$/.test(f)));

  for (const t of ["crawl_runs", "crawl_pages", "crawl_artifacts", "crawl_events"]) {
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name=?").get(t).n,
      1,
      `${t} deve existir`,
    );
  }
  const preserved = db
    .prepare("SELECT resource_type FROM ownership WHERE owner_admin_id='a1' ORDER BY resource_type")
    .all()
    .map((r2) => r2.resource_type);
  assert.deepEqual(preserved, ["learning", "media_task"]);

  // CHECK estendido: aceita crawl_* sem deixar de aceitar os tipos anteriores.
  for (const type of ["crawl_run", "crawl_artifact", "wf_definition", "kh_source", "mm_session"]) {
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES (?,?,?,?,?)",
    ).run(type, `x-${type}`, "a1", "2026-01-01T00:00:00.000Z", "created");
  }
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('nope','x','a1','2026-01-01','created')",
      )
      .run(),
  );
  db.close();
});

test("falha simulada na v37 desfaz tudo e mantém o schema anterior íntegro", () => {
  const { db, dir } = dbAt36();
  assert.throws(
    () => migrate(db, dir, { failAfterSql: 37 }),
    /Migração 37 .* falhou e foi desfeita/,
  );
  assert.equal(currentVersion(db), 36);
  assert.equal(
    db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='crawl_runs'").get().n,
    0,
  );
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ownership").get().n, 2);
  db.close();
});
