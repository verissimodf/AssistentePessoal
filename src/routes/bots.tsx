import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Pause, Play, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  api,
  collection,
  listHarnessDomains,
  ping,
  type Agent,
  type Bot,
  type HarnessDomain,
  type Run,
} from "@/lib/bridge";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/bots")({
  head: () => ({
    meta: [
      { title: "Bots autônomos — Jarvis" },
      {
        name: "description",
        content: "Configure bots que executam ações autônomas por agenda ou gatilho.",
      },
      { property: "og:title", content: "Bots autônomos — Jarvis" },
      { property: "og:description", content: "Automação local com o Jarvis." },
    ],
  }),
  component: BotsPage,
});

type ScheduledJob = {
  id: string;
  botId: string;
  triggerType: string;
  status: string;
  attempts: number;
  runId: string | null;
  lastError: string | null;
  createdAt: string;
};

const store = collection<Bot>("bots");
const agents = collection<Agent>("agents");
const blank: Partial<Bot> = {
  name: "",
  goal: "",
  agent_id: "jarvis",
  trigger_type: "daily",
  trigger_value: "08:00",
  autonomy: "confirm",
  max_steps: 8,
  enabled: true,
  scopes: ["web", "memories:read"],
  harness_domain_id: "",
};
const BOT_SCOPES = [
  "web",
  "memories:read",
  "memories:write",
  "host:run",
  "comms:read",
  "comms:send",
];

