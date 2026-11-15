// Settings, Phase 2: PERSONAL (one record per admin, table admin_settings) and GLOBAL (one record
// for the installation, table global_settings). Secrets are encrypted at rest (AES-256-GCM); the
// master key is created on first run in data/master.key (or JARVIS_MASTER_KEY) and never leaves
// the machine. Pre-Phase-2 settings stay byte-for-byte in legacy_settings, inactive, until an
// admin explicitly claims the whole block. Personal values can never weaken the global policy:
// host/integrations/localVoiceUrl always come from the global record.
import { existsSync } from "node:fs";
import { DATA_DIR, db, now, audit } from "./db.js";
import { AuthError } from "./auth.js";
import { encrypt, decrypt, ensureMasterKey } from "./secret-crypto.js";
import { normalizeBrowserHosts } from "./browser-approval.js";
export { encrypt, decrypt };

// Preserve startup behavior for a new installation. Migrations run before this module loads and
// explicitly refuse to create a replacement key when existing encrypted browser payloads exist.
ensureMasterKey({ dataDir: DATA_DIR });

export const isSecretField = (k) => /key|token|password|secret/i.test(k);

/** Modelo de chat padrão para o Ollama local: validado no benchmark de P2-B (5/5 casos). */
export const DEFAULT_OLLAMA_MODEL = "qwen2.5:7b";

// ---------- classification (D5) ----------
export const PERSONAL_DEFAULTS = {
  general: { agentName: "Jarvis", language: "pt" },
  providers: {
    ollama: { enabled: true, baseUrl: "http://ollama-llm:11434/v1", model: DEFAULT_OLLAMA_MODEL },
  },
  comms: {},
  voice: {
    tts: "browser",
    stt: "browser",
    wake: { clap: true, word: true, hotkey: true, ptt: true },
    sensitivity: 6,
    hotkey: "Ctrl+Shift+J",
  },
  // JEV Reflex (advisory, opt-in — server/reflex.js): classificador pré-resposta.
  // Off = custo zero. `model` vazio usa o modelo padrão do provedor ollama do admin.
  reflex: { enabled: false, model: "", threshold: 0.8 },
};
export const GLOBAL_DEFAULTS = {
  host: { enabled: false, allowlist: "ls, dir, git status, code ., start, xdg-open" },
  integrations: {
    // Coleta web nativa (Crawl4AI): desabilitada até o operador declarar a garantia de
    // egresso fail-closed e a versão aprovada do motor. Sem isso, `crawl_web` falha fechado.
    crawl4ai: {
      enabled: false,
      command: "http://crawl4ai:11235",
      engineVersion: "0.9.2",
      egressPolicy: "",
      engineImage: "",
    },
  },
  localVoiceUrl: "http://127.0.0.1:7778",
};
const PERSONAL_GENERAL = ["agentName", "language", "activeAgentId"];

/** Classify a dotted key path from the legacy single-record settings. */
export function classifyKey(path) {
  const [top, sub] = path.split(".");
  if (top === "host" || top === "integrations") return "global";
  if (top === "voice") return sub === "localVoiceUrl" ? "global" : "personal";
  if (top === "providers" || top === "comms" || top === "reflex") return "personal";
  if (top === "general")
    return sub === undefined || PERSONAL_GENERAL.includes(sub) ? "personal" : "unclassified";
  return "unclassified";
}

/** Keep only personal-classified parts of a settings object (values untouched, still encrypted). */
export function personalPart(s = {}) {
  const out = {};
  if (s.general && typeof s.general === "object") {
    const g = Object.fromEntries(
      Object.entries(s.general).filter(([k]) => PERSONAL_GENERAL.includes(k)),
    );
    if (Object.keys(g).length) out.general = g;
  }
  if (s.voice && typeof s.voice === "object") {
    const { localVoiceUrl: _drop, ...v } = s.voice;
    if (Object.keys(v).length) out.voice = v;
  }
  if (s.providers && typeof s.providers === "object") out.providers = s.providers;
  if (s.comms && typeof s.comms === "object") out.comms = s.comms;
  if (s.reflex && typeof s.reflex === "object") out.reflex = s.reflex;
  // Fase 7: controles de inteligência proativa por admin (nível de autonomia, pausa,
  // limites). Validados no backend pelo motor (proactive.validateControls) antes de salvar.
  if (s.proactive && typeof s.proactive === "object") out.proactive = s.proactive;
  return out;
}

// ---------- raw storage ----------
const readJson = (sql, ...a) => {
  const r = db.prepare(sql).get(...a);
  return r ? JSON.parse(r.data) : null;
};
const rawPersonal = (adminId) =>
  adminId ? readJson("SELECT data FROM admin_settings WHERE admin_id = ?", adminId) : null;
