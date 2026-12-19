// Jarvis local service — http://127.0.0.1:7777
// Security model (Phase 1): every route except the explicit PUBLIC list requires either
//  - an admin session (HttpOnly SameSite=Strict cookie) + X-Jarvis-CSRF header on every
//    state-changing request (POST/PUT/PATCH/DELETE), logout included; or
//  - a revocable, scoped service token (Authorization: Bearer jst_…) for MCP/scripts.
// CORS/Origin checks are kept as defense in depth, never as authentication.
import { initTelemetry, shutdownTelemetry } from "./telemetry.js";
import { registerKnowledgeGraphRoutes } from "./routes/knowledge-graph.js";
import { registerHarnessRoutes } from "./routes/harness.js";
import { createServer } from "node:http";
import { Readable, Transform } from "node:stream";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { promises as dnsPromises } from "node:dns";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { resolve, sep } from "node:path";
import {
  db,
  agents,
  bots,
  auth,
  audit,
  uid,
  migration,
  DATA_DIR,
  listEvidence,
  listApprovals,
  listExecutions,
} from "./db.js";
import { runAuditRetention } from "./audit-retention.js";
import { hideDeniedApproval } from "./approval-hidden.js";
import {
  AuthError,
  can,
  isVerifiedAdmin,
  DEFAULT_BOT_SCOPES,
  effectiveBotScopes,
  effectiveBotAutonomy,
} from "./auth.js";
import { createRateLimiter, limitsFromEnv, routeClass } from "./rate-limit.js";
import {
  SESSION_COOKIE,
  cookieBootWarning,
  cookieConfigFromEnv,
  sessionCookieHeader,
} from "./session-cookie.js";
import {
  getSettings,
  publicSettings,
  updateSettings,
  legacySettingsInventory,
  claimLegacySettings,
  settingsProvenance,
} from "./settings.js";
import { getSessionFocus, updateSessionFocus } from "./session-focus.js";
import {
  owns,
  ownerOf,
  ownedIds,
  assignNew,
  dropOwnership,
  tx,
  legacyInventory,
  claimLegacy,
  ClaimError,
  inactiveAdminInventory,
  transferResources,
  purgeResources,
  resumePurge,
  cancelPurge,
  listPurgeJobs,
} from "./ownership.js";
import {
  createEngineeringProject,
  listEngineeringProjects,
  getEngineeringProject,
  deleteEngineeringProject,
  createInvestigation,
  listInvestigations,
  getInvestigation,
  updateInvestigationStatus,
  cancelInvestigation,
  runInvestigation,
  finalizeReaInvestigation,
  createEvidence,
  getEvidence,
  listEvidenceByInvestigation,
  createLearning,
  listLearnings,
  getLearning,
  updateLearning,
  promoteLearning,
  createDecision,
  listDecisions,
  getDecision,
  approveDecision,
} from "./engineering.js";
import {
  runAgent,
  runConselho,
  testProvider,
  cancelRun,
  getRouterStatus,
  resolveTaskSamplingProfile,
  ROUTING_PROFILES,
  getProviderTelemetry,
  recordVoiceMetric,
  recordRouterFeedback,
  getLearnedRouterProfiles,
} from "./llm.js";
import { getCatalog, listSkills, matchSkillsForPrompt, loadSkill } from "./skills.js";
import { collectDiagnostics } from "./diagnostics.js";
import {
  callTool,
  reaSlashCommand,
  mptTaskOwnedBy,
  mptTaskSnapshot,
  rememberMptTask,
} from "./tools.js";
import {
  createCrawl,
  getCrawl,
  listCrawls,
  listCrawlPages,
  listCrawlArtifacts,
  readCrawlArtifact,
  cancelCrawl,
  reconcileCrawl,
  importCrawlToDocuments,
  cleanupCrawls,
  recoverCrawls,
  crawlEngineConfig,
} from "./crawler.js";
import {
  getMoneyPrinterClient,
  fetchMoneyPrinterFile,
  videoSlashCommand,
  MPT_MAX_BYTES,
} from "./moneyprinter.js";
import {
  listTutorialJobs,
  getTutorialJob,
  saveTutorialUpload,
  startTutorialPipeline,
  tutorialSourceFile,
  tutorialThumbnailFile,
  tutorialSlashCommand,
  tutorialInbox,
  TUTORIAL_MAX_UPLOAD_BYTES,
  recoverTutorialJobs,
} from "./tutorials.js";
import {
  remember,
  recall,
  updateMemory,
  resolveApproval,
  cancelApproval,
  queueApproval,
} from "./tools.js";
import {
  listStudioJobs,
  getStudioJob,
  createStudioJob,
  startStudioJob,
  cancelStudioJob,
  listStudioAssets,
  studioAssetFile,
  saveStudioUpload,
  studioStatus,
  StudioError,
  deleteStudioAsset,
  deleteStudioJob,
  clearFailedStudioJobs,
  recoverStudioJobs,
} from "./studio.js";
import {
  listVideoJobs,
  getVideoJob,
  createVideoJob,
  startVideoJob,
  cancelVideoJob,
  retryVideoJob,
  trimStudioAsset,
  videoStatus,
  recoverVideoJobs,
  deleteVideoJob,
  clearFailedVideoJobs,
  VideoError,
} from "./studio-video.js";
import {
  listSocialCatalog,
  listSocialPosts,
  getSocialPost,
  createSocialPost,
  updateSocialPost,
  deleteSocialPost,
  refreshSocialMetrics,
  verifySocialMediaToken,
  SocialError,
} from "./social.js";
import { browserActionReview } from "./browser-approval.js";
import {
  listDocuments,
  getDocument,
  listDocumentChunks,
  saveDocument,
  searchDocuments,
  deleteDocument,
  reindexDocument,
  reindexPendingDocuments,
} from "./documents.js";
import {
  createConversation,
  listConversations,
  getConversation,
  chatExchange,
  deleteConversation,
  recordMessageRouterFeedback,
  switchAssistantMessageVersion,
} from "./conversations.js";
import { evaluateReflex } from "./reflex.js";
import { runBot, listRuns, startScheduler, triggerByText, auditLegacyBlocked } from "./bots.js";
import {
  createDefinition,
  listDefinitions,
  getDefinition,
  updateDefinition,
  deleteDefinition,
  listTemplates,
  startRun,
  getRun,
  listRuns as listWorkforceRuns,
  cancelWorkforceRun,
  reconcileRun,
  recoverWorkforceRuns,
} from "./workforce.js";
import {
  createLibrary,
  listLibraries,
  getLibrary,
  updateLibrary,
  deleteLibrary,
  createNotebook,
  listNotebooks,
  getNotebook,
  updateNotebook,
  deleteNotebook,
  createSource,
  listKhSources,
  getKhSource,
  deleteKhSource,
  khSearch,
  khTransform,
  khAsk,
  recoverKhJobs,
  KH_LIMITS,
} from "./knowledge.js";
import {
  createDefinition as createWfDefinition,
  listDefinitions as listWfDefinitions,
  getDefinition as getWfDefinition,
  updateDefinition as updateWfDefinition,
  publishDefinition,
  deleteDefinition as deleteWfDefinition,
  getDefinitionVersion,
  startWorkflowRun,
  getWfRun,
  listWfRuns,
  cancelWfRun,
  reconcileWfRun,
  recoverWfRuns,
  tickWfRuns,
  validateGraph,
} from "./workflow.js";
import {
  createPolicy,
  listPolicies,
  getPolicy,
  updatePolicy,
  deletePolicy,
  evaluatePolicies,
} from "./policies.js";
import {
  createResearch,
  getResearch,
  listResearch,
  generatePlan as generateResearchPlan,
  executeResearch as executeResearchProject,
  deepenResearch,
  deleteResearch,
} from "./research.js";
import {
  createLearningProject,
  getLearningProject,
  listLearningProjects,
  generateLearningPath,
  tutorAsk,
  generateActivities as generateLearningActivities,
  listActivities as listLearningActivities,
  submitAttempt as submitLearningAttempt,
  addJournalEntry,
  listJournal,
  learningProgress,
  deleteLearningProject,
} from "./learning.js";
import {
  openSession,
  getSession,
  closeSession,
  observe as ciObserve,
  planActions,
  executePlan,
  tickCiSessions,
  recordProcedure,
  listProcedures,
  reuseProcedure,
  registerCiWorkflowNodes,
} from "./computer.js";
import {
  openSession as mmOpenSession,
  getSession as mmGetSession,
  listSessions as mmListSessions,
  closeSession as mmCloseSession,
  startCapture as mmStartCapture,
  stopCapture as mmStopCapture,
  submitAudio as mmSubmitAudio,
  submitText as mmSubmitText,
  attachTranscript as mmAttachTranscript,
  sendTurn as mmSendTurn,
  speakTurn as mmSpeakTurn,
  interruptTurn as mmInterruptTurn,
  listEvents as mmListEvents,
  recoverMmTurns,
  tickMmSessions,
  MmError,
} from "./multimodal.js";
import {
  createRule,
  getRule,
  listRules,
  updateRule,
  setRuleState,
  recordEvent,
  listOpportunities,
  getOpportunity,
  acceptOpportunity,
  dismissOpportunity,
  snoozeOpportunity,
  listNotifications,
  markNotificationRead,
  dismissNotification,
  testRule,
  runRuleManually,
  tickProactive,
  recoverProactive,
  getExecutionTrail,
  getMetrics,
  getControls,
  validateControls,
  registerWorkflowEventSink,
  listEvents as listPrEvents,
  PrError,
} from "./proactive.js";
import {
  createIntegration,
  getIntegration,
  listIntegrations,
  setIntegrationState,
  deactivateIntegration,
  checkIntegration,
  createProducer,
  listProducers,
  ingestWebhook,
  forwardIntegrationEvents,
  listEvents as listIfEvents,
  IfError,
  ADAPTERS,
} from "./integrations.js";
import {
  listCalendarProviders,
  connectCalendarAccount,
  getCalendarAccount,
  listCalendarAccounts,
  syncCalendarAccount,
  listCalendarEvents,
  listConflicts,
  listAllEvents,
  createCalendarEvent,
  checkAvailability,
  listAllConflicts,
  exportIcs,
} from "./calendar.js";
import { listScheduledJobs } from "./jobs.js";
import {
  memoryRetentionPolicy,
  previewMemoryRetention,
  setMemoryRetentionPolicy,
  listQuarantinedMemories,
  restoreQuarantinedMemory,
  visibleMemorySql,
} from "./memory-retention.js";
import {
  beginOAuth,
  completeOAuth,
  disconnectOAuth,
  listOAuthConnections,
  OAuthError,
} from "./oauth.js";
import { transcribeAudio } from "./stt.js";
import { tts, cloneVoice, VoiceError } from "./voice.js";
import { startTelegramPolling, sendMessage, describeSend, sendFingerprint } from "./comms.js";
import { getMailService, setMailTransport } from "./mail-service.js";
import { getMailArchive, startMailArchivePolling } from "./mail-archive-service.js";
import { MailArchiveError } from "./mail-archive.js";
import { redactAccount, ACCOUNT_TYPES, validateOutgoing, MailError } from "./mail.js";
import { getDraftStore, setDraftStore } from "./mail-drafts.js";
import {
  agentMailConfig,
  verifySvixSignature,
  insertAgentMailEvent,
  listAgentMailEvents,
  createAgentMailClient,
  getAgentMailClient,
  claimAgentMailInbox,
} from "./agentmail.js";
import {
  APP_VERSION,
  GIT_COMMIT,
  BUILD_TIME,
  BUILD_MODE,
  SCHEMA_VERSION,
  BUILD_COMMIT_STATUS,
} from "./build-info.js";

// Identidade da ÁRVORE construída (injetada no build por `scripts/write-build-info.mjs`).
// `APP_VERSION` é o manifesto do repositório; o commit vem SÓ do `--build-arg GIT_SHA` e pode
// ser `unknown` — nunca é inferido do branch atual, que não corresponde necessariamente à imagem.
const VERSION = APP_VERSION;
const BUILD_COMMIT = GIT_COMMIT;
// Jobs de tutorial interrompidos por restart não ficam "processing" para sempre.
recoverTutorialJobs();
// Jobs do Estúdio seguem a mesma regra: nenhum "processing" eterno e fila retomada.
recoverStudioJobs();
// Vídeo é reconciliado em segundo plano: um worker fora do ar não pode atrasar o boot.
setImmediate(() => {
  recoverVideoJobs().catch(() => {});
});
const COOKIE = SESSION_COOKIE;
// Item 0.6 (D5): modo auto por padrão — Secure no HTTPS efetivo (socket TLS ou
// X-Forwarded-Proto de proxy confiável), sem Secure no HTTP deliberado da LAN/tailnet.
// JARVIS_COOKIE_SECURE=1/0 força ligado/desligado. Ver server/session-cookie.js.
const COOKIE_CONFIG = cookieConfigFromEnv();
// F-004: teto de ingress por credencial. Fica aqui (e não em cada rota) para que uma rota nova
// nasça limitada. `0` em JARVIS_RATE_LIMIT_DEFAULT/LLM desliga a classe — útil quando um proxy
// externo já aplica o limite.
const RATE_LIMITER = createRateLimiter({ limits: limitsFromEnv(process.env) });
const MAX_BODY = 1_000_000;
const MAX_UPLOAD = Number(process.env.JARVIS_MAX_UPLOAD) || 25_000_000;

