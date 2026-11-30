// Workflow Engine — evolução Fase 3 (docs/evolution/phase-3/workflow-engine.md).
// Workflows duráveis com definição versionada IMUTÁVEL, execução persistente por nó,
// checkpoints, eventos, cancelamento cooperativo, timeout, orçamento e reconciliação de
// `unknown` por evidência. SEM terceira fila de jobs (ADR-WF-001): executor in-process sobre
// estado persistido + recovery no boot — reutiliza Workforce (nós agent), Knowledge Hub
// (nós knowledge/transform), callTool (nós tool, com D9) e o policy engine em toda decisão.
import { parseJson, clean } from "./util.js";
import { db, now, uid, audit, recordEvidence } from "./db.js";
import { assignNew, owns, dropOwnership, tx } from "./ownership.js";
import { recordApprovalProof, workflowResolutionValid } from "./approval-proof.js";
import { TOOL_SCOPES } from "./auth.js";
import { evaluatePolicies } from "./policies.js";

const NODE_TYPES = new Set([
  "start",
  "end",
  "agent",
  "tool",
  "condition",
  "transform",
  "knowledge_search",
  "approval",
  "wait",
  "subworkflow",
]);
// Extensão (evolução Fase 4): tipos de nó registrados por módulos externos (ex.: research.js).
export function registerNodeType(type) {
  if (typeof type === "string" && /^[a-z_]{1,40}$/.test(type)) NODE_TYPES.add(type);
}
// Executor registrado: recebe (node, nodeExec, ctx) e devolve como executeNode.
const NODE_REGISTRY = new Map();
export function registerNodeExecutor(type, fn) {
  registerNodeType(type);
  NODE_REGISTRY.set(type, fn);
}
const RUN_STATUSES = new Set([
  "queued",
  "running",
  "waiting_approval",
  "waiting_dependency",
  "completed",
  "failed",
  "cancelled",
  "unknown",
]);
export const WF_BUDGET = {
  runtime_ms: 10 * 60 * 1000,
  max_nodes: 50,
  max_agent_runs: 10,
  max_depth: 3, // subworkflows
};

/** Escopos efetivos do workflow: derivados no backend das allowed_tools declaradas pelo
 *  operador (TOOL_SCOPES) + workforce:run para delegação. Ferramentas fora da lista não têm
 *  escopo no principal → can() nega no callTool (execução nunca amplia a declaração). */
function workflowScopes(definition) {
  // allowed_tools já chega parseado via defRow — aceitar ambos (array ou string JSON).
  const tools = Array.isArray(definition?.allowed_tools)
    ? definition.allowed_tools
    : parseJson(definition?.allowed_tools, []);
  const scopes = new Set();
  for (const t of tools) if (TOOL_SCOPES[t]) scopes.add(TOOL_SCOPES[t]);
  if (scopes.size) scopes.add("workforce:run"); // nós agent/subworkflow dentro do orçamento
  return [...scopes];
}

/** Leitura interna da definição (o run já foi resolvido com ownership no início). */
function getWfDefinitionInternal(id) {
  return defRow(db.prepare("SELECT * FROM wf_definitions WHERE id = ?").get(id));
}

// ---------- validação de grafo ----------

/** Valida o grafo: tipos conhecidos, start/end únicos+, sem ciclos, arestas válidas. */
export function validateGraph(graph) {
  const errors = [];
  if (!graph || typeof graph !== "object" || Array.isArray(graph)) return ["graph_not_object"];
  const { nodes = [], edges = [] } = graph;
  if (!Array.isArray(nodes) || nodes.length < 2) return ["nodes_min_2"];
  if (!Array.isArray(edges)) return ["edges_not_array"];
  if (nodes.length > WF_BUDGET.max_nodes) errors.push("too_many_nodes");
  const ids = new Set(nodes.map((n) => n?.id));
  if (ids.size !== nodes.length) errors.push("duplicate_node_ids");
  for (const n of nodes) {
    if (!n?.id || typeof n.id !== "string" || !/^[a-zA-Z0-9_-]{1,60}$/.test(n.id))
      errors.push(`node_id_invalid:${n?.id}`);
    if (!NODE_TYPES.has(n?.type)) errors.push(`node_type_invalid:${n?.id}:${n?.type}`);
    if (
      n?.type === "approval" &&
      n.config &&
      (Object.hasOwn(n.config, "action") || (n.config.kind != null && n.config.kind !== "approval"))
    )
      errors.push(`approval_action_hidden:${n.id}`);
  }
  const starts = nodes.filter((n) => n.type === "start");
  const ends = nodes.filter((n) => n.type === "end");
  if (starts.length !== 1) errors.push("start_required_single");
  if (ends.length < 1) errors.push("end_required");
  for (const e of edges) {
    if (!ids.has(e?.from) || !ids.has(e?.to)) errors.push(`edge_invalid:${e?.from}->${e?.to}`);
    if (e?.from === e?.to) errors.push(`edge_self:${e?.from}`);
  }
  // Ciclos (DFS a partir de start) + nós não alcançáveis.
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) adj.get(e.from)?.push(e);
  const seen = new Set();
  const stack = new Set();
  const dfs = (id) => {
    if (stack.has(id)) {
      errors.push(`cycle_at:${id}`);
      return;
    }
    if (seen.has(id)) return;
    seen.add(id);
    stack.add(id);
    for (const e of adj.get(id) || []) dfs(e.to);
    stack.delete(id);
  };
  if (starts[0]) dfs(starts[0].id);
  for (const n of nodes)
    if (!seen.has(n.id) && !errors.some((e) => e.startsWith("cycle")))
      errors.push(`unreachable:${n.id}`);
  // O executor suporta apenas ramos diretos para end; validar o grafo inteiro antes de efeitos.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const outgoing = adj.get(n.id) || [];
    if (n.type === "condition" || outgoing.length < 2) continue;
    if (
      outgoing.some((edge) => {
        const branch = byId.get(edge.to);
        if (!branch || branch.type === "end") return false;
        const next = adj.get(branch.id) || [];
        return next.length !== 1 || byId.get(next[0].to)?.type !== "end";
      })
    )
      errors.push(`fanout_subgraph_unsupported:${n.id}`);
  }
  // Condition nodes: toda aresta de saída precisa de when true/false.
  for (const n of nodes.filter((x) => x.type === "condition")) {
    const out = (adj.get(n.id) || []).map((e) => e.when);
    if (!out.length || out.some((w) => w !== "true" && w !== "false"))
      errors.push(`condition_edges:${n.id}`);
    // Fail-closed: operação de condição desconhecida é rejeitada na validação (nunca avaliada como true).
    if (n.config?.op && !["eq", "ne", "gt", "lt", "contains"].includes(n.config.op))
      errors.push(`condition_op_invalid:${n.id}`);
  }
  return errors;
}

