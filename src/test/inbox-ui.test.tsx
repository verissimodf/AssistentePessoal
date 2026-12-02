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

import { InboxPage } from "@/routes/inbox";

describe("InboxPage", () => {
  beforeEach(() => {
    api.mockReset();
  });

  it("renders Inbox page header and controls", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/api/mail/accounts") {
        return [
          { type: "cloudflare", user: "contato@laytech.com.br", enabled: true, hasPassword: true },
        ];
      }
      if (path.includes("/messages")) {
        return { messages: [], total: 0 };
      }
      return {};
    });

    render(<InboxPage />);

    expect(screen.getByText("Inbox & E-mail")).toBeInTheDocument();
    expect(screen.getByText("Abrir Webmail Mailflare")).toBeInTheDocument();
    expect(screen.getByText("Testar Conexão")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Nenhum e-mail")).toBeInTheDocument();
    });
  });

  it("lists messages and allows viewing detail", async () => {
    const fakeMessages = [
      {
        id: "msg-1",
        from: "suporte@laytech.com.br",
        subject: "Atualização de Infraestrutura",
        date: "2026-11-17T03:00:00Z",
        unseen: true,
      },
    ];

    api.mockImplementation(async (path: string) => {
      if (path === "/api/mail/accounts") {
        return [
          { type: "cloudflare", user: "contato@laytech.com.br", enabled: true, hasPassword: true },
        ];
      }
      if (path === "/api/mail/cloudflare/messages?limit=50") {
        return { messages: fakeMessages, total: 1 };
      }
      if (path === "/api/mail/cloudflare/messages/msg-1") {
        return {
          id: "msg-1",
          from: "suporte@laytech.com.br",
          subject: "Atualização de Infraestrutura",
          date: "2026-11-17T03:00:00Z",
          unseen: false,
          body: "Os containers foram atualizados com sucesso.",
        };
      }
      return {};
    });

    render(<InboxPage />);

    await waitFor(() => {
      expect(screen.getByText("Atualização de Infraestrutura")).toBeInTheDocument();
      expect(screen.getByText("suporte@laytech.com.br")).toBeInTheDocument();
    });

    // Click on message to open detail
    fireEvent.click(screen.getByText("Atualização de Infraestrutura"));

    await waitFor(() => {
      expect(screen.getByText("Responder com Kayla IA")).toBeInTheDocument();
      expect(screen.getByText("Os containers foram atualizados com sucesso.")).toBeInTheDocument();
    });
  });

  it("shows recovery options when account fails or 404 occurs", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === "/api/mail/accounts") {
        return [
          { type: "gmail", user: "old@gmail.com", enabled: true, hasPassword: false },
          { type: "cloudflare", user: "contato@laytech.com.br", enabled: true, hasPassword: true },
        ];
      }
      if (path.includes("/messages")) {
        throw new Error("404: account_not_found");
      }
      return {};
    });

    render(<InboxPage />);

    expect(screen.getByText("Desvincular")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Falha de Acesso na Conta Selecionada/)).toBeInTheDocument();
      expect(screen.getByText("Alternar para Cloudflare Mailflare")).toBeInTheDocument();
    });
  });
});
