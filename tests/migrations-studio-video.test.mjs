// Upgrade v34 → v35: jobs de vídeo do Estúdio, proveniência do clipe em studio_assets e
// CHECK de ownership ampliado, sem perder linhas existentes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { migrate, MIGRATIONS } = await import("../server/migrations.js");

test("v34 → v36 cria jobs de vídeo e preserva ownership e ativos", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-mig35-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 34) });
    const at = new Date().toISOString();
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
    ).run("adm-35", "adm35", "scrypt$00$00", at);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('studio_asset','a-35','adm-35',?,'created')",
    ).run(at);
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('studio_job','j-35','adm-35',?,'created')",
    ).run(at);
    db.prepare(
      `INSERT INTO studio_assets(id,owner_admin_id,job_id,kind,name,path,mime,bytes,meta_json,created_at)
       VALUES('a-35','adm-35','j-35','image','a.png','/tmp/a.png','image/png',10,'{}',?)`,
    ).run(at);

    // Alvo explícito: este teste cobre v34 → v36; versões posteriores têm teste próprio.
    const result = migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 36) });
    assert.equal(result.to, 36);

    const cols = db
      .prepare("PRAGMA table_info(studio_video_jobs)")
      .all()
      .map((c) => c.name);
    for (const col of [
      "id",
      "owner_admin_id",
      "preset_id",
      "prompt",
      "source_asset_id",
      "status",
      "phase",
      "percent",
      "attempts",
      "idempotency_key",
      "request_hash",
      "worker_job_id",
      "asset_id",
    ])
      assert.ok(cols.includes(col), `coluna ausente: ${col}`);

    assert.equal(
      db
        .prepare(
          "SELECT owner_admin_id FROM ownership WHERE resource_type='studio_asset' AND resource_id='a-35'",
        )
        .get().owner_admin_id,
      "adm-35",
    );
    assert.equal(
      db.prepare("SELECT video_job_id FROM studio_assets WHERE id='a-35'").get().video_job_id,
      null,
    );

    // O novo tipo é aceito pelo CHECK…
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('studio_video_job','v-35','adm-35',?,'created')",
    ).run(at);
    // …e um tipo desconhecido continua recusado.
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('tipo_invalido','x','adm-35',?,'created')",
          )
          .run(at),
      /CHECK/i,
    );

    // Unicidade por resultado final: um ativo por job de vídeo.
    db.prepare(
      `INSERT INTO studio_video_jobs(id,owner_admin_id,preset_id,prompt,source_asset_id,status,request_hash,created_at,updated_at)
       VALUES('v-35','adm-35','p','x','a-35','ready','h',?,?)`,
    ).run(at, at);
    db.prepare(
      `INSERT INTO studio_assets(id,owner_admin_id,kind,name,path,mime,video_job_id,meta_json,created_at)
       VALUES('v-asset-1','adm-35','video','v.mp4','/tmp/v.mp4','video/mp4','v-35','{}',?)`,
    ).run(at);
    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO studio_assets(id,owner_admin_id,kind,name,path,mime,video_job_id,meta_json,created_at)
             VALUES('v-asset-2','adm-35','video','v2.mp4','/tmp/v2.mp4','video/mp4','v-35','{}',?)`,
          )
          .run(at),
      /UNIQUE/i,
    );

    // Idempotência única por dono e status inválido recusado.
    db.prepare(
      `INSERT INTO studio_video_jobs(id,owner_admin_id,preset_id,prompt,source_asset_id,status,idempotency_key,request_hash,created_at,updated_at)
       VALUES('v-36','adm-35','p','x','a-35','queued','k-1','h',?,?)`,
    ).run(at, at);
    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO studio_video_jobs(id,owner_admin_id,preset_id,prompt,source_asset_id,status,idempotency_key,request_hash,created_at,updated_at)
             VALUES('v-37','adm-35','p','x','a-35','queued','k-1','h',?,?)`,
          )
          .run(at, at),
      /UNIQUE/i,
    );
    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO studio_video_jobs(id,owner_admin_id,preset_id,prompt,source_asset_id,status,request_hash,created_at,updated_at)
             VALUES('v-38','adm-35','p','x','a-35','inventado','h',?,?)`,
          )
          .run(at, at),
      /CHECK/i,
    );
  } finally {
    db.close();
  }
});

test("v35 → v36 (produção com feedback router) aplica studio_video_jobs e preserva tabelas de feedback", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-mig36-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    // Sobe até v35 (estado atual de produção)
    migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 35) });
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 35);
    const at = new Date().toISOString();
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
    ).run("adm-36", "adm36", "scrypt$00$00", at);
    db.prepare(
      "INSERT INTO router_param_profiles (admin_id, subprofile, ema_temperature, ema_top_p, sample_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("adm-36", "general", 0.7, 0.9, 5, at);
    db.prepare(
      "INSERT INTO router_feedback_events (id, admin_id, message_id, subprofile, rating, temperature, top_p, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("fb-1", "adm-36", "msg-1", "general", 1, 0.7, 0.9, at);

    // Aplica até a migração v36 (versões posteriores têm teste próprio)
    const res = migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 36) });
    assert.equal(res.to, 36);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);

    // Confirma que os dados de router feedback foram preservados intactos
    const profile = db
      .prepare("SELECT * FROM router_param_profiles WHERE admin_id = 'adm-36'")
      .get();
    assert.equal(profile.subprofile, "general");
    assert.equal(profile.sample_count, 5);

    const event = db.prepare("SELECT * FROM router_feedback_events WHERE id = 'fb-1'").get();
    assert.equal(event.rating, 1);

    // Confirma que o tipo studio_video_job é aceito em ownership
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('studio_video_job','v-36','adm-36',?,'created')",
    ).run(at);
  } finally {
    db.close();
  }
});

test("v35 → v36 é idempotente mesmo se video_job_id já existir em studio_assets", () => {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-mig36-dupcol-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    // Sobe até v35 (estado atual de produção)
    migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 35) });
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 35);

    // Simula tentativa anterior que já havia adicionado a coluna video_job_id na tabela
    db.exec("ALTER TABLE studio_assets ADD COLUMN video_job_id TEXT;");

    // Migração para v36 NÃO deve falhar com "duplicate column name: video_job_id"
    const res = migrate(db, dir, { migrations: MIGRATIONS.filter((m) => m.version <= 36) });
    assert.equal(res.to, 36);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);

    const cols = db
      .prepare("PRAGMA table_info(studio_assets)")
      .all()
      .map((c) => c.name);
    assert.ok(cols.includes("video_job_id"));
  } finally {
    db.close();
  }
});
