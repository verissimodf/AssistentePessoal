// Ferramentas de REA, Gigabrain, skills e navegador: registro declarativo (nome, escopo, capacidade D9,
// definição pública e handler). Extraído do switch de callTool em server/tools.js
// no Pacote B da Fase 1 (item 1.3), sem mudança de comportamento. Escopo e D9
// declarados aqui são conferidos contra TOOL_SCOPES (auth.js) e D9_CAPABLE_TOOLS
// (policies.js) em tests/tool-registry.test.mjs; a autoridade em runtime continua
// sendo can()/TOOL_SCOPES re-checados em callTool.
import { browserFingerprint } from "../browser-approval.js";
import { validateBrowserRequest } from "../browser.js";
import { audit, uid } from "../db.js";
import { loadSkill, matchSkillsForPrompt } from "../skills.js";

export function createIntegrationTools(deps) {
  const {
    GB_DURABILITY,
    GB_REMEMBER_TARGETS,
    GB_TARGETS,
    REA_INTEGRATION_ID,
    corr,
    ctxCorrelation,
    gbFormatRecall,
    gbRun,
    gbShort,
    queueApproval,
    reaCommandOk,
    reaFingerprint,
    reaResolvePath,
    who,
  } = deps;
  return [
    {
      name: "rea_analyze",
      scope: "host:run",
      d9: true,
      def: {
        description:
          "Static analysis (REA) of a JavaScript/Electron/ASAR app directory: investigation graph, imports, and IPC boundaries with Evidence. Saves the full result in data/rea/.",
        params: { path: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        // Análise estática com comando FIXED (argv sem shell). Como toda execução de programa,
        // só corre depois da aprovação humana — e config/caminho/fingerprint são reavaliados
        // no momento da aprovação, exatamente como openhands_task.
        const cfg = s.integrations?.[REA_INTEGRATION_ID];
        if (!cfg?.enabled) return 'Integração "rea" não está habilitada em Configurações.';
        if (!reaCommandOk(cfg))
          return `O comando da integração "rea" não pode ser alterado; restaure o padrão em Configurações.`;
        const v = reaResolvePath(input.path, cfg);
        if (!v.ok) {
          audit("rea_analyze(refused)", {
            approvalId: null,
            status: "refused",
            principal: who(ctx.principal),
            ...corr(ctx),
          });
          return v.reason;
        }
        const file = `rea-${uid()}.json`;
        const summary = `Analisar com REA (${v.abs}) → data/rea/${file}`;
        const id = queueApproval(
          {
            command: summary,
            action: {
              kind: "rea_analyze",
              path: v.abs,
              file,
              fingerprint: reaFingerprint(v.abs, file),
            },
          },
          adminId,
          ctxCorrelation(ctx),
          ctx.workflowRunId ?? null,
        );
        audit("rea_analyze(requested)", {
          approvalId: id,
          status: "requested",
          principal: who(ctx.principal),
          ...corr(ctx),
        });
        ctx.pending.push({ id, command: summary });
        return "Análise enviada para aprovação no painel. Após aprovar, o resultado completo é gravado em data/rea/.";
      },
    },
    {
      name: "gigabrain_recall",
      scope: "memories:read",
      d9: false,
      def: {
        description:
          "Search the persistent shared local memory (Gigabrain) for prior decisions, context or preferences. Return candidate evidence, cite source.",
        params: { query: "string", target: "string", limit: "number" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        // Memória compartilhada Gigabrain (leitura). Consulta é um argumento único no MCP
        // (sem shell); resultado é EVIDÊNCIA CANDIDATA — o modelo confirma antes de agir.
        const query = String(input.query ?? "").slice(0, 500);
        if (!query.trim()) return "Informe a consulta para buscar na memória Gigabrain.";
        const gi = await gbRun(
          "gigabrain_recall",
          {
            query,
            target: GB_TARGETS.has(input.target) ? input.target : "project",
            top_k: Math.min(Math.max(Number(input.limit) || 6, 1), 10),
          },
          s,
        );
        if (typeof gi === "string") return gi;
        return (
          gbFormatRecall(gi.out) +
          "\n[lembretes do Gigabrain são evidência candidata; confirme antes de decisões críticas.]"
        );
      },
    },
    {
      name: "gigabrain_remember",
      scope: "memories:write",
      d9: false,
      def: {
        description:
          "Save an explicit durable fact in the shared local memory (Gigabrain). Only when the user clearly asks to remember.",
        params: { content: "string", target: "string", type: "string", durability: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        const content = String(input.content ?? "").slice(0, 4000);
        if (!content.trim()) return "Informe o conteúdo a lembrar na memória Gigabrain.";
        const args = {
          content,
          target: GB_REMEMBER_TARGETS.has(input.target) ? input.target : "project",
          type: String(input.type ?? input.tags ?? "user_fact").slice(0, 60),
          durability: GB_DURABILITY.has(input.durability) ? input.durability : "durable",
        };
        const gi = await gbRun("gigabrain_remember", args, s);
        if (typeof gi === "string") return gi;
        return `Gigabrain: memória registrada — ${gbShort(gi.out)}.`;
      },
    },
    {
      name: "load_skill",
      scope: "skills:read",
      d9: false,
      def: {
        description:
          "Carrega instruções e diretrizes especializadas de uma skill do Hub Global (.agent-skills) sob demanda.",
        params: { skill: "string" },
      },
      handler: async (input, ctx, { adminId, s }) => {
        const skillQuery = String(input.skill || "").trim();
        if (!skillQuery) return "Identificador da skill é obrigatório.";
        try {
          const loaded = loadSkill(skillQuery);
          audit("skill_loaded", { skillId: loaded.id, name: loaded.name, adminId });
          // Referências ficam no hub e só podem ser lidas pelo mesmo loader; expor o caminho
          // completo evita que o modelo tente um caminho relativo que não resolve no hub.
          const refs =
            Array.isArray(loaded.references) && loaded.references.length
              ? `\n\n[REFERÊNCIAS DISPONÍVEIS — carregue com load_skill usando o caminho completo]\n${loaded.references
                  .map((r) => `- ${r}`)
                  .join("\n")}`
              : "";
          return `[SKILL ESPECIALIZADA: ${loaded.name}]\n\n${loaded.content}${refs}`;
        } catch (e) {
          if (e.message === "skill_not_found") {
            const suggestions = matchSkillsForPrompt(skillQuery, 3);
            const sugText = suggestions.length
              ? ` Sugestões disponíveis: ${suggestions.map((s) => s.id).join(", ")}`
              : "";
            return `Skill "${skillQuery}" não encontrada no Hub Global.${sugText}`;
          }
          if (e.message === "path_traversal_detected") {
            audit("security_warning", {
              reason: "path_traversal_attempt_in_skill",
              query: skillQuery,
              adminId,
            });
            return "Erro de segurança: tentativa de acesso fora do diretório de skills bloqueada.";
          }
          return `Erro ao carregar skill: ${e.message}`;
        }
      },
    },
    {
      name: "browser_action",
      scope: "web",
      d9: true,
      def: {
        description:
          "Automação de navegador (Playwright). Operações permitidas: navigate, extract, click, fill, wait_for, screenshot. Sem shell e sem download; destino validado por política de rede; exige aprovação humana.",
        params: {
          op: "string",
          url: "string",
          selector: "string",
          text: "string",
          timeoutMs: "number",
        },
      },
      handler: async (input, ctx, { adminId, s }) => {
        // Navegador: integração opt-in + APROVAÇÃO HUMANA (mesma classe de rea_analyze/cli_agent).
        // O pedido é validado (lista fechada de operações e destino permitido) ANTES de virar
        // aprovação; nada navega enquanto o humano não decidir. Sem shell, sem download, sem eval.
        const bcfg = s.integrations?.browser;
        if (!bcfg?.enabled) return 'Integração "browser" não está habilitada em Configurações.';
        const v = validateBrowserRequest(input, { allowedHosts: bcfg.allowedHosts || [] });
        if (!v.ok) {
          audit("browser_action(refused)", {
            approvalId: null,
            status: "refused",
            reason: v.code,
            principal: who(ctx.principal),
            ...corr(ctx),
          });
          return `Navegação recusada: ${v.reason}`;
        }
        const destination = v.request.url ? new URL(v.request.url).host : "";
        const summary = `Navegador: ${v.request.op}${destination ? ` em ${destination}` : ""}${v.request.selector ? ` (${v.request.selector})` : ""}`;
        const id = queueApproval(
          {
            command: summary,
            action: {
              kind: "browser_action",
              params: v.request,
              fingerprint: browserFingerprint(v.request),
            },
          },
          adminId,
          ctxCorrelation(ctx),
          ctx.workflowRunId ?? null,
        );
        audit("browser_action(requested)", {
          approvalId: id,
          status: "requested",
          principal: who(ctx.principal),
          ...corr(ctx),
        });
        ctx.pending.push({ id, command: summary });
        return "Navegação enviada para aprovação no painel. Após aprovar, o resultado (título, URL final e trecho de texto) volta para a conversa.";
      },
    },
  ];
}
