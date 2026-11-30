import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "wf-atomic-"));
const { db, auth } = await import("../server/db.js");
const wf = await import("../server/workflow.js");
const { resolveApproval } = await import("../server/tools.js");
const password = "senha-muito-forte-1";
auth.setupFirstAdmin({ token: auth.ensureBootstrap().token, username: "ana", password });
const owner = auth.validateSession(auth.login({ username: "ana", password }).sid);
auth.createAdmin(owner, { username: "bia", password, currentPassword: password });
const other = auth.validateSession(auth.login({ username: "bia", password }).sid);
let number = 0;
async function create() {
  const def = wf.createDefinition(owner.adminId, {
    name: `atomic-${number++}`,
    graph: {
      nodes: [
        { id: "start", type: "start" },
        { id: "ap", type: "approval" },
        { id: "end", type: "end" },
      ],
      edges: [
        { from: "start", to: "ap" },
        { from: "ap", to: "end" },
      ],
    },
  });
  wf.publishDefinition(owner.adminId, def.id);
  const { run } = await wf.startWorkflowRun(owner.adminId, def.id, { principal: owner });
  return { run, node: run.nodes.find((n) => n.node_id === "ap") };
}

test("checkpoint completed adulterado não autoriza continuação", async () => {
  const { run, node } = await create();
  db.prepare("UPDATE wf_node_executions SET status='completed' WHERE id=?").run(node.id);
  db.prepare("UPDATE wf_runs SET status='queued' WHERE id=?").run(run.id);
  await wf.executeWorkflowRun(run.id);
  assert.equal(wf.getWfRun(owner.adminId, run.id).error_code, "approval_proof_invalid");
});

test("cancelamento finaliza aprovação uma vez, respeita owner e tick não ressuscita", async () => {
  const { run, node } = await create();
  assert.equal(wf.cancelWfRun(other.adminId, run.id).error, "not_found");
  assert.equal(wf.cancelWfRun(owner.adminId, run.id).run.status, "cancelled");
  assert.equal(wf.cancelWfRun(owner.adminId, run.id).unchanged, true);
  await Promise.all([wf.tickWfRuns(), wf.tickWfRuns()]);
  assert.equal(wf.getWfRun(owner.adminId, run.id).status, "cancelled");
  assert.equal(
    db.prepare("SELECT status FROM approvals WHERE id=?").get(node.approval_id).status,
    "denied",
  );
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM execution_evidence WHERE approval_id=?")
      .get(node.approval_id).n,
    1,
  );
  await assert.rejects(() => resolveApproval(node.approval_id, true, owner), /already_resolved/);
});

test("ticks concorrentes consomem decisão apenas uma vez", async () => {
  const { run, node } = await create();
  await resolveApproval(node.approval_id, true, owner);
  await Promise.all([wf.tickWfRuns(), wf.tickWfRuns()]);
  await new Promise((resolve) => setImmediate(resolve));
  const result = wf.getWfRun(owner.adminId, run.id);
  assert.equal(result.status, "completed");
  assert.equal(result.events.filter((e) => e.kind === "approval_resolved").length, 1);
});
