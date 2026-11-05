// Limite de requisições por credencial e por classe de rota (achado F-004).
//
// Escopo deliberado: é um limitador de *ingress* para disponibilidade e custo, não um controle de
// autorização. Ele fica depois da autenticação/autorização, então nunca nega uma rota pública e
// nunca é a única barreira de um recurso.
//
// Persistência: Redis (padrão em produção) com fallback em memória. A chave é a credencial
// (hash de sessão ou id do token de serviço), nunca o IP. Reinício zera contadores.
//
// Tetos calibrados para uso humano + fluxos agênticos curtos. A classe `llm` é 5x mais estreita
// porque cada chamada pode custar dinheiro; ambos são altos o bastante para uma sessão real e
// baixos o bastante para conter um laço descontrolado.
export const RATE_LIMITS_PER_MINUTE = { default: 600, llm: 120 };
const WINDOW_MS = 60_000;
const MAX_KEYS = 4096;

/** Classes de rota caras: cada chamada pode invocar provedor de LLM/embeddings ou sintetizar áudio. */
const LLM_PATTERNS = [
  /^\/api\/chat$/,
  /^\/api\/chat\/stream$/,
  /^\/api\/research(\/.*)?$/,
  /^\/api\/tts$/,
  /^\/api\/documents(\/.*)?$/,
  /^\/api\/voice(\/.*)?$/,
  /^\/api\/agents(\/.*)?$/,
];

export function routeClass(pathname) {
  return LLM_PATTERNS.some((re) => re.test(pathname)) ? "llm" : "default";
}

// String vazia = variável não definida (o compose repassa `${VAR:-}` como ""), e por isso NUNCA
// pode virar `0`: `0` desliga a classe de propósito, enquanto "" deve manter o padrão.
const positiveInt = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
};

/** Lê os limites do ambiente; valor ausente/inválido mantém o padrão, `0` desliga a classe. */
export function limitsFromEnv(env = process.env) {
  const limits = { ...RATE_LIMITS_PER_MINUTE };
  for (const [key, cls] of [
    ["JARVIS_RATE_LIMIT_DEFAULT", "default"],
    ["JARVIS_RATE_LIMIT_LLM", "llm"],
  ]) {
    const n = positiveInt(env?.[key]);
    if (n !== null) limits[cls] = n;
  }
  return limits;
}

/**
 * Cliente Redis lazy-loaded. Em produção usa REDIS_URL (ex.: redis://redis:6379),
 * em dev/teste cai para modo memória.
 */
let redisClient = null;
let redisAvailable = false;

async function getRedisClient() {
  if (redisClient) return redisClient;
  const url = process.env.REDIS_URL || process.env.REDIS_URL_INTERNAL || "redis://redis:6379";
  try {
    // Lazy-load ioredis apenas quando necessário
    const { default: Redis } = await import("ioredis");
    redisClient = new Redis(url, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => times > 3 ? null : Math.min(times * 200, 2000),
      lazyConnect: true,
      connectTimeout: 5000,
    });
    redisClient.on("error", () => { redisAvailable = false; });
    redisClient.on("connect", () => { redisAvailable = true; });
    await redisClient.connect();
    redisAvailable = true;
    console.log("[rate-limit] Redis conectado em", url);
    return redisClient;
  } catch (e) {
    console.warn("[rate-limit] Redis indisponível, usando fallback em memória:", e.message);
    redisAvailable = false;
    return null;
  }
}

let redisClient = null;
let redisAvailable = false;

/**
 * Contador distribuído via Redis (INCR + EXPIRE) com fallback local.
 * Chave: `rl:{class}:${key}` (ex.: rl:default:abc123)
 * TTL = WINDOW_MS + margem.
 */
async function hitRedis(key, cls, limit, windowMs) {
  const client = await getRedisClient();
  if (!client || !redisAvailable) return null; // fallback para memória

  const key = `rl:${cls}:${key}`;
  const ttlSec = Math.ceil(windowMs / 1000) + 5; // margem de 5s
  try {
    const multi = client.multi();
    multi.incr(key);
    multi.expire(key, ttlSec, "EX");
    const results = await multi.exec();
    const count = results[0][1]; // resultado do INCR
    if (count > limit) {
      const ttl = await client.ttl(key);
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfter: Math.max(1, ttl),
      };
    }
    return { allowed: true, limit, remaining: limit - count, retryAfter: 0 };
  } catch (e) {
    console.warn("[rate-limit] Erro no Redis, fallback memória:", e.message);
    return null;
  }
}

/**
 * Lê os limites do ambiente; valor ausente/inválido mantém o padrão, `0` desliga a classe.
 */
export function limitsFromEnv(env = process.env) {
  const limits = { ...RATE_LIMITS_PER_MINUTE };
  for (const [key, cls] of [
    ["JARVIS_RATE_LIMIT_DEFAULT", "default"],
    ["JARVIS_RATE_LIMIT_LLM", "llm"],
  ]) {
    const n = positiveInt(env?.[key]);
    if (n !== null) limits[cls] = n;
  }
  return limits;
}

/** Classes de rota caras: cada chamada pode invocar provedor de LLM/embeddings ou sintetizar áudio. */
const LLM_PATTERNS = [
  /^\/api\/chat$/,
  /^\/api\/chat\/stream$/,
  /^\/api\/research(\/.*)?$/,
  /^\/api\/tts$/,
  /^\/api\/documents(\/.*)?$/,
  /^\/api\/voice(\/.*)?$/,
  /^\/api\/agents(\/.*)?$/,
];

export function routeClass(pathname) {
  return LLM_PATTERNS.some((re) => re.test(pathname)) ? "llm" : "default";
}

// String vazia = variável não definida (o compose repassa `${VAR:-}` como ""), e por isso NUNCA
// pode virar `0`: `0` desliga a classe de propósito, enquanto "" deve manter o padrão.
const positiveInt = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export function createRateLimiter({
  limits = RATE_LIMITS_PER_MINUTE,
  windowMs = WINDOW_MS,
  clock = Date.now,
  maxKeys = MAX_KEYS,
} = {}) {
  const buckets = new Map();
  const limitFor = (cls) => positiveInt(limits[cls] ?? limits.default) ?? 0;

  function prune(now) {
    for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
  }

  /** Conta 1 requisição para `key` na classe `cls`. Sempre conta, inclusive quando nega. */
  async function hit(key, cls = "default") {
    const limit = limitFor(cls);
    if (limit <= 0) return { allowed: true, limit: 0, remaining: 0, retryAfter: 0 };
    const now = clock();

    // Tenta Redis primeiro
    const redisResult = await hitRedis(key, cls, limit, windowMs);
    if (redisResult) return redisResult;

    // Fallback: memória local (Map)
    const id = `${cls}\u0000${key}`;
    let b = buckets.get(id);
    if (!b || b.reset <= now) {
      if (buckets.size >= maxKeys) prune(now);
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);
      b = { count: 0, reset: now + windowMs };
      buckets.set(id, b);
    }
    b.count += 1;
    if (b.count > limit) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfter: Math.max(1, Math.ceil((b.reset - now) / 1000)),
      };
    }
    return { allowed: true, limit, remaining: limit - b.count, retryAfter: 0 };
  }

  return { hit, size: () => buckets.size, clear: () => buckets.clear() };
}