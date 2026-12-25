// Equivalência do registro declarativo de ferramentas (Fase 1, item 1.3).
// O switch de callTool virou registro por domínio em server/tools/*.js; este teste
// garante que nome, escopo declarado, capacidade D9 e definição pública continuam
// batendo com as autoridades existentes: TOOL_SCOPES (auth.js, re-checado em
// callTool) e D9_CAPABLE_TOOLS (policies.js). Ferramenta nova entra no registro do
// domínio com escopo em TOOL_SCOPES — sem tocar no despachante.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-tools-"));
process.env.JARVIS_NO_LISTEN = "1";
const { TOOL_DEFS, TOOL_REGISTRY, callTool } = await import("../server/tools.js");
const { TOOL_SCOPES } = await import("../server/auth.js");
const { D9_CAPABLE_TOOLS } = await import("../server/policies.js");

test("registro cobre o catálogo inteiro, sem duplicatas e na mesma ordem", () => {
  const names = TOOL_REGISTRY.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "ferramenta duplicada no registro");
  assert.deepEqual(names, Object.keys(TOOL_DEFS));
  assert.equal(names.length, 69);
});

test("def declarada é exatamente a definição pública exposta", () => {
  for (const tool of TOOL_REGISTRY) {
    assert.equal(TOOL_DEFS[tool.name], tool.def, tool.name);
    assert.equal(typeof tool.def.description, "string", tool.name);
    assert.equal(typeof tool.handler, "function", tool.name);
  }
});

test("escopo declarado bate com TOOL_SCOPES (autoridade em runtime)", () => {
  for (const tool of TOOL_REGISTRY) assert.equal(tool.scope, TOOL_SCOPES[tool.name], tool.name);
});

test("capacidade D9 declarada bate com D9_CAPABLE_TOOLS (policies.js)", () => {
  for (const tool of TOOL_REGISTRY)
    assert.equal(tool.d9, D9_CAPABLE_TOOLS.has(tool.name), tool.name);
  assert.deepEqual(
    TOOL_REGISTRY.filter((t) => t.d9)
      .map((t) => t.name)
      .sort(),
    [...D9_CAPABLE_TOOLS].sort(),
  );
});

test("escopos sem ferramenta no registro são só as engineering_* (despacho próprio)", () => {
  const registered = new Set(TOOL_REGISTRY.map((t) => t.name));
  const orphan = Object.keys(TOOL_SCOPES).filter((n) => !registered.has(n));
  assert.ok(orphan.length > 0);
  assert.ok(
    orphan.every((n) => n.startsWith("engineering_")),
    orphan.join(","),
  );
});

test("despachante genérico: desconhecida e sem escopo falham como antes", async () => {
  const ctx = { principal: { type: "admin", adminId: "admin-teste", scopes: ["*"] }, pending: [] };
  assert.equal(
    await callTool("ferramenta_que_nao_existe", {}, ctx),
    "Ferramenta desconhecida: ferramenta_que_nao_existe",
  );
  const semEscopo = { principal: { type: "bot", adminId: "admin-teste", scopes: [] }, pending: [] };
  assert.match(await callTool("web_search", { query: "x" }, semEscopo), /Permissão negada/);
});