/** Parse multipart enforcing the limit on bytes actually read (Content-Length may be absent/chunked). */
async function readLimitedForm(req, url, max) {
  let n = 0,
    over = false;
  const stream = new ReadableStream({
    start(c) {
      req.on("data", (chunk) => {
        n += chunk.length;
        if (n > max) {
          if (!over) {
            over = true;
            c.error(new AuthError(413, "payload_too_large"));
          }
          return;
        }
        c.enqueue(chunk);
      });
      req.on("end", () => {
        if (!over) c.close();
      });
      req.on("error", (e) => {
        if (!over) c.error(e);
      });
    },
  });
  const headers = Object.fromEntries(
    Object.entries(req.headers).filter(
      ([k]) => !["content-length", "transfer-encoding"].includes(k),
    ),
  );
  try {
    return await new Request(url, {
      method: req.method,
      headers,
      body: stream,
      duplex: "half",
    }).formData();
  } catch (e) {
    if (over) throw new AuthError(413, "payload_too_large");
    throw new AuthError(400, "invalid_form");
  }
}
const normalizeOrigin = (s) =>
  typeof s === "string"
    ? s
        .trim()
        .replace(/^["']|["']$/g, "")
        .replace(/\/+$/, "")
    : "";
const EXTRA_ORIGINS = (process.env.JARVIS_ALLOWED_ORIGINS || "")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);
// Preview hosts (Lovable) are a development convenience: any tenant of that origin could
// reach a local service. In production they are refused unless explicitly opted in.
const ALLOW_PREVIEW_ORIGINS =
  process.env.NODE_ENV !== "production" || process.env.JARVIS_ALLOW_LOVABLE_ORIGINS === "1";

export const originTrusted = (
  o,
  { allowPreview = ALLOW_PREVIEW_ORIGINS, extra = EXTRA_ORIGINS } = {},
) => {
  const norm = normalizeOrigin(o);
  return (
    !norm ||
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(norm) ||
    (allowPreview && /^https:\/\/[a-z0-9-]+\.(lovable\.app|lovableproject\.com)$/.test(norm)) ||
    extra.includes(norm)
  );
};
const trusted = (o) => originTrusted(o);
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function headers(origin, type, extra = {}) {
  return {
    "content-type": type,
    ...(origin
      ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" }
      : {}),
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-jarvis-csrf,authorization",
    "access-control-allow-private-network": "true",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    vary: "origin",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    ...extra,
  };
}
function send(res, status, body, origin, type = "application/json", extra) {
  res.writeHead(status, headers(origin, type, extra));
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}
const cookieHeader = (sid, maxAge, req) => sessionCookieHeader(sid, maxAge, req, COOKIE_CONFIG);
const readCookie = (req) =>
  (req.headers.cookie || "")
    .split(/;\s*/)
    .map((c) => c.split("="))
    .find(([k]) => k === COOKIE)?.[1] || null;
const eq = (a, b) => {
  const x = Buffer.from(String(a || "")),
    y = Buffer.from(String(b || ""));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

async function readJson(req) {
  let raw = "";
  for await (const c of req) {
    raw += c;
    if (raw.length > MAX_BODY) throw new AuthError(413, "payload_too_large");
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new AuthError(400, "invalid_json");
  }
}

/** Corpo BRUTO (Buffer) para rotas com verificação de assinatura (webhook Svix): re-serializar
 *  o JSON mudaria os bytes e quebraria o HMAC — o envelope é assinado sobre os bytes originais. */
async function readRawLimited(req, max) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > max) {
      if (chunks.length) chunks.length = 0;
      throw new AuthError(413, "payload_too_large");
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// ---------- routing ----------
// access: "public" | "session" (human admin only) | <scope string>
// opts.raw: a rota recebe o corpo bruto em `rawBody` (assinatura Svix) em vez do JSON parseado.
const routes = [];
const route = (method, pattern, access, fn, opts = {}) =>
  routes.push({
    method,
    pattern,
    access,
    raw: !!opts.raw,
    re: new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`),
    fn,
  });
export const routeTable = () =>
  routes.map(({ method, pattern, access }) => ({ method, pattern, access }));

// Public (explicit, minimal). Health reveals only operational status.
route("GET", "/api/health", "public", () => ({
  ok: true,
  version: VERSION,
  // Metadados públicos de build: "unknown" quando o build não os injetou. Nada sensível.
  commit: BUILD_COMMIT,
  buildTime: BUILD_TIME,
  mode: BUILD_MODE,
  // Esquema efetivo do banco (PRAGMA user_version aplicado no arranque) + o declarado no build.
  schemaVersion: migration.to,
  schemaVersionBuild: /^\d+$/.test(String(SCHEMA_VERSION)) ? Number(SCHEMA_VERSION) : null,
  commitStatus: BUILD_COMMIT_STATUS,
  setupRequired: auth.setupRequired(),
}));

// Fase I — Diagnóstico Operacional (etapas 1–3): inventário tipado, somente leitura, restrito à
// sessão administrativa verificada. Sem sondas externas, sem segredos e sem qualquer mutação.
route("GET", "/api/diagnostics", "session", ({ principal }) =>
  collectDiagnostics({
    adminId: principal.adminId,
    version: VERSION,
    commit: BUILD_COMMIT,
    buildTime: BUILD_TIME,
  }),
);

// Mídia do MoneyPrinterTurbo servida pelo JARVIS: ownership + Range, sem expor a API do MPT
// ao navegador. O arquivo é lido do MPT no servidor (com x-api-key, se configurado).
route(
  "GET",
  "/api/moneyprinter/:taskId/:index",
  "media:read",
  async ({ params, principal, req, res }) => {
    const taskId = String(params.taskId || "");
    const index = Number(params.index);
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId) || !Number.isInteger(index) || index < 0) {
      throw new AuthError(400, "invalid_request");
    }
    const adminId = me(principal);
    if (!mptTaskOwnedBy(taskId, adminId)) throw new AuthError(404, "not_found");

    const cfg = getSettings(adminId)?.integrations?.moneyprinter;
    if (!cfg?.enabled) throw new AuthError(404, "not_found");

    let filePath = mptTaskSnapshot(taskId)?.videos?.[index];
    if (!filePath) {
      // Snapshot ausente (task antiga ou criada antes do registro): consulta o MPT uma vez.
      const client = getMoneyPrinterClient(String(cfg.command || ""));
      let task;
      try {
        task = await client.getTaskStatus(taskId);
      } catch {
        throw new AuthError(404, "not_found");
      }
      filePath = task?.videos?.[index];
      if (!filePath) throw new AuthError(404, "not_found");
      rememberMptTask(taskId, adminId, { state: "completed", videos: task.videos });
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once("close", abort);
    let upstream;
    try {
      upstream = await fetchMoneyPrinterFile(filePath, {
        range: req.headers.range,
        baseUrl: String(cfg.command || ""),
        taskId,
        kind: "download",
        signal: controller.signal,
      });
    } catch {
      throw new AuthError(502, "upstream_unavailable");
    }
    if (!upstream.ok || !upstream.body) {
      throw new AuthError(upstream.status === 404 ? 404 : 502, "upstream_error");
    }
    const contentType = String(upstream.headers.get("content-type") || "");
    if (contentType && !/^(video\/|audio\/|application\/octet-stream)/i.test(contentType)) {
      throw new AuthError(502, "unsupported_media_type");
    }
    const declared = Number(upstream.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MPT_MAX_BYTES) {
      throw new AuthError(502, "media_too_large");
    }

    const pass = {};
    for (const name of [
      "content-type",
      "content-length",
      "content-range",
      "accept-ranges",
      "etag",
      "last-modified",
    ]) {
      const value = upstream.headers.get(name);
      if (value) pass[name] = value;
    }
    res.writeHead(upstream.status, {
      ...pass,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });

    let sent = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        sent += chunk.length;
        if (sent > MPT_MAX_BYTES) return callback(new Error("media_too_large"));
        callback(null, chunk);
      },
    });
    const source = Readable.fromWeb(upstream.body);
    source.on("error", () => res.destroy());
    limiter.on("error", () => res.destroy());
    source.pipe(limiter).pipe(res);
    return { __stream: true };
  },
);

// Tutoriais locais: upload de MP4, pipeline em background e prévia autenticada com Range.
route("POST", "/api/tutorials", "media:generate", async ({ form, principal }) => {
  const adminId = me(principal);
  const file = form?.get?.("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new AuthError(400, "file_required");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const job = saveTutorialUpload(adminId, {
    buffer,
    name: file.name,
    type: file.type,
  });
  startTutorialPipeline(adminId, job.id);
  return { tutorial: job };
});

route("GET", "/api/tutorials", "media:read", ({ principal }) => ({
  tutorials: listTutorialJobs(me(principal)),
}));

route("GET", "/api/tutorials/:id", "media:read", ({ params, principal }) => {
  const tutorial = getTutorialJob(me(principal), params.id);
  if (!tutorial) throw new AuthError(404, "not_found");
  return { tutorial };
});

route("GET", "/api/tutorials/:id/transcript", "media:read", ({ params, principal }) => {
  const tutorial = getTutorialJob(me(principal), params.id);
  if (!tutorial) throw new AuthError(404, "not_found");
  return { segments: tutorial.transcript, package: tutorial.package, engine: tutorial.engine };
});

route("GET", "/api/tutorials/:id/video", "media:read", ({ params, principal, req, res }) => {
  const file = tutorialSourceFile(me(principal), params.id);
  if (!file) throw new AuthError(404, "not_found");
  const size = file.size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = String(req.headers.range || "");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      res.end();
      return { __stream: true };
    }
    if (match[1] === "") {
      start = Math.max(0, size - Number(match[2] || 0));
    } else {
      start = Number(match[1]);
      if (match[2]) end = Math.min(size - 1, Number(match[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      res.end();
      return { __stream: true };
    }
    status = 206;
  }
  res.writeHead(status, {
    "content-type": "video/mp4",
    "content-length": String(end - start + 1),
    "accept-ranges": "bytes",
    ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  createReadStream(file.path, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
  return { __stream: true };
});

route("GET", "/api/tutorials/:id/thumbnail", "media:read", ({ params, principal, res }) => {
  const file = tutorialThumbnailFile(me(principal), params.id);
  if (!file) throw new AuthError(404, "not_found");
  res.writeHead(200, {
    "content-type": "image/jpeg",
    "content-length": String(file.size),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  createReadStream(file.path)
    .on("error", () => res.destroy())
    .pipe(res);
  return { __stream: true };
});
// ---------------------------------------------------------------------------
// Estúdio de imagem (local) e publicação social com D9.
// ---------------------------------------------------------------------------
const studioErr = (e) => (e instanceof StudioError ? new AuthError(e.status, e.code) : e);
const socialErr = (e) => (e instanceof SocialError ? new AuthError(e.status, e.code) : e);

/** Serve arquivo local com Range (vídeos precisam de seek; o provedor pode pedir ranges). */
function streamLocalMedia(req, res, file, { cacheControl = "private, no-store" } = {}) {
  const origin = req.headers.origin;
  // Sem CORS o painel em outra porta/origem (dev :8080 → API :7777) não consegue
  // reproduzir imagem/vídeo: o fetch autenticado é bloqueado pelo navegador.
  const cors =
    origin && trusted(origin)
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
          "access-control-expose-headers": "content-range, accept-ranges, content-length",
          vary: "origin",
        }
      : {};
  const size = file.size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = String(req.headers.range || "");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { ...cors, "content-range": `bytes */${size}` });
      res.end();
      return;
    }
    if (match[1] === "") start = Math.max(0, size - Number(match[2] || 0));
    else {
      start = Number(match[1]);
      if (match[2]) end = Math.min(size - 1, Number(match[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.writeHead(416, { ...cors, "content-range": `bytes */${size}` });
      res.end();
      return;
    }
    status = 206;
  }
  const isDownload =
    req.url && (req.url.includes("download=1") || req.url.includes("download=true"));
  const disposition = isDownload
    ? {
        "content-disposition": `attachment; filename="${encodeURIComponent(file.name || "asset")}"`,
      }
    : {};
  res.writeHead(status, {
    ...cors,
    ...disposition,
    "content-type": file.mime || "application/octet-stream",
    "content-length": String(end - start + 1),
    "accept-ranges": "bytes",
    ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  createReadStream(file.path, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
}

route("GET", "/api/studio/status", "media:read", () => ({ studio: studioStatus() }));
route("GET", "/api/studio/jobs", "media:read", ({ principal }) => ({
  jobs: listStudioJobs(me(principal)),
}));
route("POST", "/api/studio/jobs", "media:generate", ({ principal, body }) => {
  const adminId = me(principal);
  try {
    const job = createStudioJob(adminId, body || {});
    startStudioJob(adminId, job.id);
    return { job };
  } catch (e) {
    throw studioErr(e);
  }
});
route("GET", "/api/studio/jobs/:id", "media:read", ({ params, principal }) => {
  const job = getStudioJob(me(principal), params.id);
  if (!job) notFound();
  return { job };
});
route("POST", "/api/studio/jobs/:id/cancel", "media:generate", ({ params, principal }) => {
  const job = cancelStudioJob(me(principal), params.id);
  if (!job) notFound();
  return { job };
});
route("GET", "/api/studio/assets", "media:read", ({ principal }) => ({
  assets: listStudioAssets(me(principal)),
}));
route("POST", "/api/studio/assets", "media:generate", async ({ principal, body, form }) => {
  const adminId = me(principal);
  try {
    if (form) {
      const file = form.get("file");
      if (!file || typeof file === "string") throw new AuthError(400, "file_required");
      return {
        asset: await saveStudioUpload(adminId, {
          originalName: String(form.get("name") || file.name || ""),
          mime: String(form.get("mime") || file.type || ""),
          buffer: Buffer.from(await file.arrayBuffer()),
        }),
      };
    }
    const content = String(body?.content ?? "");
    if (!/^[A-Za-z0-9+/=\s]+$/.test(content) || content.length === 0)
      throw new AuthError(400, "content_invalid");
    return {
      asset: await saveStudioUpload(adminId, {
        originalName: String(body?.name ?? ""),
        mime: String(body?.mime || ""),
        buffer: Buffer.from(content, "base64"),
      }),
    };
  } catch (e) {
    throw studioErr(e);
  }
});
route("GET", "/api/studio/assets/:id", "media:read", ({ params, principal, req, res }) => {
  const file = studioAssetFile(me(principal), params.id);
  if (!file) notFound();
  streamLocalMedia(req, res, file);
  return { __stream: true };
});
route("DELETE", "/api/studio/assets/:id", "media:generate", ({ params, principal }) => {
  const ok = deleteStudioAsset(me(principal), params.id);
  if (!ok) notFound();
  return { ok: true, id: params.id };
});
route("DELETE", "/api/studio/jobs/:id", "media:generate", ({ params, principal }) => {
  const ok = deleteStudioJob(me(principal), params.id);
  if (!ok) notFound();
  return { ok: true, id: params.id };
});
route("POST", "/api/studio/jobs/clear-failed", "media:generate", ({ principal }) => {
  return clearFailedStudioJobs(me(principal));
});

// ---------------------------------------------------------------------------
// Estúdio de vídeo (WanGP local, opcional). Sem worker o provedor fica desligado.
// ---------------------------------------------------------------------------
const videoErr = (e) => (e instanceof VideoError ? new AuthError(e.status, e.code) : e);

route("GET", "/api/studio/video/status", "media:read", async () => ({
  video: await videoStatus(),
}));
route("GET", "/api/studio/video/jobs", "media:read", ({ principal }) => ({
  jobs: listVideoJobs(me(principal)),
}));
route("POST", "/api/studio/video/jobs", "media:generate", async ({ principal, body }) => {
  const adminId = me(principal);
  try {
    const job = await createVideoJob(adminId, body || {});
    if (job.status === "queued" || job.status === "running") startVideoJob(adminId, job.id);
    return { job };
  } catch (e) {
    throw videoErr(e);
  }
});
route("GET", "/api/studio/video/jobs/:id", "media:read", ({ params, principal }) => {
  const job = getVideoJob(me(principal), params.id);
  if (!job) notFound();
  return { job };
});
route("POST", "/api/studio/video/jobs/:id/cancel", "media:generate", ({ params, principal }) => {
  const job = cancelVideoJob(me(principal), params.id);
  if (!job) notFound();
  return { job };
});
route("POST", "/api/studio/video/jobs/:id/retry", "media:generate", ({ params, principal }) => {
  try {
    const job = retryVideoJob(me(principal), params.id);
    if (!job) notFound();
    return { job };
  } catch (e) {
    throw videoErr(e);
  }
});
route("DELETE", "/api/studio/video/jobs/:id", "media:generate", ({ params, principal }) => {
  const ok = deleteVideoJob(me(principal), params.id);
  if (!ok) notFound();
  return { ok: true, id: params.id };
});
route("POST", "/api/studio/video/jobs/clear-failed", "media:generate", ({ principal }) => {
  return clearFailedVideoJobs(me(principal));
});
route(
  "POST",
  "/api/studio/assets/:id/trim",
  "media:generate",
  async ({ params, principal, body }) => {
    try {
      return await trimStudioAsset(me(principal), params.id, body || {});
    } catch (e) {
      throw videoErr(e);
    }
  },
);

// Agent Reach: rotas da API unificada multi-canal (zero-fee)
route("GET", "/api/reach/channels", "session", async () => {
  const { REACH_CHANNELS } = await import("./reach.js");
  return { channels: REACH_CHANNELS };
});

route("GET", "/api/reach/doctor", "session", async () => {
  const { reachDoctor } = await import("./reach.js");
  return await reachDoctor();
});

route("POST", "/api/reach/query", "web", async ({ body }) => {
  const channel = String(body?.channel || "web").toLowerCase();
  const query = String(body?.query || "");
  const limit = Number(body?.limit) || 5;
  const url = String(body?.url || "");
  const {
    reachRead,
    youtubeChannel,
    githubChannel,
    redditChannel,
    v2exChannel,
    bilibiliChannel,
    xueqiuChannel,
    webChannel,
  } = await import("./reach.js");

  if (url) {
    return await reachRead(url);
  }

  switch (channel) {
    case "youtube":
      return await youtubeChannel.search(query, { limit });
    case "github":
      return await githubChannel.search(query, { limit });
    case "reddit":
      return await redditChannel.search(query, { limit });
    case "v2ex":
      return await v2exChannel.hot();
    case "bilibili":
      return await bilibiliChannel.info(query);
    case "xueqiu":
      return await xueqiuChannel.quote(query);
    case "web":
    default:
      return await webChannel.search(query, { limit });
  }
});

// Lemo-Opuscar: cinema em código determinístico
route("GET", "/api/opuscar/styles", "media:read", async () => {
  const { listOpuscarStyles } = await import("./video/opuscar.js");
  return { styles: listOpuscarStyles() };
});

route("GET", "/api/opuscar/jobs", "media:read", async ({ principal }) => {
  const { listOpuscarJobs } = await import("./video/opuscar.js");
  return { jobs: listOpuscarJobs(me(principal)) };
});

route("GET", "/api/opuscar/jobs/:id", "media:read", async ({ params, principal }) => {
  const { getOpuscarJob } = await import("./video/opuscar.js");
  const job = getOpuscarJob(params.id, me(principal));
  if (!job) notFound();
  return { job };
});

route("POST", "/api/opuscar/render", "media:generate", async ({ principal, body }) => {
  const { createOpuscarFilm } = await import("./video/opuscar.js");
  const adminId = me(principal);
  const job = await createOpuscarFilm({
    qmap: body?.qmap,
    code: body?.code,
    adminId,
  });
  return { job };
});

// OpenMontage: direção de vídeo programática orientada a componentes Remotion
route("GET", "/api/montage/pipelines", "media:read", async () => {
  const { listMontagePipelines } = await import("./montage.js");
  return { pipelines: listMontagePipelines() };
});

route("POST", "/api/montage/timeline", "media:generate", async ({ body }) => {
  const { generateMontageTimeline, validateMontageTimeline } = await import("./montage.js");
  if (body?.topic) {
    const timeline = generateMontageTimeline({
      topic: body.topic,
      pipelineId: body.pipelineId,
      durationSeconds: body.durationSeconds,
    });
    return { timeline };
  }
  if (body?.timeline) {
    const validated = validateMontageTimeline(body.timeline);
    return { timeline: validated };
  }
  throw new AuthError(400, "topic_or_timeline_required");
});

route("GET", "/api/montage/jobs", "media:read", async ({ principal }) => {
  const { listMontageJobs } = await import("./montage.js");
  return { jobs: listMontageJobs(me(principal)) };
});

route("GET", "/api/montage/jobs/:id", "media:read", async ({ params, principal }) => {
  const { getMontageJob } = await import("./montage.js");
  const job = getMontageJob(me(principal), params.id);
  if (!job) notFound();
  return { job };
});

route("POST", "/api/montage/render", "media:generate", async ({ principal, body }) => {
  const { createMontageRenderJob } = await import("./montage.js");
  const adminId = me(principal);
  const job = await createMontageRenderJob({
    timeline: body?.timeline,
    pipelineId: body?.pipelineId,
    title: body?.title,
    adminId,
  });
  return { job };
});

// MoneyPrinterTurbo: automação estruturada de vídeo e receita passiva
route("POST", "/api/money/command", "media:generate", async ({ principal, body }) => {
  const { dispatchMoneyPrinterCommand } = await import("./moneyprinter.js");
  const adminId = me(principal);
  const result = await dispatchMoneyPrinterCommand({
    command: body?.command,
    params: body?.params || {},
    adminId,
  });
  return result;
});

route("GET", "/api/money/status/:id", "media:read", async ({ params, principal }) => {
  const { getMoneyPrinterTask } = await import("./moneyprinter.js");
  const task = getMoneyPrinterTask(me(principal), params.id);
  if (!task) notFound();
  return { task };
});

route("GET", "/api/money/artifacts", "media:read", async ({ principal }) => {
  const { listMoneyPrinterTasks } = await import("./moneyprinter.js");
  return { artifacts: listMoneyPrinterTasks(me(principal)) };
});

route("GET", "/api/money/health", "media:read", async () => {
  const { MPT_SERVICE_URL } = await import("./moneyprinter.js");
  try {
    const res = await fetch(`${MPT_SERVICE_URL}/ping`, { signal: AbortSignal.timeout(2000) });
    return { ok: true, workerOnline: res.ok, endpoint: MPT_SERVICE_URL };
  } catch {
    return {
      ok: true,
      workerOnline: false,
      endpoint: MPT_SERVICE_URL,
      fallback: "deterministic_local_mock",
    };
  }
});

route("GET", "/api/social/catalog", "media:read", ({ principal }) => ({
  providers: listSocialCatalog(me(principal)),
}));
route("GET", "/api/social/posts", "media:read", ({ principal }) => ({
  posts: listSocialPosts(me(principal)),
}));
route("POST", "/api/social/posts", "media:generate", ({ principal, body }) => {
  try {
    return { post: createSocialPost(me(principal), body || {}) };
  } catch (e) {
    throw socialErr(e);
  }
});
route("GET", "/api/social/posts/:id", "media:read", ({ params, principal }) => {
  const post = getSocialPost(me(principal), params.id);
  if (!post) notFound();
  return { post };
});
route("POST", "/api/social/posts/:id/update", "media:generate", ({ params, principal, body }) => {
  try {
    const post = updateSocialPost(me(principal), params.id, body || {});
    if (!post) notFound();
    return { post };
  } catch (e) {
    throw socialErr(e);
  }
});
route("DELETE", "/api/social/posts/:id", "media:generate", ({ params, principal }) => {
  try {
    if (!deleteSocialPost(me(principal), params.id)) notFound();
    return { ok: true };
  } catch (e) {
    throw socialErr(e);
  }
});
// Só ENFILEIRA aprovação humana: o executor comum (callTool) aplica escopo e D9.
route("POST", "/api/social/posts/:id/publish", "media:publish", async ({ params, principal }) => {
  const message = await callTool(
    "social_publish",
    { post_id: params.id },
    { principal, autonomy: "confirm", pending: [] },
  );
  return { message };
});
route("POST", "/api/social/posts/:id/metrics", "media:read", async ({ params, principal }) => {
  try {
    return { metrics: await refreshSocialMetrics(me(principal), params.id) };
  } catch (e) {
    throw socialErr(e);
  }
});
// URL pública efêmera e assinada (o Instagram precisa baixar a mídia). O token é a
// autenticação: HMAC do master key local, validade de 15 min e um único post.
route("GET", "/api/social/media/:token", "public", ({ params, req, res }) => {
  const verified = verifySocialMediaToken(params.token);
  if (!verified) notFound();
  streamLocalMedia(req, res, verified.file, { cacheControl: "no-store" });
  return { __stream: true };
});

// ============================================================
// Engineering Lab (JARVIS-Engenharia) — Phase 1
// Access: "engineering:read" | "engineering:write" | "engineering:run"
// Revalidação em callTool por ownership table (principal_admin_id)
// ============================================================

// Projects
route("POST", "/api/engineering/projects", "engineering:write", async ({ principal, body }) => {
  const adminId = me(principal);
  const { name, repo_path, repo_type = "git", default_branch = "main" } = body || {};
  if (!name || !repo_path) throw new AuthError(400, "name_and_repo_path_required");
  const project = await createEngineeringProject(adminId, {
    name,
    repo_path,
    repo_type,
    default_branch,
  });
  return { project };
});
route("GET", "/api/engineering/projects", "engineering:read", ({ principal }) => ({
  projects: listEngineeringProjects(me(principal)),
}));
route("GET", "/api/engineering/projects/:id", "engineering:read", ({ params, principal }) => {
  const project = getEngineeringProject(me(principal), params.id);
  if (!project) notFound();
  return { project };
});
route("DELETE", "/api/engineering/projects/:id", "engineering:write", ({ params, principal }) => {
  const ok = deleteEngineeringProject(me(principal), params.id);
  if (!ok) notFound();
  return { ok: true };
});

// Investigations
route(
  "POST",
  "/api/engineering/investigations",
  "engineering:write",
  async ({ principal, body }) => {
    const adminId = me(principal);
    const { project_id, type, target, engine_version, config_json = {} } = body || {};
    if (!project_id || !type || !target || !engine_version)
      throw new AuthError(400, "missing_fields");
    const investigation = await createInvestigation(adminId, {
      project_id,
      type,
      target,
      engine_version,
      config_json,
    });
    return { investigation };
  },
);
route("GET", "/api/engineering/investigations", "engineering:read", ({ principal, query }) => ({
  investigations: listInvestigations(me(principal), query?.project_id),
}));
route("GET", "/api/engineering/investigations/:id", "engineering:read", ({ params, principal }) => {
  const inv = getInvestigation(me(principal), params.id);
  if (!inv) notFound();
  return { investigation: inv };
});
route(
  "POST",
  "/api/engineering/investigations/:id/cancel",
  "engineering:write",
  ({ params, principal }) => {
    const ok = cancelInvestigation(me(principal), params.id);
    if (!ok) notFound();
    return { ok: true };
  },
);

// REA Investigation Runner
route(
  "POST",
  "/api/engineering/investigations/:id/run",
  "engineering:run",
  async ({ params, principal }) => {
    const adminId = me(principal);
    const result = await runInvestigation(adminId, params.id);
    if (!result.success) {
      throw new AuthError(400, result.error || "run_failed");
    }
    return result;
  },
);
// Evidence
route("GET", "/api/engineering/evidence/:id", "engineering:read", ({ params, principal }) => {
  const ev = getEvidence(me(principal), params.id);
  if (!ev) notFound();
  return { evidence: ev };
});
route("GET", "/api/engineering/evidence", "engineering:read", ({ principal, query }) => ({
  evidence: listEvidenceByInvestigation(me(principal), query?.investigation_id),
}));

// Learnings
route("POST", "/api/engineering/learnings", "engineering:write", async ({ principal, body }) => {
  const adminId = me(principal);
  const {
    project_id,
    repo_path,
    revision,
    scope,
    title,
    body_md,
    symbols_json = "[]",
    provenance = "human",
  } = body || {};
  if (!title || !body_md || !scope) throw new AuthError(400, "title_body_scope_required");
  const learning = await createLearning(adminId, {
    project_id,
    repo_path,
    revision,
    scope,
    title,
    body_md,
    symbols_json,
    provenance,
  });
  return { learning };
});
route("GET", "/api/engineering/learnings", "engineering:read", ({ principal, query }) => ({
  learnings: listLearnings(me(principal), query?.project_id, query?.scope),
}));
route("GET", "/api/engineering/learnings/:id", "engineering:read", ({ params, principal }) => {
  const l = getLearning(me(principal), params.id);
  if (!l) notFound();
  return { learning: l };
});
route(
  "POST",
  "/api/engineering/learnings/:id/promote",
  "engineering:write",
  ({ params, principal, body }) => {
    const adminId = me(principal);
    const ok = promoteLearning(adminId, params.id, body?.promote_to_repo === true);
    if (!ok) notFound();
    return { ok: true };
  },
);

// Decisions
route("POST", "/api/engineering/decisions", "engineering:write", async ({ principal, body }) => {
  const adminId = me(principal);
  const { project_id, learning_id, title, body_md, type, evidence_ids_json = "[]" } = body || {};
  if (!title || !body_md || !type) throw new AuthError(400, "title_body_type_required");
  const decision = await createDecision(adminId, {
    project_id,
    learning_id,
    title,
    body_md,
    type,
    evidence_ids_json,
  });
  return { decision };
});
route("GET", "/api/engineering/decisions", "engineering:read", ({ principal, query }) => ({
  decisions: listDecisions(me(principal), query?.project_id),
}));
route("GET", "/api/engineering/decisions/:id", "engineering:read", ({ params, principal }) => {
  const d = getDecision(me(principal), params.id);
  if (!d) notFound();
  return { decision: d };
});
route(
  "POST",
  "/api/engineering/decisions/:id/approve",
  "engineering:write",
  ({ params, principal }) => {
    const adminId = me(principal);
    const ok = approveDecision(adminId, params.id);
    if (!ok) notFound();
    const decision = getDecision(adminId, params.id);
    return { ok: true, decision };
  },
);

route("POST", "/api/auth/setup", "public", ({ body }) => auth.setupFirstAdmin(body));
route("POST", "/api/auth/login", "public", ({ body, req, res }) => {
  const r = auth.login({
    username: body.username,
    password: body.password,
    ip: req.socket.remoteAddress,
    userAgent: req.headers["user-agent"],
    previousSid: readCookie(req),
  });
  res.setCookie = cookieHeader(r.sid, 12 * 3600, req);
  return { admin: r.admin, csrf: r.csrf };
});
// OAuth callback is public only because providers redirect the browser here. Its high-entropy,
// single-use state is bound to the initiating admin and expires after ten minutes.
route("GET", "/api/oauth/callback", "public", async ({ query }) => {
  try {
    if (query.get("error")) throw new OAuthError(400, "oauth_denied");
    await completeOAuth({ state: query.get("state"), code: query.get("code") });
    return { __redirect: "/configuracoes?oauth=connected" };
  } catch {
    return { __redirect: "/configuracoes?oauth=failed" };
  }
});

// Session (human admin)
route("GET", "/api/auth/me", "session", ({ principal }) => ({
  admin: { id: principal.adminId, username: principal.username },
  csrf: principal.csrf,
}));
route("POST", "/api/auth/logout", "session", ({ req, res }) => {
  auth.revokeSession(readCookie(req));
  res.setCookie = cookieHeader("", 0, req);
  return { ok: true };
});
route("GET", "/api/auth/admins", "session", () => auth.listAdmins());
route("POST", "/api/auth/admins", "session", ({ principal, body }) =>
  auth.createAdmin(principal, body),
);
route("DELETE", "/api/auth/admins/:id", "session", ({ principal, params }) =>
  auth.removeAdmin(principal, params.id),
);
route("GET", "/api/auth/sessions", "session", ({ principal }) =>
  auth.listSessions(principal.adminId),
);
route("DELETE", "/api/auth/sessions/:id", "session", ({ principal, params }) =>
  auth.revokeSessionById(principal.adminId, params.id),
);
route("GET", "/api/auth/tokens", "session", () => auth.listServiceTokens());
route("POST", "/api/auth/tokens", "session", ({ principal, body }) => {
  // Emitir credencial de longa duração pela API exige reautenticação recente (D_REC-3):
  // uma sessão deixada aberta não basta para criar um token que sobrevive ao logout.
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  return auth.createServiceToken(principal, body);
});
route("DELETE", "/api/auth/tokens/:id", "session", ({ principal, params }) =>
  auth.revokeServiceToken(principal, params.id),
);
// Fase G: troca da PRÓPRIA senha (sessão humana + CSRF; encerra as outras sessões deste admin).
route("POST", "/api/auth/password", "session", ({ body, principal }) =>
  auth.changePassword(principal, body),
);
route("GET", "/api/oauth/connections", "session", ({ principal }) =>
  listOAuthConnections(principal.adminId),
);
route("POST", "/api/oauth/:provider/start", "session", ({ principal, params, body }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  return beginOAuth(principal.adminId, params.provider, { includeSend: !!body.includeSend });
});
route("POST", "/api/oauth/:provider/disconnect", "session", ({ principal, params, body }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  if (body.confirm !== "DESCONECTAR") throw new AuthError(400, "confirmation_required");
  if (!disconnectOAuth(principal.adminId, params.provider)) notFound();
  return { ok: true };
});
route("POST", "/api/approvals/:id", "session", async ({ params, body, principal }) => {
  if (!owns(principal?.adminId, "approval", params.id)) throw new AuthError(404, "not_found");
  const adminId = me(principal);
  const approve = !!body.approve;

  // Resolve the approval (runs reaAnalyzeApproved for rea_analyze)
  const result = await resolveApproval(params.id, !!body.approve, principal, {
    confirmWrite: body.confirmWrite === true,
    fingerprint: typeof body.fingerprint === "string" ? body.fingerprint : null,
  });

  // If REA analysis was approved and succeeded, finalize the Engineering investigation
  if (approve && result.reaEvidence) {
    const actionRow = db
      .prepare("SELECT action FROM approval_actions WHERE approval_id = ?")
      .get(params.id);
    if (actionRow?.action) {
      try {
        const action = JSON.parse(actionRow.action);
        // Apenas aprovações originadas pelo fluxo Engineering carregam investigationId.
        // O `/rea` avulso continua independente e não passa por finalização de investigação.
        if (action.kind === "rea_analyze" && action.investigationId) {
          const finalizeResult = await finalizeReaInvestigation(
            adminId,
            action,
            result.reaEvidence,
          );
          if (!finalizeResult.success) {
            // Finalization failed - investigation remains in failed state
            console.error("finalizeReaInvestigation failed:", finalizeResult.error);
          }
        }
      } catch (e) {
        console.error("finalizeReaInvestigation error:", e);
      }
    }
  }

  return result;
});
route("DELETE", "/api/approvals/:id", "session", ({ params, principal }) =>
  hideDeniedApproval(db, audit, params.id, principal),
);
// Cancelamento seguro de aprovação em execução: rota session com CSRF (o dispatcher já exige
// X-Jarvis-CSRF em MUTATING para sessões cookie). Ownership + só estados em execução.
route("POST", "/api/approvals/:id/cancel", "session", async ({ params, principal }) =>
  cancelApproval(params.id, principal),
);
const pendingBrowserAction = (id) => {
  const row = db.prepare("SELECT status FROM approvals WHERE id = ?").get(id);
  if (!row || row.status !== "pending") notFound();
  const stored = db.prepare("SELECT action FROM approval_actions WHERE approval_id = ?").get(id);
  if (!stored) notFound();
  let action;
  try {
    action = JSON.parse(stored.action);
  } catch {
    notFound();
  }
  if (action?.kind !== "browser_action") notFound();
  return action;
};
route("GET", "/api/approvals/:id/review", "session", ({ params, principal }) => {
  if (!owns(principal?.adminId, "approval", params.id)) notFound();
  return { review: browserActionReview(pendingBrowserAction(params.id)) };
});
route("POST", "/api/approvals/:id/reveal", "session", ({ params, principal }) => {
  if (!owns(principal?.adminId, "approval", params.id)) notFound();
  if (!isVerifiedAdmin(principal) || !auth.hasRecentReauth(principal))
    throw new AuthError(403, "reauth_required");
  return { review: browserActionReview(pendingBrowserAction(params.id), { reveal: true }) };
});
// Evidência por execução (P0): mesmo portão de posse da aprovação — foreign/legacy/unknown → 404.
// Só metadados técnicos (estado, código de saída, verificação); nunca conteúdo privado.
route("GET", "/api/approvals/:id/evidence", "session", ({ params, principal }) => {
  if (!owns(principal?.adminId, "approval", params.id)) throw new AuthError(404, "not_found");
  return { approvalId: params.id, evidence: listEvidence(params.id) };
});
// Painel (P0.1): listagens owner-scoped — só metadados (nunca output/conteúdo). Sem sessão → 401.
route("GET", "/api/approvals", "session", ({ principal }) => ({
  approvals: listApprovals(me(principal)),
}));
route("GET", "/api/executions", "session", ({ principal }) => ({
  executions: listExecutions(me(principal)),
}));

// P0.2 — Foco da sessão: objetivo/resumo/decisões EDITÁVEIS e persistidos por dono (migração
// v11). Sempre pelo admin da sessão — sem leitura cruzada e sem conteúdo na auditoria. Pendências
// e "próximo passo" NÃO entram aqui: o painel deriva-os de aprovações/execuções reais.
route("GET", "/api/session-focus", "session", ({ principal }) => getSessionFocus(me(principal)));
route("PUT", "/api/session-focus", "session", ({ body, principal }) =>
  updateSessionFocus(me(principal), body),
);
// Audit is append-only and has no owner column. The detail JSON carries the admin identity in
// different fields depending on the event (admin/adminId/by/owner/fromAdmin/toAdmin). The route
// filters by the authenticated principal's adminId; unowned/global events stay invisible to
// personal queries instead of leaking across administrators.
const AUDIT_OWNER_FIELDS = ["admin", "adminId", "by", "owner", "fromAdmin", "toAdmin"];
route("GET", "/api/audit", "audit:read", ({ principal }) => {
  const adminId = principal?.adminId;
  if (!adminId) return [];
  const owned = AUDIT_OWNER_FIELDS.map((field) => `json_extract(detail, '$.${field}') = ?`).join(
    " OR ",
  );
  return db
    .prepare(
      `SELECT id, at, kind, detail FROM audit
       WHERE json_valid(detail) AND (${owned})
       ORDER BY id DESC LIMIT 200`,
    )
    .all(...AUDIT_OWNER_FIELDS.map(() => adminId));
});

// ---------- Phase 2: every resource is scoped to principal.adminId (no owner → invisible) ----------
const me = (p) => p?.adminId || null;

const VIDEO_USAGE =
  "Uso: /video <tema> [:: roteiro] · /video status <task_id> · /video baixar <task_id> [índice]";

/** Comando /video: caminho determinístico chat → ferramenta, sem depender de tool-calling do LLM. */
async function runVideoCommand(cmd, principal) {
  if (!cmd || cmd.action === "help") {
    return { reply: VIDEO_USAGE, reasoning: "", tools: [], pending: [] };
  }
  const ctx = { autonomy: "confirm", pending: [], principal, correlation: uid() };
  let name = "";
  let input = {};
  if (cmd.action === "generate") {
    if (!cmd.topic) return { reply: VIDEO_USAGE, reasoning: "", tools: [], pending: [] };
    name = "moneyprinter_generate";
    input = { topic: cmd.topic, video_script: cmd.script || "" };
  } else if (cmd.action === "status") {
    name = "moneyprinter_status";
    input = { task_id: cmd.taskId };
  } else if (cmd.action === "download") {
    name = "moneyprinter_download";
    input = { task_id: cmd.taskId, file_index: cmd.fileIndex || 0 };
  } else {
    return { reply: VIDEO_USAGE, reasoning: "", tools: [], pending: [] };
  }
  const output = await callTool(name, input, ctx);
  return {
    reply: output,
    reasoning: "",
    tools: [{ name, input, output }],
    pending: ctx.pending,
  };
}

const TUTORIAL_USAGE =
  "Uso: /tutorial <arquivo.mp4 já presente em data/tutorials/inbox> · /tutorial status <id>";

/** /tutorial: cria/consulta o pacote local sem depender do LLM. */
function runTutorialCommand(cmd, principal) {
  const adminId = me(principal);
  if (!cmd || cmd.action === "help" || cmd.action === "invalid") {
    return { reply: TUTORIAL_USAGE, reasoning: "", tools: [], pending: [] };
  }
  if (cmd.action === "status" && !can(principal, "media:read")) {
    return {
      reply: 'Permissão negada: falta o escopo "media:read".',
      reasoning: "",
      tools: [],
      pending: [],
    };
  }
  if (cmd.action === "create" && !can(principal, "media:generate")) {
    return {
      reply: 'Permissão negada: falta o escopo "media:generate".',
      reasoning: "",
      tools: [],
      pending: [],
    };
  }
  if (cmd.action === "status") {
    const job = getTutorialJob(adminId, cmd.id);
    if (!job) {
      return {
        reply: "Tutorial não encontrado para este administrador.",
        reasoning: "",
        tools: [],
        pending: [],
      };
    }
    const detail = [
      `Tutorial ${job.id}: ${job.status}`,
      job.package?.title ? `Título: ${job.package.title}` : null,
      job.package?.chapters ? `Capítulos: ${job.package.chapters.length}` : null,
      job.engine?.transcript ? `Transcrição: ${job.engine.transcript}` : null,
      job.error ? `Erro: ${job.error}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    return { reply: detail, reasoning: "", tools: [], pending: [] };
  }

  const name = String(cmd.name || "");
  if (!/^[\w.\- ]+\.mp4$/i.test(name) || name.includes("..")) {
    return { reply: TUTORIAL_USAGE, reasoning: "", tools: [], pending: [] };
  }
  const inbox = resolve(tutorialInbox());
  const path = resolve(inbox, name);
  if (!path.startsWith(inbox + sep) || !existsSync(path)) {
    return {
      reply: `Arquivo não encontrado em data/tutorials/inbox: ${name}`,
      reasoning: "",
      tools: [],
      pending: [],
    };
  }
  if (statSync(path).size > TUTORIAL_MAX_UPLOAD_BYTES) {
    return {
      reply: `Arquivo excede o limite de ${TUTORIAL_MAX_UPLOAD_BYTES} bytes.`,
      reasoning: "",
      tools: [],
      pending: [],
    };
  }
  try {
    const job = saveTutorialUpload(adminId, {
      buffer: readFileSync(path),
      name,
      type: "video/mp4",
    });
    startTutorialPipeline(adminId, job.id);
    return {
      reply: `Tutorial criado: ${job.id}. Acompanhe com /tutorial status ${job.id}.`,
      reasoning: "",
      tools: [],
      pending: [],
    };
  } catch (e) {
    return {
      reply: `Erro ao criar tutorial: ${e.code || e.message}`,
      reasoning: "",
      tools: [],
      pending: [],
    };
  }
}
const notFound = () => {
  throw new AuthError(404, "not_found");
};

route("GET", "/api/settings", "settings:read", ({ principal }) => publicSettings(me(principal)));
route("PUT", "/api/settings", "settings:write", ({ body, principal }) =>
  updateSettings(body, { adminId: me(principal), allowGlobal: isVerifiedAdmin(principal) }),
);
// P0.2 — Proveniência efetiva: de onde CADA valor vem (padrão/pessoal/global/variável de
// ambiente). Caminhos e classes apenas; segredos aparecem só como `secret: true` e variáveis
// sensíveis apenas como "definida" — nenhum valor sai do servidor.
route("GET", "/api/settings/provenance", "settings:read", ({ principal }) =>
  settingsProvenance(me(principal)),
);
route("POST", "/api/providers/:id/test", "settings:write", ({ params, principal }) =>
  testProvider(params.id, me(principal)),
);

// Fase H — chat persistente: o painel envia UMA mensagem (+ conversa opcional) e o servidor
// persiste a troca e reconstrói o contexto a partir do banco. O formato legado `messages`
// (MCP/scripts) continua valendo, sem persistência, exatamente como antes.
route("POST", "/api/chat", "chat", async ({ body, principal }) => {
  const persist =
    body.conversationId !== undefined ||
    (body.message !== undefined && body.messages === undefined);
  if (persist) {
    if (can(principal, "bots:run"))
      triggerByText("voice", String(body.message || ""), me(principal));
    // Comando determinístico "/tutorial …": pacote local de tutorial sem depender do LLM.
    const tutorialCmd = tutorialSlashCommand(body.message);
    if (tutorialCmd) {
      return chatExchange(
        me(principal),
        {
          conversationId: body.conversationId ?? null,
          message: body.message,
          clientMsgId: body.clientMsgId,
          agentId: body.agentId,
        },
        async () => runTutorialCommand(tutorialCmd, principal),
      );
    }
    // Comando determinístico "/video …": gera/consulta/baixa sem depender do tool-calling do LLM.
    const videoCmd = videoSlashCommand(body.message);
    if (videoCmd) {
      return chatExchange(
        me(principal),
        {
          conversationId: body.conversationId ?? null,
          message: body.message,
          clientMsgId: body.clientMsgId,
          agentId: body.agentId,
        },
        async () => runVideoCommand(videoCmd, principal),
      );
    }
    // Comando determinístico "/rea <caminho>": enfileira a aprovação direto, sem LLM —
    // modelos locais pequenos não são confiáveis em tool-calling. Mesma regra de segurança:
    // aprovação humana, fingerprint e raízes reavaliadas na resolução.
    const reaCmd = reaSlashCommand(body.message);
    if (reaCmd) {
      return chatExchange(
        me(principal),
        {
          conversationId: body.conversationId ?? null,
          message: body.message,
          clientMsgId: body.clientMsgId,
          agentId: body.agentId,
        },
        async () => {
          const ctx = { autonomy: "confirm", pending: [], principal, correlation: uid() };
          const output = reaCmd.path
            ? await callTool("rea_analyze", { path: reaCmd.path }, ctx)
            : "Uso: /rea /caminho/absoluto/para/o/app — a raiz do alvo deve estar em data/rea/targets/ (ou nas raízes configuradas).";
          return {
            reply: output,
            reasoning: "",
            tools: [{ name: "rea_analyze", input: { path: reaCmd.path }, output }],
            pending: ctx.pending,
          };
        },
      );
    }
    return chatExchange(
      me(principal),
      {
        conversationId: body.conversationId ?? null,
        message: body.message,
        clientMsgId: body.clientMsgId,
        agentId: body.agentId,
      },
      async (args) => {
        // JEV Reflex (advisory, opt-in): classificação pré-resposta registrada em meta.reflex.
        // NUNCA altera o fluxo do cérebro; qualquer falha vira "fallback" e o chat segue igual.
        const reflex = await evaluateReflex(me(principal), String(body.message || ""));
        const harnessExtra = reflex?.harnessPromptBlock || "";
        const storedReflex = reflex
          ? Object.fromEntries(Object.entries(reflex).filter(([k]) => k !== "harnessPromptBlock"))
          : null;
        const r = body?.options?.conselho
          ? await runConselho({ ...args, principal })
          : await runAgent({
              ...args,
              autonomy: "confirm",
              principal,
              ...(harnessExtra ? { extraSystem: harnessExtra } : {}),
            });
        return storedReflex ? { ...r, reflex: storedReflex } : r;
      },
    );
  }
  // Formato legado `messages` (MCP/scripts): também aceita "/tutorial …", "/video …" e "/rea …".
  const lastMsg = body.messages?.at(-1)?.content || "";
  const legacyTutorial = tutorialSlashCommand(lastMsg);
  if (legacyTutorial) return runTutorialCommand(legacyTutorial, principal);
  const legacyVideo = videoSlashCommand(lastMsg);
  if (legacyVideo) return runVideoCommand(legacyVideo, principal);
  const legacyRea = reaSlashCommand(lastMsg);
  if (legacyRea) {
    const ctx = { autonomy: "confirm", pending: [], principal, correlation: uid() };
    const output = legacyRea.path
      ? await callTool("rea_analyze", { path: legacyRea.path }, ctx)
      : "Uso: /rea /caminho/absoluto/para/o/app — a raiz do alvo deve estar em data/rea/targets/ (ou nas raízes configuradas).";
    return {
      reply: output,
      reasoning: "",
      tools: [{ name: "rea_analyze", input: { path: legacyRea.path }, output }],
      pending: ctx.pending,
    };
  }
  const last = body.messages?.at(-1)?.content || "";
  if (can(principal, "bots:run")) triggerByText("voice", last, me(principal));
  return runAgent({
    agentId: body.agentId,
    messages: body.messages || [],
    autonomy: "confirm",
    principal,
  });
});

// Chat com streaming de progresso (NDJSON): mesmas regras de persistência/idempotência do
// /api/chat, com eventos ao vivo (reflex, steps/ferramentas) e um evento `final` com a troca
// completa após persistir. /api/chat intocado (fallback do cliente cobre qualquer falha).
// Erros ANTES do primeiro evento propagam o status HTTP correto (400/404/502) ao dispatcher.
route("POST", "/api/chat/stream", "chat", async ({ body, principal, req, res }) => {
  if (body.messages !== undefined) throw new AuthError(400, "stream_unsupported_legacy");
  let opened = false;
  const open = () => {
    if (opened) return;
    opened = true;
    res.writeHead(200, {
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
      // Firewall de buffer: proxies (nginx/Cloudflare) não segurar os eventos NDJSON.
      "x-accel-buffering": "no",
    });
  };
  const write = (obj) => {
    open();
    res.write(`${JSON.stringify(obj)}\n`);
  };
  try {
    const ax = await chatExchange(
      me(principal),
      {
        conversationId: body.conversationId ?? null,
        message: body.message,
        clientMsgId: body.clientMsgId,
        agentId: body.agentId,
      },
      async (args) => {
        const reflex = await evaluateReflex(me(principal), String(body.message || ""));
        const harnessExtra = reflex?.harnessPromptBlock || "";
        const storedReflex = reflex
          ? Object.fromEntries(Object.entries(reflex).filter(([k]) => k !== "harnessPromptBlock"))
          : null;
        if (storedReflex) write({ type: "reflex", reflex: storedReflex });
        const progressCb = (e) => {
          if (e.type === "tool_start") {
            write({ type: "tool_start", tool: e.tool, args: e.args ?? {} });
            return;
          }
          if (e.type === "tool_end") {
            write({
              type: "tool_end",
              tool: e.tool,
              args: e.args ?? {},
              durationMs: e.durationMs ?? 0,
              ok: Boolean(e.ok),
            });
            return;
          }
          write({ type: "progress", step: e.step, tool: e.type === "tool" ? e.name : undefined });
        };
        const deltaCb = (text) => {
          if (typeof text === "string" && text.length > 0) {
            write({ type: "delta", text });
          }
        };
        const r = body?.options?.conselho
          ? await runConselho({ ...args, principal, onProgress: progressCb, onDelta: deltaCb })
          : await runAgent({
              ...args,
              autonomy: "confirm",
              principal,
              onProgress: progressCb,
              onDelta: deltaCb,
              ...(harnessExtra ? { extraSystem: harnessExtra } : {}),
            });
        return storedReflex ? { ...r, reflex: storedReflex } : r;
      },
    );
    write({ type: "final", exchange: ax });
    res.end();
    return { __stream: true };
  } catch (e) {
    if (!opened) throw e; // validação/execução antes do stream: status HTTP correto
    write({
      type: "error",
      code: (e && typeof e.code === "string" && e.code) || "provider_error",
    });
    res.end();
    return { __stream: true };
  }
});

// ---------- Fase H: histórico de conversas (dono = admin_id; "não existe" e "não é sua" = 404) ----------
route("GET", "/api/conversations", "chat", ({ query, principal }) =>
  listConversations(me(principal), {
    limit: numParam(query.get("limit")),
    offset: numParam(query.get("offset")),
  }),
);
route("POST", "/api/conversations", "chat", ({ body, principal }) =>
  createConversation(me(principal), body?.title, body?.agentId ?? null),
);
route("GET", "/api/conversations/:id", "chat", ({ params, query, principal }) => {
  const c = getConversation(me(principal), params.id, { limit: numParam(query.get("limit")) });
  if (!c) notFound();
  return c;
});
route("DELETE", "/api/conversations/:id", "chat", ({ params, principal }) =>
  deleteConversation(me(principal), params.id),
);
route(
  "POST",
  "/api/conversations/:id/messages/:messageId/version",
  "chat",
  ({ params, body, principal }) =>
    switchAssistantMessageVersion(me(principal), {
      conversationId: params.id,
      messageId: params.messageId,
      versionId: body?.versionId,
    }),
);

const MEM_OWNED = `SELECT m.id, m.content, m.tags, m.created_at FROM memories m
  JOIN ownership o ON o.resource_type = 'memory' AND o.resource_id = m.id AND o.owner_admin_id = ?
  WHERE 1=1 ${visibleMemorySql("m", "o")} ORDER BY m.created_at DESC`;
route("GET", "/api/memories", "memories:read", async ({ query, principal }) =>
  query.get("q")
    ? (await recall(query.get("q"), 50, me(principal))).map(({ score: _s, ...m }) => m)
    : db.prepare(MEM_OWNED).all(me(principal)),
);
route("GET", "/api/memories/export", "memories:read", ({ principal }) => {
  const rows = db.prepare(MEM_OWNED).all(me(principal));
  audit("memory.exported", { admin: me(principal), count: rows.length });
  return { exportedAt: new Date().toISOString(), count: rows.length, memories: rows };
});
route("POST", "/api/memories", "memories:write", ({ body, principal }) =>
  remember(String(body.content || ""), body.tags, me(principal)),
);
route("PUT", "/api/memories/:id", "memories:write", async ({ params, body, principal }) => {
  if (!owns(me(principal), "memory", params.id)) notFound();
  const content = String(body.content || "").trim();
  if (!content) throw new AuthError(400, "memory_content_required");
  if (!(await updateMemory(params.id, content, body.tags, me(principal)))) notFound();
  audit("memory.updated", { admin: me(principal), id: params.id });
  return { ok: true };
});
route("DELETE", "/api/memories/:id", "memories:write", ({ params, principal }) => {
  if (!owns(me(principal), "memory", params.id)) notFound();
  tx(() => {
    db.prepare("DELETE FROM memories WHERE id=?").run(params.id);
    dropOwnership("memory", params.id);
  });
  audit("memory.deleted", { admin: me(principal), id: params.id });
  return { ok: true };
});
route("GET", "/api/memories/retention", "memories:read", ({ query, principal }) => {
  const adminId = me(principal);
  const days = Number(query.get("days") || memoryRetentionPolicy(adminId).retentionDays || 90);
  return { policy: memoryRetentionPolicy(adminId), preview: previewMemoryRetention(adminId, days) };
});
route("GET", "/api/memories/retention/quarantine", "memories:read", ({ principal }) =>
  listQuarantinedMemories(me(principal)),
);
route("PUT", "/api/memories/retention", "session", ({ body, principal }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  if (body?.enabled && body.confirm !== "ATIVAR_RETENCAO")
    throw new AuthError(400, "confirmation_required");
  try {
    return setMemoryRetentionPolicy(me(principal), body);
  } catch (e) {
    if (e.message === "invalid_retention_policy") throw new AuthError(400, e.message);
    throw e;
  }
});
route("POST", "/api/memories/:id/restore", "memories:write", ({ params, principal }) => {
  if (!restoreQuarantinedMemory(me(principal), params.id)) notFound();
  return { ok: true };
});

// ---------- documents (Phase 3: private local document store, TXT first) ----------
route("GET", "/api/documents", "documents:read", ({ principal }) => listDocuments(me(principal)));
route("GET", "/api/documents/search", "documents:read", async ({ query, principal }) =>
  searchDocuments(me(principal), query.get("q") || ""),
);
route("GET", "/api/documents/:id", "documents:read", ({ params, principal }) => {
  const d = getDocument(me(principal), params.id);
  if (!d) notFound();
  return {
    id: d.id,
    name: d.name,
    mime: d.mime,
    size: d.size,
    created_at: d.created_at,
    chunk_count: d.chunk_count ?? 0,
    rag_status: d.rag_status ?? "lexical",
    content: d.content_text,
  };
});
route("GET", "/api/documents/:id/chunks", "documents:read", ({ params, principal }) =>
  listDocumentChunks(me(principal), params.id),
);
route("POST", "/api/documents", "documents:write", async ({ body, form, principal }) => {
  const owner = me(principal);
  if (form) {
    const file = form.get("file");
    if (!file || typeof file === "string") throw new AuthError(400, "file_required");
    const buf = Buffer.from(await file.arrayBuffer());
    return saveDocument(owner, {
      name: String(form.get("name") || file.name || "documento.txt"),
      mime: String(form.get("mime") || file.type || "text/plain"),
      buffer: buf,
    });
  }
  const encoding = body?.encoding === "base64" ? "base64" : "utf8";
  return saveDocument(owner, {
    name: String(body.name ?? ""),
    mime: String(body.mime || "text/plain"),
    buffer: Buffer.from(String(body.content ?? ""), encoding),
  });
});
route("DELETE", "/api/documents/:id", "documents:write", ({ params, principal }) => {
  if (!deleteDocument(me(principal), params.id).ok) notFound();
  return { ok: true };
});
route("POST", "/api/documents/reindex-pending", "documents:write", async ({ principal }) => {
  return reindexPendingDocuments(me(principal));
});
route("POST", "/api/documents/:id/reindex", "documents:write", async ({ params, principal }) => {
  const r = await reindexDocument(me(principal), params.id);
  if (!r) notFound();
  return r;
});

// ---------- coleta web nativa (Crawl4AI) ----------
// Motor configurado apenas pelo operador em `integrations.crawl4ai` (global). O contrato da
// requisição é fechado no adaptador; nenhum script/hook/proxy/sessão crua chega ao motor.
route("GET", "/api/crawl/status", "web", ({ principal }) => {
  const cfg = crawlEngineConfig(me(principal));
  return {
    enabled: cfg.enabled,
    available: cfg.available,
    reasons: cfg.reasons,
    engineVersion: cfg.engineVersion,
    egressPolicy: cfg.egressPolicy || null,
    engineImage: cfg.engineImage || null,
    limits: { maxPages: 50, maxDepth: 5, maxBytes: 25_000_000, maxDurationMs: 300_000 },
  };
});
route("POST", "/api/crawl/runs", "web", ({ body, principal }) =>
  createCrawl(me(principal), body, { waitMs: 0 }),
);
route("GET", "/api/crawl/runs", "web", ({ query, principal }) =>
  listCrawls(me(principal), {
    limit: query.get("limit") ?? undefined,
    offset: query.get("offset") ?? undefined,
  }),
);
route("GET", "/api/crawl/runs/:id", "web", ({ params, principal }) => {
  const run = getCrawl(me(principal), params.id);
  if (!run) notFound();
  return run;
});
route("GET", "/api/crawl/runs/:id/pages", "web", ({ params, query, principal }) => {
  const items = listCrawlPages(me(principal), params.id, {
    limit: query.get("limit") ?? undefined,
    offset: query.get("offset") ?? undefined,
  });
  if (!items) notFound();
  return { items };
});
route("GET", "/api/crawl/runs/:id/artifacts", "web", ({ params, principal }) => {
  const items = listCrawlArtifacts(me(principal), params.id);
  if (!items) notFound();
  return { items };
});
route("GET", "/api/crawl/artifacts/:id", "web", ({ params, principal }) => {
  const artifact = readCrawlArtifact(me(principal), params.id);
  if (!artifact) notFound();
  const type = /^text\/|^application\/json/.test(artifact.mime)
    ? artifact.mime
    : "application/octet-stream";
  return { __raw: artifact.content, __type: type };
});
route("POST", "/api/crawl/runs/:id/cancel", "web", ({ params, principal }) =>
  cancelCrawl(me(principal), params.id),
);
route("POST", "/api/crawl/runs/:id/reconcile", "web", ({ params, principal }) =>
  reconcileCrawl(me(principal), params.id),
);
route(
  "POST",
  "/api/crawl/runs/:id/import",
  "documents:write",
  async ({ body, params, principal }) =>
    importCrawlToDocuments(me(principal), params.id, { maxPages: body?.max_pages }),
);
route("POST", "/api/crawl/cleanup", "session", ({ body }) =>
  cleanupCrawls({
    olderThanDays: body?.older_than_days,
    keepPerOwner: body?.keep_per_owner,
  }),
);

// ---------- skills (Hub Global de Skills: catalog, search & injection) ----------
route("GET", "/api/skills", "skills:read", ({ query, principal }) => {
  const q = (query.get("q") || "").trim();
  const category = (query.get("category") || "").trim();
  const rawLimit = query.get("limit");
  const limit = rawLimit !== null && rawLimit !== "" ? Number(rawLimit) : undefined;

  const catalog = getCatalog();
  const allSkills = Array.isArray(catalog?.skills) ? catalog.skills : [];
  const categories = [...new Set(allSkills.map((s) => s.category).filter(Boolean))].sort();

  let results = [];
  if (q) {
    const scoredMatches = matchSkillsForPrompt(q, limit || 100);
    const seenIds = new Set(scoredMatches.map((m) => m.id));
    results = [...scoredMatches];

    // Fallback de correspondência por substring para capturar buscas literais exatas
    const qLower = q.toLowerCase();
    for (const s of allSkills) {
      if (!seenIds.has(s.id)) {
        const idLower = (s.id || "").toLowerCase();
        const nameLower = (s.name || "").toLowerCase();
        const descLower = (s.description || "").toLowerCase();
        const tagsArr = Array.isArray(s.tags) ? s.tags.map((t) => t.toLowerCase()) : [];
        if (
          idLower.includes(qLower) ||
          nameLower.includes(qLower) ||
          descLower.includes(qLower) ||
          tagsArr.some((t) => t.includes(qLower))
        ) {
          results.push({
            id: s.id,
            name: s.name,
            description: s.description,
            tags: s.tags || [],
            category: s.category || "general",
            path: s.path,
          });
          seenIds.add(s.id);
        }
      }
    }
  } else {
    results = listSkills({ category: category || undefined });
  }

  if (category && q) {
    const catLower = category.toLowerCase();
    results = results.filter((s) => (s.category || "").toLowerCase() === catLower);
  }

  if (limit && Number.isInteger(limit) && limit > 0) {
    results = results.slice(0, limit);
  }

  const routerStatus = getRouterStatus(me(principal));

  return {
    total: results.length,
    totalCatalog: catalog?.totalSkills || allSkills.length,
    categories,
    skills: results,
    routerStatus,
  };
});

route("GET", "/api/skills/:id", "skills:read", ({ params }) => {
  try {
    return loadSkill(params.id);
  } catch (err) {
    if (err.message === "path_traversal_detected" || err.message === "caminho_invalido") {
      throw new AuthError(400, "invalid_skill_path");
    }
    if (err.message === "skill_not_found" || err.message === "skill_identifier_required") {
      throw new AuthError(404, "skill_not_found");
    }
    if (err.message === "skill_too_large") {
      throw new AuthError(413, "skill_too_large");
    }
    throw err;
  }
});

route("GET", "/api/router/classify", "skills:read", ({ query }) => {
  const q = (query.get("q") || "").trim();
  const isVoice = query.get("voice") === "true" || query.get("voice") === "1";
  const hasTools = query.get("tools") === "true" || query.get("tools") === "1";
  const hasRagContext = query.get("rag") === "true" || query.get("rag") === "1";
  const model = (query.get("model") || "").trim();
  const resolved = resolveTaskSamplingProfile(q, { isVoice, hasTools, hasRagContext, model });
  return {
    query: q,
    profile: resolved.profile,
    subProfile: resolved.subProfile,
    sampling: resolved.sampling,
    profiles: ROUTING_PROFILES,
  };
});

route("GET", "/api/router/telemetry", "skills:read", () => {
  return getProviderTelemetry();
});

route("POST", "/api/router/telemetry/voice", "skills:read", ({ body }) => {
  const latencyMs = Number(body?.latencyMs) || 0;
  const isBargeIn = Boolean(body?.isBargeIn);
  recordVoiceMetric({ latencyMs, isBargeIn });
  return { ok: true, telemetry: getProviderTelemetry() };
});

route("POST", "/api/router/feedback", "chat", ({ body, principal }) => {
  const adminId = me(principal);
  const rating = Number(body?.rating);
  if (rating !== 1 && rating !== -1) throw new AuthError(400, "invalid_rating");
  const msgContext = recordMessageRouterFeedback(adminId, {
    conversationId: body?.conversationId ?? null,
    messageId: body?.messageId,
    rating,
  });
  const profile = recordRouterFeedback({
    adminId,
    conversationId: msgContext.conversationId,
    messageId: msgContext.messageId,
    subprofile: msgContext.subprofile,
    rating,
    temperature: msgContext.temperature,
    topP: msgContext.topP,
  });
  return { ok: true, rating, profile, profiles: getLearnedRouterProfiles(adminId) };
});

for (const [name, store, type] of [
  ["agents", agents, "agent"],
  ["bots", bots, "bot"],
]) {
  const withOwner = (item, adminId) =>
    name === "bots" ? { ...item, owner_admin_id: adminId } : item;
  route("GET", `/api/${name}`, `${name}:read`, ({ principal }) =>
    [...ownedIds(me(principal), type)]
      .map((id) => store.get(id))
      .filter(Boolean)
      .map((i) => withOwner(i, me(principal))),
  );
  const stamp = (body, existing, principal) => {
    if (name !== "bots") return body;
    const requested = body.scopes ?? existing?.scopes ?? DEFAULT_BOT_SCOPES;
    const scopes = effectiveBotScopes(principal, requested);
    const autonomy = effectiveBotAutonomy(principal, body.autonomy ?? existing?.autonomy, scopes);
    return { ...body, scopes, autonomy };
  };
  // Fase G: alterações de AGENTES são auditadas (ator, item e estado resultante — nunca o conteúdo).
  // Bots mantêm o comportamento anterior (fora do escopo desta fase).
  route("POST", `/api/${name}`, `${name}:write`, ({ body, principal }) => {
    const adminId = me(principal);
    if (!adminId) throw new AuthError(403, "owner_required");
    const saved = tx(() => {
      const s = store.save(
        stamp(
          { ...body, id: undefined, ...(name === "bots" ? { owner_admin_id: adminId } : {}) },
          null,
          principal,
        ),
      );
      assignNew(type, s.id, adminId);
      return s;
    });
    if (name === "agents")
      audit("agent.created", { admin: adminId, type: "agent", ids: [saved.id] });
    return saved;
  });
  route("PUT", `/api/${name}/:id`, `${name}:write`, ({ params, body, principal }) => {
    if (!owns(me(principal), type, params.id)) notFound();
    const existing = store.get(params.id);
    const { owner_admin_id: _ignored, ...rest } = body || {};
    const out = withOwner(
      store.save(
        stamp(
          {
            ...rest,
            id: params.id,
            ...(name === "bots"
              ? { owner_admin_id: existing?.owner_admin_id ?? me(principal) }
              : {}),
          },
          existing,
          principal,
        ),
      ),
      me(principal),
    );
    if (name === "agents")
      audit("agent.updated", {
        admin: me(principal),
        type: "agent",
        ids: [params.id],
        status: out.active ? "active" : "inactive",
      });
    return out;
  });
  route("DELETE", `/api/${name}/:id`, `${name}:write`, ({ params, principal }) => {
    if (!owns(me(principal), type, params.id)) notFound();
    tx(() => {
      store.remove(params.id);
      dropOwnership(type, params.id);
    });
    if (name === "agents")
      audit("agent.deleted", { admin: me(principal), type: "agent", ids: [params.id] });
    return { ok: true };
  });
}
route("POST", "/api/bots/:id/run", "bots:run", ({ params, principal }) => {
  if (!owns(me(principal), "bot", params.id)) {
    if (bots.get(params.id) && !ownerOf("bot", params.id)) auditLegacyBlocked(params.id, "manual"); // still 404 to the caller
    notFound();
  }
  return runBot(bots.get(params.id), "manual", "manual");
});
route("GET", "/api/bots/:id/runs", "bots:read", ({ params, principal }) => {
  if (!owns(me(principal), "bot", params.id)) notFound();
  return listRuns(params.id, me(principal));
});
route("GET", "/api/jobs", "bots:read", ({ principal }) => listScheduledJobs(me(principal)));

// ---------- Workforce (evolução Fase 1, docs/evolution/phase-1) ----------
// AgentDefinition/AgentRun persistentes com orçamento hierárquico e reconciliação. Toda rota
// passa pelo dispatcher (sessão/escopo/CSRF) e toda leitura/escrita respeita ownership.
const workforceError = (e) => {
  const code = e?.message || "workforce_error";
  const map = {
    workforce_name_invalid: 400,
    workforce_role_invalid: 400,
    workforce_tools_invalid: 400,
    workforce_scopes_invalid: 400,
    workforce_owner_required: 403,
    workforce_agent_disabled: 409,
    workforce_definition_active_runs: 409,
    workforce_reconcile_required: 409,
    workforce_reconcile_not_unknown: 409,
    workforce_reconcile_no_evidence: 409,
    workforce_objective_required: 400,
  };
  return new AuthError(map[code] || 400, code);
};
route("GET", "/api/workforce/templates", "workforce:read", () => listTemplates());
route("GET", "/api/workforce/agents", "workforce:read", ({ principal }) =>
  listDefinitions(me(principal)),
);
route("POST", "/api/workforce/agents", "workforce:write", ({ body, principal }) => {
  const adminId = me(principal);
  if (!adminId) throw new AuthError(403, "owner_required");
  try {
    return createDefinition(adminId, body || {});
  } catch (e) {
    throw workforceError(e);
  }
});
route("GET", "/api/workforce/agents/:id", "workforce:read", ({ params, principal }) => {
  const def = getDefinition(me(principal), params.id);
  if (!def) notFound();
  return def;
});
route("PUT", "/api/workforce/agents/:id", "workforce:write", ({ params, body, principal }) => {
  try {
    const out = updateDefinition(me(principal), params.id, body || {});
    if (!out) notFound();
    return out;
  } catch (e) {
    throw workforceError(e);
  }
});
route("DELETE", "/api/workforce/agents/:id", "workforce:write", ({ params, principal }) => {
  try {
    if (!deleteDefinition(me(principal), params.id)) notFound();
    return { ok: true };
  } catch (e) {
    throw workforceError(e);
  }
});
route("POST", "/api/workforce/agents/:id/run", "workforce:run", ({ params, body, principal }) => {
  const started = startRun({
    adminId: me(principal),
    definitionId: params.id,
    objective: body?.objective,
    idempotencyKey: body?.idempotency_key ?? null,
    principal,
  });
  if (started.error === "not_found") notFound();
  if (started.error) throw workforceError(new Error(started.error));
  return { run: started.run, deduplicated: !!started.deduplicated };
});
route("GET", "/api/workforce/runs", "workforce:read", ({ query, principal }) =>
  listWorkforceRuns(me(principal), {
    limit: query?.limit,
    offset: query?.offset,
    status: query?.status,
    definitionId: query?.definition_id,
  }),
);
route("GET", "/api/workforce/runs/:id", "workforce:read", ({ params, principal }) => {
  const run = getRun(me(principal), params.id);
  if (!run) notFound();
  return run;
});
route("POST", "/api/workforce/runs/:id/cancel", "workforce:run", ({ params, principal }) => {
  const out = cancelWorkforceRun(me(principal), params.id);
  if (out.error === "not_found") notFound();
  if (out.error) throw workforceError(new Error(out.error));
  return out.run || out;
});
route("POST", "/api/workforce/runs/:id/reconcile", "session", ({ params, body, principal }) => {
  const out = reconcileRun(me(principal), params.id, { decision: body?.decision ?? null });
  if (out.error === "not_found") notFound();
  if (out.error) throw workforceError(new Error(out.error));
  return out;
});

// ---------- Knowledge Hub (evolução Fase 2, docs/evolution/phase-2) ----------
const khError = (e) => {
  const code = e?.message || "kh_error";
  const map = {
    kh_owner_required: 403,
    kh_library_not_found: 404,
    kh_notebook_not_found: 404,
    kh_name_required: 400,
    kh_kind_invalid: 400,
    kh_tags_invalid: 400,
    kh_notebook_limit: 409,
    kh_source_limit: 409,
    kh_source_not_found: 404,
    kh_content_required: 400,
    kh_url_invalid: 400,
    kh_too_large: 413,
    kh_op_invalid: 400,
    kh_sources_required: 400,
    kh_no_indexed_sources: 409,
    kh_content_missing: 409,
    kh_unsupported_mime: 415,
    unsupported_type: 415,
    kh_fetch_failed: 502,
  };
  return new AuthError(map[code] || 400, code);
};
route("GET", "/api/kh/libraries", "kh:read", ({ principal }) => listLibraries(me(principal)));
route("POST", "/api/kh/libraries", "kh:write", ({ body, principal }) => {
  try {
    return createLibrary(me(principal), body || {});
  } catch (e) {
    throw khError(e);
  }
});
route("GET", "/api/kh/libraries/:id", "kh:read", ({ params, principal }) => {
  const lib = getLibrary(me(principal), params.id);
  if (!lib) notFound();
  return lib;
});
route("PUT", "/api/kh/libraries/:id", "kh:write", ({ params, body, principal }) => {
  const out = updateLibrary(me(principal), params.id, body || {});
  if (!out) notFound();
  return out;
});
route("DELETE", "/api/kh/libraries/:id", "kh:write", ({ params, principal }) => {
  if (!deleteLibrary(me(principal), params.id)) notFound();
  return { ok: true };
});
route("GET", "/api/kh/notebooks", "kh:read", ({ query, principal }) =>
  listNotebooks(me(principal), { libraryId: query?.library_id || null }),
);
route("POST", "/api/kh/notebooks", "kh:write", ({ body, principal }) => {
  try {
    return createNotebook(me(principal), {
      libraryId: body?.library_id,
      name: body?.name,
      description: body?.description,
      tags: body?.tags,
    });
  } catch (e) {
    if (e?.message === "kh_library_not_found") notFound();
    throw khError(e);
  }
});
route("GET", "/api/kh/notebooks/:id", "kh:read", ({ params, principal }) => {
  const nb = getNotebook(me(principal), params.id);
  if (!nb) notFound();
  return nb;
});
route("PUT", "/api/kh/notebooks/:id", "kh:write", ({ params, body, principal }) => {
  const out = updateNotebook(me(principal), params.id, body || {});
  if (!out) notFound();
  return out;
});
route("DELETE", "/api/kh/notebooks/:id", "kh:write", ({ params, principal }) => {
  if (!deleteNotebook(me(principal), params.id)) notFound();
  return { ok: true };
});
route("GET", "/api/kh/sources", "kh:read", ({ query, principal }) =>
  listKhSources(me(principal), {
    notebookId: query?.notebook_id || null,
    status: query?.status || null,
    limit: query?.limit,
    offset: query?.offset,
  }),
);
route("POST", "/api/kh/sources", "kh:write", async ({ body, form, principal }) => {
  try {
    const owner = me(principal);
    if (form) {
      const file = form.get("file");
      if (!file || typeof file === "string") throw new AuthError(400, "file_required");
      const buf = Buffer.from(await file.arrayBuffer());
      const out = await createSource(owner, {
        notebookId: String(form.get("notebook_id") || ""),
        type: "file",
        title: String(form.get("title") || file.name || "documento"),
        description: String(form.get("description") || ""),
        buffer: buf,
        mime: String(form.get("mime") || file.type || "text/plain"),
      });
      if (out.duplicate) throw new AuthError(409, "kh_duplicate");
      return out.source;
    }
    const out = await createSource(owner, {
      notebookId: body?.notebook_id,
      type: body?.type === "url" ? "url" : body?.type === "file" ? "file" : "text",
      title: body?.title,
      description: body?.description,
      content: body?.content ?? null,
      buffer:
        body?.encoding === "base64" && body?.content
          ? Buffer.from(String(body.content), "base64")
          : null,
      mime: body?.mime,
      url: body?.url,
    });
    if (out.duplicate) throw new AuthError(409, "kh_duplicate");
    return out.source;
  } catch (e) {
    if (e instanceof AuthError) throw e;
    throw khError(e);
  }
});
route("GET", "/api/kh/sources/:id", "kh:read", ({ params, principal }) => {
  const src = getKhSource(me(principal), params.id);
  if (!src) notFound();
  return src;
});
route("DELETE", "/api/kh/sources/:id", "kh:write", ({ params, principal }) => {
  if (!deleteKhSource(me(principal), params.id)) notFound();
  return { ok: true };
});
route("POST", "/api/kh/sources/:id/ingest", "kh:write", async ({ params, principal }) => {
  // Reingestão/reprocessamento manual (falha anterior ou nova versão).
  const src = getKhSource(me(principal), params.id);
  if (!src) notFound();
  const { processIngest } = await import("./knowledge.js");
  return processIngest(params.id);
});
route("POST", "/api/kh/search", "kh:read", async ({ body, principal }) => {
  return khSearch(me(principal), {
    query: body?.query,
    notebookId: body?.notebook_id || null,
    libraryId: body?.library_id || null,
    limit: body?.limit,
  });
});
route("POST", "/api/kh/transform", "kh:read", async ({ body, principal }) => {
  try {
    return await khTransform(me(principal), {
      op: body?.op,
      sourceIds: body?.source_ids,
      prompt: body?.prompt,
      notebookId: body?.notebook_id || null,
    });
  } catch (e) {
    throw khError(e);
  }
});
route("POST", "/api/kh/ask", "kh:read", async ({ body, principal }) => {
  try {
    return await khAsk(me(principal), {
      question: body?.question,
      notebookId: body?.notebook_id || null,
      libraryId: body?.library_id || null,
    });
  } catch (e) {
    throw khError(e);
  }
});

// ---------- Knowledge Graph & Relationship Matrix (Fase 2/3 — modular router) ----------
registerKnowledgeGraphRoutes(route, { me, AuthError });
registerHarnessRoutes(route, { me, AuthError });

// ---------- Workflow Studio (evolução Fase 3, docs/evolution/phase-3) ----------
const wfError = (e) => {
  const msg = String(e?.message || "wf_error");
  if (msg.startsWith("wf_graph_invalid")) return new AuthError(400, msg.slice(0, 80));
  const map = {
    wf_owner_required: 403,
    wf_name_required: 400,
    wf_not_published: 409,
    wf_definition_active_runs: 409,
    wf_policy_denied: 403,
    wf_require_approval_unsupported: 403,
    wf_reconcile_required: 409,
    wf_reconcile_not_unknown: 409,
    wf_policy_denied_code: 403,
  };
  return new AuthError(map[msg] || 400, msg.slice(0, 60));
};
route("GET", "/api/workflows", "workflow:read", ({ principal }) =>
  listWfDefinitions(me(principal)),
);
route("POST", "/api/workflows", "workflow:write", ({ body, principal }) => {
  try {
    return createWfDefinition(me(principal), body || {});
  } catch (e) {
    throw wfError(e);
  }
});
route("GET", "/api/workflows/:id", "workflow:read", ({ params, principal }) => {
  const def = getWfDefinition(me(principal), params.id);
  if (!def) notFound();
  return def;
});
route("PUT", "/api/workflows/:id", "workflow:write", ({ params, body, principal }) => {
  try {
    const out = updateWfDefinition(me(principal), params.id, body || {});
    if (!out) notFound();
    return out;
  } catch (e) {
    throw wfError(e);
  }
});
route("POST", "/api/workflows/:id/publish", "workflow:write", ({ params, principal }) => {
  try {
    const out = publishDefinition(me(principal), params.id);
    if (!out) notFound();
    return out;
  } catch (e) {
    throw wfError(e);
  }
});
route("DELETE", "/api/workflows/:id", "workflow:write", ({ params, principal }) => {
  try {
    if (!deleteWfDefinition(me(principal), params.id)) notFound();
    return { ok: true };
  } catch (e) {
    throw wfError(e);
  }
});
route("GET", "/api/workflows/:id/versions", "workflow:read", ({ params, principal }) => {
  if (!getWfDefinition(me(principal), params.id)) notFound();
  const rows = db
    .prepare(
      "SELECT version, created_at FROM wf_definition_versions WHERE definition_id = ? ORDER BY version",
    )
    .all(params.id);
  return rows.map((r) => ({
    ...r,
    graph: getDefinitionVersion(me(principal), params.id, r.version).graph,
  }));
});
route("POST", "/api/workflows/:id/run", "workflow:run", async ({ params, body, principal }) => {
  const out = await startWorkflowRun(me(principal), params.id, {
    objective: body?.objective,
    idempotencyKey: body?.idempotency_key ?? null,
    principal,
  });
  if (out.error === "not_found") notFound();
  if (out.error) throw wfError(new Error(out.error));
  return { run: out.run, deduplicated: !!out.deduplicated };
});
route("GET", "/api/workflow-runs", "workflow:read", ({ query, principal }) =>
  listWfRuns(me(principal), {
    limit: query?.limit,
    offset: query?.offset,
    status: query?.status || null,
    definitionId: query?.definition_id || null,
  }),
);
route("GET", "/api/workflow-runs/:id", "workflow:read", ({ params, principal }) => {
  const run = getWfRun(me(principal), params.id);
  if (!run) notFound();
  return run;
});
route("POST", "/api/workflow-runs/:id/cancel", "workflow:run", ({ params, principal }) => {
  const out = cancelWfRun(me(principal), params.id);
  if (out.error === "not_found") notFound();
  if (out.error) throw wfError(new Error(out.error));
  return out.run || out;
});
route("POST", "/api/workflow-runs/:id/reconcile", "session", ({ params, principal }) => {
  const out = reconcileWfRun(me(principal), params.id);
  if (out.error === "not_found") notFound();
  if (out.error) throw wfError(new Error(out.error));
  return out;
});

// ---------- Policy Studio (evolução Fase 3) — administração por sessão verificada ----------
route("GET", "/api/policies", "session", ({ principal }) => listPolicies(me(principal)));
route("POST", "/api/policies", "session", ({ body, principal }) => {
  try {
    return createPolicy(me(principal), body || {});
  } catch (e) {
    throw wfError(e);
  }
});
route("GET", "/api/policies/:id", "session", ({ params, principal }) => {
  const p = getPolicy(me(principal), params.id);
  if (!p) notFound();
  return p;
});
route("PUT", "/api/policies/:id", "session", ({ params, body, principal }) => {
  try {
    const out = updatePolicy(me(principal), params.id, body || {});
    if (!out) notFound();
    return out;
  } catch (e) {
    throw wfError(e);
  }
});
route("DELETE", "/api/policies/:id", "session", ({ params, principal }) => {
  if (!deletePolicy(me(principal), params.id)) notFound();
  return { ok: true };
});
route("POST", "/api/policies/simulate", "session", ({ body, principal }) => {
  // Simulação SEM executar ações: avalia contexto informado e explica a decisão.
  const out = evaluatePolicies(me(principal), {
    kind: body?.kind === "workflow" ? "workflow" : body?.kind === "agent" ? "agent" : "tool",
    target: String(body?.target || "*"),
    tool: body?.tool,
    scope: body?.scope,
  });
  return out;
});

// ---------- Computer Studio (evolução Fase 5, docs/evolution/phase-5) ----------
const ciError = (e) => {
  const code = e?.message || "ci_error";
  const map = {
    ci_owner_required: 403,
    ci_browser_disabled: 409,
    ci_session_not_active: 409,
    ci_plan_invalid: 502,
    ci_plan_not_planned: 409,
    ci_procedure_deprecated: 409,
    ci_name_required: 400,
    not_found: 404,
  };
  return new AuthError(map[code] || 400, code);
};
route("GET", "/api/ci/sessions", "computer:read", ({ principal }) =>
  db
    .prepare(
      "SELECT id, environment, objective, status, created_at, closed_at FROM ci_sessions WHERE owner_admin_id = ? ORDER BY created_at DESC LIMIT 100",
    )
    .all(me(principal)),
);
route("POST", "/api/ci/sessions", "computer:run", ({ body, principal }) => {
  try {
    return openSession(me(principal), body || {});
  } catch (e) {
    throw ciError(e);
  }
});
route("GET", "/api/ci/sessions/:id", "computer:read", ({ params, principal }) => {
  const s = getSession(me(principal), params.id);
  if (!s) notFound();
  return s;
});
route("POST", "/api/ci/sessions/:id/close", "computer:run", ({ params, principal }) => {
  const out = closeSession(me(principal), params.id);
  if (out.error) throw ciError(new Error(out.error));
  return out;
});
route("POST", "/api/ci/sessions/:id/observe", "computer:read", async ({ params, principal }) => {
  try {
    const out = await ciObserve(me(principal), params.id);
    if (out.error) throw ciError(new Error(out.error));
    return { id: out.id, hash: out.hash, dims: out.dims, content: out.content.slice(0, 4000) };
  } catch (e) {
    throw ciError(e);
  }
});
route("POST", "/api/ci/sessions/:id/plan", "computer:run", async ({ params, principal }) => {
  try {
    const out = await planActions(me(principal), params.id);
    if (out.error) throw ciError(new Error(out.error));
    return { plan_id: out.plan_id, steps: out.steps };
  } catch (e) {
    throw ciError(e);
  }
});
route("POST", "/api/ci/plans/:id/execute", "computer:run", async ({ params, principal }) => {
  try {
    const plan = db.prepare("SELECT session_id FROM ci_plans WHERE id = ?").get(params.id);
    if (!plan || !owns(me(principal), "ci_session", plan.session_id)) notFound();
    const out = await executePlan(me(principal), plan.session_id, params.id);
    if (out.error) throw ciError(new Error(out.error));
    return out;
  } catch (e) {
    if (e instanceof AuthError) throw e;
    throw ciError(e);
  }
});
route("GET", "/api/ci/procedures", "computer:read", ({ query, principal }) =>
  listProcedures(me(principal), { includeDeprecated: query?.include === "deprecated" }),
);
route("POST", "/api/ci/procedures", "computer:run", ({ body, principal }) => {
  try {
    return recordProcedure(me(principal), body || {});
  } catch (e) {
    throw ciError(e);
  }
});
route("POST", "/api/ci/procedures/:id/reuse", "computer:run", ({ params, principal }) => {
  const out = reuseProcedure(me(principal), params.id);
  if (out.error) throw ciError(new Error(out.error));
  return out;
});

// ---------- Multimodal Studio (evolução Fase 6, docs/evolution/phase-6) ----------
// Camada de entrada/apresentação sobre o MESMO chat (chatExchange): sessões/turnos usam
// "chat" (superfície conversacional do admin verificado) e áudio usa "voice" — os mesmos
// escopos existentes, deny-by-default intacto. Nenhuma rotação nova de privilégios.
const mmError = (e) => {
  const code = e?.message || "mm_error";
  const map = {
    mm_owner_required: 403,
    mm_conversation_required: 400,
    mm_session_not_active: 409,
    mm_turn_concurrent: 409,
    mm_turn_limit: 429,
    mm_turn_not_listening: 409,
    mm_turn_not_editable: 409,
    mm_turn_not_sendable: 409,
    mm_turn_not_speakable: 409,
    mm_turn_not_interruptible: 409,
    mm_transcript_required: 400,
    invalid_message: 400,
    empty_message: 400,
    message_too_long: 400,
    not_found: 404,
  };
  return new AuthError(map[code] || 400, code);
};

route("GET", "/api/mm/sessions", "chat", ({ query, principal }) =>
  mmListSessions(me(principal), { limit: numParam(query.get("limit")) }),
);
route("POST", "/api/mm/sessions", "chat", ({ body, principal }) => {
  try {
    return mmOpenSession(me(principal), body || {});
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    throw e;
  }
});
route("GET", "/api/mm/sessions/:id", "chat", ({ params, principal }) => {
  const s = mmGetSession(me(principal), params.id);
  if (!s) notFound();
  return s;
});
route("POST", "/api/mm/sessions/:id/close", "chat", ({ params, principal }) => {
  const out = mmCloseSession(me(principal), params.id);
  if (out.error) throw mmError(new Error(out.error));
  return out;
});
route("POST", "/api/mm/sessions/:id/capture/start", "voice", ({ params, principal }) => {
  try {
    return mmStartCapture(me(principal), params.id);
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    throw e;
  }
});
route("POST", "/api/mm/turns/:id/capture/stop", "voice", ({ params, principal }) => {
  try {
    return mmStopCapture(me(principal), params.id);
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    throw e;
  }
});
// Áudio → STT (whisper.cpp local). MIME/assinatura/rate limit validados no stt.js;
// a transcrição é entrada CANDIDATA — nunca vira mensagem sem envio explícito.
route("POST", "/api/mm/sessions/:id/audio", "voice", async ({ params, form, principal }) => {
  try {
    return await mmSubmitAudio(me(principal), params.id, form?.get("file"), {
      language: String(form?.get("language") || "pt").split("-")[0],
    });
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    if (e?.status && e?.code) throw e;
    throw new AuthError(503, "stt_unavailable");
  }
});
route("POST", "/api/mm/sessions/:id/text", "chat", ({ params, body, principal }) => {
  try {
    return mmSubmitText(me(principal), params.id, body?.message);
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    if (e?.status && e?.code) throw e;
    throw e;
  }
});
route("POST", "/api/mm/turns/:id/transcript", "voice", ({ params, body, principal }) => {
  try {
    return mmAttachTranscript(me(principal), params.id, body?.text, { corrected: true });
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    if (e?.status && e?.code) throw e;
    throw e;
  }
});
// Envio CONFIRMADO: exatamente o caminho do /api/chat (reflex + runAgent confirm + principal) —
// ferramentas, Policy Engine, D9 e idempotência intactos. A voz não concede privilégios.
route("POST", "/api/mm/turns/:id/send", "chat", async ({ params, principal }) => {
  try {
    return await mmSendTurn(me(principal), params.id, async (args) => {
      const reflex = await evaluateReflex(me(principal), args.messages.at(-1)?.content || "");
      const r = await runAgent({ ...args, autonomy: "confirm", principal });
      return reflex ? { ...r, reflex } : r;
    });
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    throw e; // ConvError (status+code) é tratado pelo dispatcher
  }
});
// Síntese da resposta: áudio volta na resposta HTTP (nunca persistido); estados recuperáveis
// (warming_up/busy/unavailable) propagam o código estável do voice.js.
route("POST", "/api/mm/turns/:id/speak", "voice", async ({ params, principal }) => {
  try {
    const a = await mmSpeakTurn(me(principal), params.id, { lang: "pt-BR" });
    if (!a) return { interrupted: true };
    return { __raw: a.data, __type: a.type, turn: a.turn };
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    if (e instanceof VoiceError) {
      const err = new AuthError(e.code === "voice_busy" ? 429 : 503, e.code);
      if (e.retryAfter) err.retryAfter = e.retryAfter;
      err.state = e.state;
      throw err;
    }
    throw e;
  }
});
route("POST", "/api/mm/turns/:id/interrupt", "chat", ({ params, principal }) => {
  try {
    return mmInterruptTurn(me(principal), params.id);
  } catch (e) {
    if (e instanceof MmError) throw mmError(e);
    throw e;
  }
});
route("GET", "/api/mm/events", "chat", ({ query, principal }) => {
  const out = mmListEvents(me(principal), String(query.get("sessionId") || ""), {
    sinceId: numParam(query.get("sinceId")) ?? 0,
  });
  if (!out) notFound();
  return out;
});

// ---------- Proactive Studio (evolução Fase 7, docs/evolution/phase-7) ----------
// Gestão de regras/oportunidades/notificações/controles. NENHUMA execução nasce aqui:
// aceites e inícios automáticos passam por startWorkflowRun (Policy Engine + D9 nativos).
const prError = (e) => {
  const code = e?.message || "pr_error";
  const map = {
    pr_owner_required: 403,
    pr_name_required: 400,
    pr_invalid_trigger_kind: 400,
    pr_invalid_trigger_source: 400,
    pr_invalid_trigger_type: 400,
    pr_invalid_trigger_time: 400,
    pr_invalid_trigger_weekday: 400,
    pr_invalid_trigger_interval: 400,
    pr_invalid_trigger_date: 400,
    pr_invalid_conditions: 400,
    pr_invalid_execution: 400,
    pr_invalid_max_executions: 400,
    pr_invalid_state: 400,
    pr_invalid_level: 400,
    pr_invalid_controls: 400,
    pr_invalid_source: 400,
    pr_invalid_kind: 400,
    pr_invalid_transition: 409,
    pr_rule_limit: 429,
    pr_event_storm: 429,
    not_found: 404,
  };
  return new AuthError(map[code] || 400, code);
};

// Regras
route("GET", "/api/pr/rules", "proactive:read", ({ query, principal }) =>
  listRules(me(principal), { state: query.get("state") || null }),
);
route("POST", "/api/pr/rules", "proactive:write", ({ body, principal }) => {
  try {
    return createRule(me(principal), body || {});
  } catch (e) {
    if (e instanceof PrError) throw prError(e);
    throw e;
  }
});
route("GET", "/api/pr/rules/:id", "proactive:read", ({ params, principal }) => {
  const r = getRule(me(principal), params.id);
  if (!r) notFound();
  return r;
});
route("PUT", "/api/pr/rules/:id", "proactive:write", ({ params, body, principal }) => {
  const out = updateRule(me(principal), params.id, body || {});
  if (out.error) throw prError(new Error(out.error));
  return out;
});
route("POST", "/api/pr/rules/:id/activate", "proactive:write", ({ params, principal }) => {
  const out = setRuleState(me(principal), params.id, "active");
  if (out.error) throw prError(new Error(out.error));
  return out;
});
route("POST", "/api/pr/rules/:id/pause", "proactive:write", ({ params, body, principal }) => {
  const out = setRuleState(me(principal), params.id, "paused", { reason: body?.reason });
  if (out.error) throw prError(new Error(out.error));
  return out;
});
route("POST", "/api/pr/rules/:id/resume", "proactive:write", ({ params, principal }) => {
  const out = setRuleState(me(principal), params.id, "active");
  if (out.error) throw prError(new Error(out.error));
  return out;
});
route("POST", "/api/pr/rules/:id/disable", "proactive:write", ({ params, principal }) => {
  const out = setRuleState(me(principal), params.id, "disabled");
  if (out.error) throw prError(new Error(out.error));
  return out;
});
route("POST", "/api/pr/rules/:id/test", "proactive:write", ({ params, body, principal }) => {
  const out = testRule(me(principal), params.id, body?.facts || {});
  if (out.error) notFound();
  return out;
});
route("POST", "/api/pr/rules/:id/run", "proactive:write", async ({ params, principal }) => {
  try {
    return await runRuleManually(me(principal), params.id);
  } catch (e) {
    if (e instanceof PrError) throw prError(e);
    throw e;
  }
});

// Eventos internos (somente leitura; produção é interna — sink do boot)
route("GET", "/api/pr/events", "proactive:read", ({ query, principal }) =>
  listPrEvents(me(principal), { limit: numParam(query.get("limit")) ?? 100 }),
);

// Oportunidades
route("GET", "/api/pr/opportunities", "proactive:read", ({ query, principal }) =>
  listOpportunities(me(principal), {
    status: query.get("status") || null,
    limit: numParam(query.get("limit")) ?? 100,
  }),
);
route("GET", "/api/pr/opportunities/:id", "proactive:read", ({ params, principal }) => {
  const o = getOpportunity(me(principal), params.id);
  if (!o) notFound();
  return o;
});
route("GET", "/api/pr/opportunities/:id/trail", "proactive:read", ({ params, principal }) => {
  const t = getExecutionTrail(me(principal), params.id);
  if (!t) notFound();
  return t;
});
route(
  "POST",
  "/api/pr/opportunities/:id/accept",
  "proactive:write",
  async ({ params, principal }) => {
    try {
      const out = await acceptOpportunity(me(principal), params.id);
      if (out.error === "not_found") notFound();
      if (out.error) throw prError(new Error(out.error));
      return out;
    } catch (e) {
      if (e instanceof PrError) throw prError(e);
      throw e;
    }
  },
);
route(
  "POST",
  "/api/pr/opportunities/:id/dismiss",
  "proactive:write",
  ({ params, body, principal }) => {
    const out = dismissOpportunity(me(principal), params.id, { reason: body?.reason });
    if (out.error === "not_found") notFound();
    if (out.error) throw prError(new Error(out.error));
    return out;
  },
);
route(
  "POST",
  "/api/pr/opportunities/:id/snooze",
  "proactive:write",
  ({ params, body, principal }) => {
    const out = snoozeOpportunity(me(principal), params.id, { untilMs: body?.untilMs });
    if (out.error === "not_found") notFound();
    if (out.error) throw prError(new Error(out.error));
    return out;
  },
);

// Notificações internas (sem canal externo — mandato §13)
route("GET", "/api/pr/notifications", "proactive:read", ({ query, principal }) =>
  listNotifications(me(principal), {
    unreadOnly: query.get("unread") === "1",
    limit: numParam(query.get("limit")) ?? 100,
  }),
);
route("POST", "/api/pr/notifications/:id/read", "proactive:write", ({ params, principal }) => {
  const out = markNotificationRead(me(principal), params.id);
  if (out.error) notFound();
  return out;
});
route("POST", "/api/pr/notifications/:id/dismiss", "proactive:write", ({ params, principal }) => {
  const out = dismissNotification(me(principal), params.id);
  if (out.error) notFound();
  return out;
});

// Controles (nível de autonomia, pausa global, limites) — propriedade e validação no backend
route("GET", "/api/pr/controls", "proactive:read", ({ principal }) => getControls(me(principal)));
route("PUT", "/api/pr/controls", "proactive:write", ({ body, principal }) => {
  try {
    const valid = validateControls(body || {});
    if (Object.keys(valid).length) {
      const cur = getSettings(me(principal)) || {};
      updateSettings(
        { proactive: { ...(cur.proactive || {}), ...valid } },
        { adminId: me(principal), allowGlobal: false },
      );
    }
    return getControls(me(principal));
  } catch (e) {
    if (e instanceof PrError) throw prError(e);
    throw e;
  }
});

// Métricas reais (contagens; correlação por trail)
route("GET", "/api/pr/metrics", "proactive:read", ({ principal }) => getMetrics(me(principal)));

// ---------- Integration Studio (evolução Fase 8, docs/evolution/phase-8) ----------
// Gestão de integrações/produtores/calendários. NENHUM segredo volta pela API depois de
// criado; webhook ingress é PUBLICO e autenticado por HMAC (credencial do produtor) —
// nunca pelo corpo do payload. Execução permanece no Proactive/Workflow Engine.
const ifError = (e) => {
  const code = e?.message || "if_error";
  const map = {
    if_owner_required: 403,
    if_invalid_kind: 400,
    if_invalid_config: 400,
    if_name_required: 400,
    if_account_required: 400,
    if_not_webhook: 400,
    if_not_calendar: 400,
    if_unknown_adapter: 400,
    if_invalid_status: 400,
    if_integration_limit: 429,
    if_producer_limit: 429,
    not_found: 404,
  };
  return new AuthError(map[code] || 400, code);
};

route("GET", "/api/if/catalog", "integrations:read", () =>
  Object.entries(ADAPTERS).map(([kind, a]) => ({ kind, ...a, providers: listCalendarProviders() })),
);
route("GET", "/api/if/integrations", "integrations:read", ({ principal }) =>
  listIntegrations(me(principal)),
);
route("POST", "/api/if/integrations", "integrations:write", ({ body, principal }) => {
  try {
    return createIntegration(me(principal), body || {});
  } catch (e) {
    if (e instanceof IfError) throw ifError(e);
    throw e;
  }
});
route("GET", "/api/if/integrations/:id", "integrations:read", ({ params, principal }) => {
  const it = getIntegration(me(principal), params.id);
  if (!it) notFound();
  return it;
});
route(
  "POST",
  "/api/if/integrations/:id/activate",
  "integrations:write",
  ({ params, principal }) => {
    const out = setIntegrationState(me(principal), params.id, "active");
    if (out.error) notFound();
    return out;
  },
);
route("POST", "/api/if/integrations/:id/disable", "integrations:write", ({ params, principal }) => {
  const out = deactivateIntegration(me(principal), params.id);
  if (out.error) notFound();
  return out;
});
route(
  "POST",
  "/api/if/integrations/:id/test",
  "integrations:write",
  async ({ params, principal }) => {
    const out = await checkIntegration(me(principal), params.id);
    if (out.error) notFound();
    return out;
  },
);
// Produtor: o segredo volta UMA vez na criação; depois NUNCA (§13).
route(
  "POST",
  "/api/if/integrations/:id/producers",
  "integrations:write",
  ({ params, body, principal }) => {
    try {
      const out = createProducer(me(principal), params.id, body || {});
      if (out.error === "not_found") notFound();
      return out;
    } catch (e) {
      if (e instanceof IfError) throw ifError(e);
      throw e;
    }
  },
);
route("GET", "/api/if/integrations/:id/producers", "integrations:read", ({ params, principal }) => {
  const it = getIntegration(me(principal), params.id);
  if (!it) notFound();
  return it.producers;
});

// Webhook ingress: PUBLIC por desenho — autenticado por HMAC do produtor (§7.1);
// nenhum cookie/principal; rejeições auditadas sem payload.
route(
  "POST",
  "/api/if/webhooks/:producerId",
  "public",
  ({ params, rawBody, req }) => {
    const out = ingestWebhook(params.producerId, { headers: req.headers, rawBody });
    if (out.error) throw new AuthError(out.status, out.error);
    return { __status: out.status, ...out };
  },
  { raw: true },
);

// Event Inspector (§14) — sem payload sensível: payload é dado não confiável e fica
// sob demanda apenas para o dono.
route("GET", "/api/if/events", "integrations:read", ({ query, principal }) =>
  listIfEvents(me(principal), { limit: numParam(query.get("limit")) ?? 100 }),
);

// Calendários
route("GET", "/api/if/calendar/accounts", "integrations:read", ({ principal }) =>
  listCalendarAccounts(me(principal)),
);
route("POST", "/api/if/calendar/accounts", "integrations:write", ({ body, principal }) => {
  try {
    return connectCalendarAccount(me(principal), body?.integrationId, body || {});
  } catch (e) {
    if (e instanceof IfError || (e?.code && String(e.code).startsWith("if_"))) throw ifError(e);
    if (e?.message && /^[a-z_]+$/.test(e.message)) throw new AuthError(400, e.message);
    throw e;
  }
});
route("GET", "/api/if/calendar/accounts/:id", "integrations:read", ({ params, principal }) => {
  const a = getCalendarAccount(me(principal), params.id);
  if (!a) notFound();
  return a;
});
route(
  "POST",
  "/api/if/calendar/accounts/:id/sync",
  "integrations:write",
  async ({ params, principal }) => {
    const out = await syncCalendarAccount(me(principal), params.id);
    if (out.error === "not_found") notFound();
    if (out.error) throw new AuthError(503, out.error);
    return out;
  },
);
route(
  "GET",
  "/api/if/calendar/accounts/:id/events",
  "integrations:read",
  ({ params, query, principal }) => {
    const evs = listCalendarEvents(me(principal), params.id, {
      limit: numParam(query.get("limit")) ?? 100,
    });
    if (evs === null) notFound();
    return evs;
  },
);
route(
  "GET",
  "/api/if/calendar/accounts/:id/conflicts",
  "integrations:read",
  ({ params, principal }) => {
    const c = listConflicts(me(principal), params.id);
    if (c === null) notFound();
    return c;
  },
);
route("GET", "/api/calendar/events", "integrations:read", ({ query, principal }) =>
  listAllEvents(me(principal), { limit: numParam(query.get("limit")) }),
);
route("POST", "/api/calendar/events", "integrations:write", ({ body, principal }) =>
  createCalendarEvent(me(principal), body || {}),
);
route("GET", "/api/calendar/conflicts", "integrations:read", ({ principal }) =>
  listAllConflicts(me(principal)),
);
route("GET", "/api/calendar/availability", "integrations:read", ({ query, principal }) =>
  checkAvailability(me(principal), {
    from: query.get("from") || undefined,
    to: query.get("to") || undefined,
    durationMinutes: numParam(query.get("durationMinutes")),
  }),
);
route("GET", "/api/calendar/ics", "integrations:read", ({ principal, res }) => {
  const icsData = exportIcs(me(principal));
  res.writeHead(200, {
    "content-type": "text/calendar; charset=utf-8",
    "content-disposition": 'attachment; filename="kayla-agenda.ics"',
    "cache-control": "no-store",
  });
  res.end(icsData);
  return { __stream: true };
});

// ---------- Deep Research (evolução Fase 4, docs/evolution/phase-4) ----------
const researchError = (e) => {
  const code = e?.message || "research_error";
  const map = {
    research_owner_required: 403,
    research_question_required: 400,
    research_already_planned: 409,
    research_already_running: 409,
    research_plan_required: 409,
    research_plan_invalid: 502,
    research_plan_empty: 502,
    not_found: 404,
  };
  return new AuthError(map[code] || 400, code);
};
route("GET", "/api/research", "research:read", ({ query, principal }) =>
  listResearch(me(principal), { limit: query?.limit, offset: query?.offset }),
);
route("POST", "/api/research", "research:write", ({ body, principal }) => {
  try {
    return createResearch(me(principal), body || {});
  } catch (e) {
    throw researchError(e);
  }
});
route("GET", "/api/research/:id", "research:read", ({ params, principal }) => {
  const r = getResearch(me(principal), params.id);
  if (!r) notFound();
  return r;
});
route("POST", "/api/research/:id/plan", "research:write", async ({ params, principal }) => {
  const out = await generateResearchPlan(me(principal), params.id);
  if (out.error === "not_found") notFound();
  if (out.error) throw researchError(new Error(out.error));
  return out;
});
route("POST", "/api/research/:id/execute", "research:write", async ({ params, principal }) => {
  const out = await executeResearchProject(me(principal), params.id);
  if (out.error === "not_found") notFound();
  if (out.error) throw researchError(new Error(out.error));
  return out;
});
route("POST", "/api/research/:id/deepen", "research:write", async ({ params, body, principal }) => {
  const out = await deepenResearch(me(principal), params.id, body?.question);
  if (out.error === "not_found") notFound();
  if (out.error) throw researchError(new Error(out.error));
  return out;
});
route("GET", "/api/research/:id/report", "research:read", ({ params, principal }) => {
  const proj = getResearch(me(principal), params.id);
  if (!proj) notFound();
  const reports = db
    .prepare("SELECT * FROM research_reports WHERE project_id = ? ORDER BY version DESC")
    .all(params.id);
  if (!reports.length) notFound();
  return { ...reports[0], citations: JSON.parse(reports[0].citations_json) };
});
route("DELETE", "/api/research/:id", "research:write", ({ params, principal }) => {
  const ok = deleteResearch(me(principal), params.id);
  if (!ok) notFound();
  return { ok: true, id: params.id };
});

// ---------- Learning Studio (evolução Fase 4) ----------
const learnError = (e) => {
  const code = e?.message || "learn_error";
  const map = {
    learn_owner_required: 403,
    learn_goal_required: 400,
    learn_question_required: 400,
    learn_answer_required: 400,
    learn_already_generated: 409,
    learn_generation_invalid: 502,
    learn_generation_empty: 502,
    learn_journal_kind_invalid: 400,
    learn_content_required: 400,
    not_found: 404,
  };
  return new AuthError(map[code] || 400, code);
};
route("GET", "/api/learn", "learn:read", ({ principal }) => listLearningProjects(me(principal)));
route("POST", "/api/learn", "learn:write", ({ body, principal }) => {
  try {
    return createLearningProject(me(principal), body || {});
  } catch (e) {
    throw learnError(e);
  }
});
route("GET", "/api/learn/:id", "learn:read", ({ params, principal }) => {
  const p = getLearningProject(me(principal), params.id);
  if (!p) notFound();
  return p;
});
route("DELETE", "/api/learn/:id", "learn:write", ({ params, principal }) => {
  if (!deleteLearningProject(me(principal), params.id)) notFound();
  return { ok: true };
});
route("POST", "/api/learn/:id/path", "learn:write", async ({ params, principal }) => {
  const out = await generateLearningPath(me(principal), params.id);
  if (out.error === "not_found") notFound();
  if (out.error) throw learnError(new Error(out.error));
  return out;
});
route("POST", "/api/learn/:id/tutor", "learn:read", async ({ params, body, principal }) => {
  try {
    return await tutorAsk(me(principal), params.id, {
      question: body?.question,
      lessonId: body?.lesson_id || null,
    });
  } catch (e) {
    throw learnError(e);
  }
});
route("POST", "/api/learn/:id/journal", "learn:write", ({ params, body, principal }) => {
  try {
    return addJournalEntry(me(principal), params.id, body || {});
  } catch (e) {
    throw learnError(e);
  }
});
route("GET", "/api/learn/:id/journal", "learn:read", ({ params, principal }) => {
  const j = listJournal(me(principal), params.id);
  if (j === null) notFound();
  return j;
});
route("GET", "/api/learn/:id/progress", "learn:read", ({ params, principal }) => {
  const p = learningProgress(me(principal), params.id);
  if (p === null) notFound();
  return p;
});
route(
  "POST",
  "/api/learn/lessons/:id/activities",
  "learn:write",
  async ({ params, body, principal }) => {
    const out = await generateLearningActivities(me(principal), params.id, { count: body?.count });
    if (out.error === "not_found") notFound();
    if (out.error) throw learnError(new Error(out.error));
    return out;
  },
);
route("GET", "/api/learn/lessons/:id/activities", "learn:read", ({ params, principal }) => {
  const acts = listLearningActivities(me(principal), params.id);
  if (acts === null) notFound();
  return acts;
});
route(
  "POST",
  "/api/learn/activities/:id/attempt",
  "learn:write",
  async ({ params, body, principal }) => {
    try {
      const out = await submitLearningAttempt(me(principal), params.id, { answer: body?.answer });
      if (out.error === "not_found") notFound();
      if (out.error) throw learnError(new Error(out.error));
      return out;
    } catch (e) {
      throw learnError(e);
    }
  },
);
// Cancelamento cooperativo de uma execução em andamento (checado entre passos do loop).
route("POST", "/api/runs/:id/cancel", "bots:run", ({ params, principal }) => {
  if (!owns(me(principal), "run", params.id)) notFound();
  const cancelled = cancelRun(params.id);
  audit("run.cancel_requested", {
    run: params.id,
    cancelled,
    principal: me(principal),
    correlation: uid(),
  });
  return { ok: true, cancelled };
});

route("POST", "/api/tts", "voice", async ({ body, principal }) => {
  try {
    const a = await tts(body.text, body.lang, me(principal));
    return { __raw: a.data, __type: a.type };
  } catch (e) {
    // P2-A: o cold-start do XTTS é um ESTADO recuperável, não um erro interno do servidor.
    if (e instanceof VoiceError) {
      const err = new AuthError(e.code === "voice_busy" ? 429 : 503, e.code);
      if (e.retryAfter) err.retryAfter = e.retryAfter;
      err.state = e.state;
      throw err;
    }
    throw e;
  }
});
route("POST", "/api/stt", "voice", async ({ form, principal }) => {
  try {
    return await transcribeAudio(principal.adminId, form?.get("file"), {
      language: String(form?.get("language") || "pt").split("-")[0],
    });
  } catch (e) {
    if (e?.status && e?.code) throw e;
    throw new AuthError(503, "stt_unavailable");
  }
});
route("POST", "/api/voice/clone", "settings:write", async ({ form, principal }) => {
  const adminId = me(principal);
  if (!adminId) throw new AuthError(403, "owner_required");
  const r = await cloneVoice(form.get("file"), form.get("engine"), adminId);
  updateSettings(
    { voice: { clonedVoiceId: r.voiceId, clonedEngine: r.engine } },
    { adminId, allowGlobal: false },
  );
  return r;
});

// Legacy (unowned) data — human admin only. Metadata only; claims are explicit, atomic, audited.
route("GET", "/api/legacy", "session", () => ({
  resources: legacyInventory(),
  settings: legacySettingsInventory(),
}));
route("POST", "/api/legacy/claim", "session", ({ body, principal }) => {
  try {
    return claimLegacy(principal.adminId, body);
  } catch (e) {
    if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
    throw e;
  }
});
route("POST", "/api/legacy/settings/claim", "session", ({ body, principal }) =>
  claimLegacySettings(principal.adminId, body.confirm),
);

// ---------- D_REC: reauthentication + controlled ownership transfer ----------
route("POST", "/api/auth/reauth", "session", ({ body, principal }) =>
  auth.reauth(principal, body.password),
);
route("GET", "/api/ownership/inactive", "session", () => inactiveAdminInventory());
route("POST", "/api/ownership/transfer", "session", ({ body, principal }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  if (body.confirm !== "TRANSFERIR") throw new AuthError(400, "confirmation_required");
  try {
    return transferResources(principal.adminId, body);
  } catch (e) {
    if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
    throw e;
  }
});
// D_REC-2: MANUAL-ONLY purge (no retention deadlines). Reauth + explicit confirmation required.
route("GET", "/api/ownership/purge", "session", () => listPurgeJobs());
route("POST", "/api/ownership/purge", "session", ({ body, principal }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  if (body.confirm !== "EXPURGAR") throw new AuthError(400, "confirmation_required");
  try {
    return purgeResources(principal.adminId, body);
  } catch (e) {
    if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
    throw e;
  }
});
route("POST", "/api/ownership/purge/:id/resume", "session", ({ params, principal }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  try {
    return resumePurge(params.id, principal.adminId);
  } catch (e) {
    if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
    throw e;
  }
});
route("POST", "/api/ownership/purge/:id/cancel", "session", ({ params, principal }) => {
  if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
  try {
    return cancelPurge(params.id, principal.adminId);
  } catch (e) {
    if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
    throw e;
  }
});

// ---------- Phase 4: e-mail (F4.2/F4.3/F4.5/F4.9) ----------
// The transport is a mock placeholder (see mail-service.js): no provider is contacted, nothing is
// sent. Ownership is enforced in the service (account resolved per adminId); "not yours" and "does
// not exist" are indistinguishable. Reads use `comms:read`; the manual send is human-session only
// and requires the explicit confirmation ENVIAR (D9). No body is ever persisted or audited.
const numParam = (v) => (v === null || v === "" ? undefined : Number(v));
route("GET", "/api/mail/accounts", "comms:read", ({ principal }) => {
  const comms = getSettings(principal.adminId)?.comms || {};
  const list = ACCOUNT_TYPES.filter(
    (t) => comms[t] && comms[t].enabled !== false && typeof comms[t] === "object",
  ).map((t) => redactAccount({ ...comms[t], type: t }));

  const cfConfigured = Boolean(
    process.env.JARVIS_MAILFLARE_API_KEY ||
    process.env.CF_TOKEN ||
    process.env.JARVIS_MAILFLARE_URL ||
    process.env.JARVIS_MAIL_TRANSPORT === "cloudflare",
  );

  if (comms.cloudflare?.enabled !== false) {
    const cf = getMailService().resolveAccount?.(principal.adminId, "cloudflare");
    if (cf && (cf.apiKey || cfConfigured)) {
      const redacted = redactAccount({ ...cf, type: "cloudflare" });
      const cfIdx = list.findIndex((a) => a.type === "cloudflare");
      if (cfIdx >= 0) {
        list[cfIdx] = redacted;
        // Se Cloudflare for o transporte primário pelo .env, prioriza no topo
        if (
          process.env.JARVIS_MAIL_TRANSPORT === "cloudflare" ||
          process.env.JARVIS_MAILFLARE_URL
        ) {
          list.splice(cfIdx, 1);
          list.unshift(redacted);
        }
      } else {
        if (
          process.env.JARVIS_MAIL_TRANSPORT === "cloudflare" ||
          process.env.JARVIS_MAILFLARE_URL
        ) {
          list.unshift(redacted);
        } else {
          list.push(redacted);
        }
      }
    }
  }
  return list;
});
route("DELETE", "/api/mail/:account", "session", ({ params, principal }) => {
  const account = params.account;
  if (!ACCOUNT_TYPES.includes(account)) throw new MailError(400, "invalid_account");
  updateSettings({ comms: { [account]: null } }, { adminId: me(principal), allowGlobal: false });
  audit("mail.account_removed", { account, adminId: me(principal) });
  return { ok: true, removed: account };
});
// P1-B: prova conectividade e autenticação IMAP/SMTP SEM enviar mensagem. Sessão humana + CSRF.
// Falha de conexão é RESULTADO do teste (200 com estados), não erro do servidor; configuração
// incompleta é erro de validação (400). Nenhuma credencial ou texto do provedor é retornado.
route("POST", "/api/mail/:account/test-connection", "session", ({ params, principal }) =>
  getMailService().testConnection(principal.adminId, params.account),
);
route("GET", "/api/mail/:account/messages", "comms:read", ({ params, query, principal }) =>
  getMailService().list(principal.adminId, params.account, {
    limit: numParam(query.get("limit")),
    offset: numParam(query.get("offset")),
  }),
);
route("GET", "/api/mail/:account/search", "comms:read", ({ params, query, principal }) => {
  // Forward every non-paging parameter so the core can reject forbidden/unknown filters explicitly.
  const criteria = {};
  for (const [k, v] of query) {
    if (k === "limit" || k === "offset") continue;
    criteria[k] = k === "unseen" ? v === "true" : v;
  }
  return getMailService().search(principal.adminId, params.account, criteria, {
    limit: numParam(query.get("limit")),
    offset: numParam(query.get("offset")),
  });
});
route("GET", "/api/mail/:account/messages/:id", "comms:read", ({ params, principal }) =>
  getMailService().read(principal.adminId, params.account, params.id),
);
route("POST", "/api/mail/:account/send", "session", ({ params, body, principal }) =>
  getMailService().send(principal.adminId, params.account, body),
);
// ---------- PR-M1: arquivo local completo do Gmail (somente leitura) ----------
// Conta com ID próprio por admin; senha de app cifrada e nunca devolvida. Conectar,
// testar, sincronizar e pausar são sessão humana; listar/buscar/ler usam comms:read.
// Nada aqui envia nem organiza (PR-M2). Erros saem como código fechado, sem texto do
// provedor e sem credencial.
const mailArchiveRoute = (fn) => async (ctx) => {
  try {
    return await fn(ctx);
  } catch (e) {
    if (e instanceof MailArchiveError) throw new AuthError(e.status, e.code);
    throw e;
  }
};
route(
  "GET",
  "/api/mail-archive/accounts",
  "comms:read",
  mailArchiveRoute(({ principal }) => getMailArchive().listAccounts(principal.adminId)),
);
route(
  "POST",
  "/api/mail-archive/accounts/gmail",
  "session",
  mailArchiveRoute(({ body, principal }) =>
    getMailArchive().createGmailAccount(principal.adminId, body || {}),
  ),
);
route(
  "DELETE",
  "/api/mail-archive/accounts/:id",
  "session",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().disconnectAccount(principal.adminId, params.id),
  ),
);
route(
  "POST",
  "/api/mail-archive/accounts/:id/test-connection",
  "session",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().testConnection(principal.adminId, params.id),
  ),
);
route(
  "POST",
  "/api/mail-archive/accounts/:id/sync",
  "session",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().syncAccount(principal.adminId, params.id),
  ),
);
route(
  "POST",
  "/api/mail-archive/accounts/:id/pause",
  "session",
  mailArchiveRoute(({ params, body, principal }) =>
    getMailArchive().setPaused(principal.adminId, params.id, body?.paused !== false),
  ),
);
route(
  "GET",
  "/api/mail-archive/accounts/:id/search",
  "comms:read",
  mailArchiveRoute(({ params, query, principal }) =>
    getMailArchive().search(principal.adminId, params.id, {
      q: query.get("q") || undefined,
      from: query.get("from") || undefined,
      since: query.get("since") || undefined,
      before: query.get("before") || undefined,
      label: query.get("label") || undefined,
      folder: query.get("folder") || undefined,
      hasAttachment: query.has("hasAttachment") ? query.get("hasAttachment") === "true" : undefined,
      limit: numParam(query.get("limit")),
      offset: numParam(query.get("offset")),
    }),
  ),
);
route(
  "GET",
  "/api/mail-archive/accounts/:id/messages/:messageId",
  "comms:read",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().readMessage(principal.adminId, params.id, params.messageId),
  ),
);

