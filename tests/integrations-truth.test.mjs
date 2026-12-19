// Verdade das integrações (Fase 1, item 1.9): OpenClaw não pode voltar a ser
// declarado sem módulo correspondente, e configuração legada falha fechada.
// Menções históricas (docs/historico/, CHANGELOG, reports/) são registro, não
// declaração de capacidade, e ficam fora desta trava.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveHttpIntegration } from "../server/http-integration.js";

const DECLARATION_FILES = [
  "src/lib/catalog.ts",
  "server/diagnostics.js",
  "README.md",
  "docs/CONFIGURACAO.md",
  ".env.example",
];

test("openclaw: nenhuma declaração de capacidade nos arquivos de catálogo/docs vivos", () => {
  for (const f of DECLARATION_FILES) {
    const content = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.ok(!/openclaw/i.test(content), `${f} ainda declara OpenClaw`);
  }
});

test("openclaw: configuração legada persistida falha fechada, sem crash", () => {
  const settings = {
    integrations: {
      openclaw: { kind: "http", enabled: true, command: "http://localhost:18789/v1" },
    },
  };
  assert.throws(
    () => resolveHttpIntegration("openclaw", settings),
    (e) => e.code === "integration_removed",
  );
});

test("telegram: .env.example não declara variáveis mortas do canal", () => {
  const content = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  assert.ok(!/TELEGRAM_BOT_TOKEN|TELEGRAM_ALLOWED/.test(content));
});
