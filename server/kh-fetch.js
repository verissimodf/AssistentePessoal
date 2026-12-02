// Download seguro de fontes URL do Knowledge Hub (evolução Fase 2): reutiliza a política de
// rede existente (assertSafeUrl + assertPublicHost + safeFetch, com bloqueio de redes privadas,
// metadados de cloud e esquemas não-HTTP) — nenhum caminho de rede novo é criado.
import { safeFetch, assertSafeUrl, assertPublicHost } from "./urlpolicy.js";
import { htmlToText } from "./research-search.js";

const KH_MAX_URL_BYTES = Number(process.env.JARVIS_KH_MAX_URL_BYTES) || 2_000_000;

/**
 * Normaliza conteúdo baixado de URL para um MIME aceito por `saveDocument()` sem afrouxar
 * a whitelist `SUPPORTED` de `documents.js` (HTML/XHTML → Markdown/texto limpo).
 */
export function normalizeFetchedPayload(textOrBuf, rawMime = "text/plain") {
  const baseMime =
    String(rawMime || "text/plain")
      .split(";")[0]
      .trim()
      .toLowerCase() || "text/plain";
  const rawText = Buffer.isBuffer(textOrBuf) ? textOrBuf.toString("utf8") : String(textOrBuf ?? "");
  if (baseMime === "text/html" || baseMime === "application/xhtml+xml") {
    const cleaned = htmlToText(rawText).trim();
    return {
      buffer: Buffer.from(cleaned || rawText, "utf8"),
      mime: "text/markdown",
      originalMime: baseMime,
    };
  }
  if (baseMime === "application/xml" || baseMime === "text/xml") {
    return {
      buffer: Buffer.from(rawText, "utf8"),
      mime: "text/plain",
      originalMime: baseMime,
    };
  }
  return {
    buffer: Buffer.isBuffer(textOrBuf) ? textOrBuf : Buffer.from(rawText, "utf8"),
    mime: baseMime,
    originalMime: baseMime,
  };
}

/** Baixa uma URL de fonte com as mesmas garantias de SSRF do fetchUrl do chat. */
export async function safeFetchUrl(rawUrl) {
  const url = assertSafeUrl(rawUrl);
  await assertPublicHost(url);
  const r = await safeFetch(url, { timeoutMs: 30_000, maxBytes: KH_MAX_URL_BYTES });
  if (!(r.status >= 200 && r.status < 300)) {
    r.cancel?.();
    throw new Error("kh_fetch_failed");
  }
  const type = String(r.headers?.["content-type"] || "text/plain");
  if (!/^(text\/|application\/(json|xml|xhtml))/.test(type)) {
    r.cancel?.();
    throw new Error("kh_unsupported_mime");
  }
  const { text, truncated } = await r.body();
  if (truncated) throw new Error("kh_too_large");
  return normalizeFetchedPayload(text, type);
}
