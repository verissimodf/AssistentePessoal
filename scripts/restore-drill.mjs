#!/usr/bin/env node
// Ensaio automatizado de restauração (Fase 0, item 0.7 — decisão D6: dois modos).
//
// Restaura um backup gerado por deploy/backup-data.sh em diretório ISOLADO e
// verifica o conjunto restaurado, sem tocar nos dados vivos:
//   1. hashes do manifesto SHA256SUMS.txt (quando presente);
//   2. PRAGMA integrity_check e foreign_key_check do banco restaurado;
//   3. schema (PRAGMA user_version) igual ao esperado — lido da fonte canônica
//      server/migrations.js (maior `version`), nunca hardcoded aqui;
//   4. master.key presente e não vazia (tamanho apenas; conteúdo nunca é lido
//      para relatório, impresso ou decifrado);
//   5. mail-archive/ e voices/ presentes/consistentes quando existem no backup
//      (contagem de arquivos; nenhum conteúdo é decifrado ou impresso);
//   6. tempo de recuperação medido (cópia + verificações) no relatório.
//
// Segurança do ensaio:
//   - a origem (backup) é somente leitura: nada é escrito nela;
//   - o destino padrão é um diretório temporário novo, apagado ao final
//     (--keep mantém para depuração);
//   - destino que seja/esteja dentro do DATA_DIR de produção (ou que o
//     contenha), que se sobreponha ao backup, ou que já exista não-vazio sem
//     --force, é RECUSADO antes de qualquer escrita;
//   - destino informado pelo operador nunca é apagado por este script.
//
// Modos (D6):
//   - CI sintético: tests/restore-drill.test.mjs gera backup sintético e roda
//     este ensaio de ponta a ponta na suíte backend;
//   - host real: `node scripts/restore-drill.mjs --backup <dir-do-backup>`
//     (ver deploy/BACKUP-RESTORE.md). Agendamento é instrução ao operador;
//     este script não agenda nada.
//
// Container isolado (opcional): --container-image <imagem> sobe a imagem com o
// diretório restaurado montado em /app/data e rede nenhuma (--network none;
// o health é sondado de dentro, via docker exec), espera /api/health e
// remove o container ao final.
// Sem a flag, essa etapa não roda e o relatório diz isso explicitamente.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");

// Caminhos de produção conhecidos (defaults de deploy/backup-data.sh e do
// docker-compose.yml). Variáveis de ambiente do operador entram na lista.
export function productionDirs(env = process.env) {
  const dirs = [
    env.JARVIS_DATA_DIR,
    env.JARVIS_HOST_DATA_DIR,
    "/opt/laytech-ai/AssistentePessoal/data",
  ].filter(Boolean);
  return [...new Set(dirs.map((d) => resolve(d)))];
}

// Schema esperado a partir da fonte canônica: maior `version:` de
// server/migrations.js (mesma leitura da trava de docs).
export function expectedSchemaFromMigrations(
  migrationsPath = join(repoRoot, "server", "migrations.js"),
) {
  const content = readFileSync(migrationsPath, "utf8");
  const versions = [...content.matchAll(/^\s*version:\s*(\d+),/gm)].map((m) => Number(m[1]));
  if (!versions.length) throw new Error(`nenhuma versão de migração em ${migrationsPath}`);
  return Math.max(...versions);
}

const isInside = (child, parent) => child === parent || child.startsWith(parent + sep);

