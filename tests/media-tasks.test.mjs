// Ledger de mídia: ownership canônico, colisão de ID externo e reidratação.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-media-tasks-"));
process.env.JARVIS_DATA_DIR = dir;

const { db } = await import("../server/db.js");
const { ownerOf, owns, dropOwnership } = await import("../server/ownership.js");
const {
  createMediaTask,
  updateMediaTask,
  upsertMediaTask,
  getMediaTask,
  getMediaTaskByExternalId,
  listMediaTasks,
  mediaTaskOwnedBy,
} = await import("../server/media-tasks.js");

const A = "adm-media-a";
const B = "adm-media-b";
before(() => {
  const ins = db.prepare(
    "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
  );
  const at = new Date().toISOString();
  ins.run(A, "media-a", "scrypt$00$00", at);
  ins.run(B, "media-b", "scrypt$00$00", at);
});

test("cria task com ownership canônico e lista só para o dono", () => {
  const task = createMediaTask({
    adminId: A,
    externalId: "ext-1",
    state: "processing",
    progress: 10,
    params: { topic: "teste" },
  });
  assert.equal(task.externalId, "ext-1");
  assert.equal(ownerOf("media_task", task.id), A);
  assert.equal(owns(A, "media_task", task.id), true);
  assert.equal(listMediaTasks(A).length, 1);
  assert.equal(listMediaTasks(B).length, 0);
  assert.equal(getMediaTask(B, task.id), null);
});

test("atualiza estado/vídeos e reidrata ownership removido", () => {
  const task = getMediaTaskByExternalId("ext-1");
  dropOwnership("media_task", task.id);
  assert.equal(owns(A, "media_task", task.id), false);
  assert.equal(mediaTaskOwnedBy(A, "ext-1"), true);
  assert.equal(owns(A, "media_task", task.id), true, "ownership reidratado");
  const updated = updateMediaTask("ext-1", A, {
    state: "completed",
    progress: 100,
    videos: ["/tasks/ext-1/final-1.mp4"],
  });
  assert.equal(updated.state, "completed");
  assert.deepEqual(updated.videos, ["/tasks/ext-1/final-1.mp4"]);
});

test("ID externo não migra de dono (colisão explícita)", () => {
  assert.throws(
    () => createMediaTask({ adminId: B, externalId: "ext-1" }),
    (e) => e.code === "task_id_conflict",
  );
  assert.throws(
    () => updateMediaTask("ext-1", B, { state: "completed" }),
    (e) => e.code === "task_id_conflict",
  );
  assert.throws(
    () => upsertMediaTask({ adminId: B, externalId: "ext-1", patch: { state: "completed" } }),
    (e) => e.code === "task_id_conflict",
  );
  assert.equal(mediaTaskOwnedBy(B, "ext-1"), false);
});

test("upsert é idempotente para o mesmo dono", () => {
  const a = upsertMediaTask({ adminId: A, externalId: "ext-2", patch: { state: "submitted" } });
  const b = upsertMediaTask({
    adminId: A,
    externalId: "ext-2",
    patch: { state: "completed", videos: ["/tasks/ext-2/final-1.mp4"] },
  });
  assert.equal(a.id, b.id);
  assert.equal(b.state, "completed");
  assert.equal(listMediaTasks(A).length, 2);
});
