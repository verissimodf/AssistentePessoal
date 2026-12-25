// Rotas de cancelamento de run, TTS/STT/clone, legacy, reauth, ownership.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { AuthError } from "../auth.js";
import { audit, auth, uid } from "../db.js";
import { cancelRun } from "../llm.js";
import {
  ClaimError,
  cancelPurge,
  claimLegacy,
  inactiveAdminInventory,
  legacyInventory,
  listPurgeJobs,
  owns,
  purgeResources,
  resumePurge,
  transferResources,
} from "../ownership.js";
import { claimLegacySettings, legacySettingsInventory, updateSettings } from "../settings.js";
import { transcribeAudio } from "../stt.js";
import { VoiceError, cloneVoice, tts } from "../voice.js";

export function registerAdminVoiceRoutes(route, ctx) {
  const { me, notFound } = ctx;
  // Cancelamento cooperativo de uma execução em andamento (checado entre passos do loop).
  route("POST", "/api/runs/:id/cancel", "bots:run", ({ params, principal }) => {
    if (!owns(me(principal), "run", params.id)) notFound();
    const cancelled = cancelRun(params.id);
    audit("run.cancel_requested", {
      run: params.id,
      cancelled,
      principal: me(principal),
      correlation: uid(),
    });
    return { ok: true, cancelled };
  });

  route("POST", "/api/tts", "voice", async ({ body, principal }) => {
    try {
      const a = await tts(body.text, body.lang, me(principal));
      return { __raw: a.data, __type: a.type };
    } catch (e) {
      // P2-A: o cold-start do XTTS é um ESTADO recuperável, não um erro interno do servidor.
      if (e instanceof VoiceError) {
        const err = new AuthError(e.code === "voice_busy" ? 429 : 503, e.code);
        if (e.retryAfter) err.retryAfter = e.retryAfter;
        err.state = e.state;
        throw err;
      }
      throw e;
    }
  });
  route("POST", "/api/stt", "voice", async ({ form, principal }) => {
    try {
      return await transcribeAudio(principal.adminId, form?.get("file"), {
        language: String(form?.get("language") || "pt").split("-")[0],
      });
    } catch (e) {
      if (e?.status && e?.code) throw e;
      throw new AuthError(503, "stt_unavailable");
    }
  });
  route("POST", "/api/voice/clone", "settings:write", async ({ form, principal }) => {
    const adminId = me(principal);
    if (!adminId) throw new AuthError(403, "owner_required");
    const r = await cloneVoice(form.get("file"), form.get("engine"), adminId);
    updateSettings(
      { voice: { clonedVoiceId: r.voiceId, clonedEngine: r.engine } },
      { adminId, allowGlobal: false },
    );
    return r;
  });

  // Legacy (unowned) data — human admin only. Metadata only; claims are explicit, atomic, audited.
  route("GET", "/api/legacy", "session", () => ({
    resources: legacyInventory(),
    settings: legacySettingsInventory(),
  }));
  route("POST", "/api/legacy/claim", "session", ({ body, principal }) => {
    try {
      return claimLegacy(principal.adminId, body);
    } catch (e) {
      if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });
  route("POST", "/api/legacy/settings/claim", "session", ({ body, principal }) =>
    claimLegacySettings(principal.adminId, body.confirm),
  );

  // ---------- D_REC: reauthentication + controlled ownership transfer ----------
  route("POST", "/api/auth/reauth", "session", ({ body, principal }) =>
    auth.reauth(principal, body.password),
  );
  route("GET", "/api/ownership/inactive", "session", () => inactiveAdminInventory());
  route("POST", "/api/ownership/transfer", "session", ({ body, principal }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    if (body.confirm !== "TRANSFERIR") throw new AuthError(400, "confirmation_required");
    try {
      return transferResources(principal.adminId, body);
    } catch (e) {
      if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });
  // D_REC-2: MANUAL-ONLY purge (no retention deadlines). Reauth + explicit confirmation required.
  route("GET", "/api/ownership/purge", "session", () => listPurgeJobs());
  route("POST", "/api/ownership/purge", "session", ({ body, principal }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    if (body.confirm !== "EXPURGAR") throw new AuthError(400, "confirmation_required");
    try {
      return purgeResources(principal.adminId, body);
    } catch (e) {
      if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });
  route("POST", "/api/ownership/purge/:id/resume", "session", ({ params, principal }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    try {
      return resumePurge(params.id, principal.adminId);
    } catch (e) {
      if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });
  route("POST", "/api/ownership/purge/:id/cancel", "session", ({ params, principal }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    try {
      return cancelPurge(params.id, principal.adminId);
    } catch (e) {
      if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });
}
