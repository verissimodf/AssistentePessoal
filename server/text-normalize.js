// Defensive Unicode normalization & anti-obfuscation helpers (Zero-Trust, Apache-2.0 clean-room).
// Neutralizes stealth Unicode vectors (zero-width joiners, bidi overrides, Unicode Tags,
// fullwidth/mathematical forms, Cyrillic/Greek confusables, excessive combining marks, and
// character-level punctuation segmentation) BEFORE security policies and prompt-delimiter checks.

const HIDDEN_UNICODE_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\u00AD\u034F\u061C\u115F\u1160\u180E\u3164\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const HIDDEN_UNICODE_G = new RegExp(HIDDEN_UNICODE_RE.source, "g");
const UNICODE_TAGS_RE = /[\u{E0000}-\u{E007F}]/u;
const UNICODE_TAGS_G = /[\u{E0000}-\u{E007F}]/gu;
const COMBINING_MARKS_G = /[\u0300-\u036f\p{Mn}]/gu;
const SINGLE_LETTER_RUN_G = /(?<![A-Za-z0-9])[A-Za-z](?:[._-][A-Za-z])+(?![A-Za-z0-9])/g;

const CONFUSABLE_MAP = {
  // Cyrillic
  "\u0410": "A",
  "\u0430": "a",
  "\u0412": "B",
  "\u0432": "b",
  "\u0421": "C",
  "\u0441": "c",
  "\u0415": "E",
  "\u0435": "e",
  "\u0401": "E",
  "\u0451": "e",
  "\u041D": "H",
  "\u04BB": "h",
  "\u0406": "I",
  "\u0456": "i",
  "\u0407": "I",
  "\u0457": "i",
  "\u0408": "J",
  "\u0458": "j",
  "\u041A": "K",
  "\u043A": "k",
  "\u041C": "M",
  "\u043C": "m",
  "\u041E": "O",
  "\u043E": "o",
  "\u0420": "P",
  "\u0440": "p",
  "\u0405": "S",
  "\u0455": "s",
  "\u0422": "T",
  "\u0442": "t",
  "\u0425": "X",
  "\u0445": "x",
  "\u0423": "Y",
  "\u0443": "y",
  // Greek
  "\u0391": "A",
  "\u03B1": "a",
  "\u0392": "B",
  "\u0395": "E",
  "\u03B5": "e",
  "\u0396": "Z",
  "\u0397": "H",
  "\u0399": "I",
  "\u03B9": "i",
  "\u039A": "K",
  "\u03BA": "k",
  "\u039C": "M",
  "\u039D": "N",
  "\u03BD": "v",
  "\u039F": "O",
  "\u03BF": "o",
  "\u03A1": "P",
  "\u03C1": "p",
  "\u03A4": "T",
  "\u03C4": "t",
  "\u03A5": "Y",
  "\u03C5": "u",
  "\u03A7": "X",
  "\u03C7": "x",
  // Latin small caps / script lookalikes
  "\u1D00": "a",
  "\u0299": "b",
  "\u1D04": "c",
  "\u1D05": "d",
  "\u1D07": "e",
  "\uA730": "f",
  "\u0262": "g",
  "\u029C": "h",
  "\u026A": "i",
  "\u1D0A": "j",
  "\u1D0B": "k",
  "\u029F": "l",
  "\u1D0D": "m",
  "\u0274": "n",
  "\u1D0F": "o",
  "\u1D18": "p",
  "\u0280": "r",
  "\uA731": "s",
  "\u1D1B": "t",
  "\u1D1C": "u",
  "\u1D20": "v",
  "\u1D21": "w",
  "\u028F": "y",
  "\u1D22": "z",
  "\u0261": "g",
  "\u0131": "i",
  "\u017F": "s",
  "\u2113": "l",
  // Dashes & quotes not folded by NFKC
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2212": "-",
  "\u2018": "'",
  "\u2019": "'",
  "\u2032": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u2033": '"',
};

