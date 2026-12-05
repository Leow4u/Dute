import { customerRows, recordCustomerCode, LEGACY_CUSTOMER_CODE } from "@/lib/active-customer";

/** Documentos anteriores aos estoques por cliente pertencem ao estoque original. */
export const ORIGINAL_STOCK_ID = "store";

export function recordStockId(row?: { stock_id?: unknown } | null): string {
  return String(row?.stock_id ?? "").trim() || ORIGINAL_STOCK_ID;
}

export function stockDisplayName(row: {
  stock_id?: unknown;
  stock_name?: unknown;
  customer_code?: unknown;
}): string {
  const name = String(row.stock_name ?? "").trim();
  if (name) return name;
  const id = recordStockId(row);
  if (id !== ORIGINAL_STOCK_ID) return id;
  return recordCustomerCode(row) === LEGACY_CUSTOMER_CODE ? "STORE" : "Estoque principal";
}

export function stockFromSearch(search: string, customerCode: string): string {
  const params = new URLSearchParams(search);
  return params.get("customer_code") === customerCode ? params.get("stock_id") || "" : "";
}

export function rowsInStock<T extends { customer_code?: unknown; stock_id?: unknown }>(
  rows: T[] | undefined,
  customerCode: string,
  stockId: string,
): T[] {
  return customerRows(rows, customerCode).filter((row) => recordStockId(row) === stockId);
}

/** Conserva a prateleira, rua ou rodada da rota ao navegar dentro do estoque. */
export function stockHref(path: string, customerCode: string, stockId: string) {
  const [pathname, search] = path.split("?", 2);
  const params = new URLSearchParams(search);
  params.set("customer_code", customerCode);
  params.set("stock_id", stockId);
  return pathname + "?" + params;
}

/** Uma leitura ao vivo sem stock_id pertence ao estoque original. */
export function mapStockRow<T>(stockId: string, parse: (id: string, row: Record<string, unknown>) => T | null) {
  return (id: string, row: Record<string, unknown>) => recordStockId(row) === stockId ? parse(id, row) : null;
}

export function stockReadKey(key: string, stockId: string) {
  return stockId === ORIGINAL_STOCK_ID ? key : key + ":" + stockId;
}
