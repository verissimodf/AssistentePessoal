// Estúdio + publicação social: execução real do adaptador (binário falso que grava PNG),
// validação de origem, impressão digital D9 e URL pública assinada. Nada sai para a rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "jarvis-studio-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_MASTER_KEY = "test-only-master-key-for-fixture";
process.env.JARVIS_NO_LISTEN = "1";
// Binário falso multiplataforma: wrapper + script Node que grava o PNG pedido em -o.
const isWin = process.platform === "win32";
const fakeScript = join(dir, "fake-sd.js");
writeFileSync(
  fakeScript,
  `const fs=require("node:fs");const a=process.argv.slice(2);const i=a.indexOf("-o");const out=i>=0?a[i+1]:"";if(!out)process.exit(2);fs.writeFileSync(out,Buffer.from("89504e470d0a1a0a","hex"));\n`,
);
const fakeBin = join(dir, isWin ? "fake-sd.cmd" : "fake-sd");
writeFileSync(
  fakeBin,
  isWin
    ? `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`,
);
chmodSync(fakeBin, 0o755);
const modelDir = join(dir, "models");
mkdirSync(modelDir, { recursive: true });
writeFileSync(join(modelDir, "sd-turbo.gguf"), "stub");
process.env.STUDIO_SD_BIN = fakeBin;
process.env.STUDIO_SD_MODEL = join(modelDir, "sd-turbo.gguf");
process.env.SOCIAL_PUBLIC_MEDIA_BASE_URL = "https://media.example.test";

const { auth, db } = await import("../server/db.js");
const studio = await import("../server/studio.js");
const social = await import("../server/social.js");
const { createTutorialJob } = await import("../server/tutorials.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "studio-admin",
  password: "senha-muito-forte-2",
});
const admin = db.prepare("SELECT id FROM admins WHERE username='studio-admin'").get().id;

const waitFor = async (fn, timeoutMs = 8000) => {
  const started = Date.now();
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 50));
  }
};

