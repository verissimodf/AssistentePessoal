// Publicação social com D9: a ferramenta apenas ENFILEIRA aprovação humana; o efeito
// externo (upload no YouTube / container+publish no Instagram) só acontece em
// resolveApproval, revalidando conexão, ownership e impressão digital do conteúdo.
// Nenhum token sai deste módulo; erros do provedor são normalizados em códigos.
import { createHash, createHmac } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { db, now, uid, audit } from "./db.js";
import { assignNew, ownerOf } from "./ownership.js";
import { deriveKey } from "./secret-crypto.js";
import {
  oauthConfig,
  getOAuthAccessToken,
  listOAuthConnections,
  markOAuthReconnect,
} from "./oauth.js";
import { tutorialSourceFile } from "./tutorials.js";
import { studioAssetFile } from "./studio.js";

const API = {
  youtube: "https://www.googleapis.com/youtube/v3",
  youtubeUpload: "https://www.googleapis.com/upload/youtube/v3/videos",
  instagram: "https://graph.instagram.com/v23.0",
};
const PROVIDERS = ["youtube", "instagram"];
const MEDIA_ROOT = String(process.env.SOCIAL_PUBLIC_MEDIA_BASE_URL || "").replace(/\/$/, "");
const YOUTUBE_PRIVACY = ["private", "unlisted", "public"].includes(
  process.env.SOCIAL_YOUTUBE_PRIVACY,
)
  ? process.env.SOCIAL_YOUTUBE_PRIVACY
  : "private";
const PUBLISH_TIMEOUT_MS = (() => {
  const n = Number(process.env.SOCIAL_PUBLISH_TIMEOUT_MS || 180_000);
  return Number.isFinite(n) && n >= 10_000 ? Math.min(n, 900_000) : 180_000;
})();
const MEDIA_TTL_SECONDS = 900;
const MAX_FILE_BYTES = (() => {
  const n = Number(process.env.SOCIAL_MAX_UPLOAD_BYTES || 512_000_000);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 2_000_000_000) : 512_000_000;
})();

export class SocialError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

