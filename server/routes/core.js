// Rotas de health pública + diagnóstico operacional.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { BUILD_COMMIT_STATUS, BUILD_MODE, BUILD_TIME, SCHEMA_VERSION } from "../build-info.js";
import { auth, migration } from "../db.js";
import { collectDiagnostics } from "../diagnostics.js";

export function registerCoreRoutes(route, ctx) {
  const { BUILD_COMMIT, VERSION } = ctx;
  // Public (explicit, minimal). Health reveals only operational status.
  route("GET", "/api/health", "public", () => ({
    ok: true,
    version: VERSION,
    // Metadados públicos de build: "unknown" quando o build não os injetou. Nada sensível.
    commit: BUILD_COMMIT,
    buildTime: BUILD_TIME,
    mode: BUILD_MODE,
    // Esquema efetivo do banco (PRAGMA user_version aplicado no arranque) + o declarado no build.
    schemaVersion: migration.to,
    schemaVersionBuild: /^\d+$/.test(String(SCHEMA_VERSION)) ? Number(SCHEMA_VERSION) : null,
    commitStatus: BUILD_COMMIT_STATUS,
    setupRequired: auth.setupRequired(),
  }));

  // Fase I — Diagnóstico Operacional (etapas 1–3): inventário tipado, somente leitura, restrito à
  // sessão administrativa verificada. Sem sondas externas, sem segredos e sem qualquer mutação.
  route("GET", "/api/diagnostics", "session", ({ principal }) =>
    collectDiagnostics({
      adminId: principal.adminId,
      version: VERSION,
      commit: BUILD_COMMIT,
      buildTime: BUILD_TIME,
    }),
  );}
