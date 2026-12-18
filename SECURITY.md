# 🔒 Política de Segurança

Damos extrema importância à segurança e à privacidade dos dados no projeto **AssistentePessoal**.
Como este ecossistema interage diretamente com o sistema operacional hospedeiro (host) e armazena
credenciais locais criptografadas, adotamos uma postura proativa em relação a vulnerabilidades.

## Versões suportadas

Apenas a linha de release atual recebe atualizações de segurança ativas:

| Versão   | Suportada |
| -------- | --------- |
| 1.16.x   | ✅ Sim     |
| < 1.16   | ❌ Não     |

## Modelo de exposição (bind e rede)

- **Desenvolvimento local:** a API escuta em `127.0.0.1` por padrão (`JARVIS_HOST` em
  `server/index.js`) e recusa navegadores de origens desconhecidas.
- **Produção (Docker):** o container escuta no seu endereço da rede Docker privada (IP fixo
  `JARVIS_BIND_IP` em `docker-compose.yml`), **sem publicar portas no host** e nunca em
  `0.0.0.0` no desenho suportado. O ingresso é pelo Nginx na mesma rede.
- **Acesso:** local por HTTP na LAN/tailnet; externo por HTTPS via túnel Cloudflare no host,
  com TLS/HSTS no edge. Não publique as portas `7777`/`8090` diretamente.
- Definir `JARVIS_HOST=0.0.0.0` manualmente amplia a exposição para todas as interfaces e está
  fora do desenho suportado; se fizer isso, restrinja por firewall/VPN e assuma o risco.
- Cookie de sessão `Secure` por requisição (item 0.6/D5, `server/session-cookie.js`):
  no modo padrão (auto), a flag sai quando a requisição efetiva é HTTPS — socket TLS ou
  `X-Forwarded-Proto: https` vindo de proxy em `JARVIS_TRUSTED_PROXIES` (IP/CIDR do
  Nginx; loopback é sempre confiável) — e não sai no HTTP deliberado da LAN/tailnet,
  onde `Secure` quebraria o login. Header forjado por cliente fora da lista é ignorado.
  `JARVIS_COOKIE_SECURE=1` força sempre (só se todo acesso autenticado for HTTPS) e
  `=0` nunca; em produção, modo `never` ou auto sem proxy confiável avisam no boot.
  Risco residual assumido: no hop HTTP local o cookie viaja sem `Secure` (mitigado por
  `HttpOnly; SameSite=Strict`, LAN/tailnet e rotação/revogação de sessão).

## Ações no host e autonomia

Ações no host começam **desligadas** (`host.enabled=false` por padrão em `server/settings.js`).
Habilitadas, cada comando passa por `server/hostpolicy.js` (`decide`), com três modos de
autonomia:

- *Pedir confirmação* (`confirm`): todo comando aguarda **Aprovar** no painel.
- *Só ações seguras* (`safe`): roda apenas comandos da allowlist configurada, sem
  metacaracteres de shell (encadeamento, redirecionamento, substituição etc.).
- *Autônomo total* (`full`): roda qualquer comando que não esteja na blocklist de destrutivos
  (formatar disco, `rm -rf /`, desligar…), sem aprovação prévia, salvo quando uma política
  comportamental força aprovação. É execução arbitrária deliberada: só habilite se você
  entende e aceita esse risco.

Delegações a agentes CLI (`cli_agent`) sempre exigem aprovação humana, em qualquer autonomia.
Toda ação fica registrada na tabela `audit`.

## Segredos

Chaves de API ficam cifradas (AES-256-GCM) em `data/jarvis.db`; a chave mestra está em
`data/master.key` (ou `JARVIS_MASTER_KEY`). Faça backup das duas juntas — sem a chave mestra o
banco não é utilizável. Nunca versione `data/`, `.env` ou a chave mestra.

## Como reportar uma vulnerabilidade

**Por favor, não abra uma issue pública para relatar falhas de segurança.**

Se você descobrir uma vulnerabilidade que possa comprometer a integridade do host, vazar chaves
ou contornar controles de aprovação, relate de forma privada: use o recurso *Private
Vulnerability Reporting* (Security advisories) deste repositório no GitHub ou envie um e-mail
detalhado ao mantenedor, com descrição da falha e, se possível, passo a passo de reprodução
(PoC). Agradecemos o seu esforço em nos ajudar a manter o projeto seguro.

## Autenticação e autorização