// PR-M2: envio aprovado + organização. Preparar envio (sessão humana ou agente)
// nunca envia: enfileira aprovação D9 com fingerprint; a resolução executa.
// Organização direta do painel é imediata até o limiar do núcleo; lote grande e
// lixeira em lote enfileiram aprovação. Estados sent/failed/unknown são listáveis.
route(
  "POST",
  "/api/mail-archive/accounts/:id/send/prepare",
  "session",
  mailArchiveRoute(({ params, body, principal }) => {
    const outgoing = getMailArchive().prepareSend(principal.adminId, params.id, body || {});
    const summary =
      `Enviar e-mail Gmail para ${outgoing.to.join(", ")}: ${outgoing.subject}`.slice(0, 500);
    const approvalId = queueApproval(
      {
        command: summary,
        action: { kind: "gmail_send", outgoingId: outgoing.id, fingerprint: outgoing.fingerprint },
      },
      principal.adminId,
    );
    return { outgoing, approvalId, state: "pending_approval" };
  }),
);
route(
  "GET",
  "/api/mail-archive/accounts/:id/outgoing",
  "comms:read",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().listOutgoing(principal.adminId, params.id),
  ),
);
route(
  "POST",
  "/api/mail-archive/outgoing/:id/remote-draft",
  "session",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().saveRemoteDraft(principal.adminId, params.id),
  ),
);
route(
  "POST",
  "/api/mail-archive/outgoing/:id/reconcile",
  "session",
  mailArchiveRoute(({ params, principal }) =>
    getMailArchive().reconcileSend(principal.adminId, params.id),
  ),
);
route(
  "POST",
  "/api/mail-archive/accounts/:id/organize",
  "session",
  mailArchiveRoute(async ({ params, body, principal }) => {
    const request = getMailArchive().prepareOrganize(principal.adminId, params.id, body || {});
    if (!request.requiresApproval)
      return getMailArchive().executeOrganize(principal.adminId, request.id, request.fingerprint);
    const summary =
      `Organizar Gmail: ${request.action} em ${request.count} mensagem(ns)${request.target ? ` → ${request.target}` : ""}`.slice(
        0,
        500,
      );
    const approvalId = queueApproval(
      {
        command: summary,
        action: { kind: "gmail_organize", requestId: request.id, fingerprint: request.fingerprint },
      },
      principal.adminId,
    );
    return { ...request, approvalId, state: "pending_approval" };
  }),
);
// Drafts for human approval (D9): created by an agent/bot tool, reviewed and confirmed by a human.
// The body lives only in process memory (mail-drafts.js) — never persisted, never audited.
const draftView = (d) => ({
  ...d,
  createdAt: new Date(d.createdAt).toISOString(),
  expiresAt: new Date(d.expiresAt).toISOString(),
});
route("GET", "/api/mail/drafts", "session", ({ principal }) =>
  getDraftStore().list(principal.adminId).map(draftView),
);
route("GET", "/api/mail/drafts/:id", "session", ({ params, principal }) => {
  const d = getDraftStore().get(params.id, principal.adminId);
  if (!d) throw new AuthError(404, "not_found");
  return draftView(d);
});
route("DELETE", "/api/mail/drafts/:id", "session", ({ params, principal }) => {
  if (!getDraftStore().cancel(params.id, principal.adminId)) throw new AuthError(404, "not_found");
  return { ok: true };
});
// P1-A: human-created drafts live in the SAME transient store (D9). Creating or editing a draft is
// NOT an authorisation to send: the send still requires a human `POST /:id/send` with ENVIAR, the
// body is never persisted and the TTL semantics stay identical to agent-created drafts.
/** Map a MailError from `validateOutgoing` onto the route contract without exposing internals. */
const rejectBadDraftInput = (e) => {
  if (e instanceof MailError) throw new AuthError(e.status, e.code);
  throw e;
};
route("POST", "/api/mail/drafts", "session", ({ body, principal }) => {
  const account = String(body?.account ?? "");
  // The account must resolve FOR THIS ADMIN (ownership) — otherwise composition is meaningless.
  const resolved =
    getSettings(principal.adminId)?.comms?.[account] ||
    getMailService().resolveAccount?.(principal.adminId, account);
  if (!resolved || resolved.enabled === false) throw new AuthError(400, "invalid_account");
  let outgoing;
  try {
    outgoing = validateOutgoing({ to: body?.to, subject: body?.subject, body: body?.body });
  } catch (e) {
    rejectBadDraftInput(e);
  }
  const { id, expiresAt } = getDraftStore().put({
    adminId: principal.adminId,
    account,
    to: outgoing.to,
    subject: outgoing.subject,
    body: outgoing.text,
  });
  audit("mail.draft_created", { admin: principal.adminId, status: "pending_review" });
  return { id, state: "pending", account, to: outgoing.to, subject: outgoing.subject, expiresAt };
});
route("PUT", "/api/mail/drafts/:id", "session", ({ params, body, principal }) => {
  let outgoing;
  try {
    outgoing = validateOutgoing({ to: body?.to, subject: body?.subject, body: body?.body });
  } catch (e) {
    rejectBadDraftInput(e);
  }
  const edited = getDraftStore().edit(params.id, principal.adminId, {
    to: outgoing.to,
    subject: outgoing.subject,
    body: outgoing.text,
  });
  if (!edited) throw new AuthError(404, "not_found"); // terminal, foreign and unknown alike
  audit("mail.draft_edited", { admin: principal.adminId, status: "pending_review" });
  return edited;
});
route("POST", "/api/mail/drafts/:id/send", "session", async ({ params, body, principal }) => {
  if (body.confirm !== "ENVIAR") throw new AuthError(400, "confirmation_required");
  const pending = getDraftStore().get(params.id, principal.adminId);
  if (!pending || pending.state !== "pending") throw new AuthError(404, "not_found");
  getMailService().peekRate(principal.adminId, pending.account, "send"); // reject before consuming the draft
  const draft = getDraftStore().claim(params.id, principal.adminId); // single-use claim, before sending
  if (!draft) throw new AuthError(404, "not_found");
  try {
    const result = await getMailService().send(principal.adminId, draft.account, {
      to: draft.to,
      subject: draft.subject,
      body: draft.body,
      confirm: "ENVIAR",
    });
    getDraftStore().settle(params.id, principal.adminId, "sent");
    return { ...result, state: "sent" };
  } catch (e) {
    // Ambiguous provider result → `unknown`: the message MAY have gone out, so never invite a resend.
    getDraftStore().settle(
      params.id,
      principal.adminId,
      e?.outcome === "unknown" ? "unknown" : "failed",
    );
    throw e;
  }
});

