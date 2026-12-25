// PR-M2 (e-mail) — envio aprovado, rascunhos remotos e organização do Gmail.
// IMAP/SMTP fake: nenhum socket, nenhuma credencial real, nada sai da máquina.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMailArchive } from "../server/mail-archive.js";
import { migrate } from "../server/migrations.js";
import { SCOPES, TOOL_SCOPES } from "../server/auth.js";

const ADMIN = "admin-1";
const OTHER = "admin-2";

function mime(subject, messageId) {
  return Buffer.from(
    [
      "From: Ana <ana@exemplo.test>",
      "To: dono@gmail.com",
      `Subject: ${subject}`,
      "Date: Fri, 18 Dec 2026 10:00:00 -0300",
      `Message-ID: ${messageId}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      `corpo de ${subject}`,
    ].join("\r\n"),
    "utf8",
  );
}

function setup({ smtpError } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "mail-m2-"));
  const db = new DatabaseSync(join(dataDir, "jarvis.db"));
  const migration = migrate(db, dataDir);
  const at = new Date().toISOString();
  for (const id of [ADMIN, OTHER])
    db.prepare(
      "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, 'scrypt$00$00', 1, ?)",
    ).run(id, id, at);
  const audits = [];
  const sent = [];
  const imapRec = { moves: [], flags: [], appends: [], expunges: 0 };
  const inboxMsg = {
    uid: 7,
    emailId: "gm-1",
    threadId: "thr-1",
    labels: new Set(["\\Inbox", "Trabalho"]),
    flags: new Set(),
    envelope: { subject: "Oi", messageId: "<m1@exemplo.test>" },
    internalDate: new Date("2026-12-18T13:00:00Z"),
    size: 200,
    source: mime("Oi", "<m1@exemplo.test>"),
  };
  const folders = [
    { path: "INBOX", name: "INBOX", uidValidity: 1, messages: [inboxMsg] },
    {
      path: "[Gmail]/Todos",
      name: "Todos",
      specialUse: "\\All",
      uidValidity: 10,
      messages: [{ ...inboxMsg, uid: 70 }],
    },
    {
      path: "[Gmail]/Lixeira",
      name: "Lixeira",
      specialUse: "\\Trash",
      uidValidity: 11,
      messages: [],
    },
    { path: "[Gmail]/Spam", name: "Spam", specialUse: "\\Junk", uidValidity: 12, messages: [] },
    {
      path: "[Gmail]/Rascunhos",
      name: "Rascunhos",
      specialUse: "\\Drafts",
      uidValidity: 13,
      messages: [],
    },
    { path: "Trabalho", name: "Trabalho", uidValidity: 14, messages: [] },
  ];
  const createImapClient = async () => {
    let current = null;
    return {
      get mailbox() {
        return current
          ? {
              path: current.path,
              uidValidity: current.uidValidity,
              uidNext: (current.messages.at(-1)?.uid || 0) + 1,
            }
          : null;
      },
      async connect() {},
      async list() {
        return folders.map((f) => ({
          path: f.path,
          name: f.name,
          specialUse: f.specialUse,
          flags: new Set(),
        }));
      },
      async getMailboxLock(path) {
        current = folders.find((f) => f.path === path);
        if (!current) throw new Error("mailbox not found");
        return { release() {} };
      },
      async *fetch(range, query, options) {
        const start = Number(String(range).split(":")[0]) || 1;
        for (const m of current.messages) {
          if (options?.uid && m.uid < start) continue;
          yield query.source ? m : { ...m, source: undefined };
        }
      },
      async search(criteria) {
        const wanted = criteria?.header?.["message-id"];
        return current.messages.filter((m) => m.envelope.messageId === wanted).map((m) => m.uid);
      },
      async messageMove(uids, destination) {
        imapRec.moves.push({ from: current.path, uids: String(uids), destination });
        return { destination };
      },
      async messageFlagsAdd(uids, flags) {
        imapRec.flags.push({ op: "add", uids: String(uids), flags });
      },
      async messageFlagsRemove(uids, flags) {
        imapRec.flags.push({ op: "remove", uids: String(uids), flags });
      },
      async messageDelete() {
        imapRec.expunges++;
      },
      async append(path, content, flags) {
        imapRec.appends.push({ path, content: Buffer.from(content).toString("utf8"), flags });
        return { uid: 900 + imapRec.appends.length };
      },
      async logout() {},
      close() {},
    };
  };
  const archive = createMailArchive({
    db,
    dataDir,
    encrypt: (t) => `enc:${Buffer.from(t, "utf8").toString("base64")}`,
    decrypt: (v) => Buffer.from(String(v).slice(4), "base64").toString("utf8"),
    audit: (kind, detail) => audits.push({ kind, detail }),
    createImapClient,
    createSmtpTransport: async () => ({
      async verify() {},
      async sendMail(mail) {
        if (smtpError) throw smtpError;
        sent.push(mail);
        return { messageId: mail.messageId };
      },
      close() {},
    }),
  });
  const account = archive.createGmailAccount(ADMIN, {
    address: "dono@gmail.com",
    appPassword: "abcd efgh ijkl mnop",
  });
  return { db, archive, account, sent, imapRec, audits, migration, folders };
}

async function synced(ctx) {
  await ctx.archive.syncAccount(ADMIN, ctx.account.id);
  return ctx.archive.search(ADMIN, ctx.account.id, { q: "Oi" }).messages[0];
}

test("migração sobe para schema 47 com tabelas do M2", () => {
  const { migration, db } = setup();
  assert.ok(migration.to >= 47);
  for (const t of ["mail_outgoing", "mail_organize_requests"])
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));
});

test("escopo comms:write existe e ferramentas têm escopo próprio", () => {
  assert.ok(SCOPES.includes("comms:write"));
  assert.equal(TOOL_SCOPES.gmail_send_email, "comms:send");
  assert.equal(TOOL_SCOPES.gmail_organize_email, "comms:write");
});

test("envio só após aprovação: prepare não envia, execute envia uma vez", async () => {
  const ctx = setup();
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Olá",
    body: "corpo",
  });
  assert.equal(ctx.sent.length, 0);
  const done = await ctx.archive.executeSend(ADMIN, out.id, out.fingerprint);
  assert.equal(done.state, "sent");
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0].messageId, out.messageId);
  await assert.rejects(
    () => ctx.archive.executeSend(ADMIN, out.id, out.fingerprint),
    /already_consumed/,
  );
  assert.equal(ctx.sent.length, 1);
});

test("adulteração pós-aprovação bloqueia pelo fingerprint", async () => {
  const ctx = setup();
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Olá",
    body: "original",
  });
  ctx.db.prepare("UPDATE mail_outgoing SET body_text = 'adulterado' WHERE id = ?").run(out.id);
  await assert.rejects(
    () => ctx.archive.executeSend(ADMIN, out.id, out.fingerprint),
    /fingerprint_mismatch/,
  );
  assert.equal(ctx.sent.length, 0);
});

test("anexo íntegro no envio e limite de 25MB antes da aprovação", async () => {
  const ctx = setup();
  const content = Buffer.from("conteudo do anexo");
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Com anexo",
    body: "segue",
    attachments: [{ filename: "a.txt", mimeType: "text/plain", content }],
  });
  await ctx.archive.executeSend(ADMIN, out.id, out.fingerprint);
  assert.equal(ctx.sent[0].attachments[0].content.toString(), "conteudo do anexo");
  assert.throws(
    () =>
      ctx.archive.prepareSend(ADMIN, ctx.account.id, {
        to: "ana@exemplo.test",
        subject: "Grande",
        body: "x",
        attachments: [
          {
            filename: "g.bin",
            mimeType: "application/octet-stream",
            content: Buffer.alloc(20 * 1024 * 1024),
          },
        ],
      }),
    /message_too_large/,
  );
});

test("reply preserva In-Reply-To e References", async () => {
  const ctx = setup();
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Re: Oi",
    body: "resposta",
    inReplyTo: "<m1@exemplo.test>",
    references: "<m0@exemplo.test> <m1@exemplo.test>",
  });
  await ctx.archive.executeSend(ADMIN, out.id, out.fingerprint);
  assert.equal(ctx.sent[0].inReplyTo, "<m1@exemplo.test>");
  assert.equal(ctx.sent[0].references, "<m0@exemplo.test> <m1@exemplo.test>");
});

test("unknown não reenvia e reconcilia pelo Message-ID sincronizado", async () => {
  const err = Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
  const ctx = setup({ smtpError: err });
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Oi",
    body: "corpo",
  });
  const done = await ctx.archive.executeSend(ADMIN, out.id, out.fingerprint);
  assert.equal(done.state, "unknown");
  await assert.rejects(
    () => ctx.archive.executeSend(ADMIN, out.id, out.fingerprint),
    /already_consumed/,
  );
  // Cópia em Sent chega pelo sync (mesmo Message-ID): reconcilia sem reenviar.
  ctx.folders[1].messages.push({
    uid: 71,
    emailId: "gm-sent",
    threadId: "thr-9",
    labels: new Set(["\\Sent"]),
    flags: new Set(["\\Seen"]),
    envelope: { subject: "Oi", messageId: out.messageId },
    internalDate: new Date(),
    size: 100,
    source: mime("Oi", out.messageId),
  });
  await ctx.archive.syncAccount(ADMIN, ctx.account.id);
  assert.equal(ctx.archive.reconcileSend(ADMIN, out.id).state, "sent");
});

test("arquivar move da INBOX para All Mail e reflete labels no acervo", async () => {
  const ctx = setup();
  const hit = await synced(ctx);
  const req = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "archive",
    messageIds: [hit.id],
  });
  assert.equal(req.requiresApproval, false);
  const done = await ctx.archive.executeOrganize(ADMIN, req.id, req.fingerprint);
  assert.equal(done.state, "done");
  assert.deepEqual(ctx.imapRec.moves, [{ from: "INBOX", uids: "7", destination: "[Gmail]/Todos" }]);
  const read = ctx.archive.readMessage(ADMIN, ctx.account.id, hit.id);
  assert.equal(read.locations[0].isInInbox, false);
  assert.ok(read.locations[0].labels.includes("Trabalho"));
});

test("lixeira move para Trash sem expunge; lixeira em lote pede aprovação", async () => {
  const ctx = setup();
  const hit = await synced(ctx);
  const single = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "trash",
    messageIds: [hit.id],
  });
  assert.equal(single.requiresApproval, false);
  await ctx.archive.executeOrganize(ADMIN, single.id, single.fingerprint);
  assert.equal(ctx.imapRec.moves.at(-1).destination, "[Gmail]/Lixeira");
  assert.equal(ctx.imapRec.expunges, 0);
  const batch = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "trash",
    messageIds: [hit.id, hit.id],
  });
  assert.equal(batch.count, 1); // IDs duplicados deduplicam antes do limiar
});

test("lote acima do limiar (20) e lixeira em lote pedem aprovação", async () => {
  const ctx = setup();
  const hit = await synced(ctx);
  const folder = ctx.db
    .prepare("SELECT id FROM mail_folders WHERE account_id = ? AND special_use = 'all'")
    .get(ctx.account.id);
  const ids = [hit.id];
  for (let i = 0; i < 20; i++) {
    const id = `extra-${i}`;
    ctx.db
      .prepare(
        "INSERT INTO mail_messages (id, account_id, dedup_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        id,
        ctx.account.id,
        `gmail:extra-${i}`,
        new Date().toISOString(),
        new Date().toISOString(),
      );
    ctx.db
      .prepare(
        "INSERT INTO mail_message_locations (message_id, folder_id, remote_uid, last_seen_at) VALUES (?, ?, ?, ?)",
      )
      .run(id, folder.id, 1000 + i, new Date().toISOString());
    ids.push(id);
  }
  const large = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "mark_read",
    messageIds: ids,
  });
  assert.equal(large.count, 21);
  assert.equal(large.requiresApproval, true);
  const trashBatch = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "trash",
    messageIds: ids.slice(0, 2),
  });
  assert.equal(trashBatch.requiresApproval, true);
});

test("UID alterado entre aprovação e execução bloqueia", async () => {
  const ctx = setup();
  const hit = await synced(ctx);
  const req = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "star",
    messageIds: [hit.id],
  });
  ctx.db
    .prepare("UPDATE mail_message_locations SET remote_uid = 999 WHERE message_id = ?")
    .run(hit.id);
  await assert.rejects(
    () => ctx.archive.executeOrganize(ADMIN, req.id, req.fingerprint),
    /message_moved/,
  );
  assert.equal(ctx.imapRec.flags.length, 0);
});

test("flags e mover para label refletem no acervo sem baixar corpo", async () => {
  const ctx = setup();
  const hit = await synced(ctx);
  for (const action of ["mark_read", "star"]) {
    const req = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
      action,
      messageIds: [hit.id],
    });
    await ctx.archive.executeOrganize(ADMIN, req.id, req.fingerprint);
  }
  const move = ctx.archive.prepareOrganize(ADMIN, ctx.account.id, {
    action: "move",
    target: "Trabalho",
    messageIds: [hit.id],
  });
  await ctx.archive.executeOrganize(ADMIN, move.id, move.fingerprint);
  const read = ctx.archive.readMessage(ADMIN, ctx.account.id, hit.id);
  assert.ok(read.locations[0].flags.includes("\\Seen"));
  assert.ok(read.locations[0].flags.includes("\\Flagged"));
  assert.ok(read.locations[0].labels.includes("Trabalho"));
});

test("rascunho remoto via APPEND em Drafts com flag; editar substitui o antigo", async () => {
  const ctx = setup();
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Rascunho",
    body: "texto",
  });
  const saved = await ctx.archive.saveRemoteDraft(ADMIN, out.id);
  assert.equal(ctx.imapRec.appends[0].path, "[Gmail]/Rascunhos");
  assert.deepEqual(ctx.imapRec.appends[0].flags, ["\\Draft"]);
  assert.ok(saved.remoteDraftUid);
  await ctx.archive.saveRemoteDraft(ADMIN, out.id);
  assert.equal(ctx.imapRec.appends.length, 2);
  assert.equal(ctx.imapRec.moves.at(-1).destination, "[Gmail]/Lixeira");
});

test("conta de outro admin é inacessível e auditoria não leva conteúdo", async () => {
  const ctx = setup();
  const out = ctx.archive.prepareSend(ADMIN, ctx.account.id, {
    to: "ana@exemplo.test",
    subject: "Segredo",
    body: "corpo secreto",
  });
  await assert.rejects(
    () => ctx.archive.executeSend(OTHER, out.id, out.fingerprint),
    /outgoing_not_found/,
  );
  assert.throws(
    () => ctx.archive.prepareSend(OTHER, ctx.account.id, { to: "a@b.test", body: "x" }),
    /account_not_found/,
  );
  const auditText = JSON.stringify(ctx.audits);
  assert.ok(!auditText.includes("Segredo") && !auditText.includes("corpo secreto"));
});
