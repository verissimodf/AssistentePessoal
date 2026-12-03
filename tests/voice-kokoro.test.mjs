// Testes unitários para o adaptador Kokoro-82M (preparação de requisição, vozes femininas e timeouts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareKokoroRequest, AdapterRequestError } from "../scripts/voice-adapter-core.mjs";

test("kokoro: prepara requisição válida com voz feminina pf_dora para pt-BR", async () => {
  const req = await prepareKokoroRequest(
    { text: "Olá, eu sou a Kayla.", lang: "pt-BR" },
    { kokoroUrl: "http://127.0.0.1:8880" },
  );

  assert.equal(req.url.pathname, "/v1/audio/speech");
  assert.equal(req.init.method, "POST");
  assert.equal(req.init.headers["content-type"], "application/json");

  const body = JSON.parse(req.init.body);
  assert.equal(body.input, "Olá, eu sou a Kayla.");
  assert.equal(body.voice, "pf_dora");
  assert.equal(body.response_format, "wav");
});

test("kokoro: seleciona voz af_heart para inglês e respeita override de voz", async () => {
  const reqEn = await prepareKokoroRequest(
    { text: "Hello, I am Kayla.", lang: "en-US" },
    { kokoroUrl: "http://127.0.0.1:8880" },
  );
  const bodyEn = JSON.parse(reqEn.init.body);
  assert.equal(bodyEn.voice, "af_heart");

  const reqCustom = await prepareKokoroRequest(
    { text: "Teste de voz customizada", lang: "pt", speaker: "custom_voice" },
    { kokoroUrl: "http://127.0.0.1:8880" },
  );
  const bodyCustom = JSON.parse(reqCustom.init.body);
  assert.equal(bodyCustom.voice, "custom_voice");
});

test("kokoro: rejeita texto vazio ou requisição malformada", async () => {
  await assert.rejects(
    async () => prepareKokoroRequest({ text: "", lang: "pt" }),
    (err) => err instanceof AdapterRequestError && err.code === "text_required",
  );

  await assert.rejects(
    async () => prepareKokoroRequest(null),
    (err) => err instanceof AdapterRequestError && err.code === "invalid_request",
  );
});