function countFiles(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) total += countFiles(join(dir, entry.name));
    else if (entry.isFile()) total += 1;
  }
  return total;
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Verifica o manifesto SHA256SUMS.txt contra os arquivos RESTAURADOS.
// Entradas com caminho absoluto ou `..` são recusadas (manifesto adulterado
// não pode apontar para fora do destino do ensaio).
function checkManifest(restoredDir) {
  const manifestPath = join(restoredDir, "SHA256SUMS.txt");
  if (!existsSync(manifestPath)) {
    return {
      name: "manifesto de hashes (SHA256SUMS.txt)",
      status: "warn",
      detail: "ausente no backup (backup antigo?); hashes não verificados",
    };
  }
  const lines = readFileSync(manifestPath, "utf8")
    .split("\n")
    .filter((l) => l.trim());
  const problems = [];
  for (const line of lines) {
    const match = line.match(/^([0-9a-f]{64})[ \t]+\*?(.+)$/);
    if (!match) {
      problems.push(`linha inválida: ${line.slice(0, 40)}…`);
      continue;
    }
    const [, expected, rel] = match;
    const target = resolve(restoredDir, rel);
    if (!isInside(target, restoredDir) || target === restoredDir) {
      problems.push(`caminho fora do destino recusado: ${rel}`);
      continue;
    }
    if (!existsSync(target)) {
      problems.push(`arquivo do manifesto ausente: ${rel}`);
      continue;
    }
    if (sha256File(target) !== expected) problems.push(`hash divergente: ${rel}`);
  }
  return problems.length
    ? { name: "manifesto de hashes (SHA256SUMS.txt)", status: "fail", detail: problems.join("; ") }
    : {
        name: "manifesto de hashes (SHA256SUMS.txt)",
        status: "ok",
        detail: `${lines.length} arquivo(s) conferem`,
      };
}

function checkDatabase(restoredDir, expectedSchema) {
  const checks = [];
  const dbPath = join(restoredDir, "jarvis.db");
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (error) {
    return [
      { name: "banco restaurado legível", status: "fail", detail: String(error.message || error) },
    ];
  }
  try {
    const integrity = db
      .prepare("PRAGMA integrity_check")
      .all()
      .map((r) => Object.values(r)[0]);
    checks.push(
      integrity.length === 1 && integrity[0] === "ok"
        ? { name: "integridade SQLite (integrity_check)", status: "ok", detail: "ok" }
        : {
            name: "integridade SQLite (integrity_check)",
            status: "fail",
            detail: integrity.slice(0, 5).join("; "),
          },
    );
    const fk = db.prepare("PRAGMA foreign_key_check").all();
    checks.push(
      fk.length === 0
        ? { name: "chaves estrangeiras (foreign_key_check)", status: "ok", detail: "sem violações" }
        : {
            name: "chaves estrangeiras (foreign_key_check)",
            status: "fail",
            detail: `${fk.length} violação(ões)`,
          },
    );
    const userVersion = db.prepare("PRAGMA user_version").get().user_version;
    checks.push(
      userVersion === expectedSchema
        ? { name: "schema (user_version)", status: "ok", detail: `${userVersion} = esperado` }
        : {
            name: "schema (user_version)",
            status: "fail",
            detail:
              `restaurado ${userVersion}, esperado ${expectedSchema} (server/migrations.js); ` +
              "backup de outra release exige confirmar compatibilidade/migração antes de subir",
          },
    );
  } finally {
    db.close();
  }
  return checks;
}

function checkMasterKey(restoredDir) {
  const keyPath = join(restoredDir, "master.key");
  if (!existsSync(keyPath)) {
    return {
      name: "master.key",
      status: "fail",
      detail: "ausente no backup; sem ela o banco restaurado é inutilizável",
    };
  }
  const size = statSync(keyPath).size;
  return size > 0
    ? { name: "master.key", status: "ok", detail: `presente (${size} bytes; conteúdo não lido)` }
    : { name: "master.key", status: "fail", detail: "presente mas vazia" };
}

function checkOptionalDir(backupDir, restoredDir, name, label) {
  const inBackup = existsSync(join(backupDir, name));
  if (!inBackup) {
    return {
      name: label,
      status: "warn",
      detail: "ausente no backup (backup anterior ao recurso?)",
    };
  }
  const restored = join(restoredDir, name);
  if (!existsSync(restored)) {
    return { name: label, status: "fail", detail: "presente no backup mas não restaurado" };
  }
  const expected = countFiles(join(backupDir, name));
  const actual = countFiles(restored);
  return actual === expected
    ? {
        name: label,
        status: "ok",
        detail: `${actual} arquivo(s) restaurado(s); conteúdo não decifrado`,
      }
    : {
        name: label,
        status: "fail",
        detail: `backup tem ${expected} arquivo(s), restaurado tem ${actual}`,
      };
}

