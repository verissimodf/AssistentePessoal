// Rotas de MoneyPrinter, tutoriais, estúdio, vídeo, reach, opuscar, montage, money.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { AuthError } from "../auth.js";
import { MPT_MAX_BYTES, fetchMoneyPrinterFile, getMoneyPrinterClient } from "../moneyprinter.js";
import { getSettings } from "../settings.js";
import {
  cancelVideoJob,
  clearFailedVideoJobs,
  createVideoJob,
  deleteVideoJob,
  getVideoJob,
  listVideoJobs,
  retryVideoJob,
  startVideoJob,
  trimStudioAsset,
  videoStatus,
} from "../studio-video.js";
import {
  cancelStudioJob,
  clearFailedStudioJobs,
  createStudioJob,
  deleteStudioAsset,
  deleteStudioJob,
  getStudioJob,
  listStudioAssets,
  listStudioJobs,
  saveStudioUpload,
  startStudioJob,
  studioAssetFile,
  studioStatus,
} from "../studio.js";
import { mptTaskOwnedBy, mptTaskSnapshot, rememberMptTask } from "../tools.js";
import {
  getTutorialJob,
  listTutorialJobs,
  saveTutorialUpload,
  startTutorialPipeline,
  tutorialSourceFile,
  tutorialThumbnailFile,
} from "../tutorials.js";
import { streamLocalMedia, studioErr, videoErr } from "./media-helpers.js";
import { createReadStream } from "node:fs";
import { Readable, Transform } from "node:stream";

