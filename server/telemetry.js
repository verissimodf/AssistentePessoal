// OpenTelemetry setup for JARVIS — traces, metrics, logs via OTLP.
// Configuração via env: OTEL_EXPORTER_OTLP_ENDPOINT (padrão http://otel-collector:4318)
// OTEL_SERVICE_NAME (padrão jarvis), OTEL_RESOURCE_ATTRIBUTES, OTEL_EXPORTER_OTLP_HEADERS.
// Carregamento preguiçoso — se pacotes não estiverem instalados, telemetria fica desligada sem quebrar o app.

import { APP_VERSION, GIT_COMMIT } from "./build-info.js";

let NodeSDK = null;
let getNodeAutoInstrumentations = null;
let OTLPTraceExporter = null;
let OTLPMetricExporter = null;
let PeriodicExportingMetricReader = null;
// @opentelemetry/resources v3 substituiu a classe Resource por resourceFromAttributes().
// Mantemos os dois para funcionar tanto em v1.x (host) quanto em v3.x (imagem).
let Resource = null;
let resourceFromAttributes = null;
let SEMRESATTRS_SERVICE_NAME = null;
let SEMRESATTRS_SERVICE_VERSION = null;
let SEMRESATTRS_DEPLOYMENT_ENVIRONMENT = null;
let diag = null;
let DiagConsoleLogger = null;
let DiagLogLevel = null;
let traceApi = null;

let otelLoaded = false;
let otelLoadFailed = false;

async function loadOtelModules() {
  if (otelLoaded || otelLoadFailed) return otelLoaded;
  try {
    const [
      { NodeSDK: NSDK },
      { getNodeAutoInstrumentations: GNAI },
      { OTLPTraceExporter: OTE },
      { OTLPMetricExporter: OME },
      { PeriodicExportingMetricReader: PEMR },
      { Resource: RES, resourceFromAttributes: RFA },
      {
        SEMRESATTRS_SERVICE_NAME: SRSN,
        SEMRESATTRS_SERVICE_VERSION: SRSV,
        SEMRESATTRS_DEPLOYMENT_ENVIRONMENT: SRDE,
      },
      { diag: DG, DiagConsoleLogger: DCL, DiagLogLevel: DLL, trace: TRACE },
    ] = await Promise.all([
      import("@opentelemetry/sdk-node"),
      import("@opentelemetry/auto-instrumentations-node"),
      import("@opentelemetry/exporter-trace-otlp-http"),
      import("@opentelemetry/exporter-metrics-otlp-http"),
      import("@opentelemetry/sdk-metrics"),
      import("@opentelemetry/resources"),
      import("@opentelemetry/semantic-conventions"),
      import("@opentelemetry/api"),
    ]);
    NodeSDK = NSDK;
    getNodeAutoInstrumentations = GNAI;
    OTLPTraceExporter = OTE;
    OTLPMetricExporter = OME;
    PeriodicExportingMetricReader = PEMR;
    Resource = RES ?? null;
    resourceFromAttributes = RFA ?? null;
    SEMRESATTRS_SERVICE_NAME = SRSN;
    SEMRESATTRS_SERVICE_VERSION = SRSV;
    SEMRESATTRS_DEPLOYMENT_ENVIRONMENT = SRDE;
    diag = DG;
    DiagConsoleLogger = DCL;
    DiagLogLevel = DLL;
    traceApi = TRACE ?? null;
    otelLoaded = true;
    return true;
  } catch (e) {
    otelLoadFailed = true;
    console.warn(`[telemetry] OpenTelemetry não disponível: ${e.message}`);
    return false;
  }
}

const serviceName = process.env.OTEL_SERVICE_NAME || "jarvis";
const serviceVersion = APP_VERSION || "1.11.0";
const deploymentEnv = process.env.NODE_ENV || "development";
const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://otel-collector:4318";
const otlpHeaders = process.env.OTEL_EXPORTER_OTLP_HEADERS || "";

function parseHeaders(h) {
  const out = {};
  if (!h) return out;
  for (const pair of h.split(",")) {
    const [k, v] = pair.split("=");
    if (k && v) out[k.trim()] = v.trim();
  }
  return out;
}

