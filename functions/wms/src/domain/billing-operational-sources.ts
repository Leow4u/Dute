import { legacyOperationalFreight } from "../api/shared/order-freight-charge.js";
import { separatelyReviewedFreight, isStoreReplenishment, supplyDestinationState, supplyRoute, supplyRoutes } from "../api/shared/freight-supply.js";
import type {
  DocumentData,
  Firestore,
  Query,
  Transaction,
} from "firebase-admin/firestore";
import {
  competenciaOfInstant,
  type BillingSourceEvidence,
} from "../billing.js";

type Row = DocumentData & { id: string };
type Measured = {
  metrics: Record<string, number>;
  evidence: Record<string, BillingSourceEvidence>;
};
type Observation = {
  time: string;
  id: string;
  quantity: number | null;
  stock: string;
};
type Reference = NonNullable<BillingSourceEvidence["references"]>[number];

const INVENTORY = "inventario_pecas";
const RECEIPT_BOXES = "recebimento_caixas";
const ROUTES = supplyRoutes;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
function normalized(value: unknown) {
  return text(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
function instant(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof value.toDate === "function"
  )
    return value.toDate().toISOString();
  return "";
}
function quantity(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim()))
    return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
const key = (...components: unknown[]) => JSON.stringify(components);
const stockOf = (row: Row) => row.stock_id ?? "store";
const cancelled = (row: Row) =>
  !!(row.cancelled_at || row.canceled_at || row.reversed_at) ||
  /^(cancelad[oa]|cancelled|canceled|estornado|rejeitad[oa]|rejected)$/.test(
    normalized(row.status),
  );
export function billingEvidence(
  source: string,
  description: string,
  records: number,
  unresolved: number,
  references: Reference[] = [],
): BillingSourceEvidence {
  const samples = [...references]
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, 20)
    .map((r) => ({ ...r, id: r.id.slice(0, 180) }));
  return {
    source,
    description,
    record_count: records,
    unresolved_count: unresolved,
    status: unresolved ? (records ? "partial" : "unavailable") : "verified",
    ...(samples.length ? { references: samples } : {}),
  };
}

function confirmedReceiptBoxes(row: Row): number | null {
  if (row.conference_mode == null || row.conference_mode === "per_line")
    return quantity(row.confirmed_box_count);
  if (row.conference_mode !== "per_box") return null;

  // A conclusão por caixa persiste as etiquetas e sua contagem na mesma
  // transação. Um cabeçalho antigo pode conter só uma dessas evidências.
  const count = quantity(row.box_count);
  if (row.box_codes == null) return count !== null && count > 0 ? count : null;
  if (!Array.isArray(row.box_codes) || row.box_codes.length === 0) return null;
  const codes = row.box_codes.map(text);
  if (codes.some(code => !code) || new Set(codes).size !== codes.length)
    return null;
  return row.box_count == null || count === codes.length ? codes.length : null;
}

function supplierReceiptBoxes(period: string, receipts: Row[]): Measured {
  const references: Reference[] = [];
  let total = 0, verified = 0;
  for (const receipt of receipts) {
    if (receipt.status !== "received" || cancelled(receipt) || receipt.billable === false)
      continue;
    // Os dois caminhos que criam chegadas físicas no WMS são o avulso
    // (também usado pela API) e o aviso de envio do portal.
    if (receipt.source && !["wms_unplanned_receipt", "customer_request"].includes(receipt.source))
      continue;
    const date = instant(receipt.received_at);
    const receivedMonth = competenciaOfInstant(date);
    if ((receivedMonth ?? competenciaOfInstant(instant(receipt.created_at))) !== period)
      continue;
    const boxes = receivedMonth ? confirmedReceiptBoxes(receipt) : null;
    if (boxes !== null) {
      total += boxes;
      verified++;
    }
    references.push({
      id: receipt.id, stock_id: stockOf(receipt), quantity: boxes,
      ...(receivedMonth ? { date } : {}),
      ...(text(receipt.invoice_number) ? { invoice_number: text(receipt.invoice_number) } : {}),
      ...(text(receipt.receipt_number) ? { receipt_number: text(receipt.receipt_number) } : {}),
    });
  }
  const unresolved = references.length - verified;
  return {
    metrics: verified || !unresolved ? { [RECEIPT_BOXES]: total } : {},
    evidence: {
      [RECEIPT_BOXES]: billingEvidence(
        "Caixas recebidas de fornecedores",
        "Caixas físicas confirmadas na chegada. Recebimentos sem data ou quantidade confirmada exigem conferência.",
        verified, unresolved, references,
      ),
    },
  };
}

