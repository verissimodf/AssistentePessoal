// F-004: limite de ingress por credencial. Duas camadas:
//  1. unidade do limitador (janela, isolamento por chave/classe, desligamento explícito);
//  2. integração HTTP real com o `createApp`, provando 429 + retry-after e que rota pública não
//     consome orçamento.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// O ambiente e o app precisam existir ANTES de registrar qualquer teste: `node:test` começa a
// executar testes conforme são registrados, e um `await` de topo depois disso deixa as promessas
// pendentes órfãs ("event loop has already resolved").
const dir = mkdtempSync(join(tmpdir(), "jarvis-ratelimit-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
process.env.JARVIS_RATE_LIMIT_DEFAULT = "4";
process.env.JARVIS_RATE_LIMIT_LLM = "2";

const { createRateLimiter, limitsFromEnv, routeClass, RATE_LIMITS_PER_MINUTE } =
  await import("../server/rate-limit.js");
const { createApp } = await import("../server/index.js");
const { auth } = await import("../server/db.js");

test("unidade: nega acima do limite e informa retry-after dentro da janela", () => {
  let t = 1_000;
  const rl = createRateLimiter({ limits: { default: 2, llm: 1 }, clock: () => t });
  assert.deepEqual(rl.hit("k"), { allowed: true, limit: 2, remaining: 1, retryAfter: 0 });
  assert.equal(rl.hit("k").remaining, 0);
  const denied = rl.hit("k");
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfter, 60);
  t += 30_000;
  assert.equal(rl.hit("k").allowed, false, "meia janela ainda está bloqueado");
  assert.equal(rl.hit("k").retryAfter, 30);
  t += 30_000;
  assert.equal(rl.hit("k").allowed, true, "janela nova libera");
});

test("unidade: chaves e classes são orçamentos independentes", () => {
  const rl = createRateLimiter({ limits: { default: 1, llm: 1 } });
  assert.equal(rl.hit("a").allowed, true);
  assert.equal(rl.hit("a").allowed, false);
  assert.equal(rl.hit("b").allowed, true, "outra credencial tem o próprio teto");
  assert.equal(rl.hit("a", "llm").allowed, true, "classe cara tem o próprio teto");
});

test("unidade: limite 0 desliga a classe sem contar", () => {
  const rl = createRateLimiter({ limits: { default: 0, llm: 0 } });
  for (let i = 0; i < 100; i++) assert.equal(rl.hit("k").allowed, true);
  assert.equal(rl.size(), 0);
});

test("unidade: mapa de chaves não cresce sem limite (descarta a entrada mais antiga)", () => {
  const rl = createRateLimiter({ limits: { default: 5 }, maxKeys: 3 });
  for (const k of ["a", "b", "c", "d", "e"]) rl.hit(k);
  assert.equal(rl.size(), 3);
});

test("unidade: ambiente inválido mantém o padrão e 0 desliga", () => {
  assert.deepEqual(limitsFromEnv({}), RATE_LIMITS_PER_MINUTE);
  assert.deepEqual(limitsFromEnv({ JARVIS_RATE_LIMIT_DEFAULT: "abc" }), RATE_LIMITS_PER_MINUTE);
  assert.deepEqual(limitsFromEnv({ JARVIS_RATE_LIMIT_DEFAULT: "-5" }), RATE_LIMITS_PER_MINUTE);
  assert.deepEqual(limitsFromEnv({ JARVIS_RATE_LIMIT_LLM: "0" }), {
    ...RATE_LIMITS_PER_MINUTE,
    llm: 0,
  });
  assert.deepEqual(limitsFromEnv({ JARVIS_RATE_LIMIT_LLM: "7" }).llm, 7);
  // O compose repassa `${VAR:-}` como string vazia: isso é "não definido", nunca "0" (desligado).
  assert.deepEqual(
    limitsFromEnv({ JARVIS_RATE_LIMIT_DEFAULT: "", JARVIS_RATE_LIMIT_LLM: "   " }),
    RATE_LIMITS_PER_MINUTE,
  );
});

test("unidade: classificação de rotas caras", () => {
  for (const p of [
    "/api/chat",
    "/api/chat/stream",
    "/api/research",
    "/api/research/abc/execute",
    "/api/tts",
    "/api/documents",
    "/api/documents/abc/ask",
    "/api/voice/stt",
    "/api/agents/definitions",
  ])
    assert.equal(routeClass(p), "llm", p);
  for (const p of ["/api/health", "/api/auth/me", "/api/memories", "/api/skills"])
    assert.equal(routeClass(p), "default", p);
});

// ---- integração HTTP -------------------------------------------------------
const PW = "senha-muito-forte-rate-1";
const ORIGIN = "http://localhost:8080";
let server, base, cookie;

const get = (path) => fetch(`${base}${path}`, { headers: { origin: ORIGIN, cookie } });

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  const { token } = auth.ensureBootstrap();
  await fetch(`${base}/api/auth/setup`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ token, username: "limite", password: PW }),
  });
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ username: "limite", password: PW }),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
});

after(() => server.close());

test("integração: rota pública nunca consome orçamento", async () => {
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`${base}/api/health`, { headers: { origin: ORIGIN } });
    assert.equal(r.status, 200);
  }
});

test("integração: 5ª requisição autenticada na janela recebe 429 com retry-after", async () => {
  for (let i = 0; i < 4; i++) {
    const r = await get("/api/auth/me");
    assert.equal(r.status, 200, `requisição ${i + 1}`);
  }
  const blocked = await get("/api/auth/me");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "60");
  const body = await blocked.json();
  assert.equal(body.error, "rate_limited");
  assert.equal(body.retryAfter, 60);
  assert.equal(body.class, "default");
});
