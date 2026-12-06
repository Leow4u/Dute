import {
  BRAZIL_STATES,
  explicitDestination,
  isOrderPurpose,
} from "../api/shared/order-destination.js";
import type {
  DocumentData,
  Firestore,
  Transaction,
} from "firebase-admin/firestore";
import {
  freightMonth,
  freightPriceReads,
  isStoreReplenishment,
  supplyRoute,
  wmsFreightCoverage,
} from "../api/shared/freight-supply.js";
import {
  COMERCIAL_PRICE_TABLES,
  dataBaseDaCompetencia,
  precoNaTabela,
  tabelaDoComercialLida,
} from "./billing-price-tables.js";
import { billingDocumentId } from "./billing-scope.js";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import {
  freightRateBooks,
  specificity,
  type FreightRate,
} from "./freight-rate-book.js";

export type FreightMeasures = Partial<
  Record<"weight_kg" | "length_cm" | "volume_m3", number | null>
>;
export type FreightQuote = {
  status:
    | "calculated"
    | "missing_destination"
    | "missing_rate"
    | "missing_measure"
    | "ambiguous"
    | "not_applicable";
  source: "wms_supply" | "table" | null;
  amount_cents: number | null;
  rate_id: string | null;
  rate_name: string | null;
  table_version: number | null;
  basis: FreightRate["basis"] | null;
  quantity: number | null;
};

function blank(status: FreightQuote["status"]): FreightQuote {
  return {
    status,
    source: null,
    amount_cents: null,
    rate_id: null,
    rate_name: null,
    table_version: null,
    basis: null,
    quantity: null,
  };
}
const valid = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
const rounded = (n: number) => Number(n.toFixed(6));
const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const normalized = (v: unknown) =>
  clean(v).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const dayFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function orderDay(v: unknown): string | null {
  if (
    typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}(?:$|[ T](?!.*(?:Z|[+-]\d\d:?\d\d)$))/.test(v)
  )
    return v.slice(0, 10);
  const d =
    v instanceof Date
      ? v
      : typeof v === "string"
        ? new Date(v)
        : v &&
            typeof v === "object" &&
            "toDate" in v &&
            typeof v.toDate === "function"
          ? v.toDate()
          : null;
  return d instanceof Date && Number.isFinite(d.getTime())
    ? dayFormatter.format(d)
    : null;
}

export function packageFreightMeasures(
  packages: DocumentData[],
): FreightMeasures {
  const values = packages.filter(
    (p) =>
      !p.cancelled_at &&
      !["cancelled", "cancelado"].includes(normalized(p.status)),
  );
  if (!values.length) return {};
  const weights = values.map((p) => p.weight_kg ?? p.gross_weight_kg);
  const dims = values.map((p) =>
    ["length", "width", "height"].map(
      (axis) =>
        p[axis + "_cm"] ??
        (valid(p[axis + "_m"]) ? p[axis + "_m"] * 100 : null),
    ),
  );
  const volumes = values.map(
    (p, i) =>
      p.volume_m3 ??
      (dims[i].every(valid)
        ? dims[i].reduce((vol, x) => vol * x, 1) / 1e6
        : null),
  );
  return {
    weight_kg: weights.every(valid)
      ? rounded(weights.reduce((sum, w) => sum + w, 0))
      : null,
    length_cm: dims.every((d) => d.every(valid))
      ? rounded(Math.max(...dims.map((d) => Math.max(...d))))
      : null,
    volume_m3: volumes.every(valid)
      ? rounded(volumes.reduce((sum, v) => sum + v, 0))
      : null,
  };
}

function uniqueDestination(values: (string | null)[]) {
  const present = new Set(
    values.filter((value): value is string => value !== null),
  );
  return present.size === 1 ? [...present][0] : null;
}