// ---------- definições ----------

const defRow = (r) => r && { ...r, allowed_tools: parseJson(r.allowed_tools, []) };

export function createDefinition(adminId, body = {}) {
  if (!adminId) throw new Error("wf_owner_required");
  const name = clean(body.name, 120).trim();
  if (!name) throw new Error("wf_name_required");
  const graph =
    body.graph && typeof body.graph === "object" ? body.graph : { nodes: [], edges: [] };
  const errors = validateGraph(graph);
  if (errors.length) throw new Error(`wf_graph_invalid:${errors[0]}`);
  const allowed_tools = Array.isArray(body.allowed_tools)
    ? body.allowed_tools.filter((t) => typeof t === "string")
    : [];
  const id = uid();
  const ts = now();
  tx(() => {
    db.prepare(
      "INSERT INTO wf_definitions (id, owner_admin_id, name, description, status, current_version, allowed_tools, created_at, updated_at) VALUES (?,?,?,?,'draft',0,?,?,?)",
    ).run(id, adminId, name, clean(body.description, 2000), JSON.stringify(allowed_tools), ts, ts);
    assignNew("wf_definition", id, adminId);
    db.prepare(
      "INSERT INTO wf_definition_versions (id, definition_id, version, graph, created_at) VALUES (?,?,?,?,?)",
    ).run(uid(), id, 1, JSON.stringify(graph), ts);
    db.prepare("UPDATE wf_definitions SET current_version = 1 WHERE id = ?").run(id);
  });
  audit("wf.definition_created", { admin: adminId, ids: [id] });
  return getDefinition(adminId, id);
}

export function listDefinitions(adminId) {
  return db
    .prepare("SELECT * FROM wf_definitions WHERE owner_admin_id = ? ORDER BY created_at DESC")
    .all(adminId)
    .map(defRow);
}

export function getDefinition(adminId, id) {
  if (!owns(adminId, "wf_definition", id)) return null;
  return defRow(db.prepare("SELECT * FROM wf_definitions WHERE id = ?").get(id));
}

export function getDefinitionVersion(adminId, definitionId, version = null) {
  const def = getDefinition(adminId, definitionId);
  if (!def) return null;
  const v = version ?? def.current_version;
  const row = db
    .prepare("SELECT * FROM wf_definition_versions WHERE definition_id = ? AND version = ?")
    .get(definitionId, v);
  if (!row) return null;
  return { version: row.version, graph: parseJson(row.graph, null), created_at: row.created_at };
}

export function updateDefinition(adminId, id, body = {}) {
  if (!owns(adminId, "wf_definition", id)) return null;
  const def = defRow(db.prepare("SELECT * FROM wf_definitions WHERE id = ?").get(id));
  const ts = now();
  if (body.graph !== undefined) {
    // Edita o grafo da versão de TRABALHO (nova versão), preservando versões publicadas.
    const errors = validateGraph(body.graph);
    if (errors.length) throw new Error(`wf_graph_invalid:${errors[0]}`);
    const next = def.current_version + 1;
    tx(() => {
      db.prepare(
        "INSERT INTO wf_definition_versions (id, definition_id, version, graph, created_at) VALUES (?,?,?,?,?)",
      ).run(uid(), id, next, JSON.stringify(body.graph), ts);
      db.prepare("UPDATE wf_definitions SET current_version = ?, updated_at = ? WHERE id = ?").run(
        next,
        ts,
        id,
      );
    });
  }
  const sets = [];
  const vals = [];
  if (body.name !== undefined) {
    const n = clean(body.name, 120).trim();
    if (!n) throw new Error("wf_name_required");
    sets.push("name = ?");
    vals.push(n);
  }
  if (body.description !== undefined) {
    sets.push("description = ?");
    vals.push(clean(body.description, 2000));
  }
  if (body.allowed_tools !== undefined) {
    sets.push("allowed_tools = ?");
    vals.push(
      JSON.stringify(
        Array.isArray(body.allowed_tools)
          ? body.allowed_tools.filter((t) => typeof t === "string")
          : [],
      ),
    );
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    vals.push(ts, id, adminId);
    db.prepare(
      `UPDATE wf_definitions SET ${sets.join(", ")} WHERE id = ? AND owner_admin_id = ?`,
    ).run(...vals);
    audit("wf.definition_updated", { admin: adminId, ids: [id] });
  }
  return getDefinition(adminId, id);
}

export function publishDefinition(adminId, id) {
  if (!owns(adminId, "wf_definition", id)) return null;
  const def = defRow(db.prepare("SELECT * FROM wf_definitions WHERE id = ?").get(id));
  const version = getDefinitionVersion(adminId, id);
  const errors = validateGraph(version.graph);
  if (errors.length) throw new Error(`wf_graph_invalid:${errors[0]}`);
  db.prepare("UPDATE wf_definitions SET status='published', updated_at=? WHERE id=?").run(
    now(),
    id,
  );
  audit("wf.definition_published", { admin: adminId, ids: [id], status: String(version.version) });
  return getDefinition(adminId, id);
}

