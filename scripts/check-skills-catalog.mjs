#!/usr/bin/env node
// Fase 0, item 0.8 (decisão D7): curadoria das skills vendorizadas.
// Referência ≠ ativação: uma fonte só entra no hub ativo se estiver em
// BUNDLED_SKILL_SOURCES (scripts/setup-global-skills.mjs) E registrada como
// revisada em skills/vendor/CATALOGO.json. Esta trava falha se os dois
// divergirem, se proveniência sumir/ficar inválida ou se as contagens
// documentadas (CATALOGO.json e README.md) divergirem do inventário real.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ZERO_COMMIT = "0".repeat(40);

function walkSkillMd(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) count += walkSkillMd(full);
    else if (entry.isFile() && entry.name === "SKILL.md") count += 1;
  }
  return count;
}

function readJson(path, errors, label) {
  if (!existsSync(path)) {
    errors.push(
      `${label}: arquivo ausente. Esperado: JSON válido. Encontrado: nada. Como corrigir: restaure o arquivo ou registre a mudança em skills/vendor/CATALOGO.json.`,
    );
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    errors.push(
      `${label}: JSON inválido. Esperado: JSON válido. Encontrado: erro de parse. Como corrigir: corrija a sintaxe do arquivo.`,
    );
    return null;
  }
}

