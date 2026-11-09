// Pipeline local de tutorial: MP4 → transcrição com tempos → pacote editorial.
// Usa um MP4 sintético (ffmpeg) e fixture de STT quando o serviço whisper não está disponível.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-tutorials-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.TUTORIAL_FIXTURE = "1";

const { db } = await import("../server/db.js");
const {
  saveTutorialUpload,
  runTutorialPipeline,
  getTutorialJob,
  listTutorialJobs,
  tutorialSourceFile,
  recoverTutorialJobs,
  updateTutorialJob,
  tutorialSlashCommand,
} = await import("../server/tutorials.js");

const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const maybe = (title, fn) =>
  HAS_FFMPEG ? test(title, fn) : test(title, { skip: "ffmpeg ausente" }, fn);

const A = "adm-tutorial-a";
const B = "adm-tutorial-b";
const video = join(dir, "synthetic.mp4");

before(() => {
  if (!HAS_FFMPEG) return;
  const at = new Date().toISOString();
  const ins = db.prepare(
    "INSERT INTO admins (id, username, password_hash, active, created_at) VALUES (?, ?, ?, 1, ?)",
  );
  ins.run(A, "tut-a", "scrypt$00$00", at);
  ins.run(B, "tut-b", "scrypt$00$00", at);
  execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x240:d=6",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=6",
      "-shortest",
      "-c:v",
      "mpeg4",
      "-c:a",
      "aac",
      "-y",
      video,
    ],
    { timeout: 30_000 },
  );
});

after(() => {
  // O diretório temporário é descartável; não apagamos dados de produção.
});

maybe("slash command /tutorial é determinístico", () => {
  assert.deepEqual(tutorialSlashCommand("/tutorial status abc"), {
    action: "status",
    id: "abc",
  });
  assert.deepEqual(tutorialSlashCommand("/tutorial aula.mp4"), {
    action: "create",
    name: "aula.mp4",
  });
  assert.deepEqual(tutorialSlashCommand("/tutorial ../etc/passwd"), { action: "invalid" });
  assert.deepEqual(tutorialSlashCommand("/tutorial"), { action: "help" });
  assert.equal(tutorialSlashCommand("/tutoriais x"), null);
});

maybe("MP4 sintético gera pacote com transcrição, capítulos e rascunhos", async () => {
  const job = saveTutorialUpload(A, {
    buffer: readFileSync(video),
    name: "aula.mp4",
    type: "video/mp4",
  });
  assert.equal(job.status, "queued");
  assert.ok(job.id);
  const done = await runTutorialPipeline(A, job.id);
  assert.equal(done.status, "ready");
  assert.equal(done.source.width, 320);
  assert.equal(done.source.height, 240);
  assert.ok(done.source.durationSeconds >= 5);
  assert.ok(done.transcript.length >= 1);
  assert.ok(done.package.title);
  assert.ok(done.package.chapters.length >= 1);
  assert.ok(done.package.short.script);
  assert.ok(done.package.caption.text);
  assert.ok(done.package.thumbnail.atSeconds >= 0);
  assert.equal(done.engine.fixture, true, "sem whisper local, fixture explícita");
  assert.equal(done.engine.transcript, "fixture");
  assert.equal(JSON.stringify(done).includes(dir), false, "caminho interno não é exposto");

  const artifactDir = join(dir, "tutorials", job.id);
  assert.equal(existsSync(join(artifactDir, "package.json")), true);
  assert.equal(existsSync(join(artifactDir, "transcript.srt")), true);
  assert.equal(existsSync(join(artifactDir, "transcript.vtt")), true);
});

maybe("ownership: outro admin não lê nem baixa a fonte", () => {
  const mine = listTutorialJobs(A);
  assert.equal(mine.length, 1);
  assert.equal(listTutorialJobs(B).length, 0);
  assert.equal(getTutorialJob(B, mine[0].id), null);
  assert.equal(tutorialSourceFile(B, mine[0].id), null);
  assert.equal(tutorialSourceFile(A, mine[0].id).size > 0, true);
});

maybe("recuperação marca processing interrompido como failed", () => {
  const job = saveTutorialUpload(A, {
    buffer: readFileSync(video),
    name: "interrompido.mp4",
    type: "video/mp4",
  });
  updateTutorialJob(job.id, A, { status: "processing" });
  const changed = recoverTutorialJobs();
  assert.ok(changed >= 1);
  const recovered = getTutorialJob(A, job.id);
  assert.equal(recovered.status, "failed");
  assert.equal(recovered.error, "interrupted");
});
