import type {
  DocumentData,
  DocumentReference,
  DocumentSnapshot,
  Query,
  QuerySnapshot,
  Firestore,
  Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { BRAZIL_STATES, explicitDestinationStates, isOrderPurpose } from "./order-destination.js";
import { billingLineForMonth, billingTermsForMonth } from "./supply-activation.js";

export const supplyRoutes = ["abastecimento_sp", "abastecimento_rj"] as const;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const normalized = (v: unknown) =>
  text(v).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function supplyRoute(values: unknown[]) {
  const places = values.map(normalized);
  const sp = places.some((v) => /\b(sp|sao paulo)\b/.test(v));
  const rj = places.some((v) => /\b(rj|rio de janeiro)\b/.test(v));
  return sp === rj ? null : sp ? supplyRoutes[0] : supplyRoutes[1];
}

/** A UF expressa tem prioridade. O legado que só nomeava uma loja ou cidade admite o nome inteiro. */
export function supplyDestinationState(orders: readonly DocumentData[], request?: DocumentData): string | null {
  const sources = request ? [request, ...orders] : orders;
  const stated = sources.flatMap(row => [row.destination_state, row.destination_address?.state, row.entrega?.uf]).map(text).filter(Boolean);
  if (stated.length) {
    const states = new Set(stated.map(value => value.toUpperCase()));
    return states.size === 1 ? BRAZIL_STATES.find(uf => states.has(uf)) ?? null : null;
  }
  const addresses = sources.flatMap(row => [row.destination, row.destino, row.entrega?.destino]).map(text).filter(Boolean);
  const explicit = new Set(addresses.flatMap(explicitDestinationStates));
  if (explicit.size) return explicit.size === 1 ? [...explicit][0]! : null;
  if (sources.some(row => isOrderPurpose(row.order_purpose))) return null;
  const names = addresses.map(normalized).filter(value =>
    /^(?:(?:loja|agencia|filial|unidade)(?:\s+d[eo])?\s*(?:[-·:]\s*)?)?(sao paulo|rio de janeiro)$/.test(value));
  const legacy = supplyRoute(names);
  return legacy === "abastecimento_sp" ? "SP" : legacy === "abastecimento_rj" ? "RJ" : null;
}

export function isStoreReplenishment(
  order: DocumentData,
  request?: DocumentData,
) {
  const channels = [
    order.order_purpose,
    request?.order_purpose,
    order.source,
    order.canal,
    order.channel,
    request?.channel,
  ].map(normalized);
  if (
    order.event_edition_id ||
    request?.event_edition_id ||
    channels.some((v) =>
      /e[ -]?commerce|online|marketplace|bling|shopify/.test(v),
    )
  )
    return false;
  const purposes = [order.order_purpose, request?.order_purpose]
    .map(normalized)
    .filter(Boolean);
  if (purposes.length)
    return purposes.every((p) => p === "store_replenishment");
  const destination = text(request?.destination);
  return (
    (!!destination &&
      text(request?.description).split(" | ")[0] ===
        `Pedido montado no estoque para ${destination}`) ||
    request?.local_replenishment === true ||
    [request?.title, order.title, order.canal]
      .map(normalized)
      .some((v) =>
        /^(abastecimento\b|reposicao (?:da |de |para a )?loja\b)/.test(v),
      )
  );
}

const monthFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
});
export function freightMonth(value: unknown): string | null {
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}(?:$|[ T](?!.*(?:Z|[+-]\d\d:?\d\d)$))/.test(value)
  )
    return value.slice(0, 7);
  const date =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : value &&
            typeof value === "object" &&
            "toDate" in value &&
            typeof value.toDate === "function"
          ? value.toDate()
          : null;
  return date instanceof Date && Number.isFinite(date.getTime())
    ? monthFormatter.format(date)
    : null;
}

