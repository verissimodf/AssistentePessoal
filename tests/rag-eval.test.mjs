// Fase 1, item 1.6 — avaliação de RAG: dataset sintético, métricas,
// linha de base com trava de regressão sobre o caminho real
// (saveDocument/searchDocuments, camada offline lexical/FTS5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.JARVIS_DATA_DIR = mkdtempSync(join(tmpdir(), "jarvis-rag-eval-test-"));
process.env.JARVIS_NO_LISTEN = "1";

const {
  validateDataset,
  computeMetrics,
  compareToBaseline,
  assertExternalDatasetPath,
  formatReport,
  runRagEval,
  DEFAULT_DATASET,
  DEFAULT_BASELINE,
} = await import("../scripts/evaluate-rag.mjs");

const dataset = JSON.parse(readFileSync(DEFAULT_DATASET, "utf8"));
const baseline = JSON.parse(readFileSync(DEFAULT_BASELINE, "utf8"));

test("dataset sintético íntegro e representativo (pt-BR, distratores, sem resposta)", () => {
  const summary = validateDataset(dataset);
  assert.ok(summary.documents >= 20, "corpus com pelo menos 20 documentos");
  assert.ok(summary.questions >= 24, "pelo menos 24 perguntas");
  assert.ok(summary.noAnswer >= 3, "perguntas sem resposta no corpus");
  const tags = new Set(dataset.questions.flatMap((q) => q.tags || []));
  for (const tag of [
    "documento-longo",
    "distrator",
    "parafrase",
    "sinonimo",
    "numeros",
    "datas",
    "multi-documento",
    "sem-resposta",
  ]) {
    assert.ok(tags.has(tag), `cobertura da tag ${tag}`);
  }
  assert.throws(
    () =>
      validateDataset({
        version: 1,
        documents: dataset.documents,
        questions: [{ id: "x", question: "?", expected: ["inexistente"] }],
      }),
    /documento inexistente/,
  );
});

test("documento longo gera mais de um chunk no chunking real", async () => {
  const { chunkDocumentText } = await import("../server/documents.js");
  const longo = dataset.documents.find((d) => d.id === "contrato-aluguel");
  const chunks = chunkDocumentText(longo.text);
  assert.ok(chunks.length >= 2, `esperado >= 2 chunks, veio ${chunks.length}`);
});

test("métricas corretas em casos conhecidos (recall@k, MRR, precisão, sem resposta)", () => {
  const metrics = computeMetrics([
    { id: "a", question: "?", expected: ["d1"], retrieved: ["d1", "d2"], topScore: 0.9 },
    {
      id: "b",
      question: "?",
      expected: ["d3", "d4"],
      retrieved: ["d2", "d3", "d5", "d6", "d4"],
      topScore: 0.8,
    },
    { id: "c", question: "?", expected: ["d7"], retrieved: ["d2", "d5"], topScore: 0.4 },
    { id: "d", question: "?", expected: [], retrieved: [], topScore: null },
    { id: "e", question: "?", expected: [], retrieved: ["d1"], topScore: 0.5 },
  ]);
  assert.equal(metrics.recallAt1, Number((1 / 3).toFixed(4)));
  assert.equal(metrics.recallAt3, Number(((1 + 0.5 + 0) / 3).toFixed(4)));
  assert.equal(metrics.recallAt5, Number((2 / 3).toFixed(4)));
  assert.equal(metrics.recallAt10, Number((2 / 3).toFixed(4)));
  assert.equal(metrics.mrr, Number(((1 + 0.5 + 0) / 3).toFixed(4)));
  assert.equal(metrics.precisionAt5, Number(((0.2 + 0.4 + 0) / 3).toFixed(4)));
  assert.equal(metrics.noAnswerEmptyRate, 0.5);
  assert.deepEqual(
    metrics.failures.map((f) => f.id),
    ["c", "e"],
  );
});

test("trava de regressão dispara em fixture piorada e aceita a linha de base", () => {
  const igual = { ...baseline.metrics };
  assert.equal(compareToBaseline(igual, baseline).ok, true);
  const piorada = {
    ...baseline.metrics,
    recallAt5: baseline.metrics.recallAt5 - 0.2,
    mrr: baseline.metrics.mrr - 0.2,
  };
  const resultado = compareToBaseline(piorada, baseline);
  assert.equal(resultado.ok, false);
  assert.deepEqual(resultado.regressions.map((r) => r.metric).sort(), ["mrr", "recallAt5"]);
  const dentroDaTolerancia = { ...baseline.metrics, mrr: baseline.metrics.mrr - 0.01 };
  assert.equal(compareToBaseline(dentroDaTolerancia, baseline).ok, true);
});

test("dataset externo dentro do repositório é recusado (dado real só no host)", () => {
  assert.throws(() => assertExternalDatasetPath(DEFAULT_DATASET), /recusado/);
  const externo = join(tmpdir(), "rag-real-anonimizado.json");
  assert.equal(assertExternalDatasetPath(externo), externo);
});

test("relatório legível lista a pergunta que falhou com esperado e recuperado", () => {
  const metrics = computeMetrics([
    {
      id: "q-x",
      question: "onde está o contrato?",
      expected: ["contrato"],
      retrieved: ["outro"],
      topScore: 0.3,
    },
  ]);
  const texto = formatReport({
    layer: "offline-lexical-fts",
    dataset: { version: 1, documents: 2 },
    metrics,
  });
  assert.match(texto, /q-x/);
  assert.match(texto, /esperado=\[contrato\]/);
  assert.match(texto, /recuperado=\[outro\]/);
});

test("eval offline real sobre o dataset sintético não regride da linha de base", async () => {
  const { metrics, hybridDocs } = await runRagEval({ dataset, embedFn: async () => null });
  assert.equal(hybridDocs, 0, "camada offline não usa embeddings");
  assert.equal(metrics.questions, dataset.questions.length);
  const comparacao = compareToBaseline(metrics, baseline);
  assert.deepEqual(
    comparacao.regressions,
    [],
    `regressão de RAG além da tolerância: ${JSON.stringify(comparacao.regressions)} ` +
      `(métricas atuais: ${JSON.stringify(metrics)})`,
  );
});