export function inventoryPieces(
  competencia: string,
  rounds: Row[],
  counts: Row[],
  boxEvents: Row[],
): Measured {
  const roundMap = new Map(rounds.map((r) => [r.id, r]));
  const observations = new Map<string, Observation>();
  const groupedBoxes = new Map<
    string,
    { row: Row; quantity: number | null; event: boolean }
  >();
  const missingRounds = new Set<string>();
  const observedRounds = new Set<string>();

  // A última conferência completa da caixa substitui a anterior, inclusive se
  // a caixa ficou vazia e portanto não há linhas de SKU no último lançamento.
  function observe(
    row: Row,
    count: number | null,
    id: string,
    identity: string,
    time: string,
  ) {
    const roundId = text(row.round_id);
    const round = roundMap.get(roundId);
    if (
      roundId &&
      (!round ||
        stockOf(round) !== stockOf(row) ||
        !round.closed_at ||
        round.status !== "closed")
    ) {
      if (competenciaOfInstant(time) === competencia)
        missingRounds.add(roundId);
      return;
    }
    if (
      competenciaOfInstant(round ? instant(round.closed_at) : time) !==
      competencia
    )
      return;
    if (round) observedRounds.add(roundId);
    const group = key(
      stockOf(row),
      roundId || text(row.reference) || competencia,
      identity,
    );
    // Campos podem conter offsets diferentes em registros históricos.
    const previous = observations.get(group);
    if (
      !previous ||
      Date.parse(time) > Date.parse(previous.time) ||
      (time === previous.time && id > previous.id)
    )
      observations.set(group, {
        time,
        id,
        quantity: count,
        stock: stockOf(row),
      });
  }
  for (const event of boxEvents) {
    const p = event.payload;
    if (!p || !text(p.box_recount_id) || !text(p.box_code) || cancelled(event))
      continue;
    groupedBoxes.set(key(stockOf(event), p.box_recount_id), {
      row: {
        ...event,
        box_code: p.box_code,
        round_id: p.round_id,
        reference: p.reference,
      },
      quantity: quantity(p.counted_units),
      event: true,
    });
  }
  for (const row of counts) {
    if (
      cancelled(row) ||
      row.status !== "completed" ||
      row.mode === "opening" ||
      row.opening_inventory_session_id ||
      row.source === "functions_opening_inventory"
    )
      continue;
    const t = instant(row.occurred_at ?? row.created_at);
    if (row.mode === "box") {
      if (!text(row.box_recount_id) || !text(row.box_code)) {
        if (competenciaOfInstant(t) === competencia) missingRounds.add(row.id);
        continue;
      }
      const id = key(stockOf(row), row.box_recount_id);
      const previous = groupedBoxes.get(id);
      if (previous?.event) continue;
      const n = quantity(row.counted_qty);
      const summed =
        n === null || previous?.quantity === null
          ? null
          : n + (previous?.quantity ?? 0);
      groupedBoxes.set(id, { row, quantity: summed, event: false });
    } else if (
      row.mode === "cycle" ||
      row.source === "functions_cycle_count" ||
      (!row.mode && !row.source)
    ) {
      if (!text(row.sku_code) || !text(row.location_id)) {
        if (competenciaOfInstant(t) === competencia) missingRounds.add(row.id);
        continue;
      }
      observe(
        row,
        quantity(row.counted_qty),
        row.id,
        key("sku", row.location_id, row.sku_code),
        t,
      );
    }
  }
  for (const { row, quantity: n } of groupedBoxes.values()) {
    observe(
      row,
      n,
      row.id,
      key("box", row.box_code),
      instant(row.occurred_at ?? row.created_at),
    );
  }
  for (const round of rounds) {
    if (
      round.status === "closed" &&
      competenciaOfInstant(instant(round.closed_at)) === competencia &&
      !observedRounds.has(round.id)
    )
      missingRounds.add(round.id);
  }
  const values = [...observations.values()].flatMap((x) =>
    x.quantity === null ? [] : [x.quantity],
  );
  const unresolved = observations.size - values.length + missingRounds.size;
  const refs = [...observations.values()].map((o) => ({
    id: o.id,
    quantity: o.quantity,
    date: o.time,
    stock_id: o.stock,
  }));
  return {
    metrics:
      values.length || !unresolved
        ? { [INVENTORY]: values.reduce((a, b) => a + b, 0) }
        : {},
    evidence: {
      [INVENTORY]: billingEvidence(
        "Inventário executado",
        "Peças da última conferência por caixa ou SKU e posição em cada inventário. Rodadas formais entram na competência do fechamento.",
        values.length,
        unresolved,
        refs,
      ),
    },
  };
}