/** The WMS owns this transport when its supply service applies. Route/weight exceptions remain under its monthly review. */
export function separatelyReviewedFreight(
  decision: DocumentData | undefined,
  id: string,
  customer: string,
  stock: string,
): boolean {
  return (
    !!decision &&
    decision.coverage_checked === true &&
    !!decision.reviewed_at &&
    decision.review_status === "approved" &&
    decision.billing_basis === "separate" &&
    decision.order_id === id &&
    decision.customer_code === customer &&
    decision.stock_id === stock &&
    Number.isSafeInteger(decision.customer_charge_cents) &&
    decision.customer_charge_cents >= 0
  );
}

/** Reuses only price/period reads at the same transaction snapshot, including concurrent reads. */
export function freightPriceReads(tx: Transaction) {
  const docs = new Map<string, Promise<DocumentSnapshot>>();
  const queries: { query: Query; result: Promise<QuerySnapshot> }[] = [];
  return {
    doc(ref: DocumentReference) {
      const existing = docs.get(ref.path);
      if (existing) return existing;
      const result = tx.get(ref);
      docs.set(ref.path, result);
      return result;
    },
    query(query: Query) {
      const existing = queries.find((entry) => entry.query.isEqual(query));
      if (existing) return existing.result;
      const result = tx.get(query);
      queries.push({ query, result });
      return result;
    },
  };
}

/** Resolve as linhas de rota da competência tanto para cobertura quanto para cotação. */
export async function supplyTariffRows(
  reads: ReturnType<typeof freightPriceReads>,
  db: Firestore,
  customer: string,
  legacyCustomer: string,
  month: string | null,
  routes: readonly string[],
  hasInvoiceSnapshot = false,
) {
  const config = (
    await reads.doc(
      db
        .collection("billing_config")
        .doc("customer_" + encodeURIComponent(customer)),
    )
  ).data();
  if (config && config.customer_code !== customer)
    throw new HttpsError(
      "failed-precondition",
      "A configuração de cobrança não pertence ao pedido.",
    );
  const { policy, previousLines } = billingTermsForMonth(config, month);
  // Uma ativação nunca acrescenta cobertura a uma fatura já emitida sem a rota.
  if (hasInvoiceSnapshot && config?.supply_activation)
    return { rows: [] as DocumentData[], policy };
  const applicable = routes.filter(
    (route) =>
      !policy ||
      (Array.isArray(policy.sources) &&
        policy.sources.includes(route) &&
        (!month ||
          ((!policy.vigente_de || month >= policy.vigente_de) &&
            (!policy.vigente_ate || month <= policy.vigente_ate)))),
  );
  if (!applicable.length) return { rows: [] as DocumentData[], policy };
  const prices = db.collection("billing_price_list");
  const selected = await reads.query(
    customer === legacyCustomer
      ? prices.where("auto_source", "in", applicable)
      : prices.where("customer_code", "==", customer),
  );
  const documents = new Map<string, DocumentData>(
    selected.docs.map((doc) => [doc.id, doc.data()]),
  );
  // No legado, a consulta por fonte atual pode não encontrar uma linha que possuía a rota antiga.
  if (customer === legacyCustomer) {
    const missing = previousLines.filter(
      (line) =>
        line.auto_source &&
        applicable.includes(line.auto_source) &&
        !documents.has(line.document_id),
    );
    for (const doc of await Promise.all(
      missing.map((line) => reads.doc(prices.doc(line.document_id))),
    )) {
      if (doc.exists) documents.set(doc.id, doc.data()!);
    }
  }
  const rows = [...documents]
    .map(([id, row]) => billingLineForMonth(row, id, previousLines))
    .filter(
      (row) =>
        (text(row.customer_code) || legacyCustomer) === customer &&
        row.ativo !== false &&
        !row.archived &&
        applicable.includes(row.auto_source),
    );
  return { rows, policy };
}