let sdk = null;
let initialized = false;

const IGNORED_INCOMING_PATHS = new Set(["/api/health", "/api/ready"]);
const IGNORED_OUTGOING_HOSTS = new Set([
  "stt",
  "xtts-service",
  "headroom",
  "freellm",
  "omniroute",
  "ollama-llm",
]);

export async function initTelemetry() {
  if (initialized) return;
  try {
    const ok = await loadOtelModules();
    if (!ok) {
      console.log("[telemetry] OpenTelemetry desativado (pacotes não instalados)");
      return;
    }
    if (process.env.OTEL_DEBUG === "1") {
      diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.DEBUG);
    }
    const attributes = {
      [SEMRESATTRS_SERVICE_NAME]: serviceName,
      [SEMRESATTRS_SERVICE_VERSION]: serviceVersion,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: deploymentEnv,
      "jarvis.commit": GIT_COMMIT || "unknown",
      "jarvis.schema": process.env.SCHEMA_VERSION || "unknown",
    };
    const resource = resourceFromAttributes
      ? resourceFromAttributes(attributes)
      : new Resource(attributes);
    const traceExporter = new OTLPTraceExporter({
      url: `${otlpEndpoint}/v1/traces`,
      headers: parseHeaders(otlpHeaders),
    });
    const metricExporter = new OTLPMetricExporter({
      url: `${otlpEndpoint}/v1/metrics`,
      headers: parseHeaders(otlpHeaders),
    });
    // SDK 0.300+ exige um MetricReader; a opção antiga `metricExporter` é ignorada.
    const metricReader = new PeriodicExportingMetricReader({
      exporter: metricExporter,
    });
    sdk = new NodeSDK({
      resource,
      traceExporter,
      metricReaders: [metricReader],
      instrumentations: [
        getNodeAutoInstrumentations({
          "@opentelemetry/instrumentation-http": {
            ignoreIncomingRequestHook: (request) =>
              IGNORED_INCOMING_PATHS.has(String(request?.url || "").split("?")[0]),
            ignoreOutgoingRequestHook: (options) =>
              IGNORED_OUTGOING_HOSTS.has(
                String(options?.hostname || options?.host || "").split(":")[0],
              ),
          },
        }),
      ],
    });
    sdk.start();
    initialized = true;
    console.log(
      `[telemetry] OpenTelemetry iniciado — service=${serviceName} version=${serviceVersion} env=${deploymentEnv} endpoint=${otlpEndpoint}`,
    );
  } catch (e) {
    // Telemetria é acessória: nunca deve derrubar a API.
    sdk = null;
    initialized = false;
    console.warn(`[telemetry] Falha ao inicializar (seguindo sem telemetria): ${e.message}`);
  }
}

export async function shutdownTelemetry() {
  if (!initialized || !sdk) return;
  try {
    await sdk.shutdown();
    console.log("[telemetry] OpenTelemetry desligado");
  } catch (e) {
    console.warn(`[telemetry] Erro no shutdown: ${e.message}`);
  }
}

const SENSITIVE_ATTR_TOKENS = new Set([
  "prompt",
  "content",
  "message",
  "messages",
  "body",
  "input",
  "output",
  "reply",
  "reasoning",
  "token",
  "secret",
  "password",
  "authorization",
  "apikey",
  "key",
  "cookie",
  "email",
  "user",
  "url",
  "baseurl",
  "header",
  "headers",
  "credential",
  "credentials",
  "query",
]);

