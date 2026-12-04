import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/bridge", () => ({
  listHarnessPresets: vi.fn(async () => [
    {
      id: "host-ops-saude",
      slug: "host-ops/saude-disco-performance",
      name: "Saúde do Host, Disco & Performance",
      category: "host_ops",
      description: "Monitoramento do servidor e HD externo Seagate 7 TB",
      auto_promote_memory: false,
      preferred_provider: "ollama",
      seed_count: 1,
    },
  ]),
  installHarnessPreset: vi.fn(async () => ({
    alreadyInstalled: false,
    domain: {
      id: "dom-1",
      slug: "host-ops/saude-disco-performance",
      name: "Saúde do Host, Disco & Performance",
      category: "host_ops",
      description: "Monitoramento do servidor",
      auto_promote_memory: false,
      preferred_provider: "ollama",
      active_version_id: "ver-1",
      active_version: {
        id: "ver-1",
        domain_id: "dom-1",
        version_num: 1,
        parent_version_id: null,
        components: {},
        status: "active",
        source_proposal_id: null,
        notes: "Inicial",
        created_at: "2026-12-03T00:00:00Z",
      },
      budget: { max_k: 2, default_k: 1, max_tokens: 40000, max_usd: 0, timeout_ms: 90000 },
      experience_count: 1,
      pending_proposals: 0,
      created_at: "2026-12-03T00:00:00Z",
      updated_at: "2026-12-03T00:00:00Z",
    },
  })),
  listHarnessDomains: vi.fn(async () => []),
  createHarnessDomain: vi.fn(),
  listHarnessVersions: vi.fn(async () => []),
  rollbackHarnessVersion: vi.fn(),
  listHarnessExperiences: vi.fn(async () => []),
  addHarnessExperience: vi.fn(),
  updateHarnessExperience: vi.fn(),
  listHarnessProposals: vi.fn(async () => []),
  optimizeHarnessDomain: vi.fn(),
  approveHarnessProposal: vi.fn(),
  rejectHarnessProposal: vi.fn(),
}));

import { HarnessStudioPage } from "@/routes/harness";

describe("Harness² Studio UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renderiza cabeçalho e presets prontos de 1 clique", async () => {
    render(<HarnessStudioPage />);
    expect(screen.getByText(/Harness² Studio/i)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/Saúde do Host, Disco & Performance/i)).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Instalar Preset/i })).toBeTruthy();
  });
});
