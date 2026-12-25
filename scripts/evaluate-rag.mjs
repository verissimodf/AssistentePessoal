// Avaliação de recuperação (RAG) — Fase 1, item 1.6 (decisão F3).
//
// Avalia o caminho REAL de recuperação: saveDocument/searchDocuments de
// server/documents.js (chunking 800/150, FTS5 BM25 + overlap lexical e,
// quando há embedding, 70% semântico + 30% lexical). O Knowledge Hub
// (server/knowledge.js) reutiliza searchDocuments, então este eval cobre o
// núcleo compartilhado; filtros de notebook/entidades do KH ficam fora.
//
// Duas camadas, mesmo dataset e mesmas métricas:
//   1. offline (padrão, roda no CI): banco temporário vazio, embedFn nulo.
//      Prova chunking + FTS5/BM25 + overlap + ranking lexical de forma
//      determinística, sem rede e sem provedor. NÃO prova qualidade
//      semântica de embeddings.
//   2. host (--embeddings): snapshot consistente (VACUUM INTO) do DATA_DIR
//      real para um diretório temporário + cópia da master.key, usando o
//      embed() real com as configurações do admin informado. O corpus é
//      gravado só no snapshot; o banco de produção nunca é escrito. Prova o
//      ranking híbrido com o provedor configurado no host.
//
// Dataset sintético versionado: tests/evals/rag-dataset.json (nenhum dado
// real). Dataset real anonimizado: somente no host, fora do repositório,
// via --dataset <caminho-externo>; caminho dentro do repo é recusado.
// Linha de base da camada offline: tests/evals/rag-baseline.json, com trava
// de regressão na suíte backend (tests/rag-eval.test.mjs).
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_DATASET = join(root, "tests/evals/rag-dataset.json");
export const DEFAULT_BASELINE = join(root, "tests/evals/rag-baseline.json");
export const RECALL_KS = [1, 3, 5, 10];

const round = (n) => Number(n.toFixed(4));

/** Valida o formato do dataset; devolve resumo. Erros em pt-BR, acionáveis. */
export function validateDataset(dataset) {
  const fail = (msg) => {
    throw new Error(`dataset de RAG inválido: ${msg}`);
  };
  if (!dataset || typeof dataset !== "object") fail("esperado um objeto JSON");
  if (!Number.isInteger(dataset.version) || dataset.version < 1)
    fail("campo version inteiro >= 1 é obrigatório");
  if (!Array.isArray(dataset.documents) || dataset.documents.length === 0)
    fail("documents deve ser uma lista não vazia");
  if (!Array.isArray(dataset.questions) || dataset.questions.length === 0)
    fail("questions deve ser uma lista não vazia");

  const docIds = new Set();
  for (const doc of dataset.documents) {
    if (!doc?.id || typeof doc.id !== "string") fail("documento sem id textual");
    if (docIds.has(doc.id)) fail(`id de documento duplicado: ${doc.id}`);
    docIds.add(doc.id);
    if (!doc.title || typeof doc.title !== "string") fail(`documento ${doc.id} sem title`);
    if (!doc.text || typeof doc.text !== "string" || doc.text.trim().length < 20)
      fail(`documento ${doc.id} com text vazio ou curto demais`);
  }
  const questionIds = new Set();
  let noAnswer = 0;
  for (const q of dataset.questions) {
    if (!q?.id || typeof q.id !== "string") fail("pergunta sem id textual");
    if (questionIds.has(q.id)) fail(`id de pergunta duplicado: ${q.id}`);
    questionIds.add(q.id);
    if (!q.question || typeof q.question !== "string" || !q.question.trim())
      fail(`pergunta ${q.id} sem texto`);
    if (!Array.isArray(q.expected)) fail(`pergunta ${q.id}: expected deve ser uma lista`);
    for (const expectedId of q.expected) {
      if (!docIds.has(expectedId))
        fail(`pergunta ${q.id} espera documento inexistente: ${expectedId}`);
    }
    if (q.expected.length === 0) noAnswer += 1;
  }
  return {
    version: dataset.version,
    documents: dataset.documents.length,
    questions: dataset.questions.length,
    answerable: dataset.questions.length - noAnswer,
    noAnswer,
  };
}

