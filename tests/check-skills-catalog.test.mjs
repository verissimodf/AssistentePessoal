// Fase 0, item 0.8 (D7): referência ≠ ativação nas skills vendorizadas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../scripts/check-skills-catalog.mjs";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const COMMIT = "a".repeat(40);

function write(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

function fixture({
  provisioned = ["pack-ativo"],
  catalogOverrides = {},
  manifestCommit = COMMIT,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "skills-catalog-"));
  write(
    root,
    "scripts/setup-global-skills.mjs",
    [
      'export const ESSENTIAL_SKILLS = [\n  { id: "builtin-a" },\n];',
      ...provisioned.map(
        (dir) => `const fonte_${dir.replaceAll("-", "_")} = join("skills", "vendor", "${dir}");`,
      ),
    ].join("\n"),
  );
  write(
    root,
    "skills/vendor/pack-ativo/manifest.json",
    JSON.stringify({
      schema: 1,
      upstream: { repo: "https://example.invalid/pack", commit: manifestCommit, license: "MIT" },
      skills: [{ id: "skill-a", path: "skill-a/SKILL.md" }],
    }),
  );
  write(root, "skills/vendor/pack-ativo/PROVENANCE.md", "# Proveniência\n");
  write(root, "skills/vendor/pack-ativo/skill-a/SKILL.md", "# Skill A\n");
  write(root, "skills/vendor/pack-referencia/skill-b/SKILL.md", "# Skill B\n");
  const catalog = {
    schema: 1,
    contagens: {
      arquivosSkillMdVendorizados: 2,
      skillsVendorizadasAtivas: 1,
      skillsEmbutidas: 1,
      totalCatalogoAtivo: 2,
      arquivosSkillMdSomenteReferencia: 1,
    },
    fontesAtivas: [
      {
        diretorio: "pack-ativo",
        repo: "https://example.invalid/pack",
        commit: COMMIT,
        licenca: "MIT",
        skills: 1,
        revisao: "aprovada em teste",
      },
    ],
    somenteReferencia: [
      {
        diretorio: "pack-referencia",
        tipo: "pacote",
        arquivosSkillMd: 1,
        proveniencia: "desconhecida/não verificada",
      },
    ],
    copiasReferenciaNaRaiz: { diretorios: [], arquivosSkillMd: 0 },
    ...catalogOverrides,
  };
  write(root, "skills/vendor/CATALOGO.json", JSON.stringify(catalog));
  write(
    root,
    "README.md",
    "**2 skills no catálogo atual:** 1 embutidas + 1 vendorizadas ativas.\n" +
      "1 arquivos `SKILL.md` somente-referência (2 vendorizados no total).\n",
  );
  return root;
}

test("repositório real: catálogo, proveniência e contagens consistentes", () => {
  const { ok, errors } = runCheck(repoRoot);
  assert.equal(ok, true, errors.join("\n"));
});

test("fixture mínima consistente passa", () => {
  const { ok, errors } = runCheck(fixture());
  assert.equal(ok, true, errors.join("\n"));
});

test("skill de referência provisionada sem revisão registrada falha", () => {
  const { ok, errors } = runCheck(fixture({ provisioned: ["pack-ativo", "pack-referencia"] }));
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /fontes ativas divergem/);
});

test("commit upstream zero não é proveniência", () => {
  const { ok, errors } = runCheck(fixture({ manifestCommit: "0".repeat(40) }));
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /commit upstream zero/);
});

test("contagem documentada divergente do inventário falha", () => {
  const root = fixture({
    catalogOverrides: {
      contagens: {
        arquivosSkillMdVendorizados: 99,
        skillsVendorizadasAtivas: 1,
        skillsEmbutidas: 1,
        totalCatalogoAtivo: 2,
        arquivosSkillMdSomenteReferencia: 1,
      },
    },
  });
  const { ok, errors } = runCheck(root);
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /arquivosSkillMdVendorizados/);
});

test("diretório vendorizado não classificado falha", () => {
  const root = fixture();
  write(root, "skills/vendor/pacote-novo/skill-c/SKILL.md", "# Skill C\n");
  const { ok, errors } = runCheck(root);
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /não classificado/);
});

test("manifest apontando para arquivo inexistente falha", () => {
  const root = fixture();
  write(
    root,
    "skills/vendor/pack-ativo/manifest.json",
    JSON.stringify({
      schema: 1,
      upstream: { repo: "https://example.invalid/pack", commit: COMMIT, license: "MIT" },
      skills: [{ id: "skill-a", path: "skill-a/NAO-EXISTE.md" }],
    }),
  );
  const { ok, errors } = runCheck(root);
  assert.equal(ok, false);
  assert.match(errors.join("\n"), /não existe/);
});
