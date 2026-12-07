import { FieldPath, Filter, Timestamp, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { recordOwner } from "./customer-scope.js";
import { DEFAULT_STOCK_ID } from "./customer-stocks.js";
import { eventPeriodsEnabled } from "./event-periods.js";

type Row = Record<string, unknown>;

// A fila e o detalhe dos itens leem estes campos. Notas fiscais, fotos
// e valores de frete seguem nas consultas próprias de cada tela.
const requestFields = [
  "id", "request_number", "customer_code", "stock_id", "stock_name", "type", "priority", "title", "description",
  "status", "stock_reservation_status", "quantity", "qty", "qtd_solic", "expected_qty", "total_units",
  "quantity_total", "item_count", "sku_code", "cod_sku", "client_item_code", "product_code", "product_name",
  "location_id", "location", "items", "created_entities.order_id", "created_entities.inbound_id",
  "created_entities.pick_task_id", "order_id", "inbound_id", "pick_task_id", "event_edition_id", "created_at",
  "due_at", "requested_by.name", "requested_by.email", "decision_reason", "cancel_reason", "cancel_origin",
  "operational_status", "fulfillment_status", "decided_at", "decided_by.name", "decided_by.email", "archived",
];
const itemFields = [
  "id", "sku", "sku_code", "cod_sku", "client_item_code", "cod_cliente", "product_code", "product_name",
  "product", "name", "description", "size", "quantity", "qty", "requested_qty", "requested_quantity",
  "expected_qty", "qty_expected", "qtd", "location_id", "location", "endereco", "unit", "unidade",
];
const balanceFields = [
  "id", "customer_code", "stock_id", "sku_code", "cod_sku", "client_item_code", "cod_cliente",
  "location_id", "location", "qty_available", "available_pieces", "qty_on_hand", "qty_reserved",
];
const pendingStatuses = new Set([
  "open", "aberta", "aberto", "submitted", "enviada", "enviado", "pending", "pendente", "em-analise", "em analise",
]);

function normalize(value: unknown) {
  return String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

function scopedStock(row: Row) {
  return JSON.stringify([recordOwner(row), String(row.stock_id ?? "").trim() || DEFAULT_STOCK_ID]);
}

function firstCode(...values: unknown[]) {
  return String(values.find(value => value != null && String(value).trim()) ?? "");
}

function positiveQuantity(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  if (typeof value !== "string") return false;
  const raw = value.trim();
  const normalized = raw.lastIndexOf(",") > raw.lastIndexOf(".")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw.replace(/,/g, "");
  const number = Number(normalized);
  return Number.isFinite(number) && number > 0;
}

type Codes = { sku: string; item: string; quantity: unknown };

function codesToCheck(request: Row): Codes[] {
  const pending = pendingStatuses.has(normalize(request.status || "open"));
  const outbound = /retirada|saida|outbound|ajuste/.test(normalize(request.type));
  const periodReservation = request.event_edition_id && eventPeriodsEnabled();
  if (!pending || !outbound || request.stock_reservation_status === "reserved" || periodReservation) return [];
  const items: Row[] = Array.isArray(request.items) ? request.items : [];
  const lines = items.length ? items.map(line => ({
    sku: firstCode(line?.sku_code, line?.sku, line?.cod_sku),
    item: firstCode(line?.client_item_code, line?.cod_cliente, line?.product_code),
    quantity: line?.quantity ?? line?.qty ?? line?.requested_qty ?? line?.requested_quantity ?? line?.expected_qty ?? line?.qty_expected ?? line?.qtd,
  })) : [{
    sku: firstCode(request.sku_code, request.cod_sku),
    item: firstCode(request.client_item_code, request.product_code),
    quantity: request.quantity ?? request.qty ?? request.qtd_solic ?? request.expected_qty ?? request.total_units,
  }];
  return lines.every(line => (line.sku || line.item) && positiveQuantity(line.quantity)) ? lines : [];
}

function withDocumentId(snapshot: QueryDocumentSnapshot): Row {
  const row = snapshot.data();
  const numeric = Number(snapshot.id);
  return { ...row, id: row.id ?? (Number.isFinite(numeric) ? numeric : snapshot.id), _docId: snapshot.id };
}

function approvalRequest(snapshot: QueryDocumentSnapshot) {
  const row = withDocumentId(snapshot);
  if (row.archived === true || row.status === "archived") return [];
  delete row.archived;
  for (const field of ["created_at", "decided_at", "due_at"]) {
    const value = row[field];
    if (value instanceof Timestamp) row[field] = value.toDate().toISOString();
  }
  if (Array.isArray(row.items)) {
    row.items = row.items.map(item => item && typeof item === "object"
      ? Object.fromEntries(itemFields.filter(field => Object.hasOwn(item, field)).map(field => [field, item[field]]))
      : item);
  }
  return [row];
}

/** Mesma janela da fila de Pedidos, com os saldos das saídas que ainda precisam de conferência. */
export async function readOrderApprovalQueue(db: Firestore) {
  const page = await db.collection("customer_requests").orderBy("created_at", "desc")
    .orderBy(FieldPath.documentId(), "desc").limit(200).select(...requestFields).get();
  const items = page.docs.flatMap(approvalRequest);

  // Clientes e estoques podem usar o mesmo código. Cada posição só volta se um
  // pedido daquele cliente e estoque realmente pediu o SKU ou código do cliente.
  const skuScopes = new Map<string, Set<string>>();
  const itemScopes = new Map<string, Set<string>>();
  for (const request of items) {
    const scope = scopedStock(request);
    for (const { sku, item } of codesToCheck(request)) {
      for (const [code, scopes] of [[sku, skuScopes], [item, itemScopes]] as const) {
        if (!code) continue;
        if (!scopes.has(code)) scopes.set(code, new Set());
        scopes.get(code)!.add(scope);
      }
    }
  }

  const fields = [["sku_code", skuScopes], ["cod_sku", skuScopes], ["client_item_code", itemScopes], ["cod_cliente", itemScopes]] as const;
  const comparisons: Filter[] = [];
  for (const [field, scopes] of fields) {
    for (const code of scopes.keys()) {
      comparisons.push(Filter.where(field, "==", code));
      const numeric = Number(code);
      if (Number.isFinite(numeric) && String(numeric) === code) comparisons.push(Filter.where(field, "==", numeric));
    }
  }
  const queries = [];
  const ref = db.collection("stock_balances").select(...balanceFields, "archived", "status");
  // Até 30 comparações por disjunção, todas cobertas pelos índices de campo simples.
  for (let i = 0; i < comparisons.length; i += 30) {
    queries.push(ref.where(Filter.or(...comparisons.slice(i, i + 30))));
  }
  const balances = new Map<string, Row>();
  for (let i = 0; i < queries.length; i += 8) {
    const pages = await Promise.all(queries.slice(i, i + 8).map(query => query.get()));
    for (const page of pages) {
      for (const doc of page.docs) {
        const row = withDocumentId(doc);
        if (row.archived === true || row.status === "archived") continue;
        const scope = scopedStock(row);
        if (!fields.some(([field, scopes]) => row[field] != null && scopes.get(String(row[field]))?.has(scope))) continue;
        delete row.archived;
        delete row.status;
        balances.set(doc.id, row);
      }
    }
  }
  return { items, approval_balances: [...balances.values()] };
}