- Rotas públicas: apenas `GET /api/health`, `POST /api/auth/setup`, `POST /api/auth/login`. Todas as demais exigem sessão de administrador ou token de serviço com escopo.
- Sessão: cookie `HttpOnly; SameSite=Strict`, inatividade 30 min, máximo 12 h, rotação no login, revogação no servidor. A flag `Secure` segue o modo auto/`JARVIS_COOKIE_SECURE` descrito no modelo de exposição acima.
- CSRF: toda requisição `POST/PUT/PATCH/DELETE` com cookie exige `X-Jarvis-CSRF` vinculado à sessão (inclusive logout).
- Origem/CORS é defesa adicional, não autenticação.
- Aprovar ações no host e gerenciar administradores/sessões/tokens exige sessão humana; tokens de serviço nunca recebem esses poderes.
- Escopos de ferramentas são reavaliados no momento da execução (chat, MCP, bots, Telegram).
- Senhas: scrypt com sal; sessões, tokens e código de primeiro acesso são guardados só como hash SHA-256.
- Backup, rollback e recuperação de acesso: `docs/RECUPERACAO.md`.

## Histórico de mitigações e revisões

As seções abaixo são registro histórico datado; não descrevem necessariamente o estado atual.

### Mitigação de CVEs (release v1.7.0, histórico)

| CVE | Vulnerabilidade / Vetor de Risco | Pacote Afetado | Versões Vulneráveis | Versão Travada / Mitigada | Mecanismo de Mitigação |
|---|---|---|---|---|---|
| **CVE-2024-45811** | DOM Clobbering via injeção HTML no servidor de desenvolvimento | `vite` | `<= 5.4.5` | `8.3.5` | `overrides.vite` |
| **CVE-2024-43788** | DOM Clobbering em assets e importações dinâmicas de bundles | `vite` | `<= 5.4.6` | `8.3.5` | `overrides.vite` |
| **CVE-2025-24964** | CSS Injection via manipulação de rotas de stylesheets | `vite` | `<= 6.0.8` | `8.3.5` | `overrides.vite` |
| **CVE-2024-34341** | Path Traversal fora da raiz via bypass de namespace `@fs` | `vite` | `< 5.2.11` | `8.3.5` | `overrides.vite` |
| **CVE-2024-34342** | Leitura arbitrária de arquivos (Arbitrary File Read) no dev server | `vite` / `rolldown` | `< 5.2.12` | `8.3.5` / `1.2.1` | `overrides.rolldown` + `overrides.vite` |
| **CVE-2024-45812** | Code Injection / Prototype Pollution no resolvedor de mocks | `@vitest/mocker` | `< 4.1.12` | `4.1.12` | `overrides["@vitest/mocker"]` |
| **CVE-2025-27592** | Sandbox Bypass no runner de módulos SSR em modo desenvolvimento | `vite` | `< 6.1.1` | `8.3.5` | `overrides.vite` |

**Evidência de auditoria da época (`npm audit`):**

```text
$ npm audit
found 0 vulnerabilities
```

### Correções da revisão (v1.1.1, histórico)

- Limite de tentativas: no modo local (127.0.0.1 / ::1) não há contador compartilhado por IP — só por par origem+conta (bloqueio após 5) e por conta (atraso máx. 60 s). Para origens remotas o contador por IP existe e é zerado após login válido.
- Bots: permissões explícitas por bot (`web`, `memories:read`, `memories:write`, `host:run`, `comms:read`, `comms:send`); nunca `*` nem escopos de administrador. Padrão: `web` + `memories:read`. Bots antigos sem dono continuam marcados `legacy_unowned` e, sem lista explícita, recebem só `web` + `memories:read` (política de compatibilidade).
- `cli_agent` (Claude Code, Codex, OpenCode, Hermes…) sempre exige aprovação humana, em qualquer autonomia.
- Migrações verificam contagem **e** conteúdo (SHA-256 de todas as linhas) das tabelas preservadas; qualquer diferença desfaz a migração.
- Upload: limite aplicado aos bytes realmente lidos, mesmo sem `Content-Length`.

### Endurecimento final da Fase 1 (v1.1.2, histórico)

- O curinga `*` e os escopos exclusivos de administrador só valem para uma identidade **emitida por `validateSession()`**. O módulo `server/auth.js` registra cada identidade emitida num `WeakMap` privado (chave = identidade do objeto, congelado) com uma verificação de vida que relê sessão e administrador no banco a cada `can()`. Um objeto forjado ou copiado — mesmo com `type: "admin"`, `adminId` e `scopes: ["*"]` idênticos — não está no registro e não recebe nada. Logout, inatividade, expiração absoluta e desativação do administrador removem o poder imediatamente.
- Identidades sem tipo conhecido (`service`, `bot`, `channel`) são negadas; principais com escopos malformados são negados.
- `createServiceToken()` exige sessão de administrador verificada e recusa com erros específicos: `wildcard_scope_forbidden`, `admin_scope_forbidden`, `unknown_scope`, `invalid_scopes`, `admin_session_required`.
