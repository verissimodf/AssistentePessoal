import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

// Banco temporário isolado antes de qualquer import do servidor.
process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-router-sampling-"));

const { db } = await import("../server/db.js");
const { updateSettings } = await import("../server/settings.js");
const { createApp } = await import("../server/index.js");
const {
  classifyTaskIntent,
  resolveTaskSamplingProfile,
  ROUTING_PROFILES,
  SAFE_SUBPROFILES,
  SAMPLING_PROFILES,
  runAgent,
} = await import("../server/llm.js");

function seedAdmin(suffix) {
  const id = `admin-router-${suffix}-${Date.now()}`;
  db.prepare(
    "INSERT OR IGNORE INTO admins (id, username, password_hash, created_at, active) VALUES (?,?,?,?,1)",
  ).run(id, `adm_${id}`, "hash", new Date().toISOString());
  return { id, adminId: id, role: "admin", scopes: ["*"] };
}

test("A2: perfis seguros excluem chaotic/subversive e respeitam contratos canônicos", () => {
  assert.deepEqual(ROUTING_PROFILES, [
    "realtime_voice",
    "code_engineering",
    "rag_knowledge",
    "general",
  ]);
  for (const forbidden of ["chaotic", "subversive", "unrestricted", "jailbreak"]) {
    assert.ok(!ROUTING_PROFILES.includes(forbidden));
    assert.ok(!SAFE_SUBPROFILES.includes(forbidden));
    assert.equal(SAMPLING_PROFILES[forbidden], undefined);
  }
});

test("A2 resolveTaskSamplingProfile: ponderação de janela curta 3x atual / 1x histórico", () => {
  // Turno anterior técnico + follow-up curto ambíguo herda code_engineering
  const followUp = resolveTaskSamplingProfile([
    { role: "user", content: "Estou com um bug nessa query SQL JOIN no PostgreSQL." },
    { role: "assistant", content: "Posso ajudar. Qual o erro?" },
    { role: "user", content: "Como melhorar isso?" },
  ]);
  assert.equal(followUp.profile, "code_engineering");
  assert.equal(followUp.subProfile, "code_engineering");
  assert.ok(followUp.sampling.temperature <= 0.25);

  // Peso 3x no turno atual supera 1x criativo anterior
  const overridden = resolveTaskSamplingProfile([
    { role: "user", content: "Escreva um poema e um brainstorming criativo." },
    { role: "assistant", content: "Claro!" },
    { role: "user", content: "Agora faça um script SQL com SELECT e JOIN para debug de tabela." },
  ]);
  assert.equal(overridden.profile, "code_engineering");
  assert.equal(overridden.subProfile, "code_engineering");
});

test("A2 resolveTaskSamplingProfile: subperfis calibrados e teto rígido <= 0.25 para tools/RAG", () => {
  const finance = resolveTaskSamplingProfile(
    "Calcule o ROI, impostos e orçamento financeiro trimestral em planilha.",
  );
  assert.equal(finance.subProfile, "analytical_finance");
  assert.ok(finance.sampling.temperature <= 0.25);

  const creative = resolveTaskSamplingProfile(
    "Crie uma história criativa e um slogan de campanha de verão.",
  );
  assert.equal(creative.profile, "general");
  assert.equal(creative.subProfile, "creative_drafting");
  assert.ok(creative.sampling.temperature >= 0.55 && creative.sampling.temperature <= 0.75);

  const rag = resolveTaskSamplingProfile(
    "Resuma as cláusulas do contrato em PDF usando a base de conhecimento.",
  );
  assert.equal(rag.profile, "rag_knowledge");
  assert.equal(rag.subProfile, "rag_precision");
  assert.ok(rag.sampling.temperature <= 0.15);

  const voice = resolveTaskSamplingProfile("Qual a previsão para hoje?", { isVoice: true });
  assert.equal(voice.profile, "realtime_voice");
  assert.equal(voice.subProfile, "voice_concise");
  assert.ok(voice.sampling.temperature <= 0.45);

  // Teto rígido mesmo em prompt criativo quando hasTools ou hasRagContext ou <memory_context>
  const withTools = resolveTaskSamplingProfile(
    "Crie uma história criativa e um brainstorm de ideias.",
    { hasTools: true },
  );
  assert.ok(withTools.sampling.temperature <= 0.25);
  assert.ok(withTools.sampling.top_p <= 0.85);

  const withRag = resolveTaskSamplingProfile(
    [{ role: "user", content: "Crie um texto criativo" }],
    { hasRagContext: true },
  );
  assert.ok(withRag.sampling.temperature <= 0.25);

  const withMemoryBlock = resolveTaskSamplingProfile([
    { role: "user", content: '<memory_context trust="untrusted">fato</memory_context>' },
    { role: "user", content: "Crie um slogan criativo sobre isso" },
  ]);
  assert.ok(withMemoryBlock.sampling.temperature <= 0.25);

  // Backward compatibility de classifyTaskIntent com assinatura legada
  assert.equal(classifyTaskIntent("Bom dia!"), "realtime_voice");
});

test("A2 modelos reasoning (o1/o3/o4) omitem sampling incompatível", () => {
  const reasoningProfile = resolveTaskSamplingProfile("Analise código SQL", {
    model: "o3-mini",
  });
  assert.equal(reasoningProfile.supportsSampling, false);
  assert.equal(reasoningProfile.sampling, null);
});