// Rejeições do webhook público não podem virar uma linha de auditoria permanente por
// requisição: `audit` é append-only e o SQLite cresceria sem teto com POSTs anônimos.
// No máximo uma linha por (status, IP) a cada 60 s, com a contagem suprimida.
const webhookRejections = new Map();
function auditWebhookRejection(status, ip) {
  const key = `${status}|${ip || "?"}`;
  const now = Date.now();
  const prev = webhookRejections.get(key);
  if (prev && now - prev.at < 60_000) {
    prev.n += 1;
    return;
  }
  audit("agentmail.webhook_rejected", {
    status,
    account: "agentmail",
    suppressed: prev ? prev.n : 0,
  });
  if (!webhookRejections.has(key) && webhookRejections.size >= 512) {
    webhookRejections.delete(webhookRejections.keys().next().value);
  }
  webhookRejections.set(key, { at: now, n: 0 });
}

// ---------- AgentMail (integração server-side; ver server/agentmail.js) ----------
// Webhook `message.received` (Svix): rota PÚBLICA por natureza — AgentMail que entrega — mas
// autenticada pela assinatura HMAC do envelope e dedupe por svix-id. O choke point continua sendo
// a única porta de auth: qualquer desvio de assinatura/segredo é 400/503 fail-closed.
route(
  "POST",
  "/api/integrations/agentmail/webhook",
  "public",
  ({ rawBody: raw, req }) => {
    const ip = req?.socket?.remoteAddress;
    const cfg = agentMailConfig();
    if (!cfg.enabled) {
      auditWebhookRejection("integration_disabled", ip);
      throw new AuthError(503, "integration_disabled");
    }
    if (!cfg.webhookSecret) {
      auditWebhookRejection("secret_missing", ip);
      throw new AuthError(503, "integration_unconfigured");
    }
    const svixId = req.headers["svix-id"];
    const verified = verifySvixSignature(raw, req.headers, cfg.webhookSecret);
    if (!verified) {
      auditWebhookRejection(svixId ? "bad_signature" : "missing_headers", ip);
      throw new AuthError(400, "invalid_signature");
    }
    let evt = null;
    try {
      evt = JSON.parse(raw.toString("utf8"));
    } catch {
      auditWebhookRejection("bad_json", ip);
      throw new AuthError(400, "invalid_json");
    }
    const m = evt?.message ?? {};
    const dup = insertAgentMailEvent({
      svixId,
      eventType: evt?.event_type,
      eventId: evt?.event_id,
      inboxId: m.inbox_id,
      threadId: m.thread_id,
      messageId: m.message_id,
      from: m.from,
      subject: m.subject,
      to: m.to,
      receivedAt: m.created_at ?? m.timestamp,
    });
    audit(dup ? "agentmail.webhook_received" : "agentmail.webhook_duplicate", {
      status: "accepted",
      account: "agentmail",
      type: String(evt?.event_type ?? "").slice(0, 64),
    });
    return { ok: true, duplicated: !dup };
  },
  { raw: true },
);

