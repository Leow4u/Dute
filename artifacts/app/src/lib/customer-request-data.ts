export type CustomerRequest = {
  id: string;
  request_number?: string | null;
  customer_code?: string;
  stock_id?: string | null;
  stock_name?: string | null;
  type?: string;
  priority?: string;
  title?: string;
  description?: string;
  status?: string;
  stock_reservation_status?: string | null;
  quantity?: number | string | null;
  qty?: number | string | null;
  qtd_solic?: number | string | null;
  expected_qty?: number | string | null;
  total_units?: number | string | null;
  quantity_total?: number | string | null;
  item_count?: number | string | null;
  sku_code?: string | null;
  cod_sku?: string | null;
  client_item_code?: string | null;
  product_code?: string | null;
  product_name?: string | null;
  location_id?: string | null;
  location?: string | null;
  items?: CustomerRequestItem[];
  created_entities?: CreatedEntities | null;
  order_id?: string | null;
  inbound_id?: string | null;
  pick_task_id?: string | null;
  /** A edição do evento cujo envio criou a solicitação (eventos, parte 6); ver requestTitle. */
  event_edition_id?: string | null;
  /** Timestamp do Firestore como veio da lista; ver parseRequestDate. */
  created_at?: unknown;
  /** O "Para quando" que o cliente pediu no portal (ISO); ver textoDoParaQuando. */
  due_at?: unknown;
  requested_by?: {
    name?: string;
    email?: string;
  };
  decision_reason?: string | null;
  /** Motivo de quem cancelou: o aviso de envio pelo portal ou o pedido pela Dutelog. */
  cancel_reason?: string | null;
  /** "dutelog" no pedido que a coordenação cancelou (pergunta 59). */
  cancel_origin?: string | null;
  operational_status?: string | null;
  fulfillment_status?: string | null;
  decided_at?: unknown;
  decided_by?: {
    name?: string;
    email?: string;
  } | null;
};

export type StockBalance = {
  id?: string | number | null;
  _docId?: string | null;
  customer_code?: string | null;
  stock_id?: string | null;
  sku_code?: string | null;
  cod_sku?: string | null;
  client_item_code?: string | null;
  cod_cliente?: string | null;
  product_name?: string | null;
  location_id?: string | null;
  location?: string | null;
  qty_available?: number | string | null;
  available_pieces?: number | string | null;
  qty_on_hand?: number | string | null;
  qty_reserved?: number | string | null;
  status?: string | null;
};

export type CustomerRequestItem =
  | string
  | {
      id?: string | number | null;
      sku?: string | null;
      sku_code?: string | null;
      cod_sku?: string | null;
      client_item_code?: string | null;
      cod_cliente?: string | null;
      product_code?: string | null;
      product_name?: string | null;
      product?: string | null;
      name?: string | null;
      description?: string | null;
      size?: string | null;
      quantity?: number | string | null;
      qty?: number | string | null;
      requested_qty?: number | string | null;
      requested_quantity?: number | string | null;
      expected_qty?: number | string | null;
      qty_expected?: number | string | null;
      qtd?: number | string | null;
      location_id?: string | null;
      location?: string | null;
      endereco?: string | null;
      unit?: string | null;
      unidade?: string | null;
    };

export type CreatedEntities = {
  order_id?: string | null;
  inbound_id?: string | null;
  pick_task_id?: string | null;
};

export function coerceNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;

  const raw = value.trim();
  if (!raw) return undefined;

  const normalized =
    raw.includes(",") && raw.includes(".")
      ? raw.lastIndexOf(",") > raw.lastIndexOf(".")
        ? raw.replace(/\./g, "").replace(",", ".")
        : raw.replace(/,/g, "")
      : raw.replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function getRequestItems(request: CustomerRequest) {
  return Array.isArray(request.items) ? request.items : [];
}

export function getItemQuantity(item: CustomerRequestItem) {
  if (typeof item === "string") return undefined;
  return coerceNumber(
    item.quantity ??
      item.qty ??
      item.requested_qty ??
      item.requested_quantity ??
      item.expected_qty ??
      item.qty_expected ??
      item.qtd,
  );
}

function getExplicitQuantityTotal(request: CustomerRequest) {
  return coerceNumber(request.quantity_total);
}

export function getQuantityTotal(request: CustomerRequest) {
  const explicitTotal = getExplicitQuantityTotal(request);
  if (explicitTotal !== undefined) return explicitTotal;

  const itemTotal = getRequestItems(request).reduce((sum, item) => {
    return sum + (getItemQuantity(item) ?? 0);
  }, 0);
  if (itemTotal > 0) return itemTotal;

  return coerceNumber(request.quantity);
}

export function parseRequestDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  if (typeof value === "object") {
    const record = value as {
      toDate?: () => Date;
      seconds?: unknown;
      _seconds?: unknown;
    };
    if (typeof record.toDate === "function") return record.toDate();
    const seconds = Number(record.seconds ?? record._seconds);
    if (Number.isFinite(seconds)) return new Date(seconds * 1000);
  }
  return undefined;
}