/**
 * Métricas a partir dos resultados por pergunta.
 * cases: [{ id, question, expected: [docId], retrieved: [docId] (já
 * deduplicado por documento, em ordem de ranking), topScore }]
 * Perguntas sem resposta (expected vazio) ficam fora de recall/MRR/precisão
 * e são medidas por noAnswerEmptyRate (fração sem nenhum resultado) e pelo
 * score médio do topo — o produto não tem limiar de corte, então resultado
 * espúrio aqui é sinal, não necessariamente defeito.
 */
export function computeMetrics(cases) {
  const answerable = cases.filter((c) => c.expected.length > 0);
  const noAnswer = cases.filter((c) => c.expected.length === 0);
  const recallAt = {};
  for (const k of RECALL_KS) {
    recallAt[k] = answerable.length
      ? round(
          answerable.reduce((sum, c) => {
            const top = new Set(c.retrieved.slice(0, k));
            return sum + c.expected.filter((id) => top.has(id)).length / c.expected.length;
          }, 0) / answerable.length,
        )
      : 0;
  }
  const mrr = answerable.length
    ? round(
        answerable.reduce((sum, c) => {
          const idx = c.retrieved.findIndex((id) => c.expected.includes(id));
          return sum + (idx >= 0 ? 1 / (idx + 1) : 0);
        }, 0) / answerable.length,
      )
    : 0;
  const precisionAt5 = answerable.length
    ? round(
        answerable.reduce((sum, c) => {
          const top = c.retrieved.slice(0, 5);
          return sum + top.filter((id) => c.expected.includes(id)).length / 5;
        }, 0) / answerable.length,
      )
    : 0;
  const failures = cases
    .filter((c) => {
      if (c.expected.length === 0) return c.retrieved.length > 0;
      const top10 = new Set(c.retrieved.slice(0, 10));
      return c.expected.some((id) => !top10.has(id));
    })
    .map((c) => ({
      id: c.id,
      question: c.question,
      expected: c.expected,
      retrieved: c.retrieved.slice(0, 5),
      topScore: c.topScore ?? null,
    }));
  return {
    questions: cases.length,
    answerable: answerable.length,
    noAnswer: noAnswer.length,
    recallAt1: recallAt[1],
    recallAt3: recallAt[3],
    recallAt5: recallAt[5],
    recallAt10: recallAt[10],
    mrr,
    precisionAt5,
    noAnswerEmptyRate: noAnswer.length
      ? round(noAnswer.filter((c) => c.retrieved.length === 0).length / noAnswer.length)
      : null,
    noAnswerMeanTopScore: noAnswer.length
      ? round(noAnswer.reduce((sum, c) => sum + (c.topScore || 0), 0) / noAnswer.length)
      : null,
    failures,
  };
}

/** Compara métricas com a linha de base; regressão além da tolerância falha. */
export function compareToBaseline(metrics, baseline) {
  const tolerances = baseline.tolerances || {};
  const regressions = [];
  for (const key of ["recallAt1", "recallAt3", "recallAt5", "recallAt10", "mrr", "precisionAt5"]) {
    const expected = baseline.metrics?.[key];
    if (typeof expected !== "number") continue;
    const tolerance = tolerances[key] ?? tolerances.default ?? 0.02;
    if (metrics[key] < expected - tolerance) {
      regressions.push({ metric: key, baseline: expected, current: metrics[key], tolerance });
    }
  }
  if (
    typeof baseline.metrics?.noAnswerEmptyRate === "number" &&
    typeof metrics.noAnswerEmptyRate === "number"
  ) {
    const tolerance = tolerances.noAnswerEmptyRate ?? 0.05;
    if (metrics.noAnswerEmptyRate < baseline.metrics.noAnswerEmptyRate - tolerance) {
      regressions.push({
        metric: "noAnswerEmptyRate",
        baseline: baseline.metrics.noAnswerEmptyRate,
        current: metrics.noAnswerEmptyRate,
        tolerance,
      });
    }
  }
  return { ok: regressions.length === 0, regressions };
}

/** Dataset real nunca entra no repo: caminho externo é obrigatório. */
export function assertExternalDatasetPath(datasetPath, repoRoot = root) {
  const resolved = resolve(datasetPath);
  const rootResolved = resolve(repoRoot);
  if (resolved === rootResolved || resolved.startsWith(rootResolved + sep)) {
    throw new Error(
      "dataset externo dentro do repositório é recusado (dado real não entra no repo); " +
        "mova o arquivo para fora do repo, por exemplo para o DATA_DIR do host",
    );
  }
  return resolved;
}

