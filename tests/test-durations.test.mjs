// Relatório de duração (Fase 1, item 1.10): parser e agregação do
// scripts/report-test-durations.mjs sobre fixture JUnit do node:test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  parseJUnitDurations,
  summarizeDurations,
} from "../scripts/report-test-durations.mjs";

const XML = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
\t<testcase name="lento &quot;aspas&quot;" time="1.250000" classname="test" file="/repo/tests/a.test.mjs"/>
\t<testcase name="rápido" time="0.010000" classname="test" file="/repo/tests/a.test.mjs"/>
\t<testcase name="médio" time="0.500000" classname="test" file="/repo/tests/b.test.mjs"/>
</testsuites>`;

test("parser lê nome, tempo e arquivo de cada caso", () => {
  const cases = parseJUnitDurations(XML);
  assert.equal(cases.length, 3);
  assert.deepEqual(cases[0], {
    name: 'lento "aspas"',
    seconds: 1.25,
    file: "/repo/tests/a.test.mjs",
  });
});

test("resumo ordena do mais lento e agrega por arquivo", () => {
  const { slowest, files } = summarizeDurations(parseJUnitDurations(XML), "/repo");
  assert.deepEqual(
    slowest.map((c) => c.name),
    ['lento "aspas"', "médio", "rápido"],
  );
  assert.equal(files[0].file, join("tests", "a.test.mjs"));
  assert.equal(files[0].cases, 2);
  assert.ok(Math.abs(files[0].seconds - 1.26) < 1e-9);
});
