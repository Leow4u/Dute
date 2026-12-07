import { useMemo } from "react";

import { CLIENTE_DO_WMS, clienteDoEstoque, clienteDoNucleo } from "@/lib/agente/cliente";
import { abreAgenteDoNucleo } from "@/lib/agente/navegacao";
import { useAppUser } from "@/lib/auth";
import { usePortalStock } from "./stock-context";

/** Início e chat compartilham o histórico e a mesma chave de cache por estoque. */
export function useAgenteDoPortal() {
  const { user } = useAppUser();
  const { managed, loading, error, stock, accessKey } = usePortalStock();
  const stockId = stock?.id;
  const customer = user?.publicMetadata.customer_code?.trim();
  const role = user?.publicMetadata.role;
  return useMemo(() => {
    if (loading || error) return null;
    if (managed) return stockId && accessKey ? clienteDoEstoque(stockId, accessKey) : null;
    return customer && abreAgenteDoNucleo(role) ? clienteDoNucleo("wms", customer) : CLIENTE_DO_WMS;
  }, [managed, loading, error, stockId, accessKey, customer, role]);
}
