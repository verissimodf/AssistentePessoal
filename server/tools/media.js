// Ferramentas de MoneyPrinter, estúdio e publicação social: registro declarativo (nome, escopo, capacidade D9,
// definição pública e handler). Extraído do switch de callTool em server/tools.js
// no Pacote B da Fase 1 (item 1.3), sem mudança de comportamento. Escopo e D9
// declarados aqui são conferidos contra TOOL_SCOPES (auth.js) e D9_CAPABLE_TOOLS
// (policies.js) em tests/tool-registry.test.mjs; a autoridade em runtime continua
// sendo can()/TOOL_SCOPES re-checados em callTool.
import { audit } from "../db.js";
import { SocialError, createSocialPost, getSocialPost, listSocialPosts, markPostPending, refreshSocialMetrics, socialFingerprint } from "../social.js";
import { StudioError, createStudioJob, getStudioJob, listStudioJobs, startStudioJob, studioStatus } from "../studio.js";

export function createMediaTools(deps) {
  const { ctxCorrelation, mptTaskOwnedBy, mptTaskSnapshot, queueApproval, rememberMptTask, who } = deps;
  return [
    {
      name: "moneyprinter_generate",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Gera vídeo curto via MoneyPrinterTurbo (IA): script → footage → TTS → legendas → música → edição → export HD. Retorna task_id para acompanhamento. NÃO publica automaticamente — use moneyprinter_publish para isso (requer D9).",
          params: {
            topic: "string",
            video_script: "string",
            aspect_ratio: "string",
            language: "string",
            voice_name: "string",
            video_source: "string",
            video_count: "number",
            custom_params: "object",
          },
        },
      handler: async (input, ctx, { adminId, s }) => {
        // MoneyPrinterTurbo: geração de vídeo via IA (script → footage → TTS → subs → music → edit → export HD).
        // Requer escopo media:generate + integração habilitada em Configurações → Integrações.
        // Geração NÃO exige D9 (apenas criação); publicação não é executada pela API do MPT.
        // API Oficial: POST /api/v1/videos com VideoParams (video_subject, video_script, video_source, voice_name, video_count, etc.)
        const mptCfg = s.integrations?.moneyprinter;
        if (!mptCfg?.enabled)
          return 'Integração "moneyprinter" não está habilitada em Configurações.';
        const { generateVideoWithMPT } = await import("../moneyprinter.js");
        try {
          // Mapear aspect_ratio para enum oficial
          const aspectMap = { "9:16": "portrait", "16:9": "landscape", "1:1": "square" };
          const aspectRatio = aspectMap[input.aspect_ratio] || "portrait";

          const result = await generateVideoWithMPT({
            principal: ctx.principal,
            topic: String(input.topic || ""),
            script: String(input.video_script || ""),
            aspectRatio,
            language: String(input.language || "pt-BR"),
            voiceName: String(input.voice_name || ""),
            // Fonte explícita > configuração da integração > env > padrão do deploy.
            // O cliente OMITE o campo se ficar vazio (a API aplica o próprio padrão).
            footageSource: String(
              input.video_source ||
                mptCfg.video_source ||
                mptCfg.videoSource ||
                process.env.MPT_FOOTAGE_SOURCE ||
                "pixabay",
            ),
            baseUrl: String(mptCfg.command || ""),
            videoCount: Number(input.video_count) || 1,
            customParams: input.custom_params || {},
          });
          if (!result.success) {
            return `Erro ao gerar vídeo: ${result.error}`;
          }
          rememberMptTask(result.task_id, adminId, { state: "submitted" });
          return `Vídeo iniciado com sucesso! Task ID: ${result.task_id}. Use moneyprinter_status para acompanhar.`;
        } catch (e) {
          return `Erro na geração: ${e.message}`;
        }
      },
    },
    {
      name: "moneyprinter_publish",
      scope: "media:publish",
      d9: false,
      def: {
          description:
            "NÃO SUPORTADO na API do MoneyPrinterTurbo 1.3.10: não existe endpoint de publicação. O cross-post (upload-post.com) é configurado no config.toml do MPT e ocorre automaticamente após a geração. A ferramenta apenas informa essa limitação; nada é executado.",
          params: {
            task_id: "string",
            platforms: "string[]",
          },
        },
      handler: async (input, ctx, { adminId, s }) => {
        // MoneyPrinterTurbo 1.3.10 NÃO expõe endpoint de publicação (nem agendamento) na API.
        // O cross-post é feito pelo próprio container via config.toml (upload_post_*), de forma
        // automática após a geração. Não enfileirar aprovação: não existe ação executável por trás.
        const mptCfg = s.integrations?.moneyprinter;
        if (!mptCfg?.enabled)
          return 'Integração "moneyprinter" não está habilitada em Configurações.';
        const taskId = String(input.task_id || "");
        if (!taskId) return "task_id é obrigatório para publicar.";
        audit("moneyprinter.publish.unsupported", {
          task_id: taskId,
          principal: who(ctx.principal),
        });
        return (
          "Publicação não suportada pela API do MoneyPrinterTurbo 1.3.10: não há endpoint de publish. " +
          "O cross-post (upload-post.com) é configurado no config.toml do MPT e ocorre automaticamente " +
          "após a geração, quando upload_post_enabled=true. Nenhuma ação foi executada pelo JARVIS."
        );
      },
    },
    {
      name: "moneyprinter_status",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Verifica o status de uma task de geração do MoneyPrinterTurbo (progresso, conclusão, URLs dos vídeos).",
          params: { task_id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        // MoneyPrinterTurbo: verificar status de uma task de geração.
        // API Oficial: GET /api/v1/tasks/{task_id} retorna state, progress, videos[], failed_stage, error, cross_post_state
        // state: -1=failed, 1=completed, 4=processing (app/models/const.py)
        const mptCfg = s.integrations?.moneyprinter;
        if (!mptCfg?.enabled)
          return 'Integração "moneyprinter" não está habilitada em Configurações.';
        const { getMoneyPrinterClient, verifyVideoOwnership } = await import("../moneyprinter.js");
        const client = getMoneyPrinterClient(String(mptCfg.command || ""));
        const taskId = String(input.task_id || "");
        if (!taskId) return "task_id é obrigatório.";
        if (!verifyVideoOwnership(taskId, ctx.principal) && !mptTaskOwnedBy(taskId, adminId)) {
          audit("moneyprinter.status.denied", { taskId, principal: who(ctx.principal) });
          return "Acesso negado: você não é o proprietário desta task.";
        }
        try {
          const task = await client.getTaskStatus(taskId);
          // app/models/const.py: -1=failed, 1=complete, 4=processing
          const stateMap = {
            "-1": "failed",
            0: "pending",
            1: "completed",
            4: "processing",
          };
          const stateStr = stateMap[String(task.state)] || `unknown(${task.state})`;
          rememberMptTask(taskId, adminId, {
            state: stateStr,
            progress: task.progress || 0,
            ...(Array.isArray(task.videos) && task.videos.length ? { videos: task.videos } : {}),
          });
          let output = `Task ${taskId}: ${stateStr} (${task.progress || 0}%)\n`;
          if (task.videos && task.videos.length > 0) {
            output += `Vídeos (${task.videos.length}):\n`;
            task.videos.forEach((v, i) => (output += `  ${i + 1}. ${v}\n`));
          } else if (stateStr === "completed") {
            output += "Vídeos: Ainda não disponíveis\n";
          }
          if (task.failed_stage) output += `Falhou em: ${task.failed_stage}\n`;
          if (task.error) output += `Erro: ${task.error}\n`;
          if (task.cross_post_state) output += `Publicação: ${task.cross_post_state}\n`;
          return output.trim();
        } catch (e) {
          // O MPT mantém as tasks em memória. Após restart, o JARVIS ainda tem o último estado
          // e os caminhos dos vídeos persistidos — devolve isso em vez de perder a referência.
          const snap = mptTaskSnapshot(taskId, adminId);
          if (snap?.state) {
            let out = `Task ${taskId}: ${snap.state} (${snap.progress ?? 0}%) — último estado persistido no JARVIS; o MPT não tem mais esta task em memória.\n`;
            if (Array.isArray(snap.videos) && snap.videos.length) {
              out += `Vídeos (${snap.videos.length}):\n`;
              snap.videos.forEach((v, i) => (out += `  ${i + 1}. ${v}\n`));
            }
            return out.trim();
          }
          return `Erro ao verificar status: ${e.message}`;
        }
      },
    },
    {
      name: "moneyprinter_download",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Obtém a URL autenticada do JARVIS (/api/moneyprinter/<task>/<índice>) para baixar o vídeo. O JARVIS valida ownership e faz proxy do arquivo com Range, sem expor a API do MPT.",
          params: { task_id: "string", file_index: "number" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        // URL autenticada do JARVIS; o arquivo é lido do MPT pelo proxy com Range e ownership.
        const mptCfg = s.integrations?.moneyprinter;
        if (!mptCfg?.enabled)
          return 'Integração "moneyprinter" não está habilitada em Configurações.';
        const { getMoneyPrinterClient, verifyVideoOwnership, registerTaskOwnership } =
          await import("../moneyprinter.js");
        const taskId = String(input.task_id || "");
        const fileIndex = Number(input.file_index) || 0;
        if (!taskId) return "task_id é obrigatório.";
        if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) return "task_id inválido.";
        if (!Number.isInteger(fileIndex) || fileIndex < 0) return "file_index inválido.";
        if (!verifyVideoOwnership(taskId, ctx.principal)) {
          if (!mptTaskOwnedBy(taskId, adminId)) {
            audit("moneyprinter.download.denied", { taskId, principal: who(ctx.principal) });
            return "Acesso negado: você não é o proprietário desta task.";
          }
          // Ownership persistido: reidrata o Map em memória para o restante da checagem.
          registerTaskOwnership(taskId, adminId);
        }
        try {
          let videos = mptTaskSnapshot(taskId, adminId)?.videos || null;
          if (!videos?.length) {
            const client = getMoneyPrinterClient(String(mptCfg.command || ""));
            const task = await client.getTaskStatus(taskId);
            videos = Array.isArray(task.videos) ? task.videos : [];
            if (videos.length) rememberMptTask(taskId, adminId, { state: "completed", videos });
          }
          if (!videos || videos.length <= fileIndex) {
            return "Vídeo não encontrado ou índice inválido.";
          }
          audit("moneyprinter.download", { taskId, fileIndex, principal: who(ctx.principal) });
          return `URL autenticada (JARVIS): /api/moneyprinter/${taskId}/${fileIndex}\nRequer sessão ou token com media:read; suporta Range requests.`;
        } catch (e) {
          return `Erro ao obter download: ${e.message}`;
        }
      },
    },
    {
      name: "moneyprinter_preview",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Obtém a URL autenticada de preview/stream do JARVIS para o vídeo. O JARVIS valida ownership e faz proxy com Range requests.",
          params: { task_id: "string", file_index: "number" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        // Mesmo proxy autenticado do download; Range permite seek no player.
        const mptCfg = s.integrations?.moneyprinter;
        if (!mptCfg?.enabled)
          return 'Integração "moneyprinter" não está habilitada em Configurações.';
        const { getMoneyPrinterClient, verifyVideoOwnership, registerTaskOwnership } =
          await import("../moneyprinter.js");
        const taskId = String(input.task_id || "");
        const fileIndex = Number(input.file_index) || 0;
        if (!taskId) return "task_id é obrigatório.";
        if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) return "task_id inválido.";
        if (!Number.isInteger(fileIndex) || fileIndex < 0) return "file_index inválido.";
        if (!verifyVideoOwnership(taskId, ctx.principal)) {
          if (!mptTaskOwnedBy(taskId, adminId)) {
            audit("moneyprinter.preview.denied", { taskId, principal: who(ctx.principal) });
            return "Acesso negado: você não é o proprietário desta task.";
          }
          // Ownership persistido: reidrata o Map em memória para o restante da checagem.
          registerTaskOwnership(taskId, adminId);
        }
        try {
          let videos = mptTaskSnapshot(taskId, adminId)?.videos || null;
          if (!videos?.length) {
            const client = getMoneyPrinterClient(String(mptCfg.command || ""));
            const task = await client.getTaskStatus(taskId);
            videos = Array.isArray(task.videos) ? task.videos : [];
            if (videos.length) rememberMptTask(taskId, adminId, { state: "completed", videos });
          }
          if (!videos || videos.length <= fileIndex) {
            return "Vídeo não encontrado ou índice inválido.";
          }
          audit("moneyprinter.preview", { taskId, fileIndex, principal: who(ctx.principal) });
          return `URL autenticada de preview (JARVIS): /api/moneyprinter/${taskId}/${fileIndex}\nRequer sessão ou token com media:read; suporta Range requests.`;
        } catch (e) {
          return `Erro ao obter preview: ${e.message}`;
        }
      },
    },
    {
      name: "studio_generate",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Gera uma imagem de forma local (stable-diffusion.cpp) no Estúdio. Retorna o id do job; nada é enviado para fora da máquina.",
          params: {
            prompt: "string",
            negative_prompt: "string",
            model: "string",
            width: "number",
            height: "number",
            steps: "number",
            seed: "number",
          },
        },
      handler: async (input, ctx, { adminId, s }) => {
        try {
          const job = createStudioJob(adminId, input);
          startStudioJob(adminId, job.id);
          return `Job do Estúdio criado: ${job.id} (${job.width}x${job.height}, modelo ${job.model}). Acompanhe com studio_status.`;
        } catch (e) {
          if (e instanceof StudioError) return `Estúdio: ${e.code}.`;
          return "Estúdio: falha ao criar o job.";
        }
      },
    },
    {
      name: "studio_status",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Lista os jobs do Estúdio (ou detalha um job_id). Mostra status, modelo e asset gerado — sem expor caminchos internos.",
          params: { job_id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        if (input.job_id) {
          const job = getStudioJob(adminId, input.job_id);
          if (!job) return "Job não encontrado.";
          return `Job ${job.id}: ${job.status}${job.error ? ` (${job.error})` : ""}${job.assetId ? ` | asset ${job.assetId}` : ""}`;
        }
        const jobs = listStudioJobs(adminId, { limit: 10 });
        if (!jobs.length) return "Nenhum job no Estúdio.";
        const status = studioStatus();
        const lines = jobs.map((j) => `- ${j.id}: ${j.status} (${j.width}x${j.height}, ${j.model})`);
        return `${status.configured ? "Motor configurado." : "Motor NÃO configurado (falha fechada)."}\n${lines.join("\n")}`;
      },
    },
    {
      name: "social_create_post",
      scope: "media:generate",
      d9: false,
      def: {
          description:
            "Cria um rascunho de publicação social a partir de um tutorial ou imagem do Estúdio. Não publica: o envio exige social_publish + aprovação humana (D9).",
          params: {
            provider: "string",
            format: "string",
            title: "string",
            description: "string",
            tags: "string[]",
            source_kind: "string",
            source_id: "string",
          },
        },
      handler: async (input, ctx, { adminId, s }) => {
        try {
          const post = createSocialPost(adminId, input);
          return `Rascunho social criado: ${post.id} (${post.provider}/${post.format}). Publicar exige aprovação humana: use social_publish.`;
        } catch (e) {
          if (e instanceof SocialError) return `Publicação social: ${e.code}.`;
          return "Publicação social: falha ao criar o rascunho.";
        }
      },
    },
    {
      name: "social_publish",
      scope: "media:publish",
      d9: false,
      def: {
          description:
            "Enfileira APROVAÇÃO HUMANA (D9) para publicar um post no YouTube ou Instagram. A ferramenta nunca publica diretamente; a publicação real acontece só depois da aprovação, com revalidação de conexão e conteúdo.",
          params: { post_id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        const post = getSocialPost(adminId, input.post_id);
        if (!post) return "Post não encontrado.";
        if (!["draft", "failed"].includes(post.status))
          return `Post não publicável no estado atual (${post.status}).`;
        let fingerprint;
        try {
          fingerprint = socialFingerprint(adminId, post);
        } catch (e) {
          return `Publicação social: ${e instanceof SocialError ? e.code : "source_invalid"}.`;
        }
        const approvalId = queueApproval(
          {
            command: `publicar ${post.provider} "${post.title || post.id}"`,
            action: {
              kind: "social_publish",
              postId: post.id,
              provider: post.provider,
              fingerprint,
            },
          },
          adminId,
          ctxCorrelation(ctx),
          ctx.workflowRunId ?? null,
        );
        markPostPending(adminId, post.id, approvalId, fingerprint);
        return `Publicação de ${post.provider} aguardando APROVAÇÃO HUMANA (approval ${approvalId}). Nada foi enviado ainda.`;
      },
    },
    {
      name: "social_status",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Lista os posts sociais (ou detalha um post_id) com status, link externo e métricas.",
          params: { post_id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        if (input.post_id) {
          const post = getSocialPost(adminId, input.post_id);
          if (!post) return "Post não encontrado.";
          return `Post ${post.id}: ${post.status} em ${post.provider}${post.externalUrl ? ` — ${post.externalUrl}` : ""}${post.error ? ` (erro: ${post.error})` : ""}`;
        }
        const posts = listSocialPosts(adminId, { limit: 10 });
        if (!posts.length) return "Nenhum post social.";
        return posts
          .map(
            (p) =>
              `- ${p.id}: ${p.provider}/${p.format} ${p.status}${p.externalUrl ? ` ${p.externalUrl}` : ""}`,
          )
          .join("\n");
      },
    },
    {
      name: "social_metrics",
      scope: "media:read",
      d9: false,
      def: {
          description:
            "Atualiza as métricas oficiais de um post já publicado (YouTube Data API / Instagram Insights).",
          params: { post_id: "string" },
        },
      handler: async (input, ctx, { adminId, s }) => {
        try {
          const metrics = await refreshSocialMetrics(adminId, input.post_id);
          return `Métricas atualizadas: ${JSON.stringify(metrics)}`;
        } catch (e) {
          if (e instanceof SocialError) return `Métricas: ${e.code}.`;
          return "Métricas: falha ao consultar o provedor.";
        }
      },
    },
  ];
}