export function supplyOrders(
  competencia: string,
  orders: Row[],
  requests: Row[],
  packages: Row[],
  maxSupplyWeightKg?: number,
): Measured {
  const byRequest = new Map<string, Row[]>(),
    weights = new Map<string, number>();
  for (const item of packages) {
    if (!text(item.order_id) || cancelled(item)) continue;
    const kg = Number(item.weight_kg);
    if (Number.isFinite(kg) && kg > 0) {
      const id = key(stockOf(item), item.order_id);
      weights.set(id, (weights.get(id) ?? 0) + kg);
    }
  }
  const candidates: Array<{ request?: Row; orders: Row[] }> = [];
  for (const order of orders) {
    if (text(order.customer_request_id)) {
      const list = byRequest.get(order.customer_request_id) ?? [];
      list.push(order);
      byRequest.set(order.customer_request_id, list);
    } else candidates.push({ orders: [order] });
  }
  const linkedOrders = new Set(
    orders.filter((o) => text(o.customer_request_id)).map((o) => o.id),
  );
  for (const request of requests) {
    const linked = byRequest.get(request.id) ?? [];
    byRequest.delete(request.id);
    // A maioria das gerações grava a referência nos dois lados. O registro
    // antigo que só guarda o order_id na solicitação também conta uma vez.
    const existingId = text(
      request.order_id || request.created_entities?.order_id,
    );
    if (!linked.length && existingId && !linkedOrders.has(existingId)) {
      const legacy = candidates.find(
        (c) => !c.request && c.orders.some((o) => o.id === existingId),
      );
      if (legacy) {
        legacy.request = request;
        continue;
      }
    }
    candidates.push({ request, orders: linked });
  }
  for (const linked of byRequest.values()) candidates.push({ orders: linked });
  const eligible: Record<string, number> = {},
    unresolved: Record<string, number> = {};
  const references: Record<string, Reference[]> = {};
  const remember = (route: string, ref: Reference) =>
    (references[route] ??= []).push(ref);
  let unclassified = 0;
  for (const candidate of candidates) {
    const { request } = candidate;
    if (
      request &&
      (cancelled(request) ||
        ["draft", "rascunho"].includes(normalized(request.status)) ||
        (text(request.type) && request.type !== "retirada"))
    )
      continue;
    const valid = candidate.orders.filter(
      (o) => !cancelled(o) && (!request || stockOf(o) === stockOf(request)),
    );
    if (candidate.orders.length && !valid.length) continue;
    if (valid.some(o => o.source === "furniture_shipment" || o.separatelyReviewedFreight || o.legacyOperationalFreight === "billed")) continue;
    const order = valid[0] ?? request!;
    if (!isStoreReplenishment(order, request)) continue;
    const date = instant(
      request?.created_at ?? order.created_at ?? order.data_solic,
    );
    if (competenciaOfInstant(date) !== competencia) continue;
    const ref = { id: order.id, stock_id: stockOf(order), date, quantity: 1 };
    const state = supplyDestinationState(valid, request);
    const route = supplyRoute([state]);
    if (state && !route) continue;
    if (!route) {
      unclassified++;
      for (const r of ROUTES) remember(r, { ...ref, quantity: null });
      continue;
    }
    if (
      valid.some(o => o.legacyOperationalFreight === "uncertain") ||
      maxSupplyWeightKg !== undefined &&
      valid.some(
        (o) => (weights.get(key(stockOf(o), o.id)) ?? 0) > maxSupplyWeightKg,
      )
    ) {
      unresolved[route] = (unresolved[route] ?? 0) + 1;
      remember(route, { ...ref, quantity: null });
      continue;
    }
    remember(route, ref);
    eligible[route] = (eligible[route] ?? 0) + 1;
  }
  const metrics: Record<string, number> = {},
    evidence: Record<string, BillingSourceEvidence> = {};
  const description =
    "Um lançamento por pedido com serviço e destino identificados, na data da solicitação ou da criação do pedido. Cobranças anteriores de transporte sem discriminação exigem conferência.";
  const limitDescription = maxSupplyWeightKg === undefined
    ? ""
    : ` Pedidos com peso medido acima de ${maxSupplyWeightKg.toLocaleString("pt-BR", { maximumFractionDigits: 20 })} kg exigem conferência.`;
  for (const route of ROUTES) {
    const n = eligible[route] ?? 0;
    if (n || !(unresolved[route] || unclassified)) metrics[route] = n;
    evidence[route] = billingEvidence(
      "Pedidos de abastecimento",
      description + limitDescription,
      n,
      (unresolved[route] ?? 0) + unclassified,
      references[route],
    );
  }
  return { metrics, evidence };
}

