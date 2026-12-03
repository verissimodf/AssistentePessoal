import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve, win32 } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
export function run(
  command,
  args,
  cwd,
  {
    platform = process.platform,
    execPath = process.execPath,
    environment = process.env,
    exists = existsSync,
    spawn = spawnSync,
  } = {},
) {
  const env = { ...environment, npm_config_fetch_retries: "0" };
  if (command === "npm" && platform === "win32") {
    const configured = env.npm_execpath;
    const bundled = win32.join(win32.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js");
    const cli = [configured, bundled].find(
      (path) =>
        typeof path === "string" &&
        win32.isAbsolute(path) &&
        win32.basename(path).toLowerCase() === "npm-cli.js" &&
        exists(path),
    );
    if (!cli) return { status: null, stdout: "", error: { code: "NPM_CLI_NOT_FOUND" } };
    command = execPath;
    args = [cli, ...args];
  }
  // npm run injecta prefixos que fazem comandos aninhados operar na raiz errada.
  for (const key of [
    "npm_config_prefix",
    "npm_config_local_prefix",
    "npm_config_global_prefix",
    "npm_config_include",
    "npm_config_allow_scripts",
  ])
    delete env[key];
  return spawn(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 20 * 1024 * 1024,
    env,
    shell: false,
  });
}
export function runGuard({
  root: base = root,
  execute = run,
  log = console.log,
  error = console.error,
} = {}) {
  let failed = false;
  function problem(message) {
    error(`FALHA: ${message}`);
    failed = true;
  }
  function json(result, label) {
    if (result.error?.code === "NPM_CLI_NOT_FOUND") {
      problem(
        `${label}: npm-cli.js não encontrado; instale npm junto ao Node ou execute via npm run`,
      );
      return null;
    }
    try {
      return JSON.parse(result.stdout);
    } catch {
      problem(
        `${label}: resposta inválida, falha de execução ou erro de rede/registro (exit ${result.status ?? "indisponível"}); nenhum detalhe remoto exibido`,
      );
      return null;
    }
  }
  function same(a, b) {
    return (
      JSON.stringify(Object.entries(a ?? {}).sort()) ===
      JSON.stringify(Object.entries(b ?? {}).sort())
    );
  }

  for (const dir of [".", "server"]) {
    const cwd = resolve(base, dir);
    let lock, manifest;
    try {
      manifest = JSON.parse(readFileSync(resolve(cwd, "package.json"), "utf8"));
      lock = JSON.parse(readFileSync(resolve(cwd, "package-lock.json"), "utf8"));
      if (lock.lockfileVersion !== 3 || !lock.packages?.[""])
        throw new Error("lockfile inválido ou versão não suportada");
      for (const field of ["name", "version"])
        if (manifest[field] !== lock.packages[""][field]) throw new Error(`${field} divergente`);
      for (const field of [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
      ])
        if (!same(manifest[field], lock.packages[""][field]))
          throw new Error(`${field} divergente`);
      log(`${dir}: manifesto e entrada raiz do lockfile compatíveis`);
    } catch {
      problem(`${dir}: manifesto/lock inválido ou divergente; conteúdo omitido`);
    }

    const audit = execute("npm", ["audit", "--json", "--audit-level=moderate"], cwd);
    const data = json(audit, `${dir} npm audit`);
    const counts = data?.metadata?.vulnerabilities;
    const levels = ["info", "low", "moderate", "high", "critical", "total"];
    if (
      counts &&
      levels.every((level) => Number.isSafeInteger(counts[level]) && counts[level] >= 0) &&
      (audit.status === 0 || audit.status === 1)
    ) {
      log(
        `${dir} audit: ${JSON.stringify(Object.fromEntries(levels.map((level) => [level, counts[level]])))}`,
      );
      if (audit.status !== 0)
        problem(`${dir} npm audit encontrou vulnerabilidades de nível moderate ou superior`);
    } else if (data)
      problem(
        `${dir} npm audit falhou (rede/registro ou saída inesperada; exit ${audit.status ?? "indisponível"}; código ${typeof data.error?.code === "string" && /^[A-Z0-9_]+$/.test(data.error.code) ? data.error.code : "desconhecido"})`,
      );

    const outdated = execute("npm", ["outdated", "--json", "--package-lock-only"], cwd);
    const updates = json(outdated, `${dir} npm outdated`);
    if (updates && (outdated.status === 0 || outdated.status === 1) && !updates.error) {
      const declared = {
        ...manifest?.dependencies,
        ...manifest?.devDependencies,
        ...manifest?.optionalDependencies,
        ...manifest?.peerDependencies,
      };
      const safeVersion = (value) =>
        typeof value === "string" &&
        /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/.test(value)
          ? value
          : "?";
      for (const [name, info] of Object.entries(updates)) {
        if (
          !Object.hasOwn(declared, name) ||
          name.length > 214 ||
          /(?:ghp_|github_pat_|sk-)[a-z0-9_-]{16,}/i.test(name) ||
          !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
          !info ||
          typeof info !== "object" ||
          Array.isArray(info)
        ) {
          problem(`${dir} npm outdated: entrada inválida; conteúdo omitido`);
          continue;
        }
        const locked = safeVersion(lock?.packages?.[`node_modules/${name}`]?.version);
        const wanted = safeVersion(info.wanted);
        const latest = safeVersion(info.latest);
        const currentParts = locked === "?" ? null : locked.split(".").map(Number);
        const latestParts = latest === "?" ? null : latest.split(".").map(Number);
        let kind = "indeterminado";
        if (currentParts && latestParts)
          kind =
            latestParts[0] > currentParts[0]
              ? "major"
              : latestParts[1] > currentParts[1]
                ? "minor"
                : latestParts[2] > currentParts[2]
                  ? "patch"
                  : "outro";
        log(
          `${dir} upgrade ${name}: lock=${locked} permitida=${wanted} latest=${latest} classe=${kind}`,
        );
      }
    } else if (updates)
      problem(
        `${dir} npm outdated falhou (rede/registro ou saída inesperada; exit ${outdated.status ?? "indisponível"})`,
      );
  }

  // Escopo deliberado: arquivos rastreados de configuração/manifests, não histórico nem código.
  const files = execute(
    "git",
    [
      "ls-files",
      "-z",
      "--",
      "package.json",
      "package-lock.json",
      "server/package.json",
      "server/package-lock.json",
      ".github",
    ],
    base,
  );
  if (files.status !== 0)
    problem("não foi possível listar arquivos rastreados para verificação de segredos");
  else {
    const patterns = [
      /ghp_[A-Za-z0-9]{36,}/,
      /github_pat_[A-Za-z0-9_]{40,}/,
      /AKIA[0-9A-Z]{16}/,
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    ];
    for (const file of files.stdout.split("\0").filter(Boolean)) {
      try {
        const content = readFileSync(resolve(base, file), "utf8");
        if (patterns.some((pattern) => pattern.test(content)))
          problem(`possível segredo em ${file}; valor omitido`);
      } catch {
        problem(`não foi possível verificar ${file}`);
      }
    }
    log(
      "Verificação limitada de segredos concluída (arquivos rastreados de configuração/manifests; sem histórico).",
    );
  }
  return failed ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runGuard();