// Diagnóstico da integração (somente sessão verificada): SEM extrair segredos — só presença.
route("GET", "/api/integrations/agentmail/status", "session", ({ principal }) => {
  const cfg = agentMailConfig(process.env, getSettings(principal.adminId));
  return {
    enabled: cfg.enabled,
    hasApiKey: !!cfg.apiKey,
    hasWebhookSecret: !!cfg.webhookSecret,
    inboxId:
      cfg.inboxId && owns(principal.adminId, "agentmail_inbox", cfg.inboxId) ? cfg.inboxId : null,
    inboxClaimed: !!cfg.inboxId && owns(principal.adminId, "agentmail_inbox", cfg.inboxId),
    webhookId: cfg.webhookId || null,
  };
});

// Inbox ownership is an explicit claim, never inferred from the shared organization API key.
route("POST", "/api/integrations/agentmail/inbox/claim", "session", ({ body, principal }) => {
  try {
    return claimAgentMailInbox(principal.adminId, body);
  } catch (e) {
    if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
    throw e;
  }
});

// Registro do webhook na AgentMail (sessão verificada): cria a assinatura nacional na org e
// grava o segredo retornado direto no global_settings — o segredo nunca passa pela resposta.
route(
  "POST",
  "/api/integrations/agentmail/webhook-register",
  "session",
  async ({ body, principal }) => {
    const publicUrl = String(body?.publicUrl || "").trim();
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?\/api\/integrations\/agentmail\/webhook$/.test(publicUrl))
      throw new AuthError(400, "invalid_public_url");
    const cfg = agentMailConfig(process.env, getSettings(principal.adminId));
    if (!cfg.enabled || !cfg.apiKey) throw new AuthError(400, "integration_missing_apikey");
    if (!cfg.inboxId || !owns(principal.adminId, "agentmail_inbox", cfg.inboxId))
      throw new AuthError(403, "inbox_not_owned");
    const client = createAgentMailClient(cfg);
    const webhook = await client.createWebhook(publicUrl, ["message.received"]);
    const data = { enabled: true, webhookId: String(webhook?.webhook_id ?? webhook?.id ?? "") };
    if (webhook?.secret) data.webhookSecret = String(webhook.secret);
    // allowGlobal integral: o chokepoint desta rota já garante isVerifiedAdmin (acesso "session").
    updateSettings({ integrations: { agentmail: data } });
    audit("agentmail.webhook_registered", {
      status: data.webhookId ? "registered" : "registered_no_id",
    });
    return { webhookId: data.webhookId, secretStored: !!data.webhookSecret, publicUrl };
  },
);