export function formatReport(report) {
  const m = report.metrics;
  const lines = [
    `Avaliação de RAG — camada ${report.layer}, dataset v${report.dataset.version} ` +
      `(${report.dataset.documents} documentos, ${m.questions} perguntas: ` +
      `${m.answerable} com resposta, ${m.noAnswer} sem resposta)`,
    `recall@1 ${m.recallAt1} · recall@3 ${m.recallAt3} · recall@5 ${m.recallAt5} · ` +
      `recall@10 ${m.recallAt10} · MRR ${m.mrr} · precisão@5 ${m.precisionAt5}`,
  ];
  if (m.noAnswer > 0) {
    lines.push(
      `sem resposta: ${(m.noAnswerEmptyRate * 100).toFixed(0)}% vazias, ` +
        `score médio do topo ${m.noAnswerMeanTopScore}`,
    );
  }
  if (report.baseline) {
    lines.push(
      report.baseline.ok
        ? "linha de base: sem regressão além da tolerância"
        : `linha de base: REGRESSÃO em ${report.baseline.regressions
            .map((r) => `${r.metric} ${r.current} < ${r.baseline} - ${r.tolerance}`)
            .join("; ")}`,
    );
  }
  if (m.failures.length) {
    lines.push("perguntas que falharam (esperado fora do top 10, ou sem resposta com resultado):");
    for (const f of m.failures) {
      lines.push(
        `  - ${f.id}: "${f.question}" esperado=[${f.expected.join(", ") || "nenhum"}] ` +
          `recuperado=[${f.retrieved.join(", ") || "nenhum"}] topScore=${f.topScore}`,
      );
    }
  } else {
    lines.push("nenhuma pergunta falhou no critério do relatório");
  }
  return lines.join("\n");
}

/**
 * Executa o eval sobre o caminho real. Pré-condição: JARVIS_DATA_DIR já
 * aponta para o banco (temporário ou snapshot) ANTES do primeiro import de
 * server/* neste processo — por isso os imports são dinâmicos aqui dentro.
 */
