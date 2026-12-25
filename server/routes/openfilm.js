// Rotas de OpenFilm: projetos, render, exports.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { streamLocalMedia } from "./media-helpers.js";

export function registerOpenfilmRoutes(route, ctx) {
  const { me, trusted } = ctx;
  // ---------------------------------------------------------------------------
  // OpenFilm: projetos de filme locais (film.html). Ownership `openfilm_project` —
  // 404 para alheio. A mídia renderizada (exports/) é a ÚNICA coisa servida,
  // com Range e content-type fixado pela whitelist — nunca .html/.js/.json do
  // projeto (decisão do review: film.html/cenas são código, não mídia).
  // Nenhuma rota nova na lista pública.
  // ---------------------------------------------------------------------------
  route("POST", "/api/openfilm/projects", "media:generate", async ({ principal }) => {
    const { createProject } = await import("../openfilm.js");
    return createProject(principal);
  });

  route("GET", "/api/openfilm/projects", "media:read", async ({ principal }) => {
    const { listProjects } = await import("../openfilm.js");
    return { projects: listProjects(me(principal)) };
  });

  route("GET", "/api/openfilm/projects/:id", "media:read", async ({ params, principal }) => {
    const { getProject } = await import("../openfilm.js");
    return getProject(me(principal), String(params.id || ""));
  });

  route(
    "POST",
    "/api/openfilm/projects/:id/render",
    "media:generate",
    async ({ params, principal }) => {
      const { requestRender } = await import("../openfilm.js");
      return requestRender(principal, String(params.id || ""));
    },
  );

  route(
    "GET",
    "/api/openfilm/projects/:id/exports",
    "media:read",
    async ({ params, principal }) => {
      const { listExports } = await import("../openfilm.js");
      return { exports: listExports(me(principal), String(params.id || "")) };
    },
  );

  route(
    "GET",
    "/api/openfilm/projects/:id/exports/:file",
    "media:read",
    async ({ params, principal, req, res }) => {
      const { exportPath } = await import("../openfilm.js");
      streamLocalMedia(
        req,
        res,
        exportPath(me(principal), String(params.id || ""), String(params.file || "")),
        { trusted },
      );
      return { __stream: true };
    },
  );
}
