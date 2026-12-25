import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { targetVersion } from "../server/migrations.js";
import {
  RestoreDrillRefusal,
  expectedSchemaFromMigrations,
  formatReport,
  runRestoreDrill,
} from "../scripts/restore-drill.mjs";

// Backup sintético mínimo no formato de deploy/backup-data.sh: banco com o
// schema atual (user_version = fonte canônica), master.key falsa,
// mail-archive/ e voices/ com arquivos falsos e manifesto SHA256SUMS.txt.
// O conteúdo das tabelas é mínimo de propósito: o ensaio verifica
// integridade/FK/schema/hashes/presença, não regras de negócio.
function syntheticBackup({ schema = targetVersion(), manifest = true, masterKey = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "restore-drill-backup-"));
  const db = new DatabaseSync(join(dir, "jarvis.db"));
  db.exec(`
    CREATE TABLE admins (id TEXT PRIMARY KEY);
    CREATE TABLE kv (key TEXT PRIMARY KEY, owner_admin_id TEXT REFERENCES admins(id), value TEXT);
    INSERT INTO admins VALUES ('admin-1');
    INSERT INTO kv VALUES ('exemplo', 'admin-1', 'valor');
    PRAGMA user_version = ${schema};
  `);
  db.close();
  if (masterKey) writeFileSync(join(dir, "master.key"), Buffer.alloc(32, 7));
  mkdirSync(join(dir, "mail-archive", "objects", "ab"), { recursive: true });
  writeFileSync(join(dir, "mail-archive", "objects", "ab", "objeto-falso"), "mime-cifrado-falso");
  mkdirSync(join(dir, "voices"), { recursive: true });
  writeFileSync(join(dir, "voices", "voz-falsa.wav"), "audio-falso");
  if (manifest) writeManifest(dir);
  return dir;
}

function writeManifest(dir) {
  const files = [
    "jarvis.db",
    "master.key",
    "mail-archive/objects/ab/objeto-falso",
    "voices/voz-falsa.wav",
  ].filter((rel) => existsSync(join(dir, rel)));
  const lines = files.map(
    (rel) =>
      `${createHash("sha256")
        .update(readFileSync(join(dir, rel)))
        .digest("hex")}  ${rel}`,
  );
  writeFileSync(join(dir, "SHA256SUMS.txt"), lines.join("\n") + "\n");
}

const cleanup = (dir) => rmSync(dir, { recursive: true, force: true });

test("ensaio aprova backup sintético íntegro e limpa o destino temporário", () => {
  const backup = syntheticBackup();
  try {
    // A fonte canônica do script e a do servidor concordam no schema.
    assert.equal(expectedSchemaFromMigrations(), targetVersion());
    const result = runRestoreDrill({ backupDir: backup, prodDirs: ["/producao/inexistente/data"] });
    assert.equal(result.ok, true, formatReport(result, backup));
    assert.ok(result.durationMs >= 0);
    assert.equal(result.kept, false);
    assert.equal(existsSync(result.restoredDir), false, "temporário removido ao final");
    // Origem somente leitura: backup intacto após o ensaio.
    assert.deepEqual(readdirSync(backup).sort(), [
      "SHA256SUMS.txt",
      "jarvis.db",
      "mail-archive",
      "master.key",
      "voices",
    ]);
    const report = formatReport(result, backup);
    assert.match(report, /APROVADO/);
    assert.match(report, /Tempo de recuperação medido/);
    assert.match(report, /container isolado.*não executado/s);
  } finally {
    cleanup(backup);
  }
});

test("ensaio reprova backup com hash divergente (arquivo corrompido)", () => {
  const backup = syntheticBackup();
  try {
    writeFileSync(join(backup, "voices", "voz-falsa.wav"), "conteudo-adulterado");
    const result = runRestoreDrill({ backupDir: backup, prodDirs: [] });
    assert.equal(result.ok, false);
    const manifest = result.checks.find((c) => c.name.includes("manifesto"));
    assert.equal(manifest.status, "fail");
    assert.match(manifest.detail, /hash divergente: voices\/voz-falsa\.wav/);
  } finally {
    cleanup(backup);
  }
});

test("ensaio recusa destino dentro do DATA_DIR de produção sem escrever nada", () => {
  const backup = syntheticBackup();
  const prod = mkdtempSync(join(tmpdir(), "restore-drill-prod-"));
  try {
    assert.throws(
      () => runRestoreDrill({ backupDir: backup, destDir: join(prod, "ensaio"), prodDirs: [prod] }),
      (error) => error instanceof RestoreDrillRefusal && /produção/.test(error.message),
    );
    assert.deepEqual(readdirSync(prod), [], "nada foi escrito no diretório de produção");
    // E o inverso: destino que contém a produção também é recusado.
    assert.throws(
      () =>
        runRestoreDrill({
          backupDir: backup,
          destDir: tmpdir(),
          prodDirs: [join(tmpdir(), "x", "data")],
        }),
      RestoreDrillRefusal,
    );
  } finally {
    cleanup(backup);
    cleanup(prod);
  }
});

test("ensaio reprova schema divergente do esperado", () => {
  const backup = syntheticBackup({ schema: targetVersion() - 1 });
  try {
    const result = runRestoreDrill({ backupDir: backup, prodDirs: [] });
    assert.equal(result.ok, false);
    const schema = result.checks.find((c) => c.name.includes("schema"));
    assert.equal(schema.status, "fail");
    assert.match(
      schema.detail,
      new RegExp(`restaurado ${targetVersion() - 1}, esperado ${targetVersion()}`),
    );
  } finally {
    cleanup(backup);
  }
});

test("destino não-vazio exige --force e nunca é apagado pelo ensaio", () => {
  const backup = syntheticBackup();
  const dest = mkdtempSync(join(tmpdir(), "restore-drill-dest-"));
  try {
    writeFileSync(join(dest, "arquivo-do-operador.txt"), "não apagar");
    assert.throws(
      () => runRestoreDrill({ backupDir: backup, destDir: dest, prodDirs: [] }),
      (error) => error instanceof RestoreDrillRefusal && /--force/.test(error.message),
    );
    const result = runRestoreDrill({ backupDir: backup, destDir: dest, force: true, prodDirs: [] });
    assert.equal(result.ok, true, formatReport(result, backup));
    assert.equal(result.kept, true);
    assert.equal(readFileSync(join(dest, "arquivo-do-operador.txt"), "utf8"), "não apagar");
    assert.equal(existsSync(join(dest, "jarvis.db")), true);
  } finally {
    cleanup(backup);
    cleanup(dest);
  }
});

test("backup sem master.key reprova; sem manifesto apenas avisa", () => {
  const semChave = syntheticBackup({ masterKey: false });
  const semManifesto = syntheticBackup({ manifest: false });
  try {
    const reprovado = runRestoreDrill({ backupDir: semChave, prodDirs: [] });
    assert.equal(reprovado.ok, false);
    assert.equal(reprovado.checks.find((c) => c.name === "master.key").status, "fail");

    const avisado = runRestoreDrill({ backupDir: semManifesto, prodDirs: [] });
    assert.equal(avisado.ok, true, formatReport(avisado, semManifesto));
    assert.equal(avisado.checks.find((c) => c.name.includes("manifesto")).status, "warn");
  } finally {
    cleanup(semChave);
    cleanup(semManifesto);
  }
});