// Etapa opcional: container isolado com o conjunto restaurado. Só roda com
// --container-image; sem Docker ou sem imagem, reporta como não executada
// (warn), nunca como aprovada.
function checkContainer(
  restoredDir,
  { containerImage, dockerBin = "docker", healthPort = 17777 } = {},
) {
  const name = "container isolado (/api/health)";
  if (!containerImage) {
    return {
      name,
      status: "warn",
      detail: "não executado (use --container-image <imagem> no host)",
    };
  }
  const version = spawnSync(dockerBin, ["--version"], { encoding: "utf8" });
  if (version.error || version.status !== 0) {
    return { name, status: "warn", detail: "não executado: docker indisponível neste ambiente" };
  }
  const containerName = `jarvis-restore-drill-${process.pid}`;
  const run = spawnSync(
    dockerBin,
    [
      "run",
      "-d",
      "--rm",
      "--name",
      containerName,
      "--network",
      "none",
      "-v",
      `${restoredDir}:/app/data`,
      "-e",
      "JARVIS_DATA_DIR=/app/data",
      "-e",
      "JARVIS_PORT=7777",
      "-e",
      "JARVIS_BIND_IP=0.0.0.0",
      containerImage,
    ],
    { encoding: "utf8", timeout: 60_000 },
  );
  if (run.status !== 0) {
    return {
      name,
      status: "fail",
      detail: `docker run falhou: ${(run.stderr || "").trim().slice(0, 200)}`,
    };
  }
  try {
    const deadline = Date.now() + 60_000;
    let lastError = "sem resposta";
    while (Date.now() < deadline) {
      const probe = spawnSync(
        dockerBin,
        [
          "exec",
          containerName,
          "node",
          "-e",
          `fetch("http://127.0.0.1:${healthPort}/api/health").then(async r=>{` +
            `const t=await r.text();process.exit(r.ok&&t.includes('"ok":true')?0:1)}).catch(()=>process.exit(1))`,
        ],
        { encoding: "utf8", timeout: 5_000 },
      );
      if (probe.status === 0)
        return { name, status: "ok", detail: "health ok no container isolado" };
      lastError = "health ainda não ok";
      spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1000)"]);
    }
    return { name, status: "fail", detail: `health não respondeu ok em 60s (${lastError})` };
  } finally {
    spawnSync(dockerBin, ["rm", "-f", containerName], { encoding: "utf8", timeout: 30_000 });
  }
}

export class RestoreDrillRefusal extends Error {}

/**
 * Executa o ensaio. Lança RestoreDrillRefusal (antes de escrever qualquer
 * coisa) quando o destino é inseguro. Retorna { ok, checks, durationMs,
 * restoredDir, kept } — ok=false se alguma verificação falhar (warn não falha).
 */
