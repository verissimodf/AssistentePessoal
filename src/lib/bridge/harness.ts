// Modular bridge client for Kayla Harness² (continuous domain learning).
// Re-exported by src/lib/bridge.ts.

export type HarnessComponents = {
  system_prompt?: string;
  guardrails?: string;
  memory_notes?: string;
  tool_guidance?: string;
  subagent_hints?: string;
  skills_md?: string;
};

export type HarnessVersion = {
  id: string;
  domain_id: string;
  version_num: number;
  parent_version_id: string | null;
  components: HarnessComponents;
  status: "draft" | "active" | "archived" | "rolled_back";
  source_proposal_id: string | null;
  notes: string;
  created_at: string;
};

export type HarnessDomain = {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  auto_promote_memory: boolean;
  preferred_provider: string;
  active_version_id: string | null;
  active_version: HarnessVersion | null;
  budget: {
    max_k: number;
    default_k: number;
    max_tokens: number;
    max_usd: number;
    timeout_ms: number;
  };
  experience_count: number;
  pending_proposals: number;
  created_at: string;
  updated_at: string;
};

export type HarnessPreset = {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  auto_promote_memory: boolean;
  preferred_provider: string;
  seed_count: number;
};

export type HarnessExperience = {
  id: string;
  domain_id: string;
  cue: string;
  lesson: string;
  evidence: string;
  source_type: string;
  source_id: string | null;
  score: number;
  status: "active" | "deprecated";
  created_at: string;
  updated_at: string;
};

export type HarnessProposal = {
  id: string;
  domain_id: string;
  mode: "reflect" | "parallel" | "sequential";
  k_budget: number;
  base_version_id: string | null;
  diff: Record<string, { before: string; after: string }>;
  proposed_components: HarnessComponents;
  experiences: Array<{ cue: string; lesson: string; evidence: string }>;
  ledger: {
    rollouts?: number;
    sessions?: number;
    total_tokens?: number;
    total_usd?: number;
    wall_ms?: number;
  };
  selection_notes: string;
  status: "pending" | "approved" | "rejected" | "applied";
  created_at: string;
  resolved_at: string | null;
};

type Deps = {
  ping: () => Promise<boolean>;
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
};

export function createHarnessBridge({ ping, api }: Deps) {
  return {
    async listHarnessPresets(): Promise<HarnessPreset[]> {
      if (!(await ping())) return [];
      const res = await api<{ presets: HarnessPreset[] }>("/api/harness/presets");
      return res.presets || [];
    },
    async installHarnessPreset(
      presetId: string,
    ): Promise<{ domain: HarnessDomain; alreadyInstalled: boolean }> {
      return api(`/api/harness/presets/${encodeURIComponent(presetId)}`, { method: "POST" });
    },
    async listHarnessDomains(): Promise<HarnessDomain[]> {
      if (!(await ping())) return [];
      const res = await api<{ domains: HarnessDomain[] }>("/api/harness/domains");
      return res.domains || [];
    },
    async createHarnessDomain(body: {
      slug?: string;
      name: string;
      category?: string;
      description?: string;
      auto_promote_memory?: boolean;
      preferred_provider?: string;
      initialComponents?: HarnessComponents;
    }): Promise<HarnessDomain> {
      const res = await api<{ domain: HarnessDomain }>("/api/harness/domains", {
        method: "POST",
        body: JSON.stringify(body),
      });
      return res.domain;
    },
    async deleteHarnessDomain(domainId: string): Promise<void> {
      await api(`/api/harness/domains/${encodeURIComponent(domainId)}`, { method: "DELETE" });
    },
    async listHarnessVersions(domainId: string): Promise<HarnessVersion[]> {
      const res = await api<{ versions: HarnessVersion[] }>(
        `/api/harness/domains/${encodeURIComponent(domainId)}/versions`,
      );
      return res.versions || [];
    },
    async rollbackHarnessVersion(domainId: string, versionId: string): Promise<HarnessDomain> {
      const res = await api<{ domain: HarnessDomain }>(
        `/api/harness/domains/${encodeURIComponent(domainId)}/rollback/${encodeURIComponent(versionId)}`,
        { method: "POST" },
      );
      return res.domain;
    },
    async listHarnessExperiences(
      domainId: string,
      opts: { q?: string; status?: "active" | "deprecated" } = {},
    ): Promise<HarnessExperience[]> {
      const qs = new URLSearchParams();
      if (opts.q) qs.set("q", opts.q);
      if (opts.status) qs.set("status", opts.status);
      const res = await api<{ experiences: HarnessExperience[] }>(
        `/api/harness/domains/${encodeURIComponent(domainId)}/experiences${qs.toString() ? `?${qs}` : ""}`,
      );
      return res.experiences || [];
    },
    async addHarnessExperience(
      domainId: string,
      body: { cue: string; lesson: string; evidence: string; source_type?: string },
    ): Promise<HarnessExperience> {
      const res = await api<{ experience: HarnessExperience }>(
        `/api/harness/domains/${encodeURIComponent(domainId)}/experiences`,
        { method: "POST", body: JSON.stringify(body) },
      );
      return res.experience;
    },
    async updateHarnessExperience(
      expId: string,
      body: { status?: "active" | "deprecated"; score?: number },
    ): Promise<HarnessExperience> {
      const res = await api<{ experience: HarnessExperience }>(
        `/api/harness/experiences/${encodeURIComponent(expId)}`,
        { method: "PATCH", body: JSON.stringify(body) },
      );
      return res.experience;
    },
    async listHarnessProposals(
      opts: { domainId?: string; status?: string } = {},
    ): Promise<HarnessProposal[]> {
      if (!(await ping())) return [];
      const qs = new URLSearchParams();
      if (opts.domainId) qs.set("domain_id", opts.domainId);
      if (opts.status) qs.set("status", opts.status);
      const res = await api<{ proposals: HarnessProposal[] }>(
        `/api/harness/proposals${qs.toString() ? `?${qs}` : ""}`,
      );
      return res.proposals || [];
    },
    async optimizeHarnessDomain(
      domainId: string,
      body: { taskPrompt: string; mode?: "parallel" | "sequential"; k?: number },
    ): Promise<{
      ok: boolean;
      kept_base: boolean;
      winner_id: string;
      winner_output: string;
      selection_reason: string;
      proposal: HarnessProposal | null;
      ledger: HarnessProposal["ledger"];
    }> {
      return api(`/api/harness/domains/${encodeURIComponent(domainId)}/optimize`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
    async approveHarnessProposal(proposalId: string): Promise<{
      proposal: HarnessProposal;
      domain: HarnessDomain;
      experiences_added: number;
    }> {
      return api(`/api/harness/proposals/${encodeURIComponent(proposalId)}/approve`, {
        method: "POST",
      });
    },
    async rejectHarnessProposal(proposalId: string, reason = ""): Promise<HarnessProposal> {
      const res = await api<{ proposal: HarnessProposal }>(
        `/api/harness/proposals/${encodeURIComponent(proposalId)}/reject`,
        { method: "POST", body: JSON.stringify({ reason }) },
      );
      return res.proposal;
    },
  };
}