export function deleteDefinition(adminId, id) {
  if (!owns(adminId, "wf_definition", id)) return false;
  tx(() => {
    const active = db
      .prepare(
        "SELECT COUNT(*) AS n FROM wf_runs WHERE definition_id = ? AND status IN ('queued','running','waiting_approval','waiting_dependency')",
      )
      .get(id).n;
    if (active > 0) throw new Error("wf_definition_active_runs");
    // Preserve the authoritative link even for cancelled runs and malformed legacy JSON.
    const pending = db
      .prepare(
        `SELECT 1 FROM wf_runs r
      JOIN wf_node_executions n ON n.run_id = r.id
      JOIN approvals a ON a.id = n.approval_id
      WHERE r.definition_id = ? AND a.status = 'pending' LIMIT 1`,
      )
      .get(id);
    if (pending) throw new Error("wf_definition_active_runs");
    for (const r of db.prepare("SELECT id FROM wf_runs WHERE definition_id = ?").all(id))
      dropOwnership("wf_run", r.id);
    db.prepare("DELETE FROM wf_definitions WHERE id = ?").run(id);
    dropOwnership("wf_definition", id);
  });
  audit("wf.definition_deleted", { admin: adminId, ids: [id] });
  return true;
}

// ---------- execução ----------

const activeWfRuns = new Set();
const nodeRow = (r) =>
  r && { ...r, input: parseJson(r.input_json, null), output: parseJson(r.output_json, null) };

// Fase 7 (inteligência proativa): sink opcional de eventos do motor — registrado no boot
// (index.js → proactive.registerWorkflowEventSink). Inversão de dependência: workflow.js
// NÃO conhece o motor proativo; o sink é best-effort e nunca altera o fluxo do run.
let wfEventSink = null;
export const setWfEventSink = (fn) => {
  wfEventSink = typeof fn === "function" ? fn : null;
};

function emit(runId, kind, nodeId = null, detail = {}) {
  db.prepare("INSERT INTO wf_events (run_id, at, kind, node_id, detail) VALUES (?,?,?,?,?)").run(
    runId,
    now(),
    clean(kind, 60),
    nodeId,
    JSON.stringify(detail),
  );
  try {
    wfEventSink?.({ runId, kind, nodeId, detail, at: now() });
  } catch {
    // observabilidade proativa é best-effort; falha do sink nunca derruba o run
  }
}

function setRunStatus(runId, from, to, extra = {}) {
  const sets = ["status = ?", "updated_at = ?"];
  const vals = [to, now()];
  if (extra.started) {
    sets.push("started_at = ?");
    vals.push(now());
  }
  if (extra.finished) {
    sets.push("finished_at = ?");
    vals.push(now());
  }
  if (extra.errorCode !== undefined) {
    sets.push("error_code = ?");
    vals.push(extra.errorCode);
  }
  const r = db
    .prepare(`UPDATE wf_runs SET ${sets.join(", ")} WHERE id = ? AND status = ?`)
    .run(...vals, runId, from);
  return r.changes === 1;
}

function setNodeStatus(nodeId, from, to, extra = {}) {
  const sets = ["status = ?", "updated_at = ?"];
  const vals = [to, now()];
  if (extra.output !== undefined) {
    sets.push("output_json = ?");
    vals.push(JSON.stringify(extra.output));
  }
  if (extra.input !== undefined) {
    sets.push("input_json = ?");
    vals.push(JSON.stringify(extra.input));
  }
  if (extra.errorCode !== undefined) {
    sets.push("error_code = ?");
    vals.push(extra.errorCode);
  }
  if (extra.approvalId !== undefined) {
    sets.push("approval_id = ?");
    vals.push(extra.approvalId);
  }
  if (extra.agentRunId !== undefined) {
    sets.push("agent_run_id = ?");
    vals.push(extra.agentRunId);
  }
  if (extra.wakeAt !== undefined) {
    sets.push("wake_at = ?");
    vals.push(extra.wakeAt);
  }
  if (extra.attempt !== undefined) {
    sets.push("attempt = ?");
    vals.push(extra.attempt);
  }
  const claimGuard =
    from === "pending" && to === "running"
      ? " AND EXISTS (SELECT 1 FROM wf_runs r WHERE r.id = wf_node_executions.run_id AND r.status = 'running')"
      : "";
  const r = db
    .prepare(
      `UPDATE wf_node_executions SET ${sets.join(", ")} WHERE id = ? AND status = ?${claimGuard}`,
    )
    .run(...vals, nodeId, from);
  return r.changes === 1;
}

/** Interpolação determinística: strings "$node.<id>.<caminho>" → saída de nó anterior. */
function resolveValue(value, outputs) {
  if (typeof value === "string" && value.startsWith("$node.")) {
    const [, nodeId, ...path] = value.split(".");
    const nodeOut = outputs.get(nodeId);
    let cur = nodeOut;
    for (const p of path) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[p];
    }
    return cur;
  }
  if (Array.isArray(value)) return value.map((v) => resolveValue(v, outputs));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveValue(v, outputs)]));
  }
  return value;
}

function conditionTrue(config, outputs) {
  const left = resolveValue(config.left, outputs);
  const right = resolveValue(config.right, outputs);
  switch (config.op) {
    case "eq":
      return left === right;
    case "ne":
      return left !== right;
    case "gt":
      return Number(left) > Number(right);
    case "lt":
      return Number(left) < Number(right);
    case "contains":
      return String(left ?? "").includes(String(right ?? ""));
    default:
      return false; // fail-closed
  }
}

/** Cria um approval D9 real (correlation_id = run do workflow) para o nó de aprovação. */
function createWorkflowApproval(ownerId, nodeExecId, config, correlation) {
  // O texto exibido não descreve uma ação executável: nunca encaminhar ações ocultas ao D9.
  // Revalidar na execução também protege versões publicadas antes desta correção.
  if (Object.hasOwn(config, "action") || (config.kind != null && config.kind !== "approval"))
    throw new Error("wf_approval_action_unsupported");
  const id = uid();
  const action = { kind: "approval", description: clean(config.description, 500) };
  tx(() => {
    db.prepare(
      "INSERT INTO approvals (id, command, status, created_at) VALUES (?, ?, 'pending', ?)",
    ).run(id, clean(config.description || config.command || "aprovação de workflow", 500), now());
    assignNew("approval", id, ownerId);
    db.prepare(
      "INSERT INTO approval_actions (approval_id, action, correlation_id, created_at) VALUES (?,?,?,?)",
    ).run(id, JSON.stringify({ ...action, workflow_node: nodeExecId }), correlation, now());
    // Prova própria do approval de workflow (v40): vincula nó+ação e sobrevive a restart.
    // Vincula apenas este nó approval — nunca autoriza run_command (a ação congelada é kind "approval").
    recordApprovalProof(
      id,
      ownerId,
      clean(config.description || config.command || "aprovação de workflow", 500),
      JSON.stringify({ ...action, workflow_node: nodeExecId }),
    );
    // Publish the approval and its authoritative node link atomically with deletion/cancellation.
    if (!setNodeStatus(nodeExecId, "running", "waiting_approval", { approvalId: id }))
      throw new Error("wf_approval_node_not_running");
  });
  audit("wf.approval_requested", {
    admin: ownerId,
    approvalId: id,
    correlation,
    status: "pending",
  });
  return id;
}

