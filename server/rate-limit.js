// Limite de requisições por credencial e por classe de rota (achado F-004).
//
// Escopo deliberado: é um limitador de *ingress* para disponibilidade e custo, não um controle de
// autorização. Ele fica depois da autenticação/autorização, então nunca nega uma rota pública e
// nunca é a única barreira de um recurso. Estado só em memória (janela fixa de 1 min): reinício
// zera contadores, não há PII, não há escrita em disco e nenhum identificador é persistido.
//
// A chave é a credencial (hash de sessão ou id do token de serviço), nunca o IP: dois navegadores
// do mesmo admin não podem esgotar o orçamento um do outro por acidente de NAT, e um token
// comprometido não penaliza o admin. IP continua sendo o critério do throttle de login existente.

// Tetos calibrados para uso humano + fluxos agênticos curtos. A classe `llm` é 5x mais estreita
// porque cada chamada pode custar dinheiro; ambos são altos o bastante para uma sessão real e
// baixos o bastante para conter um laço descontrolado. Ajuste por ambiente quando o perfil mudar.
export const RATE_LIMITS_PER_MINUTE = { default: 600, llm: 120, public: 60 };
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
    ["JARVIS_RATE_LIMIT_PUBLIC", "public"],
  ]) {
    const n = positiveInt(env?.[key]);
    if (n !== null) limits[cls] = n;
  }
  return limits;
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
  function hit(key, cls = "default") {
    const limit = limitFor(cls);
    if (limit <= 0) return { allowed: true, limit: 0, remaining: 0, retryAfter: 0 };
    const now = clock();
    const id = `${cls}\u0000${key}`;
    let b = buckets.get(id);
    if (!b || b.reset <= now) {
      if (buckets.size >= maxKeys) prune(now);
      // Ainda cheio: descarta a entrada mais antiga (Map preserva ordem de inserção).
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
