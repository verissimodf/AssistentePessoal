// tests/moneyprinter.test.mjs
// Testes unitários para a integração e orquestrador MoneyPrinterTurbo no JARVIS
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-test-mpt-"));
process.env.JARVIS_NO_LISTEN = "1";

const { db } = await import("../server/db.js");
// Fixture espelha o boot do servidor: chave mestra (settings.js) antes de criar admin — com admin
// e sem chave o arranque fail-closed recusa (master_key_missing).
await import("../server/settings.js");
const { createAuth } = await import("../server/auth.js");
const auth = createAuth(db, { dataDir: process.env.JARVIS_DATA_DIR });
auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "mpt_admin",
  password: "senha-muito-forte-1",
});
const ADMIN = auth.validateSession(
  auth.login({ username: "mpt_admin", password: "senha-muito-forte-1", ip: "127.0.0.1" }).sid,
);

// Segundo admin para testes de isolamento multi-tenant
db.prepare("INSERT INTO admins (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run(
  "admin-other-mpt",
  "mpt_other",
  "hash-dummy",
  Date.now(),
);
const OTHER_ADMIN = {
  adminId: "admin-other-mpt",
  username: "mpt_other",
  roles: ["admin"],
  verifiedAdmin: true,
};

const {
  ALLOWED_COMMANDS,
  validateStructuredCommand,
  dispatchMoneyPrinterCommand,
  getMoneyPrinterTask,
  listMoneyPrinterTasks,
  setMoneyPrinterWorker,
} = await import("../server/moneyprinter.js");

const { callTool, TOOL_DEFS } = await import("../server/tools.js");
const { TOOL_SCOPES } = await import("../server/auth.js");
const { TOOL_META } = await import("../server/diagnostics.js");

test("moneyprinter: catálogo de comandos estruturados e restrições de segurança", () => {
  assert.ok(ALLOWED_COMMANDS.has("create_project"));
  assert.ok(ALLOWED_COMMANDS.has("plan_pipeline"));
  assert.ok(ALLOWED_COMMANDS.has("render_scene"));
  assert.ok(ALLOWED_COMMANDS.has("render_final"));
  assert.ok(ALLOWED_COMMANDS.has("get_status"));
  assert.ok(ALLOWED_COMMANDS.has("cancel"));
  assert.ok(ALLOWED_COMMANDS.has("list_artifacts"));
  assert.ok(ALLOWED_COMMANDS.has("montage_video"));

  // Comandos arbitrários devem ser rejeitados
  assert.throws(
    () => validateStructuredCommand("rm_rf", {}),
    /Comando não autorizado/,
    "deve rejeitar comandos arbitrários",
  );
  assert.throws(
    () => validateStructuredCommand("exec_bash", {}),
    /Comando não autorizado/,
    "deve rejeitar comandos de shell",
  );

  // Parâmetros com caminhos arbitrários ou path traversal devem ser rejeitados
  assert.throws(
    () => validateStructuredCommand("render_final", { customPath: "../etc/passwd" }),
    /Seleção de caminhos arbitrários/,
    "deve rejeitar caminhos com traversal ..",
  );
  assert.throws(
    () => validateStructuredCommand("render_final", { path: "/root/secret" }),
    /Seleção de caminhos arbitrários/,
    "deve rejeitar caminhos absolutos raiz /",
  );
  assert.throws(
    () => validateStructuredCommand("render_final", { filePath: "C:\\Windows\\System32" }),
    /Seleção de caminhos arbitrários/,
    "deve rejeitar caminhos com letra de unidade Windows",
  );

  // Comando permitido com parâmetros seguros deve passar
  assert.ok(validateStructuredCommand("create_project", { name: "Shorts Produtivo" }));
});

