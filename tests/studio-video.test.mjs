// Estúdio de vídeo (WanGP): contrato com um worker falso, importação validada, idempotência,
// cancelamento, corte e recuperação após reinício. Sem GPU: o worker responde o contrato real
// e o MP4 de fixture é gerado com ffmpeg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const skip = process.platform === "win32" || !HAS_FFMPEG ? "ffmpeg ausente" : false;

const dir = mkdtempSync(join(tmpdir(), "jarvis-studio-video-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_MASTER_KEY = "test-only-master-key-for-fixture";
process.env.JARVIS_NO_LISTEN = "1";
process.env.WANGP_WORKER_TOKEN = "token-do-worker";
process.env.WANGP_POLL_MS = "100";
process.env.WANGP_TIMEOUT_MS = "60000";

// Fixture: MP4 real no formato de entrega (h264/yuv420p/faststart/AAC).
const fixture = join(dir, "fixture.mp4");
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
      "color=c=0x203040:s=320x240:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-shortest",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-y",
      fixture,
    ],
    { timeout: 60_000 },
  );
}
const MP4 = HAS_FFMPEG && existsSync(fixture) ? readFileSync(fixture) : Buffer.alloc(0);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// ---------------------------------------------------------------------------
// Worker falso: mesma superfície HTTP do worker Python, estado controlado pelo teste.
// ---------------------------------------------------------------------------
const jobs = new Map();
let readiness = { ready: true, mode: "fake", gpu: null, models: {}, reasons: [] };
// Simula falhas transitórias de poll (CPU/GC/rede) sem derrubar o worker.
let pollFailuresLeft = 0;
const worker = createServer((req, res) => {
  const send = (status, body) => {
    const raw = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { "content-type": "application/json", "content-length": raw.length });
    res.end(raw);
  };
  if (req.headers["x-wangp-token"] !== "token-do-worker") return send(401, { error: "unauth" });
  if (req.url === "/readiness") return send(200, readiness);
  if (req.method === "POST" && req.url === "/jobs") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      if (jobs.has(body.jobId)) return send(200, { job: jobs.get(body.jobId), reused: true });
      const job = { jobId: body.jobId, state: "queued", phase: "gpu_wait", percent: null };
      jobs.set(body.jobId, job);
      send(201, { job });
    });
    return;
  }
  const read = /^\/jobs\/([^/]+)$/.exec(req.url);
  if (read) {
    if (pollFailuresLeft > 0) {
      pollFailuresLeft -= 1;
      req.destroy();
      return;
    }
    const job = jobs.get(read[1]);
    if (!job) return send(404, { error: "job_unknown" });
    return send(200, { job });
  }
  const cancel = /^\/jobs\/([^/]+)\/cancel$/.exec(req.url);
  if (cancel && req.method === "POST") {
    const job = jobs.get(cancel[1]);
    if (!job) return send(404, { error: "job_unknown" });
    job.state = "cancelled";
    return send(200, { job });
  }
  const result = /^\/jobs\/([^/]+)\/result$/.exec(req.url);
  if (result) {
    const job = jobs.get(result[1]);
    if (!job) return send(404, { error: "job_unknown" });
    if (job.state !== "ready") return send(409, { error: "result_not_ready" });
    res.writeHead(200, { "content-type": "video/mp4", "content-length": MP4.length });
    return res.end(MP4);
  }
  return send(404, { error: "not_found" });
});
await new Promise((r) => worker.listen(0, "127.0.0.1", r));
worker.unref();
process.env.WANGP_WORKER_URL = `http://127.0.0.1:${worker.address().port}`;

const { db, auth } = await import("../server/db.js");
const { assignNew } = await import("../server/ownership.js");
const { studioRoot, studioAssetFile } = await import("../server/studio.js");
const { gpuHolder, gpuWaiting } = await import("../server/gpu-slot.js");
const video = await import("../server/studio-video.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "ana-video",
  password: "senha-muito-forte-9",
});
const admin = db.prepare("SELECT id FROM admins WHERE username='ana-video'").get().id;
const other = auth.createAdmin(
  { adminId: admin },
  {
    username: "bia-video",
    password: "senha-muito-forte-9",
    currentPassword: "senha-muito-forte-9",
  },
).id;

const waitFor = async (fn, timeout = 20_000) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  const { gpuHolder: holder, gpuWaiting: waiting } = await import("../server/gpu-slot.js");
  throw new Error(`timeout esperando condição (gpu=${holder()} fila=${waiting()})`);
};

const makeImageAsset = (owner) => {
  const id = randomUUID();
  const folder = join(studioRoot(), "src");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `${id}.png`);
  writeFileSync(path, PNG);
  const at = new Date().toISOString();
  db.prepare(
    `INSERT INTO studio_assets(id,owner_admin_id,job_id,kind,name,path,mime,bytes,width,height,sha256,meta_json,created_at)
     VALUES(?,?,NULL,'image',?,?, 'image/png', ?,1,1,'x','{}',?)`,
  ).run(id, owner, `${id}.png`, path, PNG.length, at);
  assignNew("studio_asset", id, owner);
  return id;
};