// Histórico de eventos recebidos (metadados, ordem cronológica decrescente): leitura por escopo.
route("GET", "/api/integrations/agentmail/events", "comms:read", ({ query, principal }) => {
  const limit = Number(query.get("limit"));
  return { events: listAgentMailEvents({ adminId: principal.adminId, limit }) };
});

// Caixa AgentMail pela mesma conta de ferramentas (leitura on-demand; conteúdo sanitizado a jusante
// quando usado como ferramenta — aqui é rota bruta da API): escopo comms:read, session/token.
route("GET", "/api/integrations/agentmail/messages", "comms:read", async ({ query, principal }) => {
  const cfg = agentMailConfig(process.env, getSettings(principal.adminId));
  if (!cfg.enabled || !cfg.apiKey) throw new AuthError(400, "integration_missing_apikey");
  const inboxId = cfg.inboxId;
  if (!inboxId || !owns(principal.adminId, "agentmail_inbox", inboxId))
    throw new AuthError(403, "inbox_not_owned");
  if (query.has("inbox") && query.get("inbox") !== inboxId)
    throw new AuthError(404, "inbox_not_found");
  const page = await getAgentMailClient().listMessages(inboxId, {
    limit: Math.max(1, Math.min(Number(query.get("limit")) || 10, 50)),
  });
  // Lista traz metadados apenas (como na referencia da API). Corpo só via get_message sob demanda.
  return { inboxId, messages: page?.messages ?? [], count: page?.count ?? 0 };
});