const hash = (value) => createHash("sha256").update(value).digest("hex");
const parseJson = (raw, fallback) => {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const rowToPost = (row) =>
  row
    ? {
        id: row.id,
        provider: row.provider,
        format: row.format,
        title: row.title,
        description: row.description,
        tags: parseJson(row.tags_json, []),
        sourceKind: row.source_kind,
        sourceId: row.source_id,
        status: row.status,
        approvalId: row.approval_id || null,
        externalId: row.external_id || null,
        externalUrl: row.external_url || null,
        error: row.error || null,
        metrics: parseJson(row.metrics_json, {}),
        publishedAt: row.published_at || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null;

export function listSocialCatalog(adminId, env = process.env) {
  const connections = listOAuthConnections(adminId);
  return PROVIDERS.map((provider) => {
    let configured = true;
    try {
      oauthConfig(provider, env);
    } catch {
      configured = false;
    }
    const conn = connections.find((c) => c.provider === provider);
    return {
      provider,
      configured,
      connected: conn?.status === "connected",
      reconnectRequired: conn?.status === "reconnect",
      label: conn?.label || null,
      scopes: conn?.scopes || [],
      publishRequiresPublicMedia: provider === "instagram",
      publicMediaConfigured: !!MEDIA_ROOT,
      privacy: provider === "youtube" ? YOUTUBE_PRIVACY : null,
      formats: provider === "youtube" ? ["video"] : ["reel", "image"],
      sources: provider === "youtube" ? ["tutorial"] : ["tutorial", "studio_asset"],
    };
  });
}

export function listSocialPosts(adminId, { limit = 50 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return db
    .prepare(
      `SELECT p.* FROM social_posts p JOIN ownership o
       ON o.resource_type='social_post' AND o.resource_id=p.id AND o.owner_admin_id=?
       ORDER BY p.created_at DESC LIMIT ?`,
    )
    .all(adminId, n)
    .map(rowToPost);
}

export function getSocialPost(adminId, id) {
  const row = db.prepare("SELECT * FROM social_posts WHERE id = ?").get(String(id));
  if (!row || ownerOf("social_post", row.id) !== adminId) return null;
  return rowToPost(row);
}

const cleanText = (value, max) =>
  String(value ?? "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, max);

function validateSource(adminId, provider, format, sourceKind, sourceId) {
  if (sourceKind === "tutorial" && !["youtube", "instagram"].includes(provider))
    throw new SocialError(400, "source_invalid");
  if (provider === "youtube" && sourceKind !== "tutorial")
    throw new SocialError(400, "youtube_requires_tutorial_video");
  if (provider === "instagram" && !["tutorial", "studio_asset"].includes(sourceKind))
    throw new SocialError(400, "instagram_source_invalid");
  if (format === "image" && sourceKind !== "studio_asset")
    throw new SocialError(400, "image_requires_studio_asset");
  if (format === "reel" && sourceKind !== "tutorial")
    throw new SocialError(400, "reel_requires_tutorial_video");
  const file =
    sourceKind === "tutorial"
      ? tutorialSourceFile(adminId, sourceId)
      : studioAssetFile(adminId, sourceId);
  if (!file) throw new SocialError(404, "source_not_found");
  return file;
}

export function createSocialPost(adminId, input = {}) {
  if (!adminId) throw new SocialError(403, "admin_session_required");
  const provider = String(input.provider ?? "");
  if (!PROVIDERS.includes(provider)) throw new SocialError(400, "provider_invalid");
  const format = String(input.format ?? (provider === "youtube" ? "video" : "reel"));
  if (!["video", "reel", "image"].includes(format)) throw new SocialError(400, "format_invalid");
  const title = cleanText(input.title, 100);
  const description = cleanText(input.description, 5000);
  if (provider === "youtube" && !title) throw new SocialError(400, "title_required");
  if (provider === "instagram" && description.length > 2200)
    throw new SocialError(400, "caption_too_long");
  const tags = Array.isArray(input.tags)
    ? input.tags
        .map((t) => cleanText(t, 60))
        .filter(Boolean)
        .slice(0, 15)
    : [];
  const sourceKind = String(input.sourceKind ?? input.source_kind ?? "");
  const sourceId = String(input.sourceId ?? input.source_id ?? "");
  if (!sourceId) throw new SocialError(400, "source_required");
  validateSource(adminId, provider, format, sourceKind, sourceId);
  const id = uid();
  const at = now();
  db.prepare(
    `INSERT INTO social_posts(id,owner_admin_id,provider,format,title,description,tags_json,source_kind,source_id,status,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?, 'draft', ?,?)`,
  ).run(
    id,
    adminId,
    provider,
    format,
    title,
    description,
    JSON.stringify(tags),
    sourceKind,
    sourceId,
    at,
    at,
  );
  assignNew("social_post", id, adminId);
  audit("social.post_created", { admin: adminId, post: id, provider, sourceKind });
  return getSocialPost(adminId, id);
}

export function updateSocialPost(adminId, id, input = {}) {
  const post = getSocialPost(adminId, id);
  if (!post) return null;
  if (!["draft", "failed"].includes(post.status)) throw new SocialError(409, "post_not_editable");
  const title = input.title === undefined ? post.title : cleanText(input.title, 100);
  const description =
    input.description === undefined ? post.description : cleanText(input.description, 5000);
  if (post.provider === "youtube" && !title) throw new SocialError(400, "title_required");
  if (post.provider === "instagram" && description.length > 2200)
    throw new SocialError(400, "caption_too_long");
  const tags =
    input.tags === undefined
      ? post.tags
      : (Array.isArray(input.tags) ? input.tags : [])
          .map((t) => cleanText(t, 60))
          .filter(Boolean)
          .slice(0, 15);
  db.prepare(
    "UPDATE social_posts SET title=?,description=?,tags_json=?,updated_at=? WHERE id=?",
  ).run(title, description, JSON.stringify(tags), now(), post.id);
  return getSocialPost(adminId, post.id);
}

export function deleteSocialPost(adminId, id) {
  const post = getSocialPost(adminId, id);
  if (!post) return false;
  if (["published", "publishing", "pending_approval"].includes(post.status))
    throw new SocialError(409, "post_not_deletable");
  db.prepare("DELETE FROM social_posts WHERE id=?").run(post.id);
  db.prepare("DELETE FROM ownership WHERE resource_type='social_post' AND resource_id=?").run(
    post.id,
  );
  audit("social.post_deleted", { admin: adminId, post: post.id, provider: post.provider });
  return true;
}

/** Resolve o arquivo de origem e prova que ele ainda é o mesmo aprovado. */
export function socialSourceForPost(adminId, post) {
  if (post.sourceKind === "tutorial") {
    const file = tutorialSourceFile(adminId, post.sourceId);
    return file ? { ...file, mime: "video/mp4" } : null;
  }
  if (post.sourceKind === "studio_asset") return studioAssetFile(adminId, post.sourceId);
  return null;
}

export function socialFingerprint(adminId, post) {
  const file = socialSourceForPost(adminId, post);
  if (!file) throw new SocialError(404, "source_not_found");
  return hash(
    JSON.stringify({
      provider: post.provider,
      format: post.format,
      title: post.title,
      description: post.description,
      tags: post.tags,
      source: [post.sourceKind, post.sourceId, file.size, hash(readFileSync(file.path))],
    }),
  );
}

/** Marca o post como aguardando aprovação humana (D9) e devolve o id da aprovação. */
export function markPostPending(adminId, id, approvalId, fingerprint) {
  db.prepare(
    "UPDATE social_posts SET status='pending_approval',approval_id=?,error=NULL,updated_at=? WHERE id=?",
  ).run(approvalId, now(), id);
  audit("social.post_pending_approval", {
    admin: adminId,
    post: id,
    approval: approvalId,
    fingerprint,
  });
}

export function cancelPendingPost(adminId, id, approvalId) {
  const row = db.prepare("SELECT * FROM social_posts WHERE id=?").get(String(id));
  if (!row || ownerOf("social_post", row.id) !== adminId) return false;
  if (row.status !== "pending_approval" || row.approval_id !== approvalId) return false;
  db.prepare("UPDATE social_posts SET status='draft',approval_id=NULL,updated_at=? WHERE id=?").run(
    now(),
    row.id,
  );
  return true;
}

// ---------------------------------------------------------------------------
// URL pública efêmera (Instagram exige que o provedor baixe o vídeo/imagem).
// O token é HMAC do master key local: sem estado, expira em 15 min e vale só
// para um post — nunca abre o diretório de dados.
// ---------------------------------------------------------------------------
const mediaKey = () => deriveKey("social-media-url-v1");

export function signSocialMediaPath(postId, { ttlSeconds = MEDIA_TTL_SECONDS } = {}) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${postId}.${exp}`;
  const sig = createHmac("sha256", mediaKey()).update(payload).digest("base64url");
  return `${postId}.${exp}.${sig}`;
}

export function publicMediaUrl(postId, { ttlSeconds = MEDIA_TTL_SECONDS } = {}) {
  if (!MEDIA_ROOT) return null;
  return `${MEDIA_ROOT}/api/social/media/${signSocialMediaPath(postId, { ttlSeconds })}`;
}

/** Valida o token público e devolve o post (sem sessão). */
export function verifySocialMediaToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [postId, expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!postId || !Number.isInteger(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  if (exp > Math.floor(Date.now() / 1000) + 3600) return null;
  const expected = createHmac("sha256", mediaKey()).update(`${postId}.${exp}`).digest("base64url");
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i += 1) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  const row = db.prepare("SELECT * FROM social_posts WHERE id=?").get(postId);
  if (!row) return null;
  if (!["pending_approval", "approved", "publishing"].includes(row.status)) return null;
  const post = rowToPost(row);
  const file = socialSourceForPost(row.owner_admin_id, post);
  return file ? { post, file } : null;
}

// ---------------------------------------------------------------------------
// Provedores
// ---------------------------------------------------------------------------
const providerJson = async (url, init = {}, { timeout = PUBLISH_TIMEOUT_MS } = {}) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  const text = await r.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  return { ok: r.ok, status: r.status, headers: r.headers, body };
};

const accessToken = async (adminId, provider) => {
  try {
    return await getOAuthAccessToken(adminId, provider);
  } catch (e) {
    throw new SocialError(e?.status === 404 ? 409 : 502, e?.code || "oauth_error");
  }
};

async function uploadYouTube(adminId, post, file) {
  const token = await accessToken(adminId, "youtube");
  const bytes = statSync(file.path).size;
  if (bytes > MAX_FILE_BYTES) throw new SocialError(413, "source_too_large");
  const metadata = {
    snippet: {
      title: post.title,
      description: post.description,
      ...(post.tags.length ? { tags: post.tags } : {}),
      categoryId: "22",
    },
    status: { privacyStatus: YOUTUBE_PRIVACY, selfDeclaredMadeForKids: false },
  };
  const init = await providerJson(`${API.youtubeUpload}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": "video/mp4",
      "x-upload-content-length": String(bytes),
    },
    body: JSON.stringify(metadata),
  });
  if (!init.ok || !init.headers.get("location"))
    throw new SocialError(init.status === 401 ? 401 : 502, "youtube_upload_init_failed");
  const upload = await providerJson(init.headers.get("location"), {
    method: "PUT",
    headers: { "content-type": "video/mp4", "content-length": String(bytes) },
    body: readFileSync(file.path),
  });
  if (!upload.ok || !upload.body.id)
    throw new SocialError(upload.status === 401 ? 401 : 502, "youtube_upload_failed");
  return {
    externalId: String(upload.body.id),
    externalUrl: `https://youtu.be/${encodeURIComponent(upload.body.id)}`,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function uploadInstagram(adminId, post, file) {
  if (!MEDIA_ROOT) throw new SocialError(409, "public_media_base_url_missing");
  const token = await accessToken(adminId, "instagram");
  const conn = db
    .prepare(
      `SELECT c.provider_user_id AS userId FROM oauth_connections c JOIN ownership o
       ON o.resource_type='integration_connection' AND o.resource_id=c.id AND o.owner_admin_id=?
       WHERE c.provider='instagram' LIMIT 1`,
    )
    .get(adminId);
  if (!conn?.userId) throw new SocialError(404, "instagram_account_missing");
  const mediaUrl = publicMediaUrl(post.id);
  if (!mediaUrl) throw new SocialError(409, "public_media_base_url_missing");
  const isVideo = post.format === "reel";
  const params = new URLSearchParams({
    ...(isVideo
      ? { media_type: "REELS", video_url: mediaUrl, share_to_feed: "true" }
      : { image_url: mediaUrl }),
    caption: post.description,
    access_token: token,
  });
  const created = await providerJson(`${API.instagram}/${conn.userId}/media`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: params,
  });
  if (!created.ok || !created.body.id)
    throw new SocialError(created.status === 401 ? 401 : 502, "instagram_container_failed");
  const creationId = String(created.body.id);
  // O processamento do Reel é assíncrono: consultamos até 20× (5s) antes de publicar.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await providerJson(
      `${API.instagram}/${creationId}?fields=status_code&access_token=${encodeURIComponent(token)}`,
      {},
    );
    const code = status.body?.status_code;
    if (code === "FINISHED") break;
    if (code === "ERROR" || code === "EXPIRED" || code === "PUBLISHED")
      throw new SocialError(502, "instagram_processing_failed");
    if (attempt === 19) throw new SocialError(504, "instagram_processing_timeout");
    await sleep(5000);
  }
  const published = await providerJson(`${API.instagram}/${conn.userId}/media_publish`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ creation_id: creationId, access_token: token }),
  });
  if (!published.ok || !published.body.id)
    throw new SocialError(published.status === 401 ? 401 : 502, "instagram_publish_failed");
  const mediaId = String(published.body.id);
  let permalink = null;
  try {
    const info = await providerJson(
      `${API.instagram}/${mediaId}?fields=permalink&access_token=${encodeURIComponent(token)}`,
      {},
      { timeout: 15_000 },
    );
    permalink = info.body?.permalink || null;
  } catch {
    /* permalink é cosmético; a publicação já aconteceu */
  }
  return {
    externalId: mediaId,
    externalUrl: permalink || `https://www.instagram.com/`,
  };
}