export function freightDestination(
  order: DocumentData,
  request?: DocumentData,
) {
  const addresses = [
    request?.destination,
    order.destination,
    order.destino,
    order.entrega?.destino,
  ]
    .map(clean)
    .filter(Boolean);
  const parsed = addresses.map(explicitDestination);
  const states = [
    request?.destination_state,
    order.destination_state,
    order.destination_address?.state,
    order.entrega?.uf,
  ]
    .map(clean)
    .filter(Boolean);
  const postals = [
    request?.destination_postal_code,
    request?.destination_zip,
    request?.destination_cep,
    order.destination_postal_code,
    order.destination_cep,
    order.destination_zip,
    order.destination_address?.postal_code,
    order.destination_address?.cep,
    order.entrega?.cep,
  ]
    .map(clean)
    .filter(Boolean);
  let state = states.length
    ? uniqueDestination(
        states.map(
          (v) => BRAZIL_STATES.find((uf) => uf === v.toUpperCase()) ?? null,
        ),
      )
    : uniqueDestination(parsed.map((address) => address.state));
  // No legado, lojas pelo nome da cidade eram destinos válidos às tarifas de abastecimento.
  // Só aceite o nome de loja/cidade inteiro. Ruas e bairros homônimos não identificam uma UF.
  if (
    !state &&
    !states.length &&
    !parsed.some((a) => a.state) &&
    !isOrderPurpose(order.order_purpose) &&
    !isOrderPurpose(request?.order_purpose)
  ) {
    const names = addresses
      .map(normalized)
      .filter((v) =>
        /^(?:(?:loja|agencia|filial|unidade)\s*(?:[-·:]\s*)?)?(sao paulo|rio de janeiro)$/.test(
          v,
        ),
      );
    const legacy = supplyRoute(names);
    state =
      legacy === "abastecimento_sp"
        ? "SP"
        : legacy === "abastecimento_rj"
          ? "RJ"
          : null;
  }
  const postal = postals.length
    ? uniqueDestination(
        postals.map((v) =>
          /^\d{5}-?\d{3}$/.test(v) ? v.replace("-", "") : null,
        ),
      )
    : uniqueDestination(parsed.map((address) => address.postal));
  return { state, postal };
}

function purposeOf(
  order: DocumentData,
  request?: DocumentData,
): FreightRate["purpose"] {
  const explicit = isOrderPurpose(order.order_purpose)
    ? order.order_purpose
    : request?.order_purpose;
  if (isOrderPurpose(explicit)) {
    if (explicit === "online_sale") return "online";
    return explicit === "store_replenishment" ? "replenishment" : "delivery";
  }
  const channels = [
    order.source,
    order.canal,
    order.channel,
    request?.channel,
    order.sales_channel,
  ].map(normalized);
  if (
    channels.some((s) =>
      /e[ _-]?commerce|online|marketplace|shopify|bling/.test(s),
    )
  )
    return "online";
  return isStoreReplenishment(order, request) ? "replenishment" : "delivery";
}
export function quoteFromRateBook(
  rates: FreightRate[],
  version: number,
  order: DocumentData,
  request: DocumentData | undefined,
  measures: FreightMeasures,
): FreightQuote {
  const day = orderDay(
    request?.created_at ?? order.created_at ?? order.data_solic,
  );
  if (!day) return blank("missing_rate");
  const { state, postal } = freightDestination(order, request);
  const stock = clean(order.stock_id) || "store";
  const purpose = purposeOf(order, request);
  const possible = rates
    .filter(
      (r) =>
        r.valid_from <= day &&
        (!r.valid_until || r.valid_until >= day) &&
        (!r.stock_id || r.stock_id === stock) &&
        (r.purpose === "all" || r.purpose === purpose) &&
        (!state || !r.destination_state || r.destination_state === state) &&
        (!postal ||
          !r.postal_from ||
          (postal >= r.postal_from && postal <= r.postal_to!)),
    )
    .sort((a, b) => specificity(b) - specificity(a));
  const best = possible[0];
  if (!best) return blank("missing_rate");
  if ((best.destination_state && !state) || (best.postal_from && !postal))
    return blank("missing_destination");
  if (possible[1] && specificity(best) === specificity(possible[1]))
    return blank("ambiguous");
  const basis = best.basis;
  const quantity = basis === "fixed" ? 1 : (measures[basis] ?? null);
  const metadata = {
    source: "table" as const,
    rate_id: best.id,
    rate_name: best.name,
    table_version: version,
    basis,
    quantity,
  };
  if (!valid(quantity)) return { ...blank("missing_measure"), ...metadata };
  const band = best.bands.find((b) => b.up_to === null || quantity <= b.up_to);
  if (!band) return { ...blank("missing_rate"), ...metadata };
  const millionths = Math.round(quantity * 1e6);
  if (!Number.isSafeInteger(millionths))
    return { ...blank("missing_measure"), ...metadata };
  const amount = Number(
    BigInt(band.flat_cents) +
      (BigInt(band.unit_cents) * BigInt(millionths) + 500000n) / 1000000n,
  );
  if (!Number.isSafeInteger(amount))
    return { ...blank("missing_rate"), ...metadata };
  return { ...metadata, status: "calculated", amount_cents: amount };
}

