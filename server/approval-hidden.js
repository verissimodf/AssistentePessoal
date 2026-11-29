import { AuthError, isVerifiedAdmin } from "./auth.js";

// The caller supplies the verified session principal and the database's audit function.
// A tombstone hides the item from the queue without touching its decision or evidence.
export function hideDeniedApproval(db, audit, id, principal) {
  if (!isVerifiedAdmin(principal)) throw new AuthError(403, "forbidden");
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare(
        `SELECT a.status FROM approvals a
      JOIN ownership o ON o.resource_type = 'approval' AND o.resource_id = a.id
      WHERE a.id = ? AND o.owner_admin_id = ?`,
      )
      .get(id, principal.adminId);
    if (!row) throw new AuthError(404, "not_found");
    if (row.status !== "denied") throw new AuthError(409, "not_denied");
    const result = db
      .prepare(
        `INSERT OR IGNORE INTO approval_hidden (approval_id, hidden_by, hidden_at)
      VALUES (?, ?, ?)`,
      )
      .run(id, principal.adminId, new Date().toISOString());
    if (result.changes) audit("approval.hidden", { approvalId: id, adminId: principal.adminId });
    db.exec("COMMIT");
    return { ok: true };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
