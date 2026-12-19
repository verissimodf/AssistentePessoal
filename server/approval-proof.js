// @ts-check
// Prova HMAC durável (v40): vincula aprovação ↔ owner ↔ comando ↔ ação congelada, de forma que
// a aprovação sobrevive a restart e registros legados/adulterados sem prova válida são bloqueados.
// Chave derivada de domínio separado (approval-proof-v1) via secret-crypto; ausência de chave é
// fail-closed: nada é criado e nenhuma verificação passa (nunca recria a chave aqui).
// A prova é gravada na MESMA transação que cria a aprovação e revalidada atomicamente no claim.
import { createHmac, timingSafeEqual } from "node:crypto";
import { db, DATA_DIR } from "./db.js";
import { deriveKey } from "./secret-crypto.js";

const PROOF_DOMAIN = "approval-proof-v1";

// Framing com prefixo de comprimento: campos com "\n" ou "|" não geram ambiguidade.
const field = (s) => `${String(s ?? "").length}:${String(s ?? "")}`;

function sign(id, ownerId, command, storedAction) {
  // Vinculada ao DATA_DIR do banco (não ao default do módulo, que pode ser avaliado antes do env).
  const key = deriveKey(PROOF_DOMAIN, { dataDir: DATA_DIR, createKey: false }); // lança master_key_missing se ausente
  const msg = [id, ownerId, command, storedAction ?? ""].map(field).join("|");
  return createHmac("sha256", key).update(msg).digest("hex");
}

/** Grava a prova. Sem chave disponível, lança e a transação do chamador é revertida (fail-closed). */
export function recordApprovalProof(id, ownerId, command, storedAction) {
  db.prepare(
    "INSERT INTO approval_proofs (approval_id, proof, owner_admin_id, created_at) VALUES (?, ?, ?, ?)",
  ).run(id, sign(id, ownerId, command, storedAction), ownerId, new Date().toISOString());
}

/**
 * True somente com prova válida e valores idênticos aos conferidos pelo chamador.
 * Registro ausente, chave ausente/inválida ou divergência de qualquer campo → false.
 */
export function approvalProofValid(id, ownerId, command, storedAction) {
  try {
    const row = db.prepare("SELECT proof FROM approval_proofs WHERE approval_id = ?").get(id);
    if (!row || typeof row.proof !== "string") return false;
    const expected = sign(id, ownerId, command, storedAction);
    if (row.proof.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(row.proof, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false; // master_key_missing/unavailable/invalid: fail-closed
  }
}

// Resolve o vínculo a partir das tabelas autoritativas; o marcador e a correlação também devem coincidir.
export function workflowApprovalBinding(id, ownerId, resolved = false) {
  const row = db
    .prepare(
      `SELECT n.id AS node, n.run_id AS run, a.action, a.correlation_id
    FROM wf_node_executions n JOIN wf_runs r ON r.id = n.run_id
    JOIN approval_actions a ON a.approval_id = n.approval_id
    JOIN ownership o ON o.resource_type = 'approval' AND o.resource_id = n.approval_id
    WHERE n.approval_id = ? AND n.node_type = 'approval'
      AND ((n.status = 'waiting_approval' AND r.status = 'waiting_approval')
        OR (? = 1 AND n.status = 'completed' AND r.status = 'running'))
      AND r.owner_admin_id = ? AND o.owner_admin_id = ?`,
    )
    .all(id, resolved ? 1 : 0, ownerId, ownerId);
  if (row.length !== 1) return null;
  try {
    const action = JSON.parse(String(row[0].action));
    return action?.kind === "approval" &&
      action.workflow_node === row[0].node &&
      row[0].correlation_id === row[0].run
      ? row[0]
      : null;
  } catch {
    return null;
  }
}

function resolutionSign(id, ownerId, decision, run, node) {
  const key = deriveKey("workflow-approval-resolution-v1", { dataDir: DATA_DIR, createKey: false });
  return createHmac("sha256", key)
    .update([id, ownerId, decision, run, node].map(field).join("|"))
    .digest("hex");
}

// Caller must be inside the same transaction as the terminal status update.
export function recordWorkflowResolution(id, ownerId, decision, binding) {
  db.prepare("INSERT INTO workflow_approval_resolutions (approval_id, proof) VALUES (?, ?)").run(
    id,
    resolutionSign(id, ownerId, decision, binding.run, binding.node),
  );
}

export function workflowResolutionValid(id, ownerId, decision, run, node) {
  try {
    const binding = workflowApprovalBinding(id, ownerId, true);
    if (
      !binding ||
      binding.run !== run ||
      binding.node !== node ||
      !approvalProofFromDb(id) ||
      db.prepare("SELECT status FROM approvals WHERE id = ?").get(id)?.status !== decision
    )
      return false;
    const proof = db
      .prepare("SELECT proof FROM workflow_approval_resolutions WHERE approval_id = ?")
      .get(id)?.proof;
    const expected = resolutionSign(id, ownerId, decision, run, node);
    if (typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof)) return false;
    return timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

/** Revalida a autoridade de criação lendo owner/comando/ação do banco. */
export function approvalProofFromDb(id) {
  const owner =
    db
      .prepare(
        "SELECT owner_admin_id FROM ownership WHERE resource_type = 'approval' AND resource_id = ?",
      )
      .get(id)?.owner_admin_id ?? null;
  const command = db.prepare("SELECT command FROM approvals WHERE id = ?").get(id)?.command ?? null;
  const storedAction =
    db.prepare("SELECT action FROM approval_actions WHERE approval_id = ?").get(id)?.action ?? null;
  if (owner == null || command == null) return false;
  return approvalProofValid(id, owner, command, storedAction);
}
