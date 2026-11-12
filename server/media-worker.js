// Cliente do Media Worker (FFmpeg isolado) para JARVIS
// Comunica via HTTP com o container media-worker

const MEDIA_WORKER_URL = process.env.MEDIA_WORKER_URL || "http://media-worker:8090";
const MEDIA_WORKER_TOKEN = process.env.MEDIA_WORKER_TOKEN || "";

export class MediaWorkerError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

async function request(endpoint, options = {}) {
  const url = `${MEDIA_WORKER_URL}${endpoint}`;
  const headers = {
    "Content-Type": "application/json",
    ...(MEDIA_WORKER_TOKEN ? { "x-media-token": MEDIA_WORKER_TOKEN } : {}),
    ...options.headers,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 300_000); // 5 min

  try {
    const response = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new MediaWorkerError(response.status, `media_worker_${response.status}`, {
        detail: errorText,
      });
    }

    return await response.json();
  } catch (error) {
    clearTimeout(timeout);
    if (error.name === "AbortError") {
      throw new MediaWorkerError(504, "media_worker_timeout");
    }
    throw error;
  }
}

/**
 * Health check do media worker
 */
export async function health() {
  return request("/health");
}

export async function mediaWorkerHealth() {
  return health();
}

/**
 * Probe de arquivo (ffprobe)
 */
export async function probe(filePath) {
  return request("/probe", {
    method: "POST",
    body: JSON.stringify({ file_path: filePath }),
  });
}

export async function mediaWorkerProbe(filePath) {
  return probe(filePath);
}

/**
 * Extração de áudio
 */
export async function extractAudio(filePath, outputPath, options = {}) {
  return request("/extract-audio", {
    method: "POST",
    body: JSON.stringify({ file_path: filePath, output_path: outputPath, ...options }),
  });
}

export async function mediaWorkerExtractAudio(filePath, outputPath, options = {}) {
  return extractAudio(filePath, outputPath, options);
}

/**
 * Geração de miniatura
 */
export async function thumbnail(filePath, outputPath, options = {}) {
  return request("/thumbnail", {
    method: "POST",
    body: JSON.stringify({ file_path: filePath, output_path: outputPath, ...options }),
  });
}

export async function mediaWorkerThumbnail(filePath, outputPath, options = {}) {
  return thumbnail(filePath, outputPath, options);
}

/**
 * Encode de vídeo (pipeline completo)
 * Input: diretório com assets (imagens, narração, legendas)
 * Output: MP4 vertical
 */
export async function encode(input) {
  return request("/encode", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function mediaWorkerEncode(input) {
  return encode(input);
}

/**
 * Concatenação de vídeos
 */
export async function concat(videoPaths, outputPath) {
  return request("/concat", {
    method: "POST",
    body: JSON.stringify({ video_paths: videoPaths, output_path: outputPath }),
  });
}

export async function mediaWorkerConcat(videoPaths, outputPath) {
  return concat(videoPaths, outputPath);
}

/**
 * Aplicar legendas (burn-in)
 */
export async function burnSubtitles(videoPath, srtPath, outputPath) {
  return request("/burn-subtitles", {
    method: "POST",
    body: JSON.stringify({ video_path: videoPath, srt_path: srtPath, output_path: outputPath }),
  });
}

export async function mediaWorkerBurnSubtitles(videoPath, srtPath, outputPath) {
  return burnSubtitles(videoPath, srtPath, outputPath);
}

export default {
  health,
  probe,
  extractAudio,
  thumbnail,
  encode,
  concat,
  burnSubtitles,
};
