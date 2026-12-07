import type { QueryFunctionContext } from "@tanstack/react-query";
import type { CustomerRequest, StockBalance } from "../customer-request-data";
import { erroDaResposta } from "../erro-da-resposta";

type ApprovalResponse = { items: CustomerRequest[]; approval_balances?: StockBalance[] };

/** O carregamento da rota e a página aguardam a mesma leitura autorizada. */
export const orderApprovalRequestsQuery = {
  queryKey: ["customer-requests", "orders"] as const,
  staleTime: 10_000,
  queryFn: async ({ signal }: QueryFunctionContext): Promise<ApprovalResponse> => {
    const response = await fetch("/api/customer-requests?view=orders&limit=200", { signal });
    if (!response.ok) throw erroDaResposta(response.status, await response.text().catch(() => ""));
    return response.json();
  },
};
