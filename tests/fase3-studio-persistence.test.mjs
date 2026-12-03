import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-fase3-studio-"));
process.env.JARVIS_DATA_DIR = dir;

const { db } = await import("../server/db.js");
const { createAuth, TOOL_SCOPES } = await import("../server/auth.js");
const { createMontageRenderJob, getMontageJob, listMontageJobs } =
  await import("../server/montage.js");
const { dispatchMoneyPrinterCommand } = await import("../server/moneyprinter.js");
const { routeTable } = await import("../server/index.js");

const auth = createAuth(db);
auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "studio_admin_a",
  password: "Studio-StrongPass-A!99",
});
const sessA = auth.validateSession(
  auth.login({ username: "studio_admin_a", password: "Studio-StrongPass-A!99", ip: "127.0.0.1" })
    .sid,
);
const adminA = { id: sessA.adminId };

test("3.1: 4 orphaned Python files are removed from repository", () => {
  for (const rel of [
    "server/media/downloader.py",
    "server/video/editor.py",
    "server/video/generator.py",
    "server/video/hyperframes.py",
  ]) {
    assert.equal(existsSync(rel), false, `${rel} should be deleted`);
  }
});

test("3.2: migration v44 creates montage_jobs and moneyprinter_jobs and persists jobs in SQLite", async () => {
  const version = db.prepare("PRAGMA user_version").get().user_version;
  assert.ok(version >= 44, `expected schema >= 44, got ${version}`);

  const job = await createMontageRenderJob({
    adminId: adminA.id,
    title: "Demo Persistente v44",
    pipelineId: "animated-explainer",
    timeline: {
      pipelineId: "animated-explainer",
      title: "Demo Persistente v44",
      duration: 5,
      theme: "dark",
      cuts: [{ id: "c1", start: 0, duration: 5, type: "title", text: "Kayla Studio" }],
    },
  });
  assert.ok(job.id);

  // Confirm row exists in SQLite montage_jobs table (survives restart)
  const dbRow = db.prepare("SELECT * FROM montage_jobs WHERE id = ?").get(job.id);
  assert.ok(dbRow, "montage job must be persisted in SQLite montage_jobs");
  assert.equal(dbRow.owner_admin_id, adminA.id);

  assert.ok(getMontageJob(adminA.id, job.id));
  assert.ok(listMontageJobs(adminA.id).some((j) => j.id === job.id));

  // MoneyPrinter task persisted in SQLite moneyprinter_jobs table
  const mpt = await dispatchMoneyPrinterCommand({
    command: "render_final",
    params: { title: "Reel Persistente v44", aspectRatio: "9:16" },
    adminId: adminA.id,
  });
  assert.equal(mpt.ok, true);
  const mptRow = db.prepare("SELECT * FROM moneyprinter_jobs WHERE id = ?").get(mpt.task.id);
  assert.ok(mptRow, "moneyprinter task must be persisted in SQLite moneyprinter_jobs");
  assert.equal(mptRow.owner_admin_id, adminA.id);
});

test("3.4: openfilm_* scopes live directly in server/auth.js TOOL_SCOPES and modular KH graph routes are in routeTable", () => {
  assert.equal(TOOL_SCOPES.openfilm_create_project, "media:generate");
  assert.equal(TOOL_SCOPES.openfilm_render, "media:generate");
  assert.equal(TOOL_SCOPES.openfilm_list_projects, "media:read");
  assert.equal(TOOL_SCOPES.openfilm_get_exports, "media:read");

  const routes = routeTable();
  for (const path of [
    "/api/kh/graph",
    "/api/kh/matrix",
    "/api/kh/entities",
    "/api/research/engines/health",
  ]) {
    const found = routes.find((r) => r.pattern === path);
    assert.ok(found, `expected route ${path} in routeTable()`);
    assert.notEqual(found.access, "public", `${path} must never be public`);
  }
});
