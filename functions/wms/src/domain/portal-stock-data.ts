import {
  Timestamp,
  type DocumentData,
  type Firestore,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import { isPortalOrder, portalTrackingRequestId } from "../api/shared/status-do-portal.js";
import { authorizedPortalServices, portalServiceModules } from "./portal-service-orders.js";
import { CATALOG_PRICES } from "./catalog-prices.js";
import {
  DEFAULT_STOCK_ID,
  authorizedStockRegistry,
  listAuthorizedStocks,
  stockIdOf,
  type StockActor,
} from "./customer-stocks.js";

type Row = Record<string, unknown>;
const string = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

function serialized(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialized);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, serialized(entry)]),
    );
  return value;
}

// Lê mais páginas quando outros estoques ocupam a primeira. O limite é aplicado
// depois da autorização, para que os itens mais recentes de outro estoque não
// escondam o catálogo e os pedidos da pessoa.
async function rowsMatching(
  tx: Transaction,
  query: Query,
  accepts: (row: Row) => boolean,
  cap: number,
) {
  const rows: Row[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
  while (rows.length < cap) {
    const page: QuerySnapshot = await tx.get(
      (cursor ? query.startAfter(cursor) : query).limit(Math.min(cap, 250)),
    );
    if (page.empty) break;
    for (const doc of page.docs) {
      const row: Row = { ...doc.data(), id: doc.get("id") ?? doc.id };
      if (accepts(row)) rows.push(row);
      if (rows.length === cap) break;
    }
    if (page.size < Math.min(cap, 250)) break;
    cursor = page.docs.at(-1);
  }
  return rows;
}

function scoped(row: Row, names: ReadonlyMap<string, string>): Row {
  const id = stockIdOf(row);
  return { ...row, stock_id: id, stock_name: names.get(id) };
}

function orderReferences(rows: Row[]) {
  return new Set(
    rows
      .flatMap((row) => [
        row.id,
        row.customer_request_id,
        row.order_id,
        row.request_number,
        row.order_number,
        row.num_pedido,
      ])
      .map(string)
      .filter(Boolean),
  );
}

// Comprovantes antigos podem estar ligados ao pedido pelo texto "PED-..." ou
// pelo id. Só publicamos esses anexos quando a pessoa também recebe o pedido.
export function portalDocumentVisible(
  row: Row,
  names: ReadonlyMap<string, string>,
  refs: ReadonlySet<string>,
) {
  if (
    row.customer_visible !== true ||
    row.archived === true ||
    row.status === "archived"
  )
    return false;
  if (row.stock_id != null && !names.has(stockIdOf(row))) return false;
  const entity = string(row.entity_id);
  const related = [
    row.customer_request_id,
    row.order_id,
    row.request_number,
    row.order_number,
    row.operational_target_number,
  ]
    .map(string)
    .filter(Boolean);
  if (
    entity &&
    (/^(creq_|ord_)/.test(entity) ||
      /^(order|customer_request|pedido)s?$/.test(string(row.entity_type)))
  )
    related.push(entity);
  for (const match of string(row.reference).matchAll(
    /\b(?:(?:PED|ENV|SOL)-\d+|(?:creq_|ord_)[\w-]+)\b/gi,
  ))
    related.push(match[0]);
  if (related.length)
    return related.every(
      (value) => refs.has(value) || refs.has(value.toUpperCase()),
    );
  if (row.stock_id != null) return true;
  if (["contrato", "fatura"].includes(string(row.document_type))) return true;
  return names.has(DEFAULT_STOCK_ID);
}

async function withPrices(
  tx: Transaction,
  db: Firestore,
  customer: string,
  inventory: Row[],
) {
  // O cadastro antigo também usa ids de documento livres. O vínculo sempre foi
  // pelo SKU, e só na falta dele pelo código do cliente. Cada consulta abaixo
  // só usa os códigos de itens que já passaram pela ACL.
  const prices = db
    .collection(CATALOG_PRICES)
    .where("customer_code", "==", customer);
  async function matching(field: "sku_code" | "item_code", values: string[]) {
    const keys = [...new Set(values.filter(Boolean))];
    const result: Row[] = [];
    for (let offset = 0; offset < keys.length; offset += 30) {
      const snapshot = await tx.get(
        prices.where(field, "in", keys.slice(offset, offset + 30)),
      );
      result.push(...snapshot.docs.map((doc) => doc.data()));
    }
    return result;
  }
  const bySku = new Map<string, Row>();
  const stockBySku = new Map(
    inventory.map((row) => [string(row.sku_code), stockIdOf(row)]),
  );
  for (const price of await matching("sku_code", [...stockBySku.keys()])) {
    const key = string(price.sku_code);
    if (price.stock_id == null || stockIdOf(price) === stockBySku.get(key))
      bySku.set(key, price);
  }
  const candidates = inventory.filter(
    (row) => !bySku.has(string(row.sku_code)),
  );
  const byItem = new Map<string, Row>();
  const itemKey = (stock: string, code: string) =>
    JSON.stringify([stock, code]);
  for (const price of await matching(
    "item_code",
    candidates.map((row) => string(row.client_item_code)),
  )) {
    // O estoque legado tem preços sem stock_id. O mesmo código comercial
    // usado em outro estoque só encontra o preço desse outro estoque.
    byItem.set(itemKey(stockIdOf(price), string(price.item_code)), price);
  }
  return inventory.map((item) => {
    const price =
      bySku.get(string(item.sku_code)) ??
      byItem.get(itemKey(stockIdOf(item), string(item.client_item_code)));
    if (!price) return item;
    const unit = Number(price.preco_unit);
    return unit > 0
      ? {
          ...item,
          unit_cost: unit,
          total_cost: unit * Number(item.qty_on_hand ?? 0),
        }
      : { ...item, total_cost: price.total_cost ?? item.total_cost ?? 0 };
  });
}

export async function readPortalNotificationsFor(db: Firestore, actor: StockActor, customer: string) {
  if (actor.role !== "cliente" || actor.customer_code !== customer)
    throw new HttpsError("permission-denied", "Esta consulta é exclusiva do portal do cliente.");
  return db.runTransaction(async (tx) => {
    const modules = await portalServiceModules(tx, db, actor, customer);
    const { stocks, managed } = modules.includes("wms") ? await authorizedStockRegistry(tx, db, actor, customer) : {stocks: [], managed: false};
    const names = new Map(stocks.map(s => [s.stock_id,s.name]));
    const notices: Row[] = [];
    const query = db.collection("client_notifications").where("customer_code","==",customer).orderBy("created_at","desc");
    let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
    while(notices.length < 20) {
      const page: QuerySnapshot = await tx.get((cursor ? query.startAfter(cursor) : query).limit(40));
      if(page.empty) break;
      const isOs = (r: Row) => ["os_agendada", "os_iniciada", "os_concluida"].includes(string(r.modelo));
      const osIds = [...new Set(page.docs.map(doc=>doc.data()).filter(isOs).map(r=>string(r.entidade)).filter(id=>/^\d{5,8}-\d{2}$/.test(id)))];
      const os = modules.includes("operacao") && osIds.length ? await tx.getAll(...osIds.map(id=>db.collection("service_orders").doc(id))) : [];
      const visibleServiceIds = new Set((await authorizedPortalServices(tx,db,actor,customer,modules,os)).map(item=>item.doc.id));
      for(const doc of page.docs) {
        const r=doc.data();
        if(isOs(r) && !visibleServiceIds.has(string(r.entidade))) continue;
        const warehouse = r.modelo === "estoque_disponivel" || r.modelo === "estoque_parado" || r.stock_id != null;
        if(warehouse && (!names.has(stockIdOf(r)) || (managed && r.modelo === "estoque_parado" && r.stock_id == null))) continue;
        const row={...r,id:doc.id};
        notices.push(warehouse ? scoped(row,names) : row);
        if(notices.length === 20) break;
      }
      if(page.size < 40) break;
      cursor=page.docs.at(-1);
    }
    return {notifications:notices.map(serialized)};
  }, { readOnly: true });
}

type PortalStockView =
  | { kind: "overview" | "orders" }
  | { kind: "order_documents"; requestId: string };

function proofsForRequest(documents: Row[], request: Row, orders: Row[]) {
  // A lista associa a última projeção pelo id da solicitação; o número da solicitação
  // prevalece sobre o do acompanhamento. Um documento legado pode citar o número em texto livre.
  const trackings = orders.filter((row) =>
    stockIdOf(row) === stockIdOf(request) && portalTrackingRequestId(row) === request.id,
  );
  const refs = orderReferences([request, ...trackings]);
  const number = (string(request.request_number) || string(trackings.at(-1)?.order_number)).toUpperCase();
  return documents.filter((row) => {
    if (row.document_type !== "comprovante_entrega" ||
        (row.stock_id != null && stockIdOf(row) !== stockIdOf(request))) return false;
    const reference = string(row.reference);
    const targets = [row.entity_id, row.customer_request_id, row.order_id, row.request_number,
      row.order_number, row.operational_target_number, reference];
    return targets.some((target) => refs.has(string(target))) ||
      (Boolean(number) && reference.match(/\b(?:PED|ENV|SOL)-\d+\b/i)?.[0].toUpperCase() === number);
  });
}

export async function readPortalStockDataFor(
  db: Firestore,
  actor: StockActor,
  customer: string,
  requested?: string,
  view: PortalStockView = { kind: "overview" },
) {
  if (actor.role !== "cliente" || actor.customer_code !== customer)
    throw new HttpsError(
      "permission-denied",
      "Esta consulta é exclusiva do portal do cliente.",
    );
  return db.runTransaction(
    async (tx) => {
      const stocks = await listAuthorizedStocks(
        tx,
        db,
        actor,
        customer,
      );
      const names = new Map(
        stocks
          .filter((s) => requested === undefined || s.stock_id === requested)
          .map((s) => [s.stock_id, s.name]),
      );
      if (requested !== undefined && !names.has(requested))
        throw new HttpsError(
          "permission-denied",
          "Você não tem acesso a este estoque.",
        );
      const own = (row: Row) => names.has(stockIdOf(row));
      const customerQuery = (collection: string) =>
        db.collection(collection).where("customer_code", "==", customer);
      async function projections(
        collection: string,
        orderBy: string,
        direction: "asc" | "desc",
        cap: number,
      ) {
        if (!names.size) return [];
        let query = customerQuery(collection).orderBy(orderBy, direction);
        // Sem STORE, a igualdade explícita chega ao Firestore. O STORE aceita
        // também publicações antigas às quais ainda falta o campo stock_id.
        if (names.size === 1 && !names.has(DEFAULT_STOCK_ID))
          query = query.where("stock_id", "==", names.keys().next().value!);
        const rows = await rowsMatching(tx, query, own, cap);
        return rows.map((row) => scoped(row, names));
      }
      const [inventory, orders, requests] = await Promise.all([
        view.kind === "overview" ? projections("client_inventory", "sku_code", "asc", 2000) : [],
        projections("client_order_tracking", "updated_at", "desc", 500),
        projections("client_request_status", "updated_at", "desc", 500),
      ]);
      const serializeRows = (rows: Row[]): Row[] => rows.map((row) => serialized(row) as Row);
      if (view.kind === "orders") {
        const orderRequests = requests.filter(isPortalOrder);
        const requestIds = new Set(orderRequests.map((row) => string(row.id)));
        const tracking = orders.filter((row) => requestIds.has(portalTrackingRequestId(row)));
        return { inventory: [], orders: serializeRows(tracking), requests: serializeRows(orderRequests), documents: [] };
      }
      const selected = view.kind === "order_documents"
        ? requests.find((row) => row.id === view.requestId && isPortalOrder(row))
        : undefined;
      if (view.kind === "order_documents" && !selected) {
        throw new HttpsError("not-found", "Pedido indisponível.");
      }
      const refs = orderReferences([...orders, ...requests]);
      const [priced, documents] = await Promise.all([
        view.kind === "overview" ? withPrices(tx, db, customer, inventory) : [],
        rowsMatching(
          tx,
          customerQuery("client_documents")
            .where("customer_visible", "==", true)
            .orderBy("created_at", "desc"),
          (row) => portalDocumentVisible(row, names, refs),
          500,
        ),
      ]);
      if (selected) {
        return { inventory: [], orders: [], requests: [], documents: serializeRows(proofsForRequest(documents, selected, orders)) };
      }
      return {
        inventory: serializeRows(priced),
        orders: serializeRows(orders),
        requests: serializeRows(requests),
        documents: serializeRows(documents),
      };
    },
    { readOnly: true },
  );
}