test("moneyprinter: fluxo de ponta a ponta (create_project -> plan_pipeline -> render_final)", async () => {
  // 1. Criar projeto
  const projRes = await dispatchMoneyPrinterCommand({
    command: "create_project",
    params: {
      name: "Produtividade 10x",
      topic: "Dicas de Foco",
      aspectRatio: "9:16",
      voice: "pt-BR-FranciscaNeural",
    },
    adminId: ADMIN.adminId,
  });
  assert.ok(projRes.ok, "criação do projeto deve ter sucesso");
  assert.ok(projRes.project.id, "projeto deve ter ID");
  const projectId = projRes.project.id;

  // 2. Planejar pipeline
  const planRes = await dispatchMoneyPrinterCommand({
    command: "plan_pipeline",
    params: {
      projectId,
      videoSubject: "Foco Absoluto",
      videoScript: "1. Elimine notificações. 2. Trabalhe em blocos de 25 minutos.",
      terms: ["produtividade", "foco"],
      duration: 30,
    },
    adminId: ADMIN.adminId,
  });
  assert.ok(planRes.ok, "planejamento de pipeline deve ter sucesso");
  assert.equal(planRes.plan.projectId, projectId);

  // 3. Preparar cena individual
  const sceneRes = await dispatchMoneyPrinterCommand({
    command: "render_scene",
    params: {
      projectId,
      sceneIndex: 0,
      scriptSegment: "Elimine distrações visuais e sonoras",
    },
    adminId: ADMIN.adminId,
  });
  assert.ok(sceneRes.ok, "preparação de cena deve ter sucesso");
  assert.equal(sceneRes.scene.status, "prepared");

  // 4. Renderizar vídeo final com worker mock determinístico
  setMoneyPrinterWorker(async ({ task, outputPath }) => {
    task.status = "rendering";
    task.progress = 50;
    const { writeFileSync } = await import("node:fs");
    writeFileSync(outputPath, "MOCK_MP4_BINARY_DATA", "utf8");
  });

  const renderRes = await dispatchMoneyPrinterCommand({
    command: "render_final",
    params: {
      projectId,
      title: "Vídeo Produtividade 10x",
      aspectRatio: "9:16",
    },
    adminId: ADMIN.adminId,
  });
  assert.ok(renderRes.ok, "despacho de render deve retornar sucesso");
  const taskId = renderRes.task.id;

  // Aguarda processamento assíncrono
  await new Promise((resolve) => setTimeout(resolve, 50));

  // 5. Consultar status da tarefa
  const statusRes = await dispatchMoneyPrinterCommand({
    command: "get_status",
    params: { taskId },
    adminId: ADMIN.adminId,
  });
  assert.ok(statusRes.ok, "get_status deve ter sucesso");
  assert.equal(statusRes.task.status, "ready");
  assert.equal(statusRes.task.progress, 100);
  assert.ok(statusRes.task.output_path, "deve ter caminho do artefato gerado");
  assert.ok(existsSync(statusRes.task.output_path), "o artefato renderizado deve existir em disco");

  // 6. Listar artefatos
  const artRes = await dispatchMoneyPrinterCommand({
    command: "list_artifacts",
    params: {},
    adminId: ADMIN.adminId,
  });
  assert.ok(artRes.ok, "list_artifacts deve ter sucesso");
  assert.ok(
    artRes.artifacts.some((a) => a.id === taskId),
    "o artefato recém criado deve estar na lista",
  );

  setMoneyPrinterWorker(null);
});

test("moneyprinter: cancelamento de tarefa", async () => {
  const renderRes = await dispatchMoneyPrinterCommand({
    command: "render_final",
    params: { title: "Vídeo Cancelável" },
    adminId: ADMIN.adminId,
  });
  const taskId = renderRes.task.id;

  const cancelRes = await dispatchMoneyPrinterCommand({
    command: "cancel",
    params: { taskId },
    adminId: ADMIN.adminId,
  });
  assert.ok(cancelRes.ok);
  assert.equal(cancelRes.status, "cancelled");

  const status = getMoneyPrinterTask(ADMIN.adminId, taskId);
  assert.equal(status.status, "cancelled");
});

test("moneyprinter: isolamento multi-tenant de dados e permissões", async () => {
  // Criar projeto com ADMIN
  const projRes = await dispatchMoneyPrinterCommand({
    command: "create_project",
    params: { name: "Projeto Privado Admin 1" },
    adminId: ADMIN.adminId,
  });
  const projectId = projRes.project.id;

  // OTHER_ADMIN tenta planejar pipeline do projeto do ADMIN -> deve ser negado
  await assert.rejects(
    async () => {
      await dispatchMoneyPrinterCommand({
        command: "plan_pipeline",
        params: { projectId, videoSubject: "Invasão" },
        adminId: OTHER_ADMIN.adminId,
      });
    },
    /não pertencente ao administrador/,
    "outro admin não pode planejar ou manipular projeto alheio",
  );

  // Renderizar tarefa como ADMIN
  const renderRes = await dispatchMoneyPrinterCommand({
    command: "render_final",
    params: { projectId, title: "Vídeo Exclusivo Admin 1" },
    adminId: ADMIN.adminId,
  });
  const taskId = renderRes.task.id;

  // OTHER_ADMIN tenta consultar status
  const otherStatus = await dispatchMoneyPrinterCommand({
    command: "get_status",
    params: { taskId },
    adminId: OTHER_ADMIN.adminId,
  });
  assert.equal(otherStatus.ok, false);
  assert.equal(otherStatus.error, "task_not_found");

  // OTHER_ADMIN listando artefatos não deve enxergar os artefatos do ADMIN
  const otherList = await dispatchMoneyPrinterCommand({
    command: "list_artifacts",
    params: {},
    adminId: OTHER_ADMIN.adminId,
  });
  assert.ok(
    !otherList.artifacts.some((a) => a.id === taskId),
    "artefatos de outro admin não devem vazar na listagem",
  );
});