export async function wmsFreightCoverage(
  tx: Transaction,
  db: Firestore,
  orderId: string,
  order: DocumentData,
  request: DocumentData | undefined,
  legacyCustomer: string,
  existingDecision?: DocumentData,
  reads = freightPriceReads(tx),
): Promise<"wms_supply" | null> {
  const customer = text(order.customer_code);
  if (!customer)
    throw new HttpsError("failed-precondition", "Pedido sem cliente.");
  const stock = text(order.stock_id) || "store";
  if (
    request &&
    (text(request.customer_code) !== customer ||
      (text(request.stock_id) || "store") !== stock)
  )
    throw new HttpsError(
      "failed-precondition",
      "O pedido e a solicitação têm origens diferentes.",
    );
  const month = freightMonth(
    request?.created_at ?? order.created_at ?? order.data_solic,
  );
  let historical: DocumentData | undefined;
  if (month) {
    const periods = db.collection("billing_periods");
    historical = (
      await reads.doc(
        periods.doc(
          customer.replace(/[^\w.-]/g, "_").slice(0, 200) + "__" + month,
        ),
      )
    ).data();
    if (!historical && customer === legacyCustomer)
      historical = (await reads.doc(periods.doc(month))).data();
    if (
      historical &&
      historical.customer_code &&
      historical.customer_code !== customer
    )
      throw new HttpsError(
        "failed-precondition",
        "A competência de cobrança não pertence ao pedido.",
      );
    for (const source of supplyRoutes) {
      const evidence =
        historical?.review_snapshot?.evidence?.[source]?.references;
      if (
        Array.isArray(evidence) &&
        evidence.some(
          (r) =>
            r?.id === orderId &&
            (r.stock_id || "store") === stock &&
            r.quantity === 1,
        )
      )
        return "wms_supply";
    }
  }
  if (separatelyReviewedFreight(existingDecision, orderId, customer, stock))
    return null;
  if (!isStoreReplenishment(order, request)) return null;
  const state = supplyDestinationState([order], request);
  const route = supplyRoute([state]);
  if (state && !route) return null;
  const routes = route ? [route] : [...supplyRoutes];
  // Historical references are sampled. A frozen service in the matching month still takes precedence.
  const lines = historical?.invoice_snapshot?.linhas;
  if (
    Array.isArray(lines) &&
    lines.some(
      (line) => routes.includes(line.auto_source) && Number(line.qtde) > 0,
    )
  )
    return "wms_supply";
  const {rows} = await supplyTariffRows(reads, db, customer, legacyCustomer, month, routes, Array.isArray(lines));
  return rows.length ? "wms_supply" : null;
}

/** Check both generations of WMS request linkage, including requests with a one-way reference. */
export async function freightRequest(
  tx: Transaction,
  db: Firestore,
  orderId: string,
  order: DocumentData,
): Promise<DocumentData | undefined> {
  const requests = db.collection("customer_requests");
  const forward = text(order.customer_request_id);
  let rows: DocumentData[];
  if (forward) {
    if (forward.includes("/"))
      throw new HttpsError(
        "failed-precondition",
        "Vínculo inválido com a solicitação.",
      );
    const doc = await tx.get(requests.doc(forward));
    if (!doc.exists)
      throw new HttpsError(
        "failed-precondition",
        "A solicitação de origem não foi encontrada.",
      );
    rows = [doc.data()!];
  } else {
    const query = await Promise.all(
      ["order_id", "created_entities.order_id"].map((field) =>
        tx.get(requests.where(field, "==", orderId).limit(2)),
      ),
    );
    rows = [
      ...new Map(
        query.flatMap((q) => q.docs.map((d) => [d.id, d.data()] as const)),
      ).values(),
    ];
  }
  if (rows.length > 1)
    throw new HttpsError(
      "failed-precondition",
      "Há mais de uma solicitação de origem para o frete.",
    );
  const r = rows[0];
  if (
    r &&
    (text(r.customer_code) !== text(order.customer_code) ||
      (text(r.stock_id) || "store") !== (text(order.stock_id) || "store"))
  )
    throw new HttpsError(
      "failed-precondition",
      "A solicitação de origem não pertence ao estoque do pedido.",
    );
  return r;
}
