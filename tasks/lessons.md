# Lessons Learned & Engineering Playbook

## 2026-11-20 — Política de provedor precisa atravessar o Compose

- Contexto: política de destino exige aprovação explícita de URL e IP para sidecars privados.
- Sintoma: Ollama padrão falhava fechado mesmo quando o operador configurava as variáveis no host.
- Causa raiz: os serviços Compose não repassavam as variáveis de confiança ao processo.
- Regra para não repetir: ao adicionar configuração de segurança, verificar cada entrypoint de execução e seus valores por omissão; nunca autorizar DNS privado automaticamente.
- Verificação: `tests/compose-provider-policy.test.mjs` renderiza ambos os Compose em ambiente isolado e testa os valores e a recusa de DNS não autorizado.
- Guarda de recorrência: os testes falham se as variáveis deixarem de ser propagadas ou tiverem confiança implícita.

## 2026-11-19 — Testes que interceptam globalThis.fetch param de ver o transporte real

- Contexto: hardening do transporte de provedores (`server/provider-transport.js`) trocou `fetch` global por `http.request` com `lookup` controlado.
- Sintoma: 10+ testes de provedor falharam com `getaddrinfo EAI_AGAIN ollama-llm` — os stubs de `globalThis.fetch` nunca eram chamados.
- Causa raiz: os testes simulavam a rede no cliente (`globalThis.fetch`), mas o código passa a usar o cliente HTTP do Node diretamente; o ponto de injeção mudou.
- Regra para não repetir: testes de rede devem estabilizar o SERVIDOR (fixture HTTP em 127.0.0.1 + `JARVIS_TRUSTED_PROVIDER_URLS`) ou usar o ponto de injeção real (`fetchFn` em `runAgent`/`testProvider`), nunca o `fetch` global.
- Verificação: suíte completa 1111/1112 passando em banco temporário; lint e tsc idênticos ao baseline.
- Guarda de recorrência: `tests/provider-fixture.mjs` concentra o padrão; novos testes de provedor devem usá-lo.

## 1. Node.js HTTP Keep-Alive Timeout & Undici Connection Pooling on Windows
- **Sintoma:** `TypeError: fetch failed` em requisições HTTP locais (`fetch(base + path, { method: "POST" })`) em testes longos no Windows.
- **Causa Raiz:** O `http.Server` do Node possui por padrão `keepAliveTimeout = 5000` (5 segundos). Quando testes realizam processamento local ou pausas entre requisições que excedem 5 segundos, o servidor fecha o socket TCP inativo. No Windows (Winsock), o pool de conexões do Undici tenta reutilizar o socket fechado, sofrendo `ECONNRESET`. Como o método era `POST` (não-idempotente), o Undici não realiza retry automático e lança `TypeError: fetch failed`.
- **Regra de Prevenção:**
  1. Configurar explicitamente `keepAliveTimeout = 60_000` e `headersTimeout = 65_000` no servidor HTTP retornado por `createApp()`.
  2. Em testes com suites longas e múltiplos nós/passos, utilizar `connection: "close"` no cliente de teste ou implementar retry transparente em erros de socket transitórios.

## 2. Finalização de investigação REA: evidência e estados terminais

- **Sintoma:** o teste de REA aguardava 4 minutos, a investigação continuava `running` e a reexecução idempotente falhava porque esperava `completed`.
- **Causa raiz:** três bloqueios encadeados. `resolveApproval` devolvia apenas `{ output, status }`, então `index.js` nunca via `reaEvidence` e não chamava `finalizeReaInvestigation`. O finalizador validava `action.projectId`, campo que `queueReaApproval` nunca gravava. Por fim, `updateInvestigationStatus` tentava atualizar `investigations.evidence_id`, coluna inexistente no schema v37; a relação correta é `evidence.investigation_id`.
- **Regra de prevenção:** propagar o resultado estruturado da ferramenta até o finalizador; derivar o projeto da investigação, não do payload de aprovação; e nunca gravar colunas que não existem no schema. Inserir evidência e concluir a investigação na mesma transação.
- **Verificação que prova a correção:** `tests/engineering-phase1.test.mjs` conclui em menos de 1 s com `completed`, `evidence_id` derivado e exatamente uma evidência; o teste de falha controlada confirma rollback e estado `failed`.
- **Guarda de recorrência:** o teste cobre segunda solicitação durante `running`, reexecução após `completed`, vínculo `evidence.investigation_id` e falha de persistência sem evidência órfã.

## 3. REA real: PATH do host não é o PATH do container

- **Sintoma:** `command -v rea` retorna vazio no host, mas a integração funciona no container.
- **Causa raiz:** o binário global do npm está em `~/.local/node-v22.22.2-linux-x64/bin/rea`
  (fora do `PATH` padrão do host); a imagem instala o mesmo pacote em `/usr/local/bin/rea`.
- **Regra de prevenção:** antes de testar REA no host, confirme `command -v rea` e
  `readlink -f "$(command -v rea)"` com o mesmo `PATH` do serviço. Se necessário, prefixe
  `~/.local/node-v22.22.2-linux-x64/bin` ao `PATH`; sem isso, o spawn falha com `ENOENT`.