/**
 * Executa a publicação APÓS aprovação humana. Revalida conexão e impressão digital;
 * nunca aceita conteúdo alterado desde o pedido de aprovação.
 */
export async function publishSocialPost(adminId, { postId, fingerprint } = {}) {
  const post = getSocialPost(adminId, postId);
  if (!post) throw new SocialError(404, "post_not_found");
  if (!["pending_approval", "approved"].includes(post.status))
    throw new SocialError(409, "post_not_publishable");
  let current;
  try {
    current = socialFingerprint(adminId, post);
  } catch (e) {
    db.prepare("UPDATE social_posts SET status='failed',error=?,updated_at=? WHERE id=?").run(
      e.code || "source_invalid",
      now(),
      post.id,
    );
    throw e;
  }
  if (current !== fingerprint) throw new SocialError(409, "post_changed_since_approval");
  const conn = db
    .prepare(
      `SELECT c.status FROM oauth_connections c JOIN ownership o
       ON o.resource_type='integration_connection' AND o.resource_id=c.id AND o.owner_admin_id=?
       WHERE c.provider=? LIMIT 1`,
    )
    .get(adminId, post.provider);
  if (!conn || conn.status !== "connected") throw new SocialError(409, "oauth_reconnect_required");
  const file = socialSourceForPost(adminId, post);
  if (!file) throw new SocialError(404, "source_not_found");
  if (statSync(file.path).size > MAX_FILE_BYTES) throw new SocialError(413, "source_too_large");
  db.prepare("UPDATE social_posts SET status='publishing',updated_at=? WHERE id=?").run(
    now(),
    post.id,
  );
  audit("social.publish_started", { admin: adminId, post: post.id, provider: post.provider });
  try {
    const result =
      post.provider === "youtube"
        ? await uploadYouTube(adminId, post, file)
        : await uploadInstagram(adminId, post, file);
    const at = now();
    db.prepare(
      `UPDATE social_posts SET status='published',external_id=?,external_url=?,published_at=?,updated_at=?,error=NULL WHERE id=?`,
    ).run(result.externalId, result.externalUrl, at, at, post.id);
    audit("social.published", {
      admin: adminId,
      post: post.id,
      provider: post.provider,
      externalId: result.externalId,
    });
    return { ...result, provider: post.provider };
  } catch (e) {
    if (e instanceof SocialError && e.status === 401) markOAuthReconnect(adminId, post.provider);
    const code = e instanceof SocialError ? e.code : "publish_failed";
    db.prepare("UPDATE social_posts SET status='failed',error=?,updated_at=? WHERE id=?").run(
      code,
      now(),
      post.id,
    );
    audit("social.publish_failed", {
      admin: adminId,
      post: post.id,
      provider: post.provider,
      code,
    });
    throw e instanceof SocialError ? e : new SocialError(502, code);
  }
}

