import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (!process.execArgv.includes("--experimental-test-module-mocks")) {
  test("respostas rejeitadas são encerradas (processo isolado)", () => {
    const dir = mkdtempSync(join(tmpdir(), "safe-fetch-dispose-"));
    try {
      const env = { ...process.env, JARVIS_DATA_DIR: dir };
      delete env.NODE_TEST_CONTEXT;
      const result = spawnSync(
        process.execPath,
        ["--experimental-test-module-mocks", "--test", "--test-reporter=tap", import.meta.filename],
        { encoding: "utf8", env },
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /# pass 4\b/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
} else {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const http = await import("node:http");
  let status = 404;
  let contentType = "text/plain";
  let stream;
  const https = await import("node:https");
  const request = (_url, _options, callback) => {
    const req = new EventEmitter();
    req.end = () => {
      stream = new PassThrough();
      stream.statusCode = status;
      stream.headers = { "content-type": contentType };
      callback(stream); // resposta lenta: headers chegaram, corpo nunca termina
    };
    req.destroy = () => {};
    return req;
  };
  mock.module("node:http", { namedExports: { ...http, request } });
  mock.module("node:https", { namedExports: { ...https, request } });
  const policy = await import("../server/urlpolicy.js");
  mock.module("../server/urlpolicy.js", {
    namedExports: {
      ...policy,
      assertPublicHost: async (url) => url,
    },
  });
  const { safeFetchUrl } = await import("../server/kh-fetch.js");
  const { githubChannel } = await import("../server/reach.js");

  test("KH encerra resposta 404 lenta", async () => {
    status = 404;
    contentType = "text/plain";
    await assert.rejects(safeFetchUrl("http://8.8.8.8/"), /kh_fetch_failed/);
    assert.equal(stream.destroyed, true);
  });
  test("KH encerra resposta com MIME inválido", async () => {
    status = 200;
    contentType = "image/png";
    await assert.rejects(safeFetchUrl("http://8.8.8.8/"), /kh_unsupported_mime/);
    assert.equal(stream.destroyed, true);
  });
  test("Reach encerra resposta 404 lenta", async () => {
    status = 404;
    contentType = "text/plain";
    assert.equal((await githubChannel.repo("org", "repo")).error.code, "NOT_FOUND");
    assert.equal(stream.destroyed, true);
  });
  test("cancelamento é idempotente", async () => {
    const response = await policy.safeFetch("http://8.8.8.8/");
    response.cancel();
    response.cancel();
    assert.equal(stream.destroyed, true);
  });
}
