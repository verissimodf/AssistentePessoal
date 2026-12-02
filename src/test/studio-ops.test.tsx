import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock do bridge
const mockApi = vi.fn();
const mockPing = vi.fn().mockResolvedValue(true);

vi.mock("@/lib/bridge", () => ({
  api: (...args: unknown[]) => mockApi(...args),
  ping: () => mockPing(),
  bridgeUrl: () => "http://localhost:7777",
}));

vi.mock("@/components/AppShell", () => ({
  PageHeader: ({
    title,
    description,
    children,
  }: {
    title: string;
    description: string;
    children?: React.ReactNode;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </div>
  ),
}));

vi.mock("@/components/Avatar3D", () => ({
  Avatar3D: () => <div data-testid="avatar-3d" />,
}));

import { Route } from "@/routes/estudio";

const StudioPage = Route.options.component!;

describe("StudioPage — Operações e Ações de Galeria/Jobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.mockImplementation((path: string, options?: { method?: string }) => {
      if (path === "/api/studio/status") {
        return Promise.resolve({
          studio: {
            configured: true,
            engine: "sd",
            bin: "/usr/bin/sd",
            binOk: true,
            models: [{ id: "sd-xl-turbo", configured: true, available: true }],
            defaultModel: "sd-xl-turbo",
            limits: { minSide: 256, maxSide: 1024, maxPrompt: 500, timeoutMs: 60000 },
          },
        });
      }
      if (path === "/api/studio/jobs") {
        return Promise.resolve({
          jobs: [
            {
              id: "job-1",
              model: "sd-xl-turbo",
              prompt: "Uma paisagem verde",
              negativePrompt: "",
              width: 1024,
              height: 1024,
              steps: 4,
              seed: 1234,
              status: "ready",
              assetId: "asset-1",
              error: null,
              createdAt: new Date().toISOString(),
            },
            {
              id: "job-failed",
              model: "sd-turbo",
              prompt: "Prompt que quebrou",
              negativePrompt: "",
              width: 512,
              height: 512,
              steps: 4,
              seed: 5678,
              status: "failed",
              assetId: null,
              error: "engine_error",
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      if (path === "/api/studio/assets") {
        return Promise.resolve({
          assets: [
            {
              id: "asset-1",
              jobId: "job-1",
              kind: "image",
              name: "sd-xl-turbo-paisagem.png",
              mime: "image/png",
              bytes: 204800,
              width: 1024,
              height: 1024,
              createdAt: new Date().toISOString(),
            },
            {
              id: "asset-2",
              jobId: null,
              kind: "image",
              name: "foto-upload.png",
              mime: "image/png",
              bytes: 102400,
              width: 512,
              height: 512,
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      if (path === "/api/studio/video/status") {
        return Promise.resolve({
          video: {
            configured: true,
            engine: "wangp",
            transport: "http",
            readiness: { ready: true, mode: "local", gpu: null, reasons: [] },
            presets: [],
            limits: { maxPrompt: 500, minClipSeconds: 2, maxEditSeconds: 10, timeoutMs: 60000 },
          },
        });
      }
      if (path === "/api/studio/video/jobs") {
        return Promise.resolve({ jobs: [] });
      }
      if (path === "/api/studio/jobs/clear-failed" && options?.method === "POST") {
        return Promise.resolve({ cleared: 1, ids: ["job-failed"] });
      }
      if (path === "/api/studio/assets/asset-1" && options?.method === "DELETE") {
        return Promise.resolve({ ok: true, id: "asset-1" });
      }
      if (path === "/api/studio/jobs/job-failed" && options?.method === "DELETE") {
        return Promise.resolve({ ok: true, id: "job-failed" });
      }
      return Promise.resolve({});
    });
  });

  it("renderiza lista de jobs e botão de limpar falhas quando há jobs com falha", async () => {
    render(<StudioPage />);

    await waitFor(() => {
      expect(screen.getByText("Jobs de imagem")).toBeInTheDocument();
      expect(screen.getByText("Uma paisagem verde")).toBeInTheDocument();
      expect(screen.getByText("Prompt que quebrou")).toBeInTheDocument();
    });

    const clearButton = screen.getByRole("button", { name: /limpar falhas/i });
    expect(clearButton).toBeInTheDocument();

    fireEvent.click(clearButton);

    await waitFor(() => {
      expect(mockApi).toHaveBeenCalledWith("/api/studio/jobs/clear-failed", { method: "POST" });
    });
  });

  it("permite selecionar e excluir ativos individualmente e em lote na galeria", async () => {
    render(<StudioPage />);

    await waitFor(() => {
      expect(screen.getByText(/Galeria \(2\)/i)).toBeInTheDocument();
      expect(screen.getByText("sd-xl-turbo-paisagem.png")).toBeInTheDocument();
      expect(screen.getByText("foto-upload.png")).toBeInTheDocument();
    });

    // Botão selecionar todos
    const selectAllBtn = screen.getByRole("button", { name: /selecionar todos/i });
    expect(selectAllBtn).toBeInTheDocument();

    fireEvent.click(selectAllBtn);

    await waitFor(() => {
      expect(screen.getByText("2 selecionado(s)")).toBeInTheDocument();
    });

    // Botão excluir selecionados
    const deleteSelectedBtn = screen.getByRole("button", { name: /excluir selecionados/i });
    fireEvent.click(deleteSelectedBtn);

    await waitFor(() => {
      expect(mockApi).toHaveBeenCalledWith("/api/studio/assets/asset-1", { method: "DELETE" });
      expect(mockApi).toHaveBeenCalledWith("/api/studio/assets/asset-2", { method: "DELETE" });
    });
  });
});
