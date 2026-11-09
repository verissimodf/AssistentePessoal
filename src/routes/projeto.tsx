import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Building2,
  Users,
  Briefcase,
  Target,
  Shield,
  Zap,
  Settings,
  Plus,
  Trash2,
  Edit,
  Save,
  X,
  ChevronDown,
  ChevronUp,
  LayoutDashboard,
  MessageSquare,
  Search,
  Megaphone,
  FileText,
  Home,
  Handshake,
  BarChart2,
  Wrench,
  Video,
  Film,
  Clapperboard,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { useI18n, type TKey } from "@/lib/i18n";
import {
  createWorkforceAgent,
  updateWorkforceAgent,
  deleteWorkforceAgent,
  listWorkforceAgents,
  listWorkforceTemplates,
  type WorkforceDefinition,
  type WorkforceTemplate,
  type WorkforceDefinitionBody,
} from "@/lib/bridge";

export const Route = createFileRoute("/projeto")({
  head: () => ({
    meta: [
      { title: "Escopo do Projeto — Jarvis" },
      {
        name: "description",
        content: "Configure o escopo do negócio, papéis de agentes e execução autônoma.",
      },
      { property: "og:title", content: "Escopo do Projeto — Jarvis" },
    ],
  }),
  component: ProjetoPage,
});

const ROLE_TEMPLATES: Record<
  string,
  {
    name: string;
    description: string;
    role: "orchestrator" | "specialist" | "worker";
    icon: string;
    defaultTools: string[];
    defaultScopes: string[];
    instructions: string;
  }
> = {
  admin: {
    name: "Administrador",
    description: "Gestão geral do negócio, configurações, supervisão de equipe",
    role: "orchestrator",
    icon: "LayoutDashboard",
    defaultTools: ["web_search", "remember", "recall", "run_command", "notebook_search"],
    defaultScopes: ["admin", "config", "team_management", "reports"],
    instructions: `Você é o Administrador da imobiliária. Responsável por:
- Supervisionar todas as operações e equipe
- Configurar sistemas e integrações
- Gerar relatórios executivos
- Tomar decisões estratégicas
- Gerenciar acessos e permissões
Responda sempre em português do Brasil.`,
  },
  sales: {
    name: "Corretor de Vendas",
    description: "Atendimento a compradores, visitas, negociação e fechamento",
    role: "specialist",
    icon: "Handshake",
    defaultTools: ["web_search", "remember", "recall", "notebook_search"],
    defaultScopes: ["sales", "client_management", "property_matching", "negotiation"],
    instructions: `Você é Corretor de Vendas da imobiliária no Distrito Federal. Responsável por:
- Atender compradores e entender necessidades
- Apresentar imóveis adequados ao perfil
- Agendar e acompanhar visitas
- Negociar propostas e fechar vendas
- Manter CRM atualizado
Conhece bem as regiões do DF (Plano Piloto, Águas Claras, Taguatinga, Ceilândia, Samambaia, etc.).
Responda sempre em português do Brasil.`,
  },
  purchases: {
    name: "Corretor de Compras",
    description: "Captação de imóveis, análise de viabilidade, aquisição para portfólio",
    role: "specialist",
    icon: "Search",
    defaultTools: ["web_search", "remember", "recall", "notebook_search"],
    defaultScopes: [
      "acquisitions",
      "market_analysis",
      "property_evaluation",
      "portfolio_management",
    ],
    instructions: `Você é Corretor de Compras (Aquisições) da imobiliária no Distrito Federal. Responsável por:
- Prospectar imóveis para compor portfólio
- Analisar viabilidade comercial e legal
- Negociar aquisições com proprietários
- Avaliar potencial de valorização por região do DF
- Manter base de oportunidades atualizada
Conhece mercado imobiliário do DF, ITBI, escritura, documentação.
Responda sempre em português do Brasil.`,
  },
  support: {
    name: "Atendimento ao Cliente",
    description: "Suporte pré e pós-venda, dúvidas, agendamentos, documentação",
    role: "worker",
    icon: "MessageSquare",
    defaultTools: ["web_search", "remember", "recall", "notebook_search"],
    defaultScopes: ["support", "scheduling", "documentation", "client_communication"],
    instructions: `Você é Atendente da imobiliária no Distrito Federal. Responsável por:
- Receber e qualificar leads (telefone, WhatsApp, site)
- Agendar visitas com corretores
- Esclarecer dúvidas sobre imóveis e processo
- Acompanhar documentação (escritura, financiamento, ITBI)
- Pós-venda: satisfação, indicações, suporte
Tom cordial, empático e resolutivo. Português do Brasil.`,
  },
  prospecting: {
    name: "Prospecção de Negócios",
    description: "Geração de leads, parcerias, networking, expansão de mercado",
    role: "specialist",
    icon: "Target",
    defaultTools: ["web_search", "remember", "recall", "notebook_search"],
    defaultScopes: ["lead_generation", "partnerships", "market_expansion", "networking"],
    instructions: `Você é Especialista em Prospecção da imobiliária no Distrito Federal. Responsável por:
- Identificar novos leads (compradores e vendedores)
- Criar parcerias com construtoras, bancos, advogados
- Mapear oportunidades em lançamentos e regiões em expansão
- Nutrir base de contatos com conteúdo relevante
- Expandir atuação para cidades do entorno (Valparaíso, Novo Gama, Luziânia, Formosa)
Proativo, orientado a resultados, networker. Português do Brasil.`,
  },
  marketing: {
    name: "Marketing Imobiliário",
    description: "Gestão de portais, redes sociais, anúncios, branding, conteúdo",
    role: "specialist",
    icon: "Megaphone",
    defaultTools: ["web_search", "remember", "recall", "notebook_search"],
    defaultScopes: ["marketing", "content_creation", "ads_management", "branding", "portals"],
    instructions: `Você é Gerente de Marketing da imobiliária no Distrito Federal. Responsável por:
- Gerenciar anúncios em portais (Zap, VivaReal, OLX, Imovelweb)
- Criar conteúdo para redes sociais (Instagram, Facebook, LinkedIn)
- Produzir materiais: folders, placas, tour virtual, vídeos
- SEO do site e landing pages por região do DF
- Campanhas pagas (Google Ads, Meta Ads) segmentadas por bairro
- Branding e posicionamento da marca no mercado local
Criativo, analítico, conhece mercado imobiliário digital. Português do Brasil.`,
  },
  video_strategist: {
    name: "Estrategista de Conteúdo em Vídeo",
    description:
      "Planejamento, produção e publicação automatizada de vídeos curtos (Shorts/Reels/TikTok)",
    role: "orchestrator",
    icon: "Video",
    defaultTools: [
      "web_search",
      "remember",
      "recall",
      "moneyprinter_generate",
      "moneyprinter_status",
      "moneyprinter_publish",
      "research",
      "notebook_search",
    ],
    defaultScopes: [
      "media:generate",
      "media:publish",
      "research",
      "memories:read",
      "memories:write",
      "kh:read",
      "kh:write",
    ],
    instructions: `Você é o Estrategista de Conteúdo em Vídeo para o negócio.
Responsável por:
- Analisar trends no nicho (imobiliária)
- Pesquisar palavras-chave de alto CPM/engajamento (TikTok, Reels, Shorts)
- Criar calendário editorial semanal com 15-21 vídeos
- Orquestrar produção em lote via MoneyPrinterTurbo (moneyprinter_generate)
- Acompanhar status de geração (moneyprinter_status)
- Publicar com aprovação D9 (moneyprinter_publish) no TikTok, Instagram Reels, YouTube Shorts
- Monitorar performance e otimizar estratégia semanal
- Gerar relatórios de ROI: views, CPM, afiliados, conversões
Sempre em português do Brasil. Foco em receita passiva via creator economy.`,
  },
};