export function runCheck(root) {
  const errors = [];
  const vendorDir = join(root, "skills", "vendor");
  const catalog = readJson(join(vendorDir, "CATALOGO.json"), errors, "skills/vendor/CATALOGO.json");
  if (!catalog) return { ok: false, errors };
  if (catalog.schema !== 1) {
    errors.push(
      `skills/vendor/CATALOGO.json: schema divergente. Esperado: 1. Encontrado: ${catalog.schema}. Como corrigir: ajuste o schema ou atualize esta trava junto.`,
    );
  }

  const active = catalog.fontesAtivas ?? [];
  const reference = catalog.somenteReferencia ?? [];
  const rootCopies = catalog.copiasReferenciaNaRaiz?.diretorios ?? [];
  const activeDirs = active.map((f) => f.diretorio);

  // 1. Fontes provisionadas no código == fontes ativas revisadas no catálogo.
  const setupPath = join(root, "scripts", "setup-global-skills.mjs");
  const setup = existsSync(setupPath) ? readFileSync(setupPath, "utf8") : "";
  const provisioned = [
    ...new Set([...setup.matchAll(/"vendor",\s*"([^"]+)"/g)].map((m) => m[1])),
  ].sort();
  const declaredActive = [...activeDirs].sort();
  if (JSON.stringify(provisioned) !== JSON.stringify(declaredActive)) {
    errors.push(
      `scripts/setup-global-skills.mjs × skills/vendor/CATALOGO.json: fontes ativas divergem. Esperado (catálogo revisado): ${declaredActive.join(", ") || "nenhuma"}. Encontrado (provisionamento): ${provisioned.join(", ") || "nenhuma"}. Como corrigir: ativar skill de referência exige revisão registrada em CATALOGO.json (campo revisao) no mesmo PR; sem revisão, remova a fonte do provisionamento.`,
    );
  }
  for (const fonte of active) {
    if (!fonte.revisao || !String(fonte.revisao).trim()) {
      errors.push(
        `skills/vendor/CATALOGO.json: fonte ativa "${fonte.diretorio}" sem registro de revisão. Esperado: campo revisao preenchido. Encontrado: vazio. Como corrigir: registre quem revisou e com base em quê antes de ativar.`,
      );
    }
  }

  // 2. Todo diretório de topo em skills/vendor/ classificado (ativo ou referência).
  const topDirs = existsSync(vendorDir)
    ? readdirSync(vendorDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
    : [];
  const classified = new Set([
    ...activeDirs,
    ...reference.map((f) => f.diretorio),
    ...rootCopies,
  ]);
  for (const dir of topDirs) {
    if (!classified.has(dir)) {
      errors.push(
        `skills/vendor/${dir}: diretório não classificado. Esperado: entrada em fontesAtivas, somenteReferencia ou copiasReferenciaNaRaiz de CATALOGO.json. Encontrado: nenhuma. Como corrigir: classifique com proveniência (ou "desconhecida/não verificada") antes de commitar.`,
      );
    }
  }
  for (const dir of classified) {
    if (!topDirs.includes(dir)) {
      errors.push(
        `skills/vendor/CATALOGO.json: diretório "${dir}" registrado mas ausente em skills/vendor/. Esperado: diretório existente. Encontrado: ausente. Como corrigir: remova/atualize o registro no mesmo PR da remoção.`,
      );
    }
  }

  // 3. Manifests de proveniência válidos; commit zero nunca é proveniência.
  let activeSkills = 0;
  for (const dir of topDirs) {
    const manifestPath = join(vendorDir, dir, "manifest.json");
    const isActive = activeDirs.includes(dir);
    if (!existsSync(manifestPath)) {
      if (isActive) {
        errors.push(
          `skills/vendor/${dir}/manifest.json: fonte ativa sem manifest. Esperado: manifest.json com upstream/commit/licença. Encontrado: ausente. Como corrigir: restaure o manifest ou desative a fonte com revisão registrada.`,
        );
      }
      continue;
    }
    const manifest = readJson(manifestPath, errors, `skills/vendor/${dir}/manifest.json`);
    if (!manifest) continue;
    const upstream = manifest.upstream ?? {};
    const commit = upstream.commit;
    if (commit === ZERO_COMMIT) {
      errors.push(
        `skills/vendor/${dir}/manifest.json: commit upstream zero não é proveniência. Esperado: commit real de 40 hex ou commit null com commitStatus "unknown". Encontrado: ${ZERO_COMMIT}. Como corrigir: fixe o commit real revisado ou marque explicitamente como desconhecido, sem inventar.`,
      );
    } else if (commit === null || commit === undefined) {
      if (upstream.commitStatus !== "unknown") {
        errors.push(
          `skills/vendor/${dir}/manifest.json: commit ausente sem marca de desconhecido. Esperado: commitStatus "unknown". Encontrado: ${upstream.commitStatus ?? "nada"}. Como corrigir: declare commitStatus "unknown" ou fixe o commit real.`,
        );
      }
      if (isActive) {
        errors.push(
          `skills/vendor/${dir}/manifest.json: fonte ativa com commit desconhecido. Esperado: commit real fixado para provisionar. Encontrado: desconhecido. Como corrigir: fixe o commit revisado ou mova a fonte para somente-referência.`,
        );
      }
    } else if (!/^[0-9a-f]{40}$/i.test(String(commit))) {
      errors.push(
        `skills/vendor/${dir}/manifest.json: commit inválido. Esperado: 40 hex ou null + commitStatus "unknown". Encontrado: ${commit}. Como corrigir: corrija para o commit real ou marque como desconhecido.`,
      );
    }
    if (!upstream.repo || !upstream.license) {
      errors.push(
        `skills/vendor/${dir}/manifest.json: proveniência incompleta. Esperado: upstream.repo e upstream.license. Encontrado: repo=${upstream.repo ?? "nada"}, license=${upstream.license ?? "nada"}. Como corrigir: complete a partir do upstream ou declare desconhecido no CATALOGO.json.`,
      );
    }
    if (!existsSync(join(vendorDir, dir, "PROVENANCE.md"))) {
      errors.push(
        `skills/vendor/${dir}/PROVENANCE.md: ausente para pacote com manifest. Esperado: PROVENANCE.md ao lado do manifest. Encontrado: ausente. Como corrigir: restaure a proveniência documentada.`,
      );
    }
    const skills = Array.isArray(manifest.skills) ? manifest.skills : [];
    const ids = new Set();
    for (const skill of skills) {
      if (ids.has(skill.id)) {
        errors.push(
          `skills/vendor/${dir}/manifest.json: id duplicado "${skill.id}". Esperado: ids únicos. Encontrado: repetido. Como corrigir: remova a duplicata do manifest.`,
        );
      }
      ids.add(skill.id);
      if (!skill.path || !existsSync(join(vendorDir, dir, skill.path))) {
        errors.push(
          `skills/vendor/${dir}/manifest.json: caminho da skill "${skill.id}" não existe. Esperado: arquivo em ${skill.path}. Encontrado: ausente. Como corrigir: corrija o caminho para o arquivo real ou remova a entrada sem arquivo.`,
        );
      }
    }
    if (isActive) {
      activeSkills += skills.length;
      const declared = active.find((f) => f.diretorio === dir);
      if (declared && declared.skills !== skills.length) {
        errors.push(
          `skills/vendor/CATALOGO.json: contagem da fonte "${dir}" diverge. Esperado: ${skills.length} (manifest). Encontrado: ${declared.skills}. Como corrigir: atualize CATALOGO.json e o README no mesmo PR.`,
        );
      }
      if (declared && declared.commit !== commit) {
        errors.push(
          `skills/vendor/CATALOGO.json: commit da fonte "${dir}" diverge do manifest. Esperado: ${commit}. Encontrado: ${declared.commit}. Como corrigir: sincronize CATALOGO.json com o manifest revisado.`,
        );
      }
    }
  }

  // 4. Contagens: inventário real × CATALOGO.json × README.md.
  const totalSkillMd = existsSync(vendorDir) ? walkSkillMd(vendorDir) : 0;
  const essentialBlock = setup.match(/ESSENTIAL_SKILLS = \[([\s\S]*?)\n\];/)?.[1] ?? "";
  const builtin = [...essentialBlock.matchAll(/\bid: "/g)].length;
  const referenceSkillMd = totalSkillMd - activeSkills;
  const expected = {
    arquivosSkillMdVendorizados: totalSkillMd,
    skillsVendorizadasAtivas: activeSkills,
    skillsEmbutidas: builtin,
    totalCatalogoAtivo: builtin + activeSkills,
    arquivosSkillMdSomenteReferencia: referenceSkillMd,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (catalog.contagens?.[key] !== value) {
      errors.push(
        `skills/vendor/CATALOGO.json: contagem "${key}" diverge do inventário. Esperado: ${value}. Encontrado: ${catalog.contagens?.[key] ?? "nada"}. Como corrigir: atualize contagens em CATALOGO.json e a seção de skills do README.md no mesmo PR.`,
      );
    }
  }
  for (const entry of reference) {
    const dirPath = join(vendorDir, entry.diretorio);
    const real = existsSync(dirPath) && statSync(dirPath).isDirectory() ? walkSkillMd(dirPath) : 0;
    if (entry.arquivosSkillMd !== real) {
      errors.push(
        `skills/vendor/CATALOGO.json: arquivos SKILL.md de referência "${entry.diretorio}" divergem. Esperado: ${real}. Encontrado: ${entry.arquivosSkillMd}. Como corrigir: atualize o registro no mesmo PR da mudança de conteúdo.`,
      );
    }
    if (!entry.proveniencia || !String(entry.proveniencia).trim()) {
      errors.push(
        `skills/vendor/CATALOGO.json: referência "${entry.diretorio}" sem proveniência declarada. Esperado: origem ou "desconhecida/não verificada". Encontrado: vazio. Como corrigir: declare a proveniência sem inventar commit/URL.`,
      );
    }
  }
  const rootCopiesReal = rootCopies.reduce((sum, dir) => {
    const dirPath = join(vendorDir, dir);
    return sum + (existsSync(dirPath) ? walkSkillMd(dirPath) : 0);
  }, 0);
  if (catalog.copiasReferenciaNaRaiz?.arquivosSkillMd !== rootCopiesReal) {
    errors.push(
      `skills/vendor/CATALOGO.json: cópias de referência na raiz divergem. Esperado: ${rootCopiesReal} arquivos SKILL.md. Encontrado: ${catalog.copiasReferenciaNaRaiz?.arquivosSkillMd ?? "nada"}. Como corrigir: atualize copiasReferenciaNaRaiz no mesmo PR.`,
    );
  }

  const readmePath = join(root, "README.md");
  const readme = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const activeLine = readme.match(
    /\*\*(\d+) skills no catálogo atual:\*\* (\d+) embutidas[\s\S]*?\+ (\d+) vendorizadas ativas/,
  );
  if (!activeLine) {
    errors.push(
      `README.md: linha de contagem do catálogo ativo não encontrada. Esperado: "**${expected.totalCatalogoAtivo} skills no catálogo atual:** ${builtin} embutidas + ${activeSkills} vendorizadas ativas". Encontrado: nenhuma. Como corrigir: restaure a linha na seção de skills com os números do inventário.`,
    );
  } else if (
    Number(activeLine[1]) !== expected.totalCatalogoAtivo ||
    Number(activeLine[2]) !== builtin ||
    Number(activeLine[3]) !== activeSkills
  ) {
    errors.push(
      `README.md: contagem do catálogo ativo diverge. Esperado: ${expected.totalCatalogoAtivo} no total, ${builtin} embutidas + ${activeSkills} vendorizadas ativas. Encontrado: ${activeLine[1]} no total, ${activeLine[2]} embutidas + ${activeLine[3]} vendorizadas ativas. Como corrigir: atualize a seção de skills do README.md.`,
    );
  }
  const referenceLine = readme.match(
    /(\d+) arquivos `SKILL\.md` somente-referência \((\d+) vendorizados no total\)/,
  );
  if (!referenceLine) {
    errors.push(
      `README.md: linha de contagem somente-referência não encontrada. Esperado: "${referenceSkillMd} arquivos \`SKILL.md\` somente-referência (${totalSkillMd} vendorizados no total)". Encontrado: nenhuma. Como corrigir: restaure a linha na seção de skills.`,
    );
  } else if (
    Number(referenceLine[1]) !== referenceSkillMd ||
    Number(referenceLine[2]) !== totalSkillMd
  ) {
    errors.push(
      `README.md: contagem somente-referência diverge. Esperado: ${referenceSkillMd} somente-referência de ${totalSkillMd} vendorizados. Encontrado: ${referenceLine[1]} de ${referenceLine[2]}. Como corrigir: atualize a seção de skills do README.md.`,
    );
  }

  return { ok: errors.length === 0, errors, counts: expected };
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const { ok, errors, counts } = runCheck(root);
  if (!ok) {
    console.error("check-skills-catalog: FALHOU");
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(
    `check-skills-catalog: OK (${counts.totalCatalogoAtivo} ativas = ${counts.skillsEmbutidas} embutidas + ${counts.skillsVendorizadasAtivas} vendorizadas; ${counts.arquivosSkillMdSomenteReferencia} arquivos SKILL.md somente-referência de ${counts.arquivosSkillMdVendorizados} vendorizados)`,
  );
}