function rawGlobal() {
  const g = readJson("SELECT data FROM global_settings WHERE id = 1") || {};
  const clean = Object.fromEntries(
    Object.entries(g).filter(([, v]) => v !== null && v !== undefined),
  );
  return { ...GLOBAL_DEFAULTS, ...clean, host: { ...GLOBAL_DEFAULTS.host, ...(clean.host || {}) } };
}

const walkDecrypt = (o) => {
  if (!o || typeof o !== "object" || Array.isArray(o)) return o;
  return Object.fromEntries(
    Object.entries(o).map(([k, v]) => [
      k,
      isSecretField(k) && typeof v === "string" ? decrypt(v) : walkDecrypt(v),
    ]),
  );
};
const walkMask = (o) => {
  if (!o || typeof o !== "object" || Array.isArray(o)) return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (isSecretField(k) && typeof v === "string") {
      if (v) out.hasKey = true;
      out[k] = "";
    } else out[k] = walkMask(v);
  }
  return out;
};
/**
 * P3: merge de contas de comunicação. Regra explícita de campo em branco: string vazia (ou só
 * espaços) significa NÃO ALTERAR — nunca apaga um usuário/segredo já salvo em silêncio. Para
 * remover uma conta, o operador desabilita a conta (campo `enabled`) ou informa outro valor.
 */
const mergeComms = (cur, inc) => {
  const out = { ...(cur && typeof cur === "object" ? cur : {}) };
  for (const [accountId, cfg] of Object.entries(inc && typeof inc === "object" ? inc : {})) {
    // `null` é a remoção EXPLÍCITA da conta (o vazio preserva; o null remove).
    if (cfg === null) {
      delete out[accountId];
      continue;
    }
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
      out[accountId] = cfg;
      continue;
    }
    const prev = cur?.[accountId] && typeof cur[accountId] === "object" ? cur[accountId] : {};
    const next = { ...prev };
    for (const [k, v] of Object.entries(cfg)) {
      if (k === "hasKey") continue;
      if (typeof v === "string" && v.trim() === "") continue; // branco = preservar o valor salvo
      next[k] = isSecretField(k) && typeof v === "string" ? encrypt(v) : v;
    }
    out[accountId] = next;
  }
  return out;
};

const merge = (cur, inc) => {
  if (!inc || typeof inc !== "object" || Array.isArray(inc)) return inc;
  const out = { ...(cur && typeof cur === "object" ? cur : {}) };
  for (const [k, v] of Object.entries(inc)) {
    if (k === "hasKey") continue;
    if (isSecretField(k) && typeof v === "string") {
      if (v) out[k] = encrypt(v);
    } else out[k] = merge(cur?.[k], v);
  }
  return out;
};

/**
 * P2-B: preserva o default do provedor local quando a seção está ausente. Uma conta pessoal que
 * salva qualquer outra preferência não pode apagar o modelo padrão validado (evita apontar para um
 * modelo inexistente por omissão). Configuração explícita do provedor sempre vence.
 */
const withProviderDefaults = (providers) => {
  const prov = providers && typeof providers === "object" ? providers : {};
  const merged = { ...PERSONAL_DEFAULTS.providers, ...prov };
  for (const [id, def] of Object.entries(PERSONAL_DEFAULTS.providers)) {
    if (prov[id] && typeof prov[id] === "object") merged[id] = { ...def, ...prov[id] };
  }
  return merged;
};

function compose(personal, global, walk) {
  const p = walk(personal || {});
  const g = walk(global);
  return {
    general: { ...PERSONAL_DEFAULTS.general, ...(p.general || {}) },
    providers: withProviderDefaults(p.providers),
    comms: p.comms || {},
    reflex: { ...PERSONAL_DEFAULTS.reflex, ...(p.reflex || {}) },
    voice: { ...PERSONAL_DEFAULTS.voice, ...(p.voice || {}), localVoiceUrl: g.localVoiceUrl },
    integrations: g.integrations || {},
    host: g.host,
    // Fase 7: controles de inteligência proativa (por admin; defaults no motor).
    proactive: p.proactive || {},
  };
}

/**
 * Effective settings for one admin (server-side only, secrets decrypted). adminId null → only
 * global settings + personal defaults (no credentials): unowned paths never see anyone's keys.
 */
export function getSettings(adminId = null) {
  const personal = rawPersonal(adminId);
  return compose(personal ?? (adminId ? null : null), rawGlobal(), walkDecrypt);
}

/** Settings safe for the browser: secrets replaced by hasKey flags. */
export function publicSettings(adminId = null) {
  return compose(rawPersonal(adminId), rawGlobal(), walkMask);
}