function BotsPage() {
  const { t } = useI18n();
  const [items, setItems] = useState<Bot[]>([]);
  const [ags, setAgs] = useState<Agent[]>([]);
  const [harnessDomains, setHarnessDomains] = useState<HarnessDomain[]>([]);
  const [edit, setEdit] = useState<Partial<Bot>>(blank);
  const [runs, setRuns] = useState<Run[]>([]);
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  const refresh = () => store.list().then(setItems);
  const refreshJobs = () =>
    ping().then((online) => (online ? api<ScheduledJob[]>("/api/jobs").then(setJobs) : undefined));
  useEffect(() => {
    refresh();
    agents.list().then(setAgs);
    listHarnessDomains()
      .then(setHarnessDomains)
      .catch(() => undefined);
    refreshJobs().catch(() => undefined);
  }, []);

  const triggers = [
    ["daily", t("t_daily")],
    ["interval", t("t_interval")],
    ["voice", t("t_voice")],
    ["file", t("t_file")],
    ["message", t("t_message")],
  ] as const;
  const autonomy = [
    ["confirm", t("a_confirm")],
    ["safe", t("a_safe")],
    ["full", t("a_full")],
  ] as const;

  const runNow = async (b: Bot) => {
    if (!(await ping())) {
      toast.info(t("demo_hint"));
      return;
    }
    try {
      await api(`/api/bots/${b.id}/run`, { method: "POST" });
      toast.success(t("run_now"));
      setRuns(await api<Run[]>(`/api/bots/${b.id}/runs`));
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 md:p-10">
      <PageHeader title={t("bots_title")} sub={t("bots_sub")} />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          {jobs.length > 0 && (
            <div className="hud-panel p-4">
              <div className="hud-label mb-2">Fila durável recente</div>
              {jobs.slice(0, 10).map((job) => (
                <div
                  key={job.id}
                  className="flex flex-wrap justify-between gap-2 border-t border-border py-2 text-xs"
                >
                  <span>
                    {items.find((b) => b.id === job.botId)?.name || job.botId} · {job.triggerType} ·{" "}
                    {job.createdAt}
                  </span>
                  <span
                    className={
                      job.status === "needs_reconciliation"
                        ? "text-destructive"
                        : "text-muted-foreground"
                    }
                  >
                    {job.status}
                    {job.status === "needs_reconciliation"
                      ? " — verifique o resultado antes de repetir"
                      : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
          {items.map((b) => (
            <div key={b.id} className="hud-panel p-4">
              <div className="flex items-start gap-3">
                <Zap
                  className={`mt-1 h-4 w-4 ${b.enabled ? "text-accent" : "text-muted-foreground"}`}
                />
                <div className="flex-1 cursor-pointer" onClick={() => setEdit(b)}>
                  <div className="font-display text-lg">{b.name}</div>
                  <div className="hud-label mt-1">
                    {triggers.find((x) => x[0] === b.trigger_type)?.[1]} {b.trigger_value} ·{" "}
                    {autonomy.find((x) => x[0] === b.autonomy)?.[1]} · ≤{b.max_steps}
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{b.goal}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => runNow(b)}>
                  <Play className="h-3 w-3" />
                  {t("run_now")}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={async () => {
                    await store.save({ ...b, enabled: !b.enabled });
                    refresh();
                  }}
                  aria-label={b.enabled ? t("pause") : t("resume")}
                >
                  {b.enabled ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={async () => {
                    await store.remove(b.id);
                    refresh();
                  }}
                  aria-label={t("delete")}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
          {runs.length > 0 && (
            <div className="hud-panel p-4">
              <div className="hud-label mb-2">{t("runs")}</div>
              {runs.map((r) => (
                <pre
                  key={r.id}
                  className="mb-2 whitespace-pre-wrap font-mono text-xs text-muted-foreground"
                >
                  [{r.started_at}] {r.status}: {r.output}
                </pre>
              ))}
            </div>
          )}
        </div>
        <div className="hud-panel space-y-3 p-4">
          <Input
            placeholder={t("name")}
            value={edit.name || ""}
            onChange={(e) => setEdit({ ...edit, name: e.target.value })}
          />
          <Textarea
            rows={4}
            placeholder={t("goal")}
            value={edit.goal || ""}
            onChange={(e) => setEdit({ ...edit, goal: e.target.value })}
          />
          <label className="hud-label block">{t("nav_agents")}</label>
          <select
            className="w-full rounded-md border border-input bg-secondary p-2 text-sm"
            value={edit.agent_id}
            onChange={(e) => setEdit({ ...edit, agent_id: e.target.value })}
          >
            {ags.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <label className="hud-label block">{t("trigger")}</label>
          <div className="flex gap-2">
            <select
              className="flex-1 rounded-md border border-input bg-secondary p-2 text-sm"
              value={edit.trigger_type}
              onChange={(e) =>
                setEdit({ ...edit, trigger_type: e.target.value as Bot["trigger_type"] })
              }
            >
              {triggers.map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </select>
            <Input
              className="w-36"
              value={edit.trigger_value || ""}
              onChange={(e) => setEdit({ ...edit, trigger_value: e.target.value })}
              placeholder="08:00 / 30 / frase / caminho"
            />
          </div>
          <label className="hud-label block">{t("autonomy")}</label>
          <select
            className="w-full rounded-md border border-input bg-secondary p-2 text-sm"
            value={edit.autonomy}
            onChange={(e) => setEdit({ ...edit, autonomy: e.target.value as Bot["autonomy"] })}
          >
            {autonomy.map(([id, l]) => (
              <option key={id} value={id}>
                {l}
              </option>
            ))}
          </select>
          <label className="hud-label block">Permissões / Permissions</label>
          <div className="grid grid-cols-2 gap-1 text-xs">
            {BOT_SCOPES.map((sc) => {
              const on = (edit.scopes ?? []).includes(sc);
              return (
                <label key={sc} className="flex items-center gap-2 font-mono">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      setEdit({
                        ...edit,
                        scopes: on
                          ? (edit.scopes ?? []).filter((x) => x !== sc)
                          : [...(edit.scopes ?? []), sc],
                      })
                    }
                  />
                  {sc}
                </label>
              );
            })}
          </div>
          {edit.id && !edit.owner_admin_id && (
            <p className="text-xs text-muted-foreground">legacy_unowned</p>
          )}
          <label className="hud-label block">Domínio de Aprendizado (Harness²)</label>
          <select
            className="w-full rounded-md border border-input bg-secondary p-2 text-sm"
            value={edit.harness_domain_id ?? ""}
            onChange={(e) => setEdit({ ...edit, harness_domain_id: e.target.value || null })}
          >
            <option value="">Nenhum (execução padrão)</option>
            {harnessDomains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} (v{d.active_version?.version_num ?? 1})
              </option>
            ))}
          </select>
          <label className="hud-label block">{t("max_steps")}</label>
          <Input
            type="number"
            min={1}
            max={50}
            value={edit.max_steps ?? 8}
            onChange={(e) => setEdit({ ...edit, max_steps: Number(e.target.value) })}
          />
          <div className="flex gap-2">
            <Button
              className="flex-1"
              onClick={async () => {
                if (!edit.name?.trim()) {
                  toast.error("Informe um nome para o bot.");
                  return;
                }
                try {
                  await store.save({ ...edit, name: edit.name.trim() });
                  toast.success(t("saved"));
                  setEdit(blank);
                  await refresh();
                } catch (e) {
                  toast.error(String((e as Error).message || "Falha ao salvar bot"));
                }
              }}
            >
              {t("save")}
            </Button>
            <Button variant="outline" onClick={() => setEdit(blank)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