async function executeNode(node, nodeExec, ctx) {
  const { run, outputs, owner } = ctx;
  const config = node.config || {};
  // Executor registrado (Fase 4: nós de pesquisa) — mesmo contrato, mesmos controles.
  if (NODE_REGISTRY.has(node.type)) return NODE_REGISTRY.get(node.type)(node, nodeExec, ctx);
  switch (node.type) {
    case "start":
      return { output: { started: true } };
    case "end":
      return { output: { ended: true } };
    case "tool": {
      // Política antes da ferramenta (deny/require_approval); callTool revalida can()/D9.
      const { toolPolicyVerdict } = await import("./policies.js");
      const scope = config.scope || null;
      const verdict = toolPolicyVerdict(owner, {
        tool: config.tool,
        scope,
        principal: ctx.principal,
      });
      if (verdict.decision === "deny")
        throw Object.assign(new Error(`wf_policy_denied`), { policyReason: verdict.reason });
      const input = resolveValue(config.input || {}, outputs);
      const { callTool } = await import("./tools.js");
      const effective =
        ctx.autonomy === "full" && verdict.force_approval ? "confirm" : ctx.autonomy;
      const output = await callTool(config.tool, input, {
        autonomy: effective,
        pending: ctx.pending,
        principal: ctx.principal,
        correlation: ctx.correlation,
        workflowRunId: run.id,
      });
      return {
        output: {
          tool: config.tool,
          result: String(output).slice(0, 4000),
          pending: ctx.pending.length,
        },
      };
    }
    case "knowledge_search": {
      const { khSearch } = await import("./knowledge.js");
      const res = await khSearch(owner, {
        query: resolveValue(config.query, outputs),
        notebookId: config.notebook_id || null,
        libraryId: config.library_id || null,
        limit: Math.min(Number(config.limit) || 5, 10),
      });
      return {
        output: {
          results: res.items.map((i) => ({
            source_id: i.source_id,
            title: i.source_title,
            chunk: i.chunk_index,
            score: i.score,
            snippet: (i.content || i.snippet || "").slice(0, 500),
            citation: i.citation,
          })),
        },
      };
    }
    case "transform": {
      const { khTransform } = await import("./knowledge.js");
      const out = await khTransform(owner, {
        op: config.op,
        sourceIds: resolveValue(config.source_ids, outputs) || [],
        prompt: resolveValue(config.prompt, outputs) || "",
      });
      return {
        output: {
          transform_id: out.id,
          result: String(out.result).slice(0, 4000),
          citations: out.citations,
        },
      };
    }
    case "agent": {
      const { startRun } = await import("./workforce.js");
      const usage = parseJson(
        db.prepare("SELECT usage_json FROM wf_runs WHERE id = ?").get(run.id).usage_json,
        {},
      );
      if ((Number(usage.agent_runs) || 0) >= WF_BUDGET.max_agent_runs)
        throw new Error("wf_agent_budget_exhausted");
      usage.agent_runs = (Number(usage.agent_runs) || 0) + 1;
      db.prepare("UPDATE wf_runs SET usage_json = ? WHERE id = ?").run(
        JSON.stringify(usage),
        run.id,
      );
      const started = startRun({
        adminId: owner,
        definitionId: config.definition_id,
        objective: resolveValue(config.objective, outputs) || run.objective,
        principal: ctx.principal,
        agentRunner: ctx.agentRunner,
      });
      if (started.error) throw new Error(`wf_agent_start_failed:${started.error}`);
      return {
        output: { agent_run: started.run.id, status: started.run.status },
        agentRunId: started.run.id,
      };
    }
    case "subworkflow": {
      const usage = parseJson(
        db.prepare("SELECT usage_json FROM wf_runs WHERE id = ?").get(run.id).usage_json,
        {},
      );
      if ((Number(usage.agent_runs) || 0) >= WF_BUDGET.max_agent_runs)
        throw new Error("wf_agent_budget_exhausted");
      usage.agent_runs = (Number(usage.agent_runs) || 0) + 1;
      db.prepare("UPDATE wf_runs SET usage_json = ? WHERE id = ?").run(
        JSON.stringify(usage),
        run.id,
      );
      const child = await startWorkflowRun(owner, config.definition_id, {
        objective: resolveValue(config.objective, outputs) || run.objective,
        principal: ctx.principal,
        depth: (ctx.depth || 0) + 1,
        agentRunner: ctx.agentRunner,
      });
      if (child.error) throw new Error(`wf_agent_start_failed:${child.error}`);
      return {
        output: { workflow_run: child.run?.id || null, status: child.run?.status || child.error },
        agentRunId: child.run?.id || null,
      };
    }
    case "condition": {
      return { output: { result: conditionTrue(config, outputs) } };
    }
    case "approval": {
      const approvalId = createWorkflowApproval(owner, nodeExec.id, config, run.id);
      emit(run.id, "approval_pending", node.id, { approvalId });
      return { waiting: true, waitingKind: "approval" };
    }
    case "wait": {
      const until = config.until
        ? new Date(config.until)
        : new Date(Date.now() + (Number(config.duration_ms) || 0));
      if (until.getTime() > Date.now()) {
        setNodeStatus(nodeExec.id, "running", "waiting_dependency", {
          wakeAt: until.toISOString(),
        });
        return { waiting: true, waitingKind: "dependency" };
      }
      return { output: { waited: true } };
    }
    default:
      throw new Error(`wf_node_type_unknown:${node.type}`);
  }
}

