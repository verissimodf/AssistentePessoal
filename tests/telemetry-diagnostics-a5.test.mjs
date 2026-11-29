// Fase 3 — A5: Telemetria sem PII (createSpan + sanitização) e resumo no Diagnóstico.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-a5-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
process.env.JARVIS_ALLOW_INSECURE_SIDECAR = "1";

const telemetry = await import("../server/telemetry.js");
const llm = await import("../server/llm.js");
const { collectDiagnostics, validateInventory } = await import("../server/diagnostics.js");
const { db, auth, recordEvidence } = await import("../server/db.js");
const { updateSettings } = await import("../server/settings.js");
const { assignNew } = await import("../server/ownership.js");

const PW = "senha-muito-forte-a5";
let adminA = null;
let adminB = null;

before(() => {
  const { token } = auth.ensureBootstrap();
  adminA = auth.setupFirstAdmin({ token, username: "ana_a5", password: PW }).id;
  adminB = auth.createAdmin(
    { adminId: adminA },
    { username: "bia_a5", password: "outra-senha-bem-forte-a5", currentPassword: PW },
  ).id;
});

test("A5 telemetry: sanitizeAttributes remove chaves sensíveis e mascara PII em strings", () => {
  assert.equal(typeof telemetry.sanitizeAttributes, "function");
  assert.equal(typeof telemetry.sanitizeErrorMessage, "function");

  const cleaned = telemetry.sanitizeAttributes({
    "router.profile": "code_engineering",
    "router.sub_profile": "code_engineering",
    "llm.provider": "groq",
    "llm.model": "llama-3.3-70b-versatile",
    "llm.latency_ms": 142,
    "llm.fallback": true,
    "llm.fallback_reason":
      "timeout contacting https://internal-host.local/v1/chat for alice@example.com with sk-secret1234567890",
    "execution.verified": true,
    prompt: "segredo do usuário",
    "llm.prompt": "não pode vazar",
    content: "conteúdo privado",
    message: "mensagem",
    apiKey: "sk-live-secret-9999",
    authorization: "Bearer secret-jwt-token",
    email: "alice@example.com",
    url: "https://evil.internal/hook",
    nested: { secret: "drop-me" },
  });

  assert.equal(cleaned["router.profile"], "code_engineering");
  assert.equal(cleaned["llm.provider"], "groq");
  assert.equal(cleaned["llm.latency_ms"], 142);
  assert.equal(cleaned["execution.verified"], true);
  assert.doesNotMatch(String(cleaned["llm.fallback_reason"]), /https?:\/\//i);
  assert.doesNotMatch(String(cleaned["llm.fallback_reason"]), /alice@example\.com/i);
  assert.doesNotMatch(String(cleaned["llm.fallback_reason"]), /sk-secret1234567890/);

  for (const forbidden of [
    "prompt",
    "llm.prompt",
    "content",
    "message",
    "apiKey",
    "authorization",
    "email",
    "url",
    "nested",
  ]) {
    assert.equal(cleaned[forbidden], undefined, `chave sensível não removida: ${forbidden}`);
  }
});

test("A5 telemetry: createSpan fallback expõe setAttribute/setAttributes/addEvent e sanitiza erros", async () => {
  assert.equal(typeof telemetry.__setSpanObserverForTest, "function");
  const recorded = [];
  telemetry.__setSpanObserverForTest((entry) => recorded.push(entry));
  try {
    const out = await telemetry.createSpan(
      "jarvis.test.ok",
      async (span) => {
        assert.equal(typeof span.setAttribute, "function");
        assert.equal(typeof span.setAttributes, "function");
        assert.equal(typeof span.addEvent, "function");
        span.setAttribute("prompt", "PROMPT SECRETO QUE NAO PODE APARECER");
        span.setAttribute("llm.provider", "ollama");
        span.setAttributes({
          "router.profile": "rag_knowledge",
          api_key: "sk-super-secret-value-1234",
        });
        span.addEvent("fallback", {
          url: "http://127.0.0.1:9999/secret",
          "llm.fallback_reason": "rate_limit",
        });
        return "ok";
      },
      { "router.sub_profile": "rag_precision", content: "NUNCA DEVE VAZAR" },
    );
    assert.equal(out, "ok");
    assert.equal(recorded.length, 1);
    const snap = JSON.stringify(recorded[0]);
    assert.doesNotMatch(snap, /PROMPT SECRETO/);
    assert.doesNotMatch(snap, /NUNCA DEVE VAZAR/);
    assert.doesNotMatch(snap, /sk-super-secret-value-1234/);
    assert.doesNotMatch(snap, /127\.0\.0\.1:9999/);
    assert.equal(recorded[0].attributes["llm.provider"], "ollama");
    assert.equal(recorded[0].attributes["router.sub_profile"], "rag_precision");

    await assert.rejects(
      () =>
        telemetry.createSpan("jarvis.test.fail", async () => {
          throw new Error(
            "Falha ao chamar https://api.privada.local/v1 por bob@empresa.test token Bearer abcdef12345",
          );
        }),
      /Falha ao chamar/,
    );
    const errSnap = JSON.stringify(recorded[1]);
    assert.doesNotMatch(errSnap, /https?:\/\//i);
    assert.doesNotMatch(errSnap, /bob@empresa\.test/i);
    assert.doesNotMatch(errSnap, /abcdef12345/);
  } finally {
    telemetry.__setSpanObserverForTest(null);
  }
});

test("A5 llm + diagnostics: recordCostEntry respeita requestType, telemetria isola dados e não vaza PII", async () => {
  llm.resetProviderTelemetry();

  // Verifica correção do requestType em recordCostEntry
  assert.equal(typeof llm.recordCostEntry, "function");
  await llm.recordCostEntry({
    adminId: adminA,
    provider: "openai",
    model: "gpt-4o-mini",
    conversationId: "conv-a5",
    runId: "run-a5",
    inputTokens: 100,
    outputTokens: 50,
    costUsd: 0.0025,
    requestType: "conselho",
    metadata: { panelSize: 2 },
  });
  const costRow = db
    .prepare("SELECT request_type, conversation_id FROM cost_entries WHERE run_id = ?")
    .get("run-a5");
  assert.equal(costRow?.request_type, "conselho");
  assert.equal(costRow?.conversation_id, "conv-a5");

  llm.recordProviderMetric("ollama", {
    latencyMs: 95,
    success: true,
    isFallback: false,
    taskProfile: "code_engineering",
    subprofile: "code_engineering",
    estimatedTokens: 320,
    executionVerified: true,
  });
  llm.recordProviderMetric("groq", {
    latencyMs: 210,
    success: false,
    isFallback: true,
    fallbackReason: "upstream 502 from https://api.groq.com/v1 for user@secret.test",
    taskProfile: "code_engineering",
    subprofile: "code_engineering",
    estimatedTokens: 0,
    executionVerified: false,
  });

  const telem = llm.getProviderTelemetry();
  assert.equal(telem.totalCalls, 2);
  assert.equal(telem.totalFallbacks, 1);
  assert.equal(telem.verification.verified, 1);
  assert.equal(telem.verification.unverified, 1);
  assert.doesNotMatch(
    String(telem.providers.groq.lastFallbackReason || ""),
    /https?:\/\/|user@secret\.test/i,
  );

  // Evidência de execução isolada por admin
  const nowIso = new Date().toISOString();
  db.prepare(
    "INSERT INTO approvals (id, command, status, created_at) VALUES ('app-a5-a', 'echo ok', 'done', ?)",
  ).run(nowIso);
  db.prepare(
    "INSERT INTO approvals (id, command, status, created_at) VALUES ('app-a5-b', 'echo segredo-bia', 'done', ?)",
  ).run(nowIso);
  assignNew("approval", "app-a5-a", adminA);
  assignNew("approval", "app-a5-b", adminB);
  recordEvidence({
    id: "ev-a5-1",
    approvalId: "app-a5-a",
    kind: "command",
    state: "ok",
    exitCode: 0,
    verification: "verified",
    verifiedBy: "exit_code",
  });
  recordEvidence({
    id: "ev-a5-2",
    approvalId: "app-a5-b",
    kind: "command",
    state: "ok",
    exitCode: 0,
    verification: "verified",
    verifiedBy: "exit_code",
  });

  updateSettings(
    { providers: { ollama: { enabled: true, model: "qwen2.5:7b" } } },
    { adminId: adminA },
  );
  const inv = collectDiagnostics({ adminId: adminA, version: "1.2.0" });
  assert.deepEqual(validateInventory(inv), []);

  const item = inv.itens.find((i) => i.id === "dados:roteador");
  assert.ok(item, "inventário deve conter item dados:roteador");
  assert.equal(item.categoria, "dados");
  assert.equal(item.detalhes.telemetria.totalCalls, 2);
  assert.equal(item.detalhes.telemetria.totalFallbacks, 1);
  assert.equal(item.detalhes.evidenciasVerificadas, 1, "conta apenas evidências do próprio admin");

  const txt = JSON.stringify(inv);
  assert.doesNotMatch(txt, /https?:\/\//i);
  assert.doesNotMatch(txt, /enc:/);
  assert.doesNotMatch(txt, /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i);
  assert.doesNotMatch(txt, /segredo-bia/);
});

test("A5 runAgent: emite span jarvis.llm.call com perfil/provedor/latência sem vazar prompt ou chave", async (t) => {
  const server = http.createServer((req, res) => {
    if (req.url?.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "qwen2.5:7b" }] }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: "RESPOSTA PRIVADA DO MODELO" } }],
        usage: { prompt_tokens: 12, completion_tokens: 8 },
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = server.address().port;
  const previousTrust = process.env.JARVIS_TRUSTED_PROVIDER_URLS;
  process.env.JARVIS_TRUSTED_PROVIDER_URLS = `http://127.0.0.1:${port}/v1`;
  t.after(() => {
    if (previousTrust === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_URLS;
    else process.env.JARVIS_TRUSTED_PROVIDER_URLS = previousTrust;
  });

  updateSettings(
    {
      providers: {
        ollama: {
          enabled: true,
          baseUrl: `http://127.0.0.1:${port}/v1`,
          apiKey: "sk-privado-nao-vazar-1234",
          model: "qwen2.5:7b",
        },
      },
    },
    { adminId: adminA },
  );

  const spans = [];
  telemetry.__setSpanObserverForTest((s) => spans.push(s));
  try {
    const out = await llm.runAgent({
      messages: [{ role: "user", content: "Debugar bug sql em endpoint node: PROMPT PRIVADO" }],
      principal: { type: "session", adminId: adminA, scopes: ["chat"] },
      runId: "run-a5-span",
    });
    assert.equal(out.reply, "RESPOSTA PRIVADA DO MODELO");
    const callSpan = spans.find((s) => s.name === "jarvis.llm.call");
    assert.ok(callSpan, "deve registrar span jarvis.llm.call");
    assert.equal(callSpan.attributes["router.profile"], "code_engineering");
    assert.equal(callSpan.attributes["router.sub_profile"], "code_engineering");
    assert.equal(callSpan.attributes["llm.provider"], "ollama");
    assert.equal(callSpan.attributes["llm.model"], "qwen2.5:7b");
    assert.equal(typeof callSpan.attributes["llm.latency_ms"], "number");
    assert.equal(callSpan.attributes["execution.verified"], true);

    const encoded = JSON.stringify(spans);
    assert.doesNotMatch(encoded, /PROMPT PRIVADO/);
    assert.doesNotMatch(encoded, /RESPOSTA PRIVADA/);
    assert.doesNotMatch(encoded, /sk-privado-nao-vazar-1234/);
  } finally {
    telemetry.__setSpanObserverForTest(null);
  }
});
