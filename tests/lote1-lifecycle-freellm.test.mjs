// tests/lote1-lifecycle-freellm.test.mjs
// Teste de validação automatizada do Lote 1:
// - Provedor FreeLLM-Local (configuração, defaults, catálogo e diagnóstico)
// - Scripts de ciclo de vida (doctor, stop, boot)
// - Conformidade com Schema SQLite v38

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const rootDir = resolve(".");

test("Lote 1: FreeLLM-Local está registrado no catálogo de provedores (catalog.ts)", () => {
  const catalogPath = resolve(rootDir, "src/lib/catalog.ts");
  assert.ok(existsSync(catalogPath), "src/lib/catalog.ts deve existir");
  const content = readFileSync(catalogPath, "utf8");
  assert.match(content, /id:\s*"freellm"/, "catalog.ts deve conter o id 'freellm'");
  assert.match(
    content,
    /http:\/\/127\.0\.0\.1:8000\/v1/,
    "catalog.ts deve apontar para http://127.0.0.1:8000/v1",
  );
});

test("Lote 1: FreeLLM-Local resolve configurações em server/llm.js", async () => {
  const { providerConfig } = await import("../server/llm.js");
  const cfg = providerConfig("freellm");
  assert.equal(cfg.baseUrl, "http://127.0.0.1:8000/v1");
  assert.equal(cfg.id, "freellm");
});

test("Lote 1: FreeLLM-Local possui nome legível em server/diagnostics.js", async () => {
  const { PROVIDER_NOMES } = await import("../server/diagnostics.js");
  assert.ok(PROVIDER_NOMES.freellm, "PROVIDER_NOMES deve conter entrada para freellm");
  assert.match(PROVIDER_NOMES.freellm, /FreeLLM-Local/);
});

test("Lote 1: Scripts de ciclo de vida declarados em package.json", () => {
  const pkg = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf8"));
  assert.equal(pkg.scripts.boot, "node scripts/boot.mjs");
  assert.equal(pkg.scripts.stop, "node scripts/stop-services.mjs");
  assert.equal(pkg.scripts.doctor, "node scripts/cli-doctor.mjs");
});

test("Lote 1: scripts/stop-services.mjs executa com sucesso", () => {
  const out = execFileSync("node", ["scripts/stop-services.mjs"], {
    cwd: rootDir,
    encoding: "utf8",
  });
  assert.match(out, /Verificando e liberando portas do ecossistema JARVIS/);
});

test("Lote 1: scripts/cli-doctor.mjs executa com sucesso e atesta Schema v38 sem vazar segredos", () => {
  const out = execFileSync("node", ["scripts/cli-doctor.mjs"], {
    cwd: rootDir,
    encoding: "utf8",
  });
  assert.match(out, /DIAGNÓSTICO OPERACIONAL/);
  assert.match(out, /Versão do Schema: v38/);
  assert.match(out, /Integridade SQLite: ok/);
  assert.match(out, /DIAGNÓSTICO CONCLUÍDO COM SUCESSO/);
  // Garante que nenhum segredo vazou no stdout
  assert.doesNotMatch(out, /senha-|jwt_|jst_|sk-|key-[a-z0-9]{16}/i);
});
