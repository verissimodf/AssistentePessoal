import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dir = mkdtempSync(join(tmpdir(), "jarvis-shell-tree-"));
process.env.JARVIS_DATA_DIR = dir;
const { runShell } = await import("../server/tools.js");
const { db } = await import("../server/db.js");

test(
  "timeout terminates a spawned descendant before it can write",
  { skip: process.platform === "win32" && "POSIX process-group kill test" },
  async () => {
    const started = join(dir, "started");
    const escaped = join(dir, "escaped");
    const descendant = join(dir, "descendant.cjs");
    const parent = join(dir, "parent.cjs");
    writeFileSync(
      descendant,
      `const fs=require('node:fs'); fs.writeFileSync(${JSON.stringify(started)},'started'); setTimeout(()=>fs.writeFileSync(${JSON.stringify(escaped)},'escaped'),2500);`,
    );
    writeFileSync(
      parent,
      `require('node:child_process').spawn(process.execPath,[${JSON.stringify(descendant)}],{stdio:'ignore'}); setInterval(()=>{},1000);`,
    );
    const result = await runShell(`"${process.execPath}" "${parent}"`, 1200);
    assert.equal(result.state, "timeout", result.output);
    assert.equal(existsSync(started), true, "descendant must start before timeout");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    assert.equal(existsSync(escaped), false, "descendant survived timeout");
  },
);

test.after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