/** Para o abastecimento já cobrado na armazenagem, use a mesma linha e data-base do fechamento. */
async function quoteSupply(
  reads: ReturnType<typeof freightPriceReads>,
  db: Firestore,
  customer: string,
  legacy: string,
  order: DocumentData,
  request: DocumentData | undefined,
  weight: unknown,
): Promise<FreightQuote> {
  const base = {
    ...blank("missing_rate"),
    source: "wms_supply" as const,
    basis: "fixed" as const,
  };
  const month = freightMonth(
    request?.created_at ?? order.created_at ?? order.data_solic,
  );
  const route = supplyRoute([freightDestination(order, request).state]);
  if (!route || !month) return base;
  const periods = db.collection("billing_periods");
  let period = (
    await reads.doc(periods.doc(billingDocumentId(customer, month)))
  ).data();
  if (!period && customer === legacy)
    period = (await reads.doc(periods.doc(month))).data();
  if (period?.customer_code && period.customer_code !== customer) return base;
  let price: unknown;
  let rateName: string | null = null;
  const snapshot = period?.invoice_snapshot?.linhas;
  if (Array.isArray(snapshot)) {
    const rows = snapshot.filter((l) => l.auto_source === route);
    if (rows.length !== 1)
      return { ...base, status: rows.length ? "ambiguous" : "missing_rate" };
    price = rows[0].valor_unit;
    rateName = clean(rows[0].item);
  } else {
    const prices = db.collection("billing_price_list");
    const [list, config] = await Promise.all([
      reads.query(
        customer === legacy
          ? prices.where("auto_source", "==", route)
          : prices.where("customer_code", "==", customer),
      ),
      reads.doc(
        db
          .collection("billing_config")
          .doc("customer_" + encodeURIComponent(customer)),
      ),
    ]);
    const limit = config.get("operational_policy.max_supply_weight_kg");
    if (valid(limit) && valid(weight) && weight > limit) return base;
    const rows = list.docs
      .map((d) => d.data())
      .filter(
        (row) =>
          (clean(row.customer_code) || legacy) === customer &&
          row.auto_source === route &&
          row.ativo !== false &&
          !row.archived,
      );
    if (rows.length !== 1)
      return { ...base, status: rows.length ? "ambiguous" : "missing_rate" };
    const row = rows[0];
    rateName = clean(row.item);
    if (clean(row.lpu_item_id)) {
      const tables = await reads.query(
        db
          .collection(COMERCIAL_PRICE_TABLES)
          .where("customer_code", "==", customer),
      );
      const match = precoNaTabela(
        tables.docs.flatMap((d) => tabelaDoComercialLida(d.id, d.data()) ?? []),
        row.lpu_item_id,
        dataBaseDaCompetencia(month),
      );
      if (match.tipo !== "preco")
        return {
          ...base,
          status: match.tipo === "ambiguo" ? "ambiguous" : "missing_rate",
        };
      price = match.preco;
    } else price = row.valor_unit;
  }
  if (
    price === null ||
    price === undefined ||
    price === "" ||
    !Number.isFinite(Number(price)) ||
    Number(price) < 0
  )
    return base;
  const amount = Math.round((Number(price) + Number.EPSILON) * 100);
  return Number.isSafeInteger(amount)
    ? {
        ...base,
        status: "calculated",
        amount_cents: amount,
        rate_name: rateName,
        rate_id: route,
        quantity: 1,
      }
    : base;
}

export async function quoteOrderFreight(
  tx: Transaction,
  db: Firestore,
  id: string,
  order: DocumentData,
  request: DocumentData | undefined,
  packages: DocumentData[],
  measures: FreightMeasures = {},
  legacy = LEGACY_CUSTOMER_CODE,
  covered?: boolean,
  reads = freightPriceReads(tx),
): Promise<FreightQuote> {
  if (
    order.cancelled_at ||
    order.canceled_at ||
    /^cancel/.test(normalized(order.status))
  )
    return blank("not_applicable");
  const customer = clean(order.customer_code);
  if (!customer) return blank("missing_rate");
  const totals = packageFreightMeasures(packages);
  for (const k of ["weight_kg", "volume_m3", "length_cm"] as const)
    if (valid(measures[k])) totals[k] = measures[k];
  if (
    covered ??
    (await wmsFreightCoverage(
      tx,
      db,
      id,
      order,
      request,
      legacy,
      undefined,
      reads,
    ))
  )
    return quoteSupply(
      reads,
      db,
      customer,
      legacy,
      order,
      request,
      totals.weight_kg,
    );
  if (order.freight?.mode === "pickup" || order.entrega?.modo === "retirada")
    return blank("not_applicable");
  const book = await reads.doc(db.collection(freightRateBooks).doc(customer));
  return quoteFromRateBook(
    book.get("rates") ?? [],
    book.get("version") ?? 0,
    order,
    request,
    totals,
  );
}
