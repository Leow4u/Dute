import { CABECALHO_DO_CLIENTE } from "@/lib/active-customer";
import { fetchJson } from "@/pages/client/shared";

export type LocalDepotItem = {
  sku_code: string;
  client_item_code?: string | null;
  product_name: string;
  photo_url?: string | null;
  detail?: string | null;
  size?: string | null;
  color?: string | null;
  central_available: number | null;
  local_on_hand: number;
  awaiting_qty: number;
  in_transit_qty: number;
  minimum_stock: number | null;
  target_stock: number | null;
  shop_minimum_stock: number | null;
  shop_target_stock: number | null;
};
export type DepotQuantity = { sku_code: string; quantity: number };
export type DepotLine = DepotQuantity &
  Partial<
    Pick<
      LocalDepotItem,
      | "product_name"
      | "client_item_code"
      | "photo_url"
      | "detail"
      | "color"
      | "size"
    >
  >;
export type LocalReplenishment = {
  id: string;
  request_number?: string;
  source: "manual" | "suggested";
  status:
    "pending" | "approved" | "rejected" | "cancelled" | "shipped" | "received";
  order_number?: string | null;
  order_id?: string | null;
  pick_task_id?: string | null;
  receipt_id?: string | null;
  items: DepotLine[];
  created_at: string;
};
export type DepotIssue = { id: string; items: DepotLine[]; created_at: string };
export type LocalDepot = {
  enabled: boolean;
  can_operate: boolean;
  can_manage_connections?: boolean;
  has_shop_mirror: boolean;
  shop_stock_id?: string;
  stock_id: string;
  stock_name: string;
  items: LocalDepotItem[];
  replenishments: LocalReplenishment[];
  issues: DepotIssue[];
  receipts: Array<{
    id: string;
    order_number?: string;
    status: string;
    boxes_count: number;
    checked_count: number;
    arrived_count: number;
    shipped_at: string;
  }>;
};
export type LocalShopBalances = {
  status: "current" | "unavailable" | "not_configured" | "refreshing";
  last_read_at: string | null;
  items: Array<{ sku_code: string; quantity: number }>;
};

export const localDepotKey = (customerCode: string, stockId: string) =>
  ["local-depot", customerCode, stockId] as const;

function readLocal<T>(path: string, customerCode: string, stockId: string) {
  return fetchJson<T>(path, {
    method: "GET",
    headers: { [CABECALHO_DO_CLIENTE]: customerCode, "x-stock-id": stockId },
  });
}

export const getLocalDepot = (customerCode: string, stockId: string) =>
  readLocal<LocalDepot>("/api/client/local-depot", customerCode, stockId);
export const getLocalShopBalances = (customerCode: string, stockId: string) =>
  readLocal<LocalShopBalances>(
    "/api/client/local-shop-balances",
    customerCode,
    stockId,
  );

function writeLocal<T>(
  path: string,
  customerCode: string,
  stockId: string,
  items: DepotQuantity[],
  key: string,
  source?: LocalReplenishment["source"],
) {
  return fetchJson<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      customer_code: customerCode,
      stock_id: stockId,
      items,
      idempotency_key: key,
      ...(source ? { source } : {}),
    }),
  });
}
export const createLocalReplenishment = (
  customer: string,
  stock: string,
  source: LocalReplenishment["source"],
  items: DepotQuantity[],
  key: string,
) =>
  writeLocal<{ id: string; request_number?: string; status: string }>(
    "/api/client/local-replenishments",
    customer,
    stock,
    items,
    key,
    source,
  );
export const issueLocalStock = (
  customer: string,
  stock: string,
  items: DepotQuantity[],
  key: string,
) =>
  writeLocal<{ id: string; status: string }>(
    "/api/client/local-issues",
    customer,
    stock,
    items,
    key,
  );

function gap(available: number, minimum: number | null, target: number | null) {
  if (
    minimum == null ||
    target == null ||
    target < minimum ||
    available >= minimum
  )
    return 0;
  return Math.max(0, target - available);
}

export function suggestedReplenishment(item: LocalDepotItem) {
  return gap(
    item.local_on_hand + item.awaiting_qty + item.in_transit_qty,
    item.minimum_stock,
    item.target_stock,
  );
}

export function shopQuantities(snapshot?: LocalShopBalances) {
  return new Map(
    (snapshot?.items ?? []).map((row) => [row.sku_code, row.quantity]),
  );
}

export function quantityInShop(
  item: LocalDepotItem,
  quantities: ReadonlyMap<string, number>,
) {
  const qty =
    (item.client_item_code
      ? quantities.get(item.client_item_code)
      : undefined) ?? quantities.get(item.sku_code);
  return typeof qty === "number" && Number.isFinite(qty) ? qty : null;
}

export function issuedSinceSnapshot(
  issues: DepotIssue[],
  lastRead: string | null | undefined,
) {
  const sent = new Map<string, number>();
  const since = Date.parse(lastRead ?? "");
  if (!Number.isFinite(since)) return sent;
  for (const issue of issues) {
    const at = Date.parse(issue.created_at);
    if (!Number.isFinite(at) || at < since) continue;
    for (const line of issue.items)
      sent.set(line.sku_code, (sent.get(line.sku_code) ?? 0) + line.quantity);
  }
  return sent;
}

export function suggestedIssue(
  item: LocalDepotItem,
  shopQty: number | null,
  alreadySent: number,
) {
  if (shopQty == null) return 0;
  return Math.min(
    item.local_on_hand,
    gap(shopQty + alreadySent, item.shop_minimum_stock, item.shop_target_stock),
  );
}
