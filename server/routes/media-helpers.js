// Helpers de mídia compartilhados pelas rotas de media/social/openfilm.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento. `trusted` (checagem de origem) é injetado pelo chamador a partir
// do ctx de server/index.js, para não criar import circular com o choke point.
import { createReadStream } from "node:fs";
import { AuthError } from "../auth.js";
import { StudioError } from "../studio.js";
import { VideoError } from "../studio-video.js";
import { SocialError } from "../social.js";

export const studioErr = (e) => (e instanceof StudioError ? new AuthError(e.status, e.code) : e);
export const socialErr = (e) => (e instanceof SocialError ? new AuthError(e.status, e.code) : e);

/** Serve arquivo local com Range (vídeos precisam de seek; o provedor pode pedir ranges). */
export function streamLocalMedia(
  req,
  res,
  file,
  { cacheControl = "private, no-store", trusted } = {},
) {
  const origin = req.headers.origin;
  // Sem CORS o painel em outra porta/origem (dev :8080 → API :7777) não consegue
  // reproduzir imagem/vídeo: o fetch autenticado é bloqueado pelo navegador.
  const cors =
    origin && trusted(origin)
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
          "access-control-expose-headers": "content-range, accept-ranges, content-length",
          vary: "origin",
        }
      : {};
  const size = file.size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = String(req.headers.range || "");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { ...cors, "content-range": `bytes */${size}` });
      res.end();
      return;
    }
    if (match[1] === "") start = Math.max(0, size - Number(match[2] || 0));
    else {
      start = Number(match[1]);
      if (match[2]) end = Math.min(size - 1, Number(match[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.writeHead(416, { ...cors, "content-range": `bytes */${size}` });
      res.end();
      return;
    }
    status = 206;
  }
  const isDownload =
    req.url && (req.url.includes("download=1") || req.url.includes("download=true"));
  const disposition = isDownload
    ? {
        "content-disposition": `attachment; filename="${encodeURIComponent(file.name || "asset")}"`,
      }
    : {};
  res.writeHead(status, {
    ...cors,
    ...disposition,
    "content-type": file.mime || "application/octet-stream",
    "content-length": String(end - start + 1),
    "accept-ranges": "bytes",
    ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  createReadStream(file.path, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
}

export const videoErr = (e) => (e instanceof VideoError ? new AuthError(e.status, e.code) : e);
