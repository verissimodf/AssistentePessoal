import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrate, snapshotContent } from "../server/migrations.js";

const dir = mkdtempSync(join(tmpdir(), "jarvis-hidden-"));
process.env.JARVIS_DATA_DIR = dir;
const { db, auth, audit, listApprovals } = await import("../server/db.js");
const { hideDeniedApproval } = await import("../server/approval-hidden.js");
const pw = "senha-muito-forte-1";
auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "ana", password: pw });
const login = auth.login({ username: "ana", password: pw });
const principal = auth.validateSession(login.sid);
auth.createAdmin(principal, { username: "bia", password: pw, currentPassword: pw });
const other = auth.validateSession(auth.login({ username: "bia", password: pw }).sid);

function add(id, status, owner = principal.adminId) {
  db.prepare(
    "INSERT INTO approvals (id, command, status, output, created_at) VALUES (?, 'private', ?, 'evidence', 't')",
  ).run(id, status);
  if (owner)
    db.prepare(
      "INSERT INTO ownership (resource_type, resource_id, owner_admin_id, assigned_at, origin) VALUES ('approval', ?, ?, 't', 'created')",
    ).run(id, owner);
}

test("owner, status, idempotência, evidência e rollback da auditoria", () => {
  add("denied", "denied");
  add("pending", "pending");
  add("unowned", "denied", null);
  assert.throws(
    () => hideDeniedApproval(db, audit, "denied", { adminId: principal.adminId }),
    /forbidden/,
  );
  assert.throws(() => hideDeniedApproval(db, audit, "denied", other), /not_found/);
  assert.throws(() => hideDeniedApproval(db, audit, "unowned", principal), /not_found/);
  assert.throws(() => hideDeniedApproval(db, audit, "missing", principal), /not_found/);
  assert.throws(() => hideDeniedApproval(db, audit, "pending", principal), /not_denied/);
  assert.throws(
    () =>
      hideDeniedApproval(
        db,
        () => {
          throw new Error("audit failed");
        },
        "denied",
        principal,
      ),
    /audit failed/,
  );
  assert.equal(db.prepare("SELECT COUNT(*) n FROM approval_hidden").get().n, 0);
  hideDeniedApproval(db, audit, "denied", principal);
  hideDeniedApproval(db, audit, "denied", principal);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE kind='approval.hidden'").get().n, 1);
  assert.equal(
    db.prepare("SELECT output FROM approvals WHERE id='denied'").get().output,
    "evidence",
  );
  assert.equal(
    listApprovals(principal.adminId).some((r) => r.id === "denied"),
    false,
  );
  assert.equal(
    listApprovals(principal.adminId).some((r) => r.id === "pending"),
    true,
  );
});

test("upgrade 38→39 é aditivo e falha faz rollback", () => {
  const d = mkdtempSync(join(tmpdir(), "jarvis-hidden-mig-"));
  const x = new DatabaseSync(join(d, "test.db"));
  try {
    x.exec(
      "CREATE TABLE approvals (id TEXT PRIMARY KEY, command TEXT, status TEXT, output TEXT, created_at TEXT); CREATE TABLE audit (id INTEGER PRIMARY KEY, at TEXT, kind TEXT, detail TEXT); INSERT INTO approvals VALUES ('a','cmd','denied','proof','t'); PRAGMA user_version=38;",
    );
    const before = snapshotContent(x);
    assert.throws(
      () =>
        migrate(x, d, { migrations: MIGRATIONS.filter((m) => m.version === 39), failAfterSql: 39 }),
      /desfeita/,
    );
    assert.equal(x.prepare("PRAGMA user_version").get().user_version, 38);
    assert.equal(
      x.prepare("SELECT name FROM sqlite_master WHERE name='approval_hidden'").get(),
      undefined,
    );
    const result = migrate(x, d, { migrations: MIGRATIONS.filter((m) => m.version === 39) });
    assert.ok(result.backup);
    assert.deepEqual(snapshotContent(x), before);
    assert.equal(
      migrate(x, d, { migrations: MIGRATIONS.filter((m) => m.version === 39) }).backup,
      null,
    );
  } finally {
    x.close();
    rmSync(d, { recursive: true, force: true });
  }
});
