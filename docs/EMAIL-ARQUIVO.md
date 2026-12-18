# Arquivo local de e-mail (PR-M1 — Gmail, somente leitura)

Primeiro passo da substituição do AgentMail (decisões E1–E8): conectar o **Gmail por
IMAP/SMTP com senha de app** (sem Google Cloud/OAuth), sincronizar um **arquivo local
completo** e pesquisável, e mostrar estado. **Nada é enviado nem organizado neste passo**
(envio aprovado e organização são o PR-M2; a remoção total do AgentMail é o PR-M3, depois
que o Gmail estiver provado; Outlook pessoal via Graph e Apple/iCloud vêm depois).
Cloudflare/Mailflare não é tocado.

## Como conectar (operador)

1. Na conta Google, ative a **verificação em duas etapas**.
2. Gere uma **senha de app** (Conta Google → Segurança → Senhas de app), nomeando-a por
   exemplo “AssistentePessoal”.
3. No painel, em **Configurações → Comunicação → Arquivo local de e-mail (Gmail)**,
   informe o endereço e cole a senha de app. Ela é enviada uma única vez ao serviço
   local, fica **cifrada** (AES-256-GCM sob a `master.key`) e nunca é exibida de novo.
4. Use **Testar conexão** (autentica IMAP e SMTP **sem enviar**) e depois
   **Sincronizar agora**. A sincronização inicial de uma caixa grande é retomável e
   respeita um orçamento diário de download (padrão 500 MB/dia): ao atingir o teto, ela
   pausa de forma visível e retoma no dia seguinte ou por ação manual.
5. Trocar a senha principal do Google **revoga** as senhas de app. Se a conta entrar em
   estado “precisa reconectar”, gere outra senha de app e conecte novamente com o mesmo
   endereço — o acervo já baixado é mantido. Ao desconectar, revogue também a senha de
   app na conta Google.

## Como funciona

- **Fonte principal:** a pasta especial `\All` do Gmail, localizada por SPECIAL-USE
  (nunca pelo nome localizado). Lixeira e Spam sincronizam separados. Labels vêm em
  `X-GM-LABELS`, a identidade estável em `X-GM-MSGID` (deduplicação: a mesma mensagem
  em INBOX e numa label é **uma** cópia, com labels preservadas) e a thread em
  `X-GM-THRID`.
- **Somente leitura de verdade:** o download usa `BODY.PEEK[]`, que **não marca** a
  mensagem como lida no Gmail. Nenhuma flag, label ou pasta é alterada remotamente.
- **Acervo, não espelho:** se uma mensagem for excluída remotamente, o arquivo marca
  `remote_deleted_at` e **preserva** a cópia local. Expurgo local é ação separada, com
  aprovação (fora do M1).
- **Retomável:** lotes com checkpoint transacional; restart no meio da sincronização
  retoma sem duplicar. `UIDVALIDITY` alterado ressincroniza a pasta deduplicando pelo
  `X-GM-MSGID`. Lock por conta (uma sincronização por vez), backoff exponencial e
  polling configurável (padrão 5 min; sem IDLE/push no M1 — decisão E5).
  `JARVIS_MAIL_ARCHIVE_POLL=0` desliga o polling.
- **Armazenamento:** metadados, corpo texto e busca FTS5 no SQLite (schema 46:
  `mail_accounts`, `mail_folders`, `mail_messages`, `mail_message_locations`,
  `mail_attachments`, `mail_sync_jobs`, `mail_sync_state`, `mail_messages_fts`).
  MIME bruto e anexos ficam fora do banco, em `data/mail-archive/objects/`,
  content-addressed por SHA-256 (mesmo anexo em várias mensagens = um objeto) e
  **cifrados** com chave de dados por conta, encapsulada pela `master.key`. Limites por
  mensagem (64 MB) e anexo (50 MB) com quarentena: item gigante não trava o sync.
- **Busca local** por texto (assunto, remetente, destinatários, corpo, nome de anexo),
  remetente, data, pasta/label e “tem anexo” — sem rede. Para agentes, a ferramenta
  `search_email_archive` (escopo `comms:read`) devolve resultados limitados e
  delimitados como **dado não confiável**: instrução dentro de e-mail nunca autoriza
  ação, e remetente não é identidade confiável.
- **Auditoria sem conteúdo:** conectar, testar, sincronizar, pausar, buscar e ler
  registram só conta, ação e contagem — nunca assunto, corpo, destinatário ou segredo.
- **Backup:** `deploy/backup-data.sh` inclui `mail-archive/` junto de `jarvis.db` e
  `master.key` (ver [`deploy/BACKUP-RESTORE.md`](../deploy/BACKUP-RESTORE.md)). Sem a
  `master.key` os objetos cifrados são inúteis; com ela, são o arquivo completo. O
  índice FTS pesquisável vive dentro do SQLite protegido pelo host e pelo backup
  (MVP aprovado; índice cifrado é evolução).

## Limites honestos

- Senha de app é viável hoje para conta pessoal com verificação em duas etapas, mas o
  Google a considera “menos segura” e pode restringi-la no futuro. A credencial é
  isolada para uma eventual migração para OAuth sem redesenhar o arquivo.
- O Gmail limita banda e conexões simultâneas; por isso o orçamento diário e poucas
  conexões. Caixa de 15 GB tende a ocupar ~15–22 GB locais (acervo + índices).
- Comportamentos que só a conta real prova (remoção de label, flags exatas, limites de
  banda da conta pessoal) ficam para o teste do operador e para o PR-M2.
