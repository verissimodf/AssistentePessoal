// Tipos compartilhados do backend (Fase 1, item 1.1 — JSDoc + checkJs incremental).
//
// Este arquivo NÃO tem efeito em runtime: só declara typedefs consumidos pelos módulos
// com `// @ts-check` via `import("./types.js").NomeDoTipo` nas anotações JSDoc.
// A verificação roda em `scripts/check-server-types.mjs` (trava em
// `tests/check-server-types.test.mjs`); o nível é incremental de propósito:
// `strictNullChecks` ligado, `noImplicitAny` desligado — o objetivo é pegar erro de
// forma (propriedade inexistente, argumento trocado, null esquecido) nos módulos de
// maior risco sem reescrever o backend em TypeScript nem mudar o deploy.
//
// Ao adicionar um módulo à cobertura: coloque `// @ts-check` no topo dele, inclua-o
// em `server/jsconfig.json` e corrija os erros só com anotação. Erro que revelar bug
// real vira correção mínima e destacada no PR, nunca escondida na anotação.

/**
 * Principal autenticado. Só objetos emitidos por `validateSession()` (auth.js) são
 * admins verificados; os demais tipos recebem exatamente os escopos explícitos.
 * @typedef {Object} Principal
 * @property {string} type - "admin" | "service" | "bot" | "channel"
 * @property {string} [adminId] - dono (admin) ao qual o principal pertence
 * @property {string[]} [scopes] - escopos concedidos (ver SCOPES em auth.js)
 * @property {string} [botId] - presente em principais de bot
 * @property {string} [tokenId] - presente em principais de token de serviço
 * @property {string} [sessionHash] - presente só em sessão humana viva
 */

/**
 * Função de auditoria injetável: registra evento + campos de metadados.
 * Nunca recebe conteúdo sensível (senha, corpo de e-mail, segredo).
 * @typedef {(event: string, fields?: Record<string, unknown>) => void} AuditFn
 */

/**
 * Condição de política comportamental (policies.js). Dado puro, nunca código.
 * @typedef {Object} PolicyCondition
 * @property {string} field - campo do contexto plano avaliado
 * @property {string} op - "eq" | "ne" | "in" | "not_in" | "exists"
 * @property {unknown} [value] - valor comparado (lista em "in"/"not_in")
 */

/**
 * Veredito do motor de políticas. Complementa a autorização, nunca a concede.
 * @typedef {Object} PolicyVerdict
 * @property {string} decision - "allow" | "deny" | "require_approval"
 * @property {string | null} matched - id da política que casou, ou null
 * @property {string} [reason] - código fechado do motivo
 * @property {boolean} [force_approval] - força caminho D9 em ferramenta capaz
 */

/**
 * Linha de job durável agendado (jobs.js, tabela durable_jobs).
 * @typedef {Object} DurableJobRow
 * @property {string} id
 * @property {string} bot_id
 * @property {string} trigger_type
 * @property {string} idempotency_key
 * @property {string} encrypted_payload - payload cifrado (nunca texto claro)
 * @property {string} status - queued | running | succeeded | failed | cancelled |
 *   awaiting_approval | needs_reconciliation
 * @property {string | null} [run_id]
 */

/**
 * Banco SQLite (node:sqlite) na forma usada pelos módulos verificados. Estrutural e
 * frouxo de propósito: tipar cada linha de cada query é trabalho futuro; o que se
 * ganha agora é a forma da API (prepare/exec) sem o ruído de SQLOutputValue.
 * @typedef {{ prepare: (sql: string) => any, exec: (sql: string) => void }} DbLike
 */

export {};
