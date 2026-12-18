// PR-M1 (e-mail) — fiação do arquivo local: único ponto entre o núcleo
// (mail-archive.js, testável com IMAP fake) e o serviço real (db, DATA_DIR, auditoria,
// segredos). O polling roda em intervalo do processo principal; sem IDLE/push no M1
// (decisão E5: polling primeiro, push pelo túnel depois).
import { db, DATA_DIR, audit } from "./db.js";
import { encrypt, decrypt } from "./secret-crypto.js";
import { createMailArchive } from "./mail-archive.js";

let archive = null;
export function getMailArchive() {
  if (!archive) {
    archive = createMailArchive({
      db,
      dataDir: DATA_DIR,
      encrypt: (text) => encrypt(text, { dataDir: DATA_DIR }),
      decrypt: (value) => decrypt(value, { dataDir: DATA_DIR }),
      audit,
    });
  }
  return archive;
}

/** Testes podem injetar um arquivo com IMAP fake sem tocar rotas/ferramentas. */
export function setMailArchive(instance) {
  archive = instance;
}

/**
 * Inicia o polling (verifica contas vencidas a cada minuto; o intervalo por conta e o
 * backoff vivem em mail_sync_state). Retorna o handle para o shutdown gracioso.
 * JARVIS_MAIL_ARCHIVE_POLL=0 desliga (ex.: manutenção); padrão ligado, mas só age em
 * contas conectadas e não pausadas — sem conta, é um no-op.
 */
export function startMailArchivePolling(env = process.env) {
  if (env.JARVIS_MAIL_ARCHIVE_POLL === "0") return null;
  const tick = () => {
    getMailArchive()
      .pollDue()
      .catch(() => {
        /* falha de uma conta já vira estado/erro classificado; polling nunca derruba o serviço */
      });
  };
  const handle = setInterval(tick, 60_000);
  handle.unref();
  return handle;
}
