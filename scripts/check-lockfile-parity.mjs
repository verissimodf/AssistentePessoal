// Paridade npm + bun (Fase 0, item 0.4; decisão D4: os dois ficam).
//
// Regra de paridade:
// - `package.json` é a fonte dos specs (dependencies/devDependencies/overrides).
// - `package-lock.json` (npm) é o lock canônico de CI e produção (`npm ci`).
// - `bun.lock` (bun) é o lock do desenvolvimento local na raiz; `server/`
//   hoje só tem lock npm (se um `server/bun.lock` surgir, ele entra na guarda).
// - Os dois locks devem declarar exatamente os mesmos specs do manifesto e
//   resolver toda dependência direta para uma versão que satisfaz o spec;
//   spec exato (sem ^/~) deve resolver para a mesma versão nos dois.
// - Versões resolvidas diferentes dentro de um range ^/~ são esperadas
//   (cada gerenciador resolve no seu ritmo) e são apenas listadas, sem
//   falhar. O que falha é lock defasado: spec divergente do manifesto,
//   dependência direta ausente ou versão resolvida fora do range.
// - `bunfig.toml` mantém a proteção `minimumReleaseAge = 86400` (24h);
//   removê-la ou afrouxá-la exige decisão explícita, não passa nesta guarda.
//
// Ao mudar dependências: atualize com um gerenciador, regenere o outro lock
// no mesmo PR (`npm install --package-lock-only` e
// `bun install --lockfile-only`) e rode `node scripts/check-lockfile-parity.mjs`.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const SPEC_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];

// bun.lock é JSONC (vírgulas finais); remove só vírgula antes de } ou ].
export function parseJsonc(text) {
  return JSON.parse(text.replace(/,(\s*[}\]])/g, "$1"));
}

function parseVersion(version) {
  const [core, prerelease = ""] = String(version).split("-", 2);
  const parts = core.split(".").map((part) => Number.parseInt(part, 10) || 0);
  while (parts.length < 3) parts.push(0);
  return { parts, prerelease };
}

export function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (va.parts[i] !== vb.parts[i]) return va.parts[i] < vb.parts[i] ? -1 : 1;
  }
  if (va.prerelease === vb.prerelease) return 0;
  if (!va.prerelease) return 1;
  if (!vb.prerelease) return -1;
  return va.prerelease < vb.prerelease ? -1 : 1;
}

// Suporta os formatos usados neste repo: exato, ^, ~, >=, > e *.
export function satisfies(spec, version) {
  const range = String(spec).trim();
  if (range === "*" || range === "latest") return true;
  if (range.startsWith("^")) {
    const base = range.slice(1);
    if (compareVersions(version, base) < 0) return false;
    const { parts } = parseVersion(base);
    const resolved = parseVersion(version).parts;
    if (parts[0] > 0) return resolved[0] === parts[0];
    if (parts[1] > 0) return resolved[0] === 0 && resolved[1] === parts[1];
    return resolved[0] === 0 && resolved[1] === 0 && resolved[2] === parts[2];
  }
  if (range.startsWith("~")) {
    const base = range.slice(1);
    if (compareVersions(version, base) < 0) return false;
    const { parts } = parseVersion(base);
    const resolved = parseVersion(version).parts;
    return resolved[0] === parts[0] && resolved[1] === parts[1];
  }
  if (range.startsWith(">=")) return compareVersions(version, range.slice(2)) >= 0;
  if (range.startsWith(">")) return compareVersions(version, range.slice(1)) > 0;
  return version === range;
}

export function isExactSpec(spec) {
  return !/^[~^><=*]/.test(String(spec).trim());
}

function sameSpecs(a, b) {
  const left = a ?? {};
  const right = b ?? {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].filter((key) => left[key] !== right[key]).sort();
}

function directSpecs(manifest) {
  const specs = {};
  for (const field of SPEC_FIELDS) Object.assign(specs, manifest[field] ?? {});
  return specs;
}

function npmResolved(lock, name) {
  return lock.packages?.[`node_modules/${name}`]?.version ?? null;
}

function bunResolved(lock, name) {
  const entry = lock.packages?.[name];
  if (!Array.isArray(entry) || typeof entry[0] !== "string") return null;
  const at = entry[0].lastIndexOf("@");
  return at > 0 ? entry[0].slice(at + 1) : null;
}

