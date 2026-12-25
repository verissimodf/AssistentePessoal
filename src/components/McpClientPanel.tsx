// Cliente MCP governado (Fase 1, item 1.8 — Pacote G): painel admin mínimo.
// Servidor nasce desabilitado; ferramentas descobertas ficam em QUARENTENA
// (invisíveis para agentes) até o admin classificar escopo + D9. Registrar um
// servidor stdio é confiar em código local — a tela diz isso sem rodeio.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  listMcpServers,
  registerMcpServer,
  getMcpServer,
  discoverMcpServer,
  setMcpServerEnabled,
  deleteMcpServer,
  classifyMcpTool,
  quarantineMcpTool,
  listMcpCalls,
  type McpServer,
  type McpCall,
} from "@/lib/bridge";
import { useI18n, type Lang } from "@/lib/i18n";

const SCOPES = [
  "web",
  "web:write",
  "memories:read",
  "memories:write",
  "documents:read",
  "documents:write",
  "comms:read",
  "comms:send",
  "comms:write",
  "kh:read",
  "kh:write",
  "integrations:read",
  "integrations:write",
  "media:read",
  "media:generate",
  "media:publish",
  "engineering:read",
  "engineering:write",
  "engineering:run",
  "skills:read",
];

const TX: Record<Lang, Record<string, string>> = {
  pt: {
    title: "Cliente MCP governado",
    warn: "Servidor stdio é código local confiável (equivalente a host:run). Ferramentas descobertas ficam em quarentena, invisíveis para agentes, até você classificar escopo e aprovação (D9).",
    name: "Nome",
    command: "Comando (caminho absoluto, sem shell)",
    args: "Argumentos (um por linha)",
    register: "Registrar (nasce desabilitado)",
    discover: "Descobrir ferramentas",
    enabled: "Habilitado",
    remove: "Remover",
    quarantine: "quarentena",
    classified: "classificada",
    scope: "Escopo",
    d9: "Exigir aprovação (D9)",
    classify: "Classificar",
    requarantine: "Voltar à quarentena",
    calls: "Chamadas recentes (sem conteúdo)",
    empty: "Nenhum servidor MCP registrado.",
    loading: "Carregando…",
    error: "Falha",
    refresh: "Atualizar",
  },
  en: {
    title: "Governed MCP client",
    warn: "A stdio server is trusted local code (equivalent to host:run). Discovered tools stay quarantined, invisible to agents, until you classify scope and approval (D9).",
    name: "Name",
    command: "Command (absolute path, no shell)",
    args: "Arguments (one per line)",
    register: "Register (starts disabled)",
    discover: "Discover tools",
    enabled: "Enabled",
    remove: "Remove",
    quarantine: "quarantine",
    classified: "classified",
    scope: "Scope",
    d9: "Require approval (D9)",
    classify: "Classify",
    requarantine: "Back to quarantine",
    calls: "Recent calls (no content)",
    empty: "No MCP server registered.",
    loading: "Loading…",
    error: "Failed",
    refresh: "Refresh",
  },
  es: {
    title: "Cliente MCP gobernado",
    warn: "Un servidor stdio es código local confiable (equivalente a host:run). Las herramientas descubiertas quedan en cuarentena, invisibles para agentes, hasta clasificar alcance y aprobación (D9).",
    name: "Nombre",
    command: "Comando (ruta absoluta, sin shell)",
    args: "Argumentos (uno por línea)",
    register: "Registrar (nace deshabilitado)",
    discover: "Descubrir herramientas",
    enabled: "Habilitado",
    remove: "Eliminar",
    quarantine: "cuarentena",
    classified: "clasificada",
    scope: "Alcance",
    d9: "Exigir aprobación (D9)",
    classify: "Clasificar",
    requarantine: "Volver a cuarentena",
    calls: "Llamadas recientes (sin contenido)",
    empty: "Ningún servidor MCP registrado.",
    loading: "Cargando…",
    error: "Fallo",
    refresh: "Actualizar",
  },
};