- **Verificação que prova a correção:** teste Engineering com REA real passou 15/15 em banco
  temporário; `/rea` real passou 10/10; artefatos de 206.828 e 139.118 bytes, respectivamente.
- **Guarda de recorrência:** a documentação de configuração registra o caminho do host e do
  container, e o teste real é executado com o binário resolvido explicitamente.

## 4. Comandos Shell e Compatibilidade Multiplataforma (Windows vs POSIX)
- **Sintoma:** Falha em `run_command` com `'touch' não é reconhecido como um comando interno ou externo` em ambientes Windows onde ferramentas POSIX não estão no `PATH`.
- **Causa Raiz:** `touch` e utilitários Unix não são comandos nativos do `cmd.exe` do Windows.
- **Regra de Prevenção:**
  1. Testes de ponta a ponta que executam comandos do host através de `run_command` devem prover shims seguros de plataforma (ex.: `touch.cmd` delegando para script `node -e fs` em diretório temporário no `PATH`) para garantir paridade 100% verde tanto no Linux quanto no Windows sem depender de binários externos pré-instalados.

## 3. Precisão de Ponto Flutuante em Timestamps de Legendas (.SRT)
- **Sintoma:** Timestamp de legenda gerado com `00:00:07,799` em vez de `00:00:07,800` a partir de `seconds = 7.8`.
- **Causa Raiz:** No JavaScript (IEEE-754), `(7.8 % 1) * 1000` resulta em `799.9999999999996`. O uso de `Math.floor()` truncava o milissegundo para 799 em vez de 800.
- **Regra de Prevenção:**
  1. Em geradores de formato de tempo para SRT/VTT (`hh:mm:ss,ms`), utilizar sempre `Math.round((seconds % 1) * 1000)` para calcular frações de milissegundos com arredondamento seguro.

## 4. Constraint CHECK de Tipos de Recursos na Tabela Ownership
- **Sintoma:** `CHECK constraint failed: resource_type IN (...)` ao tentar registrar novos recursos generativos com tipo não listado no DDL da tabela `ownership`.
- **Causa Raiz:** A tabela `ownership` do JARVIS restringe estritamente `resource_type` por design de segurança Zero-Trust para prevenir injeção de tipos invisíveis ou privilégios espúrios.
- **Regra de Prevenção:**
  1. Novos motores ou subprocessos (como o Lemo-Opuscar) devem mapear seus artefatos a tipos de recursos canônicos já autorizados no CHECK constraint (ex.: `studio_video_job`), a menos que uma migração formal versionada seja explicitamente planejada e auditada em `server/migrations.js`.

## 5. Singleton ESM e Isolamento de Estado em Suítes de Testes Node.js
- **Sintoma:** `ensureBootstrap()` retornando `null` ou `AuthError: invalid_credentials` ao executar múltiplos testes em sequência (`node --test tests/reach.test.mjs tests/opuscar.test.mjs`).
- **Causa Raiz:** O módulo `server/db.js` é um singleton no runtime ESM do Node. Quando múltiplos arquivos de teste rodam no mesmo processo, o primeiro inicializa o banco e consome o bootstrap. O segundo arquivo compartilha a mesma instância de banco.
- **Regra de Prevenção:**
  1. Testes de ferramentas que dependem de autorização devem utilizar objetos de contexto de serviço explícitos (`{ principal: { type: 'service', adminId: '...', scopes: [...] } }`) em vez de tentar reinicializar o bootstrap de admin repetidamente.

## 6. Sincronização Obrigatória de Metadados de Ferramentas (`TOOL_META` em `server/diagnostics.js`)
- **Sintoma:** `DiagnosticsError: metadado ausente para a ferramenta reach_search` / `TOOL_META sem entrada para ...` durante a coleta de diagnósticos de telemetria em `tests/telemetry-diagnostics-a5.test.mjs`.
- **Causa Raiz:** Toda ferramenta declarada em `TOOL_DEFS` (`server/tools.js`) é auditada pelo subsistema de inventário e diagnósticos (`server/diagnostics.js`). Quando novas ferramentas são adicionadas sem sua respectiva entrada em `TOOL_META`, o pipeline de diagnósticos falha fechado.
- **Regra de Prevenção:**
  1. Ao introduzir qualquer nova ferramenta em `TOOL_DEFS`, registrar imediatamente a entrada correspondente em `TOOL_META` (`server/diagnostics.js`), detalhando `nome`, `portao`, `deps`, `limites` e `testes` associados.

