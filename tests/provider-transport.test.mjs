import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { providerDestination, providerFetch } from "../server/provider-transport.js";

test("untrusted literal and DNS loopback are blocked before a request", async () => {
  await assert.rejects(
    providerFetch("http://127.0.0.1:1234/v1/models", {}, "http://127.0.0.1:1234/v1"),
    /blocked_destination/,
  );
  await assert.rejects(
    providerFetch("http://localhost:1234/v1/models", {}, "http://localhost:1234/v1"),
    /blocked_destination/,
  );
});

test("connection lookup rejects mixed and rebound DNS answers", async () => {
  const base = "http://rebind.example:1234/v1";
  for (const addresses of [
    [
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ],
    [{ address: "127.0.0.1", family: 4 }],
  ]) {
    let lookups = 0;
    const resolve = (_host, _opts, cb) => {
      lookups++;
      cb(null, addresses);
    };
    await assert.rejects(
      providerFetch(`${base}/models`, {}, base, base, resolve),
      /blocked_destination/,
    );
    assert.equal(lookups, 1);
  }
});

test("trusted host must pin every DNS answer on every connection", async (t) => {
  const base = "http://sidecar.invalid:1234/v1";
  const oldUrls = process.env.JARVIS_TRUSTED_PROVIDER_URLS;
  const oldIps = process.env.JARVIS_TRUSTED_PROVIDER_IPS;
  process.env.JARVIS_TRUSTED_PROVIDER_URLS = base;
  process.env.JARVIS_TRUSTED_PROVIDER_IPS = JSON.stringify({ [base]: ["127.0.0.1"] });
  t.after(() => {
    if (oldUrls === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_URLS;
    else process.env.JARVIS_TRUSTED_PROVIDER_URLS = oldUrls;
    if (oldIps === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_IPS;
    else process.env.JARVIS_TRUSTED_PROVIDER_IPS = oldIps;
  });
  for (const addresses of [
    [
      { address: "127.0.0.1", family: 4 },
      { address: "127.0.0.2", family: 4 },
    ],
    [{ address: "127.0.0.2", family: 4 }],
  ]) {
    const resolver = (_host, _opts, cb) => cb(null, addresses);
    await assert.rejects(
      providerFetch(`${base}/models`, {}, base, base, resolver),
      /blocked_destination/,
    );
  }
  delete process.env.JARVIS_TRUSTED_PROVIDER_IPS;
  await assert.rejects(providerFetch(`${base}/models`, {}, base), /trusted_provider_ips_required/);
});

test("trusted URL is exact, validates configuration and prevents endpoint escape", () => {
  const base = "http://127.0.0.1:1234/v1";
  assert.equal(providerDestination(`${base}/models`, base, base).isTrusted, true);
  assert.throws(
    () => providerDestination(`${base}/models`, base, "http://127.0.0.1:1235/v1"),
    /blocked_destination/,
  );
  assert.throws(
    () => providerDestination("http://127.0.0.1:1234/v2", base, base),
    /provider_endpoint_mismatch/,
  );
  assert.throws(
    () => providerDestination(`${base}/models`, base, `${base},`),
    /invalid_trusted_provider_url/,
  );
  assert.throws(
    () => providerDestination(`${base}/models`, base, "http://a:b@localhost:1234"),
    /invalid_provider_url/,
  );
});

test("trusted sidecar accepts POST but redirect never forwards credentials", async (t) => {
  let received = 0;
  let redirected = 0;
  const server = createServer((req, res) => {
    if (req.url === "/v1/redirect") {
      res.writeHead(302, { location: "/v1/stolen" });
      res.end();
    } else if (req.url === "/v1/stolen") {
      redirected++;
      res.end();
    } else {
      received++;
      assert.equal(req.headers.authorization, "Bearer test");
      res.setHeader("content-type", "application/json");
      res.end('{"choices":[]}');
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  const previous = process.env.JARVIS_TRUSTED_PROVIDER_URLS;
  process.env.JARVIS_TRUSTED_PROVIDER_URLS = base;
  t.after(() => {
    if (previous === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_URLS;
    else process.env.JARVIS_TRUSTED_PROVIDER_URLS = previous;
  });
  const options = { method: "POST", headers: { authorization: "Bearer test" }, body: "{}" };
  const response = await providerFetch(`${base}/chat/completions`, options, base);
  assert.deepEqual(await response.json(), { choices: [] });
  await assert.rejects(
    providerFetch(`${base}/redirect`, options, base),
    /provider_redirect_blocked/,
  );
  assert.equal(received, 1);
  assert.equal(redirected, 0);
  const namedBase = `http://sidecar.invalid:${server.address().port}/v1`;
  const previousIps = process.env.JARVIS_TRUSTED_PROVIDER_IPS;
  t.after(() => {
    if (previousIps === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_IPS;
    else process.env.JARVIS_TRUSTED_PROVIDER_IPS = previousIps;
  });
  process.env.JARVIS_TRUSTED_PROVIDER_URLS = namedBase;
  process.env.JARVIS_TRUSTED_PROVIDER_IPS = JSON.stringify({ [namedBase]: ["127.0.0.1"] });
  const resolver = (_host, _opts, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]);
  assert.equal(
    (await providerFetch(`${namedBase}/chat/completions`, options, namedBase, namedBase, resolver))
      .ok,
    true,
  );
  assert.equal(received, 2);
});