// ---------- Cost Dashboard API (FinOps) ----------
// Endpoints para rastreamento de custos de LLM por provedor, conversa e run.
route("GET", "/api/cost/summary", "audit:read", async ({ query, principal }) => {
  const adminId = me(principal);
  const { db } = await import("./db.js");

  const since = query.get("since") || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const until = query.get("until") || new Date().toISOString();
  const provider = query.get("provider");
  const model = query.get("model");

  let where = "admin_id = ? AND created_at >= ? AND created_at <= ?";
  const params = [adminId, since, until];

  if (provider) {
    where += " AND provider = ?";
    params.push(provider);
  }
  if (model) {
    where += " AND model = ?";
    params.push(model);
  }

  const rows = db
    .prepare(
      `
    SELECT
      provider,
      model,
      COUNT(*) as requests,
      SUM(input_tokens) as input_tokens,
      SUM(output_tokens) as output_tokens,
      SUM(total_tokens) as total_tokens,
      SUM(cost_usd) as cost_usd,
      MIN(created_at) as first_request,
      MAX(created_at) as last_request
    FROM cost_entries
    WHERE ${where}
    GROUP BY provider, model
    ORDER BY cost_usd DESC
  `,
    )
    .all(...params);

  const totals = db
    .prepare(
      `
    SELECT
      COUNT(*) as requests,
      SUM(input_tokens) as input_tokens,
      SUM(output_tokens) as output_tokens,
      SUM(total_tokens) as total_tokens,
      SUM(cost_usd) as cost_usd
    FROM cost_entries
    WHERE ${where}
  `,
    )
    .get(...params);

  return { summary: rows, totals };
});

