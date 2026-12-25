import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (!process.execArgv.includes("--experimental-test-module-mocks")) {
  test("contrato safeFetch em processo isolado", () => {
    const dir = mkdtempSync(join(tmpdir(), "safe-fetch-contract-"));
    try {
      const env = { ...process.env, JARVIS_DATA_DIR: dir };
      delete env.NODE_TEST_CONTEXT;
      const result = spawnSync(
        process.execPath,
        ["--experimental-test-module-mocks", "--test", "--test-reporter=tap", import.meta.filename],
        { encoding: "utf8", env },
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /# pass 2\b/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
} else {
  const policy = await import("../server/urlpolicy.js");
  let response;
  let options;
  mock.module("../server/urlpolicy.js", {
    namedExports: {
      ...policy,
      assertPublicHost: async (url) => url,
      safeFetch: async (_url, opts) => {
        options = opts;
        return response;
      },
    },
  });
  const { safeFetchUrl } = await import("../server/kh-fetch.js");
  const { githubChannel, redditChannel } = await import("../server/reach.js");
  const reply = (status, text, contentType = "text/plain", truncated = false) => ({
    status,
    headers: { "content-type": contentType },
    body: async () => ({ text, truncated }),
  });

  test("Knowledge Hub usa status, headers e body do safeFetch", async () => {
    response = reply(200, "Olá", "text/plain; charset=utf-8");
    const result = await safeFetchUrl("https://example.com/");
    assert.equal(result.buffer.toString(), "Olá");
    assert.equal(result.mime, "text/plain");
    assert.ok(options.maxBytes > 0);
    response = reply(404, "missing");
    await assert.rejects(safeFetchUrl("https://example.com/"), /kh_fetch_failed/);
    response = reply(200, "data", "image/png");
    await assert.rejects(safeFetchUrl("https://example.com/"), /kh_unsupported_mime/);
    response = reply(200, "partial", "text/plain", true);
    await assert.rejects(safeFetchUrl("https://example.com/"), /kh_too_large/);
    await assert.rejects(safeFetchUrl("http://127.0.0.1/"), /blocked_destination/);
  });

  test("Reach processa JSON e mapeia erros HTTP reais", async () => {
    response = reply(
      200,
      JSON.stringify({ items: [{ name: "repo", full_name: "org/repo" }] }),
      "application/json",
    );
    const result = await githubChannel.search("repo");
    assert.equal(result.ok, true);
    assert.equal(result.items[0].full_name, "org/repo");
    response = reply(403, "forbidden");
    assert.equal((await githubChannel.search("repo")).error.code, "RATE_LIMITED");
    response = reply(404, "missing");
    assert.equal((await githubChannel.repo("org", "repo")).error.code, "NOT_FOUND");
    response = reply(429, "rate limited");
    assert.equal((await redditChannel.search("repo")).error.code, "RATE_LIMITED");
    response = reply(200, "{}", "application/json", true);
    assert.equal((await githubChannel.search("repo")).error.message, "response_too_large");
  });
}
