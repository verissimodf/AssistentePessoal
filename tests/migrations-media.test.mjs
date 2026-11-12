// Upgrade v32 → v33: preserva ownership existente e cria o ledger de mídia/tutoriais.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { migrate, MIGRATIONS, targetVersion } = await import("../server/migrations.js");

test("v32 → v33 preserva ownership e cria media_tasks/tutorial_jobs", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-mig33-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 32) });
    const at = new Date().toISOString();
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
    ).run("adm-33", "adm33", "scrypt$00$00", at);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('memory','m-1','adm-33',?,'created')",
    ).run(at);

    // Alvo explícito: este teste cobre v32 → v34; versões posteriores têm teste próprio.
    const result = migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 34) });
    assert.equal(result.to, 34);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 34);
    assert.equal(
      db
        .prepare(
          "SELECT owner_admin_id FROM ownership WHERE resource_type='memory' AND resource_id='m-1'",
        )
        .get().owner_admin_id,
      "adm-33",
    );
    for (const table of ["media_tasks", "tutorial_jobs"]) {
      assert.equal(
        db.prepare("SELECT type FROM sqlite_master WHERE name=?").get(table)?.type,
        "table",
        table,
      );
    }
    for (const type of [
      "mm_session",
      "pr_rule",
      "if_integration",
      "cal_account",
      "media_task",
      "tutorial_job",
    ]) {
      db.prepare(
        "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES (?, ?, 'adm-33', ?, 'created')",
      ).run(type, `x-${type}`, at);
    }
  } finally {
    db.close();
  }
});
