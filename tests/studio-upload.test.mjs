// Upload de foto própria no Estúdio: validação por bytes reais, normalização, dedupe e
// isolamento entre usuários. Nada depende do cliente para decidir tipo ou dimensões.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-studio-upload-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_MASTER_KEY = "test-only-master-key-for-fixture";
process.env.JARVIS_NO_LISTEN = "1";

const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

const pngPath = join(dir, "foto.png");
const jpgPath = join(dir, "foto.jpg");
if (HAS_FFMPEG) {
  spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x334455:s=96x64:d=1",
      "-frames:v",
      "1",
      "-y",
      pngPath,
    ],
    { timeout: 30_000 },
  );
  spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x334455:s=96x64:d=1",
      "-frames:v",
      "1",
      "-y",
      jpgPath,
    ],
    { timeout: 30_000 },
  );
}
const PNG = existsSync(pngPath) ? readFileSync(pngPath) : Buffer.alloc(0);
const JPG = existsSync(jpgPath) ? readFileSync(jpgPath) : Buffer.alloc(0);

const { db, auth } = await import("../server/db.js");
const { saveStudioUpload, studioAssetFile, MAX_UPLOAD_BYTES } = await import("../server/studio.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "ana-upload",
  password: "senha-muito-forte-9",
});
const admin = db.prepare("SELECT id FROM admins WHERE username='ana-upload'").get().id;
const other = auth.createAdmin(
  { adminId: admin },
  {
    username: "bia-upload",
    password: "senha-muito-forte-9",
    currentPassword: "senha-muito-forte-9",
  },
).id;

test(
  "PNG do dispositivo vira ativo de imagem validado",
  { skip: !HAS_FFMPEG || !PNG.length },
  async () => {
    const asset = await saveStudioUpload(admin, {
      originalName: "minha foto.png",
      mime: "image/png",
      buffer: PNG,
    });
    assert.equal(asset.reused, false);
    assert.equal(asset.kind, "image");
    assert.equal(asset.mime, "image/png");
    assert.equal(asset.width, 96);
    assert.equal(asset.height, 64);
    assert.ok(asset.sha256.length === 64);

    const row = db.prepare("SELECT * FROM studio_assets WHERE id=?").get(asset.id);
    assert.equal(row.owner_admin_id, admin);
    assert.equal(row.kind, "image");
    assert.equal(row.job_id, null);
    const meta = JSON.parse(row.meta_json);
    assert.equal(meta.source, "upload");

    const file = studioAssetFile(admin, asset.id);
    assert.ok(file && existsSync(file.path));
    assert.equal(file.mime, "image/png");

    // Isolamento: outro admin não resolve o mesmo ativo.
    assert.equal(studioAssetFile(other, asset.id), null);
  },
);

test(
  "reenvio do mesmo arquivo devolve o mesmo ativo (dedupe por sha256)",
  { skip: !HAS_FFMPEG || !PNG.length },
  async () => {
    const first = await saveStudioUpload(admin, { originalName: "a.png", buffer: PNG });
    const second = await saveStudioUpload(admin, { originalName: "b.png", buffer: PNG });
    assert.equal(second.id, first.id);
    assert.equal(second.reused, true);
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM studio_assets WHERE owner_admin_id=? AND kind='image'")
      .get(admin).n;
    assert.ok(count >= 1);
  },
);

test(
  "JPEG é normalizado para PNG sem metadados",
  { skip: !HAS_FFMPEG || !JPG.length },
  async () => {
    const asset = await saveStudioUpload(admin, {
      originalName: "retrato.jpg",
      mime: "image/jpeg",
      buffer: JPG,
    });
    assert.equal(asset.mime, "image/png");
    assert.equal(asset.width, 96);
    assert.equal(asset.height, 64);
    const bytes = readFileSync(studioAssetFile(admin, asset.id).path);
    assert.ok(bytes.subarray(1, 4).toString("latin1") === "PNG");
  },
);

test("conteúdo que não é imagem é recusado", async () => {
  await assert.rejects(
    saveStudioUpload(admin, { originalName: "nota.txt", buffer: Buffer.from("olá, mundo") }),
    (e) => e.status === 415 && e.code === "image_unsupported",
  );
});

test("tipo declarado divergente do conteúdo é recusado", { skip: !PNG.length }, async () => {
  await assert.rejects(
    saveStudioUpload(admin, { mime: "image/jpeg", buffer: PNG }),
    (e) => e.status === 415 && e.code === "image_type_mismatch",
  );
});

test("arquivo acima do limite é recusado antes de tocar o disco", async () => {
  await assert.rejects(
    saveStudioUpload(admin, { buffer: Buffer.alloc(MAX_UPLOAD_BYTES + 1) }),
    (e) => e.status === 413 && e.code === "image_too_large",
  );
});
