// Computer Use Tool — Desktop Automation via at-spi2/pyautogui (Sandboxed)
// Referência: yt-dlp, browser-use/video-use, hyperframes, remotion, agency-agents
// Sandbox: container com X11/Wayland, sem network, read-only FS exceto /tmp

import { exec, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { db, now, uid, audit } from "./db.js";
import { getSettings } from "./settings.js";
import { can, isVerifiedAdmin, AuthError, TOOL_SCOPES } from "./auth.js";
import { assignNew, owns, ownedIds, dropOwnership } from "./ownership.js";
import { audit as auditLog } from "./db.js";

const COMPUTER_USE_SOCKET =
  process.env.JARVIS_COMPUTER_USE_SOCKET || "/run/computer-use/computer-use.sock";
const COMPUTER_USE_TIMEOUT = Number(process.env.JARVIS_COMPUTER_USE_TIMEOUT) || 60_000;
const MAX_ACTIONS_PER_CALL = 20;
const MAX_SCREENSHOT_SIZE = 5_000_000; // 5MB

// Tipos de ação suportados
const ACTION_TYPES = new Set([
  "screenshot",
  "click",
  "double_click",
  "right_click",
  "drag",
  "type",
  "key",
  "hotkey",
  "scroll",
  "move",
  "position",
  "wait",
  "get_text",
  "find_image",
  "find_text",
]);

const BUTTONS = new Set(["left", "right", "middle"]);
const MODIFIERS = new Set(["ctrl", "alt", "shift", "super", "cmd", "win"]);

// Diretório de trabalho isolado
const WORK_DIR = join(tmpdir(), "jarvis-computer-use");
mkdirSync(WORK_DIR, { recursive: true });

/**
 * Valida parâmetros da ação
 */
function validateAction(action) {
  if (!action || typeof action !== "object") {
    throw new Error("action_required");
  }
  if (!ACTION_TYPES.has(action.type)) {
    throw new Error(
      `invalid_action_type: ${action.type}. Supported: ${[...ACTION_TYPES].join(", ")}`,
    );
  }
  // Validações por tipo
  switch (action.type) {
    case "click":
    case "double_click":
    case "right_click":
      if (action.button && !BUTTONS.has(action.button)) {
        throw new Error(`invalid_button: ${action.button}. Supported: ${[...BUTTONS].join(", ")}`);
      }
      if (action.x !== undefined && (typeof action.x !== "number" || action.x < 0)) {
        throw new Error("invalid_x_coordinate");
      }
      if (action.y !== undefined && (typeof action.y !== "number" || action.y < 0)) {
        throw new Error("invalid_y_coordinate");
      }
      break;
    case "drag":
      if (typeof action.x !== "number" || typeof action.y !== "number") {
        throw new Error("drag_requires_start_coordinates");
      }
      if (typeof action.end_x !== "number" || typeof action.end_y !== "number") {
        throw new Error("drag_requires_end_coordinates");
      }
      break;
    case "type":
      if (typeof action.text !== "string" || action.text.length > 10000) {
        throw new Error("invalid_type_text");
      }
      break;
    case "key":
      if (typeof action.key !== "string") {
        throw new Error("key_required");
      }
      break;
    case "hotkey":
      if (!Array.isArray(action.keys) || action.keys.length === 0) {
        throw new Error("hotkey_requires_keys_array");
      }
      for (const k of action.keys) {
        if (!MODIFIERS.has(k.toLowerCase()) && k.length !== 1) {
          throw new Error(`invalid_modifier_or_key: ${k}`);
        }
      }
      break;
    case "scroll":
      if (typeof action.amount !== "number") {
        throw new Error("scroll_requires_amount");
      }
      break;
    case "move":
      if (typeof action.x !== "number" || typeof action.y !== "number") {
        throw new Error("move_requires_coordinates");
      }
      break;
    case "wait":
      if (typeof action.ms !== "number" || action.ms > 30000) {
        throw new Error("wait_ms_invalid_max_30000");
      }
      break;
    case "find_image":
      if (!action.template_base64) {
        throw new Error("find_image_requires_template_base64");
      }
      break;
    case "find_text":
      if (typeof action.text !== "string" || action.text.length > 100) {
        throw new Error("find_text_invalid");
      }
      break;
  }
  return true;
}

/**
 * Comunica com o serviço computer-use via socket Unix
 */
function callComputerUseService(payload, timeout = COMPUTER_USE_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const client = require("node:net").connect(COMPUTER_USE_SOCKET, () => {
      client.write(JSON.stringify(payload) + "\n");
    });

    let buffer = "";
    const timer = setTimeout(() => {
      client.destroy();
      reject(new Error("computer_use_timeout"));
    }, timeout);

    client.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (line.trim()) {
          try {
            const response = JSON.parse(line);
            clearTimeout(timer);
            client.destroy();
            resolve(response);
          } catch (e) {
            // Ignora linhas inválidas
          }
        }
      }
    });

    client.on("error", (err) => {
      clearTimeout(timer);
      if (!timer.destroyed) reject(err);
    });

    client.on("close", () => {
      clearTimeout(timer);
    });
  });
}