/**
 * Endereçamento: dentro de um container, `127.0.0.1`/IPs privados quase nunca apontam para
 * o serviço desejado (são o próprio container ou um IP dinâmico reciclável). Recusamos URLs
 * com host IP privado em providers/integrations para forçar o uso do DNS de serviço.
 * Fora do container (execução nativa), o loopback é legítimo e nada é recusado.
 */
const PRIVATE_IPV4_HOST = /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
const isHttpUrl = (v) => typeof v === "string" && /^https?:\/\//i.test(v);
const insideContainer = () => existsSync("/.dockerenv") || existsSync("/run/.containerenv");

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function assertNoContainerIpUrls(inc) {
  if (!insideContainer()) return;
  const offenders = [];
  for (const [id, cfg] of Object.entries(inc.providers || {})) {
    if (isHttpUrl(cfg?.baseUrl) && PRIVATE_IPV4_HOST.test(hostOf(cfg.baseUrl)))
      offenders.push(`providers.${id}.baseUrl`);
  }
  for (const [id, cfg] of Object.entries(inc.integrations || {})) {
    if (isHttpUrl(cfg?.command) && PRIVATE_IPV4_HOST.test(hostOf(cfg.command)))
      offenders.push(`integrations.${id}.command`);
  }
  // URLs de comunicação (ex.: feed ICS da agenda) também são buscadas pelo serviço.
  for (const [id, cfg] of Object.entries(inc.comms || {})) {
    if (isHttpUrl(cfg?.icsUrl) && PRIVATE_IPV4_HOST.test(hostOf(cfg.icsUrl)))
      offenders.push(`comms.${id}.icsUrl`);
  }
  if (offenders.length) {
    throw new AuthError(
      400,
      `private_ip_url_not_allowed: ${offenders.join(", ")} — use o DNS de serviço (ex.: http://servico:porta)`,
    );
  }
}

/**
 * Merge incoming settings. Personal parts go to the caller's own record; global parts
 * (host, integrations, voice.localVoiceUrl) require allowGlobal (verified human admin).
 * Unknown keys are ignored. Empty secret fields keep the stored value.
 */
export function updateSettings(incoming = {}, { adminId = null, allowGlobal = true } = {}) {
  const inc = incoming && typeof incoming === "object" ? incoming : {};
  assertNoContainerIpUrls(inc);
  const g = {};
  if (inc.host !== undefined) g.host = inc.host;
  if (inc.integrations !== undefined) g.integrations = inc.integrations;
  if (inc.voice && inc.voice.localVoiceUrl !== undefined) g.localVoiceUrl = inc.voice.localVoiceUrl;
  if (Object.keys(g).length) {
    if (!allowGlobal) throw new AuthError(403, "global_settings_admin_only");
    const cur = readJson("SELECT data FROM global_settings WHERE id = 1") || {};
    const next = merge(cur, g);
    if (next.integrations?.browser) {
      next.integrations.browser.allowedHosts = normalizeBrowserHosts(
        next.integrations.browser.allowedHosts,
      );
    }
    if (next.host)
      next.host = {
        enabled: !!next.host.enabled,
        allowlist: String(next.host.allowlist ?? GLOBAL_DEFAULTS.host.allowlist),
      };
    db.prepare(
      "INSERT INTO global_settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    ).run(JSON.stringify(next));
  }
  const p = personalPart(inc);
  if (adminId && Object.keys(p).length) {
    const cur = rawPersonal(adminId) || {};
    const next = merge(cur, p);
    // P3: contas de comunicação têm regra própria de campo em branco (preserva o valor salvo).
    if (p.comms !== undefined) next.comms = mergeComms(cur.comms, p.comms);
    db.prepare(
      "INSERT INTO admin_settings (admin_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(admin_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
    ).run(adminId, JSON.stringify(next), now());
  }
  return publicSettings(adminId);
}

// ---------- P0.2: proveniência efetiva (origem de cada valor, nunca o valor em si) ----------
// O painel precisa distinguir "este valor é meu/pessoal", "é a política global da instalação" e
// "é o padrão de fábrica" — sem expor segredos. Segredos entram apenas como `secret: true`; o
// valor NUNCA sai daqui (nem desencriptado, nem mascarado).

/** Variáveis de ambiente cujo VALOR é seguro mostrar (config operacional não sensível). */
export const ENV_REPORTED = [
  "NODE_ENV",
  "JARVIS_HOST",
  "JARVIS_PORT",
  "JARVIS_COOKIE_SECURE",
  "JARVIS_ALLOWED_ORIGINS",
  "JARVIS_MAX_UPLOAD",
  "JARVIS_MAX_DOCUMENT",
  "JARVIS_MAIL_TRANSPORT",
  "JARVIS_NO_LISTEN",
];
/** Variáveis que podem conter segredo/caminho: só "definida/não definida", nunca o valor. */
export const ENV_PRESENCE_ONLY = [
  "JARVIS_MASTER_KEY",
  "JARVIS_SERVICE_TOKEN",
  "JARVIS_DATA_DIR",
  "JARVIS_URL",
];

const envRaw = (name) => {
  const v = process.env[name];
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

export function envProvenance() {
  return {
    reported: ENV_REPORTED.map((name) => ({
      name,
      set: envRaw(name) !== null,
      value: envRaw(name),
    })),
    presenceOnly: ENV_PRESENCE_ONLY.map((name) => ({ name, set: envRaw(name) !== null })),
  };
}

const hasPath = (obj, parts) => {
  let cur = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== "object" || !Object.hasOwn(cur, p)) return false;
    cur = cur[p];
  }
  return true;
};

