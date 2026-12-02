#!/usr/bin/env node
// scripts/cli-doctor.mjs
// Utilitário CLI de diagnóstico operacional e verificação de saúde do JARVIS (estritamente read-only).

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import net from "node:net";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const CYAN = "\x1b[36m";

const pass = (msg) => console.log(`  ${GREEN}✔ [PASS]${RESET} ${msg}`);
const warn = (msg) => console.log(`  ${YELLOW}▲ [WARN]${RESET} ${msg}`);
const fail = (msg) => console.log(`  ${RED}✖ [FAIL]${RESET} ${msg}`);
const info = (msg) => console.log(`  ${CYAN}ℹ [INFO]${RESET} ${msg}`);

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = process.env.JARVIS_DATA_DIR || join(ROOT_DIR, "data");

console.log(`\n${BOLD}================================================================${RESET}`);
console.log(`${BOLD}   J.A.R.V.I.S. — DIAGNÓSTICO OPERACIONAL (CLI DOCTOR)   ${RESET}`);
console.log(`${BOLD}================================================================${RESET}\n`);

let hasCriticalFailure = false;

// 1. Runtime & Plataforma
console.log(`${BOLD}1. Runtime Node.js & Plataforma:${RESET}`);
const nodeVer = process.version;
const vMajor = Number.parseInt(nodeVer.slice(1).split(".")[0], 10);
if (vMajor >= 26) {
  pass(`Node.js ${nodeVer} (atende ao requisito >= 26 com node:sqlite nativo)`);
} else if (vMajor >= 22) {
  warn(`Node.js ${nodeVer} (funcional com node:sqlite; produção/CI recomenda Node.js >= 26)`);
} else {
  fail(`Node.js ${nodeVer} incompatível. Requisito mínimo: Node.js >= 22 (recomendado >= 26)`);
  hasCriticalFailure = true;
}
info(`Plataforma OS: ${os.type()} ${os.release()} (${os.arch()})`);

// 2. Banco de Dados SQLite (somente leitura — nunca cria ou migra jarvis.db)
console.log(`\n${BOLD}2. Banco de Dados & Schema SQLite:${RESET}`);
try {
  const { targetVersion } = await import("../server/migrations.js");
  const target = targetVersion();
  const dbPath = join(DATA_DIR, "jarvis.db");

  if (!existsSync(dbPath)) {
    warn(
      `Banco de dados ainda não inicializado em ${dbPath} (target v${target}; criado no primeiro boot)`,
    );
  } else {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const curVer = db.prepare("PRAGMA user_version").get().user_version;
      if (curVer === target) {
        pass(`Versão do Schema: v${curVer} (Sincronizado com target v${target})`);
      } else {
        warn(
          `Versão do Schema atual: v${curVer} | Target disponível: v${target} (migração pendente)`,
        );
      }

      const integrity = db.prepare("PRAGMA integrity_check").get().integrity_check;
      if (integrity === "ok") {
        pass(`Integridade SQLite: ${integrity}`);
      } else {
        fail(`Integridade SQLite corrompida: ${integrity}`);
        hasCriticalFailure = true;
      }

      const adminCount = db.prepare("SELECT COUNT(*) AS n FROM admins").get()?.n ?? 0;
      info(`Administradores registrados: ${adminCount}`);

      const ownershipCount = db.prepare("SELECT COUNT(*) AS n FROM ownership").get()?.n ?? 0;
      info(`Recursos com isolamento de propriedade (ownership): ${ownershipCount}`);
    } finally {
      db.close();
    }
  }
} catch (e) {
  fail(`Falha ao verificar banco de dados: ${e.message}`);
  hasCriticalFailure = true;
}

