// Latência de voz por etapa (Fase 1, item 1.7): marcos monotônicos, agregação
// sem conteúdo, fail-open e turno multimodal completo até o primeiro áudio.
// Nenhuma rede real: STT/TTS são fakes injetados; nenhum número aqui é latência
// real de host — são durações de fixture para provar a instrumentação.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-voz-lat-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
const { db } = await import("../server/db.js");
await import("../server/settings.js");
const { createAuth } = await import("../server/auth.js");
const auth_ = createAuth(db, { dataDir: dir });
auth_.setupFirstAdmin({
  token: auth_.ensureBootstrap().token,
  username: "ana",
  password: "senha-muito-forte-1",
});
const ADMIN = auth_.validateSession(
  auth_.login({ username: "ana", password: "senha-muito-forte-1", ip: "127.0.0.1" }).sid,
);

const { createMetrics, metrics, VOICE_STAGES } = await import("../server/observability.js");
const { createVoiceLatencyTracker } = await import("../server/voice-latency.js");
const { transcribeAudio } = await import("../server/stt.js");
const mm = await import("../server/multimodal.js");
const { createConversation } = await import("../server/conversations.js");
const { setVoiceFetch, resetVoiceState } = await import("../server/voice.js");

function wavFixture() {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(8, 40);
  return new Blob([header, Buffer.alloc(8)], { type: "audio/wav" });
}

test("tracker: soma stt+geração+tts no primeiro áudio, sem conteúdo nas amostras", () => {
  const samples = [];
  let t = 1000;
  const tracker = createVoiceLatencyTracker({
    now: () => t,
    record: (stage, s) => samples.push({ stage, ...s }),
  });
  tracker.note("turno-1", "stt_total", 300, { record: false });
  tracker.note("turno-1", "generation", 2000);
  tracker.note("turno-1", "tts_total", 700, { record: false });
  const out = tracker.complete("turno-1");
  assert.deepEqual(out, {
    stt_ms: 300,
    generation_ms: 2000,
    tts_ms: 700,
    first_audio_server_ms: 3000,
  });
  assert.equal(tracker.size(), 0);
  // Amostras só têm etapa/duração/erro — nada de texto, áudio ou ID.
  for (const s of samples)
    assert.deepEqual(Object.keys(s).sort(), ["durationMs", "error", "stage"]);
  assert.ok(samples.some((s) => s.stage === "turn_first_audio" && s.durationMs === 3000));
  t += 1;
});

test("tracker: turno de texto falado soma geração+tts com stt_ms null", () => {
  const tracker = createVoiceLatencyTracker({ record: () => {} });
  tracker.note("t2", "generation", 100);
  tracker.note("t2", "tts_total", 50, { record: false });
  assert.deepEqual(tracker.complete("t2"), {
    stt_ms: null,
    generation_ms: 100,
    tts_ms: 50,
    first_audio_server_ms: 150,
  });
});

test("tracker: sem geração ou sem tts não inventa primeiro áudio; TTL e teto limitam memória", () => {
  let t = 0;
  const tracker = createVoiceLatencyTracker({
    now: () => t,
    record: () => {},
    maxTurns: 2,
    ttlMs: 100,
  });
  tracker.note("a", "generation", 10);
  assert.equal(tracker.complete("a"), null);
  tracker.note("b", "generation", 10);
  t = 1000; // expira b
  tracker.note("c", "generation", 10);
  tracker.note("d", "generation", 10);
  tracker.note("e", "generation", 10);
  assert.ok(tracker.size() <= 2);
  assert.equal(tracker.complete("b"), null);
});

test("measure: registra erro sem engolir a exceção; coletor quebrado é fail-open", async () => {
  const samples = [];
  let t = 0;
  const tracker = createVoiceLatencyTracker({
    now: () => t,
    record: (stage, s) => samples.push({ stage, ...s }),
  });
  await assert.rejects(
    tracker.measure("generation", async () => {
      t += 42;
      throw new Error("boom");
    }),
    /boom/,
  );
  assert.deepEqual(samples, [{ stage: "generation", durationMs: 42, error: true }]);

  const broken = createVoiceLatencyTracker({
    record: () => {
      throw new Error("coletor quebrado");
    },
  });
  broken.note("x", "generation", 10); // não lança
  broken.note("x", "tts_total", 5, { record: false });
  assert.equal(broken.complete("x").first_audio_server_ms, 15); // medição não quebra a voz
  assert.equal(await broken.measure("stt_total", async () => "ok"), "ok");
});