/** Executa os ramos de uma onda até terminar ou bloquear. */
async function runReadyWave(ctx, readyNodes) {
  // Serializar ramos evita múltiplas esperas simultâneas que o tick não conseguiria
  // representar com um único estado de run. Checkpoints concluídos são reutilizados.
  for (const node of readyNodes) {
    const result = await executeNodeWithState(ctx, node);
    if (result?.waiting || result?.failed || result?.stopped) return { ...result, nodeId: node.id };
    ctx.outputs.set(node.id, result?.output ?? {});
  }
  return { done: true };
}

async function executeNodeWithState(ctx, node) {
  const { run } = ctx;
  let exec = db
    .prepare("SELECT * FROM wf_node_executions WHERE run_id = ? AND node_id = ?")
    .get(run.id, node.id);
  if (!exec) {
    db.prepare(
      "INSERT INTO wf_node_executions (id, run_id, node_id, node_type, status, created_at, updated_at) VALUES (?,?,?,?, 'pending', ?, ?)",
    ).run(uid(), run.id, node.id, node.type, now(), now());
    exec = db
      .prepare("SELECT * FROM wf_node_executions WHERE run_id = ? AND node_id = ?")
      .get(run.id, node.id);
  }
  if (exec.status === "skipped" && node.type === "approval")
    return { failed: true, error: "approval_proof_invalid" };
  if (exec.status === "completed" && node.type === "approval") {
    const status = db
      .prepare("SELECT status FROM approvals WHERE id = ?")
      .get(exec.approval_id)?.status;
    if (
      !["done", "approved"].includes(status) ||
      !workflowResolutionValid(exec.approval_id, ctx.owner, status, run.id, exec.id)
    )
      return { failed: true, error: "approval_proof_invalid" };
  }
  if (["completed", "skipped"].includes(exec.status))
    return { done: true, output: parseJson(exec.output_json, {}) };
  // Apenas pending pode ser adquirido; running pode conter um efeito externo em andamento.
  if (!setNodeStatus(exec.id, "pending", "running", { attempt: exec.attempt + 1 })) {
    if (db.prepare("SELECT status FROM wf_runs WHERE id=?").get(run.id)?.status !== "running")
      return { stopped: true };
    return { failed: true, error: "wf_node_not_claimable" };
  }
  emit(run.id, "node_started", node.id, { type: node.type, attempt: exec.attempt + 1 });
  try {
    const result = await executeNode(node, exec, ctx);
    if (result?.waiting) return result;
    setNodeStatus(exec.id, "running", "completed", { output: result?.output ?? {} });
    emit(run.id, "node_completed", node.id, {});
    if (result?.agentRunId)
      setNodeStatus(exec.id, "completed", "completed", { agentRunId: result.agentRunId });
    return { done: true, output: result?.output };
  } catch (e) {
    const code = e?.message || "wf_node_error";
    setNodeStatus(exec.id, "running", "failed", { errorCode: code.slice(0, 60) });
    emit(run.id, "node_failed", node.id, { error: code.slice(0, 60) });
    return { failed: true, error: code };
  }
}

/**
 * Executa um workflow run até bloquear (aprovação/wait) ou terminar. Determinístico: nós com
 * dependências completas; condition escolhe arestas por `when`; paralelismo limitado.
 */
export async function executeWorkflowRun(runId, { depth = 0, agentRunner = null } = {}) {
  if (depth > WF_BUDGET.max_depth) throw new Error("wf_depth_exceeded");
  const row = db.prepare("SELECT * FROM wf_runs WHERE id = ?").get(runId);
  if (!row) return null;
  // Tanto o início normal quanto recovery precisam vencer o mesmo CAS persistente.
  if (!setRunStatus(runId, "queued", "running", { started: true }))
    return getWfRun(row.owner_admin_id, runId);
  return executeClaimedWorkflowRun(runId, { depth, agentRunner });
}

