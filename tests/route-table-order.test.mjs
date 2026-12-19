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

test("inventário ordenado de rotas é idêntico ao pré-extração (377 rotas)", () => {
  const routes = routeTable();
  assert.equal(routes.length, 377);
  assert.deepEqual(routes[0], { method: "GET", pattern: "/api/health", access: "public" });
  assert.deepEqual(routes[routes.length - 1], {
    method: "GET",
    pattern: "/api/openfilm/projects/:id/exports/:file",
    access: "media:read",
  });
  const hash = createHash("sha256").update(JSON.stringify(routes)).digest("hex");
  assert.equal(hash, "0373dd15a989ac646b57e6d9f0b06b4212c76348dd5ee3036f4e057eb73b5d9b");
});
