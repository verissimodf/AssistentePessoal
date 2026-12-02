import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.fn();
vi.mock("@/lib/bridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bridge")>()),
  api: (...args: unknown[]) => api(...args),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: unknown) => config,
  Link: ({
    children,
    to,
    className,
  }: {
    children?: React.ReactNode;
    to: string;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

import { DocumentsPage } from "@/routes/documentos";

describe("DocumentsPage — Hub Workspace", () => {
  beforeEach(() => {
    api.mockReset();
  });

  it("renders Tabs for Acervo, Stirling-PDF, and AppFlowy", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/api/documents") {
        return [
          {
            id: "doc-1",
            name: "relatorio_estrategico.pdf",
            mime: "application/pdf",
            size: 102400,
            rag_status: "hybrid",
            chunk_count: 5,
          },
        ];
      }
      return [];
    });

    render(<DocumentsPage />);

    expect(screen.getByText("Documentos")).toBeInTheDocument();
    expect(screen.getByText("Acervo & RAG")).toBeInTheDocument();
    expect(screen.getByText("Stirling-PDF Studio")).toBeInTheDocument();
    expect(screen.getByText("AppFlowy Workspace")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("relatorio_estrategico.pdf")).toBeInTheDocument();
      expect(screen.getByText("RAG Semântico Ativo")).toBeInTheDocument();
    });
  });

  it("switches to Stirling-PDF tab and displays tools", async () => {
    api.mockImplementation(async () => []);

    render(<DocumentsPage />);

    // Click on Stirling-PDF Studio tab
    fireEvent.click(screen.getByText("Stirling-PDF Studio"));

    await waitFor(() => {
      expect(screen.getAllByText("Stirling-PDF Studio").length).toBeGreaterThan(0);
      expect(screen.getByText("Mesclar PDFs")).toBeInTheDocument();
      expect(screen.getByText("OCR Inteligente")).toBeInTheDocument();
      expect(screen.getByText("Comprimir PDF")).toBeInTheDocument();
    });
  });

  it("switches to AppFlowy tab and displays workspace features", async () => {
    api.mockImplementation(async () => []);

    render(<DocumentsPage />);

    // Click on AppFlowy Workspace tab
    fireEvent.click(screen.getByText("AppFlowy Workspace"));

    await waitFor(() => {
      expect(screen.getByText("AppFlowy Collaborative Workspace")).toBeInTheDocument();
      expect(screen.getByText("Notas em Blocos")).toBeInTheDocument();
      expect(screen.getByText("Quadros Kanban")).toBeInTheDocument();
    });
  });
});