export function registerMediaRoutes(route, ctx) {
  const { me, notFound, trusted } = ctx;
  // Mídia do MoneyPrinterTurbo servida pelo JARVIS: ownership + Range, sem expor a API do MPT
  // ao navegador. O arquivo é lido do MPT no servidor (com x-api-key, se configurado).
  route(
    "GET",
    "/api/moneyprinter/:taskId/:index",
    "media:read",
    async ({ params, principal, req, res }) => {
      const taskId = String(params.taskId || "");
      const index = Number(params.index);
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId) || !Number.isInteger(index) || index < 0) {
        throw new AuthError(400, "invalid_request");
      }
      const adminId = me(principal);
      if (!mptTaskOwnedBy(taskId, adminId)) throw new AuthError(404, "not_found");

      const cfg = getSettings(adminId)?.integrations?.moneyprinter;
      if (!cfg?.enabled) throw new AuthError(404, "not_found");

      let filePath = mptTaskSnapshot(taskId)?.videos?.[index];
      if (!filePath) {
        // Snapshot ausente (task antiga ou criada antes do registro): consulta o MPT uma vez.
        const client = getMoneyPrinterClient(String(cfg.command || ""));
        let task;
        try {
          task = await client.getTaskStatus(taskId);
        } catch {
          throw new AuthError(404, "not_found");
        }
        filePath = task?.videos?.[index];
        if (!filePath) throw new AuthError(404, "not_found");
        rememberMptTask(taskId, adminId, { state: "completed", videos: task.videos });
      }

      const controller = new AbortController();
      const abort = () => controller.abort();
      res.once("close", abort);
      let upstream;
      try {
        upstream = await fetchMoneyPrinterFile(filePath, {
          range: req.headers.range,
          baseUrl: String(cfg.command || ""),
          taskId,
          kind: "download",
          signal: controller.signal,
        });
      } catch {
        throw new AuthError(502, "upstream_unavailable");
      }
      if (!upstream.ok || !upstream.body) {
        throw new AuthError(upstream.status === 404 ? 404 : 502, "upstream_error");
      }
      const contentType = String(upstream.headers.get("content-type") || "");
      if (contentType && !/^(video\/|audio\/|application\/octet-stream)/i.test(contentType)) {
        throw new AuthError(502, "unsupported_media_type");
      }
      const declared = Number(upstream.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > MPT_MAX_BYTES) {
        throw new AuthError(502, "media_too_large");
      }

      const pass = {};
      for (const name of [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "etag",
        "last-modified",
      ]) {
        const value = upstream.headers.get(name);
        if (value) pass[name] = value;
      }
      res.writeHead(upstream.status, {
        ...pass,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      });

      let sent = 0;
      const limiter = new Transform({
        transform(chunk, _encoding, callback) {
          sent += chunk.length;
          if (sent > MPT_MAX_BYTES) return callback(new Error("media_too_large"));
          callback(null, chunk);
        },
      });
      const source = Readable.fromWeb(upstream.body);
      source.on("error", () => res.destroy());
      limiter.on("error", () => res.destroy());
      source.pipe(limiter).pipe(res);
      return { __stream: true };
    },
  );

  // Tutoriais locais: upload de MP4, pipeline em background e prévia autenticada com Range.
  route("POST", "/api/tutorials", "media:generate", async ({ form, principal }) => {
    const adminId = me(principal);
    const file = form?.get?.("file");
    if (!file || typeof file.arrayBuffer !== "function") {
      throw new AuthError(400, "file_required");
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const job = saveTutorialUpload(adminId, {
      buffer,
      name: file.name,
      type: file.type,
    });
    startTutorialPipeline(adminId, job.id);
    return { tutorial: job };
  });

  route("GET", "/api/tutorials", "media:read", ({ principal }) => ({
    tutorials: listTutorialJobs(me(principal)),
  }));

  route("GET", "/api/tutorials/:id", "media:read", ({ params, principal }) => {
    const tutorial = getTutorialJob(me(principal), params.id);
    if (!tutorial) throw new AuthError(404, "not_found");
    return { tutorial };
  });

  route("GET", "/api/tutorials/:id/transcript", "media:read", ({ params, principal }) => {
    const tutorial = getTutorialJob(me(principal), params.id);
    if (!tutorial) throw new AuthError(404, "not_found");
    return { segments: tutorial.transcript, package: tutorial.package, engine: tutorial.engine };
  });

  route("GET", "/api/tutorials/:id/video", "media:read", ({ params, principal, req, res }) => {
    const file = tutorialSourceFile(me(principal), params.id);
    if (!file) throw new AuthError(404, "not_found");
    const size = file.size;
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = String(req.headers.range || "");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.writeHead(416, { "content-range": `bytes */${size}` });
        res.end();
        return { __stream: true };
      }
      if (match[1] === "") {
        start = Math.max(0, size - Number(match[2] || 0));
      } else {
        start = Number(match[1]);
        if (match[2]) end = Math.min(size - 1, Number(match[2]));
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        res.writeHead(416, { "content-range": `bytes */${size}` });
        res.end();
        return { __stream: true };
      }
      status = 206;
    }
    res.writeHead(status, {
      "content-type": "video/mp4",
      "content-length": String(end - start + 1),
      "accept-ranges": "bytes",
      ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    createReadStream(file.path, { start, end })
      .on("error", () => res.destroy())
      .pipe(res);
    return { __stream: true };
  });

  route("GET", "/api/tutorials/:id/thumbnail", "media:read", ({ params, principal, res }) => {
    const file = tutorialThumbnailFile(me(principal), params.id);
    if (!file) throw new AuthError(404, "not_found");
    res.writeHead(200, {
      "content-type": "image/jpeg",
      "content-length": String(file.size),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    createReadStream(file.path)
      .on("error", () => res.destroy())
      .pipe(res);
    return { __stream: true };
  });
  // ---------------------------------------------------------------------------
  // Estúdio de imagem (local) e publicação social com D9.
  // ---------------------------------------------------------------------------

  /** Serve arquivo local com Range (vídeos precisam de seek; o provedor pode pedir ranges). */

  route("GET", "/api/studio/status", "media:read", () => ({ studio: studioStatus() }));
  route("GET", "/api/studio/jobs", "media:read", ({ principal }) => ({
    jobs: listStudioJobs(me(principal)),
  }));
  route("POST", "/api/studio/jobs", "media:generate", ({ principal, body }) => {
    const adminId = me(principal);
    try {
      const job = createStudioJob(adminId, body || {});
      startStudioJob(adminId, job.id);
      return { job };
    } catch (e) {
      throw studioErr(e);
    }
  });
  route("GET", "/api/studio/jobs/:id", "media:read", ({ params, principal }) => {
    const job = getStudioJob(me(principal), params.id);
    if (!job) notFound();
    return { job };
  });
  route("POST", "/api/studio/jobs/:id/cancel", "media:generate", ({ params, principal }) => {
    const job = cancelStudioJob(me(principal), params.id);
    if (!job) notFound();
    return { job };
  });
  route("GET", "/api/studio/assets", "media:read", ({ principal }) => ({
    assets: listStudioAssets(me(principal)),
  }));
  route("POST", "/api/studio/assets", "media:generate", async ({ principal, body, form }) => {
    const adminId = me(principal);
    try {
      if (form) {
        const file = form.get("file");
        if (!file || typeof file === "string") throw new AuthError(400, "file_required");
        return {
          asset: await saveStudioUpload(adminId, {
            originalName: String(form.get("name") || file.name || ""),
            mime: String(form.get("mime") || file.type || ""),
            buffer: Buffer.from(await file.arrayBuffer()),
          }),
        };
      }
      const content = String(body?.content ?? "");
      if (!/^[A-Za-z0-9+/=\s]+$/.test(content) || content.length === 0)
        throw new AuthError(400, "content_invalid");
      return {
        asset: await saveStudioUpload(adminId, {
          originalName: String(body?.name ?? ""),
          mime: String(body?.mime || ""),
          buffer: Buffer.from(content, "base64"),
        }),
      };
    } catch (e) {
      throw studioErr(e);
    }
  });
  route("GET", "/api/studio/assets/:id", "media:read", ({ params, principal, req, res }) => {
    const file = studioAssetFile(me(principal), params.id);
    if (!file) notFound();
    streamLocalMedia(req, res, file, { trusted });
    return { __stream: true };
  });
  route("DELETE", "/api/studio/assets/:id", "media:generate", ({ params, principal }) => {
    const ok = deleteStudioAsset(me(principal), params.id);
    if (!ok) notFound();
    return { ok: true, id: params.id };
  });
  route("DELETE", "/api/studio/jobs/:id", "media:generate", ({ params, principal }) => {
    const ok = deleteStudioJob(me(principal), params.id);
    if (!ok) notFound();
    return { ok: true, id: params.id };
  });
  route("POST", "/api/studio/jobs/clear-failed", "media:generate", ({ principal }) => {
    return clearFailedStudioJobs(me(principal));
  });

  // ---------------------------------------------------------------------------
  // Estúdio de vídeo (WanGP local, opcional). Sem worker o provedor fica desligado.
  // ---------------------------------------------------------------------------

  route("GET", "/api/studio/video/status", "media:read", async () => ({
    video: await videoStatus(),
  }));
  route("GET", "/api/studio/video/jobs", "media:read", ({ principal }) => ({
    jobs: listVideoJobs(me(principal)),
  }));
  route("POST", "/api/studio/video/jobs", "media:generate", async ({ principal, body }) => {
    const adminId = me(principal);
    try {
      const job = await createVideoJob(adminId, body || {});
      if (job.status === "queued" || job.status === "running") startVideoJob(adminId, job.id);
      return { job };
    } catch (e) {
      throw videoErr(e);
    }
  });
  route("GET", "/api/studio/video/jobs/:id", "media:read", ({ params, principal }) => {
    const job = getVideoJob(me(principal), params.id);
    if (!job) notFound();
    return { job };
  });
  route("POST", "/api/studio/video/jobs/:id/cancel", "media:generate", ({ params, principal }) => {
    const job = cancelVideoJob(me(principal), params.id);
    if (!job) notFound();
    return { job };
  });
  route("POST", "/api/studio/video/jobs/:id/retry", "media:generate", ({ params, principal }) => {
    try {
      const job = retryVideoJob(me(principal), params.id);
      if (!job) notFound();
      return { job };
    } catch (e) {
      throw videoErr(e);
    }
  });
  route("DELETE", "/api/studio/video/jobs/:id", "media:generate", ({ params, principal }) => {
    const ok = deleteVideoJob(me(principal), params.id);
    if (!ok) notFound();
    return { ok: true, id: params.id };
  });
  route("POST", "/api/studio/video/jobs/clear-failed", "media:generate", ({ principal }) => {
    return clearFailedVideoJobs(me(principal));
  });
  route(
    "POST",
    "/api/studio/assets/:id/trim",
    "media:generate",
    async ({ params, principal, body }) => {
      try {
        return await trimStudioAsset(me(principal), params.id, body || {});
      } catch (e) {
        throw videoErr(e);
      }
    },
  );

  // Agent Reach: rotas da API unificada multi-canal (zero-fee)
  route("GET", "/api/reach/channels", "session", async () => {
    const { REACH_CHANNELS } = await import("../reach.js");
    return { channels: REACH_CHANNELS };
  });

  route("GET", "/api/reach/doctor", "session", async () => {
    const { reachDoctor } = await import("../reach.js");
    return await reachDoctor();
  });

  route("POST", "/api/reach/query", "web", async ({ body }) => {
    const channel = String(body?.channel || "web").toLowerCase();
    const query = String(body?.query || "");
    const limit = Number(body?.limit) || 5;
    const url = String(body?.url || "");
    const {
      reachRead,
      youtubeChannel,
      githubChannel,
      redditChannel,
      v2exChannel,
      bilibiliChannel,
      xueqiuChannel,
      webChannel,
    } = await import("../reach.js");

    if (url) {
      return await reachRead(url);
    }

    switch (channel) {
      case "youtube":
        return await youtubeChannel.search(query, { limit });
      case "github":
        return await githubChannel.search(query, { limit });
      case "reddit":
        return await redditChannel.search(query, { limit });
      case "v2ex":
        return await v2exChannel.hot();
      case "bilibili":
        return await bilibiliChannel.info(query);
      case "xueqiu":
        return await xueqiuChannel.quote(query);
      case "web":
      default:
        return await webChannel.search(query, { limit });
    }
  });

  // Lemo-Opuscar: cinema em código determinístico
  route("GET", "/api/opuscar/styles", "media:read", async () => {
    const { listOpuscarStyles } = await import("../video/opuscar.js");
    return { styles: listOpuscarStyles() };
  });

  route("GET", "/api/opuscar/jobs", "media:read", async ({ principal }) => {
    const { listOpuscarJobs } = await import("../video/opuscar.js");
    return { jobs: listOpuscarJobs(me(principal)) };
  });

  route("GET", "/api/opuscar/jobs/:id", "media:read", async ({ params, principal }) => {
    const { getOpuscarJob } = await import("../video/opuscar.js");
    const job = getOpuscarJob(params.id, me(principal));
    if (!job) notFound();
    return { job };
  });

  route("POST", "/api/opuscar/render", "media:generate", async ({ principal, body }) => {
    const { createOpuscarFilm } = await import("../video/opuscar.js");
    const adminId = me(principal);
    const job = await createOpuscarFilm({
      qmap: body?.qmap,
      code: body?.code,
      adminId,
    });
    return { job };
  });

  // OpenMontage: direção de vídeo programática orientada a componentes Remotion
  route("GET", "/api/montage/pipelines", "media:read", async () => {
    const { listMontagePipelines } = await import("../montage.js");
    return { pipelines: listMontagePipelines() };
  });

  route("POST", "/api/montage/timeline", "media:generate", async ({ body }) => {
    const { generateMontageTimeline, validateMontageTimeline } = await import("../montage.js");
    if (body?.topic) {
      const timeline = generateMontageTimeline({
        topic: body.topic,
        pipelineId: body.pipelineId,
        durationSeconds: body.durationSeconds,
      });
      return { timeline };
    }
    if (body?.timeline) {
      const validated = validateMontageTimeline(body.timeline);
      return { timeline: validated };
    }
    throw new AuthError(400, "topic_or_timeline_required");
  });

  route("GET", "/api/montage/jobs", "media:read", async ({ principal }) => {
    const { listMontageJobs } = await import("../montage.js");
    return { jobs: listMontageJobs(me(principal)) };
  });

  route("GET", "/api/montage/jobs/:id", "media:read", async ({ params, principal }) => {
    const { getMontageJob } = await import("../montage.js");
    const job = getMontageJob(me(principal), params.id);
    if (!job) notFound();
    return { job };
  });

  route("POST", "/api/montage/render", "media:generate", async ({ principal, body }) => {
    const { createMontageRenderJob } = await import("../montage.js");
    const adminId = me(principal);
    const job = await createMontageRenderJob({
      timeline: body?.timeline,
      pipelineId: body?.pipelineId,
      title: body?.title,
      adminId,
    });
    return { job };
  });

  // MoneyPrinterTurbo: automação estruturada de vídeo e receita passiva
  route("POST", "/api/money/command", "media:generate", async ({ principal, body }) => {
    const { dispatchMoneyPrinterCommand } = await import("../moneyprinter.js");
    const adminId = me(principal);
    const result = await dispatchMoneyPrinterCommand({
      command: body?.command,
      params: body?.params || {},
      adminId,
    });
    return result;
  });

  route("GET", "/api/money/status/:id", "media:read", async ({ params, principal }) => {
    const { getMoneyPrinterTask } = await import("../moneyprinter.js");
    const task = getMoneyPrinterTask(me(principal), params.id);
    if (!task) notFound();
    return { task };
  });

  route("GET", "/api/money/artifacts", "media:read", async ({ principal }) => {
    const { listMoneyPrinterTasks } = await import("../moneyprinter.js");
    return { artifacts: listMoneyPrinterTasks(me(principal)) };
  });

  route("GET", "/api/money/health", "media:read", async () => {
    const { MPT_SERVICE_URL } = await import("../moneyprinter.js");
    try {
      const res = await fetch(`${MPT_SERVICE_URL}/ping`, { signal: AbortSignal.timeout(2000) });
      return { ok: true, workerOnline: res.ok, endpoint: MPT_SERVICE_URL };
    } catch {
      return {
        ok: true,
        workerOnline: false,
        endpoint: MPT_SERVICE_URL,
        fallback: "deterministic_local_mock",
      };
    }
  });
}
