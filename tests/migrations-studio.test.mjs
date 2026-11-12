// Upgrade v33 → v34: OAuth YouTube/Instagram (CHECK ampliado, account_label), ledger do
// Estúdio e posts sociais, com ownership preservado e tipos novos aceitos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { migrate, MIGRATIONS, targetVersion } = await import("../server/migrations.js");

test("v33 → v34 preserva conexões OAuth e cria studio/social", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-mig34-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 33) });
    const at = new Date().toISOString();
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
    ).run("adm-34", "adm34", "scrypt$00$00", at);
    db.prepare(
      "INSERT INTO oauth_connections (id,provider,provider_user_id,email,encrypted_refresh_token,scopes,status,created_at,updated_at) VALUES ('c-1','google','u-1','a@b.test','enc:x','[]','connected',?,?)",
    ).run(at, at);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('memory','m-34','adm-34',?,'created')",
    ).run(at);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('integration_connection','c-1','adm-34',?,'created')",
    ).run(at);

    // Alvo explícito: este teste cobre a v34; versões posteriores têm teste próprio.
    const result = migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 34) });
    assert.equal(result.to, 34);
    const conn = db.prepare("SELECT * FROM oauth_connections WHERE id='c-1'").get();
    assert.equal(conn.email, "a@b.test");
    assert.equal(conn.account_label, "a@b.test", "conexões antigas ganham label = e-mail");
    assert.equal(conn.provider, "google");
    assert.equal(
      db
        .prepare(
          "SELECT owner_admin_id FROM ownership WHERE resource_type='memory' AND resource_id='m-34'",
        )
        .get().owner_admin_id,
      "adm-34",
    );

    for (const provider of ["youtube", "instagram"]) {
      db.prepare(
        "INSERT INTO oauth_connections (id,provider,provider_user_id,email,account_label,encrypted_refresh_token,scopes,status,created_at,updated_at) VALUES (?,?,'u','','label','enc:x','[]','connected',?,?)",
      ).run(`c-${provider}`, provider, at, at);
    }
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO oauth_connections (id,provider,provider_user_id,email,encrypted_refresh_token,scopes,status,created_at,updated_at) VALUES ('c-bad','tiktok','u','e','enc','[]','connected',?,?)",
          )
          .run(at, at),
      /CHECK/i,
      "provider fora da lista continua recusado",
    );

    for (const table of ["studio_jobs", "studio_assets", "social_posts"]) {
      assert.equal(
        db.prepare("SELECT type FROM sqlite_master WHERE name=?").get(table)?.type,
        "table",
        table,
      );
    }
    for (const type of ["studio_job", "studio_asset", "social_post"]) {
      db.prepare(
        "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES (?, ?, 'adm-34', ?, 'created')",
      ).run(type, `x-${type}`, at);
    }
  } finally {
    db.close();
  }
});
