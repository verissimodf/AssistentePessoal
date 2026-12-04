import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Brain,
  CheckCircle2,
  FlaskConical,
  History,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  listHarnessPresets,
  installHarnessPreset,
  listHarnessDomains,
  createHarnessDomain,
  listHarnessVersions,
  rollbackHarnessVersion,
  listHarnessExperiences,
  addHarnessExperience,
  updateHarnessExperience,
  listHarnessProposals,
  optimizeHarnessDomain,
  approveHarnessProposal,
  rejectHarnessProposal,
  type HarnessDomain,
  type HarnessPreset,
  type HarnessExperience,
  type HarnessProposal,
  type HarnessVersion,
} from "@/lib/bridge";

export const Route = createFileRoute("/harness")({ component: HarnessStudioPage });

export function HarnessStudioPage() {
  const [presets, setPresets] = useState<HarnessPreset[]>([]);
  const [domains, setDomains] = useState<HarnessDomain[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [experiences, setExperiences] = useState<HarnessExperience[]>([]);
  const [versions, setVersions] = useState<HarnessVersion[]>([]);
  const [proposals, setProposals] = useState<HarnessProposal[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [activeTab, setActiveTab] = useState<"experiences" | "proposals" | "optimize" | "versions">(
    "experiences",
  );

  // Novo domínio
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newProvider, setNewProvider] = useState("ollama");

  // Nova experiência manual
  const [cue, setCue] = useState("");
  const [lesson, setLesson] = useState("");
  const [evidence, setEvidence] = useState("");

  // Otimização Propose-Probe-Compose
  const [optPrompt, setOptPrompt] = useState("");
  const [optMode, setOptMode] = useState<"parallel" | "sequential">("parallel");
  const [optRunning, setOptRunning] = useState(false);
  const [optResult, setOptResult] = useState<{
    kept_base: boolean;
    winner_output: string;
    selection_reason: string;
  } | null>(null);

  const selected = domains.find((d) => d.id === selectedId) || domains[0] || null;

  const loadAll = async () => {
    try {
      const [p, d, props] = await Promise.all([
        listHarnessPresets(),
        listHarnessDomains(),
        listHarnessProposals(),
      ]);
      setPresets(p);
      setDomains(d);
      setProposals(props);
      if (!selectedId && d[0]) setSelectedId(d[0].id);
    } catch (e) {
      toast.error(String((e as Error).message || "Falha ao carregar Harness Studio"));
    }
  };

  const loadSelectedDetails = async (domainId: string, q = searchQ) => {
    if (!domainId) return;
    try {
      const [exps, vers, props] = await Promise.all([
        listHarnessExperiences(domainId, { q }),
        listHarnessVersions(domainId),
        listHarnessProposals({ domainId }),
      ]);
      setExperiences(exps);
      setVersions(vers);
      setProposals(props);
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selected?.id) void loadSelectedDetails(selected.id, searchQ);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const handleInstallPreset = async (presetId: string) => {
    try {
      const res = await installHarnessPreset(presetId);
      toast.success(
        res.alreadyInstalled
          ? `Preset "${res.domain.name}" já estava instalado.`
          : `Domínio "${res.domain.name}" instalado!`,
      );
      await loadAll();
      setSelectedId(res.domain.id);
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  const handleCreateDomain = async () => {
    if (!newName.trim()) {
      toast.error("Informe um nome para o domínio.");
      return;
    }
    try {
      const trimmedSlug = newSlug.trim();
      const dom = await createHarnessDomain({
        name: newName.trim(),
        ...(trimmedSlug ? { slug: trimmedSlug } : {}),
        preferred_provider: newProvider,
      });
      toast.success(`Domínio "${dom.name}" criado!`);
      setNewName("");
      setNewSlug("");
      await loadAll();
      setSelectedId(dom.id);
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  const handleAddExperience = async () => {
    if (!selected) return;
    if (!cue.trim() || !lesson.trim() || !evidence.trim()) {
      toast.error("Preencha gatilho (cue), lição e evidência.");
      return;
    }
    try {
      await addHarnessExperience(selected.id, {
        cue: cue.trim(),
        lesson: lesson.trim(),
        evidence: evidence.trim(),
      });
      toast.success("Experiência registrada na biblioteca do domínio.");
      setCue("");
      setLesson("");
      setEvidence("");
      await loadSelectedDetails(selected.id);
      await loadAll();
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  const handleOptimize = async () => {
    if (!selected || !optPrompt.trim()) {
      toast.error("Descreva a tarefa de teste (somente-leitura/rascunho).");
      return;
    }
    setOptRunning(true);
    setOptResult(null);
    const tid = toast.loading("Executando Propose–Probe–Compose (k=1) em provedor local...");
    try {
      const res = await optimizeHarnessDomain(selected.id, {
        taskPrompt: optPrompt.trim(),
        mode: optMode,
        k: 1,
      });
      toast.dismiss(tid);
      setOptResult({
        kept_base: res.kept_base,
        winner_output: res.winner_output,
        selection_reason: res.selection_reason,
      });
      toast.success(
        res.kept_base
          ? "Seleção anônima manteve o Harness original (sem ganho suficiente)."
          : "Nova proposta de evolução gerada para revisão D9!",
      );
      await loadSelectedDetails(selected.id);
      await loadAll();
    } catch (e) {
      toast.dismiss(tid);
      toast.error(String((e as Error).message));
    } finally {
      setOptRunning(false);
    }
  };

  const handleApprove = async (proposalId: string) => {
    try {
      const res = await approveHarnessProposal(proposalId);
      toast.success(
        `Proposta promovida para v${res.domain.active_version?.version_num ?? 1} (+${res.experiences_added} lições).`,
      );
      if (selected) await loadSelectedDetails(selected.id);
      await loadAll();
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  const handleReject = async (proposalId: string) => {
    try {
      await rejectHarnessProposal(proposalId, "Rejeitada pelo operador no Harness Studio");
      toast.info("Proposta rejeitada.");
      if (selected) await loadSelectedDetails(selected.id);
      await loadAll();
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  const handleRollback = async (versionId: string) => {
    if (!selected) return;
    try {
      const dom = await rollbackHarnessVersion(selected.id, versionId);
      toast.success(`Rollback concluído — versão ativa: v${dom.active_version?.version_num}.`);
      await loadSelectedDetails(selected.id);
      await loadAll();
    } catch (e) {
      toast.error(String((e as Error).message));
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 md:p-10 space-y-6">
      <PageHeader
        title="Harness² Studio — Aprendizado Contínuo"
        sub="Evolução recursiva de agentes por domínio (c1..c6), cooperação JEV Reflex e governança D9 com custo zero em FreeLLM/Ollama."
      />

      {/* Presets prontos */}
      <section className="hud-panel p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="hud-label flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-primary" /> Presets Prontos (1-clique)
          </div>
          <span className="text-[11px] text-muted-foreground">
            FreeLLM / Ollama · Zero efeito destrutivo sem D9
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {presets.map((p) => {
            const installed = domains.some((d) => d.slug === p.slug);
            return (
              <div
                key={p.id}
                className="rounded-md border border-border bg-secondary/40 p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">{p.name}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {p.category}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{p.description}</p>
                </div>
                <Button
                  size="sm"
                  variant={installed ? "outline" : "default"}
                  onClick={() => handleInstallPreset(p.id)}
                >
                  {installed ? "Já instalado" : "Instalar Preset"}
                </Button>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
        {/* Coluna esquerda: Domínios + Criar novo */}
        <aside className="space-y-4">
          <div className="hud-panel p-4 space-y-2">
            <div className="hud-label">Domínios ({domains.length})</div>
            {domains.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Instale um preset acima ou crie um domínio abaixo.
              </p>
            )}
            <div className="space-y-1.5">
              {domains.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedId(d.id)}
                  className={`w-full text-left rounded-md border p-2.5 transition-colors ${
                    selected?.id === d.id
                      ? "border-primary bg-primary/10"
                      : "border-border bg-secondary/30 hover:bg-secondary/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-foreground truncate">{d.name}</span>
                    <Badge variant="outline" className="text-[10px] shrink-0">
                      v{d.active_version?.version_num ?? 1}
                    </Badge>
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground mt-0.5 truncate">
                    {d.slug}
                  </div>
                  <div className="flex items-center gap-2 mt-1.5 text-[10px] text-muted-foreground">
                    <span>{d.experience_count} lições</span>
                    <span>·</span>
                    <span>{d.pending_proposals} propostas</span>
                    <span>·</span>
                    <span>{d.preferred_provider}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="hud-panel p-4 space-y-2.5">
            <div className="hud-label flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" /> Novo Domínio
            </div>
            <Input
              placeholder="Nome (ex.: YouTube Automação IA)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Input
              placeholder="Slug opcional (ex.: conteudo/yt-ia)"
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
            />
            <select
              className="w-full rounded-md border border-input bg-secondary p-2 text-xs text-foreground"
              value={newProvider}
              onChange={(e) => setNewProvider(e.target.value)}
            >
              <option value="ollama">Ollama local (custo zero)</option>
              <option value="freellm">FreeLLM proxy (custo zero)</option>
            </select>
            <Button size="sm" className="w-full" onClick={handleCreateDomain}>
              Criar Domínio
            </Button>
          </div>
        </aside>

        {/* Coluna direita: Detalhes do domínio selecionado */}
        <section className="space-y-4">
          {!selected ? (
            <div className="hud-panel p-8 text-center text-sm text-muted-foreground">
              Selecione ou instale um domínio para gerenciar sua biblioteca de experiências,
              otimizações Propose–Probe–Compose e versões D9.
            </div>
          ) : (
            <>
              <div className="hud-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-foreground">{selected.name}</h2>
                  <p className="text-xs text-muted-foreground">{selected.description}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    {
                      id: "experiences",
                      label: `Experiências (${experiences.length})`,
                      icon: Brain,
                    },
                    {
                      id: "proposals",
                      label: `Propostas D9 (${proposals.filter((p) => p.status === "pending").length})`,
                      icon: CheckCircle2,
                    },
                    { id: "optimize", label: "Otimizar (k=1)", icon: FlaskConical },
                    { id: "versions", label: `Versões (${versions.length})`, icon: History },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <Button
                        key={tab.id}
                        size="sm"
                        variant={activeTab === tab.id ? "default" : "outline"}
                        onClick={() => setActiveTab(tab.id as typeof activeTab)}
                      >
                        <Icon className="h-3.5 w-3.5 mr-1.5" />
                        {tab.label}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {activeTab === "experiences" && (
                <div className="space-y-4">
                  <div className="hud-panel p-4 space-y-2.5">
                    <div className="hud-label">
                      Registrar Lição Verificada (cue / lesson / evidence)
                    </div>
                    <Input
                      placeholder="Gatilho (cue) — ex.: vídeo Reels 45s sobre IA local"
                      value={cue}
                      onChange={(e) => setCue(e.target.value)}
                    />
                    <Textarea
                      rows={2}
                      placeholder="Lição aprendida reutilizável..."
                      value={lesson}
                      onChange={(e) => setLesson(e.target.value)}
                    />
                    <Input
                      placeholder="Evidência verificável — ex.: run:abc123 ou vídeo referência URL"
                      value={evidence}
                      onChange={(e) => setEvidence(e.target.value)}
                    />
                    <Button size="sm" onClick={handleAddExperience}>
                      Salvar na Biblioteca
                    </Button>
                  </div>

                  <div className="hud-panel p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Search className="h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Buscar na biblioteca FTS5..."
                        value={searchQ}
                        onChange={(e) => {
                          setSearchQ(e.target.value);
                          void loadSelectedDetails(selected.id, e.target.value);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      {experiences.map((exp) => (
                        <div
                          key={exp.id}
                          className="rounded-md border border-border bg-secondary/30 p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-primary">[{exp.cue}]</span>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="text-[10px]">
                                score {exp.score.toFixed(1)}
                              </Badge>
                              <button
                                type="button"
                                className="text-[10px] text-muted-foreground hover:text-destructive"
                                onClick={async () => {
                                  await updateHarnessExperience(exp.id, { status: "deprecated" });
                                  toast.info("Lição arquivada.");
                                  await loadSelectedDetails(selected.id);
                                }}
                              >
                                Arquivar
                              </button>
                            </div>
                          </div>
                          <p className="text-foreground">{exp.lesson}</p>
                          <p className="text-[11px] font-mono text-muted-foreground">
                            Evidência: {exp.evidence}
                          </p>
                        </div>
                      ))}
                      {experiences.length === 0 && (
                        <p className="text-xs text-muted-foreground text-center py-4">
                          Nenhuma experiência encontrada neste domínio.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "proposals" && (
                <div className="space-y-3">
                  {proposals.map((prop) => (
                    <div key={prop.id} className="hud-panel p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge variant={prop.status === "pending" ? "default" : "outline"}>
                            {prop.status}
                          </Badge>
                          <span className="text-xs font-mono text-muted-foreground">
                            modo={prop.mode} · k={prop.k_budget} · tokens=
                            {prop.ledger?.total_tokens ?? 0} · US$
                            {(prop.ledger?.total_usd ?? 0).toFixed(4)}
                          </span>
                        </div>
                        {prop.status === "pending" && (
                          <div className="flex gap-2">
                            <Button size="sm" onClick={() => handleApprove(prop.id)}>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Aprovar & Promover
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleReject(prop.id)}
                            >
                              <XCircle className="h-3.5 w-3.5 mr-1" /> Rejeitar
                            </Button>
                          </div>
                        )}
                      </div>
                      {prop.selection_notes && (
                        <p className="text-xs text-muted-foreground">{prop.selection_notes}</p>
                      )}
                      {Object.entries(prop.diff || {}).map(([comp, change]) => (
                        <div
                          key={comp}
                          className="rounded border border-border bg-secondary/30 p-2.5 text-xs space-y-1"
                        >
                          <div className="font-mono font-semibold text-primary">{comp}</div>
                          {change.before && (
                            <div className="text-muted-foreground line-through">
                              {change.before.slice(0, 300)}
                            </div>
                          )}
                          <div className="text-emerald-400">{change.after.slice(0, 600)}</div>
                        </div>
                      ))}
                    </div>
                  ))}
                  {proposals.length === 0 && (
                    <div className="hud-panel p-6 text-center text-xs text-muted-foreground">
                      Nenhuma proposta registrada neste domínio ainda.
                    </div>
                  )}
                </div>
              )}

              {activeTab === "optimize" && (
                <div className="hud-panel p-4 space-y-3">
                  <div className="hud-label">
                    Laboratório Propose–Probe–Compose (k=1 · Somente-leitura / Rascunho)
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Executa Base + candidato Invariante (INV) + candidato de Domínio (DOM), compõe
                    as melhorias e faz seleção anônima no provedor local (
                    {selected.preferred_provider}
                    ).
                  </p>
                  <Textarea
                    rows={3}
                    placeholder="Ex.: Criar roteiro de 45s para Reels ensinando como automatizar backups locais com IA..."
                    value={optPrompt}
                    onChange={(e) => setOptPrompt(e.target.value)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className="rounded-md border border-input bg-secondary px-3 py-1.5 text-xs text-foreground"
                      value={optMode}
                      onChange={(e) => setOptMode(e.target.value as "parallel" | "sequential")}
                    >
                      <option value="parallel">Modo Paralelo (INV + DOM juntos)</option>
                      <option value="sequential">Modo Sequencial (refinamento encadeado)</option>
                    </select>
                    <Button size="sm" disabled={optRunning} onClick={handleOptimize}>
                      <FlaskConical className="h-3.5 w-3.5 mr-1.5" />
                      {optRunning ? "Otimizando..." : "Rodar Ciclo k=1"}
                    </Button>
                  </div>
                  {optResult && (
                    <div className="rounded-md border border-border bg-secondary/40 p-3 space-y-2 text-xs">
                      <div className="font-semibold text-primary">
                        {optResult.kept_base
                          ? "Resultado: Harness base mantido"
                          : "Resultado: Nova proposta gerada (veja na aba Propostas D9)"}
                      </div>
                      <p className="text-muted-foreground">{optResult.selection_reason}</p>
                      <pre className="whitespace-pre-wrap text-foreground font-sans bg-background/60 p-2.5 rounded border border-border">
                        {optResult.winner_output}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {activeTab === "versions" && (
                <div className="space-y-2.5">
                  {versions.map((v) => (
                    <div
                      key={v.id}
                      className="hud-panel p-4 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            v{v.version_num}
                          </span>
                          <Badge variant={v.status === "active" ? "default" : "outline"}>
                            {v.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">{v.notes}</p>
                      </div>
                      {v.status !== "active" && (
                        <Button size="sm" variant="outline" onClick={() => handleRollback(v.id)}>
                          <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Rollback para v
                          {v.version_num}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
