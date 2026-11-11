# Integração do WanGP ao Estúdio do AssistentePessoal

**Decisão proposta.** Usar o WanGP como provedor local de clipes generativos. O Estúdio recebe o pedido, acompanha a execução e registra o MP4 como um ativo do usuário. O fluxo de edição consome esse ativo para cortar, legendar, compor e exportar. A primeira entrega cobre uma imagem de referência transformada em um clipe curto e sua importação para edição.

## O que o código permite reaproveitar

| Componente existente | Uso na integração | Trabalho necessário |
|---|---|---|
| Estúdio web e `server/studio.js` | Tela, autenticação, histórico, cancelamento e galeria | A tela hoje renderiza a galeria com `<img>`. Os jobs são de imagem, com `provider = sd_cpp` no schema. Adicionar formulário de vídeo, progresso e player autenticado. |
| `studio_assets` | Registro e entrega do clipe | Já admite `kind = video` e a rota transmite o arquivo com controle de propriedade. Acrescentar importação validada e vínculo explícito com o job de vídeo. |
| `server/video/editor.py` | Corte, concatenação, redimensionamento, áudio e legendas via FFmpeg | Ligar uma operação fixa de corte ao fluxo do Estúdio. O arquivo contém rotinas de edição, mas nas rotas do Estúdio revisadas não apareceu uma chamada a elas. Verificar a disponibilidade do executor no container antes de ampliar o conjunto de ações. |
| `generator.py` e `hyperframes.py` | Composição de clipes com títulos, gráficos e templates | São wrappers de Remotion e Hyperframes. A disponibilidade depende dos respectivos runtimes e merece homologação separada. |
| `media-worker/worker.mjs` | Referência para confinamento e inspeção de mídia | Hoje oferece probe, áudio e thumbnail. Usar esse padrão para uma operação fixa de corte e normalização ou criar um executor de edição com o mesmo isolamento. |
| MoneyPrinterTurbo | Produção de vídeo a partir de roteiro, com montagem, voz e legendas | Considerar em uma segunda etapa a importação de um clipe gerado para um job do MPT, se a API da versão instalada aceitar esse insumo. `media_tasks` hoje só admite `moneyprinter`. |
| Publicação social | Fluxo posterior de revisão do arquivo final | Manter a aprovação D9 e a validação do conteúdo aprovado. No código revisado o catálogo do YouTube aceita tutoriais, enquanto o do Instagram inclui ativos do Estúdio. Qualquer ampliação precisa de teste próprio. |

O ganho imediato é usar uma imagem do Estúdio, uma arte ou um quadro de referência para criar B-roll e planos de transição. Texto para vídeo amplia esse repertório quando o primeiro perfil estiver estável. Edição generativa com máscara, continuação de cenas e aumento de resolução são candidatos posteriores. Para preservar a tomada, a edição produz um novo ativo e mantém o original disponível.

## Escolha da interface WanGP

| Interface | Aplicação recomendada | O que validar |
|---|---|---|
| CLI headless `wgp.py --process` | Prova de conceito com JSON exportado do WanGP, incluindo `--dry-run` | Compatibilidade do preset, saída real, tempo a frio, pico de memória e comportamento de encerramento. |
| API Python `shared.api` | Serviço local de geração em produção interna | `init()` com sessão reutilizável, `submit_task()`, eventos de progresso, `result()` e `cancel()`. Cancelamento é cooperativo. O adaptador precisa persistir os recibos e reconciliar os jobs após reinício. |
| MCP v2.1 | Alternativa para um WanGP dedicado que já esteja em operação | Oferece preflight, `request_id` idempotente, consulta, cancelamento, recibos de recuperação e transferência de arquivos. Os workspaces não substituem o ownership do Jarvis. Manter o servidor privado e restringir a interface usada pelo backend. |

O caminho proposto começa pela CLI para validar a GPU e os modelos. Depois, o backend Node chama um serviço Python local com contrato pequeno, isolando PyTorch, CUDA e as dependências do WanGP. Se a equipe já operar uma instância WanGP MCP dedicada, vale comparar o custo desse adaptador com o uso dos recibos do MCP antes de implementar a persistência do worker.

```mermaid
flowchart TD
  UI["Estúdio do Jarvis"] --> J["API do Jarvis e jobs persistidos"]
  J --> G["Worker local com WanGP"]
  G --> V["Validação e importação do MP4"]
  V --> A["Galeria com acesso autenticado"]
  A --> E["Corte, composição e exportação"]
```

## Entregas em ordem

