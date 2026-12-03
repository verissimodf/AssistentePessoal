import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Network, RefreshCw, Sparkles, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getKhGraph,
  reviewKhRelationship,
  type KhGraphEdge,
  type KhGraphNode,
  type KhGraphResponse,
} from "@/lib/bridge";
import { toast } from "sonner";

type Props = {
  libraryId?: string | null;
  notebookId?: string | null;
  onNavigateAcervo?: (node: KhGraphNode) => void;
};

type PosNode = KhGraphNode & { x: number; y: number; vx: number; vy: number };

const TYPE_COLOR: Record<string, string> = {
  library: "#22d3ee",
  notebook: "#10b981",
  source: "#38bdf8",
  entity: "#f59e0b",
  memory: "#a855f7",
  chunk: "#94a3b8",
};

const ALL_TYPES: Array<{ id: KhGraphNode["type"]; label: string }> = [
  { id: "library", label: "Bibliotecas" },
  { id: "notebook", label: "Notebooks" },
  { id: "source", label: "Fontes" },
  { id: "entity", label: "Entidades" },
  { id: "memory", label: "Memórias" },
];

function computeForceLayout(
  nodes: KhGraphNode[],
  edges: KhGraphEdge[],
  width: number,
  height: number,
): PosNode[] {
  const cx = width / 2;
  const cy = height / 2;
  const list: PosNode[] = nodes.map((n, i) => {
    const angle = (i * 2 * Math.PI) / Math.max(1, nodes.length);
    const radius =
      n.type === "library" ? 70 : n.type === "notebook" ? 135 : n.type === "source" ? 200 : 240;
    return {
      ...n,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    };
  });

  const byKey = new Map(list.map((n) => [n.key, n]));
  const iterations = Math.min(80, Math.max(25, Math.floor(1400 / Math.max(1, list.length))));

  for (let step = 0; step < iterations; step++) {
    // Repulsion
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (!b) continue;
        const dx = b.x - a.x || 0.01;
        const dy = b.y - a.y || 0.01;
        const distSq = dx * dx + dy * dy + 40;
        const force = 1800 / distSq;
        const dist = Math.sqrt(distSq);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }
    // Attraction along edges
    for (const e of edges) {
      const a = byKey.get(e.source);
      const b = byKey.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = e.structural ? 85 : 115;
      const f = (dist - target) * 0.025;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }
    // Gravity & damping
    for (const n of list) {
      n.vx = (n.vx + (cx - n.x) * 0.008) * 0.78;
      n.vy = (n.vy + (cy - n.y) * 0.008) * 0.78;
      n.x = Math.max(28, Math.min(width - 28, n.x + n.vx));
      n.y = Math.max(28, Math.min(height - 28, n.y + n.vy));
    }
  }
  return list;
}