const create = (overrides = {}) =>
  video.createVideoJob(admin, {
    presetId: "k6-lite-i2v-480p-5s",
    prompt: "farol na névoa, plano aberto",
    seed: 11,
    sourceAssetId: makeImageAsset(admin),
    idempotencyKey: `key-${randomUUID()}`,
    ...overrides,
  });

const assetFor = (jobId) =>
  db.prepare("SELECT * FROM studio_assets WHERE video_job_id = ?").get(jobId);

test("imagem própria vira clipe validado, com progresso e ativo na galeria", { skip }, async () => {
  const job = await create();
  assert.equal(job.status, "queued");
  assert.equal(job.presetId, "k6-lite-i2v-480p-5s");
  assert.equal(video.startVideoJob(admin, job.id), true);

  const workerId = `${job.id}-a1`;
  await waitFor(() => jobs.has(workerId));
  jobs.set(workerId, {
    jobId: workerId,
    state: "running",
    phase: "inference",
    step: 4,
    totalSteps: 10,
    percent: 40,
  });
  await waitFor(() => video.getVideoJob(admin, job.id)?.phase === "inference");
  const mid = video.getVideoJob(admin, job.id);
  assert.equal(mid.step, 4);
  assert.equal(mid.percent, 40);

  jobs.set(workerId, { jobId: workerId, state: "ready", percent: 100 });
  const done = await waitFor(() => {
    const j = video.getVideoJob(admin, job.id);
    return j && ["ready", "failed"].includes(j.status) ? j : null;
  });
  assert.equal(done.status, "ready", done.error || "");
  assert.ok(done.assetId);

  const asset = assetFor(job.id);
  assert.ok(asset, "ativo importado");
  assert.equal(asset.kind, "video");
  assert.equal(asset.mime, "video/mp4");
  assert.equal(asset.owner_admin_id, admin);
  const meta = JSON.parse(asset.meta_json);
  assert.equal(meta.presetId, "k6-lite-i2v-480p-5s");
  assert.equal(meta.codec, "h264");
  assert.equal(meta.seed, 11);
  assert.ok(meta.referenceSha256);

  const file = studioAssetFile(admin, asset.id);
  assert.ok(file);
  assert.equal(file.mime, "video/mp4");
  assert.ok(file.size > 1000);
});

test("reenvio idêntico devolve o mesmo job; conteúdo diferente conflita", { skip }, async () => {
  const image = makeImageAsset(admin);
  const key = `key-${randomUUID()}`;
  const first = await create({ sourceAssetId: image, idempotencyKey: key });
  const again = await create({ sourceAssetId: image, idempotencyKey: key });
  assert.equal(again.id, first.id);
  await assert.rejects(
    () => create({ sourceAssetId: image, idempotencyKey: key, prompt: "outro pedido" }),
    (e) => e.code === "idempotency_conflict" && e.status === 409,
  );
});

test("falha transitória de poll não mata a inferência", { skip }, async () => {
  const job = await create();
  assert.equal(video.startVideoJob(admin, job.id), true);
  const workerId = `${job.id}-a1`;
  await waitFor(() => jobs.has(workerId));
  jobs.set(workerId, {
    jobId: workerId,
    state: "running",
    phase: "inference",
    step: 3,
    totalSteps: 10,
  });
  // Duas respostas perdidas: o job continua e só termina quando o worker responde.
  pollFailuresLeft = 2;
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(pollFailuresLeft, 0);
  jobs.set(workerId, { jobId: workerId, state: "ready", percent: 100 });
  const done = await waitFor(() => {
    const j = video.getVideoJob(admin, job.id);
    return j && ["ready", "failed"].includes(j.status) ? j : null;
  });
  assert.equal(done.status, "ready", done.error || "");
});

test("acesso entre usuários: job, cancelamento e corte são isolados", { skip }, async () => {
  const job = await create();
  assert.equal(video.getVideoJob(other, job.id), null);
  assert.equal(video.cancelVideoJob(other, job.id), null);
  assert.equal(
    video.listVideoJobs(other).some((j) => j.id === job.id),
    false,
  );
  const src = makeImageAsset(other);
  await assert.rejects(
    () => create({ sourceAssetId: src }),
    (e) => e.code === "source_asset_not_found" && e.status === 404,
  );
});

test(
  "cancelamento só conclui quando o worker para e saída tardia não entra na galeria",
  { skip },
  async () => {
    const job = await create();
    video.startVideoJob(admin, job.id);
    const workerId = `${job.id}-a1`;
    await waitFor(() => jobs.has(workerId));
    jobs.set(workerId, {
      jobId: workerId,
      state: "running",
      phase: "inference",
      step: 1,
      totalSteps: 10,
      percent: 10,
    });
    await waitFor(() => video.getVideoJob(admin, job.id)?.phase === "inference");

    const requested = video.cancelVideoJob(admin, job.id);
    assert.equal(requested.status, "cancelling");
    // Worker ainda não parou: o estado não pode ser "cancelled" ainda.
    assert.equal(video.getVideoJob(admin, job.id).status, "cancelling");

    const done = await waitFor(() => {
      const j = video.getVideoJob(admin, job.id);
      return j?.status === "cancelled" ? j : null;
    });
    assert.equal(done.status, "cancelled");
    assert.equal(assetFor(job.id), undefined, "nenhum ativo importado");

    // Saída tardia: mesmo que o worker passe a "ready", o job cancelado não importa.
    jobs.set(workerId, { jobId: workerId, state: "ready", percent: 100 });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(video.getVideoJob(admin, job.id).status, "cancelled");
    assert.equal(assetFor(job.id), undefined);
  },
);