export async function runRagEval({ dataset, embedFn, limit = 10 }) {
  validateDataset(dataset);
  const { db } = await import("../server/db.js");
  const { saveDocument, searchDocuments, deleteDocument } = await import("../server/documents.js");
  const ownerId = `rag-eval-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, 'rag-eval-sem-login', 0, ?)",
  ).run(ownerId, ownerId, new Date().toISOString());

  const savedIdByDatasetId = new Map();
  const datasetIdBySavedId = new Map();
  let hybridDocs = 0;
  try {
    for (const doc of dataset.documents) {
      const saved = await saveDocument(
        ownerId,
        { name: doc.title, mime: "text/plain", buffer: Buffer.from(doc.text, "utf8") },
        { embedFn },
      );
      savedIdByDatasetId.set(doc.id, saved.id);
      datasetIdBySavedId.set(saved.id, doc.id);
      if (saved.rag_status === "hybrid") hybridDocs += 1;
    }
    const cases = [];
    for (const q of dataset.questions) {
      const results = await searchDocuments(ownerId, q.question, limit, { embedFn });
      const retrieved = [];
      for (const r of results) {
        const datasetId = datasetIdBySavedId.get(r.document_id);
        if (datasetId && !retrieved.includes(datasetId)) retrieved.push(datasetId);
      }
      cases.push({
        id: q.id,
        question: q.question,
        expected: q.expected,
        retrieved,
        topScore: results[0]?.score ?? null,
        modes: [...new Set(results.map((r) => r.search_mode))],
      });
    }
    return {
      metrics: computeMetrics(cases),
      cases,
      hybridDocs,
      documents: dataset.documents.length,
    };
  } finally {
    for (const savedId of savedIdByDatasetId.values()) {
      try {
        deleteDocument(ownerId, savedId);
      } catch {
        /* banco temporário/snapshot: limpeza é cortesia */
      }
    }
  }
}

function parseArgs(argv) {
  const args = { json: false, embeddings: false, writeBaseline: false, limit: 10 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--embeddings") args.embeddings = true;
    else if (a === "--write-baseline") args.writeBaseline = true;
    else if (a === "--dataset") args.dataset = argv[++i];
    else if (a === "--baseline") args.baseline = argv[++i];
    else if (a === "--host-data-dir") args.hostDataDir = argv[++i];
    else if (a === "--admin-id") args.adminId = argv[++i];
    else if (a === "--limit") args.limit = Number(argv[++i]) || 10;
    else throw new Error(`argumento desconhecido: ${a} (ver docs/AVALIACAO-RAG.md)`);
  }
  return args;
}

/** Snapshot consistente do DATA_DIR real; produção nunca é escrita. */
async function snapshotHostDataDir(hostDataDir, tempDir) {
  const sourceDb = join(resolve(hostDataDir), "jarvis.db");
  if (!existsSync(sourceDb)) throw new Error(`jarvis.db não encontrado em ${hostDataDir}`);
  const { DatabaseSync } = await import("node:sqlite");
  const source = new DatabaseSync(sourceDb, { readOnly: true });
  try {
    source.exec(`VACUUM INTO '${join(tempDir, "jarvis.db").replace(/'/g, "''")}'`);
  } finally {
    source.close();
  }
  const masterKey = join(resolve(hostDataDir), "master.key");
  if (existsSync(masterKey)) copyFileSync(masterKey, join(tempDir, "master.key"));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const usingDefaultDataset = !args.dataset;
  const datasetPath = usingDefaultDataset
    ? DEFAULT_DATASET
    : assertExternalDatasetPath(args.dataset);
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  const summary = validateDataset(dataset);

  if (args.writeBaseline && (args.embeddings || !usingDefaultDataset)) {
    throw new Error(
      "--write-baseline só vale para a camada offline com o dataset sintético do repo",
    );
  }
  if (args.embeddings && (!args.hostDataDir || !args.adminId)) {
    throw new Error(
      "--embeddings exige --host-data-dir <DATA_DIR real> e --admin-id <id do admin> " +
        "(snapshot somente leitura; ver docs/AVALIACAO-RAG.md)",
    );
  }

  const tempDir = mkdtempSync(join(tmpdir(), "jarvis-rag-eval-"));
  try {
    if (args.embeddings) await snapshotHostDataDir(args.hostDataDir, tempDir);
    process.env.JARVIS_DATA_DIR = tempDir;
    process.env.JARVIS_NO_LISTEN = "1";

    let embedFn = async () => null;
    let layer = "offline-lexical-fts";
    if (args.embeddings) {
      const { embed } = await import("../server/llm.js");
      const probe = await embed("avaliação de recuperação", args.adminId);
      if (!Array.isArray(probe) || probe.length === 0) {
        console.error(
          "camada de embeddings indisponível: nenhum provedor respondeu para o admin informado " +
            "(Ollama/OpenAI nas configurações). Nada foi medido; não é um passe.",
        );
        process.exitCode = 2;
        return;
      }
      embedFn = (text) => embed(text, args.adminId);
      layer = "host-embeddings-hibrida";
    }

    const { metrics, hybridDocs, documents } = await runRagEval({
      dataset,
      embedFn,
      limit: args.limit,
    });
    const report = { layer, dataset: summary, hybridDocs, documents, metrics };

    if (args.writeBaseline) {
      const baseline = {
        version: 1,
        layer,
        datasetVersion: summary.version,
        note: "Linha de base MEDIDA da camada offline (chunking + FTS5/BM25 + overlap lexical, sem embeddings). Atualizar somente em PR explícito, com o delta explicado; ver docs/AVALIACAO-RAG.md.",
        tolerances: { default: 0.02, noAnswerEmptyRate: 0.05 },
        metrics: {
          recallAt1: metrics.recallAt1,
          recallAt3: metrics.recallAt3,
          recallAt5: metrics.recallAt5,
          recallAt10: metrics.recallAt10,
          mrr: metrics.mrr,
          precisionAt5: metrics.precisionAt5,
          noAnswerEmptyRate: metrics.noAnswerEmptyRate,
        },
      };
      writeFileSync(DEFAULT_BASELINE, `${JSON.stringify(baseline, null, 2)}\n`);
      report.baselineWritten = DEFAULT_BASELINE;
    } else if (!args.embeddings && usingDefaultDataset) {
      const baselinePath = args.baseline ? resolve(args.baseline) : DEFAULT_BASELINE;
      if (existsSync(baselinePath)) {
        report.baseline = compareToBaseline(
          metrics,
          JSON.parse(readFileSync(baselinePath, "utf8")),
        );
      }
    }

    console.log(args.json ? JSON.stringify(report, null, 2) : formatReport(report));
    if (report.baseline && !report.baseline.ok) process.exitCode = 1;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  });
}
