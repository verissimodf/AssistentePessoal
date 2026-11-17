import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PoliciesPage } from "@/routes/policies";
import type { Policy } from "@/lib/bridge";

const testPolicy: Policy = {
  id: "pol-test-1",
  name: "Autonomia: Execução no Host (Shell)",
  description: "Controle interativo D9 para run_command",
  scope: "tool",
  target: "run_command",
  effect: "require_approval",
  priority: 10,
  enabled: true,
  version: 1,
  conditions: [],
  created_at: "2026-10-30T10:00:00Z",
  updated_at: "2026-10-30T10:00:00Z",
};

vi.mock("@/lib/bridge", () => ({
  listPolicies: vi.fn(async () => [testPolicy]),
  createPolicy: vi.fn(async () => testPolicy),
  updatePolicy: vi.fn(async () => testPolicy),
  deletePolicy: vi.fn(async () => ({ ok: true })),
  simulatePolicy: vi.fn(async () => ({
    decision: "require_approval",
    matched: "pol-test-1",
    reason: "Exige aprovação D9",
  })),
  ping: vi.fn(async () => true),
}));

describe("PoliciesPage — Governança D9 & Matriz de Autonomia", () => {
  it("renderiza a matriz de autonomia, lista de políticas e simulador", async () => {
    render(<PoliciesPage />);

    // 1. Matriz de autonomia D9 com ferramentas críticas
    await waitFor(() => {
      expect(screen.getByTestId("pol-autonomy-matrix")).toBeInTheDocument();
    });
    expect(screen.getByText("Matriz de Autonomia & Supervisão D9")).toBeInTheDocument();
    expect(screen.getByText("Execução no Host (Shell)")).toBeInTheDocument();
    expect(screen.getByText("Envio de E-mail Externo")).toBeInTheDocument();
    expect(screen.getByText("Scraping Web (Crawl4AI)")).toBeInTheDocument();
    expect(screen.getByText("Delegação a Especialistas")).toBeInTheDocument();

    // 2. Cartão de política carregado do bridge
    await waitFor(() => {
      expect(screen.getAllByTestId("pol-card").length).toBe(1);
    });
    expect(screen.getByText("Autonomia: Execução no Host (Shell)")).toBeInTheDocument();

    // 3. Simulador de decisão com cenários rápidos
    expect(screen.getByTestId("pol-sim")).toBeInTheDocument();
    expect(screen.getByText("Executar Shell no Host")).toBeInTheDocument();
    expect(screen.getByText("Enviar E-mail Externo")).toBeInTheDocument();

    // 4. Formulário de criação/edição lateral
    expect(screen.getByTestId("pol-form")).toBeInTheDocument();
  });
});
