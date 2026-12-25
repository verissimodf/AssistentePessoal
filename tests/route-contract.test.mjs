// Contrato de rotas (Fase 1, item 1.10): inventário estático das rotas registradas
// em server/index.js e server/routes/*.js, sem subir o serviço. Protege a quebra do
// monolito (Pacote B): mover rota de arquivo não pode mudar método, padrão nem acesso
// sem este teste acusar. Rota nova/alterada = atualizar as constantes abaixo de
// propósito, na revisão do PR.
//
// Health: GET /api/health já existe, é pública e mínima (contrato de campos em
// tests/http-auth.test.mjs). Pacote D (1.5) somou GET /api/readiness e
// GET /api/metrics, ambas "session" — públicas continuam exatamente 7.
// Pacote G (1.8) somou /api/mcp/* (10 rotas, todas "session").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCOPES } from "../server/auth.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTE_RE = /route\(\s*"(GET|POST|PUT|PATCH|DELETE)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"/g;
// Fábrica CRUD dinâmica em index.js: agents/bots × GET/POST/PUT/DELETE.
const DYNAMIC_RE =
  /route\(\s*"(GET|POST|PUT|DELETE)"\s*,\s*`\/api\/\$\{name\}(\/:id)?`\s*,\s*`\$\{name\}:(read|write)`/g;
const DYNAMIC_RESOURCES = ["agents", "bots"];

function inventory() {
  const files = [
    join(ROOT, "server", "index.js"),
    ...readdirSync(join(ROOT, "server", "routes"))
      .filter((f) => f.endsWith(".js"))
      .sort()
      .map((f) => join(ROOT, "server", "routes", f)),
  ];
  const routes = [];
  let occurrences = 0;
  let accounted = 0;
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    occurrences += [...src.matchAll(/\broute\(/g)].length;
    for (const m of src.matchAll(ROUTE_RE)) {
      routes.push({ method: m[1], pattern: m[2], access: m[3] });
      accounted += 1;
    }
    for (const m of src.matchAll(DYNAMIC_RE)) {
      accounted += 1;
      for (const name of DYNAMIC_RESOURCES)
        routes.push({
          method: m[1],
          pattern: `/api/${name}${m[2] || ""}`,
          access: `${name}:${m[3]}`,
        });
    }
  }
  return { routes, occurrences, accounted };
}

const { routes, occurrences, accounted } = inventory();

test("inventário cobre toda chamada route() (parser não fica para trás)", () => {
  assert.equal(
    accounted,
    occurrences,
    "há route() em formato novo: ensine o inventário a lê-lo antes de seguir",
  );
});

test("total de rotas registradas é o esperado (mudança é deliberada)", () => {
  // 371 literais + 8 da fábrica CRUD (agents/bots). +2 do Pacote D
  // (/api/readiness, /api/metrics, sessão admin). +10 do Pacote G
  // (/api/mcp/*, sessão admin). Atualizar junto da rota nova.
  assert.equal(routes.length, 389);
});

test("nenhuma rota duplicada (método + padrão)", () => {
  const seen = new Set();
  const dups = [];
  for (const r of routes) {
    const key = `${r.method} ${r.pattern}`;
    if (seen.has(key)) dups.push(key);
    seen.add(key);
  }
  assert.deepEqual(dups, []);
});

test("todo acesso é public, session ou escopo conhecido", () => {
  const allowed = new Set(["public", "session", ...SCOPES]);
  const bad = routes.filter((r) => !allowed.has(r.access));
  assert.deepEqual(
    bad,
    [],
    `acesso desconhecido (escopo novo entra em SCOPES, auth.js): ${JSON.stringify(bad)}`,
  );
});

test("rotas públicas são exatamente a lista mínima aprovada", () => {
  const publicRoutes = routes
    .filter((r) => r.access === "public")
    .map((r) => `${r.method} ${r.pattern}`)
    .sort();
  assert.deepEqual(publicRoutes, [
    "GET /api/health",
    "GET /api/oauth/callback",
    "GET /api/social/media/:token",
    "POST /api/auth/login",
    "POST /api/auth/setup",
    "POST /api/if/webhooks/:producerId",
    "POST /api/integrations/agentmail/webhook",
  ]);
});

test("padrões bem-formados sob /api e health pública única", () => {
  for (const r of routes) {
    assert.match(r.pattern, /^\/api\/[a-zA-Z0-9\-_/:]+$/, r.pattern);
    assert.ok(!r.pattern.endsWith("/"), `barra final: ${r.pattern}`);
    for (const seg of r.pattern.split("/"))
      if (seg.startsWith(":")) assert.match(seg, /^:[a-zA-Z][a-zA-Z0-9]*$/, r.pattern);
  }
  const health = routes.filter((r) => r.pattern === "/api/health");
  assert.deepEqual(health, [{ method: "GET", pattern: "/api/health", access: "public" }]);
});
