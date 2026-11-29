// Fixtura de restart genuíno: roda em processo próprio, cria uma aprovação pendente com prova
// durável e imprime o id. O processo pai (estado de módulo novo) resolve depois — prova a
// sobrevivência a um restart real, não apenas a reimportação.
const dataDir = process.argv[2];
const ownerId = process.argv[3];
if (!dataDir || !ownerId) {
  console.error("uso: node approval-proof-restart.mjs <dataDir> <ownerAdminId>");
  process.exit(2);
}
process.env.JARVIS_DATA_DIR = dataDir;
const { db, uid } = await import("../../server/db.js");
const { createPendingApproval } = await import("../../server/approval-queue.js");
const id = uid();
createPendingApproval({
  ownerId,
  id,
  command: "echo restart-ok",
  action: { kind: "run_command", command: "echo restart-ok" },
});
const proof = db.prepare("SELECT proof FROM approval_proofs WHERE approval_id = ?").get(id);
if (!proof) {
  console.error("prova não gravada");
  process.exit(1);
}
console.log(id);
