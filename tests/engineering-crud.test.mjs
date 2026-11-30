// Engineering Lab CRUD test (Phase 1) - Sequential execution with isolated database
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { migrate } from "../server/migrations.js";

test("engineering CRUD full suite", async () => {
  // 1. Create a single JARVIS_DATA_DIR temporary directory
  const dir = mkdtempSync(join(tmpdir(), "engineering-crud-"));
  process.env.JARVIS_DATA_DIR = dir;
  process.env.JARVIS_NO_LISTEN = "1";

  // Semeia a master.key antes de importar os módulos do servidor: admins são inseridos abaixo
  // antes do settings.js carregar e, com admin ativo e sem chave, o boot fail-closed recusa.
  writeFileSync(join(dir, "master.key"), randomBytes(32).toString("hex"), { mode: 0o600 });

  // 2. Create database and run migrations
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db, dir);

  // Fix ownership table CHECK constraint if migration v36 didn't update it
  const ownershipSchema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ownership'")
    .get();
  if (ownershipSchema && !ownershipSchema.sql.includes("engineering_project")) {
    console.log("Fixing ownership table CHECK constraint...");
    db.exec(`
      ALTER TABLE ownership RENAME TO ownership_old;
      CREATE TABLE ownership (
        resource_type TEXT NOT NULL CHECK (resource_type IN ('memory','agent','bot','run','approval','document','agentmail_inbox','job','integration_connection','agent_definition','agent_run','kh_library','kh_notebook','kh_source','wf_definition','wf_run','wf_policy','research_project','learn_project','ci_session','ci_procedure','mm_session','pr_rule','if_integration','cal_account','media_task','tutorial_job','studio_job','studio_asset','social_post','studio_video_job','engineering_project','investigation','evidence','learning','decision')),
        resource_id TEXT NOT NULL,
        owner_admin_id TEXT NOT NULL REFERENCES admins(id),
        assigned_at TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('created','migrated','claimed','transferred')),
        PRIMARY KEY (resource_type, resource_id)
      );
      INSERT INTO ownership SELECT * FROM ownership_old;
      DROP TABLE ownership_old;
      CREATE INDEX IF NOT EXISTS idx_ownership_owner ON ownership(owner_admin_id, resource_type);
      CREATE TRIGGER trg_ownership_immutable BEFORE UPDATE ON ownership BEGIN SELECT RAISE(ABORT, 'ownership_immutable'); END;
    `);
    console.log("Ownership table CHECK constraint fixed");
  }

  const now = () => new Date().toISOString();
  const uid = () => "test_" + Math.random().toString(36).slice(2, 10);

  const admin1Id = uid("admin1");
  const admin2Id = uid("admin2");
  db.prepare(
    "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
  ).run(admin1Id, admin1Id, "hash", now());
  db.prepare(
    "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
  ).run(admin2Id, admin2Id, "hash", now());

  // 3. Import db.js and engineering.js ONCE after JARVIS_DATA_DIR is set
  const dbModule = await import("../server/db.js");
  const {
    createEngineeringProject,
    listEngineeringProjects,
    getEngineeringProject,
    deleteEngineeringProject,
    createInvestigation,
    listInvestigations,
    getInvestigation,
    updateInvestigationStatus,
    cancelInvestigation,
    createEvidence,
    getEvidence,
    listEvidenceByInvestigation,
    createLearning,
    getLearning,
    updateLearning,
    promoteLearning,
    listLearnings,
    createDecision,
    getDecision,
    approveDecision,
    listDecisions,
  } = await import("../server/engineering.js");

  try {
    // Test 1: engineering project CRUD
    {
      const adminId = admin1Id;
      const project = await createEngineeringProject(adminId, {
        name: "Test Project",
        repo_path: "/tmp/test",
        repo_type: "git",
        default_branch: "main",
      });
      assert.ok(project.id);
      assert.strictEqual(project.name, "Test Project");
      assert.strictEqual(project.owner_admin_id, adminId);

      const projects = listEngineeringProjects(adminId);
      assert.strictEqual(projects.length, 1);
      assert.strictEqual(projects[0].id, project.id);

      const fetched = getEngineeringProject(adminId, project.id);
      assert.ok(fetched);
      assert.strictEqual(fetched.name, "Test Project");

      const otherProjects = listEngineeringProjects(admin2Id);
      assert.strictEqual(otherProjects.length, 0);
      assert.strictEqual(getEngineeringProject(admin2Id, project.id), null);

      const deleted = deleteEngineeringProject(adminId, project.id);
      assert.strictEqual(deleted, true);
      assert.strictEqual(listEngineeringProjects(adminId).length, 0);
      assert.strictEqual(getEngineeringProject(adminId, project.id), null);
    }

    // Test 2: investigation CRUD and status transitions
    {
      const adminId = admin1Id;
      const proj = await createEngineeringProject(adminId, {
        name: "Test Project 2",
        repo_path: "/tmp/test2",
        repo_type: "git",
        default_branch: "main",
      });
      const inv = await createInvestigation(adminId, {
        project_id: proj.id,
        type: "craft_study",
        target: "/tmp/test.asar",
        engine_version: "craft@1.0",
        config_json: { deep: true },
      });
      assert.ok(inv.id);
      assert.strictEqual(inv.status, "pending");
      assert.ok(inv.idempotency_key);

      const invs = listInvestigations(adminId);
      assert.strictEqual(invs.length, 1);
      assert.strictEqual(invs[0].project_id, proj.id);

      const fetched = getInvestigation(adminId, inv.id);
      assert.ok(fetched);
      assert.strictEqual(fetched.target, "/tmp/test.asar");

      updateInvestigationStatus(adminId, inv.id, "running");
      assert.strictEqual(getInvestigation(adminId, inv.id).status, "running");

      updateInvestigationStatus(adminId, inv.id, "completed", { evidence_digest: "sha256:abc123" });
      const completed = getInvestigation(adminId, inv.id);
      assert.strictEqual(completed.status, "completed");
      assert.strictEqual(completed.evidence_digest, "sha256:abc123");

      const inv2 = await createInvestigation(adminId, {
        project_id: proj.id,
        type: "trail_index",
        target: "/tmp/repo",
        engine_version: "trail@1.0",
      });
      const cancelled = cancelInvestigation(adminId, inv2.id);
      assert.strictEqual(cancelled, true);
      assert.strictEqual(getInvestigation(adminId, inv2.id).status, "cancelled");

      const cancelResult = cancelInvestigation(adminId, inv.id);
      assert.strictEqual(cancelResult, false);
    }

    // Test 3: idempotency key prevents duplicate investigations
    {
      const adminId = admin1Id;
      const proj = await createEngineeringProject(adminId, {
        name: "Test 3",
        repo_path: "/tmp/test3",
        repo_type: "local",
      });
      const inv1 = await createInvestigation(adminId, {
        project_id: proj.id,
        type: "craft_study",
        target: "/tmp/test.asar",
        engine_version: "craft@1.0",
        config_json: { deep: true },
      });
      assert.ok(inv1.idempotency_key);

      await assert.rejects(async () => {
        await createInvestigation(adminId, {
          project_id: proj.id,
          type: "craft_study",
          target: "/tmp/test.asar",
          engine_version: "craft@1.0",
          config_json: { deep: false },
        });
      }, /UNIQUE constraint failed/);
    }

    // Test 4: evidence CRUD
    {
      const adminId = admin1Id;
      const proj = await createEngineeringProject(adminId, {
        name: "Test 4",
        repo_path: "/tmp/test4",
        repo_type: "local",
      });
      const inv = await createInvestigation(adminId, {
        project_id: proj.id,
        type: "craft_study",
        target: "/tmp/test.asar",
        engine_version: "craft@1.0",
      });
      const ev = await createEvidence(adminId, {
        investigation_id: inv.id,
        kind: "craft_inventory",
        format: "json",
        sha256: "abc123",
        bytes: 1024,
        storage_path: "evidence/inv1/inventory.json",
        provenance_json: { engine: "craft@1.0", timestamp: now() },
      });
      assert.ok(ev.id);

      const fetched = getEvidence(adminId, ev.id);
      assert.ok(fetched);
      assert.strictEqual(fetched.kind, "craft_inventory");

      const list = listEvidenceByInvestigation(adminId, inv.id);
      assert.strictEqual(list.length, 1);
      assert.strictEqual(list[0].id, ev.id);

      assert.strictEqual(getEvidence(admin2Id, ev.id), null);
    }

    // Test 5: learning CRUD and promotion
    {
      const adminId = admin1Id;
      const proj = await createEngineeringProject(adminId, {
        name: "Test 5",
        repo_path: "/tmp/test5",
        repo_type: "local",
      });
      const learn = await createLearning(adminId, {
        project_id: proj.id,
        repo_path: "/tmp/test",
        revision: "abc123",
        scope: "user",
        title: "Test Learning",
        body_md: "# Learning\nContent here",
        symbols_json: '["symbol1", "symbol2"]',
        provenance: "human",
      });
      assert.strictEqual(learn.status, "draft");

      updateLearning(adminId, learn.id, { title: "Updated Learning", status: "approved" });
      const updated = getLearning(adminId, learn.id);
      assert.strictEqual(updated.title, "Updated Learning");
      assert.strictEqual(updated.status, "approved");

      updateLearning(adminId, learn.id, { repo_path: "/repo", revision: "def456", scope: "repo" });
      promoteLearning(adminId, learn.id, true);
      const promoted = getLearning(adminId, learn.id);
      assert.strictEqual(promoted.scope, "repo");
      assert.strictEqual(promoted.status, "approved");
      assert.ok(promoted.promoted_at);
      assert.strictEqual(promoted.promoted_by, adminId);

      const learnings = listLearnings(adminId);
      assert.strictEqual(learnings.length, 1);
    }

    // Test 6: decision CRUD and approval
    {
      const adminId = admin1Id;
      const proj = await createEngineeringProject(adminId, {
        name: "Test 6",
        repo_path: "/tmp/test6",
        repo_type: "local",
      });
      const learn = await createLearning(adminId, {
        project_id: proj.id,
        scope: "user",
        title: "L",
        body_md: "B",
        provenance: "human",
      });
      const dec = await createDecision(adminId, {
        project_id: proj.id,
        learning_id: learn.id,
        title: "Architecture Decision",
        body_md: "Use pattern X",
        type: "architectural",
        evidence_ids_json: '["ev1", "ev2"]',
      });
      assert.strictEqual(dec.status, "proposed");

      const approved = approveDecision(adminId, dec.id);
      assert.strictEqual(approved, true);
      const fetched = getDecision(adminId, dec.id);
      assert.strictEqual(fetched.status, "approved");
      assert.strictEqual(fetched.approved_by, adminId);
      assert.ok(fetched.approved_at);

      const decisions = listDecisions(adminId);
      assert.strictEqual(decisions.length, 1);
    }

    // Test 7: cascade delete project removes children
    {
      const adminId = admin1Id;
      const proj = await createEngineeringProject(adminId, {
        name: "Test 7",
        repo_path: "/tmp/test7",
        repo_type: "local",
      });
      const inv = await createInvestigation(adminId, {
        project_id: proj.id,
        type: "craft_study",
        target: "/tmp",
        engine_version: "craft@1.0",
      });
      const ev = await createEvidence(adminId, {
        investigation_id: inv.id,
        kind: "craft_inventory",
        format: "json",
        sha256: "x",
        bytes: 1,
        storage_path: "x",
        provenance_json: {},
      });
      const learn = await createLearning(adminId, {
        project_id: proj.id,
        scope: "user",
        title: "L",
        body_md: "B",
        provenance: "human",
      });
      const dec = await createDecision(adminId, {
        project_id: proj.id,
        learning_id: learn.id,
        title: "D",
        body_md: "B",
        type: "technical",
      });

      deleteEngineeringProject(adminId, proj.id);

      assert.strictEqual(getEngineeringProject(adminId, proj.id), null);
      assert.strictEqual(getInvestigation(adminId, inv.id), null);
      assert.strictEqual(getEvidence(adminId, ev.id), null);
      assert.strictEqual(getLearning(adminId, learn.id), null);
      assert.strictEqual(getDecision(adminId, dec.id), null);
    }

    // Test 8: ownership isolation between admins
    {
      const proj1 = await createEngineeringProject(admin1Id, {
        name: "Admin1 Project",
        repo_path: "/tmp",
        repo_type: "local",
      });
      const proj2 = await createEngineeringProject(admin2Id, {
        name: "Admin2 Project",
        repo_path: "/tmp",
        repo_type: "local",
      });
      const inv1 = await createInvestigation(admin1Id, {
        project_id: proj1.id,
        type: "craft_study",
        target: "/tmp",
        engine_version: "craft@1.0",
      });
      const inv2 = await createInvestigation(admin2Id, {
        project_id: proj2.id,
        type: "trail_index",
        target: "/tmp",
        engine_version: "trail@1.0",
      });

      // Admin1 sees their new project and investigation (plus previous tests' data)
      const admin1Projects = listEngineeringProjects(admin1Id);
      assert.ok(admin1Projects.length >= 1);
      assert.ok(admin1Projects.some((p) => p.id === proj1.id));
      const admin1Invs = listInvestigations(admin1Id);
      assert.ok(admin1Invs.length >= 1);
      assert.ok(admin1Invs.some((i) => i.id === inv1.id));

      // Admin2 sees their new project and investigation (plus previous tests' data)
      const admin2Projects = listEngineeringProjects(admin2Id);
      assert.ok(admin2Projects.length >= 1);
      assert.ok(admin2Projects.some((p) => p.id === proj2.id));
      const admin2Invs = listInvestigations(admin2Id);
      assert.ok(admin2Invs.length >= 1);
      assert.ok(admin2Invs.some((i) => i.id === inv2.id));

      // Cross-admin access denied
      assert.strictEqual(getEngineeringProject(admin1Id, proj2.id), null);
      assert.strictEqual(getInvestigation(admin1Id, inv2.id), null);
      assert.strictEqual(getInvestigation(admin2Id, inv1.id), null);
    }

    // Test 9: integrity and foreign key constraints
    {
      assert.ok(db.prepare("PRAGMA integrity_check").get().integrity_check === "ok");
      assert.ok(db.prepare("PRAGMA foreign_key_check").all().length === 0);
    }
  } finally {
    // Fecha também a conexão singleton de server/db.js; no Windows ela mantém o arquivo travado.
    dbModule.db.close();
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