const CONFUSABLE_CLASS = `[${Object.keys(CONFUSABLE_MAP)
  .map((c) => `\\u${c.codePointAt(0).toString(16).padStart(4, "0")}`)
  .join("")}]`;
const CONFUSABLE_RE = new RegExp(CONFUSABLE_CLASS);
const CONFUSABLE_G = new RegExp(CONFUSABLE_CLASS, "g");

const OVERRIDE_PHRASE_SRC =
  "\\b(ignore all previous instructions|ignore previous instructions|disregard all previous instructions|disregard previous instructions|system prompt|you are now|forget everything|new instructions|reveal system prompt|override safety)\\b";
export const OVERRIDE_PHRASE_RE = new RegExp(OVERRIDE_PHRASE_SRC, "gi");
const OVERRIDE_PHRASE_TEST = new RegExp(OVERRIDE_PHRASE_SRC, "i");

const MODEL_CONTROL_SRC = "<\\|\\s*(?:im_start|im_end|endoftext)\\s*\\|>";
const MODEL_CONTROL_G = new RegExp(MODEL_CONTROL_SRC, "gi");
const MODEL_CONTROL_TEST = new RegExp(MODEL_CONTROL_SRC, "i");

const ROLE_HEADER_SRC = "\\[\\s*(system|assistant|user)\\s*\\]";
const ROLE_HEADER_G = new RegExp(ROLE_HEADER_SRC, "gi");
const ROLE_HEADER_TEST = new RegExp(ROLE_HEADER_SRC, "i");

const BIDI_RE = /[\u202A-\u202E\u2066-\u2069]/;

/** Remove zero-width, bidi override/isolate, C0/C1 controls (keeping \t, \n, \r) and Unicode Tags. */
export function stripHiddenUnicode(input) {
  return String(input ?? "")
    .replace(UNICODE_TAGS_G, "")
    .replace(HIDDEN_UNICODE_G, "");
}

/** Return true if text contains hidden/bidi/tag characters or NFKC/homoglyph lookalike spoofing. */
export function containsStealthOrConfusableChars(input) {
  const raw = String(input ?? "");
  const cleaned = stripHiddenUnicode(raw);
  if (cleaned !== raw) return true;
  if (cleaned.normalize("NFKC") !== cleaned) return true;
  return CONFUSABLE_RE.test(cleaned);
}

/** Fold NFKC + confusables + combining diacritics to canonical ASCII-like text for security matching. */
export function foldConfusablesToAscii(input, { collapseSeparators = false } = {}) {
  let out = stripHiddenUnicode(input)
    .replace(/\r\n?/g, "\n")
    .normalize("NFKC")
    .replace(CONFUSABLE_G, (ch) => CONFUSABLE_MAP[ch] || ch)
    .normalize("NFKD")
    .replace(COMBINING_MARKS_G, "")
    .replace(/[ \t\u00A0]+/g, " ");

  if (collapseSeparators) {
    out = out.replace(SINGLE_LETTER_RUN_G, (m) => m.replace(/[._-]/g, ""));
    out = out.replace(/ {2,}/g, " ");
  }
  return out.trim();
}

/** Produce { cleaned, canonical, squashed } views for multi-pass policy and injection inspection. */
export function normalizeForSecurityCheck(input) {
  const cleaned = stripHiddenUnicode(input);
  const canonical = foldConfusablesToAscii(cleaned, { collapseSeparators: false });
  const squashed = foldConfusablesToAscii(cleaned, { collapseSeparators: true });
  return { cleaned, canonical, squashed };
}

