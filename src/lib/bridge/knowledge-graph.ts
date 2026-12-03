// Modular bridge client for Knowledge Graph, Relationship Matrix & Research Pipelines (Fase 3).
// Re-exported by src/lib/bridge.ts for 100% backwards-compatible imports.

export type KhGraphNode = {
  key: string;
  id: string;
  type: "library" | "notebook" | "source" | "entity" | "memory" | "chunk";
  label: string;
  degree: number;
  entityType?: string;
  description?: string;
  notebookId?: string;
  libraryId?: string;
  kind?: string;
  status?: string;
};

export type KhGraphEdge = {
  id: string;
  source: string;
  target: string;
  relation: string;
  kind: "explicit" | "inferred";
  confidence: number;
  structural: boolean;
  provenance: Record<string, unknown>;
};

export type KhGraphResponse = {
  nodes: KhGraphNode[];
  edges: KhGraphEdge[];
  stats: {
    nodes: number;
    edges: number;
    semanticEdges: number;
    explicit: number;
    inferred: number;
    entities: number;
  };
};

export type KhMatrixAxisItem = {
  id: string;
  key: string;
  label: string;
  type: string;
  entityType?: string;
};

export type KhMatrixCell = {
  rowId: string;
  colId: string;
  rowKey: string;
  colKey: string;
  weight: number;
  count: number;
  relations: string[];
  kind: "explicit" | "inferred";
  evidence: Array<{
    id: string;
    relation: string;
    kind: "explicit" | "inferred";
    confidence: number;
    provenance: Record<string, unknown>;
  }>;
};

export type KhMatrixResponse = {
  rowType: string;
  colType: string;
  rows: KhMatrixAxisItem[];
  cols: KhMatrixAxisItem[];
  cells: KhMatrixCell[];
  stats: { rowCount: number; colCount: number; activeCells: number };
};

export type ResearchEnginesHealth = {
  searxng: { configured: boolean; ok: boolean; status?: number; url: string };
  crawl4ai: { configured: boolean; ok: boolean; status?: number; url: string };
  stirlingPdf: { configured: boolean; ok: boolean; status?: number; url: string };
};

type Transport = {
  ping: () => Promise<boolean>;
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
};

export function createKnowledgeGraphBridge({ ping, api }: Transport) {
  return {
    async getKhGraph(params?: {
      libraryId?: string | null;
      notebookId?: string | null;
      includeInferred?: boolean;
      minConfidence?: number;
      nodeTypes?: string[];
      limit?: number;
    }): Promise<KhGraphResponse | null> {
      if (!(await ping())) return null;
      const qs = new URLSearchParams();
      if (params?.libraryId) qs.set("library_id", params.libraryId);
      if (params?.notebookId) qs.set("notebook_id", params.notebookId);
      if (params?.includeInferred === false) qs.set("includeInferred", "false");
      if (params?.minConfidence) qs.set("minConfidence", String(params.minConfidence));
      if (params?.nodeTypes?.length) qs.set("nodeTypes", params.nodeTypes.join(","));
      if (params?.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      try {
        return await api<KhGraphResponse>(`/api/kh/graph${suffix}`);
      } catch {
        return null;
      }
    },

    async getKhMatrix(params?: {
      rowType?: string;
      colType?: string;
      libraryId?: string | null;
      notebookId?: string | null;
      minConfidence?: number;
      limit?: number;
    }): Promise<KhMatrixResponse | null> {
      if (!(await ping())) return null;
      const qs = new URLSearchParams();
      if (params?.rowType) qs.set("rowType", params.rowType);
      if (params?.colType) qs.set("colType", params.colType);
      if (params?.libraryId) qs.set("library_id", params.libraryId);
      if (params?.notebookId) qs.set("notebook_id", params.notebookId);
      if (params?.minConfidence) qs.set("minConfidence", String(params.minConfidence));
      if (params?.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      try {
        return await api<KhMatrixResponse>(`/api/kh/matrix${suffix}`);
      } catch {
        return null;
      }
    },

    async reviewKhRelationship(
      relationshipId: string,
      decision: "confirm" | "reject",
    ): Promise<{ ok: boolean; decision: string } | null> {
      if (!(await ping())) return null;
      return await api<{ ok: boolean; decision: string }>(
        `/api/kh/relationships/${encodeURIComponent(relationshipId)}/review`,
        { method: "POST", body: JSON.stringify({ decision }) },
      );
    },

    async linkKhNodes(body: {
      fromType: string;
      fromId: string;
      relation: string;
      toType: string;
      toId: string;
    }): Promise<{ id: string } | null> {
      if (!(await ping())) return null;
      return await api<{ id: string }>("/api/kh/relationships", {
        method: "POST",
        body: JSON.stringify(body),
      });
    },

    async promoteResearchToNotebook(
      projectId: string,
      notebookId: string,
    ): Promise<{ ok: boolean; source?: { id: string; title: string } } | null> {
      if (!(await ping())) return null;
      return await api<{ ok: boolean; source?: { id: string; title: string } }>(
        `/api/research/${encodeURIComponent(projectId)}/promote`,
        { method: "POST", body: JSON.stringify({ notebook_id: notebookId }) },
      );
    },

    async getResearchEnginesHealth(): Promise<ResearchEnginesHealth | null> {
      if (!(await ping())) return null;
      try {
        return await api<ResearchEnginesHealth>("/api/research/engines/health");
      } catch {
        return null;
      }
    },
  };
}
