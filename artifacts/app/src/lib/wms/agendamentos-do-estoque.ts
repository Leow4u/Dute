import { useQuery } from "@tanstack/react-query";
import { RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import { callStock } from "./customer-stocks";
import { ORIGINAL_STOCK_ID } from "./stock-scope";

export type AgendamentoDoEstoque = {
  sku_code: string;
  event_id: string;
  event_edition_id: string | null;
  event_name: string;
  separation_date: string;
  return_date: string;
  return_buffer_days: number;
  quantity: number;
  deficit_qty: number;
};

export function useAgendamentosDoEstoque(customerCode: string, enabled: boolean) {
  return useQuery({
    queryKey: ["eventos", "agendamentos-do-estoque", customerCode, ORIGINAL_STOCK_ID],
    enabled: RESERVA_POR_PERIODO && enabled && Boolean(customerCode),
    queryFn: () => callStock<{ items: AgendamentoDoEstoque[] }>("listScheduledStockEvents", {
      customer_code: customerCode, stock_id: ORIGINAL_STOCK_ID,
    }),
    staleTime: 60_000,
    refetchInterval: 120_000,
  });
}
