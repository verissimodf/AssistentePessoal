// Cliente MCP governado (Fase 1, item 1.8 — Pacote G, decisão F5).
// Prova com fixture local stdio (sem rede): quarentena bloqueia visibilidade e
// execução, classificação libera só com escopo, D9 enfileira sem executar,
// mudança de definição re-quarentena, injeção vem delimitada, timeout vira
// unknown sem retry, segredo mascarado e fora de auditoria, outro dono não vê.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-mcp-"));
process.env.JARVIS_NO_LISTEN = "1";

const { db } = await import("../server/db.js");
const mcp = await import("../server/mcp-client.js");

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "mcp-fixture-server.mjs");
const ADMIN = "admin-mcp-a";
const OTHER = "admin-mcp-b";
db.prepare(
  "INSERT OR IGNORE INTO admins (id, username, password_hash, created_at) VALUES (?,?,?,?)",
).run(ADMIN, "mcp-a", "x", new Date().toISOString());
db.prepare(
  "INSERT OR IGNORE INTO admins (id, username, password_hash, created_at) VALUES (?,?,?,?)",
).run(OTHER, "mcp-b", "x", new Date().toISOString());

const SECRET = "segredo-fixture-123";
let server;
let tools;

async function setup() {
  if (server) return;
  server = mcp.registerMcpServer(ADMIN, {
    name: "Fixture",
    command: process.execPath,
    args: [FIXTURE],
    env: { FIXTURE_SECRET: SECRET },
  });
  const discovered = await mcp.discoverMcpServer(ADMIN, server.id);
  tools = Object.fromEntries(discovered.tools.map((t) => [t.remoteName, t]));
}

test("registro nasce desabilitado, segredo cifrado e mascarado na API", async () => {
  await setup();
  assert.equal(server.enabled, false);
  assert.deepEqual(server.envNames, ["FIXTURE_SECRET"]);
  assert.ok(!JSON.stringify(server).includes(SECRET));
  const row = db
    .prepare("SELECT env_secret_encrypted FROM mcp_servers WHERE id = ?")
    .get(server.id);
  assert.ok(row.env_secret_encrypted.startsWith("enc:"));
  assert.ok(!row.env_secret_encrypted.includes(SECRET));
  // Comando arbitrário com shell/interpolação é recusado.
  assert.throws(
    () => mcp.registerMcpServer(ADMIN, { name: "X", command: "node; rm -rf /", args: [] }),
    /mcp_command_invalid/,
  );
  assert.throws(
    () => mcp.registerMcpServer(ADMIN, { name: "X", command: "node", args: [] }),
    /mcp_command_invalid/,
  );
});

test("descoberta coloca tudo em quarentena: invisível e inexequível", async () => {
  await setup();
  assert.equal(Object.keys(tools).length, 6);
  for (const t of Object.values(tools)) assert.equal(t.status, "quarantine");
  assert.deepEqual(mcp.governedMcpToolDefs(ADMIN), {});
  assert.equal(mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_read.publicName), null);
  // Mesmo habilitando o servidor, quarentena continua invisível.
  mcp.setMcpServerEnabled(ADMIN, server.id, true);
  assert.deepEqual(mcp.governedMcpToolDefs(ADMIN), {});
  assert.equal(mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_read.publicName), null);
});

test("classificação exige escopo existente e não proibido", async () => {
  await setup();
  assert.throws(
    () => mcp.classifyMcpTool(ADMIN, tools.fixture_read.id, { scope: "nada" }),
    /mcp_scope_invalid/,
  );
  assert.throws(
    () => mcp.classifyMcpTool(ADMIN, tools.fixture_read.id, { scope: "host:run" }),
    /mcp_scope_invalid/,
  );
  const t = mcp.classifyMcpTool(ADMIN, tools.fixture_read.id, { scope: "documents:read" });
  assert.equal(t.status, "classified");
  assert.equal(t.scope, "documents:read");
  const defs = mcp.governedMcpToolDefs(ADMIN);
  assert.ok(defs[tools.fixture_read.publicName]);
  assert.deepEqual(defs[tools.fixture_read.publicName].required, ["q"]);
});