## 7. Conformidade com Schema v38 e Exportação de Metadados de Provedores
- **Sintoma:** `TypeError: Cannot read properties of undefined (reading 'freellm')` em testes de ciclo de vida ao auditar `PROVIDER_NOMES`.
- **Causa Raiz:** Constantes de mapeamento de provedores (`PROVIDER_NOMES`) eram internas a `server/diagnostics.js`. Ao auditar integrações com novos provedores locais (como FreeLLM-Local), a ausência de exportação impede a validação determinística.
- **Regra de Prevenção:**
  1. Exportar `PROVIDER_NOMES` e estruturas canônicas em `server/diagnostics.js`.
  2. Ao validar migrações do SQLite, atestar contra a versão alvo do repositório remoto (`targetVersion() === 38`) com backup verificado e integridade via `PRAGMA integrity_check`.

## 8. Padronização de Portas de Serviço e Mapeamento de Ownership para Motores de Vídeo
- **Sintoma 1:** Portas de painel e serviços com divergência entre desenvolvimento e produção (`8080` dev vs `8090` produção no container / Tailscale).
- **Causa Raiz 1:** Em desenvolvimento local, o Vite roda por padrão na porta `8080`. Em ambiente de produção e deploy Docker (`docker-compose.yml`, `docs/ARQUITETURA.md`, `nginx-app`), o painel é servido na porta `PANEL_PORT = 8090` interno, isolado no container sem publicação direta no host.
- **Regra de Prevenção 1:** Scripts de ciclo de vida (`boot.mjs`, `stop-services.mjs`, `cli-doctor.mjs`) devem suportar e reconhecer explicitamente `PANEL_PORT` (`8090` em produção, `8080` em desenvolvimento), e o comando de encerramento (`npm run stop`) deve varrer as portas `7777`, `8080` e `8090`.
- **Sintoma 2:** `CHECK constraint failed: resource_type IN (...)` ao tentar usar tipo de recurso não registrado no DDL da tabela `ownership` (como `montage_job`).
- **Causa Raiz 2:** A tabela `ownership` possui uma constraint CHECK fechada para evitar poluição ou vazamento de privilégios.
- **Regra de Prevenção 2:** Módulos de renderização programática e vídeo (como OpenMontage) devem associar seus jobs ao tipo canônico pré-autorizado `studio_video_job`, garantindo isolamento total por `adminId` sem violar a integridade referencial do SQLite.

## 9. Requisitos de CI, Isolamento de Symlinks no Windows e Validação de Contrato de Ferramentas
- **Sintoma:** Falha no GitHub Actions CI (`ubuntu-latest` e `windows-latest`) após introdução de novas rotas e ferramentas (`npm run lint` falhando com violações de formatação e `any`; `diagnostics` falhando por contagem fixa de ferramentas; `symlink` falhando com `EPERM` no Windows).
- **Causa Raiz:**
  1. ESLint e Prettier exigem aderência estrita de tipos e formatação antes do merge;
  2. Testes de diagnóstico possuíam asserção rígida de contagem (`equal(length, 51)`), precisando de atualização ao registrar novas ferramentas canônicas (57 ferramentas após Montage e MoneyPrinterTurbo);
  3. No Windows, criação de symlinks requer privilégios elevados, lançando `EPERM` quando executado em modo não-desenvolvedor;
  4. Testes que invocam `bash` diretamente falham no Windows caso o WSL não esteja ativado ou em execução.
- **Regra de Prevenção:**
  1. Executar bateria de verificação completa localmente (`npm run lint`, `npx tsc --noEmit`, `npx vitest run`, `node --test tests/*.test.mjs`, `npm run eval:agents`, `npm run doctor`) antes de promover commits para o branch `main`.
  2. Tratar `EPERM` e `ENOTSUP` de forma resiliente em testes que usam symlinks em plataformas Windows.
  3. Proteger testes que necessitam de interpretador POSIX bash com skip condicional quando não houver ambiente bash funcional no host.