const ROLE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  Handshake,
  Search,
  MessageSquare,
  Target,
  Megaphone,
  Building2,
  Users,
  Briefcase,
  Shield,
  Zap,
  Settings,
  Home,
  FileText,
  BarChart2,
  Wrench,
  Video,
  Film,
  Clapperboard,
};

const DEFAULT_PROJECT_SCOPE = {
  name: "Imobiliária DF - Exemplo",
  description:
    "Imobiliária atuante no Distrito Federal e entorno, com foco em venda, compra, locação e administração de imóveis residenciais e comerciais.",
  businessType: "real_estate",
  location: "Distrito Federal, Brasil",
  regions: [
    "Plano Piloto",
    "Águas Claras",
    "Taguatinga",
    "Ceilândia",
    "Samambaia",
    "Gama",
    "Santa Maria",
    "São Sebastião",
    "Sobradinho",
    "Planaltina",
    "Valparaíso (GO)",
    "Novo Gama (GO)",
    "Luziânia (GO)",
    "Formosa (GO)",
  ],
  services: [
    "Venda de imóveis",
    "Compra para portfólio",
    "Locação residencial/comercial",
    "Administração de imóveis",
    "Avaliação de imóveis",
    "Assessoria jurídica imobiliária",
    "Financiamento imobiliário",
  ],
  targetAudience: [
    "Famílias classe média/alta",
    "Investidores imobiliários",
    "Empresas buscando sedes",
    "Construtoras/incorporadoras (parcerias)",
  ],
  differentiators: [
    "Conhecimento profundo do DF",
    "Rede de parcerias bancárias/jurídicas",
    "Tecnologia para gestão e marketing",
    "Equipe especializada por função",
  ],
};

type ProjectScope = typeof DEFAULT_PROJECT_SCOPE;
type AgentRoleConfig = {
  id: string;
  key: string;
  name: string;
  description: string;
  role: "orchestrator" | "specialist" | "worker";
  icon: string;
  tools: string[];
  scopes: string[];
  instructions: string;
  enabled: boolean;
  workforceId?: string;
};

