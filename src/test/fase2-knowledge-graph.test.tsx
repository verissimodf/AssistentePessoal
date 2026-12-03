import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { KnowledgeGraphCanvas } from "@/components/knowledge/KnowledgeGraphCanvas";
import { RelationshipMatrix } from "@/components/knowledge/RelationshipMatrix";

const mockGetKhGraph = vi.fn();
const mockGetKhMatrix = vi.fn();
const mockReviewKhRelationship = vi.fn();

vi.mock("@/lib/bridge", () => ({
  getKhGraph: (...args: unknown[]) => mockGetKhGraph(...args),
  getKhMatrix: (...args: unknown[]) => mockGetKhMatrix(...args),
  reviewKhRelationship: (...args: unknown[]) => mockReviewKhRelationship(...args),
}));

describe("Fase 2 — KnowledgeGraphCanvas & RelationshipMatrix", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetKhGraph.mockResolvedValue({
      nodes: [
        { key: "source:s1", id: "s1", type: "source", label: "Plano Cockpit", degree: 1 },
        {
          key: "entity:e1",
          id: "e1",
          type: "entity",
          entityType: "concept",
          label: "Cockpit HUD",
          degree: 1,
        },
      ],
      edges: [
        {
          id: "rel-1",
          source: "source:s1",
          target: "entity:e1",
          relation: "mentions",
          kind: "inferred",
          confidence: 0.85,
          structural: false,
          provenance: { excerpt: "O Cockpit HUD usa React e SQLite." },
        },
      ],
      stats: { nodes: 2, edges: 1, semanticEdges: 1, explicit: 0, inferred: 1, entities: 1 },
    });
    mockGetKhMatrix.mockResolvedValue({
      rowType: "entity",
      colType: "source",
      rows: [{ id: "e1", key: "entity:e1", label: "Cockpit HUD", type: "entity" }],
      cols: [{ id: "s1", key: "source:s1", label: "Plano Cockpit", type: "source" }],
      cells: [
        {
          rowId: "e1",
          colId: "s1",
          rowKey: "entity:e1",
          colKey: "source:s1",
          weight: 0.85,
          count: 1,
          relations: ["mentions"],
          kind: "inferred",
          evidence: [
            {
              id: "rel-1",
              relation: "mentions",
              kind: "inferred",
              confidence: 0.85,
              provenance: { excerpt: "O Cockpit HUD usa React e SQLite." },
            },
          ],
        },
      ],
      stats: { rowCount: 1, colCount: 1, activeCells: 1 },
    });
    mockReviewKhRelationship.mockResolvedValue({ ok: true, decision: "confirmed" });
  });

  it("renders real canvas graph stats, inspects provenance, and confirms inferred edge", async () => {
    render(<KnowledgeGraphCanvas />);
    await waitFor(() => expect(mockGetKhGraph).toHaveBeenCalled());
    expect(screen.getByTestId("knowledge-graph-canvas")).toBeInTheDocument();
    expect(screen.getByText("Cockpit HUD")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Cockpit HUD"));
    expect(screen.getByText(/O Cockpit HUD usa React e SQLite/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Confirmar/i }));
    await waitFor(() => expect(mockReviewKhRelationship).toHaveBeenCalledWith("rel-1", "confirm"));
  });

  it("renders interactive RelationshipMatrix and inspects cell evidence on click", async () => {
    render(<RelationshipMatrix />);
    await waitFor(() => expect(mockGetKhMatrix).toHaveBeenCalled());
    expect(screen.getByTestId("relationship-matrix")).toBeInTheDocument();
    expect(screen.getByText("Cockpit HUD")).toBeInTheDocument();

    const cellBtn = screen.getByRole("button", { name: "1" });
    fireEvent.click(cellBtn);
    expect(screen.getByText(/O Cockpit HUD usa React e SQLite/i)).toBeInTheDocument();
  });
});