// O registro global guarda `host.*`, `integrations.*` e `localVoiceUrl` (não `voice.localVoiceUrl`).
const globalParts = (parts) => {
  const [top, sub] = parts;
  if (top === "voice") return sub === "localVoiceUrl" ? ["localVoiceUrl"] : null;
  if (top === "host" || top === "integrations") return parts;
  return null;
};

/**
 * Proveniência de CADA caminho efetivo para um administrador:
 *   `default`  → valor de fábrica (nada gravado);
 *   `personal` → gravado no registro pessoal DESTE administrador;
 *   `global`   → gravado na política global da instalação (host/integrações/voz local).
 * Devolve caminho, classe, origem e se é segredo — nunca valores.
 */
export function settingsProvenance(adminId = null) {
  const personal = rawPersonal(adminId) || {};
  const globalRecord = readJson("SELECT data FROM global_settings WHERE id = 1") || {};
  const effective = publicSettings(adminId);
  const keys = [];
  const walk = (obj, prefix = "") => {
    for (const [k, v] of Object.entries(obj || {})) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        walk(v, path);
        continue;
      }
      const parts = path.split(".");
      const gParts = globalParts(parts);
      const origin = gParts
        ? hasPath(globalRecord, gParts)
          ? "global"
          : "default"
        : hasPath(personal, parts)
          ? "personal"
          : "default";
      keys.push({ path, origin, class: classifyKey(path), secret: isSecretField(k) });
    }
  };
  walk(effective);
  return { keys, env: envProvenance() };
}

// ---------- legacy settings (pre-Phase-2 single record) ----------
function keyPaths(o, prefix = "", depth = 0, out = []) {
  for (const [k, v] of Object.entries(o || {})) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v) && depth < 2)
      keyPaths(v, path, depth + 1, out);
    else out.push({ key: path, class: classifyKey(path), secret: isSecretField(k) });
  }
  return out;
}

/** Inventory of the legacy record: key names, classification and status — never values. */
export function legacySettingsInventory() {
  const r = db
    .prepare("SELECT data, claimed_by, claimed_at FROM legacy_settings WHERE id = 1")
    .get();
  if (!r) return { present: false };
  return {
    present: true,
    claimed: !!r.claimed_by,
    claimedAt: r.claimed_at,
    keys: keyPaths(JSON.parse(r.data)),
  };
}

/**
 * Explicit, whole-block claim of the legacy personal settings by ONE admin. Refused if already
 * claimed or if the admin already has personal settings (no automatic split/merge). Values are
 * copied still encrypted; nothing is decrypted, returned or logged. Unclassified keys stay inactive.
 */
export function claimLegacySettings(adminId, confirm) {
  if (!adminId) throw new AuthError(403, "admin_session_required");
  if (confirm !== "ASSUMIR CONFIGURACOES") throw new AuthError(400, "confirmation_required");
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = db.prepare("SELECT data, claimed_by FROM legacy_settings WHERE id = 1").get();
    if (!r) throw new AuthError(404, "no_legacy_settings");
    if (r.claimed_by) throw new AuthError(409, "already_claimed");
    if (rawPersonal(adminId)) throw new AuthError(409, "personal_settings_not_empty");
    const at = now();
    db.prepare(
      "UPDATE legacy_settings SET claimed_by = ?, claimed_at = ? WHERE id = 1 AND claimed_by IS NULL",
    ).run(adminId, at);
    db.prepare("INSERT INTO admin_settings (admin_id, data, updated_at) VALUES (?, ?, ?)").run(
      adminId,
      JSON.stringify(personalPart(JSON.parse(r.data))),
      at,
    );
    db.prepare(
      "INSERT INTO legacy_claims (resource_type, resource_id, admin_id, at) VALUES ('settings', 'legacy_settings', ?, ?)",
    ).run(adminId, at);
    audit("legacy.settings_claimed", { admin: adminId });
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { ok: true };
}
