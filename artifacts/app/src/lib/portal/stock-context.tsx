import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

export type PortalStock = {
  id: string;
  name: string;
  localDepotEnabled?: boolean;
  stockConnectionEnabled?: boolean;
  shopDepotStockId?: string;
};
// Os IDs reais do WMS não podem começar e terminar com dois sublinhados.
export const CONSOLIDATED_STOCK = "__todos__";
const legacyStock: PortalStock = { id: "store", name: "STORE" };
type Selection = {
  stocks: PortalStock[];
  stock: PortalStock | null;
  managed: boolean;
  consolidated: boolean;
  canConsolidate: boolean;
  enabled: boolean;
  loading: boolean;
  error: Error | null;
  accessKey?: string;
  select: (id: string) => void;
  retry: () => void;
};

// A prévia interna não tem os acessos de uma conta do portal.
const StockContext = createContext<Selection>({
  stocks: [legacyStock],
  stock: legacyStock,
  managed: false,
  consolidated: false,
  canConsolidate: false,
  enabled: true,
  loading: false,
  error: null,
  select() {},
  retry() {},
});
export const usePortalStock = () => useContext(StockContext);

/** Os eventos e as edições existentes usam o estoque STORE para composição e reserva. */
export function PortalStoreEventBoundary({ active = true, children }: { active?: boolean; children: ReactNode }) {
  const { stocks, stock, loading, error, select, retry } = usePortalStock();
  const allowed = stocks.some(item => item.id === "store");
  useEffect(() => {
    if (active && allowed && stock?.id !== "store") select("store");
  }, [active, allowed, stock?.id, select]);
  if (!active) return <>{children}</>;
  if (loading || (allowed && stock?.id !== "store")) return <p role="status" className="p-6">Consultando o estoque do evento…</p>;
  if (error) return <div role="alert" className="p-6">Não foi possível consultar o acesso ao estoque. <button type="button" onClick={retry} className="underline">Tentar de novo</button></div>;
  if (!allowed) return <p className="p-6">Para abrir Eventos, solicite acesso ao estoque STORE ao responsável pela sua conta.</p>;
  return <>{children}</>;
}

export async function fetchPortalStocks(): Promise<{
  stocks: PortalStock[];
  managed: boolean;
}> {
  const response = await fetch("/api/client/stocks");
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      data.message || "Não foi possível consultar os estoques liberados.",
    );
  if (typeof data.managed !== "boolean" || !Array.isArray(data.stocks))
    throw new Error("Resposta inválida ao consultar os estoques liberados.");
  return {
    managed: data.managed === true,
    stocks: data.stocks.map(
      ({ stock_id, name, local_depot_enabled, stock_connection_enabled, shop_depot_stock_id }: {
        stock_id: string;
        name: string;
        local_depot_enabled?: boolean;
        stock_connection_enabled?: boolean;
        shop_depot_stock_id?: string;
      }) => ({
        id: stock_id,
        name,
        ...(local_depot_enabled === true && { localDepotEnabled: true }),
        ...(stock_connection_enabled === true && { stockConnectionEnabled: true }),
        ...(typeof shop_depot_stock_id === "string" && { shopDepotStockId: shop_depot_stock_id }),
      }),
    ),
  };
}

export function usePortalStockRegistry(
  customer: string,
  uid: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["portal-stock-access", customer, uid],
    queryFn: fetchPortalStocks,
    enabled: Boolean(uid && enabled),
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function PortalStockProvider({
  uid,
  customer,
  enabled,
  allowConsolidated = false,
  children,
}: {
  uid: string;
  customer: string;
  enabled: boolean;
  allowConsolidated?: boolean;
  children: ReactNode;
}) {
  const preference = `dute.portal.estoque.${JSON.stringify([customer, uid])}`;
  const [preferred, setPreferred] = useState(() => {
    try {
      return sessionStorage.getItem(preference);
    } catch {
      return null;
    }
  });
  const query = usePortalStockRegistry(customer, uid, enabled);
  const stocks = enabled && !query.error ? (query.data?.stocks ?? []) : [];
  const canConsolidate = allowConsolidated && stocks.length > 1;
  const consolidated = canConsolidate && (preferred === null || preferred === CONSOLIDATED_STOCK);
  const stock = consolidated ? null :
    stocks.find((item) => item.id === preferred) ??
    stocks.find((item) => item.id === "store") ??
    stocks[0] ??
    null;
  function select(id: string) {
    if (!(canConsolidate && id === CONSOLIDATED_STOCK) && !stocks.some((item) => item.id === id)) return;
    setPreferred(id);
    try {
      sessionStorage.setItem(preference, id);
    } catch {
      /* Mantém a seleção na aba. */
    }
  }
  const accessKey = JSON.stringify([
    uid,
    customer,
    stocks.map((s) => s.id).sort(),
  ]);
  return (
    <StockContext.Provider
      value={{
        stocks,
        stock,
        enabled,
        consolidated,
        canConsolidate,
        managed: query.data?.managed ?? false,
        loading: Boolean(enabled && uid && query.isPending),
        error: query.error,
        accessKey,
        select,
        retry: () => {
          void query.refetch();
        },
      }}
    >
      {children}
    </StockContext.Provider>
  );
}
