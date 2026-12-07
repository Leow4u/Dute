import { useQuery } from "@tanstack/react-query";
import { httpsCallable } from "firebase/functions";

import { fetchWarehouseRows } from "@/lib/warehouse-rows";
import { firebaseApp } from "@/lib/firebase";
import { functionsDoApp } from "@/lib/firebase-functions";
import { SEM_CONEXAO, callableSemResposta } from "@/lib/conexao";
import { mensagemDoErro } from "@/lib/operacao/api";

export type CustomerStock = { stock_id: string; name: string };
export type ManagedStock = CustomerStock & { allowed_user_ids: string[]; furniture_write_user_ids?: string[]; legacy_open: boolean };
export type StockUser = { uid: string; name: string; email: string; furniture_billing_consolidated?: boolean };
type Management = { stocks: ManagedStock[]; users: StockUser[] };

async function callStock<T>(name: string, data: Record<string, unknown>) {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  try {
    return (await httpsCallable<Record<string, unknown>, T>(functionsDoApp(firebaseApp), name)(data)).data;
  } catch (error) {
    throw new Error(callableSemResposta(error) ? SEM_CONEXAO : mensagemDoErro(error));
  }
}

export function useCustomerStocks(customerCode: string, enabled = true) {
  return useQuery({
    queryKey: ["customer-stocks", customerCode],
    queryFn: () => callStock<{ stocks: CustomerStock[] }>("listCustomerStocks", { customer_code: customerCode }),
    staleTime: 60_000,
    enabled: Boolean(customerCode && enabled),
  });
}

export function useStockManagement(customerCode: string) {
  return useQuery({
    queryKey: ["stock-management", customerCode],
    queryFn: () => callStock<Management>("getCustomerStockManagement", { customer_code: customerCode }),
  });
}

export function saveStock(customerCode: string, name: string, allowed: string[], stockId?: string, writeUsers?: string[]) {
  const scope = { customer_code: customerCode, allowed_user_ids: allowed, ...(writeUsers && { furniture_write_user_ids: writeUsers }) };
  return stockId
    ? callStock<ManagedStock>("setCustomerStockAccess", { ...scope, stock_id: stockId })
    : callStock<ManagedStock>("createCustomerStock", { ...scope, name });
}

type StockListScope = { customerCode: string; stockId: string };

export function stockItemsUrl(kind: "skus" | "products" | "stock-balances", scope: StockListScope) {
  const params = new URLSearchParams({
    limit: "2000", view: "stock-items", customer_code: scope.customerCode, stock_id: scope.stockId,
  });
  return `/api/${kind}?${params}`;
}

export function useStockSkus(enabled = true, scope?: StockListScope) {
  return useQuery({
    queryKey: ["estoque", "skus", "all-pages", ...(scope ? [scope.customerCode, scope.stockId] : [])],
    enabled,
    queryFn: async () => ({ items: await fetchWarehouseRows<Record<string, unknown>>(scope ? stockItemsUrl("skus", scope) : "/api/skus?limit=2000") }),
    refetchInterval: 120_000,
  });
}

export type LocalDepotConfig = { source_stock_id?: string; destination_stock_id?: string | null; destination_state?: string | null; enabled: boolean; operator_ids: string[]; connection_manager_ids?: string[]; stock_id: string };

export function getLocalDepotConfig(customerCode: string, stockId: string) {
  return callStock<LocalDepotConfig>("getLocalDepotConfig", { customer_code: customerCode, stock_id: stockId });
}

export function setLocalDepotConfig(customerCode: string, config: LocalDepotConfig & { expected_connection_manager_ids?: string[]; expected_destination_stock_id?: string | null }) {
  return callStock<LocalDepotConfig>("setLocalDepotConfig", { customer_code: customerCode, ...config });
}

export type DepotPolicy = {
  minimum_stock: number | null;
  target_stock: number | null;
  shop_minimum_stock: number | null;
  shop_target_stock: number | null;
};

export function setLocalDepotPolicy(customerCode: string, stockId: string, sku: string, policy: DepotPolicy) {
  return callStock("setLocalDepotPolicy", {customer_code:customerCode, stock_id:stockId, sku_code:sku, ...policy});
}

export function decideReplenishment(id: string, action: "approve" | "reject", reason?: string) {
  return callStock("decideCustomerRequest", {
    request_id: id, action, expected_status: "open", idempotency_key:`${id}:${action}:open`,
    ...(reason ? {reason} : {}),
  });
}