// Somente o vencedor do CAS acima ou do CAS transacional do tick pode entrar aqui.
async function executeClaimedWorkflowRun(runId, { depth = 0, agentRunner = null } = {}) {
  const row = db.prepare("SELECT * FROM wf_runs WHERE id = ?").get(runId);
  if (!row || row.status !== "running") return null;
  const version = db
    .prepare("SELECT graph FROM wf_definition_versions WHERE definition_id = ? AND version = ?")
    .get(row.definition_id, row.definition_version);
  const graph = parseJson(version?.graph, null);
  if (!graph) {
    setRunStatus(runId, "running", "failed", {
      finished: true,
      errorCode: "wf_definition_missing",
    });
    return;
  }
  if (validateGraph(graph).some((error) => error.startsWith("fanout_subgraph_unsupported:"))) {
    setRunStatus(runId, "running", "failed", {
      finished: true,
      errorCode: "wf_fanout_subgraph_unsupported",
    });
    return getWfRun(row.owner_admin_id, runId);
  }
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const adj = new Map(graph.nodes.map((n) => [n.id, []]));
  for (const e of graph.edges || []) adj.get(e.from)?.push(e);

  activeWfRuns.add(runId);
  try {
    const outputs = new Map();
    // Retomada: reconstrói saídas persistidas dos nós concluídos (condições dependem delas).
    for (const ne of db
      .prepare(
        "SELECT node_id, output_json FROM wf_node_executions WHERE run_id = ? AND output_json IS NOT NULL",
      )
      .all(runId)) {
      outputs.set(ne.node_id, parseJson(ne.output_json, {}));
    }
    const startedAt = Date.now();
    let nodeCount = 0;
    let current = graph.nodes.find((n) => n.type === "start")?.id;
    let lastConditionPath = null;
    while (current) {
      if (db.prepare("SELECT status FROM wf_runs WHERE id = ?").get(runId).status === "cancelled")
        break;
      if (Date.now() - startedAt > WF_BUDGET.runtime_ms) {
        setRunStatus(runId, "running", "failed", { finished: true, errorCode: "wf_timeout" });
        emit(runId, "timeout", current, {});
        return getWfRun(row.owner_admin_id, runId);
      }
      nodeCount++;
      if (nodeCount > WF_BUDGET.max_nodes) {
        setRunStatus(runId, "running", "failed", {
          finished: true,
          errorCode: "wf_node_budget_exhausted",
        });
        return getWfRun(row.owner_admin_id, runId);
      }
      const node = nodes.get(current);
      const ctx = {
        run: row,
        outputs,
        owner: row.owner_admin_id,
        depth,
        agentRunner,
        // Principal efetivo: classe "bot" criada pelo backend, com os ESCOPOS derivados das
        // allowed_tools declaradas na definição — a ferramenta real ainda passa por can()/
        // política/D9 no callTool, e nós agent recebem a interseção da Fase 1.
        principal: {
          type: "bot",
          botId: `wf:${runId}`,
          adminId: row.owner_admin_id,
          scopes: workflowScopes(getWfDefinitionInternal(row.definition_id)),
        },
        pending: [],
        correlation: runId,
      };
      const result = await executeNodeWithState(ctx, node);
      if (result?.stopped) return getWfRun(row.owner_admin_id, runId);
      if (result?.failed) {
        // Propagação de falha: nó falho interrompe o run (nada executa depois do erro).
        setRunStatus(runId, "running", "failed", {
          finished: true,
          errorCode: String(result.error).slice(0, 60),
        });
        emit(runId, "failed", node.id, { error: String(result.error).slice(0, 60) });
        return getWfRun(row.owner_admin_id, runId);
      }
      if (result?.waiting) {
        setRunStatus(
          runId,
          "running",
          result.waitingKind === "dependency" ? "waiting_dependency" : "waiting_approval",
        );
        return getWfRun(row.owner_admin_id, runId);
      }
      const out = result?.output ?? {};
      outputs.set(node.id, out);
      const edges = adj.get(node.id) || [];
      if (node.type === "condition") {
        const path = out.result ? "true" : "false";
        lastConditionPath = path;
        const next = edges.find((e) => e.when === path);
        current = next?.to || null;
        if (!next) {
          setRunStatus(runId, "running", "completed", { finished: true });
          emit(runId, "completed", node.id, {});
          break;
        }
      } else {
        // Execução: nós agent/subworkflow em paralelo quando fan-out (limitado).
        const fanout = edges.filter((e) => !e.when || e.when === lastConditionPath);
        if (fanout.length > 1) {
          const wave = fanout.map((e) => nodes.get(e.to)).filter(Boolean);
          // O executor de ondas não percorre subgrafos: recusá-los evita pular controles.
          if (
            wave.some(
              (n) =>
                n.type !== "end" &&
                ((adj.get(n.id) || []).length !== 1 ||
                  nodes.get(adj.get(n.id)[0].to)?.type !== "end"),
            )
          ) {
            setRunStatus(runId, "running", "failed", {
              finished: true,
              errorCode: "wf_fanout_subgraph_unsupported",
            });
            return getWfRun(row.owner_admin_id, runId);
          }
          const waveResult = await runReadyWave(ctx, wave);
          if (waveResult.stopped) return getWfRun(row.owner_admin_id, runId);
          if (waveResult.failed) {
            if (
              setRunStatus(runId, "running", "failed", {
                finished: true,
                errorCode: String(waveResult.error).slice(0, 60),
              })
            )
              emit(runId, "failed", waveResult.nodeId, {
                error: String(waveResult.error).slice(0, 60),
              });
            return getWfRun(row.owner_admin_id, runId);
          }
          if (waveResult.waiting) {
            setRunStatus(
              runId,
              "running",
              waveResult.waitingKind === "dependency" ? "waiting_dependency" : "waiting_approval",
            );
            return getWfRun(row.owner_admin_id, runId);
          }
          current = "end";
          // Após fan-out, segue para um end (grafo em paralelo termina no primeiro end).
          const endNode = graph.nodes.find((n) => n.type === "end");
          current = endNode?.id || null;
        } else {
          current = edges[0]?.to || null;
        }
      }
      if (current && nodes.get(current)?.type === "end") {
        const endExec = await executeNodeWithState(ctx, nodes.get(current));
        if (endExec?.stopped) return getWfRun(row.owner_admin_id, runId);
        if (endExec?.failed) {
          setRunStatus(runId, "running", "failed", {
            finished: true,
            errorCode: String(endExec.error).slice(0, 60),
          });
          return getWfRun(row.owner_admin_id, runId);
        }
        outputs.set(current, endExec?.output ?? {});
        setRunStatus(runId, "running", "completed", { finished: true });
        emit(runId, "completed", current, {});
        current = null;
      }
    }
    return getWfRun(row.owner_admin_id, runId);
  } finally {
    activeWfRuns.delete(runId);
  }
}

// ---------- API de runs ----------

export async function startWorkflowRun(
  adminId,
  definitionId,
  { objective = "", idempotencyKey = null, principal, depth = 0, agentRunner = null } = {},
) {
  const def = getDefinition(adminId, definitionId);
  if (!def) return { error: "not_found" };
  if (def.status !== "published") return { error: "wf_not_published" };
  const policy = evaluatePolicies(adminId, {
    kind: "workflow",
    target: definitionId,
    admin: adminId,
  });
  if (policy.decision === "deny") {
    audit("wf.start_denied", { admin: adminId, ids: [definitionId], status: "policy_denied" });
    return { error: "wf_policy_denied" };
  }
  if (policy.decision === "require_approval") {
    // Fail-closed: início de workflow não tem caminho D9 — negação explícita (ADR-WF-002).
    audit("wf.start_denied", {
      admin: adminId,
      ids: [definitionId],
      status: "require_approval_unsupported",
    });
    return { error: "wf_require_approval_unsupported" };
  }
  const text = clean(objective, 2000);
  if (idempotencyKey) {
    const existing = db
      .prepare("SELECT * FROM wf_runs WHERE owner_admin_id = ? AND idempotency_key = ?")
      .get(adminId, clean(idempotencyKey, 200));
    if (existing) return { run: runRow(existing), deduplicated: true };
  }
  const id = uid();
  const ts = now();
  tx(() => {
    db.prepare(
      "INSERT INTO wf_runs (id, definition_id, definition_version, owner_admin_id, objective, status, budget_json, idempotency_key, created_at, updated_at) VALUES (?,?,?,?,?,'queued',?,?,?,?)",
    ).run(
      id,
      definitionId,
      def.current_version,
      adminId,
      text,
      JSON.stringify(WF_BUDGET),
      idempotencyKey ? clean(idempotencyKey, 200) : null,
      ts,
      ts,
    );
    assignNew("wf_run", id, adminId);
  });
  emit(id, "created", null, { definition: definitionId, version: def.current_version });
  audit("wf.run_created", { admin: adminId, ids: [id], correlation: id });
  const out = await executeWorkflowRun(id, { depth, agentRunner }).catch(() =>
    getWfRun(adminId, id),
  );
  return { run: out || getWfRun(adminId, id) };
}

