#!/usr/bin/env node
// scripts/stop-services.mjs
// Encerra de forma limpa e segura os processos nas portas 7777 (backend), 8080 (dev) e 8090 (painel prod)
// Compatível com Windows e Linux/macOS.

import { execSync } from "node:child_process";
import os from "node:os";

const PORTS = [7777, 8080, 8090];
const isWin = os.platform() === "win32";

console.log("[stop] Verificando e liberando portas do ecossistema JARVIS (7777, 8080, 8090)...");

function findPidsWindows(port) {
  try {
    const out = execSync(`netstat -ano -p tcp`, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const lines = out.split("\n");
    const pids = new Set();
    for (const line of lines) {
      if (line.includes(`:${port}`) && line.includes("LISTENING")) {
        const parts = line.trim().split(/\s+/);
        const pid = parts[parts.length - 1];
        if (pid && /^\d+$/.test(pid) && pid !== "0" && pid !== String(process.pid)) {
          pids.add(Number(pid));
        }
      }
    }
    return Array.from(pids);
  } catch {
    return [];
  }
}

function findPidsPosix(port) {
  try {
    const out = execSync(`lsof -ti :${port}`, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .trim()
      .split("\n")
      .map((p) => Number(p.trim()))
      .filter((p) => p && p !== process.pid);
  } catch {
    return [];
  }
}

let terminatedCount = 0;

for (const port of PORTS) {
  const pids = isWin ? findPidsWindows(port) : findPidsPosix(port);
  if (pids.length === 0) {
    console.log(`[stop] Porta ${port}: livre (nenhum processo escutando).`);
    continue;
  }

  for (const pid of pids) {
    try {
      console.log(`[stop] Encerrando processo PID ${pid} na porta ${port}...`);
      if (isWin) {
        execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
      } else {
        process.kill(pid, "SIGTERM");
      }
      terminatedCount++;
      console.log(`[stop] PID ${pid} encerrado com sucesso.`);
    } catch (e) {
      console.warn(`[stop] Falha ao encerrar PID ${pid} (pode já ter finalizado):`, e.message);
    }
  }
}

if (terminatedCount === 0) {
  console.log("[stop] Nenhuma ação necessária: ecossistema já se encontrava desconectado.");
} else {
  console.log(`[stop] Sucesso: ${terminatedCount} processo(s) finalizado(s). Portas liberadas.`);
}
