import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

if (!process.execArgv.includes("--experimental-test-module-mocks")) {
  test("limite de redirects cancela resposta (processo isolado)", () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(
      process.execPath,
      ["--experimental-test-module-mocks", "--test", "--test-reporter=tap", import.meta.filename],
      { encoding: "utf8", env },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /# pass 1\b/);
  });
} else {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const http = await import("node:http");
  const streams = [];
  const request = (_url, _options, callback) => {
    const req = new EventEmitter();
    req.end = () => {
      const stream = new PassThrough();
      stream.statusCode = 302;
      stream.headers = { location: "/next" };
      streams.push(stream);
      callback(stream);
      if (streams.length === 1) stream.end("redirect");
    };
    req.destroy = () => {};
    return req;
  };
  mock.module("node:http", { namedExports: { ...http, request } });
  const { safeFetch } = await import("../server/urlpolicy.js");

  test("ao exceder limite cancela corpo pendente sem seguir outro salto", async () => {
    await assert.rejects(safeFetch("http://8.8.8.8/", { maxRedirects: 1 }), /too_many_redirects/);
    assert.equal(streams.length, 2);
    assert.equal(streams[1].destroyed, true);
  });
}