// 3. Cofre Criptográfico & Chave Mestre (somente leitura — nunca gera master.key)
console.log(`\n${BOLD}3. Segurança Zero-Trust & Cofre de Chaves:${RESET}`);
try {
  const keyPath = join(DATA_DIR, "master.key");
  const hasEnvKey = !!process.env.JARVIS_MASTER_KEY;

  if (hasEnvKey) {
    pass("Chave mestre configurada via variável de ambiente JARVIS_MASTER_KEY");
  } else if (existsSync(keyPath)) {
    const keyBytes = readFileSync(keyPath);
    if (keyBytes.length >= 32) {
      pass(`Chave mestre AES-256 em disco: ${keyPath} (${keyBytes.length} bytes)`);
    } else {
      fail(`Chave mestre inválida em disco (tamanho: ${keyBytes.length} bytes, esperado >= 32)`);
      hasCriticalFailure = true;
    }
  } else {
    warn("Chave mestre não encontrada (será gerada automaticamente no primeiro boot)");
  }
} catch (e) {
  fail(`Falha ao auditar cofre de chaves: ${e.message}`);
}

// 4. Catálogo de Ferramentas & Escopos (leitura pura de auth.js — sem importar db.js)
console.log(`\n${BOLD}4. Catálogo de Ferramentas & Escopos:${RESET}`);
try {
  const { TOOL_SCOPES } = await import("../server/auth.js");
  const scopeCount = Object.keys(TOOL_SCOPES).length;
  pass(`Política de escopos carregada em modo somente leitura (${scopeCount} escopos declarados)`);
} catch (e) {
  fail(`Falha ao inspecionar escopos de ferramentas: ${e.message}`);
}

// 5. Hub Global de Skills (somente leitura — sem importar server/skills.js -> db.js)
console.log(`\n${BOLD}5. Hub Global de Skills (%USERPROFILE%\\.agent-skills):${RESET}`);
try {
  const skillsDir = process.env.JARVIS_GLOBAL_SKILLS_DIR || join(os.homedir(), ".agent-skills");
  const catalogPath = join(skillsDir, "catalog.json");
  if (!existsSync(catalogPath)) {
    warn(`Hub de skills não localizado em ${skillsDir} (catalog_missing)`);
  } else {
    const parsed = JSON.parse(readFileSync(catalogPath, "utf8"));
    const total = Array.isArray(parsed?.skills)
      ? parsed.skills.length
      : Array.isArray(parsed)
        ? parsed.length
        : 0;
    if (total > 0) {
      pass(`Catálogo de Skills indexado: ${total} skills disponíveis (origem: ${catalogPath})`);
    } else {
      warn("Catálogo de skills presente porém vazio. Execute setup-global-skills.");
    }
  }
} catch (e) {
  warn(`Não foi possível checar catálogo de skills: ${e.message}`);
}

// 6. Provedor de Inferência FreeLLM-Local & Portas
console.log(`\n${BOLD}6. Conectividade de Portas & Serviços Locais:${RESET}`);

function checkPort(port, host = "127.0.0.1", timeoutMs = 600) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    s.setTimeout(timeoutMs);
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("timeout", () => {
      s.destroy();
      resolve(false);
    });
    s.once("error", () => {
      s.destroy();
      resolve(false);
    });
    s.connect(port, host);
  });
}

const p7777 = await checkPort(7777);
if (p7777) pass("Porta 7777: JARVIS Core Backend ATIVO e respondendo");
else info("Porta 7777: JARVIS Core Backend parado (livre para boot)");

const p8080 = await checkPort(8080);
if (p8080) pass("Porta 8080: Frontend Web UI ATIVO");
else info("Porta 8080: Frontend Web UI parado (livre para boot)");

const p8000 = await checkPort(8000);
if (p8000) {
  pass("Porta 8000: FreeLLM-Local / Inference Proxy ATIVO e pronto para inferência");
} else {
  info("Porta 8000: FreeLLM-Local não detectado na porta 8000 (serviço offline ou em outra porta)");
}

const p11434 = await checkPort(11434);
if (p11434) pass("Porta 11434: Ollama Local ATIVO");
else info("Porta 11434: Ollama Local não detectado (opcional)");

console.log(`\n${BOLD}================================================================${RESET}`);
if (hasCriticalFailure) {
  console.log(`${RED}${BOLD}✖ DIAGNÓSTICO CONCLUÍDO COM FALHAS CRÍTICAS.${RESET}`);
  process.exit(1);
} else {
  console.log(`${GREEN}${BOLD}✔ DIAGNÓSTICO CONCLUÍDO COM SUCESSO. SISTEMA ÍNTEGRO.${RESET}`);
  process.exit(0);
}
