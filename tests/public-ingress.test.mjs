// Ingresso público e de rede.
// - rotas públicas têm teto por IP de origem (o rate limiter antigo só cobria credencial);
// - com JARVIS_TRUSTED_PEERS configurado, loopback/self continuam liberados e um IP
//   externo não listado é recusado antes de qualquer autenticação.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-ingress-"));
process.env.JARVIS_NO_LISTEN = "1";
process.env.JARVIS_RATE_LIMIT_PUBLIC = "5";
process.env.JARVIS_TRUSTED_PEERS = "203.0.113.9";
delete process.env.JARVIS_TRUSTED_PEER_HOSTS;

const { createApp } = await import("../server/index.js");

const ORIGIN = "http://localhost:8080";
let server, base;

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server?.close());

test("loopback continua liberado mesmo com allowlist de peers ativa", async () => {
  const r = await fetch(`${base}/api/health`, { headers: { origin: ORIGIN } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
});

test("rota pública tem teto por IP e devolve 429 com retry-after", async () => {
  let limited = null;
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`${base}/api/health`, { headers: { origin: ORIGIN } });
    if (r.status === 429) {
      limited = r;
      break;
    }
  }
  assert.ok(limited, "deveria limitar após o teto de 5/min");
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  const body = await limited.json();
  assert.equal(body.error, "rate_limited");
  assert.equal(body.class, "public");
});

test("X-Forwarded-For não contorna o teto (a chave é o socket)", async () => {
  const r = await fetch(`${base}/api/health`, {
    headers: { origin: ORIGIN, "x-forwarded-for": "198.51.100.77" },
  });
  assert.equal(r.status, 429);
});
