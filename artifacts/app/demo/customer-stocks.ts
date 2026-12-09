import { useQuery } from "@tanstack/react-query";
import { CUSTOMER, DEMO_STOCKS } from "./data";

// A consulta de SKUs usa a /api paginada que o navegador da demo já atende.
export { decideReplenishment, setLocalDepotPolicy, stockItemsUrl, useStockSkus } from "../src/lib/wms/customer-stocks";

export function useCustomerStocks(customerCode: string, enabled = true) {
  return useQuery({
    queryKey: ["customer-stocks", customerCode],
    queryFn: () => ({ stocks: customerCode === CUSTOMER ? DEMO_STOCKS : [] }),
    enabled: Boolean(customerCode && enabled),
  });
}