test("execução classificada sem D9 devolve saída delimitada", async () => {
  await setup();
  const entry = mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_read.publicName);
  const out = await mcp.callGovernedMcpTool(ADMIN, entry, { q: "ola" }, { pending: [] });
  assert.match(out, /<<<MCP_UNTRUSTED/);
  assert.match(out, /fixture:ola/);
  assert.match(out, /<<<END_MCP_UNTRUSTED>>>/);
  const calls = mcp.listMcpCalls(ADMIN);
  assert.equal(calls[0].outcome, "success");
  assert.ok(!JSON.stringify(calls).includes("ola")); // auditoria sem conteúdo
});

test("injeção do servidor vem delimitada e sem quebrar o delimitador", async () => {
  await setup();
  mcp.classifyMcpTool(ADMIN, tools.fixture_injection.id, { scope: "web" });
  const entry = mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_injection.publicName);
  const out = await mcp.callGovernedMcpTool(ADMIN, entry, {}, { pending: [] });
  assert.match(out, /^<<<MCP_UNTRUSTED/);
  assert.equal((out.match(/<<<END_MCP_UNTRUSTED>>>/g) || []).length, 1);
  assert.match(out, /\[delimitador removido\]/);
});

test("D9 classificado enfileira aprovação com fingerprint e não executa", async () => {
  await setup();
  mcp.classifyMcpTool(ADMIN, tools.fixture_effect.id, {
    scope: "documents:write",
    requiresApproval: true,
  });
  const entry = mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_effect.publicName);
  const pending = [];
  const out = await mcp.callGovernedMcpTool(ADMIN, entry, { value: "v1" }, { pending });
  assert.match(out, /aprovação do usuário \(D9\)/);
  assert.equal(pending.length, 1);
  const action = JSON.parse(
    db.prepare("SELECT action FROM approval_actions WHERE approval_id = ?").get(pending[0].id)
      .action,
  );
  assert.equal(action.kind, "mcp_call");
  assert.equal(action.fingerprint, mcp.mcpArgsFingerprint({ value: "v1" }));
  assert.equal(mcp.listMcpCalls(ADMIN)[0].outcome, "approval_requested");
  // Execução pós-aprovação revalida e executa uma vez.
  const r = await mcp.executeMcpCall(ADMIN, action, { approvalId: pending[0].id });
  assert.equal(r.state, "completed");
  assert.match(r.output, /efeito aplicado: v1/);
  // Fingerprint adulterado bloqueia.
  const bad = await mcp.executeMcpCall(ADMIN, { ...action, args: { value: "outro" } });
  assert.equal(bad.state, "failed");
});

test("timeout pós-envio vira unknown, sem retry automático", async () => {
  await setup();
  mcp.classifyMcpTool(ADMIN, tools.fixture_slow.id, { scope: "web" });
  const entry = mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_slow.publicName);
  const out = await mcp.callGovernedMcpTool(ADMIN, entry, {}, { pending: [], timeoutMs: 400 });
  assert.match(out, /unknown/);
  assert.match(out, /NÃO será reexecutada/);
  assert.equal(mcp.listMcpCalls(ADMIN)[0].outcome, "unknown");
});

test("erro de ferramenta é failed delimitado, não exceção", async () => {
  await setup();
  mcp.classifyMcpTool(ADMIN, tools.fixture_fail.id, { scope: "web" });
  const entry = mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_fail.publicName);
  const out = await mcp.callGovernedMcpTool(ADMIN, entry, {}, { pending: [] });
  assert.match(out, /falha simulada/);
  assert.equal(mcp.listMcpCalls(ADMIN)[0].outcome, "error");
});

