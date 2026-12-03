import { createFileRoute } from "@tanstack/react-router";
import { Link, Outlet } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

// Types
interface CostSummary {
  provider: string;
  model: string;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
  first_request: string;
  last_request: string;
}

interface CostTotals {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
}

interface CostByConversation {
  conversation_id: string;
  requests: number;
  total_tokens: number;
  cost_usd: number;
  first_request: string;
  last_request: string;
}

interface CostByRun {
  run_id: string;
  requests: number;
  total_tokens: number;
  cost_usd: number;
  first_request: string;
  last_request: string;
}

interface CostTimeseries {
  period: string;
  provider: string;
  model: string;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number;
}

interface Providers {
  provider: string;
  model: string;
}

interface CostSummaryResponse {
  summary: CostSummary[];
  totals: CostTotals;
}

interface CostByConversationResponse {
  conversations: CostByConversation[];
  total: number;
  limit: number;
  offset: number;
}

interface CostByRunResponse {
  runs: CostByRun[];
  total: number;
  limit: number;
  offset: number;
}

interface CostTimeseriesResponse {
  timeseries: CostTimeseries[];
  granularity: string;
}

interface ProvidersResponse {
  providers: { provider: string; model: string }[];
}

// API functions
async function fetchCostSummary(params: {
  since?: string;
  until?: string;
  provider?: string;
  model?: string;
}) {
  const searchParams = new URLSearchParams();
  if (params.since) searchParams.set("since", params.since);
  if (params.until) searchParams.set("until", params.until);
  if (params.provider) searchParams.set("provider", params.provider);
  if (params.model) searchParams.set("model", params.model);

  const response = await fetch(`/api/cost/summary?${searchParams.toString()}`, {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Failed to fetch cost summary");
  return response.json() as Promise<CostSummaryResponse>;
}

async function fetchCostByConversation(params: {
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}) {
  const searchParams = new URLSearchParams();
  if (params.since) searchParams.set("since", params.since);
  if (params.until) searchParams.set("until", params.until);
  if (params.limit) searchParams.set("limit", params.limit.toString());
  if (params.offset) searchParams.set("offset", params.offset.toString());

  const response = await fetch(`/api/cost/by-conversation?${searchParams.toString()}`, {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Failed to fetch cost by conversation");
  return response.json() as Promise<CostByConversationResponse>;
}

async function fetchCostByRun(params: {
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}) {
  const searchParams = new URLSearchParams();
  if (params.since) searchParams.set("since", params.since);
  if (params.until) searchParams.set("until", params.until);
  if (params.limit) searchParams.set("limit", params.limit.toString());
  if (params.offset) searchParams.set("offset", params.offset.toString());

  const response = await fetch(`/api/cost/by-run?${searchParams.toString()}`, {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Failed to fetch cost by run");
  return response.json() as Promise<CostByRunResponse>;
}

async function fetchCostTimeseries(params: {
  since?: string;
  until?: string;
  granularity?: "hour" | "day";
}) {
  const searchParams = new URLSearchParams();
  if (params.since) searchParams.set("since", params.since);
  if (params.until) searchParams.set("until", params.until);
  if (params.granularity) searchParams.set("granularity", params.granularity);

  const response = await fetch(`/api/cost/timeseries?${searchParams.toString()}`, {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Failed to fetch cost timeseries");
  return response.json() as Promise<CostTimeseriesResponse>;
}

async function fetchProviders() {
  const response = await fetch("/api/cost/providers", {
    credentials: "include",
  });
  if (!response.ok) throw new Error("Failed to fetch providers");
  return response.json() as Promise<ProvidersResponse>;
}

// Utility functions
function formatCurrency(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  }).format(value);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value);
}

function formatDate(dateString: string): string {
  return format(new Date(dateString), "dd/MM/yyyy HH:mm", { locale: ptBR });
}

function formatPeriod(period: string, granularity: string): string {
  if (granularity === "day") {
    return format(new Date(period), "dd/MM/yyyy", { locale: ptBR });
  }
  return format(new Date(period), "dd/MM HH:mm", { locale: ptBR });
}

// Components
function CostSummaryCards({ totals }: { totals: CostTotals | undefined }) {
  if (!totals) return null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-5 gap-4 mb-6">
      <div className="hud-panel p-5">
        <div className="text-xs text-muted-foreground">Total de Requisições</div>
        <div className="text-2xl font-bold text-foreground">{formatNumber(totals.requests)}</div>
      </div>
      <div className="hud-panel p-5">
        <div className="text-xs text-muted-foreground">Tokens de Entrada</div>
        <div className="text-2xl font-bold text-cyan-400">{formatNumber(totals.input_tokens)}</div>
      </div>
      <div className="hud-panel p-5">
        <div className="text-xs text-muted-foreground">Tokens de Saída</div>
        <div className="text-2xl font-bold text-emerald-400">
          {formatNumber(totals.output_tokens)}
        </div>
      </div>
      <div className="hud-panel p-5">
        <div className="text-xs text-muted-foreground">Total de Tokens</div>
        <div className="text-2xl font-bold text-violet-400">
          {formatNumber(totals.total_tokens)}
        </div>
      </div>
      <div className="hud-panel p-5">
        <div className="text-xs text-muted-foreground">Custo Total (USD)</div>
        <div className="text-2xl font-bold text-rose-400">{formatCurrency(totals.cost_usd)}</div>
      </div>
    </div>
  );
}

function CostSummaryTable({ data }: { data: CostSummary[] }) {
  if (!data || data.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">Nenhum dado de custo encontrado</div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="text-left py-3 px-4 font-medium text-muted-foreground">Provedor</th>
            <th className="text-left py-3 px-4 font-medium text-muted-foreground">Modelo</th>
            <th className="text-right py-3 px-4 font-medium text-muted-foreground">Requisições</th>
            <th className="text-right py-3 px-4 font-medium text-muted-foreground">
              Tokens Entrada
            </th>
            <th className="text-right py-3 px-4 font-medium text-muted-foreground">Tokens Saída</th>
            <th className="text-right py-3 px-4 font-medium text-muted-foreground">Total Tokens</th>
            <th className="text-right py-3 px-4 font-medium text-muted-foreground">Custo (USD)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {data.map((item) => (
            <tr key={`${item.provider}-${item.model}`} className="hover:bg-secondary/40">
              <td className="py-3 px-4 font-medium text-foreground">{item.provider}</td>
              <td className="py-3 px-4 text-muted-foreground">{item.model}</td>
              <td className="py-3 px-4 text-right text-foreground">
                {formatNumber(item.requests)}
              </td>
              <td className="py-3 px-4 text-right text-foreground">
                {formatNumber(item.input_tokens)}
              </td>
              <td className="py-3 px-4 text-right text-foreground">
                {formatNumber(item.output_tokens)}
              </td>
              <td className="py-3 px-4 text-right text-foreground">
                {formatNumber(item.total_tokens)}
              </td>
              <td className="py-3 px-4 text-right font-medium text-rose-400">
                {formatCurrency(item.cost_usd)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CostByConversationTable({
  data,
  total,
  limit,
  offset,
  onPageChange,
}: {
  data: CostByConversation[];
  total: number;
  limit: number;
  offset: number;
  onPageChange: (offset: number) => void;
}) {
  if (!data || data.length === 0) {
    return <div className="text-center py-8 text-gray-500">Nenhuma conversa encontrada</div>;
  }

  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-3 px-4 font-medium text-gray-500">Conversa ID</th>
              <th className="text-right py-3 px-4 font-medium text-gray-500">Requisições</th>
              <th className="text-right py-3 px-4 font-medium text-gray-500">Total Tokens</th>
              <th className="text-right py-3 px-4 font-medium text-gray-500">Custo (USD)</th>
              <th className="text-left py-3 px-4 font-medium text-gray-500">Primeira Requisição</th>
              <th className="text-left py-3 px-4 font-medium text-gray-500">Última Requisição</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {data.map((item) => (
              <tr key={item.conversation_id} className="hover:bg-gray-50">
                <td className="py-3 px-4 font-mono text-sm text-blue-600">
                  {item.conversation_id.slice(0, 20)}...
                </td>
                <td className="py-3 px-4 text-right text-gray-700">
                  {formatNumber(item.requests)}
                </td>
                <td className="py-3 px-4 text-right text-gray-700">
                  {formatNumber(item.total_tokens)}
                </td>
                <td className="py-3 px-4 text-right font-medium text-red-600">
                  {formatCurrency(item.cost_usd)}
                </td>
                <td className="py-3 px-4 text-gray-700">{formatDate(item.first_request)}</td>
                <td className="py-3 px-4 text-gray-700">{formatDate(item.last_request)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between mt-4">
        <span className="text-sm text-gray-500">
          Página {currentPage} de {totalPages} — Total: {total} conversas
        </span>
        <div className="flex gap-2">
          <button
            onClick={() => onPageChange(Math.max(0, offset - limit))}
            disabled={currentPage === 1}
            className="px-3 py-1 text-sm border border-gray-300 rounded disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Anterior
          </button>
          <button
            onClick={() => onPageChange(offset + limit)}
            disabled={currentPage === totalPages}
            className="px-3 py-1 text-sm border border-gray-300 rounded disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Próxima
          </button>
        </div>
      </div>
    </div>
  );
}

function CostByRunTable({
  data,
  total,
  limit,
  offset,
  onPageChange,
}: {
  data: CostByRun[];
  total: number;
  limit: number;
  offset: number;
  onPageChange: (offset: number) => void;
}) {
  if (!data || data.length === 0) {
    return <div className="text-center py-8 text-gray-500">Nenhum run encontrado</div>;
  }

  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="text-left py-3 px-4 font-medium text-gray-500">Run ID</th>
              <th className="text-right py-3 px-4 font-medium text-gray-500">Requisições</th>
              <th className="text-right py-3 px-4 font-medium text-gray-500">Total Tokens</th>
              <th className="text-right py-3 px-4 font-medium text-gray-500">Custo (USD)</th>
              <th className="text-left py-3 px-4 font-medium text-gray-500">Primeira Requisição</th>
              <th className="text-left py-3 px-4 font-medium text-gray-500">Última Requisição</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {data.map((item) => (
              <tr key={item.run_id} className="hover:bg-gray-50">
                <td className="py-3 px-4 font-mono text-sm text-blue-600">
                  {item.run_id.slice(0, 20)}...
                </td>
                <td className="py-3 px-4 text-right text-gray-700">
                  {formatNumber(item.requests)}
                </td>
                <td className="py-3 px-4 text-right text-gray-700">
                  {formatNumber(item.total_tokens)}
                </td>
                <td className="py-3 px-4 text-right font-medium text-red-600">
                  {formatCurrency(item.cost_usd)}
                </td>
                <td className="py-3 px-4 text-gray-700">{formatDate(item.first_request)}</td>
                <td className="py-3 px-4 text-gray-700">{formatDate(item.last_request)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between mt-4">
        <span className="text-sm text-gray-500">
          Página {currentPage} de {totalPages} — Total: {total} runs
        </span>
        <div className="flex gap-2">
          <button
            onClick={() => onPageChange(Math.max(0, offset - limit))}
            disabled={currentPage === 1}
            className="px-3 py-1 text-sm border border-gray-300 rounded disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Anterior
          </button>
          <button
            onClick={() => onPageChange(offset + limit)}
            disabled={currentPage === totalPages}
            className="px-3 py-1 text-sm border border-gray-300 rounded disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Próxima
          </button>
        </div>
      </div>
    </div>
  );
}

function TimeseriesChart({ data, granularity }: { data: CostTimeseries[]; granularity: string }) {
  if (!data || data.length === 0) {
    return (
      <div className="text-center py-8 text-gray-500">Nenhum dado de série temporal disponível</div>
    );
  }

  // Simple text-based chart for now
  const maxCost = Math.max(...data.map((d) => d.cost_usd));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-4 mb-4 text-sm text-gray-500">
        <div>Período</div>
        <div>Provedor</div>
        <div>Custo (USD)</div>
        <div>Requisições</div>
      </div>
      <div className="space-y-2 max-h-96 overflow-y-auto">
        {data.map((item) => (
          <div
            key={`${item.period}-${item.provider}-${item.model}`}
            className="grid grid-cols-4 gap-4 py-2 border-b border-gray-100"
          >
            <div className="text-sm text-gray-700">{formatPeriod(item.period, "hour")}</div>
            <div className="text-sm text-gray-700">
              {item.provider} / {item.model}
            </div>
            <div className="text-sm text-red-600 font-medium">{formatCurrency(item.cost_usd)}</div>
            <div className="text-sm text-gray-700">{formatNumber(item.requests)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FilterBar({
  since,
  until,
  provider,
  model,
  onSinceChange,
  onUntilChange,
  onProviderChange,
  onModelChange,
  providers,
}: {
  since: string;
  until: string;
  provider: string;
  model: string;
  onSinceChange: (value: string) => void;
  onUntilChange: (value: string) => void;
  onProviderChange: (value: string) => void;
  onModelChange: (value: string) => void;
  providers: { provider: string; model: string }[];
}) {
  // Get unique providers
  const uniqueProviders = [...new Set(providers.map((p) => p.provider))];

  // Get models for selected provider
  const modelsForProvider = providers.filter((p) => p.provider === provider).map((p) => p.model);

  return (
    <div className="hud-panel p-4 mb-6 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            Data Inicial
          </label>
          <input
            type="datetime-local"
            value={since}
            onChange={(e) => onSinceChange(e.target.value)}
            className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Data Final</label>
          <input
            type="datetime-local"
            value={until}
            onChange={(e) => onUntilChange(e.target.value)}
            className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Provedor</label>
          <select
            value={provider}
            onChange={(e) => onProviderChange(e.target.value)}
            className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="">Todos</option>
            {uniqueProviders.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">Modelo</label>
          <select
            value={model}
            onChange={(e) => onModelChange(e.target.value)}
            className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="">Todos</option>
            {modelsForProvider.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}

function CostDashboard() {
  // State
  const [since, setSince] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() - 30);
    return date.toISOString().slice(0, 16);
  });
  const [until, setUntil] = useState(() => new Date().toISOString().slice(0, 16));
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [activeTab, setActiveTab] = useState<"summary" | "conversations" | "runs" | "timeseries">(
    "summary",
  );

  // Pagination state
  const [convOffset, setConvOffset] = useState(0);
  const [runOffset, setRunOffset] = useState(0);
  const limit = 20;

  // Fetch providers for filter
  const { data: providersData } = useQuery({
    queryKey: ["cost-providers"],
    queryFn: fetchProviders,
    staleTime: 5 * 60 * 1000,
  });

  // Fetch cost summary
  const { data: summaryData, isLoading: summaryLoading } = useQuery({
    queryKey: ["cost-summary", since, until, provider || undefined, model || undefined],
    queryFn: () => {
      const params: { since: string; until: string; provider?: string; model?: string } = {
        since,
        until,
      };
      if (provider) params.provider = provider;
      if (model) params.model = model;
      return fetchCostSummary(params);
    },
    enabled: true,
  });

  // Fetch conversations
  const { data: convData, isLoading: convLoading } = useQuery({
    queryKey: ["cost-conversations", since, until, convOffset],
    queryFn: () => fetchCostByConversation({ since, until, limit: 20, offset: convOffset }),
    enabled: activeTab === "conversations",
  });

  // Fetch runs
  const { data: runData, isLoading: runLoading } = useQuery({
    queryKey: ["cost-runs", since, until, runOffset],
    queryFn: () => fetchCostByRun({ since, until, limit: 20, offset: runOffset }),
    enabled: activeTab === "runs",
  });

  // Fetch timeseries
  const { data: timeseriesData, isLoading: timeseriesLoading } = useQuery({
    queryKey: ["cost-timeseries", since, until, "hour"],
    queryFn: () => fetchCostTimeseries({ since, until, granularity: "hour" }),
    enabled: activeTab === "timeseries",
  });

  const providers = providersData?.providers || [];

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-foreground">Dashboard de Custos (FinOps) — Kayla</h1>
        <div className="text-sm text-muted-foreground">
          Rastreamento de custos de LLM e telemetria de economia local
        </div>
      </div>

      {/* Card de Economia e Eficiência do Kokoro-82M TTS */}
      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 shrink-0 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-lg">
            ⚡
          </div>
          <div>
            <div className="text-sm font-semibold text-emerald-400">
              Eficiência de VRAM & Custos Locais (Kokoro-82M)
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              O motor Kokoro-82M opera 100% em CPU/ONNX com latência &lt;100ms, poupando ~2.5 GB de
              VRAM na RTX 3060 e custo de R$ 0,00 por geração de voz.
            </div>
          </div>
        </div>
        <span className="self-start sm:self-auto shrink-0 text-xs font-mono font-semibold px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
          0.00 USD / Ilimitado
        </span>
      </div>

      <FilterBar
        since={since}
        until={until}
        provider={provider}
        model={model}
        onSinceChange={setSince}
        onUntilChange={setUntil}
        onProviderChange={(v) => {
          setProvider(v);
          setModel("");
        }}
        onModelChange={setModel}
        providers={providers}
      />

      <div className="border-b border-border mb-4">
        <nav className="flex gap-4" aria-label="Tabs">
          {[
            { id: "summary", label: "Resumo" },
            { id: "conversations", label: "Por Conversa" },
            { id: "runs", label: "Por Run" },
            { id: "timeseries", label: "Série Temporal" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.id
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {activeTab === "summary" && (
        <div>
          {summaryLoading ? (
            <div className="text-center py-8 text-muted-foreground">Carregando...</div>
          ) : (
            <>
              <CostSummaryCards totals={summaryData?.totals} />
              <div className="hud-panel overflow-hidden">
                <div className="px-4 py-3 border-b border-border">
                  <h2 className="text-base font-semibold text-foreground">
                    Detalhamento por Provedor/Modelo
                  </h2>
                </div>
                <div className="p-4">
                  <CostSummaryTable data={summaryData?.summary || []} />
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === "conversations" && (
        <div className="hud-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-border">
            <h2 className="text-base font-semibold text-foreground">Custos por Conversa</h2>
          </div>
          <div className="p-4">
            {convLoading ? (
              <div className="text-center py-8 text-muted-foreground">Carregando...</div>
            ) : (
              <CostByConversationTable
                data={convData?.conversations || []}
                total={convData?.total || 0}
                limit={limit}
                offset={convOffset}
                onPageChange={setConvOffset}
              />
            )}
          </div>
        </div>
      )}

      {activeTab === "runs" && (
        <div className="hud-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-border">
            <h2 className="text-base font-semibold text-foreground">Custos por Run</h2>
          </div>
          <div className="p-4">
            {runLoading ? (
              <div className="text-center py-8 text-muted-foreground">Carregando...</div>
            ) : (
              <CostByRunTable
                data={runData?.runs || []}
                total={runData?.total || 0}
                limit={limit}
                offset={runOffset}
                onPageChange={setRunOffset}
              />
            )}
          </div>
        </div>
      )}

      {activeTab === "timeseries" && (
        <div className="hud-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-border">
            <h2 className="text-base font-semibold text-foreground">
              Evolução dos Custos (Série Temporal)
            </h2>
          </div>
          <div className="p-4">
            {timeseriesLoading ? (
              <div className="text-center py-8 text-muted-foreground">Carregando...</div>
            ) : (
              <TimeseriesChart
                data={timeseriesData?.timeseries || []}
                granularity={timeseriesData?.granularity || "hour"}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export const Route = createFileRoute("/custos")({
  component: CostDashboard,
});
