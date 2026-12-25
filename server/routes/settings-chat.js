// Rotas de settings, providers, chat, conversas (inclui comandos de vídeo/tutorial do chat).
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { AuthError, can, isVerifiedAdmin } from "../auth.js";
import { triggerByText } from "../bots.js";
import {
  chatExchange,
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  switchAssistantMessageVersion,
} from "../conversations.js";
import { uid } from "../db.js";
import { runAgent, runConselho, testProvider } from "../llm.js";
import { videoSlashCommand } from "../moneyprinter.js";
import { evaluateReflex } from "../reflex.js";
import { publicSettings, settingsProvenance, updateSettings } from "../settings.js";
import { callTool, reaSlashCommand } from "../tools.js";
import {
  TUTORIAL_MAX_UPLOAD_BYTES,
  getTutorialJob,
  saveTutorialUpload,
  startTutorialPipeline,
  tutorialInbox,
  tutorialSlashCommand,
} from "../tutorials.js";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

export function registerSettingsChatRoutes(route, ctx) {
  const { me, notFound, numParam } = ctx;
  const VIDEO_USAGE =
    "Uso: /video <tema> [:: roteiro] · /video status <task_id> · /video baixar <task_id> [índice]";

  /** Comando /video: caminho determinístico chat → ferramenta, sem depender de tool-calling do LLM. */
  async function runVideoCommand(cmd, principal) {
    if (!cmd || cmd.action === "help") {
      return { reply: VIDEO_USAGE, reasoning: "", tools: [], pending: [] };
    }
    const ctx = { autonomy: "confirm", pending: [], principal, correlation: uid() };
    let name = "";
    let input = {};
    if (cmd.action === "generate") {
      if (!cmd.topic) return { reply: VIDEO_USAGE, reasoning: "", tools: [], pending: [] };
      name = "moneyprinter_generate";
      input = { topic: cmd.topic, video_script: cmd.script || "" };
    } else if (cmd.action === "status") {
      name = "moneyprinter_status";
      input = { task_id: cmd.taskId };
    } else if (cmd.action === "download") {
      name = "moneyprinter_download";
      input = { task_id: cmd.taskId, file_index: cmd.fileIndex || 0 };
    } else {
      return { reply: VIDEO_USAGE, reasoning: "", tools: [], pending: [] };
    }
    const output = await callTool(name, input, ctx);
    return {
      reply: output,
      reasoning: "",
      tools: [{ name, input, output }],
      pending: ctx.pending,
    };
  }

  const TUTORIAL_USAGE =
    "Uso: /tutorial <arquivo.mp4 já presente em data/tutorials/inbox> · /tutorial status <id>";

  /** /tutorial: cria/consulta o pacote local sem depender do LLM. */
  function runTutorialCommand(cmd, principal) {
    const adminId = me(principal);
    if (!cmd || cmd.action === "help" || cmd.action === "invalid") {
      return { reply: TUTORIAL_USAGE, reasoning: "", tools: [], pending: [] };
    }
    if (cmd.action === "status" && !can(principal, "media:read")) {
      return {
        reply: 'Permissão negada: falta o escopo "media:read".',
        reasoning: "",
        tools: [],
        pending: [],
      };
    }
    if (cmd.action === "create" && !can(principal, "media:generate")) {
      return {
        reply: 'Permissão negada: falta o escopo "media:generate".',
        reasoning: "",
        tools: [],
        pending: [],
      };
    }
    if (cmd.action === "status") {
      const job = getTutorialJob(adminId, cmd.id);
      if (!job) {
        return {
          reply: "Tutorial não encontrado para este administrador.",
          reasoning: "",
          tools: [],
          pending: [],
        };
      }
      const detail = [
        `Tutorial ${job.id}: ${job.status}`,
        job.package?.title ? `Título: ${job.package.title}` : null,
        job.package?.chapters ? `Capítulos: ${job.package.chapters.length}` : null,
        job.engine?.transcript ? `Transcrição: ${job.engine.transcript}` : null,
        job.error ? `Erro: ${job.error}` : null,
      ]
        .filter(Boolean)
        .join("\n");
      return { reply: detail, reasoning: "", tools: [], pending: [] };
    }

    const name = String(cmd.name || "");
    if (!/^[\w.\- ]+\.mp4$/i.test(name) || name.includes("..")) {
      return { reply: TUTORIAL_USAGE, reasoning: "", tools: [], pending: [] };
    }
    const inbox = resolve(tutorialInbox());
    const path = resolve(inbox, name);
    if (!path.startsWith(inbox + sep) || !existsSync(path)) {
      return {
        reply: `Arquivo não encontrado em data/tutorials/inbox: ${name}`,
        reasoning: "",
        tools: [],
        pending: [],
      };
    }
    if (statSync(path).size > TUTORIAL_MAX_UPLOAD_BYTES) {
      return {
        reply: `Arquivo excede o limite de ${TUTORIAL_MAX_UPLOAD_BYTES} bytes.`,
        reasoning: "",
        tools: [],
        pending: [],
      };
    }
    try {
      const job = saveTutorialUpload(adminId, {
        buffer: readFileSync(path),
        name,
        type: "video/mp4",
      });
      startTutorialPipeline(adminId, job.id);
      return {
        reply: `Tutorial criado: ${job.id}. Acompanhe com /tutorial status ${job.id}.`,
        reasoning: "",
        tools: [],
        pending: [],
      };
    } catch (e) {
      return {
        reply: `Erro ao criar tutorial: ${e.code || e.message}`,
        reasoning: "",
        tools: [],
        pending: [],
      };
    }
  }

  route("GET", "/api/settings", "settings:read", ({ principal }) => publicSettings(me(principal)));
  route("PUT", "/api/settings", "settings:write", ({ body, principal }) =>
    updateSettings(body, { adminId: me(principal), allowGlobal: isVerifiedAdmin(principal) }),
  );
  // P0.2 — Proveniência efetiva: de onde CADA valor vem (padrão/pessoal/global/variável de
  // ambiente). Caminhos e classes apenas; segredos aparecem só como `secret: true` e variáveis
  // sensíveis apenas como "definida" — nenhum valor sai do servidor.
  route("GET", "/api/settings/provenance", "settings:read", ({ principal }) =>
    settingsProvenance(me(principal)),
  );
  route("POST", "/api/providers/:id/test", "settings:write", ({ params, principal }) =>
    testProvider(params.id, me(principal)),
  );

  // Fase H — chat persistente: o painel envia UMA mensagem (+ conversa opcional) e o servidor
  // persiste a troca e reconstrói o contexto a partir do banco. O formato legado `messages`
  // (MCP/scripts) continua valendo, sem persistência, exatamente como antes.
  route("POST", "/api/chat", "chat", async ({ body, principal }) => {
    const persist =
      body.conversationId !== undefined ||
      (body.message !== undefined && body.messages === undefined);
    if (persist) {
      if (can(principal, "bots:run"))
        triggerByText("voice", String(body.message || ""), me(principal));
      // Comando determinístico "/tutorial …": pacote local de tutorial sem depender do LLM.
      const tutorialCmd = tutorialSlashCommand(body.message);
      if (tutorialCmd) {
        return chatExchange(
          me(principal),
          {
            conversationId: body.conversationId ?? null,
            message: body.message,
            clientMsgId: body.clientMsgId,
            agentId: body.agentId,
          },
          async () => runTutorialCommand(tutorialCmd, principal),
        );
      }
      // Comando determinístico "/video …": gera/consulta/baixa sem depender do tool-calling do LLM.
      const videoCmd = videoSlashCommand(body.message);
      if (videoCmd) {
        return chatExchange(
          me(principal),
          {
            conversationId: body.conversationId ?? null,
            message: body.message,
            clientMsgId: body.clientMsgId,
            agentId: body.agentId,
          },
          async () => runVideoCommand(videoCmd, principal),
        );
      }
      // Comando determinístico "/rea <caminho>": enfileira a aprovação direto, sem LLM —
      // modelos locais pequenos não são confiáveis em tool-calling. Mesma regra de segurança:
      // aprovação humana, fingerprint e raízes reavaliadas na resolução.
      const reaCmd = reaSlashCommand(body.message);
      if (reaCmd) {
        return chatExchange(
          me(principal),
          {
            conversationId: body.conversationId ?? null,
            message: body.message,
            clientMsgId: body.clientMsgId,
            agentId: body.agentId,
          },
          async () => {
            const ctx = { autonomy: "confirm", pending: [], principal, correlation: uid() };
            const output = reaCmd.path
              ? await callTool("rea_analyze", { path: reaCmd.path }, ctx)
              : "Uso: /rea /caminho/absoluto/para/o/app — a raiz do alvo deve estar em data/rea/targets/ (ou nas raízes configuradas).";
            return {
              reply: output,
              reasoning: "",
              tools: [{ name: "rea_analyze", input: { path: reaCmd.path }, output }],
              pending: ctx.pending,
            };
          },
        );
      }
      return chatExchange(
        me(principal),
        {
          conversationId: body.conversationId ?? null,
          message: body.message,
          clientMsgId: body.clientMsgId,
          agentId: body.agentId,
        },
        async (args) => {
          // JEV Reflex (advisory, opt-in): classificação pré-resposta registrada em meta.reflex.
          // NUNCA altera o fluxo do cérebro; qualquer falha vira "fallback" e o chat segue igual.
          const reflex = await evaluateReflex(me(principal), String(body.message || ""));
          const harnessExtra = reflex?.harnessPromptBlock || "";
          const storedReflex = reflex
            ? Object.fromEntries(Object.entries(reflex).filter(([k]) => k !== "harnessPromptBlock"))
            : null;
          const r = body?.options?.conselho
            ? await runConselho({ ...args, principal })
            : await runAgent({
                ...args,
                autonomy: "confirm",
                principal,
                ...(harnessExtra ? { extraSystem: harnessExtra } : {}),
              });
          return storedReflex ? { ...r, reflex: storedReflex } : r;
        },
      );
    }
    // Formato legado `messages` (MCP/scripts): também aceita "/tutorial …", "/video …" e "/rea …".
    const lastMsg = body.messages?.at(-1)?.content || "";
    const legacyTutorial = tutorialSlashCommand(lastMsg);
    if (legacyTutorial) return runTutorialCommand(legacyTutorial, principal);
    const legacyVideo = videoSlashCommand(lastMsg);
    if (legacyVideo) return runVideoCommand(legacyVideo, principal);
    const legacyRea = reaSlashCommand(lastMsg);
    if (legacyRea) {
      const ctx = { autonomy: "confirm", pending: [], principal, correlation: uid() };
      const output = legacyRea.path
        ? await callTool("rea_analyze", { path: legacyRea.path }, ctx)
        : "Uso: /rea /caminho/absoluto/para/o/app — a raiz do alvo deve estar em data/rea/targets/ (ou nas raízes configuradas).";
      return {
        reply: output,
        reasoning: "",
        tools: [{ name: "rea_analyze", input: { path: legacyRea.path }, output }],
        pending: ctx.pending,
      };
    }
    const last = body.messages?.at(-1)?.content || "";
    if (can(principal, "bots:run")) triggerByText("voice", last, me(principal));
    return runAgent({
      agentId: body.agentId,
      messages: body.messages || [],
      autonomy: "confirm",
      principal,
    });
  });

  // Chat com streaming de progresso (NDJSON): mesmas regras de persistência/idempotência do
  // /api/chat, com eventos ao vivo (reflex, steps/ferramentas) e um evento `final` com a troca
  // completa após persistir. /api/chat intocado (fallback do cliente cobre qualquer falha).
  // Erros ANTES do primeiro evento propagam o status HTTP correto (400/404/502) ao dispatcher.
  route("POST", "/api/chat/stream", "chat", async ({ body, principal, req, res }) => {
    if (body.messages !== undefined) throw new AuthError(400, "stream_unsupported_legacy");
    let opened = false;
    const open = () => {
      if (opened) return;
      opened = true;
      res.writeHead(200, {
        "content-type": "application/x-ndjson",
        "cache-control": "no-store",
        // Firewall de buffer: proxies (nginx/Cloudflare) não segurar os eventos NDJSON.
        "x-accel-buffering": "no",
      });
    };
    const write = (obj) => {
      open();
      res.write(`${JSON.stringify(obj)}\n`);
    };
    try {
      const ax = await chatExchange(
        me(principal),
        {
          conversationId: body.conversationId ?? null,
          message: body.message,
          clientMsgId: body.clientMsgId,
          agentId: body.agentId,
        },
        async (args) => {
          const reflex = await evaluateReflex(me(principal), String(body.message || ""));
          const harnessExtra = reflex?.harnessPromptBlock || "";
          const storedReflex = reflex
            ? Object.fromEntries(Object.entries(reflex).filter(([k]) => k !== "harnessPromptBlock"))
            : null;
          if (storedReflex) write({ type: "reflex", reflex: storedReflex });
          const progressCb = (e) => {
            if (e.type === "tool_start") {
              write({ type: "tool_start", tool: e.tool, args: e.args ?? {} });
              return;
            }
            if (e.type === "tool_end") {
              write({
                type: "tool_end",
                tool: e.tool,
                args: e.args ?? {},
                durationMs: e.durationMs ?? 0,
                ok: Boolean(e.ok),
              });
              return;
            }
            write({ type: "progress", step: e.step, tool: e.type === "tool" ? e.name : undefined });
          };
          const deltaCb = (text) => {
            if (typeof text === "string" && text.length > 0) {
              write({ type: "delta", text });
            }
          };
          const r = body?.options?.conselho
            ? await runConselho({ ...args, principal, onProgress: progressCb, onDelta: deltaCb })
            : await runAgent({
                ...args,
                autonomy: "confirm",
                principal,
                onProgress: progressCb,
                onDelta: deltaCb,
                ...(harnessExtra ? { extraSystem: harnessExtra } : {}),
              });
          return storedReflex ? { ...r, reflex: storedReflex } : r;
        },
      );
      write({ type: "final", exchange: ax });
      res.end();
      return { __stream: true };
    } catch (e) {
      if (!opened) throw e; // validação/execução antes do stream: status HTTP correto
      write({
        type: "error",
        code: (e && typeof e.code === "string" && e.code) || "provider_error",
      });
      res.end();
      return { __stream: true };
    }
  });

  // ---------- Fase H: histórico de conversas (dono = admin_id; "não existe" e "não é sua" = 404) ----------
  route("GET", "/api/conversations", "chat", ({ query, principal }) =>
    listConversations(me(principal), {
      limit: numParam(query.get("limit")),
      offset: numParam(query.get("offset")),
    }),
  );
  route("POST", "/api/conversations", "chat", ({ body, principal }) =>
    createConversation(me(principal), body?.title, body?.agentId ?? null),
  );
  route("GET", "/api/conversations/:id", "chat", ({ params, query, principal }) => {
    const c = getConversation(me(principal), params.id, { limit: numParam(query.get("limit")) });
    if (!c) notFound();
    return c;
  });
  route("DELETE", "/api/conversations/:id", "chat", ({ params, principal }) =>
    deleteConversation(me(principal), params.id),
  );
  route(
    "POST",
    "/api/conversations/:id/messages/:messageId/version",
    "chat",
    ({ params, body, principal }) =>
      switchAssistantMessageVersion(me(principal), {
        conversationId: params.id,
        messageId: params.messageId,
        versionId: body?.versionId,
      }),
  );
}