## 11. Validação de Entrada e Confinamento de Diretórios em Módulos de Mídia (A-01)
- **Sintoma:** Possibilidade de criação de diretórios arbitrários fora de `data/moneyprinter/` via injeção de path traversal (`..`, `/`, `\`) no parâmetro `projectId`.
- **Causa Raiz:** O sanitizador `validateStructuredCommand` validava parâmetros como `path` e `customPath`, mas omitia a chave `projectId`, e `dispatchMoneyPrinterCommand` chamava `mkdirSync` antes de checar ownership com `owns()`.
- **Regra de Prevenção:**
  1. Qualquer parâmetro que participe da composição de caminhos de arquivos (`join(...)`) deve ser validado com regex estrito (ex.: `^[a-zA-Z0-9_-]{1,64}$`) e sanitizado contra metacaracteres e sequências `..`.
  2. Validações de controle de acesso e ownership (`owns(adminId, ...)`) devem ser executadas **antes** de qualquer operação de I/O em disco ou criação de diretórios.

## 12. Princípio Fail-Closed em Motores de Vídeo e Renderizadores (A-02, A-03, A-04)
- **Sintoma:** Em caso de indisponibilidade de serviços externos ou dependências de compilação de vídeo (como MoneyPrinterTurbo offline ou ausência de renderizador Remotion/Opuscar), o sistema gerava arquivos de texto renomeados para `.mp4` ou FFmpeg com telas estáticas e tons senoidais, marcando o job como `ready`.
- **Causa Raiz:** Fallbacks sintéticos concebidos para testes rápidos vazaram para a lógica padrão de produção, gerando falsos positivos e corrompendo a integridade dos artefatos entregues ao usuário.
- **Regra de Prevenção:**
  1. O sistema deve operar sob **Fail-Closed**: se o motor de renderização real não estiver instalado, acessível ou configurado (via URL de worker ou binário validado), o job deve transitar para `failed` com código de erro explícito (`renderer_unconfigured`).
  2. Falsos sucessos nunca devem mascarar falhas de infraestrutura.

## 13. Adaptadores de E-mail de Produção e Proteção de Segredos (A-05)
- **Sintoma:** Uso de transporte mock sintético por padrão em ambientes de produção mascara a ausência de conectividade real e impossibilita o envio/recebimento efetivo de e-mails corporativos.
- **Causa Raiz:** O seam de transporte foi projetado de forma agnóstica, porém faltava a integração nativa com o ecossistema Cloudflare / Mailflare e o domínio corporativo `laytechc.com.br`.
- **Regra de Prevenção:**
  1. Adaptadores de transporte real (como `mail-cloudflare.js`) devem implementar estritamente o contrato (`list`, `read`, `search`, `send`, `verify`) com injeção de cliente HTTP para testes 100% offline.
  2. Tokens de runtime (`CF_TOKEN`) e credenciais de deployment nunca devem ser impressos em logs, embutidos em mensagens de erro ou commitados no repositório.
  3. Sanitização contra prompt injection e neutralização de HTML executável devem sempre ser aplicadas pelo core (`mail.js`), independente do provedor upstream.

## 14. Governança Audiovisual RAEA: Floor vs. Taste, Speech-Sync e Intercâmbio CapCut
- **Contexto:** Incorporação dos princípios de engenharia multimídia de alta retenção do ecossistema RAEA (`shinyobjectz/raea` e `raea-skills`) ao OpenMontage do J.A.R.V.I.S.
- **Princípio Floor vs. Taste:**
  1. O agente garante estritamente o **Floor** técnico objetivo: safe areas de plataformas (TikTok 108/320/120, Reels 210/310/84, Shorts 120/300/96), tempos mínimos de leitura (`0.3s/palavra + 1.0s base`), contraste WCAG (>= 3:1), limites anti-epilepsia WCAG 2.3.1 (<= 3 flashes/s), -14 LUFS e ducking de 12 dB na trilha musical.
  2. O **Taste** subjetivo (paletas, fontes, estilo de corte, tom) pertence à marca e ao usuário (`taste.ts`, `brand.json`). O agente nunca deve impor decisões arbitrárias como "cortar a cada 2 segundos" ou gerar legendas clichê ("palavra amarela com emoji pop").
- **Speech-Sync ("Cues land on words"):**
  1. Cortes de cena, animações e revelações de texto devem sincronizar com os timestamps de início e fim fonéticos da transcrição (Whisper / STT), nunca por metrônomo rígido de BPM fixo.
- **Intercâmbio de Linha do Tempo (CapCut Draft JSON):**
  1. Ao gerar vídeos pelo J.A.R.V.I.S., fornecer exportação nativa em `draft_content.json` (com tempos em microssegundos `1s = 1.000.000 µs`), separando faixas de vídeo/canvas, texto/legendas e áudio, permitindo refinamento manual no CapCut Desktop/Mobile sem recompilação.

## 15. Docker Compose e Buildx em Sessões SSH Não-Interativas (`futex_do_wait` e Flag `--no-build`)
- **Sintoma:** Execução de `docker compose up -d` ou `docker compose build` via SSH não-interativo (`has-tty=false`) trava indefinidamente em chamada de sistema `futex_do_wait`.
- **Causa Raiz:** O plugin CLI do Docker Buildx/Bake tenta ler pipes do terminal interativo ou sincronizar canais gRPC do moby BuildKit quando não há TTY alocado. Ao rodar `docker compose up`, se houver seção `build:` no serviço, o Compose invoca a checagem do builder e herda o bloqueio.
- **Regra de Prevenção:**
  1. Em automações remotas via SSH sem TTY, executar o build explicitamente com `docker build --progress=plain -t <imagem> <contexto>`.
  2. Ao subir ou recriar containers com Compose após o build, utilizar sempre a flag `--no-build` (`docker compose up -d --no-deps --no-build <serviço>`).
  3. Para recriação segura sem conflito de renomeação de container no daemon, parar e remover o container anterior (`docker stop <container> && docker rm <container>`) antes de invocar o `docker compose up`.

## 16. Kayla Core: Renderização sob Demanda no Three.js e Adaptação Kokoro-82M
- **Contexto:** Implementação do Hub 1 (Kayla Core) unindo o avatar humano 3D com morph targets ARKit e voz neural Kokoro-82M.
- **Higiene de GPU e Render Loop sob Demanda:**
  1. Avatares 3D contínuos em WebGL podem saturar ciclos de GPU se rodarem a 60 FPS ininterruptos. No `Avatar3D.tsx`, o loop deve alternar dinamicamente: 25 FPS em estado `idle` (com respiração senoidal suave), elevando para 60 FPS apenas durante `speaking` e `listening`, e pausando totalmente quando a aba está em background (`document.hidden`).
- **Acessibilidade e Naming em Testes:**
  1. Ao atualizar o nome do assistente em rótulos ARIA de componentes visuais (`aria-label`), manter o termo canônico de forma contígua (`Kayla — Jarvis 3D avatar`) para compatibilidade com regexes existentes (`/Jarvis 3D avatar/i`) e garantir transições de rebranding sem quebras de suíte.
- **Desoneração de VRAM via Kokoro-82M:**
  1. O motor Kokoro-82M atinge latência inferior a 100ms rodando em CPU/ONNX com voz feminina estúdio (`pf_dora`/`af_heart`), permitindo desativar o container pesado XTTS e liberando ~2.5 GB de VRAM dedicados para inferência de visão e geração de mídia local na GPU RTX 3060.

## 17. Hub 2: Integração Mailflare Cloudflare, Cliente Inbox Interativo e Conectividade MCP
- **Contexto:** Integração com o servidor serverless Mailflare (`mailflare.laytech-ia.workers.dev`) para o domínio `contato@laytech.com.br`.
- **Roteamento de Contas e Resolução Dinâmica:**
  1. A API `/api/mail/accounts` deve listar contas configuradas de forma dinâmica e expor `cloudflare` caso a variável de ambiente `JARVIS_MAILFLARE_URL` ou `JARVIS_MAIL_TRANSPORT=cloudflare` esteja presente, mesmo antes de o admin salvar credenciais explicitamente no banco.
- **Experiência do Usuário (UI/UX) vs API:**
  1. Ferramentas integradas devem ter superfícies de uso visuais no painel (`/inbox`), provendo split-view (lista + leitura sanitizada), checkboxes para ações em massa, botão de verificação de conexão em tempo real (`testConnection`), e atalho direto para o webmail upstream.
  2. Ações de envio por agentes devem sempre transitar pela fila de rascunhos para aprovação humana (D9), enquanto a interface provê atalhos ergonômicos de 1 clique ("Responder com Kayla IA").
- **Conectividade MCP:**
  1. O endpoint `/mcp` do Mailflare provê Streamable HTTP para ferramentas de agentes autônomos. A autenticação utiliza Bearer token gerado na instância (`/api/agent/mcp-keys`), mantendo conformidade Zero-Trust sem exposição de segredos.

## 18. Desvinculação de Contas Comms, Priorização por .env e Resiliência contra 404
- **Contexto:** Erro 404 (`account_not_found`) em `/inbox` quando contas legadas/desativadas existiam no SQLite e ausência de interface de remoção.
- **Roteamento e Filtragem Defensiva:**
  1. A rota `GET /api/mail/accounts` deve filtrar rigorosamente contas salvas onde `enabled === false`, garantindo que nenhuma conta inoperante chegue ao cliente como seleção primária.
  2. Quando o host possui variáveis de ambiente ativas para um provedor (`JARVIS_MAIL_TRANSPORT=cloudflare` ou `JARVIS_MAILFLARE_URL`), esse provedor deve ser priorizado no topo (`unshift`), tornando-se o padrão imediato.
  3. Prover rota REST explícita `DELETE /api/mail/:account` sob sessão admin autenticada, aplicando `comms[account] = null` no SQLite com auditoria completa.
- **UX com Auto-Recuperação:**
  1. O cliente `/inbox` não pode travar em estado de erro: ao detectar `account_not_found`, deve renderizar um card de auto-recuperação oferecendo alternar para o provedor padrão ou desvincular a conta com 1 clique.

## 19. Unificação de Hubs e Abas Soberanas (Agenda RFC 5545, Stirling-PDF, AppFlowy e Ferramentas Docker)
- **Contexto:** Integração e reaproveitamento dos containers existentes (`caldiy:3200`, `stirling-pdf:8080`, `appflowy:3300`, `searxng:7080`, `openhands:8085`, `chatwoot:3100`).
- **Hub 3 (Agenda & Tempo):**
  1. Criação da rota dedicada `/agenda` com visualização mensal e timeline executiva diária, sincronização com Cal.diy e exportação nativa RFC 5545 iCalendar (`.ics`).
  2. Detecção automática de sobreposição de horários via SQLite `cal_conflicts`, com feedback visual e recomendações preventivas da Kayla.
- **Hub 4 (Workspace & Documentos):**
  1. Expansão de `/documentos` em abas: "Acervo & RAG Semântico", "Stirling-PDF Studio" (port 8080) e "AppFlowy Workspace" (port 3300), eliminando a fragmentação de ferramentas e viabilizando o uso interativo direto pelo painel executivo.

## 20. Hubs 8, 9 e 10: Especialistas Laytech, Visualização de Grafo e Matriz de Autonomia D9
- **Contexto:** Refinamento dos Hubs 8 (Workforce & Vibe-Coding), 9 (Knowledge Hub & Memória Contínua) e 10 (Governança, Políticas D9 e FinOps).
- **Workforce de Especialistas (Hub 8):**
  1. O catálogo de especialistas foi ampliado para 10 templates oficiais integrando as personas de engenharia da Laytech (`security-auditor`, `devops-architect`, `quant-analyst`, `frontend-craft`), com filtros rápidos de categoria e presets de objetivos de 1 clique, eliminando a barreira de configuração manual de JSON.
  2. Testes de integridade de templates (`tests/workforce-core.test.mjs`) validam rigorosamente que nenhum especialista recebe wildcard (`*`) e que escopos e ferramentas respeitam o princípio do menor privilégio sob fail-closed.
- **Topologia Semântica e Grafo de Conhecimento (Hub 9):**
  1. A navegação do Knowledge Hub foi dividida em abas soberanas: "Acervo & Fontes", "Grafo de Conhecimento" e "Q&A Semântico RAG".
  2. O visualizador de grafo utiliza renderização topológica pura em SVG com nós orbitais interativos (Hub Central, Bibliotecas, Notebooks e Fontes) e inspetor lateral com atalho de navegação em 1 clique, garantindo 0 dependências pesadas externas e 100% de compatibilidade em testes de JSDOM/Vitest ao manter o acervo padrão montado no estado inicial.
- **Governança Dual-Key e Matriz de Autonomia D9 (Hub 10):**
  1. Em `/policies`, a interface foi enriquecida com a "Matriz de Autonomia D9", provendo controle direto de 1 clique (`Permitir`, `Requer Aprovação D9`, `Bloquear`) sobre ferramentas críticas (`run_command`, `send_email`, `crawl_web`, `delegate_agent`, `moneyprinter_generate`), persistindo de forma transparente no SQLite com invalidação atômica de cache.
  2. O simulador de decisão ganhou cenários rápidos de teste para validação imediata de regras, enquanto `/custos` expõe a telemetria de economia do Kokoro-82M (0 USD / ~2.5 GB VRAM poupados).

## 21. Implantação e Homologação dos 10 Hubs no Host Físico com GPU RTX 3060
- **Contexto:** Subida da release `assistente-pessoal:1.12.0` (commit `8051582`) no host `100.87.104.126`.
- **Desoneração Real de VRAM com Kokoro-82M:**
  1. O encerramento definitivo do container XTTS e a adoção do motor Kokoro em CPU/ONNX reduziu a alocação de VRAM de ~7.460 MiB para 4.961 MiB (apenas SD-Turbo e Whisper ativos), liberando 7.327 MiB de VRAM para inferência local concorrente na NVIDIA RTX 3060 12GB.
- **Roteamento Nginx e Portas Locais dos Hubs:**
  1. O Nginx no host opera na porta 80 com proxy para o painel Nitro (`:8090`) e API (`:7777`), com terminação TLS na borda Cloudflare (`jarvis.laytech.com.br`).
  2. Todos os containers integrados respondem com sucesso: Cal.diy (`:3200`), AppFlowy (`:3300`), Stirling-PDF (`:8080`), SearXNG (`:7080`), OpenHands (`:8085`) e MoneyPrinterTurbo (`:8081`).

## 22. Correções Operacionais: Serialização JSON, Stirling-PDF, Download de Mídia e Nginx Reverse Proxy
- **Contexto:** Ajustes finos após feedback do operador em produção.
- **Serialização de Payload em api() (Bridge):**
  1. No helper `src/lib/bridge.ts`, objetos puros enviados como `body` ao `fetch` nativo são convertidos para string via `JSON.stringify`, prevenindo envio acidental de `"[object Object]"` e erros `400: invalid_json` em rascunhos de e-mail e agendamento.
- **Stirling-PDF & Cards Acionáveis:**
  1. Acesso reconfigurado para a URL oficial pública `https://stirling.laytech.com.br` com terminação TLS e os 6 cards (Mesclar, Dividir, OCR, Comprimir, Converter, Senhas) transformados em links diretos para cada ferramenta `/merge-pdfs`, `/split-pdf`, etc.
- **Resiliência no Download de Imagens Geradas:**
  1. Em `src/routes/estudio.tsx`, substituição do link direto para `blob:` temporário por handler de download assíncrono sob demanda com feedback por toast e retenção de URLs em ref, impedindo que o polling de status revogue o blob prematuramente.
- **MoneyPrinterTurbo Async Render Engine:**
  1. Em `server/moneyprinter.js`, `executeTaskRender` alinhado ao contrato oficial do MPT v1.3.10 (`POST /api/v1/videos` com pooling em `GET /api/v1/tasks/{task_id}`), sanando o erro 404 em `/api/v1/video/generate` que travava tarefas em 10% de progresso.
- **Nginx Reverse Proxy para Serviços Internos:**
  1. Criação de rotas `/services/caldiy/`, `/services/appflowy/`, `/services/chatwoot/`, `/services/openhands/`, `/services/moneyprinter/` e `/services/searxng/` no Nginx, permitindo acesso seguro e unificado sob `https://jarvis.laytech.com.br` sem expor portas brutas ao host.

## 23. Roteamento de Redirecionamentos de Terceiros, Purga de Jobs e SearXNG no Deep Research
- **Contexto:** Homologação e correção de desvios operacionais relatados pelo usuário nos Hubs de Comunicação, Workspace, Deep Research e Estúdio Criativo (`jarvis.laytech.com.br`).
- **Resolução de Redirecionamentos de Upstreams no Nginx:**
  1. Softwares integrados de terceiros (Chatwoot, Cal.diy, OpenHands, AppFlowy) frequentemente emitem redirecionamentos HTTP 301/302/307 para caminhos na raiz do host (`/installation/onboarding`, `/auth/login`, `/canvas/`, `/app/`) e requisitam assets próprios (`/packs/`, `/_next/`, `/static/`).
  2. A declaração dessas rotas específicas no bloco `server_name jarvis.laytech.com.br` do Nginx sanou os erros 404 de visualização sem colidir com as rotas do frontend SPA (Nitro/TanStack Router).
- **Roteamento Soberano Stirling-PDF (:8080 vs Domínio):**
  1. A tentativa de acessar portas internas Tailscale (`100.87.104.126:8080`) causava `ERR_CONNECTION_REFUSED`. A ponte foi unificada via domínio soberano `https://stirling.laytech.com.br` (com proxy para `stirling-pdf:8080` e suporte adicional em `/services/stirling/`), com todos os cards acionáveis mapeados diretamente para as ferramentas da suíte.
- **Deep Research & SearXNG Híbrido:**
  1. Adição da variável de ambiente `JARVIS_SEARXNG_URL=http://odysseus-searxng-1:8088` no container, permitindo que o motor de pesquisa consulte diretamente o nó local SearXNG com 40+ fontes instantâneas e sem bloqueios de scraping.
  2. Implementação das rotas de exclusão de pesquisa (`DELETE /api/research/:id`), cópia de relatório em Markdown e exportação `.md`.
- **Estúdio Criativo (Jobs com Falha, Download e Deleção em Lote):**
  1. Disponibilização do botão "Limpar Falhas" (`POST /api/studio/jobs/clear-failed` e `POST /api/studio/video/jobs/clear-failed`) para expurgar execuções com erro de motor (engine_error/benchmarks antigos).
  2. Adição de controle de seleção em lote com checkboxes e deleção individual/massa na Galeria (`DELETE /api/studio/assets/:id`), além de suporte a Content-Disposition nativo para download de arquivos de mídia.

## 24. Mailflare `mailboxId`, Chatwoot v4 Vite/Router e AppFlowy Base URL + GoTrue
- **Contexto:** Correção de três falhas em produção: tela branca ao abrir Chatwoot Desk pós-cadastro, erro 502 ao enviar rascunho de e-mail via Cloudflare Mailflare e erro 404/conexão ao criar conta/entrar no AppFlowy Web.
- **Cloudflare Mailflare (`POST /api/v1/send`):**
  1. O contrato Zod do worker Mailflare exige o campo `mailboxId` no envio (`POST /api/v1/send`) e retorna mensagens com os campos `fromAddr`, `read`, `textBody` e `htmlBody`.
  2. Sem `mailboxId`, o worker devolvia 400, que o núcleo de e-mail convertia em `MailError(502)`, levando a Cloudflare a substituir o JSON por uma página HTML `502 Bad Gateway`.
  3. Em `server/mail-cloudflare.js`, passamos a ler `JARVIS_MAILFLARE_MAILBOX_ID` (ou `account.mailboxId`) com autodescoberta automática via `GET /api/v1/messages?limit=1` e cache em memória, além de normalizar `fromAddr`/`read`/`textBody`/`htmlBody`.
  4. Em `server/index.js`, `POST /api/mail/drafts` passou a aceitar contas resolvidas por `resolveAccount` (`.env`), não apenas contas salvas em `admin_settings`.
- **Chatwoot Desk v4 (Tela Branca e `FRONTEND_URL`):**
  1. O Chatwoot v4 serve seus bundles via `/vite/` (não apenas `/packs/`), autentica via `/auth/sign_in` + `/api/v1/` + `/cable` e usa Vue Router a partir de `/app/login` e `/app/accounts/...`. Abrir `/services/chatwoot/` deixava o Vue Router sem rota e sem JS `/vite/`, resultando em página branca.
  2. Atualizado `CHATWOOT_FRONTEND_URL=https://jarvis.laytech.com.br`, redirecionado `/services/chatwoot/` para `/app/login` e mapeados `/vite/`, `/app/login`, `/app/accounts/`, `/app/auth/`, `/auth/sign_in`, `/api/v1/`, `/rails/`, `/brand-assets/` e `/cable` no Nginx.
  3. Confirmado no Postgres do Chatwoot que o SuperAdmin `contato@laytech.com.br` já possui `confirmed_at` preenchido (dispensa e-mail de confirmação).
- **AppFlowy Collaborative Workspace (`/login`, `/gotrue/` e `APPFLOWY_BASE_URL`):**
  1. Com `APPFLOWY_BASE_URL=http://127.0.0.1:3300`, o frontend web tentava enviar signup/login para `http://127.0.0.1:3300/gotrue`, falhando em navegadores remotos, além de redirecionar para `/login?action=signUpPassword...` (404 no Nginx).
  2. Atualizado `APPFLOWY_BASE_URL=https://jarvis.laytech.com.br` (mantendo `GOTRUE_MAILER_AUTOCONFIRM=true`) e mapeados `/login`, `/gotrue/`, `/ws`, `/minio/`, `/minio-api/`, `/static/`, `/app/` e os endpoints exclusivos `/api/(workspace|user|file_storage|...)` no Nginx sem colisão com Kayla ou Chatwoot.

## 2026-12-01 — Prova HMAC precisa cobrir criação E decisão

- Contexto: torneio de aprovações com prova HMAC durável (v40) e prova de resolução humana (v41).
- Sintoma: tick aceitava nó adulterado para `completed` usando apenas a prova de criação; claim ignorava prova quando `isFreshApproval` era true.
- Causa raiz: a prova autenticava a criação da aprovação, não a decisão humana que a autorizou.
- Regra para não repetir: cada transição de estado que autoriza efeito externo precisa de sua própria prova HMAC, verificada dentro da transação de claim — nunca antes dela.
- Verificação: testes de adulteração de status, prova copiada entre IDs, e aprovação criada vs. resolvida em processos distintos.
- Guarda de recorrência: `tests/approval-proof-durable.test.mjs` e `tests/wf-security.test.mjs`.

## 2026-12-01 — Recovery de boot não pode assumir que o executor morreu

- Contexto: recovery de boot marcava runs `running` como `unknown` usando `activeWfRuns` local ao processo; outra instância ainda podia estar executando.
- Sintoma: dois processos podiam executar o mesmo workflow, inclusive nós com efeitos externos.
- Causa raiz: `Map` em memória não prova que o executor de outro processo morreu.
- Regra para não repetir: no boot, nunca alterar `running` automaticamente sem prova de morte do executor (lease persistente ou PID check). Expor sinal para o operador.
- Verificação: teste com dois processos — o segundo boot não altera o run ativo do primeiro.
- Guarda de recorrência: `tests/wf-approval-atomic.test.mjs` e doc `docs/workflow-recovery-conservador.md`.

## 2026-12-01 — Bootstrap de master.key deve preceder qualquer mutação

- Contexto: entrypoint criava `gigabrain/` antes de a API validar a chave; uma restauração sem chave alterava o volume antes de falhar.
- Sintoma: instalação nova com diretório auxiliar pré-existente entrava em loop de `master_key_missing`.
- Causa raiz: validação da chave acontecia tarde (no import de `db.js`), depois de mutações no volume.
- Regra para não repetir: validar ou criar a chave ANTES de abrir o SQLite, executar migrações ou criar qualquer diretório persistente.
- Verificação: teste com entrypoint real: diretório vazio cria chave; diretório com banco e sem chave falha sem mutar.
- Guarda de recorrência: `tests/container-master-key-preflight.test.mjs` e `tests/master-key-fresh-install.test.mjs`.

## 2026-11-29 — Ensaio de migração muta o backup usado como pristine

- Contexto: gates de backup/migração/rollback para o deploy 1.13.0.
- Sintoma: a cópia "pristine" usada no ensaio de rollback estava em v41 — o container de ensaio montou o mesmo diretório e o migrador o alterou.
- Causa raiz: montar o diretório de backup em um container da versão candidata executa migrações nele.
- Regra para não repetir: backup pristine é somente leitura para ensaios; faça uma segunda cópia para qualquer teste que boot o serviço, e revalide `PRAGMA user_version` antes de cada uso.
- Verificação: rollback reconstruído a partir do backup v38 verificado criado pelo próprio migrador; imagem 1.12.1 subiu saudável com schema 38.
- Guarda de recorrência: checklist de deploy (backup → ensaio em cópia separada → rollback → só então produção).

## 2026-11-29 — Feature branch deve integrar hotfixes de produção antes do deploy

- Contexto: produção rodava 1.12.1 (hotfix/1.12.1) enquanto develop não continha o hotfix de segurança 576e48b.
- Sintoma: a feature baseada em develop regressaria o hardening de provider transport/hostpolicy no deploy.
- Causa raiz: hotfix não foi mergeado de volta para develop (Git Flow exige merge em main E integração).
- Regra para não repetir: antes de qualquer deploy, comparar a imagem em produção (label `org.opencontainers.image.revision`) com a base da feature e integrar o que faltar.
- Verificação: merge --no-ff do hotfix/1.12.1 na feature; suíte 1159/1159 pós-merge; conflitos de runShell resolvidos combinando taskkill Windows com espera limitada/unknown.
- Guarda de recorrência: passo "inventário de produção" no checklist de deploy.
