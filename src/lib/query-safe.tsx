import { QueryClient, QueryClientContext, QueryClientProvider } from "@tanstack/react-query";
import { useContext, useState, type ReactNode } from "react";

/**
 * Ensures a TanStack QueryClient is available in the React tree.
 * - In the full app (`__root.tsx`), reuses the root shared QueryClient transparently.
 * - In isolated component unit tests that render a route directly without a root provider,
 *   creates a scoped QueryClient (`retry: false`) so `useQuery`/`useQueryClient` work seamlessly.
 */
export function EnsureQueryClient({ children }: { children: ReactNode }) {
  const existing = useContext(QueryClientContext);
  const [fallbackClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  if (existing) return <>{children}</>;
  return <QueryClientProvider client={fallbackClient}>{children}</QueryClientProvider>;
}
