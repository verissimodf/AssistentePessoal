// Fase 3 — A3: Research Critic Pass, Modo Conselho opt-in e versões reversíveis (meta.versions).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-a3-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
process.env.JARVIS_ALLOW_INSECURE_SIDECAR = "1";

const { db, auth, uid } = await import("../server/db.js");
const { createApp } = await import("../server/index.js");
const { updateSettings } = await import("../server/settings.js");
const { getConversation } = await import("../server/conversations.js");
const research = await import("../server/research.js");
const search = await import("../server/research-search.js");
const llm = await import("../server/llm.js");

const PW = "senha-muito-forte-a3";
const ORIGIN = "http://localhost:8080";
let adminA = null;
let adminB = null;
let server = null;
let base = "";

async function loginAs(username, password) {
  const r = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(r.status, 200);
  const { csrf } = await r.json();
  return { cookie: r.headers.get("set-cookie").split(";")[0], csrf };
}

async function startMockProvider(responder) {
  const srv = http.createServer(async (req, res) => {
    if (req.url?.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "m1" }, { id: "m2" }] }));
      return;
    }
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const out = await responder(body);
    if (out.status && out.status >= 400) {
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: out.error || "mock_error" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: out.text } }],
        usage: { prompt_tokens: 40, completion_tokens: 20 },
      }),
    );
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/v1`;
  process.env.JARVIS_TRUSTED_PROVIDER_URLS = [process.env.JARVIS_TRUSTED_PROVIDER_URLS, url]
    .filter(Boolean)
    .join(",");
  return { srv, url };
}

before(async () => {
  const { token } = auth.ensureBootstrap();
  adminA = auth.setupFirstAdmin({ token, username: "ana_a3", password: PW }).id;
  adminB = auth.createAdmin(
    { adminId: adminA },
    { username: "bia_a3", password: "outra-senha-bem-forte-a3", currentPassword: PW },
  ).id;
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server?.close());

test("A3 Critic Pass em research: rebaixa claim rejeitada pelo crítico e tolera mock legado", async () => {
  const PAGE = "O prazo final confirmado no edital é março de 2027.";
  const HTML =
    '<html><body><div class="result"><a class="result__a" href="https://exemplo.org/edital">Edital</a><a class="result__snippet">março de 2027</a></div></body></html>';
  search.setSearchFetcher(async (u) => (String(u).includes("duckduckgo") ? HTML : PAGE));
  try {
    const p1 = research.createResearch(adminA, { question: "Qual o prazo do edital?" });
    let criticCalled = false;
    await research.generatePlan(adminA, p1.id, {
      oneShotFn: async () => ({
        answer: JSON.stringify({
          subquestions: ["prazo edital"],
          strategy: "web",
          sufficiency: "1 fonte",
        }),
      }),
    });
    const out = await research.executeResearch(adminA, p1.id, {
      oneShotFn: async (prompt) => {
        if (prompt.includes("evidências em JSON"))
          return {
            answer: JSON.stringify({
              evidences: [
                {
                  quote: "O prazo final confirmado no edital é março de 2027.",
                  type: "direct",
                  location: "p1",
                },
              ],
            }),
          };
        if (prompt.includes('{"claims"'))
          return {
            answer: JSON.stringify({
              claims: [
                {
                  statement: "O prazo confirmado é março de 2027.",
                  evidence: [1],
                  status: "supported",
                },
                { statement: "Há multa automática de 50%.", evidence: [1], status: "supported" },
              ],
              conflicts: [],
            }),
          };
        if (prompt.includes("CRITIC_PASS")) {
          criticCalled = true;
          return {
            answer: JSON.stringify({
              reviews: [
                { index: 0, supported: true, status: "supported", evidence: [1] },
                { index: 1, supported: false, status: "inferred", evidence: [] },
              ],
            }),
          };
        }
        return { answer: "# Relatório\nPrazo confirmado.\n\n## Lacunas e Limitações\nSem multa." };
      },
    });

    assert.equal(criticCalled, true, "Critic Pass deve auditar os claims sintetizados");
    const cSupported = out.project.claims.find((c) => c.statement.includes("março de 2027"));
    const cDowngraded = out.project.claims.find((c) => c.statement.includes("multa"));
    assert.equal(cSupported.status, "supported");
    assert.equal(cDowngraded.status, "inferred");
    assert.equal(cDowngraded.evidence_ids.length, 0);
  } finally {
    search.setSearchFetcher(null);
  }
});

test("A3 Conselho opt-in + tolerância a falha parcial + versões reversíveis via HTTP", async (t) => {
  assert.equal(typeof llm.runConselho, "function");

  let callsP1 = 0;
  let callsP2 = 0;
  let callsDisabled = 0;
  const p1 = await startMockProvider(async (body) => {
    callsP1++;
    const userMsg = body.messages?.at(-1)?.content || "";
    if (
      String(userMsg).includes("CONSELHO_SINTESE") ||
      body.messages?.some((m) => String(m.content).includes("CONSELHO_SINTESE"))
    ) {
      return { text: "Consenso final: PostgreSQL com índices parciais e pool limitado." };
    }
    return { text: "Parecer Provedor 1: Use PostgreSQL com índice parcial." };
  });
  const p2 = await startMockProvider(async () => {
    callsP2++;
    return { text: "Parecer Provedor 2: Adicione limite no pool além do índice parcial." };
  });
  const pDisabled = await startMockProvider(async () => {
    callsDisabled++;
    return { text: "Provedor desabilitado não deveria receber este conteúdo." };
  });
  const p3Broken = await startMockProvider(async () => ({ status: 500, error: "down" }));
  t.after(() => {
    p1.srv.close();
    p2.srv.close();
    pDisabled.srv.close();
    p3Broken.srv.close();
  });

  updateSettings(
    {
      providers: {
        ollama: { enabled: true, baseUrl: p1.url, model: "m1" },
        groq: { enabled: true, apiKey: "sk-groq-test", baseUrl: p2.url, model: "m2" },
        // Chave existente não autoriza o envio quando enabled=false.
        openai: {
          enabled: false,
          apiKey: "sk-disabled-test",
          baseUrl: pDisabled.url,
          model: "m-disabled",
        },
        openrouter: { enabled: true, apiKey: "sk-or-test", baseUrl: p3Broken.url, model: "m3" },
      },
    },
    { adminId: adminA },
  );

  const sessA = await loginAs("ana_a3", PW);
  const sessB = await loginAs("bia_a3", "outra-senha-bem-forte-a3");

  // Chamada via POST /api/chat com options.conselho = true
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessA.cookie,
      "x-jarvis-csrf": sessA.csrf,
    },
    body: JSON.stringify({
      message: "Como escalar SQL com segurança?",
      clientMsgId: uid(),
      options: { conselho: true },
    }),
  });
  assert.equal(res.status, 200);
  const chatBody = await res.json();
  assert.match(chatBody.reply, /Consenso final/);
  assert.ok(Array.isArray(chatBody.versions) && chatBody.versions.length >= 3);
  assert.equal(chatBody.activeVersionId, "conselho");
  assert.ok(callsP1 >= 2);
  assert.equal(callsP2, 1);
  assert.equal(
    callsDisabled,
    0,
    "provedor explicitamente desabilitado nunca recebe contexto do Conselho",
  );

  const convId = chatBody.conversation.id;
  const msgId = chatBody.assistantMessageId;
  const groqVer = chatBody.versions.find((v) => v.id === "member:groq");
  assert.ok(groqVer, "deve incluir parecer do membro groq");

  // Custo registrado com request_type = 'conselho'
  const consCost = db
    .prepare(
      "SELECT request_type FROM cost_entries WHERE admin_id = ? AND request_type = 'conselho'",
    )
    .all(adminA);
  assert.ok(consCost.length >= 1, "deve registrar request_type = 'conselho'");

  // Isolamento de ownership na troca de versão -> adminB recebe 404
  const crossSwitch = await fetch(`${base}/api/conversations/${convId}/messages/${msgId}/version`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessB.cookie,
      "x-jarvis-csrf": sessB.csrf,
    },
    body: JSON.stringify({ versionId: groqVer.id }),
  });
  assert.equal(crossSwitch.status, 404);

  // AdminA alterna para member:groq
  const sw1 = await fetch(`${base}/api/conversations/${convId}/messages/${msgId}/version`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessA.cookie,
      "x-jarvis-csrf": sessA.csrf,
    },
    body: JSON.stringify({ versionId: groqVer.id }),
  });
  assert.equal(sw1.status, 200);
  const sw1Body = await sw1.json();
  assert.equal(sw1Body.activeVersionId, "member:groq");
  assert.match(sw1Body.content, /Parecer Provedor 2/);

  // Reverte para o consenso original sem perder versões
  const sw2 = await fetch(`${base}/api/conversations/${convId}/messages/${msgId}/version`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sessA.cookie,
      "x-jarvis-csrf": sessA.csrf,
    },
    body: JSON.stringify({ versionId: "conselho" }),
  });
  assert.equal(sw2.status, 200);
  const reloaded = getConversation(adminA, convId);
  const msg = reloaded.messages.find((m) => m.id === msgId);
  assert.match(msg.content, /Consenso final/);
  assert.equal(msg.meta.activeVersionId, "conselho");
  assert.equal(msg.meta.versions.length, chatBody.versions.length);
});

test("A3 Conselho: provedor com API key e sem opt-in explícito nunca recebe contexto", async (t) => {
  let callsEnabled = 0;
  let callsNoOptIn = 0;
  const pEnabled = await startMockProvider(async () => {
    callsEnabled++;
    return { text: "Parecer do provedor habilitado." };
  });
  const pNoOptIn = await startMockProvider(async () => {
    callsNoOptIn++;
    return { text: "Provedor sem opt-in não deveria receber este conteúdo." };
  });
  t.after(() => {
    pEnabled.srv.close();
    pNoOptIn.srv.close();
  });

  // Só o ollama tem `enabled: true`. O anthropic tem apiKey, mas nenhum opt-in explícito:
  // presença de chave não é autorização de envio.
  updateSettings(
    {
      providers: {
        ollama: { enabled: true, baseUrl: pEnabled.url, model: "m1" },
        groq: { enabled: false },
        openrouter: { enabled: false },
        openai: { enabled: false },
        anthropic: { apiKey: "sk-no-optin-test", baseUrl: pNoOptIn.url, model: "m-no-optin" },
      },
    },
    { adminId: adminA },
  );

  const sess = await loginAs("ana_a3", PW);
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      cookie: sess.cookie,
      "x-jarvis-csrf": sess.csrf,
    },
    body: JSON.stringify({
      message: "Pergunta do conselho sem opt-in",
      clientMsgId: uid(),
      options: { conselho: true },
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.reply, "o Conselho responde com o provedor autorizado");
  assert.ok(callsEnabled >= 1, "provedor habilitado participa do Conselho");
  assert.equal(callsNoOptIn, 0, "apiKey sem enabled=true não autoriza envio de contexto");
});
