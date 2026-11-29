import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { guardedLookup, isBlockedAddress } from "./urlpolicy.js";

function endpoint(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("invalid_provider_url");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.hash ||
    url.search
  ) {
    throw new Error("invalid_provider_url");
  }
  return url;
}

function ipKey(raw) {
  if (typeof raw !== "string" || !isIP(raw)) throw new Error("invalid_trusted_provider_ip");
  return isIP(raw) === 6 ? new URL(`http://[${raw}]/`).hostname.slice(1, -1) : raw;
}

export function providerDestination(
  raw,
  baseUrl,
  trusted = process.env.JARVIS_TRUSTED_PROVIDER_URLS || "",
  trustedBaseUrl = baseUrl,
  pins = process.env.JARVIS_TRUSTED_PROVIDER_IPS || "{}",
) {
  const url = endpoint(raw);
  const base = endpoint(baseUrl);
  const trustedBase = endpoint(trustedBaseUrl);
  if (base.origin !== trustedBase.origin) throw new Error("provider_endpoint_mismatch");
  const prefix = base.pathname.replace(/\/$/, "");
  if (
    url.origin !== base.origin ||
    !(url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))
  ) {
    throw new Error("provider_endpoint_mismatch");
  }
  const entries = trusted
    ? trusted.split(",").map((item) => {
        if (!item.trim()) throw new Error("invalid_trusted_provider_url");
        return endpoint(item.trim()).href.replace(/\/$/, "");
      })
    : [];
  const isTrusted = entries.includes(trustedBase.href.replace(/\/$/, ""));
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!isTrusted && isIP(host) && isBlockedAddress(host)) throw new Error("blocked_destination");
  let allowedAddresses = null;
  if (isTrusted) {
    let configured;
    try {
      configured = JSON.parse(pins);
    } catch {
      throw new Error("invalid_trusted_provider_ips");
    }
    if (!configured || typeof configured !== "object" || Array.isArray(configured))
      throw new Error("invalid_trusted_provider_ips");
    const key = trustedBase.href.replace(/\/$/, "");
    const values = configured[key];
    if (values !== undefined && (!Array.isArray(values) || !values.length))
      throw new Error("invalid_trusted_provider_ips");
    allowedAddresses = values ? values.map(ipKey) : isIP(host) ? [ipKey(host)] : [];
    if (!allowedAddresses.length) throw new Error("trusted_provider_ips_required");
    if (isIP(host) && !allowedAddresses.includes(ipKey(host)))
      throw new Error("blocked_destination");
  }
  return { url, isTrusted, allowedAddresses };
}

function pinnedLookup(host, options, callback, addresses, resolver) {
  resolver(host, { all: true, verbatim: true }, (error, records) => {
    if (error) return callback(error);
    if (!Array.isArray(records) || !records.length) return callback(new Error("dns_no_answer"));
    try {
      if (records.some((record) => !addresses.includes(ipKey(record.address)))) {
        return callback(new Error("blocked_destination"));
      }
    } catch {
      return callback(new Error("blocked_destination"));
    }
    if (options?.all) return callback(null, records);
    callback(null, records[0].address, records[0].family);
  });
}

export async function providerFetch(
  raw,
  options = {},
  baseUrl = raw,
  trustedBaseUrl = baseUrl,
  resolver = dnsLookup,
) {
  const { url, isTrusted, allowedAddresses } = providerDestination(
    raw,
    baseUrl,
    undefined,
    trustedBaseUrl,
  );
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const lookup = isTrusted
      ? (host, opts, cb) => pinnedLookup(host, opts, cb, allowedAddresses, resolver)
      : (host, opts, cb) => guardedLookup(host, opts, cb, { resolve: resolver });
    const req = request(
      url,
      {
        method: options.method || "GET",
        headers: options.headers,
        signal: options.signal,
        agent: false,
        lookup,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.destroy();
          reject(new Error("provider_redirect_blocked"));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 16_000_000) res.destroy(new Error("provider_response_too_large"));
          else chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            resolve(
              new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), {
                status,
                headers: res.headers,
              }),
            );
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(options.body);
  });
}