| Etapa | Trabalho | Critério de aceite |
|---|---|---|
| 0. Prova de conceito | Inventariar GPU, VRAM, RAM, disco, driver e runtime de container. Fixar o commit do WanGP, versões e pesos. Exportar um preset de imagem para vídeo, validar com CLI e rodar três referências representativas. | Três MP4s reproduzíveis com parâmetros e medições registrados. Escolher um perfil que caiba na máquina com margem para os serviços de voz. |
| 1. Worker local | Implementar adaptador Python com health/readiness, catálogo de presets instalados, geração, status e cancelamento. Manter uma geração por GPU. Proteger o canal interno e limitar entradas e saídas por job. | Integração de contrato com provedor simulado e teste real em GPU. A execução comunica progresso e distingue modelo ausente, GPU ocupada, memória insuficiente, timeout e cancelamento. |
| 2. API e persistência | Adicionar job de vídeo ao Jarvis, com ownership, idempotência, despacho recuperável e escopos existentes de mídia. Importar o MP4 validado na galeria. | Reiniciar backend e worker durante um job de teste. O resultado é reconciliado ou marcado como interrompido, sem duplicar job, inferência ou ativo. |
| 3. Estúdio e corte | Adicionar modo “Imagem para vídeo”, seletor de imagem do próprio usuário, preset, prompt, seed opcional, progresso e player. Adicionar ação “Usar na edição” e exportar um primeiro corte em executor confinado. | O usuário seleciona imagem, gera clipe, vê o preview, corta um trecho e baixa o MP4 resultante pelo Jarvis. O clipe original continua acessível. |
| 4. Piloto e extensão | Medir a disputa por GPU com voz e imagem, confirmar retenção e praticar desativação do provedor. Considerar texto para vídeo, composição com múltiplos clipes e, depois, edição por máscara. | Operação em piloto com métricas publicadas internamente e critérios de promoção satisfeitos. Qualquer recurso novo tem perfil, licença de pesos e teste próprios. |

Estimativa indicativa para um desenvolvedor com GPU e dependências disponíveis: 1–2 dias úteis para a prova, 2–3 para o worker, 2–3 para a API e 2–4 para a UI e o corte. Reservar 1–2 dias para o piloto. Instalação de drivers, download dos pesos, licenciamento ou ajustes de GPU podem aumentar a duração. A primeira decisão de continuidade sai da etapa 0.

## Contrato do MVP

- **Entrada no Jarvis**: `sourceAssetId`, `presetId`, `prompt`, `seed?` e chave de idempotência. O backend confere o ownership do ativo, copia a referência validada para o diretório do job e converte o preset em settings WanGP fixos. Resolução, fps, quantidade de quadros e passos vêm do preset. O usuário envia identificadores, sem caminho de arquivo, URL, comando ou opções livres de runtime.
- **Presets**. Começar com um clipe de cerca de 3–5 segundos e uma resolução próxima de 480p, ajustada à grade e ao mínimo de quadros do modelo. Usar um perfil validado de Kandinsky 6 Lite Distilled como candidato leve de imagem para vídeo. Comparar com Wan 2.2 I2V se houver VRAM suficiente e se os pesos permitirem o uso pretendido. Escolher pelo teste na máquina, com cenas de referência iguais. O comprimento efetivo é medido no arquivo.
- **Job**. Proposta de tabela `studio_video_jobs` em nova migração, registrada no modelo de propriedade do projeto. Reutilizar o padrão das rotas de Estúdio e os escopos `media:generate` e `media:read`. A tabela própria evita reconstruir a tabela de jobs de imagem nesta etapa. Adicionar vínculo de proveniência em `studio_assets` para o job de vídeo, com unicidade por resultado final. Conferir migração e recuperação com banco anterior à alteração.
- **Progresso**: `queued → running → validating → ready`, com estados de cancelamento, falha e interrupção. Exibir fase e passos, com espera de GPU distinguível da inferência. Persistir pedido, tentativas, identificador do worker e recibo de conclusão. Um reenvio idêntico retorna o mesmo job. Reutilização da mesma chave com conteúdo diferente retorna conflito.
- **Recuperação**. O worker persiste o recibo do pedido antes de executar e o resultado no fim, vinculados ao job do Jarvis. Após reinício, reconciliar por recibo e artefato validado. Se a inferência anterior ficar indeterminada, sinalizar interrupção e oferecer nova tentativa explícita. Confirmar cancelamento só após o worker parar. Uma saída tardia de job cancelado fica fora da galeria.
- **Saída**. Um MP4 H.264 com `yuv420p` e `faststart` como formato de entrega, com AAC quando houver áudio preservado. Validar duração, dimensões, codecs, tamanho e streams com FFprobe. Normalizar no executor de mídia quando necessário. Registrar SHA-256, preset, modelo, seed, referência, versão e digest da imagem. Usar caminho por job e validar `realpath` e tipo de arquivo antes de importar. Gravar o ativo e o estado final juntos após a validação.
- **Entrega ao editor**. Usar ID do ativo, intervalo de corte e perfil de exportação. O backend resolve o arquivo autenticado e envia argumentos fixos ao executor. Se o wrapper existente estiver disponível no ambiente de edição, reaproveitar `trim`. Caso o worker atual seja o ponto de execução, adicionar a operação de corte fixa nele e validar o MP4 de saída. O aceite exige obter um trecho realmente reproduzível, além de baixar o clipe bruto.

