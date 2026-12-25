// Ferramentas de web, memória, host e mensageria: registro declarativo (nome, escopo, capacidade D9,
// definição pública e handler). Extraído do switch de callTool em server/tools.js
// no Pacote B da Fase 1 (item 1.3), sem mudança de comportamento. Escopo e D9
// declarados aqui são conferidos contra TOOL_SCOPES (auth.js) e D9_CAPABLE_TOOLS
// (policies.js) em tests/tool-registry.test.mjs; a autoridade em runtime continua
// sendo can()/TOOL_SCOPES re-checados em callTool.
import { describeSend, sendFingerprint } from "../comms.js";
import { audit } from "../db.js";
import { decide } from "../hostpolicy.js";

export function createCoreTools(deps) {
  const {
    corr,
    ctxCorrelation,
    fetchUrl,
    queueApproval,
    recall,
    remember,
    resultText,
    runShell,
    webSearch,
    who,
  } = deps;
  return [
    {
      name: "web_search",
      scope: "web",
      d9: false,
      def: {
        description: "Search the internet. Returns titles, links and snippets.",
        params: { query: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        return webSearch(input.query);
      },
    },
    {
      name: "fetch_url",
      scope: "web",
      d9: false,
      def: {
        description: "Download a web page and return its readable text.",
        params: { url: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        return fetchUrl(input.url);
      },
    },
    {
      name: "remember",
      scope: "memories:write",
      d9: false,
      def: {
        description: "Save a fact or note to long-term memory.",
        params: { content: "string", tags: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        await remember(input.content, input.tags, adminId);
        return "Memória salva.";
      },
    },
    {
      name: "recall",
      scope: "memories:read",
      d9: false,
      def: {
        description: "Search long-term memory for relevant facts.",
        params: { query: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        const r = await recall(input.query, 6, adminId);
        return r.length
          ? r.map((x) => `- ${x.content} (${x.tags})`).join("\n")
          : "Nada encontrado na memória.";
      },
    },
    {
      name: "run_command",
      scope: "host:run",
      d9: true,
      def: {
        description: "Run a shell command on the host computer (Windows or Linux).",
        params: { command: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        const verdict = decide(input.command, {
          enabled: !!s.host?.enabled,
          allowlist: s.host?.allowlist,
          autonomy: ctx.autonomy,
        });
        if (verdict === "deny")
          return "Comando recusado pela política de segurança (habilite Ações no host ou ajuste a lista de comandos).";
        if (verdict === "ask") {
          const id = queueApproval(
            { command: input.command, action: { kind: "run_command", command: input.command } },
            adminId,
            ctxCorrelation(ctx),
            ctx.workflowRunId ?? null,
          );
          audit("run_command(requested)", {
            approvalId: id,
            status: "requested",
            autonomy: ctx.autonomy,
            principal: who(ctx.principal),
            ...corr(ctx),
          });
          ctx.pending.push({ id, command: input.command });
          return "Comando enviado para aprovação do usuário. Informe que ele precisa aprovar no painel.";
        }
        audit("run_command", {
          status: "executed",
          autonomy: ctx.autonomy,
          principal: who(ctx.principal),
          ...corr(ctx),
        });
        return resultText(await runShell(input.command));
      },
    },
    {
      name: "cli_agent",
      scope: "host:run",
      d9: true,
      def: {
        description:
          "Delegate a task to an external coding agent: claude_code, codex, opencode, hermes.",
        params: { agent: "string", prompt: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        // External agents run arbitrary work on the host and have no validated policy of their own,
        // so EVERY delegation needs human approval, whatever the autonomy (confirm, safe or full).
        // decide() is still consulted so a disabled host or a destructive command is refused.
        const cfg = s.integrations?.[input.agent];
        if (!cfg?.enabled)
          return `Integração "${input.agent}" não está habilitada em Configurações.`;
        const command = String(cfg.command || "").replace(
          "{prompt}",
          JSON.stringify(String(input.prompt ?? "")),
        );
        const verdict = decide(command, {
          enabled: !!s.host?.enabled,
          allowlist: "",
          autonomy: "confirm",
        });
        if (verdict === "deny") return "Ações no host estão desabilitadas.";
        const id = queueApproval(
          { command, action: { kind: "cli_agent", command } },
          adminId,
          ctxCorrelation(ctx),
          ctx.workflowRunId ?? null,
        );
        audit("cli_agent(requested)", {
          agent: input.agent,
          approvalId: id,
          status: "requested",
          autonomy: ctx.autonomy,
          principal: who(ctx.principal),
          ...corr(ctx),
        });
        ctx.pending.push({ id, command });
        return "Delegação enviada para aprovação do usuário no painel.";
      },
    },
    {
      name: "send_message",
      scope: "comms:send",
      d9: false,
      def: {
        description: "Send a message via telegram, whatsapp or signal.",
        params: { channel: "string", text: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        // Canal não habilitado → comportamento inócuo, sem aprovação. Canal habilitado → o envio
        // só ocorre após aprovação vinculada a canal + destinatário + conteúdo.
        const d = describeSend(adminId, String(input.channel ?? ""), String(input.text ?? ""));
        if (!d.ok) return d.reason;
        const summary = `Enviar no ${d.channel} para ${d.destination}: ${d.text}`.slice(0, 500);
        const id = queueApproval(
          {
            command: summary,
            action: {
              kind: "send_message",
              channel: d.channel,
              text: d.text,
              fingerprint: sendFingerprint(d),
            },
          },
          adminId,
          ctxCorrelation(ctx),
          ctx.workflowRunId ?? null,
        );
        audit("send_message(requested)", {
          approvalId: id,
          status: "requested",
          channel: d.channel,
          principal: who(ctx.principal),
          ...corr(ctx),
        });
        ctx.pending.push({ id, command: summary });
        return "Mensagem enviada para aprovação do usuário no painel.";
      },
    },
  ];
}