test("moneyprinter: ferramentas registradas e execução via callTool", async () => {
  // 1. Escopos e definições
  assert.equal(TOOL_SCOPES["money_dispatch_command"], "media:generate");
  assert.equal(TOOL_SCOPES["money_get_status"], "media:read");
  assert.equal(TOOL_SCOPES["money_list_artifacts"], "media:read");

  assert.ok(TOOL_DEFS["money_dispatch_command"]);
  assert.ok(TOOL_DEFS["money_get_status"]);
  assert.ok(TOOL_DEFS["money_list_artifacts"]);

  // 2. Metadados de diagnóstico
  assert.ok(TOOL_META["money_dispatch_command"]);
  assert.ok(TOOL_META["money_get_status"]);
  assert.ok(TOOL_META["money_list_artifacts"]);

  // 3. Execução de money_dispatch_command via callTool
  const createResStr = await callTool(
    "money_dispatch_command",
    {
      command: "create_project",
      params: { name: "Projeto via Tool", topic: "Automação" },
    },
    { principal: ADMIN },
  );
  const createRes = JSON.parse(createResStr);
  assert.ok(createRes.ok);
  assert.ok(createRes.project.id);

  // 4. Listagem via callTool
  const listResStr = await callTool("money_list_artifacts", {}, { principal: ADMIN });
  const listRes = JSON.parse(listResStr);
  assert.ok(Array.isArray(listRes));
});

test("moneyprinter: proteção contra path traversal em projectId e ausência de falsos positivos (A-01 e A-02)", async () => {
  // A-01: Rejeição de traversal em projectId
  assert.throws(
    () => validateStructuredCommand("plan_pipeline", { projectId: "../malicious_dir" }),
    /Identificador de projeto inválido ou malformado/,
  );
  assert.throws(
    () => validateStructuredCommand("render_final", { projectId: "sub/dir" }),
    /Identificador de projeto inválido ou malformado/,
  );
  assert.throws(
    () => validateStructuredCommand("render_final", { projectId: "sub\\dir" }),
    /Identificador de projeto inválido ou malformado/,
  );

  // A-01: Rejeição de render_final com projectId não pertencente ao admin
  await assert.rejects(
    async () =>
      dispatchMoneyPrinterCommand({
        command: "render_final",
        params: { projectId: "proj-estranho-nao-existente" },
        adminId: ADMIN.adminId,
      }),
    /Projeto inválido ou não pertencente ao administrador/,
  );

  // A-02: Quando o serviço MPT está inacessível e não há worker mock, a tarefa DEVE falhar (nunca 'ready')
  // e NUNCA gerar arquivo de texto fictício .mp4
  const proj = await dispatchMoneyPrinterCommand({
    command: "create_project",
    params: { name: "Projeto Teste Falha" },
    adminId: ADMIN.adminId,
  });

  setMoneyPrinterWorker(null); // remove qualquer mock

  const renderRes = await dispatchMoneyPrinterCommand({
    command: "render_final",
    params: { projectId: proj.project.id, title: "Render Falha Real" },
    adminId: ADMIN.adminId,
  });

  // Aguarda processamento assíncrono falhar
  let status;
  for (let i = 0; i < 50; i++) {
    status = await dispatchMoneyPrinterCommand({
      command: "get_status",
      params: { taskId: renderRes.task.id },
      adminId: ADMIN.adminId,
    });
    if (status.task && status.task.status !== "rendering" && status.task.status !== "queued") {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  assert.equal(status.ok, true);
  assert.equal(
    status.task.status,
    "failed",
    "deve marcar failed quando serviço MPT estiver offline",
  );
  assert.ok(status.task.error, "deve conter mensagem de erro de renderização");
});