test("observabilidade: kind voice só aceita etapas da allowlist e agrega na ordem do funil", () => {
  const m = createMetrics({ now: () => 1_700_000_000_000 });
  m.record("voice", "stt_total", { durationMs: 400 });
  m.record("voice", "stt_total", { durationMs: 600, error: true });
  m.record("voice", "turn_first_audio", { durationMs: 40_000 });
  m.record("voice", "transcricao-secreta-do-usuario", { durationMs: 1 }); // fora da allowlist
  m.record("voice", "generation", { durationMs: -5 }); // inválida
  const snap = m.snapshot(60);
  assert.deepEqual(
    snap.voiceStages.map((r) => r.name),
    ["stt_total", "turn_first_audio"],
  );
  const stt = snap.voiceStages[0];
  assert.equal(stt.count, 2);
  assert.equal(stt.errors, 1);
  assert.equal(stt.avgMs, 500);
  assert.ok(stt.p95Ms >= 500);
  // Cold-start de 40 s tem bucket próprio: p95 não satura em 10 s.
  assert.equal(snap.voiceStages[1].p95Ms, 60_000);
  assert.equal(snap.totals.voice.count, 3);
  assert.equal(snap.droppedInvalid, 2);
  assert.ok(VOICE_STAGES.includes("tts_queue"));
});

test("stt: etapas registradas e latency_ms devolvido, sem texto na métrica", async () => {
  const before = metrics.snapshot(60).voiceStages.find((r) => r.name === "stt_total")?.count || 0;
  const out = await transcribeAudio(ADMIN.adminId, wavFixture(), {
    fetchFn: async () => ({ ok: true, json: async () => ({ text: "olá jarvis" }) }),
  });
  assert.equal(out.text, "olá jarvis");
  assert.ok(Number.isFinite(out.latency_ms) && out.latency_ms >= 0);
  const stages = metrics.snapshot(60).voiceStages;
  for (const name of ["stt_validate", "stt_service", "stt_total"])
    assert.ok(
      stages.some((r) => r.name === name && r.count >= 1),
      name,
    );
  assert.equal(stages.find((r) => r.name === "stt_total").count, before + 1);
  assert.ok(!JSON.stringify(stages).includes("olá"));
});

test("stt: áudio inválido conta erro na etapa e continua falhando igual", async () => {
  const before = metrics.snapshot(60).voiceStages.find((r) => r.name === "stt_total");
  await assert.rejects(
    transcribeAudio(ADMIN.adminId, new Blob(["x"], { type: "audio/wav" }), {
      fetchFn: async () => ({ ok: true, json: async () => ({ text: "nunca" }) }),
    }),
    (e) => e.code === "audio_invalid",
  );
  const after = metrics.snapshot(60).voiceStages.find((r) => r.name === "stt_total");
  assert.equal(after.errors, (before?.errors || 0) + 1);
});

test("turno completo: latency_json ganha marcos e primeiro áudio; caminho intacto", async () => {
  resetVoiceState();
  setVoiceFetch(async () => ({
    ok: true,
    arrayBuffer: async () => Buffer.from("RIFFfake-wav-bytes").buffer,
  }));
  const conv = createConversation(ADMIN.adminId, "Voz latência");
  const session = mm.openSession(ADMIN.adminId, {
    conversationId: conv.id,
    modalities: ["text", "audio_in", "audio_out"],
  });
  const turn = await mm.submitAudio(ADMIN.adminId, session.id, wavFixture(), {
    fetchFn: async () => ({ ok: true, json: async () => ({ text: "qual o status" }) }),
  });
  assert.equal(turn.transcript.text, "qual o status");
  const sent = await mm.sendTurn(ADMIN.adminId, turn.id, async () => ({
    reply: "Tudo operacional.",
    reasoning: "",
    tools: [],
  }));
  assert.equal(sent.state, "completed");
  const spoken = await mm.speakTurn(ADMIN.adminId, turn.id);
  assert.ok(spoken.data.length > 0);
  const lat = spoken.turn.latency;
  for (const k of ["stt_ms", "generation_ms", "tts_ms", "first_audio_server_ms"])
    assert.ok(Number.isFinite(lat[k]) && lat[k] >= 0, k);
  assert.equal(lat.first_audio_server_ms, lat.stt_ms + lat.generation_ms + lat.tts_ms);
  const stages = metrics.snapshot(60).voiceStages.map((r) => r.name);
  for (const name of ["generation", "tts_queue", "tts_synth", "tts_total", "turn_first_audio"])
    assert.ok(stages.includes(name), name);
  mm.closeSession(ADMIN.adminId, session.id);
  resetVoiceState();
});
