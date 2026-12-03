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

import { AgendaPage } from "@/routes/agenda";

describe("AgendaPage", () => {
  beforeEach(() => {
    api.mockReset();
  });

  it("renders Agenda header, Cal.diy link, and calendar elements", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/api/calendar/events") {
        return [
          {
            id: "ev-1",
            external_id: "ext-1",
            title: "Reunião Executiva Kayla",
            starts_at_utc: new Date().toISOString(),
            status: "confirmed",
          },
        ];
      }
      if (path === "/api/calendar/conflicts") {
        return [];
      }
      return [];
    });

    render(<AgendaPage />);

    expect(screen.getByText("Agenda & Calendário Executivo")).toBeInTheDocument();
    expect(screen.getByText("Cal.diy Booking Studio")).toBeInTheDocument();
    expect(screen.getByText("Novo Agendamento")).toBeInTheDocument();
    expect(screen.getByText("Exportar ICS")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Reunião Executiva Kayla")).toBeInTheDocument();
    });
  });

  it("displays conflict warning when overlapping events exist", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/api/calendar/events") {
        return [];
      }
      if (path === "/api/calendar/conflicts") {
        return [
          {
            id: "conf-1",
            kind: "overlap",
            eventA: {
              external_id: "a",
              title: "Evento Alfa",
              starts_at_utc: new Date().toISOString(),
            },
            eventB: {
              external_id: "b",
              title: "Evento Beta",
              starts_at_utc: new Date().toISOString(),
            },
          },
        ];
      }
      return [];
    });

    render(<AgendaPage />);

    await waitFor(() => {
      expect(screen.getByText(/Conflito de Horário Detectado/)).toBeInTheDocument();
      expect(screen.getByText(/Evento Alfa/)).toBeInTheDocument();
      expect(screen.getByText(/Evento Beta/)).toBeInTheDocument();
    });
  });
});
