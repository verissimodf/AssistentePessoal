import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "jarvis-scope-test-"));
process.env.JARVIS_DATA_DIR = dataDir;
const { TOOL_DEFS } = await import("../server/tools.js");
const { TOOL_SCOPES } = await import("../server/auth.js");

test("every defined tool has an explicit authorization scope", () => {
  for (const name of Object.keys(TOOL_DEFS)) {
    assert.ok(Object.hasOwn(TOOL_SCOPES, name), `missing scope for ${name}`);
    assert.equal(typeof TOOL_SCOPES[name], "string", `invalid scope for ${name}`);
    assert.ok(TOOL_SCOPES[name].length, `empty scope for ${name}`);
  }
});

after(async () => {
  const { db } = await import("../server/db.js");
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});
