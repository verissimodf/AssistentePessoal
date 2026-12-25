// Rotas do cliente MCP governado (Fase 1, item 1.8 — Pacote G).
// TODAS "session" (admin humano verificado): registrar servidor stdio é
// confiar em código local, classificar ferramenta é decisão de governança —
// nenhum token de serviço faz isso. Segredos nunca voltam pela API.
import { AuthError } from "../auth.js";
import {
  McpClientError,
  registerMcpServer,
  listMcpServers,
  getMcpServer,
  setMcpServerEnabled,
  deleteMcpServer,
  discoverMcpServer,
  classifyMcpTool,
  quarantineMcpTool,
  listMcpCalls,
} from "../mcp-client.js";

export function registerMcpClientRoutes(route, ctx) {
  const { me, notFound, numParam } = ctx;
  const wrap = (fn) => async (req) => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof McpClientError) {
        const status =
          e.code === "mcp_server_limit" || e.code === "mcp_concurrency_limit"
            ? 429
            : e.code === "mcp_server_exists"
              ? 409
              : e.code.startsWith("mcp_") && /(invalid|unsupported|owner_required)/.test(e.code)
                ? 400
                : 502;
        throw new AuthError(status, e.code);
      }
      throw e;
    }
  };

  route(
    "GET",
    "/api/mcp/servers",
    "session",
    wrap(({ principal }) => listMcpServers(me(principal))),
  );
  route(
    "POST",
    "/api/mcp/servers",
    "session",
    wrap(({ body, principal }) => registerMcpServer(me(principal), body || {})),
  );
  route(
    "GET",
    "/api/mcp/servers/:id",
    "session",
    wrap(({ params, principal }) => {
      const s = getMcpServer(me(principal), params.id);
      if (!s) notFound();
      return s;
    }),
  );
  route(
    "POST",
    "/api/mcp/servers/:id/discover",
    "session",
    wrap(async ({ params, principal }) => {
      const s = await discoverMcpServer(me(principal), params.id);
      if (!s) notFound();
      return s;
    }),
  );
  route(
    "POST",
    "/api/mcp/servers/:id/enable",
    "session",
    wrap(({ params, principal }) => {
      const s = setMcpServerEnabled(me(principal), params.id, true);
      if (!s) notFound();
      return s;
    }),
  );
  route(
    "POST",
    "/api/mcp/servers/:id/disable",
    "session",
    wrap(({ params, principal }) => {
      const s = setMcpServerEnabled(me(principal), params.id, false);
      if (!s) notFound();
      return s;
    }),
  );
  route(
    "DELETE",
    "/api/mcp/servers/:id",
    "session",
    wrap(({ params, principal }) => {
      if (!deleteMcpServer(me(principal), params.id)) notFound();
      return { ok: true };
    }),
  );
  route(
    "POST",
    "/api/mcp/tools/:id/classify",
    "session",
    wrap(({ params, body, principal }) => {
      const t = classifyMcpTool(me(principal), params.id, {
        scope: body?.scope,
        requiresApproval: body?.requiresApproval === true,
      });
      if (!t) notFound();
      return t;
    }),
  );
  route(
    "POST",
    "/api/mcp/tools/:id/quarantine",
    "session",
    wrap(({ params, principal }) => {
      const t = quarantineMcpTool(me(principal), params.id);
      if (!t) notFound();
      return t;
    }),
  );
  route(
    "GET",
    "/api/mcp/calls",
    "session",
    wrap(({ query, principal }) =>
      listMcpCalls(me(principal), numParam(query.get("limit")) ?? 100),
    ),
  );
}
