// Rotas de publicação social com D9 e mídia pública por token.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import {
  createSocialPost,
  deleteSocialPost,
  getSocialPost,
  listSocialCatalog,
  listSocialPosts,
  refreshSocialMetrics,
  updateSocialPost,
  verifySocialMediaToken,
} from "../social.js";
import { callTool } from "../tools.js";
import { socialErr, streamLocalMedia } from "./media-helpers.js";

export function registerSocialRoutes(route, ctx) {
  const { me, notFound, trusted } = ctx;
  route("GET", "/api/social/catalog", "media:read", ({ principal }) => ({
    providers: listSocialCatalog(me(principal)),
  }));
  route("GET", "/api/social/posts", "media:read", ({ principal }) => ({
    posts: listSocialPosts(me(principal)),
  }));
  route("POST", "/api/social/posts", "media:generate", ({ principal, body }) => {
    try {
      return { post: createSocialPost(me(principal), body || {}) };
    } catch (e) {
      throw socialErr(e);
    }
  });
  route("GET", "/api/social/posts/:id", "media:read", ({ params, principal }) => {
    const post = getSocialPost(me(principal), params.id);
    if (!post) notFound();
    return { post };
  });
  route("POST", "/api/social/posts/:id/update", "media:generate", ({ params, principal, body }) => {
    try {
      const post = updateSocialPost(me(principal), params.id, body || {});
      if (!post) notFound();
      return { post };
    } catch (e) {
      throw socialErr(e);
    }
  });
  route("DELETE", "/api/social/posts/:id", "media:generate", ({ params, principal }) => {
    try {
      if (!deleteSocialPost(me(principal), params.id)) notFound();
      return { ok: true };
    } catch (e) {
      throw socialErr(e);
    }
  });
  // Só ENFILEIRA aprovação humana: o executor comum (callTool) aplica escopo e D9.
  route("POST", "/api/social/posts/:id/publish", "media:publish", async ({ params, principal }) => {
    const message = await callTool(
      "social_publish",
      { post_id: params.id },
      { principal, autonomy: "confirm", pending: [] },
    );
    return { message };
  });
  route("POST", "/api/social/posts/:id/metrics", "media:read", async ({ params, principal }) => {
    try {
      return { metrics: await refreshSocialMetrics(me(principal), params.id) };
    } catch (e) {
      throw socialErr(e);
    }
  });
  // URL pública efêmera e assinada (o Instagram precisa baixar a mídia). O token é a
  // autenticação: HMAC do master key local, validade de 15 min e um único post.
  route("GET", "/api/social/media/:token", "public", ({ params, req, res }) => {
    const verified = verifySocialMediaToken(params.token);
    if (!verified) notFound();
    streamLocalMedia(req, res, verified.file, { cacheControl: "no-store", trusted });
    return { __stream: true };
  });
}