/** Métricas oficiais (somente leitura). Falha fechada quando o provedor não responde. */
export async function refreshSocialMetrics(adminId, id) {
  const post = getSocialPost(adminId, id);
  if (!post) throw new SocialError(404, "post_not_found");
  if (post.status !== "published" || !post.externalId)
    throw new SocialError(409, "post_not_published");
  const token = await accessToken(adminId, post.provider);
  let metrics;
  if (post.provider === "youtube") {
    const r = await providerJson(
      `${API.youtube}/videos?part=statistics&id=${encodeURIComponent(post.externalId)}`,
      { headers: { authorization: `Bearer ${token}` } },
      { timeout: 20_000 },
    );
    const stats = r.body?.items?.[0]?.statistics;
    if (!r.ok || !stats) throw new SocialError(r.status === 401 ? 401 : 502, "metrics_failed");
    metrics = {
      views: Number(stats.viewCount || 0),
      likes: Number(stats.likeCount || 0),
      comments: Number(stats.commentCount || 0),
      favorites: Number(stats.favoriteCount || 0),
    };
  } else {
    const r = await providerJson(
      `${API.instagram}/${encodeURIComponent(post.externalId)}/insights?metric=views,likes,comments,shares,saved&access_token=${encodeURIComponent(token)}`,
      {},
      { timeout: 20_000 },
    );
    if (!r.ok) throw new SocialError(r.status === 401 ? 401 : 502, "metrics_failed");
    metrics = {};
    for (const item of r.body?.data || []) {
      const value = item.total_value?.value ?? item.values?.[0]?.value;
      if (item.name && value !== undefined) metrics[item.name] = Number(value) || 0;
    }
  }
  const payload = { ...metrics, fetchedAt: now() };
  db.prepare("UPDATE social_posts SET metrics_json=?,updated_at=? WHERE id=?").run(
    JSON.stringify(payload),
    now(),
    post.id,
  );
  audit("social.metrics", { admin: adminId, post: post.id, provider: post.provider });
  return payload;
}
