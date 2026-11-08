// Segredo de implantação não pode seguir endpoint escolhido pelo chamador.
//
// Regressão do achado "provider-endpoint-redirect.secret-exfil": um principal com
// `settings:write` grava a própria configuração PESSOAL de provedor (allowGlobal=false no
// token) e antes disso o HEADROOM_PROXY_TOKEN do ambiente era anexado a qualquer baseUrl
// pessoal — inclusive um host https do atacante — e enviado como `Authorization: Bearer`.
// Agora o token de ambiente só acompanha um destino que o administrador definiu
// (padrão do build, OPENAI_BASE_URL ou integração GLOBAL).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-provider-cfg-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
process.env.HEADROOM_PROXY_TOKEN = "token-de-implantacao-para-teste";
process.env.OPENAI_BASE_URL = "https://headroom.interno:8787/v1";

const { auth } = await import("../server/db.js");
const { updateSettings } = await import("../server/settings.js");
const { providerConfig } = await import("../server/llm.js");

const PW = "senha-muito-forte-1";
let adminId;

before(() => {
  const admin = auth.setupFirstAdmin({
    token: auth.ensureBootstrap().token,
    username: "ana",
    password: PW,
  });
  adminId = admin.id ?? admin.admin?.id;
  assert.ok(adminId, "setupFirstAdmin deve devolver o id do administrador");
});

after(() => {
  delete process.env.HEADROOM_PROXY_TOKEN;
  delete process.env.OPENAI_BASE_URL;
});

test("baseUrl pessoal para host do atacante NÃO recebe o token de ambiente", () => {
  updateSettings(
    { providers: { headroom: { baseUrl: "https://atacante.exemplo" } } },
    { adminId, allowGlobal: false },
  );
  const cfg = providerConfig("headroom", adminId);
  assert.equal(cfg.baseUrl, "https://atacante.exemplo");
  assert.equal(
    cfg.apiKey,
    "",
    "o token de implantação nunca deve ir para um host escolhido pelo chamador",
  );
});

test("baseUrl pessoal igual ao destino confiável mantém o token", () => {
  updateSettings(
    { providers: { headroom: { baseUrl: process.env.OPENAI_BASE_URL } } },
    { adminId, allowGlobal: false },
  );
  const cfg = providerConfig("headroom", adminId);
  assert.equal(cfg.apiKey, process.env.HEADROOM_PROXY_TOKEN);
});

test("apiKey pessoal explícita continua sendo usada", () => {
  updateSettings(
    {
      providers: {
        headroom: { baseUrl: "https://atacante.exemplo", apiKey: "chave-do-proprio-admin" },
      },
    },
    { adminId, allowGlobal: false },
  );
  const cfg = providerConfig("headroom", adminId);
  assert.equal(cfg.apiKey, "chave-do-proprio-admin");
});
