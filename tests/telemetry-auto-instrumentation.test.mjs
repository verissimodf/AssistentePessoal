import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contrato fail-closed: nenhum pacote automático é carregado e o SDK recebe
// uma lista vazia explícita, independentemente das variáveis OTEL_*.
test("SDK não registra instrumentações automáticas que poderiam exportar URLs secretas", () => {
  const source = readFileSync(new URL("../server/telemetry.js", import.meta.url), "utf8");
  assert.doesNotMatch(
    source,
    /@opentelemetry\/(?:auto-instrumentations-node|instrumentation-[\w-]+)/,
  );
  assert.doesNotMatch(source, /getNodeAutoInstrumentations|registerInstrumentations/);
  assert.match(source, /new NodeSDK\(\{[\s\S]*?instrumentations:\s*\[\s*\]/);
  assert.equal((source.match(/instrumentations\s*:/g) || []).length, 1);
});
