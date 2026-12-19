// @ts-check
// Cookie de sessão e a flag `Secure` (Fase 0, item 0.6 — decisão D5).
//
// Modelo de exposição: HTTP deliberado na LAN/tailnet E HTTPS externo via túnel
// Cloudflare -> Nginx -> API (hop interno HTTP). Forçar `Secure` sempre quebraria o
// login local; nunca emitir deixaria a sessão externa sem a flag. A decisão é por
// requisição, com três modos (`JARVIS_COOKIE_SECURE`):
//
//   - `1` / `always`: `Secure` sempre (só quando TODO acesso autenticado é HTTPS).
//   - `0` / `never`: nunca (escape explícito; o boot avisa em produção).
//   - vazio / `auto` (padrão): `Secure` quando a requisição efetiva é HTTPS — socket
//     TLS direto, ou `X-Forwarded-Proto: https` vindo de um proxy CONFIÁVEL.
//
// `X-Forwarded-Proto` é header de cliente até prova em contrário: só é honrado quando
// o peer do socket está em `JARVIS_TRUSTED_PROXIES` (IPs ou CIDRs IPv4 separados por
// vírgula; loopback é sempre confiável, pois é o próprio host). Sem proxy confiável
// configurado, um cliente direto que forje `x-forwarded-proto: https` NÃO eleva nem
// rebaixa a decisão — e o boot avisa em produção que o caminho HTTPS via proxy não
// receberá `Secure` até a variável ser definida. O proxy confiável, por sua vez,
// precisa sobrescrever/sanitizar o header (ver deploy/nginx-*.conf): quem confia no
// proxy confia no que ele afirma sobre o esquema externo.
//
// O prefixo `__Host-` foi considerado e NÃO adotado: ele exige `Secure`, então o nome
// do cookie teria de mudar entre os modos HTTP e HTTPS, dobrando leitura/limpeza e a
// superfície de erro. `HttpOnly; SameSite=Strict; Path=/` já vale nos dois modos.

export const SESSION_COOKIE = "jarvis_sid";

const ALWAYS = new Set(["1", "true", "always"]);
const NEVER = new Set(["0", "false", "never"]);

/** Modo efetivo a partir do ambiente. Valor desconhecido cai em `auto` (nunca em `never`). */
export function cookieSecureMode(env = process.env) {
  const raw = String(env.JARVIS_COOKIE_SECURE ?? "")
    .trim()
    .toLowerCase();
  if (ALWAYS.has(raw)) return "always";
  if (NEVER.has(raw)) return "never";
  return "auto";
}

const normalizeIp = (ip) =>
  String(ip || "")
    .trim()
    .toLowerCase()
    .replace(/^::ffff:/, "");

const isLoopback = (ip) => ip === "127.0.0.1" || ip === "::1" || ip.startsWith("127.");

function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n >>> 0;
}

/** Lista de proxies confiáveis: IPs exatos (v4/v6) ou CIDRs IPv4, separados por vírgula. */
export function parseTrustedProxies(env = process.env) {
  return String(env.JARVIS_TRUSTED_PROXIES || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isTrustedProxy(remoteAddress, trustedProxies = []) {
  const ip = normalizeIp(remoteAddress);
  if (!ip) return false;
  if (isLoopback(ip)) return true;
  for (const entry of trustedProxies) {
    if (entry === ip) return true;
    const slash = entry.indexOf("/");
    if (slash > 0) {
      const base = ipv4ToInt(entry.slice(0, slash));
      const bits = Number(entry.slice(slash + 1));
      const addr = ipv4ToInt(ip);
      if (base === null || addr === null || !Number.isInteger(bits) || bits < 0 || bits > 32)
        continue;
      if (bits === 0) return true;
      const mask = (0xffffffff << (32 - bits)) >>> 0;
      if ((addr & mask) === (base & mask)) return true;
    }
  }
  return false;
}

/** Primeiro valor de `X-Forwarded-Proto` (o esquema voltado ao cliente), sanitizado. */
export function forwardedProto(headers = {}) {
  const raw = headers["x-forwarded-proto"];
  const first = String(Array.isArray(raw) ? raw[0] : raw || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  return first === "https" || first === "http" ? first : null;
}

/**
 * Decide a flag `Secure` para esta requisição.
 * @returns {{ secure: boolean, reason: string }}
 */
export function resolveCookieSecure({ mode, headers, remoteAddress, trustedProxies, encrypted }) {
  if (mode === "always") return { secure: true, reason: "forced" };
  if (mode === "never") return { secure: false, reason: "forced_off" };
  if (encrypted) return { secure: true, reason: "tls_socket" };
  const proto = forwardedProto(headers);
  if (proto === "https" && isTrustedProxy(remoteAddress, trustedProxies))
    return { secure: true, reason: "trusted_proxy_https" };
  if (proto === "https") return { secure: false, reason: "untrusted_forwarded_proto" };
  return { secure: false, reason: "http" };
}

/** Header `Set-Cookie` da sessão (login/renovação com maxAge>0, logout com maxAge=0). */
export function sessionCookieHeader(sid, maxAge, req, config) {
  const { secure } = resolveCookieSecure({
    mode: config.mode,
    headers: req?.headers,
    remoteAddress: req?.socket?.remoteAddress,
    trustedProxies: config.trustedProxies,
    encrypted: Boolean(req?.socket?.encrypted),
  });
  return `${SESSION_COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${
    secure ? "; Secure" : ""
  }`;
}

export function cookieConfigFromEnv(env = process.env) {
  return { mode: cookieSecureMode(env), trustedProxies: parseTrustedProxies(env) };
}

/**
 * Aviso de boot (ou null). Produção sem `Secure` garantido nunca é silencioso:
 * `never` avisa sempre; `auto` sem proxy confiável avisa que o HTTPS via proxy
 * não receberá a flag até `JARVIS_TRUSTED_PROXIES` apontar o Nginx/túnel.
 */
export function cookieBootWarning(env = process.env) {
  if (env.NODE_ENV !== "production") return null;
  const mode = cookieSecureMode(env);
  if (mode === "always") return null;
  if (mode === "never")
    return (
      "  [aviso] JARVIS_COOKIE_SECURE=0: o cookie de sessão NUNCA leva `Secure`, nem no\n" +
      "          acesso HTTPS externo. Remova a variável (auto) ou defina =1 se todo\n" +
      "          acesso autenticado for HTTPS."
    );
  if (parseTrustedProxies(env).length === 0)
    return (
      "  [aviso] Cookie de sessão em modo auto sem JARVIS_TRUSTED_PROXIES: o `Secure`\n" +
      "          só sai em socket TLS direto/loopback. Para o HTTPS via túnel/Nginx,\n" +
      "          defina JARVIS_TRUSTED_PROXIES com o IP/CIDR do proxy (ex.: a rede Docker\n" +
      "          do Nginx) e garanta X-Forwarded-Proto sanitizado nele. O HTTP da\n" +
      "          LAN/tailnet continua sem `Secure`, como desenhado (D5)."
    );
  return null;
}
