// @ts-check
// Process-local proof is created only alongside the atomic insertion, never from existing rows.
// Durable proof (v40) is recorded in the same transaction: it survives restart; legacy rows
// without a valid proof stay blocked. Key absence throws here and rolls the tx back (fail-closed).
import { db, now, uid, insertApprovalAction } from "./db.js";
import { assignNew, tx } from "./ownership.js";
import { recordApprovalProof } from "./approval-proof.js";

const freshApprovals = new Map();

/**
 * @param {{ ownerId: string, command: string, action?: unknown,
 *   correlation?: string | null, workflowRunId?: string | null, id?: string }} opts
 * @returns {string} id da aprovação criada
 */
export function createPendingApproval({
  ownerId,
  command,
  action = null,
  correlation = null,
  workflowRunId = null,
  id = uid(),
}) {
  tx(() => {
    // Serializado com cancelWfRun: nenhuma aprovação correlacionada nasce após o cancelamento.
    const workflow = /** @type {{ owner_admin_id: string, status: string } | undefined} */ (
      correlation &&
        db.prepare("SELECT owner_admin_id, status FROM wf_runs WHERE id = ?").get(correlation)
    );
    if (
      (workflowRunId &&
        (workflowRunId !== correlation || !workflow || workflow.status !== "running")) ||
      (workflow && (workflow.owner_admin_id !== ownerId || workflow.status === "cancelled"))
    )
      throw new Error("wf_approval_run_not_running");
    db.prepare(
      "INSERT INTO approvals (id, command, status, created_at) VALUES (?, ?, 'pending', ?)",
    ).run(id, command, now());
    if (action) insertApprovalAction(id, action, correlation);
    assignNew("approval", id, ownerId);
    // Prova HMAC sobre o estado congelado (id, owner, comando, ação como gravada), atômica com a criação.
    const storedAction =
      db.prepare("SELECT action FROM approval_actions WHERE approval_id = ?").get(id)?.action ??
      null;
    recordApprovalProof(id, ownerId, command, storedAction);
  });
  const storedAction =
    db.prepare("SELECT action FROM approval_actions WHERE approval_id = ?").get(id)?.action ?? null;
  freshApprovals.set(id, { ownerId, command, storedAction });
  return id;
}

export function isFreshApproval(id, ownerId, command, storedAction) {
  const fresh = freshApprovals.get(id);
  return (
    !!fresh &&
    fresh.ownerId === ownerId &&
    fresh.command === command &&
    fresh.storedAction === storedAction
  );
}

export function forgetFreshApproval(id) {
  freshApprovals.delete(id);
}
