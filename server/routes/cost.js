// Rotas de custos: resumo, conversa, run, série temporal, provedores.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).

export function registerCostRoutes(route, ctx) {
  const { me } = ctx;
  // ---------- Cost Dashboard API (FinOps) ----------
  // Endpoints para rastreamento de custos de LLM por provedor, conversa e run.
  route("GET", "/api/cost/summary", "audit:read", async ({ query, principal }) => {
    const adminId = me(principal);
    const { db } = await import("../db.js");

    const since =
      query.get("since") || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const until = query.get("until") || new Date().toISOString();
    const provider = query.get("provider");
    const model = query.get("model");

    let where = "admin_id = ? AND created_at >= ? AND created_at <= ?";
    const params = [adminId, since, until];

    if (provider) {
      where += " AND provider = ?";
      params.push(provider);
    }
    if (model) {
      where += " AND model = ?";
      params.push(model);
    }

    const rows = db
      .prepare(
        `
      SELECT
        provider,
        model,
        COUNT(*) as requests,
        SUM(input_tokens) as input_tokens,
        SUM(output_tokens) as output_tokens,
        SUM(total_tokens) as total_tokens,
        SUM(cost_usd) as cost_usd,
        MIN(created_at) as first_request,
        MAX(created_at) as last_request
      FROM cost_entries
      WHERE ${where}
      GROUP BY provider, model
      ORDER BY cost_usd DESC
    `,
      )
      .all(...params);

    const totals = db
      .prepare(
        `
      SELECT
        COUNT(*) as requests,
        SUM(input_tokens) as input_tokens,
        SUM(output_tokens) as output_tokens,
        SUM(total_tokens) as total_tokens,
        SUM(cost_usd) as cost_usd
      FROM cost_entries
      WHERE ${where}
    `,
      )
      .get(...params);

    return { summary: rows, totals };
  });

  route("GET", "/api/cost/by-conversation", "audit:read", async ({ query, principal }) => {
    const adminId = me(principal);
    const { db } = await import("../db.js");

    const since =
      query.get("since") || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const until = query.get("until") || new Date().toISOString();
    const limit = Math.min(Number(query.get("limit")) || 50, 200);
    const offset = Number(query.get("offset")) || 0;

    const rows = db
      .prepare(
        `
      SELECT
        conversation_id,
        COUNT(*) as requests,
        SUM(total_tokens) as total_tokens,
        SUM(cost_usd) as cost_usd,
        MIN(created_at) as first_request,
        MAX(created_at) as last_request
      FROM cost_entries
      WHERE admin_id = ? AND conversation_id IS NOT NULL AND created_at >= ? AND created_at <= ?
      GROUP BY conversation_id
      ORDER BY cost_usd DESC
      LIMIT ? OFFSET ?
    `,
      )
      .all(adminId, since, until, limit, offset);

    const total = db
      .prepare(
        `
      SELECT COUNT(DISTINCT conversation_id) as total
      FROM cost_entries
      WHERE admin_id = ? AND conversation_id IS NOT NULL AND created_at >= ? AND created_at <= ?
    `,
      )
      .get(adminId, since, until);

    return { conversations: rows, total: total.total, limit, offset };
  });

  route("GET", "/api/cost/by-run", "audit:read", async ({ query, principal }) => {
    const adminId = me(principal);
    const { db } = await import("../db.js");

    const since =
      query.get("since") || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const until = query.get("until") || new Date().toISOString();
    const limit = Math.min(Number(query.get("limit")) || 50, 200);
    const offset = Number(query.get("offset")) || 0;

    const rows = db
      .prepare(
        `
      SELECT
        run_id,
        COUNT(*) as requests,
        SUM(total_tokens) as total_tokens,
        SUM(cost_usd) as cost_usd,
        MIN(created_at) as first_request,
        MAX(created_at) as last_request
      FROM cost_entries
      WHERE admin_id = ? AND run_id IS NOT NULL AND created_at >= ? AND created_at <= ?
      GROUP BY run_id
      ORDER BY cost_usd DESC
      LIMIT ? OFFSET ?
    `,
      )
      .all(adminId, since, until, limit, offset);

    const total = db
      .prepare(
        `
      SELECT COUNT(DISTINCT run_id) as total
      FROM cost_entries
      WHERE admin_id = ? AND run_id IS NOT NULL AND created_at >= ? AND created_at <= ?
    `,
      )
      .get(adminId, since, until);

    return { runs: rows, total: total.total, limit, offset };
  });

  route("GET", "/api/cost/timeseries", "audit:read", async ({ query, principal }) => {
    const adminId = me(principal);
    const { db } = await import("../db.js");

    const since =
      query.get("since") || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const until = query.get("until") || new Date().toISOString();
    const granularity = query.get("granularity") || "hour"; // hour, day

    const dateFormat = granularity === "day" ? "%Y-%m-%d" : "%Y-%m-%d %H:00:00";

    const rows = db
      .prepare(
        `
      SELECT
        strftime('${dateFormat}', created_at) as period,
        provider,
        model,
        COUNT(*) as requests,
        SUM(input_tokens) as input_tokens,
        SUM(output_tokens) as output_tokens,
        SUM(total_tokens) as total_tokens,
        SUM(cost_usd) as cost_usd
      FROM cost_entries
      WHERE admin_id = ? AND created_at >= ? AND created_at <= ?
      GROUP BY period, provider, model
      ORDER BY period ASC
    `,
      )
      .all(adminId, since, until);

    return { timeseries: rows, granularity };
  });

  route("GET", "/api/cost/providers", "audit:read", async ({ principal }) => {
    const adminId = me(principal);
    const { db } = await import("../db.js");

    const rows = db
      .prepare(
        `
      SELECT DISTINCT provider, model
      FROM cost_entries
      WHERE admin_id = ?
      ORDER BY provider, model
    `,
      )
      .all(adminId);

    return { providers: rows };
  });
}