const runRow = (r) =>
  r && {
    ...r,
    budget: parseJson(r.budget_json, {}),
    usage: parseJson(r.usage_json, {}),
    recovery_attention: r.status === "running" ? "ownership_unverified" : null,
  };

export function getWfRun(adminId, id) {
  if (!owns(adminId, "wf_run", id)) return null;
  const row = runRow(db.prepare("SELECT * FROM wf_runs WHERE id = ?").get(id));
  if (!row) return null;
  return {
    ...row,
    nodes: db
      .prepare("SELECT * FROM wf_node_executions WHERE run_id = ? ORDER BY created_at")
      .all(id)
      .map(nodeRow),
    events: db
      .prepare("SELECT id, at, kind, node_id, detail FROM wf_events WHERE run_id = ? ORDER BY id")
      .all(id)
      .map((e) => ({ ...e, detail: parseJson(e.detail, {}) })),
  };
}

export function listWfRuns(
  adminId,
  { limit = 50, offset = 0, status = null, definitionId = null } = {},
) {
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const clauses = ["owner_admin_id = ?"];
  const vals = [adminId];
  if (status && RUN_STATUSES.has(status)) {
    clauses.push("status = ?");
    vals.push(status);
  }
  if (definitionId) {
    clauses.push("definition_id = ?");
    vals.push(definitionId);
  }
  const rows = db
    .prepare(
      `SELECT * FROM wf_runs WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...vals, lim + 1, Math.max(Number(offset) || 0, 0));
  return { items: rows.slice(0, lim).map(runRow), has_more: rows.length > lim };
}

/** Cancelamento cooperativo: nós pendentes são cancelados; efeito iniciado não é revertido. */
export function cancelWfRun(adminId, id) {
  if (!owns(adminId, "wf_run", id)) return { error: "not_found" };
  const row = db.prepare("SELECT * FROM wf_runs WHERE id = ?").get(id);
  if (!row) return { error: "not_found" };
  if (["completed", "failed", "cancelled"].includes(row.status))
    return { run: getWfRun(adminId, id), unchanged: true };
  if (row.status === "unknown") return { error: "wf_reconcile_required" };
  const ts = now();
  tx(() => {
    const claimed = db
      .prepare(
        "UPDATE wf_runs SET status='cancelled', finished_at=?, updated_at=? WHERE id=? AND owner_admin_id=? AND status IN ('queued','running','waiting_approval','waiting_dependency')",
      )
      .run(ts, ts, id, adminId).changes;
    if (!claimed) return;
    const approvals = db
      .prepare(
        `SELECT DISTINCT a.id FROM approvals a
      JOIN ownership o ON o.resource_type='approval' AND o.resource_id=a.id
      LEFT JOIN wf_node_executions n ON n.approval_id=a.id
      LEFT JOIN approval_actions aa ON aa.approval_id=a.id
      WHERE (n.run_id=? OR aa.correlation_id=?) AND o.owner_admin_id=? AND a.status='pending'`,
      )
      .all(id, id, adminId);
    for (const a of approvals) {
      if (
        db
          .prepare("UPDATE approvals SET status='denied', output=? WHERE id=? AND status='pending'")
          .run("Workflow cancelado.", a.id).changes
      )
        recordEvidence({
          approvalId: a.id,
          kind: "approval",
          state: "denied",
          verification: "verified",
          verifiedBy: "workflow_cancel",
          correlation: id,
        });
    }
    db.prepare(
      "UPDATE wf_node_executions SET status='cancelled', updated_at=? WHERE run_id=? AND status IN ('pending','running','waiting_dependency','waiting_approval')",
    ).run(ts, id);
  });
  emit(id, "cancelled", null, {});
  audit("wf.run_cancelled", { admin: adminId, ids: [id], correlation: id });
  return { run: getWfRun(adminId, id) };
}

/** Sem lease compartilhado, running pode pertencer a outra instância: não alterá-lo.
 * Runs queued são reivindicados condicionalmente; estados em espera ficam para o tick. */
export function recoverWfRuns() {
  const queued = db.prepare("SELECT id FROM wf_runs WHERE status = 'queued'").all();
  for (const q of queued) executeWorkflowRun(q.id, { queuedOnly: true }).catch(() => {});
  return 0;
}

/**
 * Reconciliação de `unknown` por evidência: nós com aprovação pendente → waiting_approval;
 * nós com efeito iniciado não confirmado permanecem unknown (decisão do operador decide
 * apenas estados seguros); sem efeito pendente → falha not_executed.
 */
export function reconcileWfRun(adminId, id) {
  if (!owns(adminId, "wf_run", id)) return { error: "not_found" };
  const run = db.prepare("SELECT * FROM wf_runs WHERE id = ?").get(id);
  if (!run) return { error: "not_found" };
  if (run.status === "running")
    return { outcome: "operator_action_required", run: getWfRun(adminId, id) };
  if (run.status !== "unknown") return { error: "wf_reconcile_not_unknown" };
  const ts = now();
  const nodes = db.prepare("SELECT * FROM wf_node_executions WHERE run_id = ?").all(id);
  let pendingApproval = null;
  for (const n of nodes) {
    if (n.status === "unknown" && n.approval_id) {
      const ap = db.prepare("SELECT status FROM approvals WHERE id = ?").get(n.approval_id);
      if (ap?.status === "pending") pendingApproval = n;
    }
  }
  if (pendingApproval) {
    db.prepare(
      "UPDATE wf_node_executions SET status='waiting_approval', updated_at=? WHERE id=?",
    ).run(ts, pendingApproval.id);
    db.prepare("UPDATE wf_runs SET status='waiting_approval', updated_at=? WHERE id=?").run(ts, id);
    emit(id, "reconciled", pendingApproval.node_id, { outcome: "awaiting_approval" });
    audit("wf.run_reconciled", { admin: adminId, ids: [id], status: "awaiting_approval" });
    return { outcome: "awaiting_approval", run: getWfRun(adminId, id) };
  }
  const ranNodes = nodes.filter((n) => n.status === "unknown");
  const executedExternal = ranNodes.some((n) => n.approval_id);
  if (!executedExternal) {
    db.prepare(
      "UPDATE wf_node_executions SET status='failed', error_code='not_executed', updated_at=? WHERE run_id=? AND status='unknown'",
    ).run(ts, id);
    db.prepare(
      "UPDATE wf_runs SET status='failed', error_code='not_executed', finished_at=?, updated_at=? WHERE id=?",
    ).run(ts, ts, id);
    emit(id, "reconciled", null, { outcome: "not_executed" });
    audit("wf.run_reconciled", { admin: adminId, ids: [id], status: "failed" });
    return { outcome: "not_executed", run: getWfRun(adminId, id) };
  }
  return { outcome: "undetermined", run: getWfRun(adminId, id) };
}

/** Tick do executor: retoma runs waiting_dependency com wake_at expirado e runs
 *  waiting_approval cuja aprovação D9 foi resolvida (approved → retoma; rejected → failed). */
export function tickWfRuns({ agentRunner = null } = {}) {
  return Promise.resolve().then(() => {
    const ts = now();
    // Aprovações resolvidas: retoma ou falha o run.
    const waiting = db
      .prepare(
        "SELECT n.id AS node_exec, n.run_id, n.approval_id, n.node_id FROM wf_node_executions n JOIN wf_runs r ON r.id = n.run_id WHERE r.status = 'waiting_approval' AND n.status = 'waiting_approval' AND n.approval_id IS NOT NULL",
      )
      .all();
    for (const w of waiting) {
      const outcome = tx(() => {
        const live = db
          .prepare(
            "SELECT 1 FROM wf_node_executions n JOIN wf_runs r ON r.id=n.run_id WHERE n.id=? AND n.run_id=? AND n.approval_id=? AND n.status='waiting_approval' AND r.status='waiting_approval'",
          )
          .get(w.node_exec, w.run_id, w.approval_id);
        if (!live) return null;
        const ap = db.prepare("SELECT status FROM approvals WHERE id = ?").get(w.approval_id);
        if (!ap || ap.status === "pending" || ap.status === "running") return null;
        if (ap.status === "done" || ap.status === "approved") {
          // A prova de criação não comprova decisão humana; exigir também prova de resolução vinculada ao run e nó.
          if (
            !workflowResolutionValid(
              w.approval_id,
              runOwner(w.run_id),
              ap.status,
              w.run_id,
              w.node_exec,
            )
          ) {
            db.prepare(
              "UPDATE wf_node_executions SET status='failed', error_code='approval_proof_invalid', updated_at=? WHERE id=? AND status='waiting_approval'",
            ).run(ts, w.node_exec);
            db.prepare(
              "UPDATE wf_runs SET status='failed', error_code='approval_proof_invalid', finished_at=?, updated_at=? WHERE id=? AND status='waiting_approval'",
            ).run(ts, ts, w.run_id);
            emit(w.run_id, "approval_resolved", w.node_id, { outcome: "unverified" });
            audit("wf.run_failed", {
              admin: runOwner(w.run_id),
              ids: [w.run_id],
              status: "approval_proof_invalid",
            });
            return null;
          }
          db.prepare(
            "UPDATE wf_node_executions SET status='completed', output_json=?, updated_at=? WHERE id=? AND status='waiting_approval'",
          ).run(JSON.stringify({ approved: true }), ts, w.node_exec);
          emit(w.run_id, "approval_resolved", w.node_id, { outcome: "approved" });
          db.prepare(
            "UPDATE wf_runs SET status='running', updated_at=? WHERE id=? AND status='waiting_approval'",
          ).run(ts, w.run_id);
          return "resume";
        } else {
          db.prepare(
            "UPDATE wf_node_executions SET status='failed', error_code='approval_rejected', updated_at=? WHERE id=? AND status='waiting_approval'",
          ).run(ts, w.node_exec);
          db.prepare(
            "UPDATE wf_runs SET status='failed', error_code='approval_rejected', finished_at=?, updated_at=? WHERE id=? AND status='waiting_approval'",
          ).run(ts, ts, w.run_id);
          emit(w.run_id, "approval_resolved", w.node_id, { outcome: "rejected" });
          audit("wf.run_failed", {
            admin: runOwner(w.run_id),
            ids: [w.run_id],
            status: "approval_rejected",
          });
        }
        return null;
      });
      if (outcome === "resume")
        executeClaimedWorkflowRun(w.run_id, { agentRunner }).catch(() => {});
    }
    // Waits expirados: retoma.
    const due = db
      .prepare(
        "SELECT n.run_id, n.id AS node_exec FROM wf_node_executions n JOIN wf_runs r ON r.id = n.run_id WHERE r.status = 'waiting_dependency' AND n.status = 'waiting_dependency' AND n.wake_at <= ?",
      )
      .all(ts);
    for (const d of due) {
      const claimed = tx(() => {
        const run = db
          .prepare(
            "UPDATE wf_runs SET status='running', updated_at=? WHERE id=? AND status='waiting_dependency' AND EXISTS (SELECT 1 FROM wf_node_executions WHERE id=? AND run_id=? AND status='waiting_dependency' AND wake_at<=?)",
          )
          .run(ts, d.run_id, d.node_exec, d.run_id, ts).changes;
        if (!run) return false;
        const node = db
          .prepare(
            "UPDATE wf_node_executions SET status='completed', output_json=?, updated_at=? WHERE id=? AND run_id=? AND status='waiting_dependency'",
          )
          .run(JSON.stringify({ waited: true }), ts, d.node_exec, d.run_id).changes;
        if (!node) throw new Error("wf_tick_claim_failed");
        return true;
      });
      if (claimed) executeClaimedWorkflowRun(d.run_id, { agentRunner }).catch(() => {});
    }
    return { resumed: waiting.length + due.length };
  });
}

const runOwner = (runId) =>
  db.prepare("SELECT owner_admin_id FROM wf_runs WHERE id = ?").get(runId)?.owner_admin_id;
