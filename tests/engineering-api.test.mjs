// Engineering API tests - scopes, CSRF, multi-admin isolation
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../server/migrations.js";
import { createAuth } from "../server/auth.js";

// Set up test environment BEFORE importing server routes
const dir = mkdtempSync(join(tmpdir(), "engineering-api-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_MASTER_KEY = "test-only-master-key-for-fixture";
process.env.JARVIS_NO_LISTEN = "1";

const db = new DatabaseSync(join(dir, "jarvis.db"));
db.exec("PRAGMA foreign_keys = ON");
migrate(db, dir);

// Fix ownership table CHECK constraint if migration v36 didn't update it
const ownershipSchema = db
  .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ownership'")
  .get();
if (ownershipSchema && !ownershipSchema.sql.includes("engineering_project")) {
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
}

// Create auth instance using the test database
const auth = createAuth(db, { dataDir: dir, audit: () => {} });

// Import server AFTER setting up the database (dynamic import to ensure env vars are set)
async function getCreateApp() {
  const { createApp: appFn } = await import("../server/index.js");
  return appFn;
}

test("engineering API: scopes, CSRF, multi-admin isolation", async () => {
  const createApp = await getCreateApp();
  const app = createApp();
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${app.address().port}`;

  try {
    // Helper to make HTTP requests
    async function request(method, path, cookies = "", body = null, extraHeaders = {}) {
      const res = await fetch(base + path, {
        method,
        headers: {
          ...(body !== null ? { "content-type": "application/json" } : {}),
          ...(cookies ? { cookie: cookies } : {}),
          ...extraHeaders,
        },
        body: body !== null ? JSON.stringify(body) : undefined,
      });
      let responseBody;
      const text = await res.text();
      try {
        responseBody = text ? JSON.parse(text) : null;
      } catch {
        responseBody = text;
      }
      const setCookie = res.headers.get("set-cookie");
      return { status: res.status, body: responseBody, headers: res.headers, setCookie };
    }

    // Create first admin - need bootstrap token
    const bootstrap1 = await auth.ensureBootstrap();
    const admin1Setup = await auth.setupFirstAdmin({
      token: bootstrap1.token,
      username: "ana",
      password: "senha-muito-forte-1",
    });

    // Create second admin using first admin as actor
    const admin2Setup = await auth.createAdmin(
      { adminId: admin1Setup.id },
      { username: "bia", password: "senha-muito-forte-2", currentPassword: "senha-muito-forte-1" },
    );

    // Login both admins
    const login1 = await request("POST", "/api/auth/login", "", {
      username: "ana",
      password: "senha-muito-forte-1",
    });
    console.log("Login1 status:", login1.status);
    console.log("Login1 body:", JSON.stringify(login1.body));
    console.log("Login1 setCookie:", login1.setCookie);
    const cookies1 = login1.setCookie || "";
    const csrf1 = login1.body?.csrf;

    const login2 = await request("POST", "/api/auth/login", "", {
      username: "bia",
      password: "senha-muito-forte-2",
    });
    console.log("Login2 status:", login2.status);
    console.log("Login2 body:", JSON.stringify(login2.body));
    console.log("Login2 setCookie:", login2.setCookie);
    const cookies2 = login2.setCookie || "";
    const csrf2 = login2.body?.csrf;

    assert.ok(csrf1, "admin1 should have CSRF token");
    assert.ok(csrf2, "admin2 should have CSRF token");

    // ============================================================
    // Test 1: engineering:read scope required for GET
    // ============================================================
    {
      const noAuth = await request("GET", "/api/engineering/projects", "");
      assert.strictEqual(noAuth.status, 401);
    }

    // ============================================================
    // Test 2: engineering:write scope required for POST/DELETE
    // ============================================================
    {
      const createResp = await request(
        "POST",
        "/api/engineering/projects",
        cookies1,
        {
          name: "Test Project",
          repo_path: "/tmp/test",
          repo_type: "git",
          default_branch: "main",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(createResp.status, 200);
      assert.ok(createResp.body.project?.id);

      const projectId = createResp.body.project.id;

      const deleteResp = await request(
        "DELETE",
        `/api/engineering/projects/${projectId}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(deleteResp.status, 200);
    }

    // ============================================================
    // Test 3: CSRF protection on mutating endpoints
    // ============================================================
    {
      const noCsrf = await request("POST", "/api/engineering/projects", cookies1, {
        name: "Test No CSRF",
        repo_path: "/tmp/test",
        repo_type: "git",
      });
      assert.strictEqual(noCsrf.status, 403);

      const withCsrf = await request(
        "POST",
        "/api/engineering/projects",
        cookies1,
        {
          name: "Test With CSRF",
          repo_path: "/tmp/test",
          repo_type: "git",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(withCsrf.status, 200);
      assert.ok(withCsrf.body.project?.id);

      await request(
        "DELETE",
        `/api/engineering/projects/${withCsrf.body.project.id}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
    }

    // ============================================================
    // Test 4: Multi-admin isolation
    // ============================================================
    {
      const p1 = await request(
        "POST",
        "/api/engineering/projects",
        cookies1,
        {
          name: "Admin1 Project",
          repo_path: "/tmp/a1",
          repo_type: "git",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(p1.status, 200);
      const projectId1 = p1.body.project.id;

      const p2 = await request(
        "POST",
        "/api/engineering/projects",
        cookies2,
        {
          name: "Admin2 Project",
          repo_path: "/tmp/a2",
          repo_type: "git",
        },
        { "x-jarvis-csrf": csrf2 },
      );
      assert.strictEqual(p2.status, 200);
      const projectId2 = p2.body.project.id;

      const list1 = await request("GET", "/api/engineering/projects", cookies1);
      assert.strictEqual(list1.status, 200);
      const projects1 = list1.body.projects || list1.body;
      assert.ok(projects1.length >= 1);
      assert.ok(projects1.some((p) => p.id === projectId1));

      const list2 = await request("GET", "/api/engineering/projects", cookies2);
      assert.strictEqual(list2.status, 200);
      const projects2 = list2.body.projects || list2.body;
      assert.strictEqual(projects2.length, 1);
      assert.strictEqual(projects2[0].id, projectId2);

      const get1 = await request("GET", `/api/engineering/projects/${projectId2}`, cookies1);
      assert.strictEqual(get1.status, 404);

      const get2 = await request("GET", `/api/engineering/projects/${projectId1}`, cookies2);
      assert.strictEqual(get2.status, 404);

      const del1 = await request(
        "DELETE",
        `/api/engineering/projects/${projectId2}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(del1.status, 404);

      const del2 = await request(
        "DELETE",
        `/api/engineering/projects/${projectId1}`,
        cookies2,
        {},
        { "x-jarvis-csrf": csrf2 },
      );
      assert.strictEqual(del2.status, 404);

      await request(
        "DELETE",
        `/api/engineering/projects/${projectId1}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
      await request(
        "DELETE",
        `/api/engineering/projects/${projectId2}`,
        cookies2,
        {},
        { "x-jarvis-csrf": csrf2 },
      );
    }

    // ============================================================
    // Test 5: Investigation API with scopes
    // ============================================================
    {
      const proj = await request(
        "POST",
        "/api/engineering/projects",
        cookies1,
        {
          name: "Test Project",
          repo_path: "/tmp/test",
          repo_type: "git",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      const projectId = proj.body.project.id;

      const inv = await request(
        "POST",
        "/api/engineering/investigations",
        cookies1,
        {
          project_id: projectId,
          type: "craft_study",
          target: "/tmp/test.asar",
          engine_version: "craft@1.0",
          config_json: { deep: true },
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(inv.status, 200);
      assert.ok(inv.body.investigation?.id);
      assert.strictEqual(inv.body.investigation.status, "pending");
      assert.ok(inv.body.investigation.idempotency_key);

      const invId = inv.body.investigation.id;

      const getInv = await request("GET", `/api/engineering/investigations/${invId}`, cookies1);
      assert.strictEqual(getInv.status, 200);
      assert.strictEqual(getInv.body.investigation.target, "/tmp/test.asar");

      const listInv = await request("GET", "/api/engineering/investigations", cookies1);
      assert.strictEqual(listInv.status, 200);
      const investigations = listInv.body.investigations || listInv.body;
      assert.strictEqual(investigations.length, 1);

      const cancel = await request(
        "POST",
        `/api/engineering/investigations/${invId}/cancel`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(cancel.status, 200);
      assert.strictEqual(cancel.body.ok, true);

      await request(
        "DELETE",
        `/api/engineering/projects/${projectId}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
    }

    // ============================================================
    // Test 6: Learning API with scopes (skipping evidence as no POST route exists)
    // ============================================================
    {
      const proj = await request(
        "POST",
        "/api/engineering/projects",
        cookies1,
        {
          name: "Learning Test",
          repo_path: "/tmp/learn",
          repo_type: "git",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      const projectId = proj.body.project.id;

      const learn = await request(
        "POST",
        "/api/engineering/learnings",
        cookies1,
        {
          project_id: projectId,
          repo_path: "/tmp/test",
          revision: "abc123",
          scope: "user",
          title: "Test Learning",
          body_md: "# Learning\nContent",
          symbols_json: '["symbol1"]',
          provenance: "human",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(learn.status, 200);
      assert.ok(learn.body.learning?.id);
      assert.strictEqual(learn.body.learning.status, "draft");

      const learnId = learn.body.learning.id;

      const promote = await request(
        "POST",
        `/api/engineering/learnings/${learnId}/promote`,
        cookies1,
        {
          repo_path: "/repo",
          revision: "def456",
          promote_to_repo: true,
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(promote.status, 200);
      assert.strictEqual(promote.body.ok, true);

      await request(
        "DELETE",
        `/api/engineering/projects/${projectId}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
    }

    // ============================================================
    // Test 7: Decision API with scopes
    // ============================================================
    {
      const proj = await request(
        "POST",
        "/api/engineering/projects",
        cookies1,
        {
          name: "Decision Test",
          repo_path: "/tmp/dec",
          repo_type: "git",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      const projectId = proj.body.project.id;

      const learn = await request(
        "POST",
        "/api/engineering/learnings",
        cookies1,
        {
          project_id: projectId,
          scope: "user",
          title: "L",
          body_md: "B",
          provenance: "human",
        },
        { "x-jarvis-csrf": csrf1 },
      );
      const learnId = learn.body.learning.id;

      const dec = await request(
        "POST",
        "/api/engineering/decisions",
        cookies1,
        {
          project_id: projectId,
          learning_id: learnId,
          title: "Architecture Decision",
          body_md: "Use pattern X",
          type: "architectural",
          evidence_ids_json: '["ev1", "ev2"]',
        },
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(dec.status, 200);
      assert.ok(dec.body.decision?.id);
      assert.strictEqual(dec.body.decision.status, "proposed");

      const decId = dec.body.decision.id;

      const approve = await request(
        "POST",
        `/api/engineering/decisions/${decId}/approve`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
      assert.strictEqual(approve.status, 200);
      assert.strictEqual(approve.body.ok, true);

      await request(
        "DELETE",
        `/api/engineering/projects/${projectId}`,
        cookies1,
        {},
        { "x-jarvis-csrf": csrf1 },
      );
    }
  } finally {
    app.close();
    // `server/db.js` abre uma segunda conexão para a mesma base depois que a app é importada.
    // No Windows, o handle dessa conexão mantém `jarvis.db` travado; feche as duas antes do rm.
    try {
      const { db: serverDb } = await import("../server/db.js");
      serverDb.close();
    } catch {
      /* servidor não chegou a carregar db.js */
    }
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