export function runRestoreDrill({
  backupDir,
  destDir = null,
  keep = false,
  force = false,
  expectedSchema = null,
  prodDirs = productionDirs(),
  containerImage = null,
  dockerBin = "docker",
} = {}) {
  if (!backupDir) throw new RestoreDrillRefusal("informe o backup: --backup <diretório>");
  const backup = resolve(backupDir);
  if (!existsSync(join(backup, "jarvis.db"))) {
    throw new RestoreDrillRefusal(`backup inválido: jarvis.db não encontrado em ${backup}`);
  }
  const backupReal = realpathSync(backup);

  const createdTemp = !destDir;
  const dest = createdTemp
    ? mkdtempSync(join(tmpdir(), "jarvis-restore-drill-"))
    : resolve(destDir);

  // Recusas de segurança — todas antes de escrever no destino.
  const refuse = (message) => {
    if (createdTemp) rmSync(dest, { recursive: true, force: true });
    throw new RestoreDrillRefusal(message);
  };
  if (dest === sep) refuse("destino recusado: raiz do sistema de arquivos");
  if (isInside(dest, backupReal) || isInside(backupReal, dest)) {
    refuse(
      `destino recusado: ${dest} se sobrepõe ao backup ${backupReal} (origem é somente leitura)`,
    );
  }
  for (const prod of prodDirs) {
    if (isInside(dest, prod) || isInside(prod, dest)) {
      refuse(
        `destino recusado: ${dest} é/está dentro do DATA_DIR de produção (${prod}) ou o contém; ` +
          "o ensaio nunca toca dados vivos — escolha um diretório isolado",
      );
    }
  }
  if (!createdTemp && existsSync(dest) && readdirSync(dest).length > 0 && !force) {
    refuse(
      `destino recusado: ${dest} já existe e não está vazio; ` +
        "use um diretório novo ou --force para ensaiar mesmo assim (nada é apagado)",
    );
  }

  const startedAt = performance.now();
  const checks = [];
  try {
    mkdirSync(dest, { recursive: true });
    // Restauração: cópia do conjunto, origem somente leitura.
    for (const item of ["jarvis.db", "master.key", "SHA256SUMS.txt", "voices", "mail-archive"]) {
      const from = join(backup, item);
      if (existsSync(from)) cpSync(from, join(dest, item), { recursive: true });
    }
    for (const secret of ["jarvis.db", "master.key"]) {
      try {
        chmodSync(join(dest, secret), 0o600);
      } catch {
        /* permissão é reforço; a verificação de presença reporta o essencial */
      }
    }

    checks.push(checkManifest(dest));
    checks.push(...checkDatabase(dest, expectedSchema ?? expectedSchemaFromMigrations()));
    checks.push(checkMasterKey(dest));
    checks.push(
      checkOptionalDir(backup, dest, "mail-archive", "arquivo de e-mail (mail-archive/)"),
    );
    checks.push(checkOptionalDir(backup, dest, "voices", "vozes (voices/)"));
    checks.push(checkContainer(dest, { containerImage, dockerBin }));
  } finally {
    // Limpeza só do temporário que nós criamos; destino do operador fica.
  }
  const durationMs = Math.round(performance.now() - startedAt);
  const kept = keep || !createdTemp;
  if (!kept) rmSync(dest, { recursive: true, force: true });
  return {
    ok: checks.every((c) => c.status !== "fail"),
    checks,
    durationMs,
    restoredDir: dest,
    kept,
  };
}

export function formatReport(result, backupDir) {
  const icon = { ok: "✓", fail: "✗", warn: "⚠" };
  const lines = [
    `Ensaio de restauração — backup: ${backupDir}`,
    `Destino isolado: ${result.restoredDir}${result.kept ? " (mantido)" : " (temporário, removido ao final)"}`,
    ...result.checks.map((c) => `${icon[c.status]} ${c.name}: ${c.detail}`),
    `Tempo de recuperação medido (cópia + verificações): ${(result.durationMs / 1000).toFixed(2)}s`,
    result.ok
      ? "Resultado: APROVADO — o backup restaura e verifica em ambiente isolado."
      : "Resultado: REPROVADO — corrija os itens ✗ antes de confiar neste backup.",
  ];
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--backup") opts.backupDir = argv[++i];
    else if (arg === "--dest") opts.destDir = argv[++i];
    else if (arg === "--keep") opts.keep = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--expected-schema") opts.expectedSchema = Number(argv[++i]);
    else if (arg === "--container-image") opts.containerImage = argv[++i];
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else throw new RestoreDrillRefusal(`argumento desconhecido: ${arg}`);
  }
  return opts;
}

const USAGE = `Uso: node scripts/restore-drill.mjs --backup <diretório-do-backup> [opções]

  --backup <dir>          backup gerado por deploy/backup-data.sh (obrigatório)
  --dest <dir>            destino isolado (padrão: temporário, removido ao final)
  --keep                  mantém o destino temporário para depuração
  --force                 permite destino existente não-vazio (nada é apagado)
  --expected-schema <n>   schema esperado (padrão: maior version de server/migrations.js)
  --container-image <img> sobe container isolado e confere /api/health (opcional)

Exit code: 0 aprovado, 1 reprovado, 2 uso/recusa de segurança.`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help || !opts.backupDir) {
      console.log(USAGE);
      process.exit(opts.help ? 0 : 2);
    }
    const result = runRestoreDrill(opts);
    console.log(formatReport(result, resolve(opts.backupDir)));
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    if (error instanceof RestoreDrillRefusal) {
      console.error(`restore-drill: ${error.message}`);
      process.exit(2);
    }
    console.error(`restore-drill: erro inesperado: ${error.message || error}`);
    process.exit(1);
  }
}
