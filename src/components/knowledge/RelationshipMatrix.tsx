import { useEffect, useMemo, useState } from "react";
import { Check, Grid3X3, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getKhMatrix,
  reviewKhRelationship,
  type KhMatrixCell,
  type KhMatrixResponse,
} from "@/lib/bridge";
import { toast } from "sonner";

type Props = {
  libraryId?: string | null;
  notebookId?: string | null;
};

const DEFAULT_PRESET = {
  id: "entity:source",
  label: "Entidades × Fontes",
  rowType: "entity",
  colType: "source",
};
const AXIS_PRESETS = [
  DEFAULT_PRESET,
  { id: "source:source", label: "Fontes × Fontes", rowType: "source", colType: "source" },
  { id: "memory:entity", label: "Memórias × Entidades", rowType: "memory", colType: "entity" },
  { id: "entity:entity", label: "Entidades × Entidades", rowType: "entity", colType: "entity" },
];

export function RelationshipMatrix({ libraryId, notebookId }: Props) {
  const [preset, setPreset] = useState(DEFAULT_PRESET);
  const [matrix, setMatrix] = useState<KhMatrixResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedCell, setSelectedCell] = useState<KhMatrixCell | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await getKhMatrix({
        rowType: preset.rowType,
        colType: preset.colType,
        libraryId: libraryId ?? null,
        notebookId: notebookId ?? null,
        limit: 24,
      });
      setMatrix(data);
      setSelectedCell(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, libraryId, notebookId]);

  const cellByPair = useMemo(() => {
    const map = new Map<string, KhMatrixCell>();
    for (const c of matrix?.cells ?? []) {
      map.set(`${c.rowKey}|${c.colKey}`, c);
    }
    return map;
  }, [matrix]);

  const handleReview = async (edgeId: string, decision: "confirm" | "reject") => {
    try {
      await reviewKhRelationship(edgeId, decision);
      toast.success(decision === "confirm" ? "Relação confirmada" : "Relação removida");
      await load();
    } catch {
      toast.error("Erro ao atualizar relação");
    }
  };

  return (
    <div className="space-y-4" data-testid="relationship-matrix">
      <div className="hud-panel p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {AXIS_PRESETS.map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={preset.id === p.id ? "default" : "outline"}
              className="h-7 text-xs"
              onClick={() => setPreset(p)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            Células ativas:{" "}
            <strong className="text-foreground">{matrix?.stats.activeCells ?? 0}</strong>
          </span>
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

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="hud-panel p-3 overflow-auto max-h-[520px]">
          {matrix && matrix.rows.length > 0 && matrix.cols.length > 0 ? (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  <th className="p-2 text-left text-muted-foreground font-mono border-b border-border/60 sticky left-0 bg-card z-10">
                    <Grid3X3 className="h-3.5 w-3.5 inline mr-1" />
                    {preset.rowType} \ {preset.colType}
                  </th>
                  {matrix.cols.map((col) => (
                    <th
                      key={col.key}
                      className="p-1.5 text-center font-medium text-muted-foreground border-b border-border/60 max-w-[110px] truncate"
                      title={col.label}
                    >
                      {col.label.slice(0, 14)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((row) => (
                  <tr key={row.key} className="border-b border-border/30">
                    <td
                      className="p-2 font-medium truncate max-w-[160px] sticky left-0 bg-card z-10 border-r border-border/40"
                      title={row.label}
                    >
                      {row.label.slice(0, 22)}
                    </td>
                    {matrix.cols.map((col) => {
                      const cell = cellByPair.get(`${row.key}|${col.key}`);
                      const isSel =
                        selectedCell?.rowKey === row.key && selectedCell?.colKey === col.key;
                      const alpha = cell ? Math.max(0.2, Math.min(0.95, cell.weight)) : 0;
                      return (
                        <td key={col.key} className="p-1 text-center">
                          {cell ? (
                            <button
                              type="button"
                              onClick={() => setSelectedCell(cell)}
                              title={`${cell.relations.join(", ")} (${Math.round(cell.weight * 100)}%)`}
                              className={`w-full min-w-[32px] h-7 rounded text-[11px] font-mono transition ${
                                isSel ? "ring-2 ring-white" : ""
                              }`}
                              style={{
                                backgroundColor:
                                  cell.kind === "explicit"
                                    ? `rgba(16, 185, 129, ${alpha})`
                                    : `rgba(34, 211, 238, ${alpha})`,
                                color: "#020617",
                                fontWeight: 700,
                              }}
                            >
                              {cell.count}
                            </button>
                          ) : (
                            <span className="inline-block w-7 h-7 leading-7 text-muted-foreground/30">
                              ·
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="text-xs text-muted-foreground text-center py-12">
              {loading
                ? "Calculando matriz de relacionamentos..."
                : "Sem cruzamentos registrados para este par de eixos. Adicione fontes, notas com [[wikilinks]] ou memórias."}
            </div>
          )}
        </div>

        <aside className="hud-panel p-4 space-y-3 max-h-[520px] overflow-auto">
          <div className="hud-label">Evidências da Célula</div>
          {selectedCell ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1">
                {selectedCell.relations.map((r) => (
                  <Badge key={r} variant="outline" className="text-[11px] font-mono">
                    {r}
                  </Badge>
                ))}
              </div>
              <div className="text-xs text-muted-foreground">
                Força máxima:{" "}
                <strong className="text-foreground">
                  {Math.round(selectedCell.weight * 100)}%
                </strong>{" "}
                · Conexões: <strong className="text-foreground">{selectedCell.count}</strong>
              </div>
              <div className="space-y-2 border-t border-border pt-2">
                {selectedCell.evidence.map((ev) => {
                  const excerpt =
                    typeof ev.provenance?.["excerpt"] === "string"
                      ? ev.provenance["excerpt"]
                      : typeof ev.provenance?.["sharedNode"] === "string"
                        ? `Entidade compartilhada: ${ev.provenance["sharedNode"]}`
                        : "";
                  const isRealEdge = !ev.id.startsWith("co:") && !ev.id.startsWith("mem-ent:");
                  return (
                    <div
                      key={ev.id}
                      className="rounded border border-border/60 p-2 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-primary">{ev.relation}</span>
                        <Badge
                          variant={ev.kind === "explicit" ? "default" : "secondary"}
                          className="text-[10px]"
                        >
                          {ev.kind}
                        </Badge>
                      </div>
                      {excerpt && (
                        <p className="text-[11px] text-muted-foreground italic">{excerpt}</p>
                      )}
                      {isRealEdge && ev.kind === "inferred" && (
                        <div className="flex gap-1.5 pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] gap-1 text-emerald-400"
                            onClick={() => void handleReview(ev.id, "confirm")}
                          >
                            <Check className="h-3 w-3" /> Confirmar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] gap-1 text-destructive"
                            onClick={() => void handleReview(ev.id, "reject")}
                          >
                            <X className="h-3 w-3" /> Rejeitar
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Clique em uma célula colorida da matriz para ver os trechos que conectam os nós e
              confirmar ou rejeitar vínculos inferidos.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
