/**
 * External content (research sources, citations, tool output) is data, never markup.
 * Only http(s) URLs may reach an `href`: anything else — `javascript:`, `data:`,
 * `vbscript:`, relative or unparsable input — resolves to `undefined`, so the link is
 * simply not rendered instead of becoming an injection sink.
 */
export function safeHref(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