route("GET", "/api/cost/by-conversation", "audit:read", async ({ query, principal }) => {
  const adminId = me(principal);
  const { db } = await import("./db.js");

  const since = query.get("since") || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const until = query.get("until") || new Date().toISOString();
  const limit = Math.min(Number(query.get("limit")) || 50, 200);
  const offset = Number(query.get("offset")) || 0;

  const rows = db
    .prepare(
      `
    SELECT
      conversation_id,
      COUNT(*) as requests,
      SUM(total_tokens) as total_tokens,
      SUM(cost_usd) as cost_usd,
      MIN(created_at) as first_request,
      MAX(created_at) as last_request
    FROM cost_entries
    WHERE admin_id = ? AND conversation_id IS NOT NULL AND created_at >= ? AND created_at <= ?
    GROUP BY conversation_id
    ORDER BY cost_usd DESC
    LIMIT ? OFFSET ?
  `,
    )
    .all(adminId, since, until, limit, offset);

  const total = db
    .prepare(
      `
    SELECT COUNT(DISTINCT conversation_id) as total
    FROM cost_entries
    WHERE admin_id = ? AND conversation_id IS NOT NULL AND created_at >= ? AND created_at <= ?
  `,
    )
    .get(adminId, since, until);

  return { conversations: rows, total: total.total, limit, offset };
});

route("GET", "/api/cost/by-run", "audit:read", async ({ query, principal }) => {
  const adminId = me(principal);
  const { db } = await import("./db.js");

  const since = query.get("since") || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const until = query.get("until") || new Date().toISOString();
  const limit = Math.min(Number(query.get("limit")) || 50, 200);
  const offset = Number(query.get("offset")) || 0;

  const rows = db
    .prepare(
      `
    SELECT
      run_id,
      COUNT(*) as requests,
      SUM(total_tokens) as total_tokens,
      SUM(cost_usd) as cost_usd,
      MIN(created_at) as first_request,
      MAX(created_at) as last_request
    FROM cost_entries
    WHERE admin_id = ? AND run_id IS NOT NULL AND created_at >= ? AND created_at <= ?
    GROUP BY run_id
    ORDER BY cost_usd DESC
    LIMIT ? OFFSET ?
  `,
    )
    .all(adminId, since, until, limit, offset);

  const total = db
    .prepare(
      `
    SELECT COUNT(DISTINCT run_id) as total
    FROM cost_entries
    WHERE admin_id = ? AND run_id IS NOT NULL AND created_at >= ? AND created_at <= ?
  `,
    )
    .get(adminId, since, until);

  return { runs: rows, total: total.total, limit, offset };
});

route("GET", "/api/cost/timeseries", "audit:read", async ({ query, principal }) => {
  const adminId = me(principal);
  const { db } = await import("./db.js");

  const since = query.get("since") || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const until = query.get("until") || new Date().toISOString();
  const granularity = query.get("granularity") || "hour"; // hour, day

  const dateFormat = granularity === "day" ? "%Y-%m-%d" : "%Y-%m-%d %H:00:00";

  const rows = db
    .prepare(
      `
    SELECT
      strftime('${dateFormat}', created_at) as period,
      provider,
      model,
      COUNT(*) as requests,
      SUM(input_tokens) as input_tokens,
      SUM(output_tokens) as output_tokens,
      SUM(total_tokens) as total_tokens,
      SUM(cost_usd) as cost_usd
    FROM cost_entries
    WHERE admin_id = ? AND created_at >= ? AND created_at <= ?
    GROUP BY period, provider, model
    ORDER BY period ASC
  `,
    )
    .all(adminId, since, until);

  return { timeseries: rows, granularity };
});

route("GET", "/api/cost/providers", "audit:read", async ({ principal }) => {
  const adminId = me(principal);
  const { db } = await import("./db.js");

  const rows = db
    .prepare(
      `
    SELECT DISTINCT provider, model
    FROM cost_entries
    WHERE admin_id = ?
    ORDER BY provider, model
  `,
    )
    .all(adminId);

  return { providers: rows };
});

// ---------------------------------------------------------------------------
// OpenFilm: projetos de filme locais (film.html). Ownership `openfilm_project` —
// 404 para alheio. A mídia renderizada (exports/) é a ÚNICA coisa servida,
// com Range e content-type fixado pela whitelist — nunca .html/.js/.json do
// projeto (decisão do review: film.html/cenas são código, não mídia).
// Nenhuma rota nova na lista pública.
// ---------------------------------------------------------------------------
route("POST", "/api/openfilm/projects", "media:generate", async ({ principal }) => {
  const { createProject } = await import("./openfilm.js");
  return createProject(principal);
});

route("GET", "/api/openfilm/projects", "media:read", async ({ principal }) => {
  const { listProjects } = await import("./openfilm.js");
  return { projects: listProjects(me(principal)) };
});

route("GET", "/api/openfilm/projects/:id", "media:read", async ({ params, principal }) => {
  const { getProject } = await import("./openfilm.js");
  return getProject(me(principal), String(params.id || ""));
});

route(
  "POST",
  "/api/openfilm/projects/:id/render",
  "media:generate",
  async ({ params, principal }) => {
    const { requestRender } = await import("./openfilm.js");
    return requestRender(principal, String(params.id || ""));
  },
);

route("GET", "/api/openfilm/projects/:id/exports", "media:read", async ({ params, principal }) => {
  const { listExports } = await import("./openfilm.js");
  return { exports: listExports(me(principal), String(params.id || "")) };
});

route(
  "GET",
  "/api/openfilm/projects/:id/exports/:file",
  "media:read",
  async ({ params, principal, req, res }) => {
    const { exportPath } = await import("./openfilm.js");
    streamLocalMedia(
      req,
      res,
      exportPath(me(principal), String(params.id || ""), String(params.file || "")),
    );
    return { __stream: true };
  },
);

// ---------- authentication + authorization (single choke point) ----------
function authenticate(req) {
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
  if (bearer) return { principal: auth.validateServiceToken(bearer), via: "token" };
  return { principal: auth.validateSession(readCookie(req)), via: "cookie" };
}

export function createApp(opts = {}) {
  setMailTransport(opts.mailTransport); // default: the mock placeholder transport
  setDraftStore(opts.draftStore);

  // Ingresso: por padrão o serviço escuta no IP do próprio container na rede Docker
  // compartilhada, então QUALQUER container vizinho alcança a API. Quando a allowlist é
  // configurada (JARVIS_TRUSTED_PEERS / JARVIS_TRUSTED_PEER_HOSTS), só o proxy e o host
  // passam; o resto recebe 403 antes de qualquer autenticação.
  const OWN_IPS = new Set(
    Object.values(networkInterfaces())
      .flat()
      .filter(Boolean)
      .map((i) => String(i.address).replace(/^::ffff:/, "")),
  );
  const EXPLICIT_PEERS = new Set(
    (process.env.JARVIS_TRUSTED_PEERS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const PEER_HOSTS = (process.env.JARVIS_TRUSTED_PEER_HOSTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const PEER_ENFORCED = EXPLICIT_PEERS.size > 0 || PEER_HOSTS.length > 0;
  let peerHostIps = new Set();
  let peerHostAt = 0;
  async function peerAllowed(raw) {
    if (!PEER_ENFORCED) return true;
    const ip = String(raw || "").replace(/^::ffff:/, "");
    if (!ip || ip === "127.0.0.1" || ip === "::1" || OWN_IPS.has(ip)) return true;
    if (EXPLICIT_PEERS.has(ip)) return true;
    if (PEER_HOSTS.length) {
      if (Date.now() - peerHostAt > 30_000) {
        peerHostAt = Date.now();
        const found = new Set();
        await Promise.all(
          PEER_HOSTS.map(async (h) => {
            try {
              (await dnsPromises.resolve4(h)).forEach((x) => found.add(x));
            } catch {}
          }),
        );
        if (found.size) peerHostIps = found; // mantém o último conjunto válido
      }
      if (peerHostIps.has(ip)) return true;
    }
    return false;
  }
  const peerDenied = new Map();
  function notePeerDenied(ip) {
    const now = Date.now();
    const prev = peerDenied.get(ip);
    if (prev && now - prev.at < 60_000) {
      prev.n += 1;
      return;
    }
    audit("http.peer_denied", { ip: String(ip || "?"), suppressed: prev ? prev.n : 0 });
    if (!peerDenied.has(ip) && peerDenied.size >= 256)
      peerDenied.delete(peerDenied.keys().next().value);
    peerDenied.set(ip, { at: now, n: 0 });
  }

  const srv = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (!(await peerAllowed(req.socket.remoteAddress))) {
      notePeerDenied(req.socket.remoteAddress);
      return send(res, 403, { error: "peer_not_allowed" }, undefined);
    }
    if (!trusted(origin)) return send(res, 403, { error: "origin_not_allowed" }, undefined);
    if (req.method === "OPTIONS") return send(res, 204, "", origin, "text/plain");
    const url = new URL(req.url, "http://127.0.0.1");
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: "not_found" }, origin);
    try {
      let principal = null;
      if (r.access !== "public") {
        const a = authenticate(req);
        principal = a.principal;
        if (!principal) return send(res, 401, { error: "unauthenticated" }, origin);
        // CSRF: cookie sessions must echo the session-bound token on every state change.
        if (
          a.via === "cookie" &&
          MUTATING.has(req.method) &&
          !eq(req.headers["x-jarvis-csrf"], principal.csrf)
        ) {
          audit("authz.csrf_rejected", { route: r.pattern });
          return send(res, 403, { error: "csrf" }, origin);
        }
        const ok = r.access === "session" ? isVerifiedAdmin(principal) : can(principal, r.access);
        if (!ok) {
          audit("authz.denied", { route: r.pattern, need: r.access, principal: principal.type });
          return send(res, 403, { error: "forbidden", need: r.access }, origin);
        }
        // F-004: teto por credencial, depois da autorização — nunca é a única barreira de um
        // recurso, e rotas públicas (health/login) ficam fora. A chave é a credencial, não o IP:
        // um token comprometido não penaliza o admin nem outro dispositivo do mesmo NAT.
        const cls = routeClass(url.pathname);
        const limit = RATE_LIMITER.hit(principal.sessionHash ?? principal.tokenId ?? "anon", cls);
        if (!limit.allowed) {
          audit("http.rate_limited", { route: r.pattern, class: cls });
          res.setHeader("retry-after", String(limit.retryAfter));
          return send(
            res,
            429,
            { error: "rate_limited", retryAfter: limit.retryAfter, class: cls },
            origin,
          );
        }
      } else {
        // Rotas públicas não têm credencial, então o teto é por IP de origem. Sem isto, um
        // anônimo pode inundar /api/auth/login, /api/auth/setup e os webhooks — e cada
        // rejeição de webhook grava auditoria (append-only), crescendo o SQLite sem limite.
        const ip = req.socket.remoteAddress || "anon";
        const limit = RATE_LIMITER.hit(ip, "public");
        if (!limit.allowed) {
          audit("http.rate_limited", { route: r.pattern, class: "public" });
          res.setHeader("retry-after", String(limit.retryAfter));
          return send(
            res,
            429,
            { error: "rate_limited", retryAfter: limit.retryAfter, class: "public" },
            origin,
          );
        }
      }
      const ct = req.headers["content-type"] || "";
      let body = {},
        form = null,
        rawBody = null;
      if (ct.includes("multipart/form-data")) {
        if (Number(req.headers["content-length"] || 0) > MAX_UPLOAD)
          throw new AuthError(413, "payload_too_large");
        form = await readLimitedForm(req, url, MAX_UPLOAD);
      } else if (r.raw && req.method !== "GET" && req.method !== "DELETE") {
        if (Number(req.headers["content-length"] || 0) > MAX_BODY)
          throw new AuthError(413, "payload_too_large");
        rawBody = await readRawLimited(req, MAX_BODY);
      } else if (req.method !== "GET" && req.method !== "DELETE") body = await readJson(req);
      const m = url.pathname.match(r.re);
      const out = await r.fn({
        params: m.groups || {},
        query: url.searchParams,
        body,
        form,
        rawBody,
        principal,
        req,
        res,
      });
      if (out?.__stream) return; // resposta já concluída pelo handler (NDJSON de progresso)
      const extra = res.setCookie ? { "set-cookie": res.setCookie } : undefined;
      if (out?.__redirect) {
        res.writeHead(303, {
          location: out.__redirect,
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        });
        return res.end();
      }
      if (out?.__raw) return send(res, 200, out.__raw, origin, out.__type, extra);
      if (out?.__status)
        return send(
          res,
          out.__status,
          { ...out, __status: undefined },
          origin,
          "application/json",
          extra,
        );
      return send(res, 200, out ?? { ok: true }, origin, "application/json", extra);
    } catch (e) {
      if (
        e instanceof AuthError ||
        (e && typeof e.status === "number" && typeof e.code === "string")
      ) {
        if (e.status === 413) {
          res.setHeader("connection", "close"); // unread body: never reuse this socket
          try {
            req.resume();
          } catch {}
        }
        const extra = e.retryAfter ? { "retry-after": String(e.retryAfter) } : undefined;
        return send(
          res,
          e.status,
          {
            error: e.code,
            ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}),
            // P2-A: estado recuperável (ex.: `warming_up`) para o cliente orientar o usuário.
            ...(e.state ? { state: e.state } : {}),
          },
          origin,
          "application/json",
          extra,
        );
      }
      console.error(`[erro] ${req.method} ${url.pathname}: ${e.message}`); // never logs bodies/headers
      return send(res, 500, { error: "internal_error" }, origin);
    }
  });
  srv.keepAliveTimeout = 60_000;
  srv.headersTimeout = 65_000;
  return srv;
}

// ---------- main ----------
let activeServer = null;
const activeIntervals = [];
let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} recebido — encerrando graciosamente...`);
  const forceTimer = setTimeout(() => {
    console.warn("[shutdown] Timeout atingido — forçando encerramento.");
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  for (const timer of activeIntervals) {
    try {
      clearInterval(timer);
    } catch {
      /* ignore */
    }
  }
  activeIntervals.length = 0;

  if (activeServer) {
    await new Promise((resolveClose) => {
      try {
        activeServer.close(() => resolveClose());
        activeServer.closeIdleConnections?.();
      } catch {
        resolveClose();
      }
    });
    activeServer = null;
  }

  try {
    await shutdownTelemetry();
  } catch (e) {
    console.warn(`[shutdown] Erro ao encerrar telemetria: ${e?.message || e}`);
  }

  try {
    db.close();
  } catch {
    /* already closed or unavailable */
  }

  clearTimeout(forceTimer);
  process.exit(0);
}

const isMain = !!process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain && !process.env.JARVIS_NO_LISTEN) {
  (async () => {
    await initTelemetry(); // OpenTelemetry
    const PORT = Number(process.env.JARVIS_PORT || 7777);
    const HOST = process.env.JARVIS_HOST || "127.0.0.1";
    const boot = auth.ensureBootstrap();
    activeServer = createApp().listen(PORT, HOST, () => {
      console.log(`\n  J.A.R.V.I.S. local ativo em http://${HOST}:${PORT}`);
      console.log(
        "  Painel: http://localhost:8080  (o painel detecta este serviço automaticamente)",
      );
      // Item 0.6: produção sem `Secure` garantido nunca é silenciosa (modo never ou
      // auto sem proxy confiável configurado avisam; ver cookieBootWarning).
      const cookieWarning = cookieBootWarning();
      if (cookieWarning) console.warn(cookieWarning);
      if (boot) {
        console.log("\n  PRIMEIRO ACESSO: nenhum administrador cadastrado.");
        console.log(
          `  O código de configuração (uso único, válido por 15 min) está em: ${boot.file}`,
        );
        console.log(
          "  Abra o arquivo, copie o código e cole no painel. Ao reiniciar o serviço, um novo código é gerado.\n",
        );
      }
    });
    const trackInterval = (fn, ms) => {
      const handle = setInterval(fn, ms);
      handle.unref();
      activeIntervals.push(handle);
      return handle;
    };
    trackInterval(() => auth.purgeAttempts(), 3600_000);
    // PR-M1: polling do arquivo local de e-mail (sem IDLE/push; decisão E5). Só age em
    // contas conectadas e não pausadas; JARVIS_MAIL_ARCHIVE_POLL=0 desliga.
    const mailArchivePolling = startMailArchivePolling();
    if (mailArchivePolling) activeIntervals.push(mailArchivePolling);
    // Retenção da auditoria: arquiva e remove as linhas mais antigas quando a tabela passa do
    // teto (JARVIS_AUDIT_MAX_ROWS, padrão 200k). Sem teto, rota pública poderia encher o disco.
    const auditRetention = () => {
      try {
        runAuditRetention(db, DATA_DIR);
      } catch (e) {
        audit("audit.retention_failed", { error: String(e?.message || e).slice(0, 200) });
      }
    };
    auditRetention();
    trackInterval(auditRetention, 6 * 3600_000);
    startScheduler();
    recoverWorkforceRuns();
    recoverKhJobs();
    recoverWfRuns();
    // Coleta web: execuções órfãs viram partial/failed sem reexecutar efeito externo; a
    // retenção roda diariamente e remove artefatos isolados por proprietário.
    recoverCrawls();
    trackInterval(() => {
      try {
        cleanupCrawls();
      } catch {
        audit("crawl.cleanup_failed", { status: "failed" });
      }
    }, 24 * 3600_000);
    // Tick do Workflow Studio: retoma runs de aprovações resolvidas e waits expirados;
    // tick da Computer Intelligence: ações verification_pending após resolução D9.
    trackInterval(() => tickWfRuns().catch(() => {}), 20_000);
    trackInterval(() => tickCiSessions().catch(() => {}), 20_000);
    registerCiWorkflowNodes(); // nós computer_* no Workflow Engine (Fase 5)
    // Fase 6: turnos multimodais órfãos de reinício falham explicitamente; sessões ociosas
    // além do teto são fechadas e turnos travados falham com código estável (mm_turn_timeout).
    recoverMmTurns();
    trackInterval(() => tickMmSessions().catch(() => {}), 60_000);
    // Fase 7: inteligência proativa — sink de eventos do Workflow Engine, recuperação de
    // oportunidades em execução e tick durável (temporais/expirações/snoozes/reconciliação).
    registerWorkflowEventSink();
    recoverProactive();
    trackInterval(() => tickProactive().catch(() => {}), 30_000);
    // Fase 8: encaminhamento assíncrono de eventos externos aceitos (ingress responde 202
    // após aceitação durável; o Proactive Engine processa no tick — nunca na fila HTTP).
    trackInterval(() => forwardIntegrationEvents(null).catch(() => {}), 15_000);
    // P2: inbound messages run as the admin whose own settings hold the channel credentials.
    const activeAdmins = () =>
      db
        .prepare("SELECT id FROM admins WHERE active = 1")
        .all()
        .map((r) => r.id);
    startTelegramPolling(async (adminId, channel, text) => {
      const principal = {
        type: "channel",
        channel,
        adminId,
        scopes: ["chat", "web", "memories:read"],
      }; // no host/comms from an inbound message
      await Promise.all(triggerByText("message", text, adminId));
      const r = await runAgent({
        messages: [{ role: "user", content: text }],
        autonomy: "confirm",
        principal,
      });
      // Auto-resposta DESABILITADA por padrão: enviar sem aprovação humana é uma política explícita,
      // não um padrão. Só envia quando `comms.<canal>.autoReply === true` estiver configurado, e
      // ainda assim revalida canal+destinatário no momento do envio (impressão digital).
      const cfg = getSettings(adminId).comms?.[channel];
      if (cfg?.autoReply !== true) {
        audit("send_message(auto_reply_skipped)", { channel, reason: "policy_disabled" });
        return;
      }
      const d = describeSend(adminId, channel, r.reply);
      if (!d.ok) {
        audit("send_message(auto_reply_skipped)", { channel, reason: "channel_unavailable" });
        return;
      }
      await sendMessage(
        adminId,
        channel,
        r.reply + (r.pending.length ? "\n\n(Há uma ação aguardando sua aprovação no painel.)" : ""),
        sendFingerprint({
          ...d,
          text:
            r.reply +
            (r.pending.length ? "\n\n(Há uma ação aguardando sua aprovação no painel.)" : ""),
        }),
      );
    }, activeAdmins);
  })(); // fim do async IIFE do main
}

// Graceful shutdown — drain HTTP, clear timers, flush telemetry, close SQLite
process.on("SIGTERM", () => {
  void gracefulShutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void gracefulShutdown("SIGINT");
});