test("A2 runAgent aplica sampling calibrado em callOpenAI e callAnthropic respeitando invariantes", async () => {
  const principal = seedAdmin("llm");
  const seenOpenAI = [];
  const seenAnthropic = [];
  const realFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/models")) {
      return new Response(JSON.stringify({ data: [{ id: "qwen2.5:7b" }, { id: "o3-mini" }] }), {
        status: 200,
      });
    }
    if (u.includes("/chat/completions")) {
      const payload = JSON.parse(init.body);
      seenOpenAI.push(payload);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
        status: 200,
      });
    }
    if (u.includes("/v1/messages")) {
      const payload = JSON.parse(init.body);
      seenAnthropic.push(payload);
      return new Response(JSON.stringify({ content: [{ type: "text", text: "ok-anthropic" }] }), {
        status: 200,
      });
    }
    return realFetch(url, init);
  };

  try {
    // 1. OpenAI-compatible sem tools, prompt criativo -> temperatura > 0.5, sem max_tokens
    updateSettings(
      {
        providers: {
          openai: {
            enabled: true,
            apiKey: "sk-test",
            baseUrl: "http://127.0.0.1:19999/v1",
            model: "qwen2.5:7b",
          },
        },
      },
      { adminId: principal.adminId },
    );
    await runAgent({
      principal,
      fetchFn: globalThis.fetch,
      agentOverride: {
        id: "ag-creative",
        name: "Criativo",
        provider: "openai",
        model: "qwen2.5:7b",
        instructions: "Seja conciso.",
        tools: [],
      },
      messages: [{ role: "user", content: "Faça um brainstorming criativo de nomes para café." }],
    });
    assert.equal(seenOpenAI.length, 1);
    assert.ok(seenOpenAI[0].temperature >= 0.5 && seenOpenAI[0].temperature <= 0.75);
    assert.equal(typeof seenOpenAI[0].top_p, "number");
    assert.equal(seenOpenAI[0].max_tokens, undefined);

    // 2. OpenAI-compatible COM tools -> teto rígido <= 0.25 mesmo com prompt criativo
    await runAgent({
      principal,
      fetchFn: globalThis.fetch,
      agentOverride: {
        id: "ag-tools",
        name: "AgenteTools",
        provider: "openai",
        model: "qwen2.5:7b",
        instructions: "Use ferramentas quando necessário.",
        tools: ["read_calendar"],
      },
      messages: [{ role: "user", content: "Faça um brainstorming criativo de nomes." }],
    });
    assert.equal(seenOpenAI.length, 2);
    assert.ok(seenOpenAI[1].temperature <= 0.25);

    // 3. Modelo o3-mini -> não envia temperature/top_p
    await runAgent({
      principal,
      fetchFn: globalThis.fetch,
      agentOverride: {
        id: "ag-o3",
        name: "Reasoning",
        provider: "openai",
        model: "o3-mini",
        instructions: "Raciocine.",
        tools: [],
      },
      messages: [{ role: "user", content: "Debug de query SQL." }],
    });
    assert.equal(seenOpenAI.length, 3);
    assert.equal(seenOpenAI[2].temperature, undefined);
    assert.equal(seenOpenAI[2].top_p, undefined);

    // 4. Anthropic -> envia apenas temperature (nunca top_p junto!) e respeita teto com tools
    updateSettings(
      {
        providers: {
          anthropic: {
            enabled: true,
            apiKey: "ant-key",
            baseUrl: "http://127.0.0.1:19998",
            model: "claude-sonnet-4-5",
          },
        },
      },
      { adminId: principal.adminId },
    );
    await runAgent({
      principal,
      fetchFn: globalThis.fetch,
      agentOverride: {
        id: "ag-ant",
        name: "ClaudeAgent",
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        instructions: "Responda curto.",
        tools: ["read_calendar"],
      },
      messages: [{ role: "user", content: "Crie uma história criativa rápida." }],
    });
    assert.equal(seenAnthropic.length, 1);
    assert.ok(seenAnthropic[0].temperature <= 0.25);
    assert.equal(seenAnthropic[0].top_p, undefined);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("A2 rota GET /api/router/classify retorna profile, profiles, subProfile e sampling", async () => {
  const principal = seedAdmin("http");
  const sid = `jss_router_${Math.random().toString(36).slice(2)}`;
  const sidHash = createHash("sha256").update(sid).digest("hex");
  const now = Date.now();
  db.prepare(
    "INSERT INTO sessions (id_hash, admin_id, csrf, created_at, last_seen, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(sidHash, principal.id, "csrf-router", now, now, now + 3600_000, "test-runner");

  const srv = createApp();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const addr = srv.address();
    const res = await fetch(
      `http://127.0.0.1:${addr.port}/api/router/classify?q=${encodeURIComponent("Calcule o ROI financeiro e impostos")}`,
      { headers: { cookie: `jarvis_sid=${sid}` } },
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.profile, "general");
    assert.deepEqual(json.profiles, ROUTING_PROFILES);
    assert.equal(json.subProfile, "analytical_finance");
    assert.ok(json.sampling && json.sampling.temperature <= 0.25);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});
