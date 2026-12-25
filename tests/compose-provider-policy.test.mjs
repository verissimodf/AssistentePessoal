import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { providerDestination, providerFetch } from "../server/provider-transport.js";

const availability = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
const composeAvailable = availability.status === 0;
const root = resolve(import.meta.dirname, "..");
const specs = [
  ["docker-compose.yml", "assistente"],
  ["docker-compose.staging.yml", "assistente-staging"],
];

for (const [file, service] of specs) {
  test(
    `${file} forwards only explicitly configured provider trust`,
    { skip: !composeAvailable && "Docker Compose unavailable" },
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "jarvis-compose-policy-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const envFile = join(dir, "empty.env");
      writeFileSync(envFile, "");
      const base = "http://ollama-llm:11434/v1";
      const pins = JSON.stringify({ [base]: ["172.20.0.5"] });
      const render = (extra = {}) => {
        const result = spawnSync(
          "docker",
          ["compose", "--env-file", envFile, "-f", join(root, file), "config", "--format", "json"],
          {
            cwd: dir,
            encoding: "utf8",
            env: {
              PATH: process.env.PATH,
              HOME: dir,
              ...(process.env.USERPROFILE ? { USERPROFILE: process.env.USERPROFILE } : {}),
              ...(process.env.ProgramData ? { ProgramData: process.env.ProgramData } : {}),
              ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
              ...extra,
            },
          },
        );
        assert.equal(result.status, 0, result.stderr);
        return JSON.parse(result.stdout).services[service].environment;
      };
      const empty = render();
      assert.equal(empty.JARVIS_TRUSTED_PROVIDER_URLS, "");
      assert.equal(empty.JARVIS_TRUSTED_PROVIDER_IPS, "");
      assert.equal(
        providerDestination(
          `${base}/models`,
          base,
          empty.JARVIS_TRUSTED_PROVIDER_URLS,
          base,
          empty.JARVIS_TRUSTED_PROVIDER_IPS || "{}",
        ).isTrusted,
        false,
      );
      const configured = render({
        JARVIS_TRUSTED_PROVIDER_URLS: base,
        JARVIS_TRUSTED_PROVIDER_IPS: pins,
      });
      assert.equal(configured.JARVIS_TRUSTED_PROVIDER_URLS, base);
      assert.equal(configured.JARVIS_TRUSTED_PROVIDER_IPS, pins);
      assert.deepEqual(
        providerDestination(
          `${base}/models`,
          base,
          configured.JARVIS_TRUSTED_PROVIDER_URLS,
          base,
          configured.JARVIS_TRUSTED_PROVIDER_IPS,
        ).allowedAddresses,
        ["172.20.0.5"],
      );
      assert.throws(
        () => providerDestination(`${base}/models`, base, base, base, "{}"),
        /trusted_provider_ips_required/,
      );
      assert.throws(
        () => providerDestination(`${base}/models`, base, base, base, "not-json"),
        /invalid_trusted_provider_ips/,
      );
      const previousUrls = process.env.JARVIS_TRUSTED_PROVIDER_URLS;
      const previousIps = process.env.JARVIS_TRUSTED_PROVIDER_IPS;
      t.after(() => {
        if (previousUrls === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_URLS;
        else process.env.JARVIS_TRUSTED_PROVIDER_URLS = previousUrls;
        if (previousIps === undefined) delete process.env.JARVIS_TRUSTED_PROVIDER_IPS;
        else process.env.JARVIS_TRUSTED_PROVIDER_IPS = previousIps;
      });
      const privateLookup = (_host, _options, callback) =>
        callback(null, [{ address: "127.0.0.1", family: 4 }]);
      Object.assign(process.env, {
        JARVIS_TRUSTED_PROVIDER_URLS: empty.JARVIS_TRUSTED_PROVIDER_URLS,
        JARVIS_TRUSTED_PROVIDER_IPS: empty.JARVIS_TRUSTED_PROVIDER_IPS,
      });
      await assert.rejects(
        providerFetch(`${base}/models`, {}, base, base, privateLookup),
        /blocked_destination/,
      );
      Object.assign(process.env, {
        JARVIS_TRUSTED_PROVIDER_URLS: configured.JARVIS_TRUSTED_PROVIDER_URLS,
        JARVIS_TRUSTED_PROVIDER_IPS: configured.JARVIS_TRUSTED_PROVIDER_IPS,
      });
      await assert.rejects(
        providerFetch(`${base}/models`, {}, base, base, privateLookup),
        /blocked_destination/,
      );
    },
  );
}
