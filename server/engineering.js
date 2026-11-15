// Engineering Lab (JARVIS-Engenharia) — Phase 1
// Database operations for engineering_projects, investigations, evidence, learnings, decisions
// Ownership enforced via ownership table (principal_admin_id)
import { db, now, uid, audit, DATA_DIR, insertApprovalAction } from "./db.js";
import { assignNew, owns, ownerOf, ownedIds, dropOwnership, tx } from "./ownership.js";
import { reaResolvePath, parseReaRoots, reaFingerprint, reaRun, reaCommandOk } from "./tools.js";
import { getSettings } from "./settings.js";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";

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
    SELECT i.id, i.project_id, i.type, i.target, i.status, i.engine_version,
           i.config_json, i.idempotency_key, i.evidence_digest, i.started_at,
           i.completed_at, i.error, i.created_at,
           (SELECT e.id FROM evidence e
             WHERE e.investigation_id = i.id
             ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS evidence_id
    FROM investigations i
    WHERE i.project_id IN (${placeholders}) AND i.owner_admin_id = ?
    ORDER BY i.started_at DESC
  `,
    )
    .all(...projectList, adminId);
}

export function getInvestigation(adminId, id) {
  const inv = db
    .prepare(
      `
    SELECT i.id, i.project_id, i.owner_admin_id, i.type, i.target, i.status,
           i.engine_version, i.config_json, i.idempotency_key, i.evidence_digest,
           i.started_at, i.completed_at, i.error, i.created_at,
           p.name as project_name,
           (SELECT e.id FROM evidence e
             WHERE e.investigation_id = i.id
             ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS evidence_id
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
  { evidence_digest, error, completed_at, started_at } = {},
) {
  if (!owns(adminId, "investigation", id)) return false;
  const sets = ["status = ?"];
  const params = [status];
  if (evidence_digest) {
    sets.push("evidence_digest = ?");
    params.push(evidence_digest);
  }
  if (started_at) {
    sets.push("started_at = ?");
    params.push(started_at);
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
 * Run a REA investigation via the REA integration (tools.js).
 * Requires engineering:run scope, verifies ownership, validates target via REA roots,
 * enqueues human approval, and on approval runs `rea analyze-javascript-application --json`.
 * Evidence is written atomically with single ID; investigation marked completed only
 * when execution succeeds, artifact is valid, file persisted, hash computed,
 * evidence record created, and ownership linked to same ID.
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
  if (inv.status !== "pending") {
    return { success: false, error: "investigation_not_runnable" };
  }

  // Validate target path against REA configured roots
  const settings = getSettings(adminId);
  const reaCfg = settings?.integrations?.rea;
  if (!reaCfg?.enabled) {
    updateInvestigationStatus(adminId, inv.id, "failed", {
      error: "rea_integration_disabled",
      completed_at: now(),
    });
    throw new Error("rea_integration_disabled");
  }

  const v = reaResolvePath(inv.target, reaCfg);
  if (!v.ok) {
    updateInvestigationStatus(adminId, inv.id, "failed", {
      error: v.reason,
      completed_at: now(),
    });
    throw new Error(v.reason);
  }

  // Generate single evidence ID for atomic creation
  const evidenceId = uid("ev");
  const evidenceFile = `rea-${evidenceId}.json`;
  const evidenceRelPath = `rea/${evidenceFile}`;
  const evidenceAbsPath = join(DATA_DIR, evidenceRelPath);

  // Queue human approval with frozen action (path, file, fingerprint, evidenceId)
  const approvalId = await queueReaApproval(
    adminId,
    investigationId,
    v.abs,
    evidenceFile,
    evidenceId,
  );

  // Update investigation with running status
  updateInvestigationStatus(adminId, investigationId, "running", {
    started_at: now(),
  });

  // Return early - execution happens asynchronously via resolveApproval
  return { success: true, approvalId, evidenceId };
}

/**
 * Queue REA analysis approval with fixed action payload.
 * Returns approval ID.
 */
function queueReaApproval(adminId, investigationId, absPath, evidenceFile, evidenceId) {
  const fingerprint = reaFingerprint(absPath, evidenceFile);
  const evidenceRelPath = `rea/${evidenceFile}`;
  const action = {
    kind: "rea_analyze",
    path: absPath,
    file: evidenceFile,
    fingerprint,
    investigationId,
    evidenceId,
  };
  const summary = `Analisar com REA (${absPath}) → data/${evidenceRelPath}`;

  // Use transaction to atomically create approval and action
  let approvalId;
  tx(() => {
    approvalId = uid("appr");
    const at = now();
    db.prepare(
      "INSERT INTO approvals (id, command, status, created_at) VALUES (?, ?, 'pending', ?)",
    ).run(approvalId, summary, at);
    insertApprovalAction(approvalId, action, null);
    assignNew("approval", approvalId, adminId);
  });

  audit("engineering.rea_approval_requested", {
    admin: adminId,
    approval: approvalId,
    investigation: investigationId,
    target: absPath,
  });

  return approvalId;
}

/**
 * Finalize REA investigation after human approval and REA execution.
 * Called by resolveApproval after reaAnalyzeApproved() completes successfully.
 * Expects action containing: investigationId, evidenceId, file, fingerprint, path
 * and reaEvidence containing the result from reaAnalyzeApproved().
 * Returns { success, evidenceId, evidenceDigest, error }.
 *
 * A relação investigation → evidence vive em `evidence.investigation_id`; não existe
 * `investigations.evidence_id` no schema. O vínculo é gravado na mesma transação que
 * conclui a investigação para que uma falha de persistência não deixe `running` nem
 * evidência órfã.
 */
export async function finalizeReaInvestigation(adminId, action, reaEvidence) {
  const investigationId = action?.investigationId;
  if (!investigationId) return { success: false, error: "missing_investigation" };

  const inv = getInvestigation(adminId, investigationId);
  if (!inv || inv.owner_admin_id !== adminId) {
    return { success: false, error: "investigation_not_owned" };
  }

  const markFailed = (error) => {
    updateInvestigationStatus(adminId, investigationId, "failed", {
      error,
      completed_at: now(),
    });
    audit("engineering.investigation_failed", {
      admin: adminId,
      investigation: investigationId,
      error,
    });
    return { success: false, error };
  };

  // Só finaliza a execução que ainda está em andamento. Estados terminais não podem
  // ser sobrescritos por uma aprovação atrasada.
  if (inv.status !== "running") {
    return { success: false, error: "investigation_not_running" };
  }

  // O projeto vem da investigação, não do payload congelado da aprovação. Isso
  // preserva aprovações antigas e impede que um action adulterado troque o dono.
  if (!owns(adminId, "engineering_project", inv.project_id)) {
    return markFailed("project_not_owned");
  }

  const evidenceId = action?.evidenceId;
  const evidenceFile = String(action?.file ?? "");
  if (!evidenceId || !evidenceFile) {
    return markFailed("invalid_approval_action");
  }

  const sha256 = reaEvidence?.sha256;
  if (!sha256 || !reaEvidence?.bytes) {
    return markFailed("rea_no_valid_evidence");
  }

  const evidenceRelPath = `rea/${evidenceFile}`;
  const evidenceAbsPath = join(DATA_DIR, evidenceRelPath);

  // Read and verify artifact
  let artifactContent;
  try {
    artifactContent = readFileSync(evidenceAbsPath, "utf8");
  } catch {
    return markFailed("evidence_file_missing");
  }
  const computedSha256 = createHash("sha256").update(artifactContent).digest("hex");
  if (sha256 !== computedSha256) {
    return markFailed("artifact_hash_mismatch");
  }
  const evidenceBytes = Buffer.byteLength(artifactContent, "utf8");

  try {
    tx(() => {
      db.prepare(
        `
        INSERT INTO evidence (id, investigation_id, owner_admin_id, kind, format, sha256, bytes, storage_path, provenance_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      ).run(
        evidenceId,
        investigationId,
        adminId,
        "rea_report",
        "json",
        computedSha256,
        evidenceBytes,
        evidenceRelPath,
        JSON.stringify({
          engine: "rea",
          timestamp: now(),
          target: action.path,
          evidence_id: reaEvidence.providerEvidenceId,
          target_sha256: reaEvidence.subjectSha256 ?? null,
          cmd: "rea analyze-javascript-application",
          exit_code: reaEvidence.exitCode ?? 0,
          artifact_sha256: computedSha256,
        }),
        now(),
      );
      assignNew("evidence", evidenceId, adminId);

      // A relação é evidence.investigation_id. O update abaixo só grava colunas reais
      // do schema (status, evidence_digest, completed_at).
      const updated = updateInvestigationStatus(adminId, investigationId, "completed", {
        evidence_digest: computedSha256,
        completed_at: now(),
      });
      if (!updated) throw new Error("failed_to_update_investigation_status");
    });
  } catch (e) {
    return markFailed(e.message || "finalization_error");
  }

  audit("engineering.evidence_created", {
    admin: adminId,
    evidence: evidenceId,
    investigation: investigationId,
    kind: "rea_report",
    sha256: computedSha256,
  });

  return { success: true, evidenceId, evidenceDigest: computedSha256 };
}
