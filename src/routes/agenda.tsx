import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar as CalendarIcon,
  Clock,
  Plus,
  RefreshCw,
  Download,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  MapPin,
  CalendarCheck2,
  CalendarRange,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { api } from "@/lib/bridge";
import { EnsureQueryClient } from "@/lib/query-safe";
import { toast } from "sonner";

export interface CalendarEvent {
  id: string;
  external_id: string;
  title: string;
  starts_at_utc: string;
  ends_at_utc?: string | null;
  timezone?: string;
  status: "confirmed" | "cancelled";
}

export interface ConflictItem {
  id: string;
  kind: string;
  eventA?: { external_id: string; title: string; starts_at_utc: string; ends_at_utc?: string };
  eventB?: { external_id: string; title: string; starts_at_utc: string; ends_at_utc?: string };
}

export const Route = createFileRoute("/agenda")({
  head: () => ({
    meta: [
      { title: "Agenda Executiva & Cal.diy — Kayla" },
      {
        name: "description",
        content:
          "Gestão de tempo inteligente pela Kayla, sincronização com Cal.diy e detecção preventiva de conflitos.",
      },
      { property: "og:title", content: "Agenda Executiva & Cal.diy — Kayla" },
      {
        property: "og:description",
        content: "Calendário executivo, Cal.diy e detecção de sobreposição de horários.",
      },
    ],
  }),
  component: AgendaPage,
});

export function AgendaPage() {
  return (
    <EnsureQueryClient>
      <AgendaPageInner />
    </EnsureQueryClient>
  );
}