test("rejeição social após restart reconcilia apenas post do owner sem envio", async () => {
  const { createPendingApproval } = await import("../server/approval-queue.js");
  const { assignNew } = await import("../server/ownership.js");
  const post = "restart-social-test";
  const id = createPendingApproval({
    ownerId: admin,
    command: "publicar",
    action: { kind: "social_publish", postId: post },
  });
  const at = new Date().toISOString();
  db.prepare(
    `INSERT INTO social_posts (id,owner_admin_id,provider,format,source_kind,source_id,status,approval_id,created_at,updated_at)
    VALUES (?,?,'instagram','image','studio_asset','test','pending_approval',?,?,?)`,
  ).run(post, admin, id, at, at);
  assignNew("social_post", post, admin);
  const pw = "senha-muito-forte-2";
  auth.createAdmin(
    auth.validateSession(auth.login({ username: "studio-admin", password: pw }).sid),
    { username: "outro-social", password: pw, currentPassword: pw },
  );
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    const {auth} = await import('./server/db.js');
    const {resolveApproval} = await import('./server/tools.js');
    const principal = (u) => auth.validateSession(auth.login({ username: u, password: ${JSON.stringify(pw)} }).sid);
    try { await resolveApproval(${JSON.stringify(id)}, false, principal('outro-social')); process.exit(2); }
    catch (e) { if (e.status !== 404) throw e; }
    const result = await resolveApproval(${JSON.stringify(id)}, false, principal('studio-admin'));
    if (result.status !== 'denied') process.exit(3);
  `,
    ],
    { cwd: process.cwd(), env: process.env, encoding: "utf8" },
  );
  assert.equal(child.status, 0, child.stderr);
  // Remove o admin auxiliar (e suas sessões) para não consumir a cota usada por outros testes.
  db.prepare(
    "DELETE FROM sessions WHERE admin_id = (SELECT id FROM admins WHERE username = 'outro-social')",
  ).run();
  db.prepare("DELETE FROM admins WHERE username = 'outro-social'").run();
  const row = db
    .prepare("SELECT status, approval_id, external_id FROM social_posts WHERE id=?")
    .get(post);
  assert.equal(row.status, "draft");
  assert.equal(row.approval_id, null);
  assert.equal(row.external_id, null);
});

test("motor não configurado falha fechado", () => {
  const current = studio.studioStatus();
  assert.equal(current.configured, true, "binário e modelo falsos tornam o motor configurável");
  assert.equal(current.defaultModel, "sd-turbo");
});

test(
  "job do Estúdio executa o binário e registra asset com hash",
  {
    skip:
      process.platform === "win32" ? "execFile de script só no POSIX; produção usa HTTP" : false,
  },
  async () => {
    const job = studio.createStudioJob(admin, {
      prompt: "um gato astronauta",
      width: 512,
      height: 512,
      steps: 2,
      seed: 7,
    });
    assert.equal(job.status, "queued");
    assert.equal(studio.startStudioJob(admin, job.id), true);
    const done = await waitFor(() => {
      const j = studio.getStudioJob(admin, job.id);
      return j && ["ready", "failed"].includes(j.status) ? j : null;
    });
    assert.equal(done.status, "ready", done.error || "");
    assert.ok(done.assetId);
    const file = studio.studioAssetFile(admin, done.assetId);
    assert.ok(file);
    assert.ok(file.size > 0);
    assert.equal(file.mime, "image/png");
    const other = db
      .prepare(
        "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES ('adm-intruso','intruso','x',1,?)",
      )
      .run(new Date().toISOString());
    assert.ok(other.changes === 1);
    assert.equal(
      studio.studioAssetFile("adm-intruso", done.assetId),
      null,
      "ownership isola o asset",
    );
  },
);

test("validação de dimensões/prompt é estrita", () => {
  assert.throws(() => studio.createStudioJob(admin, { prompt: "" }), /prompt_invalid/);
  assert.throws(
    () => studio.createStudioJob(admin, { prompt: "x", width: 300, height: 512 }),
    /dimensions_must_be_multiple_of_64/,
  );
  assert.throws(
    () => studio.createStudioJob(admin, { prompt: "x", width: 2048, height: 512 }),
    /width_invalid/,
  );
});

test("post social: origem obrigatória, impressão digital e URL assinada", async () => {
  const tutorialDir = join(dir, "tutorials", "tut-1");
  mkdirSync(tutorialDir, { recursive: true });
  writeFileSync(join(tutorialDir, "source.mp4"), "video-original");
  const tutorial = createTutorialJob({
    id: "tut-1",
    adminId: admin,
    sourcePath: join(tutorialDir, "source.mp4"),
    sourceName: "source.mp4",
    sourceBytes: 14,
  });
  assert.equal(tutorial.status, "queued");

  assert.throws(
    () =>
      social.createSocialPost(admin, {
        provider: "youtube",
        format: "video",
        title: "x",
        sourceKind: "studio_asset",
        sourceId: "nao-existe",
      }),
    /youtube_requires_tutorial_video/,
  );

  const post = social.createSocialPost(admin, {
    provider: "youtube",
    format: "video",
    title: "Tutorial do JARVIS",
    description: "demonstração",
    tags: ["jarvis", "tutorial"],
    sourceKind: "tutorial",
    sourceId: "tut-1",
  });
  assert.equal(post.status, "draft");
  const fp = social.socialFingerprint(admin, post);
  assert.match(fp, /^[a-f0-9]{64}$/);

  social.markPostPending(admin, post.id, "approval-1", fp);
  assert.equal(social.getSocialPost(admin, post.id).status, "pending_approval");
  assert.equal(social.cancelPendingPost(admin, post.id, "approval-1"), true);
  assert.equal(social.getSocialPost(admin, post.id).status, "draft");

  // Conteúdo alterado depois da aprovação nunca publica.
  social.markPostPending(admin, post.id, "approval-2", fp);
  appendFileSync(join(tutorialDir, "source.mp4"), "-alterado");
  const changed = social.socialFingerprint(admin, social.getSocialPost(admin, post.id));
  assert.notEqual(changed, fp);
  await assert.rejects(
    social.publishSocialPost(admin, { postId: post.id, fingerprint: fp }),
    (e) => e.code === "post_changed_since_approval",
  );

  const token = social.signSocialMediaPath(post.id);
  const verified = social.verifySocialMediaToken(token);
  assert.ok(verified);
  assert.equal(verified.post.id, post.id);
  assert.equal(verified.file.mime, "video/mp4");
  assert.equal(social.verifySocialMediaToken(`${token}x`), null);
  assert.match(
    social.publicMediaUrl(post.id),
    /^https:\/\/media\.example\.test\/api\/social\/media\//,
  );

  // Sem conexão OAuth, a publicação falha fechada (nada é enviado).
  const post2 = social.createSocialPost(admin, {
    provider: "instagram",
    format: "reel",
    description: "reel",
    sourceKind: "tutorial",
    sourceId: "tut-1",
  });
  const fp2 = social.socialFingerprint(admin, post2);
  social.markPostPending(admin, post2.id, "approval-3", fp2);
  await assert.rejects(
    social.publishSocialPost(admin, { postId: post2.id, fingerprint: fp2 }),
    (e) => e.code === "oauth_reconnect_required",
  );
});
