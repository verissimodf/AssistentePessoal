// OpenFilm — projetos de filme locais (protocolo 0.1) sob DATA_DIR/films/<uuid>/.
// Regras (docs/OPENFILM-INTEGRACAO.md §5.2, decisão do review):
//  - ownership `openfilm_project` (uma linha por filme) — 404 para alheio, nunca 403.
//  - film.html/scenes são CÓDIGO do projeto: jamais servidos pela API (só mídia
//    renderizada em exports/ atravessa a rota autenticada).
//  - Render é fail-closed: sem media-worker configurado, `render_disabled` — sem
//    fallback local (nenhum executável/host de render na API).
import { DATA_DIR, db, now, audit, uid } from "./db.js";
import { assignNew, owns } from "./ownership.js";
import { mkdirSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve, sep, extname } from "node:path";

export class OpenFilmError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const filmsRoot = () => join(DATA_DIR, "films");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE = "openfilm_project";
/** Whitelist de extensão da mídia de saída (decisão do review: NUNCA .html/.js/.json). */
const EXPORT_EXT = new Set([".mp4", ".wav", ".png", ".jpg", ".vtt"]);
const EXPORT_MIME = {
  ".mp4": "video/mp4",
  ".wav": "audio/wav",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".vtt": "text/vtt",
};

const adminIdOf = (principal) => {
  const adminId = principal?.adminId;
  if (!adminId) throw new OpenFilmError(403, "admin_session_required");
  return adminId;
};

const projectDir = (id) => join(filmsRoot(), id);
const exportsDir = (id) => join(projectDir(id), "exports");

// ---------- worker de render (mesmo contrato de server/studio-video.js:846-861) ----------
// Lido por chamada (não no import) para o teste poder apontar um worker falso e para
// desabilitar o render sem reiniciar. Sem credencial completa → null → fail-closed.
export const mediaWorkerConfig = () => {
  const raw = String(process.env.MEDIA_WORKER_URL || "").trim();
  let url = "";
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" && !u.username && !u.password) url = u.origin;
    } catch {
      /* URL inválida = sem worker (fail-closed) */
    }
  }
  const token = String(process.env.MEDIA_WORKER_TOKEN || "");
  return url && token ? { url, token } : null;
};

const RENDER_TIMEOUT_MS = 30_000; // a rota só enfileira; o render é assíncrono no worker

// ---------- scaffold (esqueleto estilo PoC: uma cena, SPEC §1/§2) ----------
const STAGE_W = 1280;
const STAGE_H = 720;
const SCENE_ID = "scene-1";
const SCENE_SECONDS = 5;

const scaffoldFilmHtml = () =>
  `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${STAGE_W}, height=${STAGE_H}">
<style>
  html, body { margin: 0; background: #000; }
</style>
</head>
<body>
<section>
  <iframe id="${SCENE_ID}" src="scenes/${SCENE_ID}.html#t=0,${SCENE_SECONDS.toFixed(3)}" at="0.000"></iframe>
</section>
</body>
</html>
`;

const scaffoldSceneHtml = (id) =>
  `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; background: #101014; overflow: hidden; }
  #stage { display: block; }
</style>
</head>
<body>
<canvas id="stage" width="${STAGE_W}" height="${STAGE_H}"></canvas>
<script>
  // Cena OpenFilm: frame(t) puro — mesmo t, mesma imagem (SPEC §2/§3).
  const W = ${STAGE_W}, H = ${STAGE_H}, DURATION = ${SCENE_SECONDS.toFixed(3)};
  const c = document.getElementById("stage");
  const ctx = c.getContext("2d");
  window.film = {
    width: W,
    height: H,
    duration: DURATION,
    frame(t) {
      const p = Math.min(1, Math.max(0, t / DURATION));
      ctx.fillStyle = "#101014";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#e8e8f0";
      ctx.font = "64px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("OpenFilm", W / 2, H / 2 - 40);
      ctx.fillRect(W * 0.1, H * 0.7, (W * 0.8) * p, 8);
    },
  };
</script>
</body>
</html>
`;