export function KnowledgeGraphCanvas({ libraryId, notebookId, onNavigateAcervo }: Props) {
  const [graph, setGraph] = useState<KhGraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [includeInferred, setIncludeInferred] = useState(true);
  const [minConfidence, setMinConfidence] = useState(0);
  const [activeTypes, setActiveTypes] = useState<Set<KhGraphNode["type"]>>(
    () => new Set(["library", "notebook", "source", "entity", "memory"]),
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await getKhGraph({
        libraryId: libraryId ?? null,
        notebookId: notebookId ?? null,
        includeInferred,
        minConfidence,
        nodeTypes: [...activeTypes],
      });
      setGraph(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, notebookId, includeInferred, minConfidence, activeTypes]);

  const width = 760;
  const height = 460;

  const laidOut = useMemo(() => {
    if (!graph) return [];
    return computeForceLayout(graph.nodes, graph.edges, width, height);
  }, [graph]);

  const posByKey = useMemo(() => new Map(laidOut.map((n) => [n.key, n])), [laidOut]);
  const selectedNode = selectedKey ? posByKey.get(selectedKey) || null : null;

  const connectedEdges = useMemo(() => {
    if (!graph || !selectedKey) return [];
    return graph.edges.filter((e) => e.source === selectedKey || e.target === selectedKey);
  }, [graph, selectedKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !graph) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-width / 2, -height / 2);

    // Draw edges
    for (const e of graph.edges) {
      const a = posByKey.get(e.source);
      const b = posByKey.get(e.target);
      if (!a || !b) continue;
      const isHighlighted = selectedKey && (e.source === selectedKey || e.target === selectedKey);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.setLineDash(e.kind === "inferred" ? [4, 4] : []);
      ctx.strokeStyle = isHighlighted
        ? "#22d3ee"
        : e.structural
          ? "rgba(148,163,184,0.28)"
          : e.kind === "explicit"
            ? "rgba(245,158,11,0.72)"
            : "rgba(56,189,248,0.42)";
      ctx.lineWidth = isHighlighted ? 2.2 : e.structural ? 1 : 1.5;
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Draw nodes
    for (const n of laidOut) {
      const color = TYPE_COLOR[n.type] || "#94a3b8";
      const r = Math.min(18, 7 + Math.sqrt(n.degree + 1) * 2.5);
      const isSel = n.key === selectedKey;

      ctx.beginPath();
      ctx.arc(n.x, n.y, isSel ? r + 4 : r, 0, Math.PI * 2);
      ctx.fillStyle = isSel ? color : `${color}cc`;
      ctx.fill();
      if (isSel) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.fillStyle = "#e2e8f0";
      ctx.font = isSel ? "bold 11px sans-serif" : "10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(n.label.slice(0, 22), n.x, n.y + r + 12);
    }

    ctx.restore();
  }, [graph, laidOut, posByKey, selectedKey, zoom]);

  const handleCanvasClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = width / rect.width;
    const scaleY = height / rect.height;
    const rawX = (ev.clientX - rect.left) * scaleX;
    const rawY = (ev.clientY - rect.top) * scaleY;
    const x = (rawX - width / 2) / zoom + width / 2;
    const y = (rawY - height / 2) / zoom + height / 2;

    let best: PosNode | null = null;
    let bestDist = 24;
    for (const n of laidOut) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bestDist) {
        best = n;
        bestDist = d;
      }
    }
    setSelectedKey(best ? best.key : null);
  };

  const toggleType = (t: KhGraphNode["type"]) => {
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t) && next.size > 1) next.delete(t);
      else next.add(t);
      return next;
    });
  };

  const handleReview = async (edgeId: string, decision: "confirm" | "reject") => {
    try {
      await reviewKhRelationship(edgeId, decision);
      toast.success(
        decision === "confirm" ? "Vínculo confirmado como explícito" : "Vínculo inferido removido",
      );
      await load();
    } catch {
      toast.error("Não foi possível revisar o vínculo");
    }
  };

  const stats = graph?.stats ?? {
    nodes: 0,
    edges: 0,
    semanticEdges: 0,
    explicit: 0,
    inferred: 0,
    entities: 0,
  };

  return (
    <div className="space-y-4" data-testid="knowledge-graph-canvas">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <div className="hud-panel p-3">
          <div className="hud-label">Nós Reais</div>
          <div className="font-display text-xl mt-1 text-primary">{stats.nodes}</div>
        </div>
        <div className="hud-panel p-3">
          <div className="hud-label">Entidades</div>
          <div className="font-display text-xl mt-1 text-amber-400">{stats.entities}</div>
        </div>
        <div className="hud-panel p-3">
          <div className="hud-label">Arestas Semânticas</div>
          <div className="font-display text-xl mt-1 text-cyan-400">{stats.semanticEdges}</div>
        </div>
        <div className="hud-panel p-3">
          <div className="hud-label">Explícitas</div>
          <div className="font-display text-xl mt-1 text-emerald-400">{stats.explicit}</div>
        </div>
        <div className="hud-panel p-3">
          <div className="hud-label">Inferidas</div>
          <div className="font-display text-xl mt-1 text-purple-400">{stats.inferred}</div>
        </div>
      </div>

      <div className="hud-panel p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {ALL_TYPES.map((t) => (
            <Button
              key={t.id}
              size="sm"
              variant={activeTypes.has(t.id) ? "default" : "outline"}
              className="h-7 text-xs gap-1.5"
              onClick={() => toggleType(t.id)}
            >
              <span
                className="h-2 w-2 rounded-full inline-block"
                style={{ backgroundColor: TYPE_COLOR[t.id] }}
              />
              {t.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeInferred}
              onChange={(e) => setIncludeInferred(e.target.checked)}
            />
            Inferidas
          </label>
          <label className="flex items-center gap-1.5">
            Conf. ≥ {Math.round(minConfidence * 100)}%
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={minConfidence}
              onChange={(e) => setMinConfidence(Number(e.target.value))}
              className="w-20"
            />
          </label>
          <Button
            size="icon"
            variant="outline"
            className="h-7 w-7"
            onClick={() => setZoom((z) => Math.min(2, z + 0.2))}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            className="h-7 w-7"
            onClick={() => setZoom((z) => Math.max(0.5, z - 0.2))}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="hud-panel p-3 bg-secondary/20 relative overflow-hidden">
          <div className="text-xs text-muted-foreground flex items-center gap-2 mb-2">
            <Network className="h-3.5 w-3.5 text-primary" />
            <span>
              Grafo Interativo Real (Canvas 2D · Clique em um nó para inspecionar proveniência)
            </span>
          </div>
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            onClick={handleCanvasClick}
            className="w-full h-auto rounded border border-border/40 bg-background/40 cursor-pointer"
          />
          {laidOut.length === 0 && !loading && (
            <div className="text-xs text-muted-foreground text-center py-4">
              Nenhum nó ou relacionamento encontrado para os filtros ativos. Crie notas com{" "}
              <code>[[wikilinks]]</code> ou ingira fontes.
            </div>
          )}
        </div>

        <aside className="hud-panel p-4 space-y-3 max-h-[520px] overflow-auto">
          <div className="hud-label flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Inspetor de Nó & Proveniência
          </div>
          {selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-xs font-mono capitalize">
                  {selectedNode.entityType || selectedNode.type}
                </Badge>
                <span className="font-semibold text-sm truncate">{selectedNode.label}</span>
              </div>
              {selectedNode.description && (
                <p className="text-xs text-muted-foreground">{selectedNode.description}</p>
              )}
              <div className="text-xs text-muted-foreground">
                Conexões:{" "}
                <span className="font-semibold text-foreground">{connectedEdges.length}</span>
              </div>
              <div className="space-y-2 border-t border-border pt-2">
                {connectedEdges.map((edge) => {
                  const otherKey = edge.source === selectedNode.key ? edge.target : edge.source;
                  const other = posByKey.get(otherKey);
                  const excerpt =
                    typeof edge.provenance?.["excerpt"] === "string"
                      ? edge.provenance["excerpt"]
                      : "";
                  return (
                    <div
                      key={edge.id}
                      className="rounded border border-border/60 p-2 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[11px] text-primary">{edge.relation}</span>
                        <Badge
                          variant={edge.kind === "explicit" ? "default" : "secondary"}
                          className="text-[10px]"
                        >
                          {edge.kind} · {Math.round(edge.confidence * 100)}%
                        </Badge>
                      </div>
                      <button
                        type="button"
                        className="text-left font-medium hover:underline block truncate w-full"
                        onClick={() => setSelectedKey(otherKey)}
                      >
                        → {other?.label || otherKey}
                      </button>
                      {excerpt && (
                        <p className="text-[11px] text-muted-foreground italic line-clamp-2">
                          "{excerpt}"
                        </p>
                      )}
                      {!edge.structural && edge.kind === "inferred" && (
                        <div className="flex gap-1.5 pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] gap-1 text-emerald-400"
                            onClick={() => void handleReview(edge.id, "confirm")}
                          >
                            <Check className="h-3 w-3" /> Confirmar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] gap-1 text-destructive"
                            onClick={() => void handleReview(edge.id, "reject")}
                          >
                            <X className="h-3 w-3" /> Rejeitar
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {onNavigateAcervo && (
                <Button
                  size="sm"
                  className="w-full text-xs"
                  onClick={() => onNavigateAcervo(selectedNode)}
                >
                  Explorar no Acervo
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Clique em qualquer nó no canvas ou selecione abaixo para inspecionar conexões e
                evidências:
              </p>
              <div className="space-y-1 max-h-[340px] overflow-auto">
                {laidOut.slice(0, 25).map((n) => (
                  <button
                    key={n.key}
                    type="button"
                    onClick={() => setSelectedKey(n.key)}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-secondary/50 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: TYPE_COLOR[n.type] }}
                      />
                      {n.label}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">{n.degree}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
