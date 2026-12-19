// Matriz do cookie de sessão `Secure` (Fase 0, item 0.6 — decisão D5): HTTP local
// deliberado sem a flag, HTTPS via proxy confiável com a flag, header forjado por
// cliente não confiável ignorado, overrides explícitos e logout nos dois modos.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cookieBootWarning,
  cookieSecureMode,
  isTrustedProxy,
  resolveCookieSecure,
  sessionCookieHeader,
} from "../server/session-cookie.js";

const PROXIES = ["192.168.2.10", "172.20.0.0/16"];
const req = (remoteAddress, proto) => ({
  headers: proto ? { "x-forwarded-proto": proto } : {},
  socket: { remoteAddress },
});
const auto = { mode: "auto", trustedProxies: PROXIES };

test("auto: HTTP local direto (LAN/tailnet) não leva Secure e o login funciona", () => {
  const h = sessionCookieHeader("jss_x", 3600, req("192.168.2.50"), auto);
  assert.match(h, /^jarvis_sid=jss_x; HttpOnly; SameSite=Strict; Path=\/; Max-Age=3600$/);
});

test("auto: HTTPS via proxy confiável (túnel/Nginx) leva Secure", () => {
  const h = sessionCookieHeader("jss_x", 3600, req("192.168.2.10", "https"), auto);
  assert.match(h, /; Secure$/);
  assert.match(h, /HttpOnly/);
  assert.match(h, /SameSite=Strict/);
});

test("auto: proxy confiável por CIDR e primeiro valor da cadeia X-Forwarded-Proto", () => {
  const r = resolveCookieSecure({
    mode: "auto",
    headers: { "x-forwarded-proto": "https, http" },
    remoteAddress: "172.20.5.9",
    trustedProxies: PROXIES,
  });
  assert.deepEqual(r, { secure: true, reason: "trusted_proxy_https" });
});

test("auto: x-forwarded-proto forjado por cliente não confiável é ignorado", () => {
  const h = sessionCookieHeader("jss_x", 3600, req("203.0.113.77", "https"), auto);
  assert.doesNotMatch(h, /Secure/);
  const r = resolveCookieSecure({
    mode: "auto",
    headers: { "x-forwarded-proto": "https" },
    remoteAddress: "203.0.113.77",
    trustedProxies: PROXIES,
  });
  assert.equal(r.reason, "untrusted_forwarded_proto");
});

test("auto: sem proxy confiável configurado, só loopback/TLS direto eleva", () => {
  const none = { mode: "auto", trustedProxies: [] };
  assert.doesNotMatch(
    sessionCookieHeader("jss_x", 1, req("192.168.2.10", "https"), none),
    /Secure/,
  );
  assert.match(sessionCookieHeader("jss_x", 1, req("127.0.0.1", "https"), none), /; Secure$/);
  const tls = { headers: {}, socket: { remoteAddress: "203.0.113.1", encrypted: true } };
  assert.match(sessionCookieHeader("jss_x", 1, tls, none), /; Secure$/);
});

test("override =1/always força Secure até no HTTP local; =0/never nunca emite", () => {
  assert.equal(cookieSecureMode({ JARVIS_COOKIE_SECURE: "1" }), "always");
  assert.equal(cookieSecureMode({ JARVIS_COOKIE_SECURE: "0" }), "never");
  assert.equal(cookieSecureMode({}), "auto");
  assert.equal(cookieSecureMode({ JARVIS_COOKIE_SECURE: "lixo" }), "auto");
  assert.match(
    sessionCookieHeader("jss_x", 1, req("192.168.2.50"), { mode: "always", trustedProxies: [] }),
    /; Secure$/,
  );
  assert.doesNotMatch(
    sessionCookieHeader("jss_x", 1, req("192.168.2.10", "https"), {
      mode: "never",
      trustedProxies: PROXIES,
    }),
    /Secure/,
  );
});

test("logout limpa o cookie com a mesma decisão Secure do modo da requisição", () => {
  const https = sessionCookieHeader("", 0, req("192.168.2.10", "https"), auto);
  assert.match(https, /^jarvis_sid=; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0; Secure$/);
  const http = sessionCookieHeader("", 0, req("192.168.2.50"), auto);
  assert.match(http, /^jarvis_sid=; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0$/);
});

test("isTrustedProxy: exato, CIDR, ::ffff: e entradas inválidas", () => {
  assert.equal(isTrustedProxy("::ffff:192.168.2.10", PROXIES), true);
  assert.equal(isTrustedProxy("172.20.9.1", PROXIES), true);
  assert.equal(isTrustedProxy("172.21.0.1", PROXIES), false);
  assert.equal(isTrustedProxy("172.20.0.1", ["172.20.0.0/33", "não-ip"]), false);
  assert.equal(isTrustedProxy("", PROXIES), false);
});

test("aviso de boot: produção nunca fica silenciosa sem Secure garantido", () => {
  assert.match(cookieBootWarning({ NODE_ENV: "production", JARVIS_COOKIE_SECURE: "0" }), /NUNCA/);
  assert.match(cookieBootWarning({ NODE_ENV: "production" }), /JARVIS_TRUSTED_PROXIES/);
  assert.equal(
    cookieBootWarning({ NODE_ENV: "production", JARVIS_TRUSTED_PROXIES: "192.168.2.10" }),
    null,
  );
  assert.equal(cookieBootWarning({ NODE_ENV: "production", JARVIS_COOKIE_SECURE: "1" }), null);
  assert.equal(cookieBootWarning({}), null);
});