/**
 * Executa ação(es) no desktop via computer-use service
 */
export async function computerUse({ actions, adminId, sessionId }) {
  // Validação de escopo
  if (!can({ scopes: ["computer:use"] }, "computer:use")) {
    throw new AuthError(403, "scope_required: computer:use");
  }
  if (!adminId) {
    throw new Error("admin_required");
  }

  const settings = getSettings(adminId);
  const computerEnabled = settings.integrations?.computer?.enabled === true;
  if (!computerEnabled) {
    throw new Error("computer_use_disabled");
  }

  const actionList = Array.isArray(actions) ? actions : [actions];
  if (actionList.length === 0 || actionList.length > MAX_ACTIONS_PER_CALL) {
    throw new Error(`actions_count_invalid (1-${MAX_ACTIONS_PER_CALL})`);
  }

  // Valida cada ação
  for (const action of actionList) {
    validateAction(action);
  }

  // Verifica se o serviço está disponível (socket existe)
  const { existsSync } = await import("node:fs");
  if (!existsSync(COMPUTER_USE_SOCKET)) {
    throw new Error("computer_use_service_unavailable");
  }

  const requestId = `cu_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = new Date().toISOString();

  try {
    const response = await callComputerUseService({
      requestId,
      actions: actionList,
      sessionId,
    });

    // Auditoria
    auditLog("computer_use.executed", {
      admin: adminId,
      sessionId,
      requestId,
      actions: actionList.map((a) => ({
        type: a.type,
        params: Object.keys(a).filter((k) => k !== "type"),
      })),
      success: response.success,
    });

    return {
      requestId,
      sessionId,
      results: response.results,
      success: response.success,
      error: response.error,
      startedAt,
      finishedAt: new Date().toISOString(),
    };
  } catch (e) {
    auditLog("computer_use.failed", {
      admin: adminId,
      sessionId,
      requestId,
      error: e.message,
    });
    throw e;
  }
}

/**
 * Cria uma sessão de computer use
 */
export function openComputerUseSession(adminId, { objective = "", display = ":0" } = {}) {
  if (!adminId) throw new Error("admin_required");
  const id = `cu_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const ts = now();

  db.prepare(
    "INSERT INTO computer_use_sessions (id, owner_admin_id, objective, display, status, created_at, updated_at) VALUES (?,?,?,?, 'active', ?, ?)",
  ).run(id, adminId, objective, display, ts, ts);
  assignNew("computer_use_session", id, adminId);

  audit("computer_use.session_opened", { admin: adminId, ids: [id], objective });
  return { id, objective, display, status: "active", createdAt: ts };
}

export function getComputerUseSession(adminId, id) {
  if (!owns(adminId, "computer_use_session", id)) return null;
  return db.prepare("SELECT * FROM computer_use_sessions WHERE id = ?").get(id);
}

export function listComputerUseSessions(adminId) {
  const ids = ownedIds(adminId, "computer_use_session");
  return ids
    .map((id) => db.prepare("SELECT * FROM computer_use_sessions WHERE id = ?").get(id))
    .filter(Boolean);
}

export function closeComputerUseSession(adminId, id) {
  if (!owns(adminId, "computer_use_session", id)) throw new Error("not_found");
  db.prepare("UPDATE computer_use_sessions SET status = 'closed', updated_at = ? WHERE id = ?").run(
    now(),
    id,
  );
  dropOwnership(adminId, "computer_use_session", id);
  audit("computer_use.session_closed", { admin: adminId, ids: [id] });
  return { ok: true };
}

// Esquema da tabela para migração
export const COMPUTER_USE_SCHEMA = `
CREATE TABLE IF NOT EXISTS computer_use_sessions (
  id TEXT PRIMARY KEY,
  owner_admin_id TEXT NOT NULL REFERENCES admins(id),
  objective TEXT DEFAULT '',
  display TEXT DEFAULT ':0',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_computer_use_owner ON computer_use_sessions(owner_admin_id, status);
`;

// Tool definition para registro
export const COMPUTER_USE_TOOL_DEF = {
  description:
    "Automação de desktop via at-spi2/pyautogui (sandboxed). Ações: screenshot, click, double_click, right_click, drag, type, key, hotkey, scroll, move, position, wait, get_text, find_image, find_text. Exige escopo computer:use e integração habilitada.",
  params: {
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: [...ACTION_TYPES] },
          x: { type: "number" },
          y: { type: "number" },
          end_x: { type: "number" },
          end_y: { type: "number" },
          button: { type: "string", enum: [...BUTTONS] },
          text: { type: "string" },
          key: { type: "string" },
          keys: { type: "array", items: { type: "string" } },
          amount: { type: "number" },
          ms: { type: "number" },
          template_base64: { type: "string" },
        },
        required: ["type"],
      },
      minItems: 1,
      maxItems: 20,
    },
    sessionId: { type: "string" },
  },
};
