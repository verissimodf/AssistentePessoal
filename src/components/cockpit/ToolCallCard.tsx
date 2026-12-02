import { useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Wrench,
} from "lucide-react";

export type ToolCallTimelineItem = {
  id?: string | undefined;
  name: string;
  input: unknown;
  output?: string | undefined;
  status?: "running" | "ok" | "error" | undefined;
  durationMs?: number | undefined;
};

function formatCompactArgs(input: unknown): string {
  if (input == null) return "";
  if (typeof input === "string") return input.slice(0, 80);
  if (typeof input === "object") {
    const entries = Object.entries(input as Record<string, unknown>);
    if (entries.length === 0) return "";
    return entries
      .slice(0, 3)
      .map(([k, v]) => {
        const val = typeof v === "string" ? v : JSON.stringify(v);
        return `${k}: ${String(val ?? "").slice(0, 32)}`;
      })
      .join(" · ");
  }
  return String(input);
}

export function ToolCallCard({ item }: { item: ToolCallTimelineItem }) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const status = item.status ?? "ok";

  const handleCopy = () => {
    const payload = JSON.stringify(
      {
        tool: item.name,
        args: item.input ?? {},
        ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
        ...(item.output !== undefined ? { output: item.output } : {}),
      },
      null,
      2,
    );
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(payload).catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const compactArgs = formatCompactArgs(item.input);

  return (
    <div
      data-testid={`tool-call-card-${item.name}`}
      data-status={status}
      className={`rounded-lg border px-3 py-2 text-xs transition-colors ${
        status === "running"
          ? "border-primary/40 bg-primary/5"
          : status === "error"
            ? "border-destructive/50 bg-destructive/5"
            : "border-border/80 bg-card/70"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {status === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
          ) : status === "error" ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          <Wrench className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="font-mono font-medium text-foreground truncate">{item.name}</span>
          {compactArgs && (
            <span className="hidden sm:inline truncate text-[11px] text-muted-foreground">
              ({compactArgs})
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {typeof item.durationMs === "number" && (
            <span className="rounded bg-secondary/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {item.durationMs}ms
            </span>
          )}
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copiar ${item.name}`}
            title="Copiar detalhes da ferramenta"
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? "Recolher detalhes" : "Expandir detalhes"}
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-2 space-y-2 border-t border-border/60 pt-2">
          <div>
            <div className="hud-label text-[10px] mb-1">Argumentos</div>
            <pre className="max-h-36 overflow-auto rounded bg-background/80 p-2 font-mono text-[11px] text-muted-foreground">
              {JSON.stringify(item.input ?? {}, null, 2)}
            </pre>
          </div>
          {item.output !== undefined && (
            <div>
              <div className="hud-label text-[10px] mb-1">Saída</div>
              <pre className="max-h-40 overflow-auto rounded bg-background/80 p-2 font-mono text-[11px] text-foreground/90 whitespace-pre-wrap">
                {String(item.output).slice(0, 1200)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