export function McpClientPanel() {
  const { lang } = useI18n();
  const x = (k: string) => TX[lang][k] ?? TX.pt[k] ?? k;
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [calls, setCalls] = useState<McpCall[]>([]);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", command: "", args: "" });
  const [draft, setDraft] = useState<Record<string, { scope: string; d9: boolean }>>({});

  const carregar = async () => {
    const list = await listMcpServers();
    if (!list) {
      setServers([]);
      return;
    }
    const full = await Promise.all(list.map(async (s) => (await getMcpServer(s.id)) ?? s));
    setServers(full);
    setCalls((await listMcpCalls(20)) ?? []);
  };
  useEffect(() => {
    carregar().catch(() => setServers([]));
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErro(null);
    try {
      await fn();
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="hud-panel space-y-4 p-4 md:col-span-2">
      <div className="flex items-center justify-between">
        <span className="font-display">{x("title")}</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run(carregar)}>
          {x("refresh")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{x("warn")}</p>
      {erro && (
        <p className="text-sm text-red-400">
          {x("error")}: {erro}
        </p>
      )}
      <div className="grid gap-2 md:grid-cols-3">
        <Input
          placeholder={x("name")}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <Input
          placeholder={x("command")}
          value={form.command}
          onChange={(e) => setForm({ ...form, command: e.target.value })}
        />
        <Input
          placeholder={x("args")}
          value={form.args}
          onChange={(e) => setForm({ ...form, args: e.target.value })}
        />
      </div>
      <Button
        size="sm"
        disabled={busy || !form.name || !form.command}
        onClick={() =>
          run(async () => {
            await registerMcpServer({
              name: form.name,
              command: form.command,
              args: form.args
                .split("\n")
                .map((a) => a.trim())
                .filter(Boolean),
            });
            setForm({ name: "", command: "", args: "" });
          })
        }
      >
        {x("register")}
      </Button>

      {servers === null && <p className="text-sm text-muted-foreground">{x("loading")}</p>}
      {servers?.length === 0 && <p className="text-sm text-muted-foreground">{x("empty")}</p>}
      {servers?.map((s) => (
        <div key={s.id} className="space-y-2 rounded border border-input p-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-display">{s.name}</span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {s.command} {s.args.join(" ")}
            </span>
            {s.lastErrorCode && <span className="text-xs text-red-400">{s.lastErrorCode}</span>}
            <label className="ml-auto flex items-center gap-2 text-xs">
              {x("enabled")}
              <Switch
                checked={s.enabled}
                onCheckedChange={(v) => run(() => setMcpServerEnabled(s.id, v))}
              />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run(() => discoverMcpServer(s.id))}
            >
              {x("discover")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run(() => deleteMcpServer(s.id))}
            >
              {x("remove")}
            </Button>
          </div>
          {s.tools?.map((t) => {
            const d = draft[t.id] ?? { scope: t.scope ?? "web", d9: t.requiresApproval };
            return (
              <div key={t.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono">{t.publicName}</span>
                <span
                  className={`rounded px-2 py-0.5 ${t.status === "classified" ? "bg-secondary" : "bg-red-500/20"}`}
                >
                  {x(t.status === "classified" ? "classified" : "quarantine")}
                  {t.scope ? ` · ${t.scope}` : ""}
                  {t.requiresApproval ? " · D9" : ""}
                </span>
                <span className="text-muted-foreground">{t.description}</span>
                <select
                  className="rounded-md border border-input bg-secondary px-2 py-1"
                  value={d.scope}
                  onChange={(e) => setDraft({ ...draft, [t.id]: { ...d, scope: e.target.value } })}
                >
                  {SCOPES.map((sc) => (
                    <option key={sc} value={sc}>
                      {sc}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={d.d9}
                    onChange={(e) => setDraft({ ...draft, [t.id]: { ...d, d9: e.target.checked } })}
                  />
                  {x("d9")}
                </label>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => run(() => classifyMcpTool(t.id, d.scope, d.d9))}
                >
                  {x("classify")}
                </Button>
                {t.status === "classified" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => run(() => quarantineMcpTool(t.id))}
                  >
                    {x("requarantine")}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      ))}

      {calls.length > 0 && (
        <div className="space-y-1">
          <h4 className="hud-label">{x("calls")}</h4>
          {calls.map((c) => (
            <p key={c.id} className="font-mono text-[11px] text-muted-foreground">
              {c.created_at} · {c.public_name} · {c.scope} · {c.outcome} · {c.duration_ms}ms
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