test(
  "reinício reconcilia job pronto sem duplicar ativo e marca indeterminado como interrupted",
  { skip },
  async () => {
    // A recuperação retoma todo job pendente — inclusive os criados pelos testes anteriores
    // sem dispatch. Encerra-os para isolar o cenário.
    db.prepare(
      "UPDATE studio_video_jobs SET status='cancelled' WHERE status IN ('queued','running','validating','cancelling')",
    ).run();
    // Job que já tinha sido despachado e o worker concluiu durante o reinício.
    const job = await create();
    const workerId = `${job.id}-a1`;
    jobs.set(workerId, { jobId: workerId, state: "ready", percent: 100 });
    db.prepare(
      "UPDATE studio_video_jobs SET status='running', worker_job_id=?, worker_receipt_json=? WHERE id=?",
    ).run(
      workerId,
      JSON.stringify({
        submittedAt: new Date().toISOString(),
        reference: { file: "reference.png" },
      }),
      job.id,
    );
    const changed = await video.recoverVideoJobs();
    assert.ok(changed >= 1);
    const reconciled = video.getVideoJob(admin, job.id);
    assert.equal(reconciled.status, "ready", reconciled.error || "");
    const asset = assetFor(job.id);
    assert.ok(asset);
    // Segunda recuperação não duplica o ativo.
    await video.recoverVideoJobs();
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM studio_assets WHERE video_job_id=?")
      .get(job.id).n;
    assert.equal(count, 1);

    // Worker sem registro do job: interrupção explícita, sem reenvio automático.
    const lost = await create();
    db.prepare("UPDATE studio_video_jobs SET status='running', worker_job_id=? WHERE id=?").run(
      `${lost.id}-a1`,
      lost.id,
    );
    await video.recoverVideoJobs();
    const interrupted = video.getVideoJob(admin, lost.id);
    assert.equal(interrupted.status, "interrupted");
    assert.equal(assetFor(lost.id), undefined);

    // Retry explícito gera nova tentativa sem duplicar o job.
    const retried = video.retryVideoJob(admin, lost.id);
    assert.equal(retried.id, lost.id);
    assert.equal(retried.attempts, 2);
    assert.equal(retried.status, "queued");

    // Libera o slot: o retry foi despachado, então encerra a nova tentativa no worker.
    const retryWorkerId = `${lost.id}-a2`;
    await waitFor(() => jobs.has(retryWorkerId));
    jobs.set(retryWorkerId, { jobId: retryWorkerId, state: "cancelled" });
    await waitFor(() => video.getVideoJob(admin, lost.id)?.status === "cancelled");
  },
);

test("corte produz novo ativo e preserva o original", { skip }, async () => {
  const job = await create();
  video.startVideoJob(admin, job.id);
  const workerId = `${job.id}-a1`;
  await waitFor(() => jobs.has(workerId));
  jobs.set(workerId, { jobId: workerId, state: "ready", percent: 100 });
  const done = await waitFor(() => {
    const j = video.getVideoJob(admin, job.id);
    return j?.status === "ready" ? j : null;
  });
  const original = done.assetId;
  assert.ok(original);

  const trimmed = await video.trimStudioAsset(admin, original, {
    startSeconds: 0.5,
    endSeconds: 1.5,
  });
  assert.ok(trimmed.asset.id);
  assert.notEqual(trimmed.asset.id, original);
  const file = studioAssetFile(admin, trimmed.asset.id);
  assert.ok(file);
  assert.equal(file.mime, "video/mp4");
  assert.ok(studioAssetFile(admin, original), "original continua acessível");
  const meta = JSON.parse(
    db.prepare("SELECT meta_json FROM studio_assets WHERE id=?").get(trimmed.asset.id).meta_json,
  );
  assert.equal(meta.edit.sourceAssetId, original);
  assert.equal(meta.edit.startSeconds, 0.5);

  await assert.rejects(
    () => video.trimStudioAsset(other, original, { startSeconds: 0, endSeconds: 1 }),
    (e) => e.status === 404,
  );
  await assert.rejects(
    () => video.trimStudioAsset(admin, original, { startSeconds: 1.5, endSeconds: 0.5 }),
    (e) => e.code === "end_invalid",
  );
});

test("saída fora do formato de entrega falha fechado", { skip }, async () => {
  // MP4 sem faststart: moov depois de mdat.
  const bad = join(dir, "bad.mp4");
  spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=160x120:d=1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-y",
      bad,
    ],
    { timeout: 30_000 },
  );
  await assert.rejects(
    () => video.validateDelivery(bad, { maxDuration: 5 }),
    (e) => e.code === "video_faststart_missing",
  );
});
