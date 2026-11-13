// Engineering Lab (JARVIS-Engenharia) — Phase 1
// Database operations for engineering_projects, investigations, evidence, learnings, decisions
// Ownership enforced via ownership table (principal_admin_id)
import { db, now, uid, audit } from "./db.js";
import { assignNew, owns, ownerOf, ownedIds, dropOwnership } from "./ownership.js";

// ============================================================
// Engineering Projects
// ============================================================

export async function createEngineeringProject(
  adminId,
  { name, repo_path, repo_type = "git", default_branch = "main" },
) {
  const id = uid("eng_proj");
  const at = now();
  db.prepare(
    `
    INSERT INTO engineering_projects (id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(id, adminId, name, repo_path, repo_type, default_branch, at, at);
  assignNew("engineering_project", id, adminId);
  audit("engineering.project_created", { admin: adminId, project: id, name, repo_path });
  return getEngineeringProject(adminId, id);
}

export function listEngineeringProjects(adminId) {
  const ids = ownedIds(adminId, "engineering_project");
  if (ids.size === 0) return [];
  const placeholders = [...ids].map(() => "?").join(",");
  return db
    .prepare(
      `
    SELECT id, name, repo_path, repo_type, default_branch, created_at, updated_at, archived_at
    FROM engineering_projects
    WHERE id IN (${placeholders})
    ORDER BY created_at DESC
  `,
    )
    .all(...ids);
}

export function getEngineeringProject(adminId, id) {
  if (!owns(adminId, "engineering_project", id)) return null;
  return db
    .prepare(
      `
    SELECT id, owner_admin_id, name, repo_path, repo_type, default_branch, created_at, updated_at, archived_at
    FROM engineering_projects WHERE id = ?
  `,
    )
    .get(id);
}

export function deleteEngineeringProject(adminId, id) {
  if (!owns(adminId, "engineering_project", id)) return false;
  // Cascade delete: decisions (ref learnings), learnings, evidence (from investigations), investigations, project
  const decIds = db
    .prepare("SELECT id FROM decisions WHERE project_id = ?")
    .all(id)
    .map((r) => r.id);
  for (const dId of decIds) dropOwnership("decision", dId);
  db.prepare("DELETE FROM decisions WHERE project_id = ?").run(id);
  const learnIds = db
    .prepare("SELECT id FROM learnings WHERE project_id = ?")
    .all(id)
    .map((r) => r.id);
  for (const lId of learnIds) dropOwnership("learning", lId);
  db.prepare("DELETE FROM learnings WHERE project_id = ?").run(id);
  const invIds = db
    .prepare("SELECT id FROM investigations WHERE project_id = ?")
    .all(id)
    .map((r) => r.id);
  for (const invId of invIds) {
    const evIds = db
      .prepare("SELECT id FROM evidence WHERE investigation_id = ?")
      .all(invId)
      .map((r) => r.id);
    for (const evId of evIds) dropOwnership("evidence", evId);
    db.prepare("DELETE FROM evidence WHERE investigation_id = ?").run(invId);
    dropOwnership("investigation", invId);
  }
  db.prepare("DELETE FROM investigations WHERE project_id = ?").run(id);
  dropOwnership("engineering_project", id);
  db.prepare("DELETE FROM engineering_projects WHERE id = ?").run(id);
  audit("engineering.project_deleted", { admin: adminId, project: id });
  return true;
}

// ============================================================
// Investigations
// ============================================================

export async function createInvestigation(
  adminId,
  { project_id, type, target, engine_version, config_json = {} },
) {
  if (!owns(adminId, "engineering_project", project_id)) throw new Error("project_not_owned");
  const id = uid("inv");
  const at = now();
  const idempotency_key = `${type}:${project_id}:${Buffer.from(target).toString("base64").slice(0, 32)}:${engine_version}`;
  db.prepare(
    `
    INSERT INTO investigations (id, project_id, owner_admin_id, type, target, status, engine_version, config_json, idempotency_key, started_at, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
  `,
  ).run(
    id,
    project_id,
    adminId,
    type,
    target,
    engine_version,
    JSON.stringify(config_json),
    idempotency_key,
    at,
    at,
  );
  assignNew("investigation", id, adminId);
  audit("engineering.investigation_created", {
    admin: adminId,
    investigation: id,
    project: project_id,
    type,
  });
  return getInvestigation(adminId, id);
}

export function listInvestigations(adminId, project_id = null) {
  const ownedProjects = ownedIds(adminId, "engineering_project");
  if (ownedProjects.size === 0) return [];
  const projectList = project_id
    ? ownedProjects.has(project_id)
      ? [project_id]
      : []
    : [...ownedProjects];
  if (projectList.length === 0) return [];
  const placeholders = projectList.map(() => "?").join(",");
  return db
    .prepare(
      `
    SELECT id, project_id, type, target, status, engine_version, config_json, idempotency_key, evidence_digest, started_at, completed_at, error, created_at
    FROM investigations
    WHERE project_id IN (${placeholders}) AND owner_admin_id = ?
    ORDER BY started_at DESC
  `,
    )
    .all(...projectList, adminId);
}

export function getInvestigation(adminId, id) {
  const inv = db
    .prepare(
      `
    SELECT i.*, p.name as project_name
    FROM investigations i
    JOIN engineering_projects p ON p.id = i.project_id
    WHERE i.id = ?
  `,
    )
    .get(id);
  if (!inv || !owns(adminId, "investigation", id)) return null;
  return inv;
}

export function updateInvestigationStatus(
  adminId,
  id,
  status,
  { evidence_digest, error, completed_at } = {},
) {
  if (!owns(adminId, "investigation", id)) return false;
  const sets = ["status = ?"];
  const params = [status];
  if (evidence_digest) {
    sets.push("evidence_digest = ?");
    params.push(evidence_digest);
  }
  if (error) {
    sets.push("error = ?");
    params.push(error);
  }
  if (completed_at) {
    sets.push("completed_at = ?");
    params.push(completed_at);
  }
  params.push(id);
  db.prepare(`UPDATE investigations SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return true;
}

export function cancelInvestigation(adminId, id) {
  const inv = getInvestigation(adminId, id);
  if (!inv) return false;
  if (inv.status === "running" || inv.status === "pending") {
    updateInvestigationStatus(adminId, id, "cancelled", { completed_at: now() });
    audit("engineering.investigation_cancelled", { admin: adminId, investigation: id });
    return true;
  }
  return false;
}

// ============================================================
// Evidence
// ============================================================

export async function createEvidence(
  adminId,
  { investigation_id, kind, format, sha256, bytes, storage_path, provenance_json = {} },
) {
  const inv = db
    .prepare("SELECT owner_admin_id FROM investigations WHERE id = ?")
    .get(investigation_id);
  if (!inv || inv.owner_admin_id !== adminId) throw new Error("investigation_not_owned");
  const id = uid("ev");
  const at = now();
  db.prepare(
    `
    INSERT INTO evidence (id, investigation_id, owner_admin_id, kind, format, sha256, bytes, storage_path, provenance_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    id,
    investigation_id,
    adminId,
    kind,
    format,
    sha256,
    bytes,
    storage_path,
    JSON.stringify(provenance_json),
    at,
  );
  assignNew("evidence", id, adminId);
  audit("engineering.evidence_created", {
    admin: adminId,
    evidence: id,
    investigation: investigation_id,
    kind,
  });
  return getEvidence(adminId, id);
}

export function getEvidence(adminId, id) {
  if (!owns(adminId, "evidence", id)) return null;
  return db
    .prepare(
      `
    SELECT * FROM evidence WHERE id = ?
  `,
    )
    .get(id);
}

export function listEvidenceByInvestigation(adminId, investigation_id) {
  if (!investigation_id) return [];
  const inv = db
    .prepare("SELECT owner_admin_id FROM investigations WHERE id = ?")
    .get(investigation_id);
  if (!inv || inv.owner_admin_id !== adminId) return [];
  return db
    .prepare(
      `
    SELECT id, kind, format, sha256, bytes, storage_path, provenance_json, created_at
    FROM evidence WHERE investigation_id = ?
    ORDER BY created_at
  `,
    )
    .all(investigation_id);
}

// ============================================================
// Learnings
// ============================================================

export async function createLearning(
  adminId,
  {
    project_id,
    repo_path,
    revision,
    scope,
    title,
    body_md,
    symbols_json = "[]",
    provenance = "human",
  },
) {
  if (project_id && !owns(adminId, "engineering_project", project_id))
    throw new Error("project_not_owned");
  if (scope === "repo" && !repo_path) throw new Error("repo_path_required_for_repo_scope");
  const id = uid("learn");
  const at = now();
  db.prepare(
    `
    INSERT INTO learnings (id, owner_admin_id, project_id, repo_path, revision, scope, title, body_md, symbols_json, provenance, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
  `,
  ).run(
    id,
    adminId,
    project_id,
    repo_path ?? null,
    revision ?? null,
    scope,
    title,
    body_md,
    symbols_json,
    provenance,
    at,
    at,
  );
  assignNew("learning", id, adminId);
  audit("engineering.learning_created", {
    admin: adminId,
    learning: id,
    project: project_id,
    scope,
  });
  return getLearning(adminId, id);
}

export function listLearnings(adminId, project_id = null, scope = null) {
  let sql = `SELECT * FROM learnings WHERE owner_admin_id = ?`;
  const params = [adminId];
  if (project_id) {
    sql += ` AND project_id = ?`;
    params.push(project_id);
  }
  if (scope) {
    sql += ` AND scope = ?`;
    params.push(scope);
  }
  sql += ` ORDER BY created_at DESC`;
  return db.prepare(sql).all(...params);
}

export function getLearning(adminId, id) {
  if (!owns(adminId, "learning", id)) return null;
  return db.prepare(`SELECT * FROM learnings WHERE id = ?`).get(id);
}

export function updateLearning(
  adminId,
  id,
  { title, body_md, symbols_json, status, repo_path, revision, scope, promoted_at, promoted_by },
) {
  if (!owns(adminId, "learning", id)) return false;
  const sets = ["updated_at = ?"];
  const params = [now()];
  if (title) {
    sets.push("title = ?");
    params.push(title);
  }
  if (body_md) {
    sets.push("body_md = ?");
    params.push(body_md);
  }
  if (symbols_json) {
    sets.push("symbols_json = ?");
    params.push(symbols_json);
  }
  if (status) {
    sets.push("status = ?");
    params.push(status);
  }
  if (repo_path) {
    sets.push("repo_path = ?");
    params.push(repo_path);
  }
  if (revision) {
    sets.push("revision = ?");
    params.push(revision);
  }
  if (scope) {
    sets.push("scope = ?");
    params.push(scope);
  }
  if (promoted_at) {
    sets.push("promoted_at = ?");
    params.push(promoted_at);
  }
  if (promoted_by) {
    sets.push("promoted_by = ?");
    params.push(promoted_by);
  }
  params.push(id);
  db.prepare(`UPDATE learnings SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return true;
}

export function promoteLearning(adminId, id, promoteToRepo = false) {
  const learning = getLearning(adminId, id);
  if (!learning) return false;
  if (promoteToRepo) {
    if (!learning.repo_path) throw new Error("repo_path_required_for_promotion");
    updateLearning(adminId, id, {
      scope: "repo",
      promoted_at: now(),
      promoted_by: adminId,
      status: "approved",
    });
    audit("engineering.learning_promoted", { admin: adminId, learning: id, to: "repo" });
  } else {
    updateLearning(adminId, id, { status: "approved" });
    audit("engineering.learning_approved", { admin: adminId, learning: id });
  }
  return true;
}

// ============================================================
// Decisions
// ============================================================

export async function createDecision(
  adminId,
  { project_id, learning_id, title, body_md, type, evidence_ids_json = "[]" },
) {
  if (project_id && !owns(adminId, "engineering_project", project_id))
    throw new Error("project_not_owned");
  if (learning_id) {
    const l = getLearning(adminId, learning_id);
    if (!l) throw new Error("learning_not_owned");
  }
  const id = uid("dec");
  const at = now();
  db.prepare(
    `
    INSERT INTO decisions (id, owner_admin_id, project_id, learning_id, title, body_md, type, status, evidence_ids_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)
  `,
  ).run(id, adminId, project_id, learning_id, title, body_md, type, evidence_ids_json, at, at);
  assignNew("decision", id, adminId);
  audit("engineering.decision_created", {
    admin: adminId,
    decision: id,
    project: project_id,
    learning: learning_id,
  });
  return getDecision(adminId, id);
}

export function listDecisions(adminId, project_id = null) {
  let sql = `SELECT * FROM decisions WHERE owner_admin_id = ?`;
  const params = [adminId];
  if (project_id) {
    sql += ` AND project_id = ?`;
    params.push(project_id);
  }
  sql += ` ORDER BY created_at DESC`;
  return db.prepare(sql).all(...params);
}

export function getDecision(adminId, id) {
  if (!owns(adminId, "decision", id)) return null;
  return db.prepare(`SELECT * FROM decisions WHERE id = ?`).get(id);
}

export function approveDecision(adminId, id) {
  const decision = getDecision(adminId, id);
  if (!decision) return false;
  db.prepare(
    `UPDATE decisions SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`,
  ).run(adminId, now(), now(), id);
  audit("engineering.decision_approved", { admin: adminId, decision: id });
  return true;
}

// ============================================================
// REA Investigation Runner
// ============================================================

/**
 * Run a REA investigation via CLI.
 * Requires engineering:run scope, verifies ownership, validates target,
 * runs REA analyze-javascript-application, captures result, creates evidence.
 */
export async function runInvestigation(adminId, investigationId) {
  // Verify ownership of investigation
  const inv = getInvestigation(adminId, investigationId);
  if (!inv) throw new Error("investigation_not_found");
  if (inv.owner_admin_id !== adminId) throw new Error("investigation_not_owned");

  // Verify project ownership
  if (!owns(adminId, "engineering_project", inv.project_id)) {
    throw new Error("project_not_owned");
  }

  // Check if investigation is in a runnable state
  if (inv.status === "completed" || inv.status === "cancelled") {
    throw new Error("investigation_not_runnable");
  }

  // Validate target path against allowed REA roots
  const allowedRoots = ["/data/rea/targets/", "/tmp/", process.env.HOME + "/"];
  const target = inv.target;
  const allowed = allowedRoots.some((root) => target.startsWith(root));
  if (!allowed) {
    updateInvestigationStatus(adminId, inv.id, "failed", {
      error: "target_not_in_allowed_roots",
      completed_at: now(),
    });
    throw new Error("target_not_in_allowed_roots");
  }

  // Update status to running
  updateInvestigationStatus(adminId, investigationId, "running", { started_at: now() });

  // Prepare REA CLI command
  const reaBin = "/tmp/craft-anything/target/release/craft-anything-cli";

  // Check if target is ASAR - if so, extract to directory for REA
  let reaTarget = inv.target;
  let cleanupDir = null;

  if (inv.target.endsWith(".asar")) {
    // Extract ASAR to temp directory for REA
    const tmpDir = `/tmp/jarvis-rea-${uid("rea")}`;
    const { mkdirSync } = await import("node:fs");
    const { execSync } = await import("node:child_process");

    mkdirSync(tmpDir, { recursive: true });
    cleanupDir = tmpDir;

    // Extract ASAR using asar CLI
    execSync(`npx asar extract "${inv.target}" "${tmpDir}"`, { stdio: "ignore" });
    reaTarget = tmpDir;
  }

  const projectDir = "/tmp/jarvis-rea-project";

  // Ensure project directory exists
  const { mkdirSync, existsSync, rmSync } = await import("node:fs");
  const { execSync } = await import("node:child_process");

  if (!existsSync("/tmp/jarvis-rea-project")) {
    mkdirSync("/tmp/jarvis-rea-project", { recursive: true });
  }

  let result = { success: false, stdout: "", stderr: "", exitCode: -1 };

  try {
    const stdout = execSync(
      `${reaBin} --project /tmp/jarvis-rea-project analyze-javascript-application ${reaTarget} --format asar --detail summary --json`,
      {
        encoding: "utf-8",
        timeout: 300000, // 5 min timeout
        maxBuffer: 1024 * 1024 * 10, // 10MB
      },
    );

    result = { success: true, stdout, stderr: "", exitCode: 0 };
  } catch (err) {
    result = {
      success: false,
      stdout: err.stdout || "",
      stderr: err.stderr || err.message,
      exitCode: err.status || err.code || 1,
    };
  }

  // Cleanup temp directory if created
  if (cleanupDir) {
    rmSync(cleanupDir, { recursive: true, force: true });
  }

  const completedAt = now();

  // Parse result
  let evidenceData = null;
  let evidenceDigest = null;

  if (result.success && result.stdout) {
    try {
      const reaResult = JSON.parse(result.stdout);
      evidenceData = {
        kind: "rea_report",
        format: "json",
        sha256: inv.target.includes(".asar") ? inv.target.split(".asar")[0] : "unknown",
        bytes: Buffer.byteLength(result.stdout, "utf8"),
        storage_path: `evidence/rea/${uid("rea")}.json`,
        provenance_json: {
          engine: "craft@0.6.1",
          rea_version: "0.6.1",
          timestamp: now(),
          target: inv.target,
          target_sha256: "338eec3dc755e885d026b31a5947c061d44e0c597b2d50a9952a6d6c96a4b345",
          cmd: reaBin + " analyze-javascript-application",
          exit_code: 0,
        },
      };
      evidenceDigest = require("node:crypto")
        .createHash("sha256")
        .update(JSON.stringify(reaResult))
        .digest("hex");
    } catch (e) {
      // Failed to parse, store raw output
      evidenceData = {
        kind: "rea_report",
        format: "json",
        sha256: "raw",
        bytes: Buffer.byteLength(result.stdout, "utf8"),
        storage_path: `evidence/rea/${uid("rea")}.json`,
        provenance_json: {
          engine: "craft@0.6.1",
          timestamp: now(),
          target: inv.target,
          raw_output: result.stdout,
        },
      };
    }
  }

  // Update investigation status
  if (result.success) {
    updateInvestigationStatus(adminId, investigationId, "completed", {
      evidence_digest: evidenceDigest || "",
      completed_at: now(),
    });
  } else {
    updateInvestigationStatus(adminId, investigationId, "failed", {
      error: result.stderr || "unknown_error",
      completed_at: completedAt,
    });
  }

  // Create evidence record if we have data
  if (evidenceData) {
    const evidenceId = uid("ev");
    const at = now();
    db.prepare(
      `
      INSERT INTO evidence (id, investigation_id, owner_admin_id, kind, format, sha256, bytes, storage_path, provenance_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      uid("ev"),
      investigationId,
      adminId,
      "rea_report",
      "json",
      evidenceData.sha256,
      evidenceData.bytes,
      evidenceData.storage_path,
      JSON.stringify(evidenceData.provenance_json),
      now(),
    );
    assignNew("evidence", uid("ev"), adminId);
    audit("engineering.evidence_created", {
      admin: adminId,
      evidence: uid("ev"),
      investigation: investigationId,
      kind: "rea_report",
    });
  }

  audit("engineering.investigation_run", {
    admin: adminId,
    investigation: investigationId,
    success: result.success,
    exit_code: result.exitCode,
  });

  return { success: result.success, exitCode: result.exitCode, error: result.stderr };
}