## GPU, operação e custos

- **Medição**. Registrar tempo em fila, carga dos pesos, duração da inferência, importação, VRAM/RAM máximas, disco temporário, tempo total e falhas. Comparar frio e quente com o mesmo preset. Medir também a latência de voz com e sem geração ativa. Definir as metas do piloto depois da linha de base no host. Tratar 3–5 segundos como duração do clipe, sem inferir tempo de geração.
- **Prioridade**. A documentação do Jarvis reserva `P1_CRITICAL` para voz. Enfileirar vídeo em prioridade inferior e usar reserva da GPU quando o contrato com o GPULivre for validado em execução. Medir quanta VRAM o modelo retém após cancelamento e finalização. Até confirmar liberação previsível, evitar concorrência com voz e imagem. Começar com descarregamento entre jobs, ou reciclagem do processo se necessária, e avaliar manter o modelo aquecido após os testes. Tratar preempção como interrupção cooperativa, com retomada somente quando o backend provar que é suportada.
- **Empacotamento**. Perfil Compose opcional, rede privada sem porta pública, identidade própria do worker, volumes limitados a pesos, recibos e área de trabalho. Pesos fixados e baixados durante provisionamento. Execução padrão local, com catálogo fechado e sem plugins, modelos remotos ou downloads durante o job. Readiness verifica compatibilidade da GPU e presença do perfil antes de aceitar geração.
- **Retenção**. Limites por job e por usuário, limpeza de parciais por política de retenção e auditoria com identificadores e estados. Evitar prompts, credenciais e caminhos internos nos logs.
- **Rollback**. Desligar o provedor no Estúdio, cancelar ou reconciliar jobs pendentes e parar o worker. Preservar a galeria e a reprodução dos clipes já importados. Exercitar esse procedimento antes de habilitar o piloto.

## Licença e atribuição

A revisão do commit consultado encontrou a **WanGP Community License 2.0**. As seções 3, 5 e 7 permitem uso interno e integração privada para os usos definidos como gratuitos. Acesso pago, oferta SaaS/API paga, white-label e incorporação a um produto pago exigem licença comercial escrita nos termos do projeto. O plano assume uso próprio ou interno. Para venda direta de um resultado, a seção 6 prevê crédito ao WanGP. Os pesos e componentes de terceiros têm seus próprios termos e precisam ser conferidos antes de escolher o preset ou distribuir imagens. A documentação da API pede menção ao WanGP na interface e na documentação. Adotar essa atribuição desde o piloto e manter a instalação do WanGP separada do pacote do AssistentePessoal.

## Validação para liberar o piloto

1. **Fluxo real.** Imagem própria → job GPU → MP4 validado → player autenticado → corte → download. Conferir duração, orientação, compatibilidade do player e qualidade das cenas de referência.
2. **Falhas e estados.** Simular perda da resposta de submit, restart, GPU ocupada, OOM, cancelamento e arquivo incompleto. Verificar que o histórico reflete o ocorrido e que o worker libera recursos.
3. **Acesso e regressão.** Um administrador não consegue ler, cancelar ou reutilizar ativo de outro. O fluxo de imagem, a voz, o MoneyPrinterTurbo e a aprovação social passam pelos testes existentes e pelos cenários afetados.
4. **Performance.** Coletar a linha de base na GPU alvo. Habilitar o piloto quando a geração couber no orçamento de memória e a voz atender ao limite acordado. Se o perfil não couber, reduzir o preset ou agendar vídeo em janela separada.

## Fontes e limites da avaliação

Revisão estática dos commits abaixo. A GPU do host, o modelo, a geração real e a disponibilidade dos serviços de edição serão verificados na prova de conceito.

- WanGP `49f128de9e6032b0cf4528c3714873fbdddb3464`. [API Python e MCP](https://github.com/deepbeepmeep/WanGP/blob/49f128de9e6032b0cf4528c3714873fbdddb3464/docs/API.md) · [CLI](https://github.com/deepbeepmeep/WanGP/blob/49f128de9e6032b0cf4528c3714873fbdddb3464/docs/CLI.md) · [Modelos](https://github.com/deepbeepmeep/WanGP/blob/49f128de9e6032b0cf4528c3714873fbdddb3464/docs/MODELS.md) · [Licença](https://github.com/deepbeepmeep/WanGP/blob/49f128de9e6032b0cf4528c3714873fbdddb3464/LICENSE.txt)
- AssistentePessoal `3e696693689f86c4b8c27a4d38f29d7187c09de2`. [Rotas do Estúdio](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/server/index.js#L767) · [Jobs e galeria](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/server/studio.js) · [Schema](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/server/migrations.js#L2715)
- Execução de mídia. [Editor](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/server/video/editor.py) · [Worker](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/media-worker/worker.mjs) · [Política de GPU e voz](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/docs/INTEGRACAO_GPULIVRE.md) · [Estúdio e publicação](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/docs/ESTUDIO_E_SOCIAL.md)