function isSensitiveAttrKey(key) {
  const normalized = String(key || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
  return normalized
    .split(/[.\-_:\/]+/)
    .filter(Boolean)
    .some((part) => SENSITIVE_ATTR_TOKENS.has(part));
}

function redactPiiString(value, maxLen = 200) {
  const cleaned = String(value ?? "")
    .replace(/\bhttps?:\/\/[^\s"'`<>]+/gi, "[redacted-url]")
    .replace(/\benc:[^\s"'`<>]+/gi, "[redacted-enc]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted-token]")
    .replace(/\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/gi, "[redacted-email]");
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/** Sanitiza mensagens de erro antes de enviá-las a spans ou telemetria. */
export function sanitizeErrorMessage(err) {
  if (err === null || err === undefined) return "";
  const raw = err instanceof Error ? err.message : String(err);
  return redactPiiString(raw, 240);
}

/** Remove chaves de conteúdo/segredo/PII e higieniza strings para atributos de span sem PII. */
export function sanitizeAttributes(attributes) {
  const out = {};
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) return out;
  for (const [key, val] of Object.entries(attributes)) {
    if (!key || isSensitiveAttrKey(key)) continue;
    if (typeof val === "string") {
      out[key] = redactPiiString(val, 200);
    } else if (typeof val === "number") {
      if (Number.isFinite(val)) out[key] = val;
    } else if (typeof val === "boolean" || val === null) {
      out[key] = val;
    }
  }
  return out;
}

let spanObserverForTest = null;
/** Hook opcional somente para testes verificarem atributos e status sanitizados em spans. */
export function __setSpanObserverForTest(fn) {
  spanObserverForTest = typeof fn === "function" ? fn : null;
}

function wrapSpan(rawSpan, name, initialAttrs) {
  const captured = {
    name,
    attributes: { ...initialAttrs },
    events: [],
    status: null,
  };
  let ended = false;
  const emitObserved = () => {
    if (ended) return;
    ended = true;
    if (spanObserverForTest) {
      try {
        spanObserverForTest(JSON.parse(JSON.stringify(captured)));
      } catch {
        // observador de teste não pode afetar o fluxo real
      }
    }
  };
  return {
    setAttribute(key, value) {
      const safe = sanitizeAttributes({ [key]: value });
      if (Object.prototype.hasOwnProperty.call(safe, key)) {
        captured.attributes[key] = safe[key];
        rawSpan?.setAttribute?.(key, safe[key]);
      }
    },
    setAttributes(attrs) {
      const safe = sanitizeAttributes(attrs);
      Object.assign(captured.attributes, safe);
      if (Object.keys(safe).length) rawSpan?.setAttributes?.(safe);
    },
    addEvent(eventName, eventAttrs) {
      const safeName = redactPiiString(eventName, 120);
      const safeAttrs = sanitizeAttributes(eventAttrs);
      captured.events.push({ name: safeName, attributes: safeAttrs });
      rawSpan?.addEvent?.(safeName, safeAttrs);
    },
    setStatus(status) {
      const safeStatus =
        status && typeof status === "object"
          ? {
              ...status,
              ...(status.message !== undefined
                ? { message: sanitizeErrorMessage(status.message) }
                : {}),
            }
          : status;
      captured.status = safeStatus;
      rawSpan?.setStatus?.(safeStatus);
    },
    recordException(err) {
      const msg = sanitizeErrorMessage(err);
      captured.events.push({ name: "exception", attributes: { "exception.message": msg } });
      rawSpan?.recordException?.(new Error(msg));
    },
    end() {
      emitObserved();
      rawSpan?.end?.();
    },
  };
}

function runWithWrappedSpan(rawSpan, name, safeAttrs, fn) {
  const span = wrapSpan(rawSpan, name, safeAttrs);
  try {
    const result = fn(span);
    if (result && typeof result.then === "function") {
      return result
        .then((r) => {
          span.setStatus({ code: 0 });
          span.end();
          return r;
        })
        .catch((err) => {
          span.recordException(err);
          span.setStatus({ code: 2, message: sanitizeErrorMessage(err) });
          span.end();
          throw err;
        });
    }
    span.setStatus({ code: 0 });
    span.end();
    return result;
  } catch (err) {
    span.recordException(err);
    span.setStatus({ code: 2, message: sanitizeErrorMessage(err) });
    span.end();
    throw err;
  }
}

export function createSpan(name, fn, attributes = {}) {
  const safeAttrs = sanitizeAttributes(attributes);
  if (!initialized || !traceApi) {
    return runWithWrappedSpan(null, name, safeAttrs, fn);
  }
  const tracer = traceApi.getTracer("jarvis");
  return tracer.startActiveSpan(name, { attributes: safeAttrs }, (rawSpan) =>
    runWithWrappedSpan(rawSpan, name, safeAttrs, fn),
  );
}