export async function readBillingOperationalSources(
  db: Firestore,
  tx: Transaction | undefined,
  customer: string,
  period: string,
  sources: string[],
  maxSupplyWeightKg?: number,
): Promise<Measured> {
  const [year, month] = period.split("-").map(Number);
  // Margem de um dia para strings ISO locais/com offset. A atribuição exata à
  // competência continua a usar America/Sao_Paulo, inclusive na virada do ano.
  const begin = new Date(Date.UTC(year!, month! - 1, 0)),
    end = new Date(Date.UTC(year!, month!, 2));
  const intervals: Array<[Date | string, Date | string]> = [
    [begin, end],
    [begin.toISOString().slice(0, 10), end.toISOString().slice(0, 10)],
  ];
  const base = (name: string) =>
    db.collection(name).where("customer_code", "==", customer);
  async function read(q: Query, fields: string[]): Promise<Row[]> {
    const projection = q.select(...fields);
    const snap = tx ? await tx.get(projection) : await projection.get();
    return snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
  }
  const union = (...groups: Row[][]) => [
    ...new Map(groups.flat().map((row) => [row.id, row])).values(),
  ];
  async function periodRows(q: Query, fields: string[], dates: string[]) {
    const subsets = await Promise.all(
      dates.flatMap((field) =>
        intervals.map(([start, end]) =>
          read(
            q
              .where(field, ">=", start)
              .where(field, "<", end)
              .orderBy(field, "desc"),
            fields,
          ),
        ),
      ),
    );
    return union(...subsets);
  }
  async function related(
    q: Query,
    fields: string[],
    field: string,
    ids: string[],
  ) {
    const unique = [...new Set(ids.filter(Boolean))],
      queries: Array<Promise<Row[]>> = [];
    for (let i = 0; i < unique.length; i += 30)
      queries.push(read(q.where(field, "in", unique.slice(i, i + 30)), fields));
    return union(...(await Promise.all(queries)));
  }
  async function byIds(name: string, fields: string[], ids: string[]) {
    const needed = [...new Set(ids)].filter(
      (id) => id && !id.includes("/") && Buffer.byteLength(id) < 1501,
    );
    const docs: Row[] = [];
    for (let i = 0; i < needed.length; i += 100) {
      const refs = needed
        .slice(i, i + 100)
        .map((id) => db.collection(name).doc(id));
      const mask = { fieldMask: ["customer_code", ...fields] };
      const rows = tx
        ? await tx.getAll(...refs, mask)
        : await db.getAll(...refs, mask);
      for (const doc of rows)
        if (doc.exists && doc.get("customer_code") === customer)
          docs.push({ ...doc.data(), id: doc.id });
    }
    return docs;
  }

  async function readReceiptBoxes() {
    const receipts = await periodRows(base("inbound_receipts"), [
      "stock_id", "source", "status", "conference_mode", "confirmed_box_count",
      "box_count", "box_codes", "billable", "received_at", "created_at",
      "cancelled_at", "canceled_at", "reversed_at", "receipt_number", "invoice_number",
    ], ["received_at", "created_at"]);
    return supplierReceiptBoxes(period, receipts);
  }
  async function readInventory() {
    const roundFields = ["stock_id", "status", "closed_at"];
    const countFields = [
      "stock_id",
      "mode",
      "status",
      "source",
      "round_id",
      "reference",
      "box_recount_id",
      "box_code",
      "sku_code",
      "location_id",
      "counted_qty",
      "occurred_at",
      "created_at",
      "opening_inventory_session_id",
      "reversed_at",
    ];
    const eventFields = [
      "stock_id",
      "occurred_at",
      "payload.box_recount_id",
      "payload.box_code",
      "payload.round_id",
      "payload.reference",
      "payload.counted_units",
    ];
    const events = base("events").where(
      "type",
      "==",
      "inventory.box_recounted",
    );
    const [closed, counts, boxEvents] = await Promise.all([
      periodRows(base("count_rounds"), roundFields, ["closed_at"]),
      periodRows(base("cycle_counts"), countFields, [
        "occurred_at",
        "created_at",
      ]),
      periodRows(events, eventFields, ["occurred_at"]),
    ]);
    const measured = closed
      .filter((r) => competenciaOfInstant(instant(r.closed_at)) === period)
      .map((r) => r.id);
    const match = new Set(closed.map((r) => r.id));
    const ids = [
      ...counts.map((c) => text(c.round_id)),
      ...boxEvents.map((e) => text(e.payload?.round_id)),
    ].filter((id) => !match.has(id));
    const [otherRounds, roundRows, roundEvents] = await Promise.all([
      byIds("count_rounds", roundFields, ids),
      related(base("cycle_counts"), countFields, "round_id", measured),
      related(events, eventFields, "payload.round_id", measured),
    ]);
    return inventoryPieces(
      period,
      union(closed, otherRounds),
      union(counts, roundRows),
      union(boxEvents, roundEvents),
    );
  }
  async function readOrders() {
    const orderFields = [
      "stock_id",
      "status",
      "source",
      "canal",
      "channel",
      "event_edition_id",
      "order_purpose",
      "title",
      "customer_request_id",
      "destination_state",
      "destination_address.state",
      "entrega.uf",
      "destination",
      "destino",
      "entrega.destino",
      "entrega.demanda",
      "created_at",
      "data_solic",
      "cancelled_at",
    ];
    const requestFields = [
      "stock_id",
      "status",
      "type",
      "created_at",
      "created_entities.order_id",
      "order_id",
      "channel",
      "event_edition_id",
      "order_purpose",
      "title",
      "description",
      "local_replenishment",
      "destination_state",
      "destination_address.state",
      "entrega.uf",
      "destination",
      "cancelled_at",
    ];
    const [createdOrders, createdRequests] = await Promise.all([
      periodRows(base("orders"), orderFields, ["created_at", "data_solic"]),
      periodRows(base("customer_requests"), requestFields, ["created_at"]),
    ]);
    const existingRequests = new Set(createdRequests.map((r) => r.id)),
      existingOrders = new Set(createdOrders.map((o) => o.id));
    const [olderRequests, linkedOrders, olderOrders] = await Promise.all([
      byIds(
        "customer_requests",
        requestFields,
        createdOrders
          .map((o) => text(o.customer_request_id))
          .filter((id) => !existingRequests.has(id)),
      ),
      related(
        base("orders"),
        orderFields,
        "customer_request_id",
        createdRequests.map((r) => r.id),
      ),
      byIds(
        "orders",
        orderFields,
        createdRequests
          .map((r) => text(r.created_entities?.order_id || r.order_id))
          .filter((id) => !existingOrders.has(id)),
      ),
    ]);
    const orders = union(createdOrders, linkedOrders, olderOrders),
      requests = union(createdRequests, olderRequests);

    const reqById = new Map(requests.map((r) => [r.id, r]));
    const reqByOrder = new Map(requests.map(r => [text(r.order_id || r.created_entities?.order_id), r]));
    const relevant = orders
      .filter(
        (o) =>
          isStoreReplenishment(o, reqById.get(text(o.customer_request_id)) ?? reqByOrder.get(o.id)) &&
          !cancelled(o),
      )
      .map((o) => o.id);
    const decisions = await byIds("order_freight_finance",
      ["order_id","stock_id","billing_basis","review_status","reviewed_at","coverage_checked","customer_charge_cents"],
      orders.map(o=>o.id));
    const byOrder = new Map(decisions.map(row=>[row.id,row]));
    // A decisão autorizada antes da contratação de uma tarifa não muda de origem.
    for(const order of orders) order.separatelyReviewedFreight =
      separatelyReviewedFreight(byOrder.get(order.id), order.id, customer, stockOf(order));
    const candidates = orders.filter(o => o.entrega?.demanda && !o.separatelyReviewedFreight);
    for(let i=0;i<candidates.length;i+=20){
      await Promise.all(candidates.slice(i,i+20).map(async o => {
        o.legacyOperationalFreight = await legacyOperationalFreight(tx,db,o.id,{...o,customer_code:customer});
      }));
    }
    if (maxSupplyWeightKg === undefined) return supplyOrders(period, orders, requests, []);
    const packs = await related(
      base("packages"),
      ["stock_id", "order_id", "weight_kg", "status", "cancelled_at"],
      "order_id",
      relevant,
    );
    return supplyOrders(period, orders, requests, packs, maxSupplyWeightKg);
  }
  const measured = await Promise.all([
    sources.includes(RECEIPT_BOXES) ? readReceiptBoxes() : undefined,
    sources.includes(INVENTORY) ? readInventory() : undefined,
    ROUTES.some((r) => sources.includes(r)) ? readOrders() : undefined,
  ]);
  const metrics: Record<string, number> = {},
    evidence: Record<string, BillingSourceEvidence> = {};
  for (const entry of measured)
    if (entry)
      for (const source of sources) {
        if (entry.evidence[source]) evidence[source] = entry.evidence[source]!;
        if (entry.metrics[source] !== undefined)
          metrics[source] = entry.metrics[source]!;
      }
  return { metrics, evidence };
}