test("segredo não aparece em listagem nem auditoria", async () => {
  await setup();
  mcp.classifyMcpTool(ADMIN, tools.fixture_secret_echo.id, { scope: "web" });
  const entry = mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_secret_echo.publicName);
  const out = await mcp.callGovernedMcpTool(ADMIN, entry, {}, { pending: [] });
  assert.ok(out.includes(SECRET)); // só na saída delimitada da ferramenta classificada
  assert.ok(!JSON.stringify(mcp.listMcpServers(ADMIN)).includes(SECRET));
  assert.ok(!JSON.stringify(mcp.getMcpServer(ADMIN, server.id)).includes(SECRET));
  assert.ok(!JSON.stringify(mcp.listMcpCalls(ADMIN)).includes(SECRET));
  const auditRows = db.prepare("SELECT kind, detail FROM audit WHERE kind LIKE 'mcp.%'").all();
  assert.ok(auditRows.length > 0);
  assert.ok(!JSON.stringify(auditRows).includes(SECRET));
});

test("mudança de definição na redescoberta volta para quarentena", async () => {
  await setup();
  const v2 = mcp.registerMcpServer(ADMIN, {
    name: "Fixture V2",
    command: process.execPath,
    args: [FIXTURE],
    env: { MCP_FIXTURE_VARIANT: "2" },
  });
  // Simula o mesmo servidor mudando de definição: reaponta o registro v1 para
  // a variante 2 via env cifrado do v2 não é o caminho; aqui provamos com o
  // servidor v2 descoberto e depois comparado ao hash classificado do v1.
  const d2 = await mcp.discoverMcpServer(ADMIN, v2.id);
  const read2 = d2.tools.find((t) => t.remoteName === "fixture_read");
  assert.notEqual(read2.definitionHash, tools.fixture_read.definitionHash);
  // E no mesmo servidor: classificar, trocar a definição gravada como se a
  // redescoberta tivesse trazido outra, e redescobrir restaura quarentena
  // apenas quando o hash muda — provado adulterando a descrição no banco e
  // redescobrindo a fixture original.
  const t = mcp.classifyMcpTool(ADMIN, read2.id, { scope: "web" });
  assert.equal(t.status, "classified");
  db.prepare("UPDATE mcp_tools SET definition_hash = 'hash-antigo' WHERE id = ?").run(read2.id);
  const again = await mcp.discoverMcpServer(ADMIN, v2.id);
  const after = again.tools.find((x) => x.remoteName === "fixture_read");
  assert.equal(after.status, "quarantine");
  assert.equal(after.scope, null);
  assert.equal(again.requarantined, 1);
  mcp.deleteMcpServer(ADMIN, v2.id);
});

test("outro dono não vê, não classifica e não executa", async () => {
  await setup();
  assert.deepEqual(mcp.listMcpServers(OTHER), []);
  assert.equal(mcp.getMcpServer(OTHER, server.id), null);
  assert.equal(mcp.classifyMcpTool(OTHER, tools.fixture_read.id, { scope: "web" }), null);
  assert.equal(mcp.resolveGovernedMcpTool(OTHER, tools.fixture_read.publicName), null);
  assert.deepEqual(mcp.governedMcpToolDefs(OTHER), {});
  assert.equal(await mcp.discoverMcpServer(OTHER, server.id), null);
  assert.equal(mcp.deleteMcpServer(OTHER, server.id), false);
});

test("servidor desabilitado some do catálogo e não executa", async () => {
  await setup();
  mcp.setMcpServerEnabled(ADMIN, server.id, false);
  assert.deepEqual(mcp.governedMcpToolDefs(ADMIN), {});
  assert.equal(mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_read.publicName), null);
  mcp.setMcpServerEnabled(ADMIN, server.id, true);
  assert.ok(mcp.resolveGovernedMcpTool(ADMIN, tools.fixture_read.publicName));
});
