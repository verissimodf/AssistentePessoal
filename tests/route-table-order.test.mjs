// Ordem de registro das rotas (Fase 1, item 1.2): a quebra do monolito
// server/index.js em server/routes/<domínio>.js não pode mudar a ordem em que as
// rotas são registradas (a primeira que casa vence no despachante HTTP), nem
// método, padrão ou acesso. O hash abaixo é do inventário ordenado
// (método+padrão+acesso) capturado antes da extração; rota nova/alterada muda o
// hash de propósito, na revisão do PR. Complementa o inventário estático de
// tests/route-contract.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-routes-"));
process.env.JARVIS_NO_LISTEN = "1";
const { routeTable } = await import("../server/index.js");

test("inventário ordenado de rotas confere (389 rotas; +2 do Pacote D, +10 do Pacote G)", () => {
  const routes = routeTable();
  assert.equal(routes.length, 389);
  assert.deepEqual(routes[0], { method: "GET", pattern: "/api/health", access: "public" });
  assert.deepEqual(routes[routes.length - 1], {
    method: "GET",
    pattern: "/api/mcp/calls",
    access: "session",
  });
  const hash = createHash("sha256").update(JSON.stringify(routes)).digest("hex");
  assert.equal(hash, "2b9198484bc4f1fedc9b2756d9c975c80ae318ab811a9f81853b22c32df751c0");
});