// ---------- API ----------
export function createProject(principal) {
  const adminId = adminIdOf(principal);
  const id = uid();
  const dir = projectDir(id);
  mkdirSync(join(dir, "scenes"), { recursive: true });
  mkdirSync(join(dir, "assets"), { recursive: true });
  mkdirSync(join(dir, "exports"), { recursive: true });
  writeFileSync(join(dir, "film.html"), scaffoldFilmHtml(), { encoding: "utf8", mode: 0o600 });
  writeFileSync(join(dir, "scenes", `${SCENE_ID}.html`), scaffoldSceneHtml(SCENE_ID), {
    encoding: "utf8",
    mode: 0o600,
  });
  assignNew(TYPE, id, adminId);
  audit("openfilm.project_created", { admin: adminId, id });
  return { id, film: "film.html", scene: `${SCENE_ID}.html` };
}

const requireOwned = (adminId, id) => {
  if (typeof id !== "string" || !UUID_RE.test(id) || !owns(adminId, TYPE, id))
    throw new OpenFilmError(404, "not_found");
};

export function listProjects(adminId) {
  if (!adminId) throw new OpenFilmError(403, "admin_session_required");
  const rows = db
    .prepare(
      "SELECT resource_id, assigned_at FROM ownership WHERE resource_type = ? AND owner_admin_id = ? ORDER BY assigned_at DESC",
    )
    .all(TYPE, adminId);
  return rows.map(({ resource_id, assigned_at }) => ({
    id: resource_id,
    createdAt: assigned_at,
    exports: existsSync(exportsDir(resource_id)) ? safeExports(resource_id) : [],
  }));
}

function safeExports(id) {
  return readdirSync(exportsDir(id))
    .filter((name) => EXPORT_EXT.has(extname(name).toLowerCase()))
    .map((name) => {
      const st = statSync(join(exportsDir(id), name));
      return {
        name,
        mime: EXPORT_MIME[extname(name).toLowerCase()],
        size: st.size,
        updatedAt: st.mtime.toISOString(),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getProject(adminId, id) {
  requireOwned(adminId, id);
  const dir = projectDir(id);
  if (!existsSync(join(dir, "film.html"))) throw new OpenFilmError(404, "not_found");
  return {
    id,
    createdAt:
      db
        .prepare("SELECT assigned_at FROM ownership WHERE resource_type = ? AND resource_id = ?")
        .get(TYPE, id)?.assigned_at ?? null,
    files: {
      film: "film.html",
      scenes: existsSync(join(dir, "scenes")) ? readdirSync(join(dir, "scenes")) : [],
      exports: safeExports(id),
    },
  };
}

export async function requestRender(principal, id) {
  const adminId = adminIdOf(principal);
  requireOwned(adminId, id);
  const worker = mediaWorkerConfig();
  if (!worker) throw new OpenFilmError(503, "render_disabled"); // fail-closed, sem fallback local
  let response;
  try {
    response = await fetch(`${worker.url}/render`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-media-token": worker.token },
      body: JSON.stringify({ project: id }),
      signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
    });
  } catch {
    throw new OpenFilmError(503, "render_unavailable");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new OpenFilmError(response.status === 422 ? 422 : 502, body?.error || "render_failed");
  }
  // Sem segredos no log (nunca o token); o worker é infraestrutura confiável, o id é local.
  audit("openfilm.render_requested", { admin: adminId, id });
  return { status: "rendering", id };
}

export function listExports(adminId, id) {
  requireOwned(adminId, id);
  if (!existsSync(exportsDir(id))) return [];
  return safeExports(id);
}

/**
 * Caminho da mídia de saída para streaming. Confina em exports/, recusa nome com
 * separador/`..` e só aceita a whitelist de extensão (nunca .html/.js/.json).
 */
export function exportPath(adminId, id, file) {
  requireOwned(adminId, id);
  const name = String(file || "");
  if (
    !name ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("..") ||
    name !== name.trim()
  )
    throw new OpenFilmError(400, "invalid_file_name");
  const ext = extname(name).toLowerCase();
  if (!EXPORT_EXT.has(ext)) throw new OpenFilmError(400, "file_type_not_allowed");
  const root = resolve(exportsDir(id));
  const full = resolve(root, name);
  if (full !== root && !full.startsWith(root + sep))
    throw new OpenFilmError(400, "invalid_file_name");
  if (!existsSync(full)) throw new OpenFilmError(404, "not_found");
  const st = statSync(full);
  if (!st.isFile()) throw new OpenFilmError(404, "not_found");
  return { name, path: full, mime: EXPORT_MIME[ext], size: st.size };
}
