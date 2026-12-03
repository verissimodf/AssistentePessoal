#!/usr/bin/env node
// scripts/boot.mjs
// Orquestrador de inicialização unificada do JARVIS (Backend Node 22 + Frontend Vite)
// Suporte nativo a Windows e POSIX com encerramento gracioso e sem processos órfãos.

import { spawn } from "node:child_process";
import { resolve, join } from "node:path";
import os from "node:os";

const isWin = os.platform() === "win32";
const rootDir = resolve(".");
const serverDir = join(rootDir, "server");

const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RESET = "\x1b[0m";

const apiPort = process.env.JARVIS_PORT || process.env.PORT || "7777";
const panelPort =
  process.env.PANEL_PORT || (process.env.NODE_ENV === "production" ? "8090" : "8080");

console.log(
  `${YELLOW}[boot] Iniciando ecossistema JARVIS (Backend :${apiPort} + Painel :${panelPort})...${RESET}`,
);

let isShuttingDown = false;

// 1. Inicia o backend Node.js
const serverProc = spawn("node", ["--no-warnings", "index.js"], {
  cwd: serverDir,
  env: { ...process.env, JARVIS_PORT: apiPort, PORT: apiPort },
  stdio: ["inherit", "pipe", "pipe"],
  shell: isWin,
});

serverProc.stdout.on("data", (data) => {
  const lines = data.toString().trim().split("\n");
  for (const line of lines) {
    if (line) console.log(`${CYAN}[server]${RESET} ${line}`);
  }
});

serverProc.stderr.on("data", (data) => {
  const lines = data.toString().trim().split("\n");
  for (const line of lines) {
    if (line) console.error(`${CYAN}[server:err]${RESET} ${line}`);
  }
});

// 2. Inicia o frontend Vite
const npxCmd = isWin ? "npx.cmd" : "npx";
const clientProc = spawn(npxCmd, ["vite", "--port", String(panelPort)], {
  cwd: rootDir,
  env: process.env,
  stdio: ["inherit", "pipe", "pipe"],
  shell: isWin,
});

clientProc.stdout.on("data", (data) => {
  const lines = data.toString().trim().split("\n");
  for (const line of lines) {
    if (line) console.log(`${GREEN}[client]${RESET} ${line}`);
  }
});

clientProc.stderr.on("data", (data) => {
  const lines = data.toString().trim().split("\n");
  for (const line of lines) {
    if (line) console.error(`${GREEN}[client:err]${RESET} ${line}`);
  }
});

function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n${YELLOW}[boot] Encerrando ecossistema JARVIS...${RESET}`);

  try {
    if (isWin) {
      if (serverProc.pid)
        spawn("taskkill", ["/F", "/T", "/PID", String(serverProc.pid)], { stdio: "ignore" });
      if (clientProc.pid)
        spawn("taskkill", ["/F", "/T", "/PID", String(clientProc.pid)], { stdio: "ignore" });
    } else {
      serverProc.kill("SIGTERM");
      clientProc.kill("SIGTERM");
    }
  } catch (e) {
    // Ignore shutdown errors
  }

  setTimeout(() => {
    console.log(`${YELLOW}[boot] Serviços encerrados.${RESET}`);
    process.exit(0);
  }, 800);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

serverProc.on("exit", (code) => {
  if (!isShuttingDown) {
    console.log(`${YELLOW}[boot] Servidor finalizou com código ${code}.${RESET}`);
    shutdown();
  }
});

clientProc.on("exit", (code) => {
  if (!isShuttingDown) {
    console.log(`${YELLOW}[boot] Frontend finalizou com código ${code}.${RESET}`);
    shutdown();
  }
});
