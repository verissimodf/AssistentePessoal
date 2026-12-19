// Telegram (Fase 1, item 1.9): fake da Bot API, sem rede.
// Cobre pareamento fail-closed, roteamento ao dono, envio com pós-condição,
// token inválido/ausente sem vazamento, backoff e deduplicação de updates.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isValidBotToken,
  telegramConfigProblem,
  sendTelegramMessage,
  pollTelegramOnce,
  newTelegramPollState,
  telegramBackoffMs,
  TELEGRAM_MAX_DELAY_MS,
} from "../server/telegram.js";

const TOKEN = "123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const cfg = { enabled: true, botToken: TOKEN, chatId: "555" };
const jsonRes = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
const update = (id, chatId, text) => ({ update_id: id, message: { chat: { id: chatId }, text } });

test("telegram: formato do token e problemas de configuração sem vazar segredo", () => {
  assert.equal(isValidBotToken(TOKEN), true);
  assert.equal(isValidBotToken("t"), false);
  assert.equal(isValidBotToken(""), false);
  assert.match(telegramConfigProblem({ enabled: true, chatId: "1" }), /sem token/);
  const p = telegramConfigProblem({ enabled: true, botToken: "segredo-malformado", chatId: "1" });
  assert.match(p, /formato inválido/);
  assert.ok(!p.includes("segredo-malformado"));
  assert.match(telegramConfigProblem({ enabled: true, botToken: TOKEN }), /chat pareado/);
  assert.equal(telegramConfigProblem(cfg), null);
});

test("telegram: polling entrega só do chat pareado e avança o offset", async () => {
  const seen = [];
  const state = newTelegramPollState();
  const fetchImpl = async (url) => {
    assert.match(url, /getUpdates\?timeout=5&offset=0/);
    return jsonRes(200, {
      ok: true,
      result: [update(10, 555, "olá"), update(11, 999, "intruso"), update(12, 555, "de novo")],
    });
  };
  const r = await pollTelegramOnce(cfg, state, async (t) => seen.push(t), { fetchImpl });
  assert.deepEqual(seen, ["olá", "de novo"]);
  assert.equal(r.delivered, 2);
  assert.equal(state.offset, 13);
});

test("telegram: update duplicado é ignorado", async () => {
  const seen = [];
  const state = newTelegramPollState();
  const batch = [update(10, 555, "olá")];
  const fetchImpl = async () => jsonRes(200, { ok: true, result: batch });
  await pollTelegramOnce(cfg, state, async (t) => seen.push(t), { fetchImpl });
  const r = await pollTelegramOnce(cfg, state, async (t) => seen.push(t), { fetchImpl });
  assert.deepEqual(seen, ["olá"]);
  assert.equal(r.delivered, 0);
});

test("telegram: falha do handler não perde a mensagem (offset não avança)", async () => {
  const state = newTelegramPollState();
  const fetchImpl = async () =>
    jsonRes(200, { ok: true, result: [update(10, 555, "a"), update(11, 555, "b")] });
  const r = await pollTelegramOnce(
    cfg,
    state,
    async () => {
      throw new Error("boom");
    },
    { fetchImpl },
  );
  assert.equal(r.error, "handler");
  assert.equal(state.offset, 0);
  const seen = [];
  await pollTelegramOnce(cfg, state, async (t) => seen.push(t), { fetchImpl });
  assert.deepEqual(seen, ["a", "b"]);
});

test("telegram: token inválido (401/404) tem erro claro, backoff máximo e sem vazamento", async () => {
  for (const status of [401, 404]) {
    const state = newTelegramPollState();
    const fetchImpl = async () =>
      jsonRes(status, { ok: false, description: `Unauthorized ${TOKEN}` });
    const r = await pollTelegramOnce(cfg, state, async () => {}, { fetchImpl });
    assert.equal(r.error, "invalid_token");
    assert.equal(r.delayMs, TELEGRAM_MAX_DELAY_MS);
    assert.match(state.lastError, /@BotFather/);
    assert.ok(!state.lastError.includes(TOKEN));
  }
});

test("telegram: falha transitória usa backoff exponencial com teto", async () => {
  const state = newTelegramPollState();
  const fetchImpl = async () => {
    throw new Error("ECONNRESET");
  };
  const r1 = await pollTelegramOnce(cfg, state, async () => {}, { fetchImpl });
  const r2 = await pollTelegramOnce(cfg, state, async () => {}, { fetchImpl });
  assert.ok(r2.delayMs > r1.delayMs);
  assert.equal(telegramBackoffMs(99), TELEGRAM_MAX_DELAY_MS);
});

test("telegram: envio confirma só com message_id do provedor", async () => {
  const ok = await sendTelegramMessage(cfg, "oi", {
    fetchImpl: async (url, init) => {
      assert.match(url, /sendMessage$/);
      assert.equal(JSON.parse(init.body).chat_id, "555");
      return jsonRes(200, { ok: true, result: { message_id: 42 } });
    },
  });
  assert.equal(ok.verify.ok, true);
  const semId = await sendTelegramMessage(cfg, "oi", {
    fetchImpl: async () => jsonRes(200, { ok: true, result: {} }),
  });
  assert.equal(semId.verify.ok, false);
});

test("telegram: envio com token recusado/rede não vaza token nem corpo cru", async () => {
  const recusado = await sendTelegramMessage(cfg, "oi", {
    fetchImpl: async () => jsonRes(404, { ok: false, description: `Not Found ${TOKEN}` }),
  });
  assert.match(recusado.output, /token inválido ou revogado/);
  assert.ok(!recusado.output.includes(TOKEN));
  const rede = await sendTelegramMessage(cfg, "oi", {
    fetchImpl: async () => {
      throw new Error(`fetch failed bot${TOKEN}`);
    },
  });
  assert.match(rede.output, /não comprovada/);
  assert.ok(!rede.output.includes(TOKEN));
});
