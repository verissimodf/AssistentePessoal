// Ferramentas de reach, opuscar, montage, money e OpenFilm: registro declarativo (nome, escopo, capacidade D9,
// definição pública e handler). Extraído do switch de callTool em server/tools.js
// no Pacote B da Fase 1 (item 1.3), sem mudança de comportamento. Escopo e D9
// declarados aqui são conferidos contra TOOL_SCOPES (auth.js) e D9_CAPABLE_TOOLS
// (policies.js) em tests/tool-registry.test.mjs; a autoridade em runtime continua
// sendo can()/TOOL_SCOPES re-checados em callTool.

export function createReachFilmTools(deps) {
  const {  } = deps;
  return [
    {
      name: "reach_search",
      scope: "web",
      d9: false,
      def: {
          description:
            "Pesquisa multi-canal na internet aberta (YouTube, GitHub, Reddit, V2EX, Bilibili, Xueqiu, Web) sem custos de API. Retorna envelope v1 padronizado.",
          params: { channel: "string", query: "string", limit: "number" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const channel = String(input.channel || "web").toLowerCase();
        const query = String(input.query || "");
        const limit = Number(input.limit) || 5;
        const {
          youtubeChannel,
          githubChannel,
          redditChannel,
          v2exChannel,
          bilibiliChannel,
          xueqiuChannel,
          webChannel,
          createEnvelope,
        } = await import("../reach.js");

        switch (channel) {
          case "youtube":
            return JSON.stringify(await youtubeChannel.search(query, { limit }));
          case "github":
            return JSON.stringify(await githubChannel.search(query, { limit }));
          case "reddit":
            return JSON.stringify(await redditChannel.search(query, { limit }));
          case "v2ex":
            return JSON.stringify(await v2exChannel.hot());
          case "bilibili":
            return JSON.stringify(await bilibiliChannel.info(query));
          case "xueqiu":
            return JSON.stringify(await xueqiuChannel.quote(query));
          case "web":
          default:
            return JSON.stringify(await webChannel.search(query, { limit }));
        }
      },
    },
    {
      name: "reach_read",
      scope: "web",
      d9: false,
      def: {
          description:
            "Lê e extrai dados limpos ou transcrições de uma URL com detecção automática de plataforma (YouTube, GitHub, Reddit, V2EX, Bilibili, Web).",
          params: { url: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const url = String(input.url || "");
        const { reachRead } = await import("../reach.js");
        return JSON.stringify(await reachRead(url));
      },
    },
    {
      name: "reach_doctor",
      scope: "web",
      d9: false,
      def: {
          description: "Diagnostica a saúde e prontidão operacional dos canais do Agent Reach.",
          params: {},
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { reachDoctor } = await import("../reach.js");
        return JSON.stringify(await reachDoctor());
      },
    },
    {
      name: "opuscar_list_styles",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Lista os estilos cinematográficos em código disponíveis (Lemo-Opuscar): paletas, gramática de movimento e direção.",
          params: {},
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { listOpuscarStyles } = await import("../video/opuscar.js");
        const styles = listOpuscarStyles();
        return JSON.stringify(styles, null, 2);
      },
    },
    {
      name: "opuscar_render_film",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Gera filme determinístico em código (Canvas/WebGL) com mapa de sincronização Q-Map, legendas e normalização a -14 LUFS.",
          params: { qmap: "object", code: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { createOpuscarFilm } = await import("../video/opuscar.js");
        try {
          const job = await createOpuscarFilm({
            qmap: input.qmap,
            code: input.code,
            adminId,
          });
          return `Filme Lemo-Opuscar criado com sucesso! ID: ${job.id} (${job.style}, ${job.duration}s). Estado: ${job.status}.`;
        } catch (e) {
          return `Erro ao criar filme Lemo-Opuscar: ${e.message}`;
        }
      },
    },
    {
      name: "montage_list_pipelines",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Lista os pipelines e modelos de cena do OpenMontage (screen-demo, animated-explainer, cinematic, documentary-montage, clip-factory).",
          params: {},
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { listMontagePipelines } = await import("../montage.js");
        return JSON.stringify(listMontagePipelines(), null, 2);
      },
    },
    {
      name: "montage_generate_timeline",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Gera ou valida uma timeline estruturada de cortes e cenas do OpenMontage a partir de um tópico e pipeline selecionado.",
          params: { topic: "string", pipelineId: "string", durationSeconds: "number" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { generateMontageTimeline } = await import("../montage.js");
        try {
          const timeline = generateMontageTimeline({
            topic: input.topic,
            pipelineId: input.pipelineId,
            durationSeconds: input.durationSeconds,
          });
          return JSON.stringify(timeline, null, 2);
        } catch (e) {
          return `Erro ao gerar timeline do OpenMontage: ${e.message}`;
        }
      },
    },
    {
      name: "montage_render_video",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Enfileira a renderização determinística de um vídeo OpenMontage a partir de uma timeline estruturada de cenas.",
          params: { timeline: "object", pipelineId: "string", title: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { createMontageRenderJob } = await import("../montage.js");
        try {
          const job = await createMontageRenderJob({
            timeline: input.timeline,
            pipelineId: input.pipelineId,
            title: input.title,
            adminId,
          });
          return `Renderização OpenMontage enfileirada com sucesso! ID: ${job.id} (${job.pipelineName}, ${job.duration}s). Estado: ${job.status}.`;
        } catch (e) {
          return `Erro ao enfileirar renderização OpenMontage: ${e.message}`;
        }
      },
    },
    {
      name: "montage_verify_floor",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Audita uma timeline do OpenMontage contra o piso de qualidade (Craft Floor), safe areas de redes sociais (TikTok, Reels, Shorts), contraste WCAG e tempos de leitura.",
          params: { timeline: "object", platform: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { verifyCraftFloor } = await import("../montage.js");
        try {
          const report = verifyCraftFloor(input.timeline, { platform: input.platform });
          return JSON.stringify(report, null, 2);
        } catch (e) {
          return `Erro ao auditar piso de qualidade da timeline: ${e.message}`;
        }
      },
    },
    {
      name: "montage_align_speech",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Alinha temporalmente os cortes de uma timeline aos limites de palavras de uma transcrição falada (Speech-Sync).",
          params: { timeline: "object", transcript: "object" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { alignTimelineToSpeech } = await import("../montage.js");
        try {
          const aligned = alignTimelineToSpeech(input.timeline, input.transcript);
          return JSON.stringify(aligned, null, 2);
        } catch (e) {
          return `Erro ao alinhar timeline com fala: ${e.message}`;
        }
      },
    },
    {
      name: "montage_export_capcut",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Exporta uma timeline do OpenMontage como rascunho oficial do CapCut (draft_content.json) com faixas editáveis separadas para vídeo, texto e áudio.",
          params: { timeline: "object", pipelineId: "string", title: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { exportMontageToCapCut } = await import("../montage.js");
        try {
          const result = await exportMontageToCapCut({
            timeline: input.timeline,
            pipelineId: input.pipelineId,
            title: input.title,
            adminId,
          });
          return `Rascunho CapCut exportado com sucesso! ID: ${result.draftId}. Pasta do rascunho: ${result.folderPath}`;
        } catch (e) {
          return `Erro ao exportar rascunho CapCut: ${e.message}`;
        }
      },
    },
    {
      name: "money_dispatch_command",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Despacha um comando estruturado para o worker MoneyPrinterTurbo (create_project, plan_pipeline, render_final, etc.).",
          params: { command: "string", params: "object" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { dispatchMoneyPrinterCommand } = await import("../moneyprinter.js");
        try {
          const res = await dispatchMoneyPrinterCommand({
            command: input.command,
            params: input.params,
            adminId,
          });
          return JSON.stringify(res, null, 2);
        } catch (e) {
          return `Erro ao executar comando MoneyPrinter: ${e.message}`;
        }
      },
    },
    {
      name: "money_get_status",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Consulta o status e o progresso de uma tarefa de renderização do MoneyPrinterTurbo.",
          params: { taskId: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { getMoneyPrinterTask } = await import("../moneyprinter.js");
        const task = getMoneyPrinterTask(adminId, input.taskId);
        return JSON.stringify(task || { error: "not_found" }, null, 2);
      },
    },
    {
      name: "money_list_artifacts",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Lista os artefatos de vídeo e áudio gerados pelo MoneyPrinterTurbo pertencentes ao administrador.",
          params: {},
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { listMoneyPrinterTasks } = await import("../moneyprinter.js");
        return JSON.stringify(listMoneyPrinterTasks(adminId), null, 2);
      },
    },
    {
      name: "openfilm_create_project",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Cria um projeto OpenFilm local: pasta com film.html (esqueleto válido com uma cena), scenes/, assets/ e exports/, sob data/films/ com ownership do administrador.",
          params: {},
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { createProject, OpenFilmError } = await import("../openfilm.js");
        try {
          return JSON.stringify(createProject(ctx.principal), null, 2);
        } catch (e) {
          return `Erro OpenFilm: ${e instanceof OpenFilmError ? e.code : "project_create_failed"}.`;
        }
      },
    },
    {
      name: "openfilm_render",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Solicita ao media-worker a renderização de um projeto OpenFilm (fail-closed sem worker configurado; nunca executa render local).",
          params: { id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        // Revalidação no choke point: ownership (404 para alheio) + worker configurado são
        // checados de novo em requestRender no momento da execução — nem bots, nem caminhos
        // indiretos (MCP/Telegram) podem pular o portão apenas porque a rota existe.
        const { requestRender, OpenFilmError } = await import("../openfilm.js");
        try {
          return JSON.stringify(await requestRender(ctx.principal, String(input.id || "")), null, 2);
        } catch (e) {
          if (e instanceof OpenFilmError)
            return `Erro OpenFilm (${e.code}): ${e.code === "render_disabled" ? "media-worker não configurado — render falhou fechado." : e.code === "not_found" ? "projeto não encontrado." : "falha ao solicitar render ao worker."}`;
          return "Erro OpenFilm: falha ao solicitar render.";
        }
      },
    },
    {
      name: "openfilm_list_projects",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Lista os projetos OpenFilm do administrador com a mídia renderizada (exports) disponível.",
          params: {},
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { listProjects, OpenFilmError } = await import("../openfilm.js");
        try {
          return JSON.stringify(listProjects(adminId), null, 2);
        } catch (e) {
          return `Erro OpenFilm: ${e instanceof OpenFilmError ? e.code : "list_failed"}.`;
        }
      },
    },
    {
      name: "openfilm_get_exports",
      scope: "media:read",
      d9: false,
      def: {
          description: "Lista a mídia renderizada (exports) de um projeto OpenFilm do administrador.",
          params: { id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const { listExports, OpenFilmError } = await import("../openfilm.js");
        try {
          return JSON.stringify(listExports(adminId, String(input.id || "")), null, 2);
        } catch (e) {
          return `Erro OpenFilm: ${e instanceof OpenFilmError ? e.code : "list_exports_failed"}.`;
        }
      },
    },
  ];
}
