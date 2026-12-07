import { Link, useSearch } from "wouter";

import { Button } from "@/components/ui/button";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { ROTA_DA_ABERTURA } from "@/lib/opening-inventory";
import { ORIGINAL_STOCK_ID, stockFromSearch, stockHref } from "@/lib/wms/stock-scope";
import { useOpeningInventorySession } from "./opening-inventory-status";

export function CatalogIntakeActions() {
  const { code, isLoading, falhou } = useActiveCustomer();
  const stockId = stockFromSearch(useSearch(), code) || ORIGINAL_STOCK_ID;
  const session = useOpeningInventorySession();
  if (!code || isLoading || falhou) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild><Link href={stockHref("/wms/receber", code, stockId)}>Receber produto</Link></Button>
      {stockId === ORIGINAL_STOCK_ID && session.data && session.data.status !== "completed" ? (
        <Button asChild variant="outline"><Link href={stockHref(ROTA_DA_ABERTURA, code, stockId)}>Contagem de abertura</Link></Button>
      ) : null}
    </div>
  );
}