function AgendaPageInner() {
  const queryClient = useQueryClient();
  const [syncing, setSyncing] = useState<boolean>(false);
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const [selectedDay, setSelectedDay] = useState<Date>(new Date());

  // Novo Agendamento Modal State
  const [newModalOpen, setNewModalOpen] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>("");
  const [newDate, setNewDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [newStartTime, setNewStartTime] = useState<string>("09:00");
  const [newEndTime, setNewEndTime] = useState<string>("10:00");
  const [creating, setCreating] = useState<boolean>(false);

  const eventsQuery = useQuery({
    queryKey: ["calendar", "events"],
    queryFn: async () => {
      const evList = await api<CalendarEvent[]>("/api/calendar/events").catch(() => []);
      return Array.isArray(evList) ? evList : [];
    },
    staleTime: 30_000,
  });

  const conflictsQuery = useQuery({
    queryKey: ["calendar", "conflicts"],
    queryFn: async () => {
      const confList = await api<ConflictItem[]>("/api/calendar/conflicts").catch(() => []);
      return Array.isArray(confList) ? confList : [];
    },
    staleTime: 30_000,
  });

  const events = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data]);
  const conflicts = useMemo(() => conflictsQuery.data ?? [], [conflictsQuery.data]);
  const loading = eventsQuery.isLoading || conflictsQuery.isLoading;

  const invalidateCalendar = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["calendar", "events"] }),
      queryClient.invalidateQueries({ queryKey: ["calendar", "conflicts"] }),
      queryClient.invalidateQueries({ queryKey: ["calendar", "availability"] }),
    ]);
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await api("/api/calendar/events");
      toast.success("Agenda sincronizada com os provedores!");
      await invalidateCalendar();
    } catch {
      toast.error("Erro ao sincronizar agenda.");
    } finally {
      setSyncing(false);
    }
  };

  const handleExportIcs = () => {
    window.open("/api/calendar/ics", "_blank");
    toast.success("Download do arquivo .ics iniciado.");
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      toast.error("Informe o título do compromisso.");
      return;
    }
    setCreating(true);
    try {
      const startsAt = new Date(`${newDate}T${newStartTime}:00`).toISOString();
      const endsAt = new Date(`${newDate}T${newEndTime}:00`).toISOString();
      await api("/api/calendar/events", {
        method: "POST",
        body: JSON.stringify({
          title: newTitle.trim(),
          starts_at_utc: startsAt,
          ends_at_utc: endsAt,
        }),
      });
      toast.success("Compromisso agendado com sucesso!");
      setNewModalOpen(false);
      setNewTitle("");
      await invalidateCalendar();
    } catch (err: unknown) {
      toast.error(`Falha ao agendar: ${String((err as Error)?.message || err)}`);
    } finally {
      setCreating(false);
    }
  };

  // Monthly Calendar Navigation & Calculations
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const daysInMonth = useMemo(() => {
    const totalDays = new Date(year, month + 1, 0).getDate();
    const firstDayIndex = new Date(year, month, 1).getDay();
    const days: (number | null)[] = [];
    for (let i = 0; i < firstDayIndex; i++) days.push(null);
    for (let d = 1; d <= totalDays; d++) days.push(d);
    return days;
  }, [year, month]);

  const monthName = useMemo(() => {
    return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(currentDate);
  }, [currentDate]);

  // Events filtered for selected day
  const selectedDayEvents = useMemo(() => {
    const selY = selectedDay.getFullYear();
    const selM = selectedDay.getMonth();
    const selD = selectedDay.getDate();

    return events.filter((ev) => {
      const evDate = new Date(ev.starts_at_utc);
      return (
        evDate.getFullYear() === selY && evDate.getMonth() === selM && evDate.getDate() === selD
      );
    });
  }, [events, selectedDay]);

  const isToday = (day: number) => {
    const now = new Date();
    return now.getFullYear() === year && now.getMonth() === month && now.getDate() === day;
  };

  const isSelected = (day: number) => {
    return (
      selectedDay.getFullYear() === year &&
      selectedDay.getMonth() === month &&
      selectedDay.getDate() === day
    );
  };

  const hasEventsOnDay = (day: number) => {
    return events.some((ev) => {
      const d = new Date(ev.starts_at_utc);
      return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day;
    });
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Agenda & Calendário Executivo"
        sub="Gestão de tempo inteligente com Kayla, sincronização com Cal.diy e detecção preventiva de conflitos."
      />

      {/* Integration & Quick Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/40 bg-card/60 p-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-2">
          {/* Cal.diy Host Link */}
          <a
            href="/services/caldiy/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center rounded-md border border-primary/30 bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
          >
            <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
            Cal.diy Booking Studio
          </a>

          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={handleSync}
            disabled={syncing}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Sincronizando…" : "Sincronizar"}
          </Button>

          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleExportIcs}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Exportar ICS
          </Button>
        </div>

        <Button
          size="sm"
          className="h-8 text-xs font-semibold"
          onClick={() => {
            setNewDate(selectedDay.toISOString().slice(0, 10));
            setNewModalOpen(true);
          }}
        >
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Novo Agendamento
        </Button>
      </div>

      {/* Conflicts Alert Card */}
      {conflicts.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-foreground backdrop-blur-sm">
          <div className="flex items-center gap-2 font-semibold text-amber-500">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {conflicts.length}{" "}
              {conflicts.length === 1
                ? "Conflito de Horário Detectado"
                : "Conflitos de Horários Detectados"}
            </span>
          </div>
          <p className="text-muted-foreground">
            Kayla detectou sobreposição de reuniões nos seus compromissos. Recomenda-se ajustar o
            início ou término para evitar atrasos executivos.
          </p>
          <div className="space-y-1.5 pt-1">
            {conflicts.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded border border-amber-500/20 bg-background/50 px-2.5 py-1.5 text-[11px]"
              >
                <span>
                  <strong>{c.eventA?.title || "Evento 1"}</strong> colide com{" "}
                  <strong>{c.eventB?.title || "Evento 2"}</strong>
                </span>
                <span className="text-muted-foreground">
                  {c.eventA?.starts_at_utc
                    ? new Date(c.eventA.starts_at_utc).toLocaleTimeString("pt-BR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Grid: Calendar on Left, Timeline on Right */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Left Column: Monthly View */}
        <div className="space-y-3 rounded-lg border border-border/40 bg-card/40 p-4 backdrop-blur-sm lg:col-span-2">
          {/* Calendar Header with Navigation */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarIcon className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold capitalize text-foreground">{monthName}</h2>
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0"
                onClick={() => setCurrentDate(new Date(year, month - 1, 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  const now = new Date();
                  setCurrentDate(now);
                  setSelectedDay(now);
                }}
              >
                Hoje
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0"
                onClick={() => setCurrentDate(new Date(year, month + 1, 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Weekday Labels */}
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
            {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1">
            {daysInMonth.map((day, idx) => {
              if (day === null) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="min-h-16 rounded border border-transparent bg-transparent"
                  />
                );
              }

              const today = isToday(day);
              const selected = isSelected(day);
              const hasEv = hasEventsOnDay(day);

              return (
                <button
                  type="button"
                  key={`day-${day}`}
                  onClick={() => setSelectedDay(new Date(year, month, day))}
                  className={`flex min-h-16 flex-col items-start justify-between rounded-md border p-1.5 text-left transition-all ${
                    selected
                      ? "border-primary bg-primary/10 shadow-xs"
                      : today
                        ? "border-border/80 bg-accent/30 hover:border-primary/50"
                        : "border-border/30 bg-background/50 hover:border-border hover:bg-accent/20"
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-medium ${
                      today
                        ? "bg-primary text-primary-foreground font-bold"
                        : selected
                          ? "text-primary font-bold"
                          : "text-foreground"
                    }`}
                  >
                    {day}
                  </span>

                  {hasEv && (
                    <div className="flex w-full items-center justify-end">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Column: Day Timeline & Selected Day Details */}
        <div className="space-y-3 rounded-lg border border-border/40 bg-card/40 p-4 backdrop-blur-sm">
          <div className="flex items-center justify-between border-b border-border/40 pb-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Compromissos do Dia
              </h3>
              <p className="text-xs font-medium text-foreground">
                {new Intl.DateTimeFormat("pt-BR", {
                  weekday: "short",
                  day: "numeric",
                  month: "long",
                }).format(selectedDay)}
              </p>
            </div>
            <Badge variant="outline" className="text-[10px]">
              {selectedDayEvents.length} {selectedDayEvents.length === 1 ? "evento" : "eventos"}
            </Badge>
          </div>

          {loading ? (
            <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
              Carregando compromissos…
            </div>
          ) : selectedDayEvents.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
              <CalendarCheck2 className="h-8 w-8 stroke-[1.2]" />
              <p className="text-xs">Nenhum compromisso marcado para este dia.</p>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => {
                  setNewDate(selectedDay.toISOString().slice(0, 10));
                  setNewModalOpen(true);
                }}
              >
                <Plus className="mr-1 h-3 w-3" />
                Agendar Horário
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              {selectedDayEvents.map((ev) => {
                const sDate = new Date(ev.starts_at_utc);
                const eDate = ev.ends_at_utc ? new Date(ev.ends_at_utc) : null;
                const timeStr = `${sDate.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}${eDate ? ` - ${eDate.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}`;

                return (
                  <div
                    key={ev.id}
                    className="flex flex-col gap-1 rounded-md border border-border/50 bg-background/60 p-2.5 transition-colors hover:border-primary/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">{ev.title}</span>
                      <Badge variant="secondary" className="text-[10px] text-primary shrink-0">
                        {timeStr}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      <span>{ev.timezone || "UTC"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modal / Dialog: Novo Agendamento */}
      <Dialog open={newModalOpen} onOpenChange={setNewModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" />
              Novo Agendamento Kayla
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleCreateEvent} className="space-y-3 pt-2">
            <div>
              <label className="text-xs font-medium text-foreground">Título do Evento</label>
              <Input
                type="text"
                placeholder="Ex.: Alinhamento de Metas Kayla IA"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="mt-1 text-xs"
                autoFocus
              />
            </div>

            <div>
              <label className="text-xs font-medium text-foreground">Data</label>
              <Input
                type="date"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="mt-1 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-medium text-foreground">Início</label>
                <Input
                  type="time"
                  value={newStartTime}
                  onChange={(e) => setNewStartTime(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-foreground">Término</label>
                <Input
                  type="time"
                  value={newEndTime}
                  onChange={(e) => setNewEndTime(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setNewModalOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={creating}>
                {creating ? "Salvando…" : "Salvar Compromisso"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