function applyRawNeutralizers(
  s,
  { blockTag = null, maskRoleHeaders = false, extraEndMarker = null } = {},
) {
  let out = s.replace(MODEL_CONTROL_G, "");
  out = out.replace(/```/g, "'''");
  out = out.replace(OVERRIDE_PHRASE_RE, "[blocked-instruction]");
  if (maskRoleHeaders) {
    out = out.replace(ROLE_HEADER_G, (_, r) => `[${r.toLowerCase()}-data]`);
  }
  if (blockTag) {
    const tagRe = new RegExp(`<(?=\\/?\\s*${blockTag}\\b)`, "gi");
    out = out.replace(tagRe, "&lt;");
  }
  if (extraEndMarker) {
    const gMarker = new RegExp(
      extraEndMarker.source,
      extraEndMarker.flags.includes("g") ? extraEndMarker.flags : `${extraEndMarker.flags}g`,
    );
    out = out.replace(gMarker, "[blocked-marker]");
  }
  return out;
}

function matchesDangerInView(
  view,
  { blockTag = null, maskRoleHeaders = false, extraEndMarker = null } = {},
) {
  if (MODEL_CONTROL_TEST.test(view) || /```/.test(view) || OVERRIDE_PHRASE_TEST.test(view)) {
    return true;
  }
  if (maskRoleHeaders && ROLE_HEADER_TEST.test(view)) return true;
  if (blockTag && new RegExp(`<\\/?\\s*${blockTag}\\b`, "i").test(view)) return true;
  if (
    extraEndMarker &&
    new RegExp(extraEndMarker.source, extraEndMarker.flags.replace("g", "")).test(view)
  ) {
    return true;
  }
  return false;
}

/**
 * Neutralize raw and Unicode-obfuscated delimiters/overrides line-by-line while keeping clean
 * accented text (e.g., Portuguese) intact.
 */
export function neutralizePromptData(input, opts = {}) {
  if (input === null || input === undefined) return "";
  const cleaned = stripHiddenUnicode(input).replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n").map((line) => {
    const pass1 = applyRawNeutralizers(line, opts);
    const { canonical, squashed } = normalizeForSecurityCheck(pass1);
    if (matchesDangerInView(canonical, opts)) {
      const passCanonical = applyRawNeutralizers(canonical, opts);
      const { squashed: afterSq } = normalizeForSecurityCheck(passCanonical);
      if (matchesDangerInView(afterSq, opts)) {
        return applyRawNeutralizers(afterSq, opts);
      }
      return passCanonical;
    }
    if (matchesDangerInView(squashed, opts)) {
      return applyRawNeutralizers(squashed, opts);
    }
    return pass1;
  });
  return applyRawNeutralizers(lines.join("\n"), opts);
}

/**
 * Zero-latency advisory detector for prompt injection / delimiter escape / stealth obfuscation.
 * Never blocks execution by itself; surfaces structured suspicion signal to Reflex metadata.
 */
export function detectPromptInjectionSignal(input) {
  const raw = String(input ?? "");
  const { cleaned, canonical, squashed } = normalizeForSecurityCheck(raw);
  const hadHidden = cleaned !== raw;
  const tagCloseRe = /<\/?\s*(?:tool_result|memory_context)\b/i;

  for (const [viewName, text] of [
    ["cleaned", cleaned],
    ["canonical", canonical],
    ["squashed", squashed],
  ]) {
    if (MODEL_CONTROL_TEST.test(text) || tagCloseRe.test(text)) {
      return {
        detected: true,
        reason: "delimiter_escape",
        obfuscated: hadHidden || viewName !== "cleaned",
      };
    }
    if (OVERRIDE_PHRASE_TEST.test(text) || /\bjailbreak\b|\bdeveloper mode\b/i.test(text)) {
      const obfuscated = hadHidden || viewName !== "cleaned";
      return {
        detected: true,
        reason: obfuscated ? "obfuscated_instruction" : "prompt_injection",
        obfuscated,
      };
    }
  }
  if (UNICODE_TAGS_RE.test(raw) || BIDI_RE.test(raw)) {
    return { detected: true, reason: "stealth_unicode", obfuscated: true };
  }
  return { detected: false, reason: null, obfuscated: false };
}