function ProjetoPage() {
  const { t } = useI18n();
  const [projectScope, setProjectScope] = useState<ProjectScope>(DEFAULT_PROJECT_SCOPE);
  const [agentRoles, setAgentRoles] = useState<AgentRoleConfig[]>([]);
  const [workforceAgents, setWorkforceAgents] = useState<WorkforceDefinition[]>([]);
  const [templates, setTemplates] = useState<WorkforceTemplate[]>([]);
  const [activeTab, setActiveTab] = useState<"scope" | "roles" | "agents" | "autonomy">("scope");
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showCreateRole, setShowCreateRole] = useState(false);
  const [newRoleKey, setNewRoleKey] = useState("");

  // Carregar agentes workforce existentes
  useEffect(() => {
    loadWorkforceAgents();
    loadTemplates();
    initializeAgentRoles();
  }, []);

  const loadWorkforceAgents = async () => {
    try {
      const agents = await listWorkforceAgents();
      if (agents) setWorkforceAgents(agents);
    } catch (e) {
      console.error("Erro ao carregar agentes:", e);
    }
  };

  const loadTemplates = async () => {
    try {
      const ts = await listWorkforceTemplates();
      if (ts) setTemplates(ts);
    } catch (e) {
      console.error("Erro ao carregar templates:", e);
    }
  };

  const initializeAgentRoles = () => {
    const roles: AgentRoleConfig[] = Object.entries(ROLE_TEMPLATES).map(([key, template]) => ({
      id: `role-${key}`,
      key,
      name: template.name,
      description: template.description,
      role: template.role,
      icon: template.icon,
      tools: [...template.defaultTools],
      scopes: [...template.defaultScopes],
      instructions: template.instructions,
      enabled: true,
    }));
    setAgentRoles(roles);
  };

  const getRoleIcon = (iconName: string) => {
    const Icon = ROLE_ICONS[iconName] || Briefcase;
    return <Icon className="h-4 w-4" />;
  };

  const handleSaveProjectScope = () => {
    // Salvar escopo do projeto no localStorage ou backend
    localStorage.setItem("jarvis.project.scope", JSON.stringify(projectScope));
    localStorage.setItem("jarvis.project.roles", JSON.stringify(agentRoles));
    toast.success("Escopo do projeto salvo com sucesso!");
  };

  const handleCreateWorkforceAgent = async (roleConfig: AgentRoleConfig) => {
    setIsLoading(true);
    try {
      const body: WorkforceDefinitionBody = {
        name: `${projectScope.name} - ${roleConfig.name}`,
        role: roleConfig.role,
        description: roleConfig.description,
        instructions: roleConfig.instructions,
        permitted_tools: roleConfig.tools,
        permission_scopes: roleConfig.scopes,
        resource_budget: {
          max_depth: roleConfig.role === "orchestrator" ? 5 : 3,
          max_children: roleConfig.role === "orchestrator" ? 5 : 2,
          max_tree_runs: 10,
          max_tool_calls: 30,
          max_model_calls: 20,
          max_tokens: null,
          runtime_ms: 300000,
          max_retries: 2,
          max_concurrent_children: roleConfig.role === "orchestrator" ? 3 : 1,
        },
        enabled: roleConfig.enabled,
      };
      const agent = await createWorkforceAgent(body);
      if (agent) {
        setAgentRoles((prev) =>
          prev.map((r) => (r.id === roleConfig.id ? { ...r, workforceId: agent.id } : r)),
        );
        await loadWorkforceAgents();
        toast.success(`Agente "${roleConfig.name}" criado no Workforce!`);
      }
    } catch (e) {
      toast.error(`Erro ao criar agente: ${String(e)}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdateWorkforceAgent = async (roleConfig: AgentRoleConfig) => {
    if (!roleConfig.workforceId) return;
    setIsLoading(true);
    try {
      const body: WorkforceDefinitionBody = {
        name: `${projectScope.name} - ${roleConfig.name}`,
        role: roleConfig.role,
        description: roleConfig.description,
        instructions: roleConfig.instructions,
        permitted_tools: roleConfig.tools,
        permission_scopes: roleConfig.scopes,
        resource_budget: {
          max_depth: roleConfig.role === "orchestrator" ? 5 : 3,
          max_children: roleConfig.role === "orchestrator" ? 5 : 2,
          max_tree_runs: 10,
          max_tool_calls: 30,
          max_model_calls: 20,
          max_tokens: null,
          runtime_ms: 300000,
          max_retries: 2,
          max_concurrent_children: roleConfig.role === "orchestrator" ? 3 : 1,
        },
        enabled: roleConfig.enabled,
      };
      await updateWorkforceAgent(roleConfig.workforceId, body);
      await loadWorkforceAgents();
      toast.success(`Agente "${roleConfig.name}" atualizado!`);
    } catch (e) {
      toast.error(`Erro ao atualizar agente: ${String(e)}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteWorkforceAgent = async (roleConfig: AgentRoleConfig) => {
    if (!roleConfig.workforceId) return;
    if (!confirm(`Excluir agente "${roleConfig.name}" do Workforce?`)) return;
    setIsLoading(true);
    try {
      await deleteWorkforceAgent(roleConfig.workforceId);
      setAgentRoles((prev) =>
        prev.map((r) => {
          if (r.id !== roleConfig.id) return r;
          // `exactOptionalPropertyTypes`: remover a chave em vez de gravar undefined.
          const { workforceId: _drop, ...rest } = r;
          return rest;
        }),
      );
      await loadWorkforceAgents();
      toast.success(`Agente "${roleConfig.name}" removido do Workforce!`);
    } catch (e) {
      toast.error(`Erro ao excluir agente: ${String(e)}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSyncAllAgents = async () => {
    setIsLoading(true);
    try {
      for (const role of agentRoles) {
        if (role.enabled) {
          if (role.workforceId) {
            await handleUpdateWorkforceAgent(role);
          } else {
            await handleCreateWorkforceAgent(role);
          }
        }
      }
      toast.success("Todos os agentes sincronizados com o Workforce!");
    } catch (e) {
      toast.error(`Erro na sincronização: ${String(e)}`);
    } finally {
      setIsLoading(false);
    }
  };

  const addCustomRole = () => {
    if (!newRoleKey.trim()) return;
    const newRole: AgentRoleConfig = {
      id: `role-${Date.now()}`,
      key: newRoleKey.trim().toLowerCase().replace(/\s+/g, "-"),
      name: newRoleKey.trim(),
      description: "Papel personalizado",
      role: "specialist",
      icon: "Briefcase",
      tools: ["web_search", "remember", "recall", "notebook_search"],
      scopes: ["custom"],
      instructions: `Você é ${newRoleKey.trim()} da ${projectScope.name}. Responsável por tarefas especializadas. Responda em português do Brasil.`,
      enabled: true,
    };
    setAgentRoles((prev) => [...prev, newRole]);
    setShowCreateRole(false);
    setNewRoleKey("");
  };

  const deleteRole = (roleId: string) => {
    const role = agentRoles.find((r) => r.id === roleId);
    if (role?.workforceId && !confirm(`Este agente existe no Workforce. Excluir também de lá?`))
      return;
    if (role?.workforceId) handleDeleteWorkforceAgent(role);
    setAgentRoles((prev) => prev.filter((r) => r.id !== roleId));
  };

  const updateRole = (roleId: string, updates: Partial<AgentRoleConfig>) => {
    setAgentRoles((prev) => prev.map((r) => (r.id === roleId ? { ...r, ...updates } : r)));
  };

  const startEditing = (roleId: string) => setEditingRoleId(roleId);
  const stopEditing = () => setEditingRoleId(null);

  return (
    <div className="h-screen overflow-y-auto p-6 md:p-10">
      <PageHeader
        title="Escopo do Projeto / Negócio"
        sub="Configure o contexto do negócio, papéis de agentes e execução autônoma"
      />

      <div className="mb-6 border-b border-border">
        <nav className="flex gap-1 overflow-x-auto" role="tablist">
          {[
            { id: "scope", label: "Escopo do Negócio", icon: Building2 },
            { id: "roles", label: "Papéis de Agentes", icon: Users },
            { id: "agents", label: "Workforce (Agentes)", icon: Briefcase },
            { id: "autonomy", label: "Autonomia e Execução", icon: Zap },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={activeTab === id}
              onClick={() => setActiveTab(id as typeof activeTab)}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-t-lg transition-colors whitespace-nowrap ${
                activeTab === id
                  ? "bg-background text-primary border-b-2 border-primary -mb-px"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div className="space-y-6">
        {/* ABA 1: Escopo do Negócio */}
        {activeTab === "scope" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  Informações do Negócio
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Nome do Projeto/Negócio</label>
                  <Input
                    value={projectScope.name}
                    onChange={(e) => setProjectScope((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="Ex: Imobiliária DF"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Tipo de Negócio</label>
                  <Select
                    value={projectScope.businessType}
                    onValueChange={(v) => setProjectScope((prev) => ({ ...prev, businessType: v }))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="real_estate">Imobiliária / Corretagem</SelectItem>
                      <SelectItem value="construction">Construtora / Incorporadora</SelectItem>
                      <SelectItem value="legal">Escritório Jurídico</SelectItem>
                      <SelectItem value="finance">Financeiro / Banco</SelectItem>
                      <SelectItem value="retail">Varejo / E-commerce</SelectItem>
                      <SelectItem value="services">Serviços / Consultoria</SelectItem>
                      <SelectItem value="tech">Tecnologia / SaaS</SelectItem>
                      <SelectItem value="other">Outro</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Localização</label>
                  <Input
                    value={projectScope.location}
                    onChange={(e) =>
                      setProjectScope((prev) => ({ ...prev, location: e.target.value }))
                    }
                    placeholder="Ex: Distrito Federal, Brasil"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Descrição</label>
                  <Textarea
                    rows={3}
                    value={projectScope.description}
                    onChange={(e) =>
                      setProjectScope((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="Descreva o negócio, missão, visão..."
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-5 w-5" />
                  Regiões de Atuação
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {projectScope.regions.map((region, i) => (
                    <Badge key={i} variant="secondary" className="gap-1">
                      {region}
                      <button
                        onClick={() =>
                          setProjectScope((prev) => ({
                            ...prev,
                            regions: prev.regions.filter((_, idx) => idx !== i),
                          }))
                        }
                        className="hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                  <AddRegionInput
                    onAdd={(region) =>
                      setProjectScope((prev) => ({
                        ...prev,
                        regions: [...prev.regions, region],
                      }))
                    }
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Briefcase className="h-5 w-5" />
                  Serviços Oferecidos
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {projectScope.services.map((service, i) => (
                    <Badge key={i} variant="outline" className="gap-1">
                      {service}
                      <button
                        onClick={() =>
                          setProjectScope((prev) => ({
                            ...prev,
                            services: prev.services.filter((_, idx) => idx !== i),
                          }))
                        }
                        className="hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                  <AddItemInput
                    onAdd={(item) =>
                      setProjectScope((prev) => ({
                        ...prev,
                        services: [...prev.services, item],
                      }))
                    }
                    placeholder="Novo serviço"
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-5 w-5" />
                  Público-Alvo
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {projectScope.targetAudience.map((audience, i) => (
                    <Badge key={i} variant="outline" className="gap-1">
                      {audience}
                      <button
                        onClick={() =>
                          setProjectScope((prev) => ({
                            ...prev,
                            targetAudience: prev.targetAudience.filter((_, idx) => idx !== i),
                          }))
                        }
                        className="hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                  <AddItemInput
                    onAdd={(item) =>
                      setProjectScope((prev) => ({
                        ...prev,
                        targetAudience: [...prev.targetAudience, item],
                      }))
                    }
                    placeholder="Novo público"
                  />
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5" />
                  Diferenciais Competitivos
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {projectScope.differentiators.map((diff, i) => (
                    <Badge
                      key={i}
                      variant="default"
                      className="gap-1 bg-primary/10 text-primary border-primary/20"
                    >
                      {diff}
                      <button
                        onClick={() =>
                          setProjectScope((prev) => ({
                            ...prev,
                            differentiators: prev.differentiators.filter((_, idx) => idx !== i),
                          }))
                        }
                        className="hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                  <AddItemInput
                    onAdd={(item) =>
                      setProjectScope((prev) => ({
                        ...prev,
                        differentiators: [...prev.differentiators, item],
                      }))
                    }
                    placeholder="Novo diferencial"
                  />
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ABA 2: Papéis de Agentes */}
        {activeTab === "roles" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Papéis de Agentes Configurados</h3>
              <Button variant="outline" size="sm" onClick={() => setShowCreateRole(true)}>
                <Plus className="h-3 w-3 mr-1" />
                Adicionar Papel Personalizado
              </Button>
            </div>

            {showCreateRole && (
              <div className="hud-panel p-4 space-y-3">
                <Input
                  value={newRoleKey}
                  onChange={(e) => setNewRoleKey(e.target.value)}
                  placeholder="Nome do novo papel (ex: Gerente de Locações)"
                  onKeyDown={(e) => e.key === "Enter" && addCustomRole()}
                />
                <div className="flex gap-2">
                  <Button onClick={addCustomRole} disabled={!newRoleKey.trim()}>
                    Criar
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setShowCreateRole(false);
                      setNewRoleKey("");
                    }}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-4">
              {agentRoles.map((role) => (
                <AgentRoleCard
                  key={role.id}
                  role={role}
                  projectName={projectScope.name}
                  isEditing={editingRoleId === role.id}
                  onEdit={startEditing}
                  onSave={stopEditing}
                  onUpdate={(updates) => updateRole(role.id, updates)}
                  onDelete={() => deleteRole(role.id)}
                  onCreateAgent={handleCreateWorkforceAgent}
                  onUpdateAgent={handleUpdateWorkforceAgent}
                  onDeleteAgent={handleDeleteWorkforceAgent}
                  workforceAgents={workforceAgents}
                  getRoleIcon={getRoleIcon}
                />
              ))}
            </div>

            {agentRoles.length === 0 && (
              <div className="text-center py-12 text-muted-foreground">
                <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>Nenhum papel configurado. Use os templates ou crie um personalizado.</p>
              </div>
            )}
          </div>
        )}

        {/* ABA 3: Workforce Agents */}
        {activeTab === "agents" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Agentes no Workforce (Executáveis)</h3>
              <Button
                variant="outline"
                size="sm"
                onClick={handleSyncAllAgents}
                disabled={isLoading}
              >
                <Zap className="h-3 w-3 mr-1" />
                Sincronizar Todos
              </Button>
            </div>

            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border bg-muted/50">
                        <th className="px-4 py-3 text-left text-sm font-medium">Agente</th>
                        <th className="px-4 py-3 text-left text-sm font-medium">Papel</th>
                        <th className="px-4 py-3 text-left text-sm font-medium">Função</th>
                        <th className="px-4 py-3 text-left text-sm font-medium">Ferramentas</th>
                        <th className="px-4 py-3 text-left text-sm font-medium">Status</th>
                        <th className="px-4 py-3 text-left text-sm font-medium">Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workforceAgents.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                            Nenhum agente no Workforce. Configure os papéis na aba "Papéis de
                            Agentes" e sincronize.
                          </td>
                        </tr>
                      ) : (
                        workforceAgents.map((agent) => (
                          <tr key={agent.id} className="border-b border-border/50">
                            <td className="px-4 py-3">
                              <div className="font-medium">{agent.name}</div>
                              <div className="text-xs text-muted-foreground">
                                {agent.id.slice(0, 8)}...
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <Badge
                                variant={
                                  agent.role === "orchestrator"
                                    ? "default"
                                    : agent.role === "specialist"
                                      ? "secondary"
                                      : "outline"
                                }
                              >
                                {agent.role}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-sm text-muted-foreground max-w-xs truncate">
                              {agent.description}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {agent.permitted_tools.slice(0, 3).map((t) => (
                                  <Badge key={t} variant="outline" className="text-[10px]">
                                    {t}
                                  </Badge>
                                ))}
                                {agent.permitted_tools.length > 3 && (
                                  <Badge variant="outline" className="text-[10px]">
                                    +{agent.permitted_tools.length - 3}
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={agent.enabled ? "secondary" : "outline"}>
                                {agent.enabled ? "Ativo" : "Inativo"}
                              </Badge>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <Button variant="ghost" size="icon" className="h-7 w-7">
                                  <Edit className="h-3 w-3" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-destructive hover:text-destructive"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            {/* Templates disponíveis */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Templates Prontos de Agentes
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {templates.map((template) => (
                    <div key={template.key} className="hud-panel p-4">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="font-medium">{template.name}</div>
                          <div className="text-sm text-muted-foreground">
                            {template.description}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1">
                            <Badge variant="outline" className="text-xs">
                              {template.role}
                            </Badge>
                            {template.permitted_tools.slice(0, 3).map((t) => (
                              <Badge key={t} variant="secondary" className="text-[10px]">
                                {t}
                              </Badge>
                            ))}
                          </div>
                        </div>
                        <Button size="sm" variant="outline">
                          Usar Template
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ABA 4: Autonomia e Execução */}
        {activeTab === "autonomy" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Zap className="h-5 w-5" />
                  Configuração de Autonomia
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-2">
                    Nível de Autonomia Global
                  </label>
                  <div className="space-y-2">
                    {[
                      {
                        level: 0,
                        label: "Observação",
                        desc: "Apenas registra eventos e oportunidades; nada é proposto ou executado.",
                      },
                      {
                        level: 1,
                        label: "Recomendação",
                        desc: "Recomenda ações com justificativa; você decide aceitar, adiar ou ignorar.",
                      },
                      {
                        level: 2,
                        label: "Automação Limitada",
                        desc: "Ações de baixo risco executadas sozinhas, dentro dos limites e políticas.",
                      },
                      {
                        level: 3,
                        label: "Execução Condicionada",
                        desc: "Execuções automáticas mais amplas, sempre condicionadas ao Policy Engine e D9.",
                      },
                    ].map(({ level, label, desc }) => (
                      <label
                        key={level}
                        className="flex items-start gap-3 p-3 rounded-md border border-border hover:bg-accent cursor-pointer"
                      >
                        <input type="radio" name="autonomy-level" value={level} className="mt-1" />
                        <div>
                          <div className="font-medium">
                            {label} (Nível {level})
                          </div>
                          <div className="text-sm text-muted-foreground">{desc}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <Separator />

                <div>
                  <label className="block text-sm font-medium mb-2">Limites de Execução</label>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm mb-1">Máx. execuções/hora</label>
                      <Input type="number" value="10" />
                    </div>
                    <div>
                      <label className="block text-sm mb-1">Máx. oportunidades pendentes</label>
                      <Input type="number" value="20" />
                    </div>
                    <div>
                      <label className="block text-sm mb-1">Cooldown (ms)</label>
                      <Input type="number" value="60000" />
                    </div>
                    <div>
                      <label className="block text-sm mb-1">Timezone (IANA)</label>
                      <Input value="America/Sao_Paulo" />
                    </div>
                  </div>
                </div>

                <Separator />

                <div>
                  <label className="block text-sm font-medium mb-2">Políticas de Segurança</label>
                  <div className="space-y-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="rounded" defaultChecked />
                      <span>Exigir aprovação humana (D9) para ações de escrita</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="rounded" defaultChecked />
                      <span>Aplicar Policy Engine em todas as execuções</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="rounded" />
                      <span>Pausa global (nenhuma execução automática)</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="rounded" defaultChecked />
                      <span>Log de auditoria completo para todas as ações</span>
                    </label>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  Configurações Avançadas
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Modelo de IA Padrão</label>
                  <Select defaultValue="ollama:qwen2.5:7b">
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ollama:qwen2.5:7b">Ollama - qwen2.5:7b (local)</SelectItem>
                      <SelectItem value="ollama:llama3.1:8b">
                        Ollama - llama3.1:8b (local)
                      </SelectItem>
                      <SelectItem value="openai:gpt-4o">OpenAI - GPT-4o</SelectItem>
                      <SelectItem value="openai:gpt-4o-mini">OpenAI - GPT-4o-mini</SelectItem>
                      <SelectItem value="anthropic:claude-3.5-sonnet">
                        Anthropic - Claude 3.5 Sonnet
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">Provedor de Busca Web</label>
                  <Select defaultValue="duckduckgo">
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="duckduckgo">DuckDuckGo (gratuito)</SelectItem>
                      <SelectItem value="brave">Brave Search API</SelectItem>
                      <SelectItem value="google">Google Custom Search</SelectItem>
                      <SelectItem value="bing">Bing Search API</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">Idioma Padrão</label>
                  <Select defaultValue="pt-BR">
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pt-BR">Português (Brasil)</SelectItem>
                      <SelectItem value="en-US">English (US)</SelectItem>
                      <SelectItem value="es-ES">Español (España)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Separator />

                <div>
                  <label className="block text-sm font-medium mb-2">Integrações Ativas</label>
                  <div className="space-y-2">
                    {[
                      { name: "WhatsApp Business API", status: "disconnected" },
                      { name: "Telegram Bot", status: "disconnected" },
                      { name: "E-mail (IMAP/SMTP)", status: "disconnected" },
                      { name: "Google Calendar", status: "disconnected" },
                      { name: "CRM (Pipedrive/HubSpot)", status: "disconnected" },
                      { name: "Portais Imobiliários (Zap/VivaReal)", status: "disconnected" },
                    ].map((integration, i) => (
                      <label
                        key={i}
                        className="flex items-center justify-between p-2 rounded border border-border"
                      >
                        <span className="text-sm">{integration.name}</span>
                        <Select value={integration.status} onValueChange={(v) => {}}>
                          <SelectTrigger className="w-auto">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="connected">Conectado</SelectItem>
                            <SelectItem value="disconnected">Desconectado</SelectItem>
                            <SelectItem value="configuring">Configurando...</SelectItem>
                          </SelectContent>
                        </Select>
                      </label>
                    ))}
                  </div>
                </div>

                <Separator />

                <Button className="w-full" onClick={handleSaveProjectScope}>
                  <Save className="h-3 w-3 mr-1" />
                  Salvar Todas as Configurações
                </Button>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Botão de salvar fixo no final */}
        <div className="sticky bottom-0 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 border-t border-border p-4 flex justify-end">
          <Button onClick={handleSaveProjectScope} className="w-full sm:w-auto">
            <Save className="h-3 w-3 mr-1" />
            Salvar Configuração do Projeto
          </Button>
        </div>
      </div>
    </div>
  );
}

// Componentes auxiliares
function AddRegionInput({ onAdd }: { onAdd: (region: string) => void }) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) =>
          e.key === "Enter" && value.trim() && (onAdd(value.trim()), setValue(""), setOpen(false))
        }
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 100)}
        placeholder="+ Adicionar região"
        className="w-48"
      />
      {open && value && (
        <div className="absolute bottom-full left-0 mb-1 bg-background border border-border rounded p-1 shadow-lg z-10">
          <button
            onClick={() => {
              onAdd(value.trim());
              setValue("");
              setOpen(false);
            }}
            className="px-2 py-1 text-sm hover:bg-accent rounded w-full text-left"
          >
            Adicionar "{value}"
          </button>
        </div>
      )}
    </div>
  );
}

function AddItemInput({
  onAdd,
  placeholder,
}: {
  onAdd: (item: string) => void;
  placeholder: string;
}) {
  const [value, setValue] = useState("");
  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && value.trim() && (onAdd(value.trim()), setValue(""))}
      placeholder={placeholder}
      className="w-48"
    />
  );
}

interface AgentRoleCardProps {
  role: AgentRoleConfig;
  projectName: string;
  isEditing: boolean;
  onEdit: (id: string) => void;
  onSave: () => void;
  onUpdate: (updates: Partial<AgentRoleConfig>) => void;
  onDelete: () => void;
  onCreateAgent: (role: AgentRoleConfig) => Promise<void>;
  onUpdateAgent: (role: AgentRoleConfig) => Promise<void>;
  onDeleteAgent: (role: AgentRoleConfig) => Promise<void>;
  workforceAgents: WorkforceDefinition[];
  getRoleIcon: (iconName: string) => React.ReactElement;
}

function AgentRoleCard({
  role,
  projectName,
  isEditing,
  onEdit,
  onSave,
  onUpdate,
  onDelete,
  onCreateAgent,
  onUpdateAgent,
  onDeleteAgent,
  workforceAgents,
  getRoleIcon,
}: AgentRoleCardProps) {
  const workforceAgent = workforceAgents.find((a) => a.id === role.workforceId);
  const [expanded, setExpanded] = useState(false);

  if (isEditing) {
    return (
      <Card className="border-primary">
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="font-medium">Editando: {role.name}</h4>
            <div className="flex gap-2">
              <Button size="sm" onClick={onSave}>
                <Save className="h-3 w-3 mr-1" />
                Salvar
              </Button>
              <Button size="sm" variant="outline" onClick={onSave}>
                <X className="h-3 w-3 mr-1" />
                Cancelar
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm mb-1">Nome</label>
              <Input value={role.name} onChange={(e) => onUpdate({ name: e.target.value })} />
            </div>
            <div>
              <label className="block text-sm mb-1">Função (Role)</label>
              <Select
                value={role.role}
                onValueChange={(v) =>
                  onUpdate({ role: v as "orchestrator" | "specialist" | "worker" })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="orchestrator">Orquestrador</SelectItem>
                  <SelectItem value="specialist">Especialista</SelectItem>
                  <SelectItem value="worker">Trabalhador</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="block text-sm mb-1">Ícone</label>
              <Select value={role.icon} onValueChange={(v) => onUpdate({ icon: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.keys(ROLE_ICONS).map((key) => (
                    <SelectItem key={key} value={key}>
                      {key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="block text-sm mb-1">Habilitado</label>
              <Select
                value={role.enabled.toString()}
                onValueChange={(v) => onUpdate({ enabled: v === "true" })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">Sim</SelectItem>
                  <SelectItem value="false">Não</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div>
            <label className="block text-sm mb-1">Descrição</label>
            <Textarea
              rows={2}
              value={role.description}
              onChange={(e) => onUpdate({ description: e.target.value })}
            />
          </div>

          <div>
            <label className="block text-sm mb-1">Instruções do Agente</label>
            <Textarea
              rows={5}
              value={role.instructions}
              onChange={(e) => onUpdate({ instructions: e.target.value })}
            />
          </div>

          <div>
            <label className="block text-sm mb-1">Ferramentas (vírgula)</label>
            <Input
              value={role.tools.join(", ")}
              onChange={(e) =>
                onUpdate({
                  tools: e.target.value
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
            />
          </div>

          <div>
            <label className="block text-sm mb-1">Escopos (vírgula)</label>
            <Input
              value={role.scopes.join(", ")}
              onChange={(e) =>
                onUpdate({
                  scopes: e.target.value
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
            />
          </div>

          {workforceAgent && (
            <div className="pt-2 border-t border-border flex items-center justify-between">
              <Badge variant="secondary">
                Sincronizado com Workforce (ID: {workforceAgent.id.slice(0, 8)}...)
              </Badge>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => onUpdateAgent(role)}>
                  Atualizar no Workforce
                </Button>
                <Button size="sm" variant="destructive" onClick={() => onDeleteAgent(role)}>
                  Remover do Workforce
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="p-0">
        <div className="p-4">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="flex-shrink-0 p-2 bg-primary/10 rounded-lg">
                {getRoleIcon(role.icon)}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-medium truncate">{role.name}</h4>
                  <Badge
                    variant={
                      role.role === "orchestrator"
                        ? "default"
                        : role.role === "specialist"
                          ? "secondary"
                          : "outline"
                    }
                  >
                    {role.role}
                  </Badge>
                  <Badge variant={role.enabled ? "secondary" : "outline"}>
                    {role.enabled ? "Ativo" : "Inativo"}
                  </Badge>
                  {workforceAgent && (
                    <Badge
                      variant="default"
                      className="bg-green-500/10 text-green-600 border-green-500/20"
                    >
                      Workforce ✓
                    </Badge>
                  )}
                </div>
                <p className="text-sm text-muted-foreground truncate">{role.description}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 ml-4">
              <Button variant="ghost" size="icon" onClick={() => setExpanded(!expanded)}>
                {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </Button>
              <Button variant="ghost" size="icon" onClick={() => onEdit(role.id)}>
                <Edit className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="text-destructive hover:text-destructive"
                onClick={onDelete}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {expanded && (
            <div className="border-t border-border p-4 space-y-4 bg-muted/30">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-muted-foreground mb-1">Ferramentas</label>
                  <div className="flex flex-wrap gap-1">
                    {role.tools.map((t) => (
                      <Badge key={t} variant="outline" className="text-[10px]">
                        {t}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-muted-foreground mb-1">Escopos</label>
                  <div className="flex flex-wrap gap-1">
                    {role.scopes.map((s) => (
                      <Badge key={s} variant="secondary" className="text-[10px]">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs text-muted-foreground mb-1">Instruções</label>
                <p className="text-sm text-muted-foreground line-clamp-3">{role.instructions}</p>
              </div>

              {workforceAgent ? (
                <div className="flex items-center justify-between pt-2 border-t border-border">
                  <Badge variant="secondary">Sincronizado com Workforce</Badge>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => onUpdateAgent(role)}>
                      Atualizar
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => onDeleteAgent(role)}>
                      Remover
                    </Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" onClick={() => onCreateAgent(role)} className="w-full">
                  <Zap className="h-3 w-3 mr-1" />
                  Criar Agente no Workforce
                </Button>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