export function runCheck({ root: base = root, log = console.log, error = console.error } = {}) {
  const problems = [];
  const problem = (message) => problems.push(message);
  const readJson = (path, jsonc = false) => {
    try {
      const text = readFileSync(path, "utf8");
      return jsonc ? parseJsonc(text) : JSON.parse(text);
    } catch {
      problem(`${path}: ilegível ou JSON inválido; regenere o lock correspondente`);
      return null;
    }
  };

  for (const dir of [".", "server"]) {
    const label = dir === "." ? "raiz" : dir;
    const manifest = readJson(resolve(base, dir, "package.json"));
    if (!manifest) continue;
    const specs = directSpecs(manifest);
    const resolvedByManager = {};

    // npm: lock canônico, obrigatório nos dois diretórios.
    const npmLock = readJson(resolve(base, dir, "package-lock.json"));
    if (npmLock) {
      const lockRoot = npmLock.packages?.[""] ?? {};
      if (lockRoot.name !== manifest.name || lockRoot.version !== manifest.version)
        problem(
          `${label}/package-lock.json: name/version (${lockRoot.name}@${lockRoot.version}) ` +
            `divergem do manifesto (${manifest.name}@${manifest.version}); ` +
            `rode \`npm install --package-lock-only\``,
        );
      for (const field of SPEC_FIELDS) {
        const divergent = sameSpecs(manifest[field], lockRoot[field]);
        if (divergent.length)
          problem(
            `${label}/package-lock.json: ${field} divergem do manifesto ` +
              `(${divergent.join(", ")}); rode \`npm install --package-lock-only\``,
          );
      }
      resolvedByManager.npm = {};
      for (const [name, spec] of Object.entries(specs)) {
        const version = npmResolved(npmLock, name);
        resolvedByManager.npm[name] = version;
        if (!version)
          problem(`${label}/package-lock.json: dependência direta ${name} ausente do lock`);
        else if (!satisfies(spec, version))
          problem(
            `${label}/package-lock.json: ${name} resolve ${version}, fora do spec ${spec}`,
          );
      }
    }

    // bun: obrigatório na raiz; em server/ só entra se existir.
    const bunLockPath = resolve(base, dir, "bun.lock");
    if (dir === "." || existsSync(bunLockPath)) {
      const bunLock = existsSync(bunLockPath) ? readJson(bunLockPath, true) : null;
      if (!existsSync(bunLockPath) && dir === ".")
        problem("raiz/bun.lock: ausente; rode `bun install --lockfile-only`");
      if (bunLock) {
        const workspace = bunLock.workspaces?.[""] ?? {};
        if (workspace.name !== manifest.name)
          problem(
            `${label}/bun.lock: workspace "${workspace.name}" diverge do manifesto ` +
              `"${manifest.name}"; rode \`bun install --lockfile-only\``,
          );
        for (const field of SPEC_FIELDS) {
          const divergent = sameSpecs(manifest[field], workspace[field]);
          if (divergent.length)
            problem(
              `${label}/bun.lock: ${field} divergem do manifesto ` +
                `(${divergent.join(", ")}); rode \`bun install --lockfile-only\``,
            );
        }
        const divergentOverrides = sameSpecs(manifest.overrides, bunLock.overrides);
        if (divergentOverrides.length)
          problem(
            `${label}/bun.lock: overrides divergem do manifesto ` +
              `(${divergentOverrides.join(", ")}); rode \`bun install --lockfile-only\``,
          );
        resolvedByManager.bun = {};
        for (const [name, spec] of Object.entries(specs)) {
          const version = bunResolved(bunLock, name);
          resolvedByManager.bun[name] = version;
          if (!version)
            problem(`${label}/bun.lock: dependência direta ${name} ausente do lock`);
          else if (!satisfies(spec, version))
            problem(`${label}/bun.lock: ${name} resolve ${version}, fora do spec ${spec}`);
        }
      }
    }

    // Spec exato tem que resolver igual nos dois; range pode divergir.
    if (resolvedByManager.npm && resolvedByManager.bun) {
      const withinRange = [];
      for (const [name, spec] of Object.entries(specs)) {
        const npmVersion = resolvedByManager.npm[name];
        const bunVersion = resolvedByManager.bun[name];
        if (!npmVersion || !bunVersion || npmVersion === bunVersion) continue;
        if (isExactSpec(spec))
          problem(
            `${label}: ${name} tem spec exato ${spec}, mas npm resolve ${npmVersion} ` +
              `e bun resolve ${bunVersion}`,
          );
        else withinRange.push(`${name} npm=${npmVersion} bun=${bunVersion}`);
      }
      if (withinRange.length)
        log(
          `${label}: ${withinRange.length} dependência(s) diretas resolvem versões ` +
            `diferentes dentro do range (esperado): ${withinRange.join("; ")}`,
        );
    }
  }

  // Proteção de supply-chain do bun não pode sumir em silêncio.
  try {
    const bunfig = readFileSync(resolve(base, "bunfig.toml"), "utf8");
    if (!/^\s*minimumReleaseAge\s*=\s*86400\s*$/m.test(bunfig))
      problem("bunfig.toml: minimumReleaseAge = 86400 ausente ou alterado");
  } catch {
    problem("bunfig.toml: ausente; a proteção minimumReleaseAge deve ser mantida");
  }

  if (problems.length) {
    for (const message of problems) error(`FALHA: ${message}`);
    return false;
  }
  log("Paridade npm+bun consistente com os manifestos (specs, diretas e overrides).");
  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCheck() ? 0 : 1);
}
