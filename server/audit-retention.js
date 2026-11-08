// Compactação limitada da trilha de auditoria.
//
// `audit` é append-only por design (trigger `trg_audit_no_delete`). Para que um ator externo
// não cresça o SQLite sem teto (ex.: webhook público rejeitado em massa), as linhas mais
// antigas são arquivadas em disco e só então removidas — dentro de uma transação, abrindo o
// portão `audit_retention_gate` apenas durante o DELETE. Qualquer outra remoção continua
// abortada pelo trigger.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_MAX_ROWS = 200_000;
const DEFAULT_KEEP_RATIO = 0.8;

function positiveInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/**
 * @returns {{skipped:boolean,total:number,deleted?:number,archived?:number,file?:string,reason?:string}}
 */
export function runAuditRetention(db, dataDir, { maxRows, keepRows } = {}) {
  const cap =
    positiveInt(maxRows) ?? positiveInt(process.env.JARVIS_AUDIT_MAX_ROWS) ?? DEFAULT_MAX_ROWS;
  const keep = positiveInt(keepRows) ?? Math.max(1, Math.floor(cap * DEFAULT_KEEP_RATIO));

  const total = db.prepare("SELECT COUNT(*) AS n FROM audit").get().n;
  if (total <= cap) return { skipped: true, total, reason: "below_cap" };

  // id da linha mais nova que ainda será removida (as `keep` mais recentes ficam).
  const cutoff = db.prepare("SELECT id FROM audit ORDER BY id DESC LIMIT 1 OFFSET ?").get(keep);
  if (!cutoff) return { skipped: true, total, reason: "nothing_to_trim" };

  const rows = db
    .prepare("SELECT id, at, kind, detail FROM audit WHERE id <= ? ORDER BY id")
    .all(cutoff.id);
  if (!rows.length) return { skipped: true, total, reason: "nothing_to_trim" };

  const dir = join(dataDir, "backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = join(dir, `audit-archive-${stamp}.jsonl`);
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE audit_retention_gate SET open = 1 WHERE id = 1").run();
    const deleted = db.prepare("DELETE FROM audit WHERE id <= ?").run(cutoff.id).changes;
    db.prepare("UPDATE audit_retention_gate SET open = 0 WHERE id = 1").run();
    db.exec("COMMIT");
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {}
    return { skipped: false, total, deleted, archived: rows.length, file };
  } catch (e) {
    try {
      db.exec("ROLLBACK");
      db.prepare("UPDATE audit_retention_gate SET open = 0 WHERE id = 1").run();
    } catch {}
    throw e;
  }
}
