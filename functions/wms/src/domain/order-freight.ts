import { legacyOperationalFreight } from "../api/shared/order-freight-charge.js";
import { createHash } from "node:crypto";
import {
  FieldPath,
  FieldValue,
  Timestamp,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";
import {
  freightMonth,
  freightPriceReads,
  freightRequest,
  wmsFreightCoverage,
} from "../api/shared/freight-supply.js";
import {
  LEGACY_BILLING_CUSTOMER,
  resolveBillingDocument,
} from "./billing-scope.js";
import {
  quoteOrderFreight,
  freightDestination,
  packageFreightMeasures,
  type FreightMeasures,
  type FreightQuote,
} from "./freight-rates.js";
import { stockIdOf, readCustomerStock } from "./customer-stocks.js";

type Actor = { uid: string; role: string };
const operators = ["owner", "admin", "wms", "interno"];
const reviewers = ["owner", "admin", "financeiro"];
const deny = () => {
  throw new HttpsError(
    "permission-denied",
    "Seu perfil não pode realizar esta ação de frete.",
  );
};
function fail(message: string): never {
  throw new HttpsError("failed-precondition", message);
}
const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const key = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !v.includes("/") && v !== "." && v !== "..");
const mode = z.enum(["dutelog", "carrier", "pickup"]);
const basis = z.enum(["wms_supply", "separate", "no_charge"]);
const cents = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER)
  .nullable();
const amount = z
  .number()
  .finite()
  .positive()
  .max(1_000_000_000)
  .nullable()
  .optional();
const measurementsSchema = z
  .object({ weight_kg: amount, length_cm: amount, volume_m3: amount })
  .strict()
  .refine((v) => Object.keys(v).length > 0);
const quoteSchema = z
  .object({
    rate_id: key.nullable(),
    table_version: z.number().int().nonnegative().nullable(),
    amount_cents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
const financeSchema = z
  .object({
    quoted_cost_cents: cents,
    actual_cost_cents: cents,
    customer_charge_cents: cents,
    billing_basis: basis,
    accepted_quote: quoteSchema.nullish(),
  })
  .strict();
const operationSchema = z
  .object({
    mode: mode.nullable(),
    carrier: z.string().trim().min(1).max(140).nullable(),
    tracking_code: z.string().trim().min(1).max(160).nullable(),
  })
  .strict();
const getSchema = z.object({ order_id: key }).strict();
const changeSchema = z
  .object({
    order_id: key,
    expected_version: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 1),
    idempotency_key: z.string().trim().min(1).max(200),
    operation: operationSchema.optional(),
    measurements: measurementsSchema.optional(),
    finance: financeSchema.optional(),
    review: z.literal("approve").optional(),
  })
  .strict()
  .refine(
    (x) =>
      [x.operation, x.measurements, x.finance, x.review].filter(Boolean)
        .length === 1,
    "Envie uma alteração por vez.",
  );
const listSchema = z
  .object({
    customer_code: key,
    competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    cursor: z.string().max(3000).nullish(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();
function input<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (!r.success)
    throw new HttpsError(
      "invalid-argument",
      "Confira os dados enviados para o frete.",
    );
  return r.data;
}

export function orderFreightStatus(
  order: DocumentData,
  shipment: DocumentData = {},
) {
  const states = [text(order.status), text(shipment.status)].map((s) =>
    s.toLowerCase(),
  );
  if (
    order.cancelled_at ||
    order.canceled_at ||
    states.some((s) => s.startsWith("cancel"))
  )
    return "cancelled" as const;
  if (
    shipment.dispatched_at ||
    states.some((s) =>
      ["expedido", "entregue", "dispatched", "delivered", "shipped"].includes(
        s,
      ),
    )
  )
    return "shipped" as const;
  if (order.entrega?.data || order.entrega?.demanda || shipment.scheduled_at)
    return "scheduled" as const;
  return "pending" as const;
}
export function publicOrderFreight(
  order: DocumentData,
  shipment: DocumentData = {},
) {
  const op = order.freight ?? {};
  const legacy =
    order.entrega?.modo === "retirada"
      ? "pickup"
      : order.entrega?.modo === "dutelog"
        ? "dutelog"
        : null;
  const selected = mode.safeParse(op.mode);
  const transportMode = selected.success ? selected.data : legacy;
  return {
    mode: transportMode,
    carrier:
      transportMode === "pickup"
        ? null
        : text(shipment.carrier) || text(op.carrier) || null,
    tracking_code:
      text(op.tracking_code) ||
      (transportMode !== "pickup" && text(shipment.tracking_code)) ||
      null,
    status: orderFreightStatus(order, shipment),
  };
}
type OrderSnapshot = Awaited<ReturnType<typeof load>>;
const measureKeys = ["weight_kg", "length_cm", "volume_m3"] as const;
function normalizedMeasures(raw?: FreightMeasures) {
  const read = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  return {
    weight_kg: read(raw?.weight_kg),
    length_cm: read(raw?.length_cm),
    volume_m3: read(raw?.volume_m3),
  };
}
function effectiveMeasures(pack: FreightMeasures, manual: FreightMeasures) {
  return normalizedMeasures({
    weight_kg: pack.weight_kg ?? manual.weight_kg,
    length_cm: pack.length_cm ?? manual.length_cm,
    volume_m3: pack.volume_m3 ?? manual.volume_m3,
  });
}
function orderStockFallback(code: string, stock: string) {
  return stock !== "store"
    ? stock
    : code === LEGACY_BILLING_CUSTOMER
      ? "STORE"
      : "Estoque principal";
}
async function load(
  tx: Transaction,
  db: Firestore,
  snap: DocumentSnapshot,
  actor: Actor,
  reads = freightPriceReads(tx),
) {
  if (!snap.exists) throw new HttpsError("not-found", "Pedido não encontrado.");
  const id = snap.id,
    order = snap.data()!,
    stock = stockIdOf(order),
    customer = text(order.customer_code);
  if (!customer || customer.includes("/")) fail("Pedido sem cliente válido.");
  const shipId =
    text(order.shipment_id) ||
    "ship_" + id.replace(/[^\w.-]/g, "_").slice(0, 900);
  if (shipId.includes("/")) fail("Vínculo inválido com a expedição.");
  const financeRef = db.collection("order_freight_finance").doc(id),
    shipRef = db.collection("shipments").doc(shipId);
  const canReview = reviewers.includes(actor.role);
  const [ship, privateDoc, packRows, origin, stockName, lockedReason] =
    await Promise.all([
      tx.get(shipRef),
      tx.get(financeRef),
      tx.get(
        db
          .collection("packages")
          .where("order_id", "==", id)
          .select(
            "customer_code",
            "stock_id",
            "status",
            "cancelled_at",
            "canceled_at",
            "weight_kg",
            "gross_weight_kg",
            "length_cm",
            "height_cm",
            "width_cm",
            "length_m",
            "height_m",
            "width_m",
            "volume_m3",
          ),
      ),
      freightRequest(tx, db, id, order)
        .then((request) => ({ request, problem: null as string | null }))
        .catch((error: unknown) => {
          if (
            error instanceof HttpsError &&
            error.code === "failed-precondition"
          )
            return { request: undefined, problem: error.message };
          throw error;
        }),
      text(order.stock_name) ||
        readCustomerStock(tx, db, customer, stock)
          .then((r) => r.name)
          .catch((e: unknown) => {
            if (e instanceof HttpsError && e.code === "not-found")
              return orderStockFallback(customer, stock);
            throw e;
          }),
      freightFinancialLock(tx, db, id, order),
    ]);
  const request = origin.request;
  const finance = privateDoc.data();
  if (
    finance &&
    (finance.customer_code !== customer ||
      finance.stock_id !== stock ||
      finance.order_id !== id)
  )
    fail("O registro financeiro não corresponde ao pedido.");
  const shipment: DocumentData = ship.exists
    ? { ...ship.data(), id: ship.id }
    : {};
  if (
    ship.exists &&
    (shipment.customer_code !== customer ||
      text(shipment.order_id) !== id ||
      stockIdOf(shipment) !== stock)
  )
    fail("A expedição não corresponde ao pedido e estoque.");
  const packages = packRows.docs
    .map((d) => d.data())
    .filter(
      (p) =>
        p.customer_code === customer &&
        stockIdOf(p) === stock &&
        !p.cancelled_at &&
        !p.canceled_at &&
        !/^cancel/.test(text(p.status).toLowerCase()),
    );
  const manual = normalizedMeasures(order.freight?.measurements),
    pack = normalizedMeasures(packageFreightMeasures(packages)),
    measures = effectiveMeasures(pack, manual);
  const historical =
    canReview && lockedReason && order.entrega?.demanda
      ? await legacyOperationalFreight(tx, db, id, order)
      : "none";
  const covered =
    historical === "none" &&
    canReview &&
    !origin.problem &&
    (await wmsFreightCoverage(
      tx,
      db,
      id,
      order,
      request,
      LEGACY_BILLING_CUSTOMER,
      finance,
      reads,
    )) === "wms_supply";
  const quote =
    canReview && !origin.problem && historical === "none"
      ? await quoteOrderFreight(
          tx,
          db,
          id,
          order,
          request,
          packages,
          measures,
          LEGACY_BILLING_CUSTOMER,
          covered,
          reads,
        )
      : null;
  const place = freightDestination(order, request);
  return {
    id,
    order,
    finance,
    financeRef,
    shipment,
    shipRef,
    stock,
    customer,
    stockName,
    pack,
    manual,
    measures,
    covered,
    quote,
    lockedReason: finance?.wms_invoice_id
      ? "O frete já foi incluído em uma fatura."
      : (origin.problem ?? lockedReason),
    destination:
      text(request?.destination) ||
      text(order.destination) ||
      text(order.destino) ||
      text(order.entrega?.destino) ||
      null,
    packages,
    request,
    destinationState: place.state,
  };
}
function view(s: OrderSnapshot, actor: Actor) {
  const { id, order, shipment, finance, covered } = s;
  const op = publicOrderFreight(order, shipment);
  const stored = basis.safeParse(finance?.billing_basis);
  const actualBasis = covered
    ? "wms_supply"
    : stored.success
      ? stored.data
      : op.mode === "pickup"
        ? "no_charge"
        : "separate";
  const review =
    finance?.review_status === "approved" &&
    finance.billing_basis === actualBasis
      ? ("approved" as const)
      : ("pending" as const);
  const pkg = shipment.package_count ?? order.package_count;
  return {
    freight: {
      order_id: id,
      order_number: text(order.order_number) || String(order.num_pedido ?? id),
      customer_code: s.customer,
      stock_id: s.stock,
      stock_name: s.stockName,
      ...op,
      package_count: Number.isInteger(pkg) && pkg >= 0 ? Number(pkg) : null,
      shipment_id: text(shipment.id) || null,
      demand_number: text(order.entrega?.demanda) || null,
      service_order_numbers: Array.isArray(order.entrega?.os_numeros)
        ? order.entrega.os_numeros.filter((v: unknown) => typeof v === "string")
        : [],
      destination: s.destination,
      destination_state: s.destinationState,
      measurements: s.measures,
      package_measurements: s.pack,
      manual_measurements: s.manual,
      measurements_locked: !!s.lockedReason || op.status === "cancelled",
      version: Number.isSafeInteger(order.freight?.version)
        ? Number(order.freight.version)
        : 0,
    },
    finance: reviewers.includes(actor.role)
      ? {
          quoted_cost_cents: finance?.quoted_cost_cents ?? null,
          actual_cost_cents: finance?.actual_cost_cents ?? null,
          customer_charge_cents:
            actualBasis === "separate"
              ? (finance?.customer_charge_cents ?? null)
              : 0,
          billing_basis: actualBasis,
          review_status: review,
          covered_by_wms: covered,
          locked: !!s.lockedReason || op.status === "cancelled",
          locked_reason:
            s.lockedReason ||
            (op.status === "cancelled" ? "O pedido foi cancelado." : null),
          quote: s.quote,
          accepted_quote: finance?.accepted_quote ?? null,
        }
      : null,
  };
}
export async function getOrderFreightFor(
  db: Firestore,
  actor: Actor,
  raw: unknown,
) {
  if (!operators.includes(actor.role) && !reviewers.includes(actor.role))
    deny();
  const { order_id } = input(getSchema, raw);
  return db.runTransaction(
    async (tx) =>
      view(
        await load(
          tx,
          db,
          await tx.get(db.collection("orders").doc(order_id)),
          actor,
        ),
        actor,
      ),
    { readOnly: true },
  );
}
async function freightFinancialLock(
  tx: Transaction,
  db: Firestore,
  id: string,
  order: DocumentData,
) {
  const n = text(order.entrega?.demanda);
  if (!n) return null;
  if (!/^\d{5,8}$/.test(n))
    return "O vínculo com a demanda de transporte precisa de conferência.";
  const demand = (await tx.get(db.collection("demands").doc(n))).data();
  if (
    !demand ||
    demand.customer_code !== order.customer_code ||
    demand.pedido_wms?.order_id !== id ||
    (demand.stock_id != null && stockIdOf(demand) !== stockIdOf(order))
  )
    return "O vínculo da demanda de transporte precisa de conferência.";
  if (
    demand.emissao_nf?.id ||
    demand.faturamento?.fatura_id ||
    demand.etapa === "faturada"
  )
    return "A emissão financeira desta entrega deve ser conciliada antes da alteração.";
  const quote = (await tx.get(db.collection("quotes").doc(n))).data();
  if (quote && quote.status !== "rascunho")
    return "A proposta desta entrega está em aprovação ou enviada. Reabra antes de alterar a cobrança.";
  const mid = text(demand.medicao_id);
  if (mid) {
    if (mid.includes("/")) return "Confira o vínculo da medição.";
    const measurement = (
      await tx.get(db.collection("medicoes").doc(mid))
    ).data();
    if (
      !measurement ||
      measurement.customer_code !== order.customer_code ||
      measurement.status !== "rascunho"
    )
      return "A medição desta entrega está em aprovação ou encerrada.";
  }
  return null;
}
export async function assertFreightCancellationOpen(
  tx: Transaction,
  db: Firestore,
  id: string,
  order: DocumentData,
) {
  const privateDoc = await tx.get(
    db.collection("order_freight_finance").doc(id),
  );
  if (privateDoc.get("wms_invoice_id"))
    fail(
      "O frete deste pedido já foi faturado. Concilie a cobrança antes de cancelar.",
    );
  const n = text(order.entrega?.demanda);
  if (!/^\d{5,8}$/.test(n)) return;
  const d = (await tx.get(db.collection("demands").doc(n))).data();
  if (!d) return;
  if (
    d.customer_code !== order.customer_code ||
    (d.pedido_wms?.order_id && d.pedido_wms.order_id !== id) ||
    (d.stock_id != null && stockIdOf(d) !== stockIdOf(order))
  )
    fail("Confira o vínculo com a demanda de transporte.");
  if (d.emissao_nf?.id || d.faturamento?.fatura_id || d.etapa === "faturada")
    fail(
      "A emissão financeira desta entrega deve ser conciliada antes do cancelamento.",
    );
}
async function approvalMonth(tx: Transaction, db: Firestore, s: OrderSnapshot) {
  const now = freightMonth(new Date())!;
  const original =
    freightMonth(s.order.created_at ?? s.order.data_solic) ?? now;
  for (const month of new Set([original, now])) {
    const { ref } = await resolveBillingDocument(
      db,
      "billing_periods",
      s.customer,
      month,
      tx,
    );
    const period = (await tx.get(ref)).data();
    if (period?.customer_code && period.customer_code !== s.customer)
      fail("Confira a competência de cobrança do cliente.");
    if ((period?.status ?? "aberto") === "aberto") return month;
  }
  fail(
    "A competência de origem e a atual já foram encerradas. Confira o período da cobrança.",
  );
}
function sameQuote(accepted: DocumentData, current: FreightQuote | null) {
  return (
    current?.status === "calculated" &&
    current.rate_id === accepted.rate_id &&
    current.table_version === accepted.table_version &&
    current.amount_cents === accepted.amount_cents
  );
}
function quoteSnapshot(q: FreightQuote) {
  return {
    source: q.source,
    rate_id: q.rate_id,
    rate_name: q.rate_name,
    table_version: q.table_version,
    amount_cents: q.amount_cents,
    basis: q.basis,
    quantity: q.quantity,
  };
}
export async function saveOrderFreightFor(
  db: Firestore,
  actor: Actor,
  raw: unknown,
) {
  if (!operators.includes(actor.role) && !reviewers.includes(actor.role))
    deny();
  const data = input(changeSchema, raw),
    id = data.order_id;
  const operational = !!(data.operation || data.measurements);
  if (
    operational
      ? !operators.includes(actor.role)
      : !reviewers.includes(actor.role)
  )
    deny();
  const ref = db.collection("orders").doc(id);
  const digest = (v: string) => createHash("sha256").update(v).digest("hex");
  const receipt = db
    .collection("order_freight_operations")
    .doc(digest(JSON.stringify([id, actor.uid, data.idempotency_key])));
  const payload = digest(JSON.stringify(data));
  return db.runTransaction(async (tx) => {
    const [snap, prev] = await tx.getAll(ref, receipt);
    const s = await load(tx, db, snap, actor);
    if (!operational && s.order.source === "furniture_shipment")
      fail("O transporte desta retirada é medido pela viagem do mobiliário.");
    const before = view(s, actor),
      { order, shipment, finance } = s;
    if (prev.exists) {
      if (prev.get("input_hash") !== payload)
        throw new HttpsError(
          "already-exists",
          "Esta chave já foi usada para outra alteração de frete.",
        );
      return before;
    }
    if (before.freight.version !== data.expected_version)
      fail("O frete mudou. Atualize o pedido antes de salvar.");
    if (before.freight.status === "cancelled") fail("O pedido foi cancelado.");
    const version = before.freight.version + 1,
      server = FieldValue.serverTimestamp();
    const op: DocumentData = {
      mode: before.freight.mode,
      carrier: before.freight.carrier,
      tracking_code: before.freight.tracking_code,
      measurements: s.manual,
      version,
    };
    let privateUpdate: DocumentData | undefined;
    if (data.operation) {
      if (
        data.operation.mode === null &&
        (before.freight.status !== "shipped" || before.freight.mode !== null)
      )
        fail("Selecione a modalidade.");
      if (data.operation.mode === "carrier" && !data.operation.carrier)
        fail("Informe a transportadora externa.");
      if (data.operation.mode === "pickup" && data.operation.carrier)
        fail("A retirada pelo cliente não usa transportadora.");
      if (
        (order.entrega?.demanda || order.entrega?.modo === "dutelog") &&
        data.operation.mode === "pickup"
      )
        fail("Atualize primeiro a modalidade de entrega do pedido.");
      if (
        order.entrega?.modo === "retirada" &&
        data.operation.mode !== "pickup"
      )
        fail("Atualize primeiro a modalidade de entrega do pedido.");
      const changesMode =
        before.freight.mode !== data.operation.mode ||
        before.freight.carrier !== data.operation.carrier;
      if (before.freight.status === "shipped" && changesMode)
        fail("A expedição já saiu. Apenas o rastreio pode ser atualizado.");
      if (changesMode && s.lockedReason) fail(s.lockedReason);
      if (changesMode && finance?.review_status === "approved")
        privateUpdate = {
          review_status: "pending",
          reviewed_at: null,
          reviewed_by: null,
          coverage_checked: false,
          accepted_quote: null,
        };
      Object.assign(op, data.operation);
      if (shipment.id)
        Object.assign(shipment, {
          carrier: op.carrier,
          tracking_code: op.tracking_code,
        });
    } else if (data.measurements) {
      if (s.lockedReason) fail(s.lockedReason);
      for (const k of measureKeys)
        if (data.measurements[k] !== undefined) {
          if (
            s.pack[k] != null &&
            data.measurements[k] != null &&
            data.measurements[k] !== s.pack[k]
          )
            fail("A medida já foi conferida nos volumes da expedição.");
          s.manual[k] = data.measurements[k] ?? null;
        }
      const effective = effectiveMeasures(s.pack, s.manual);
      if (
        measureKeys.some((k) => effective[k] !== s.measures[k]) &&
        finance?.review_status === "approved"
      )
        privateUpdate = {
          review_status: "pending",
          reviewed_at: null,
          reviewed_by: null,
          coverage_checked: false,
          accepted_quote: null,
        };
      s.measures = effective;
      if (reviewers.includes(actor.role))
        s.quote = await quoteOrderFreight(
          tx,
          db,
          id,
          order,
          s.request,
          s.packages,
          effective,
          LEGACY_BILLING_CUSTOMER,
          s.covered,
        );
    } else {
      if (s.lockedReason) fail(s.lockedReason);
      if (data.finance) {
        const { accepted_quote, ...f } = data.finance;
        if (s.covered && f.billing_basis !== "wms_supply")
          fail("O abastecimento desta rota já é apurado pelo WMS.");
        if (
          f.billing_basis !== "separate" &&
          Number(f.customer_charge_cents) > 0
        )
          fail("Não há valor adicional ao cliente para esta base.");
        if (
          accepted_quote &&
          (!sameQuote(accepted_quote, s.quote) ||
            (f.billing_basis === "separate" &&
              f.customer_charge_cents !== accepted_quote.amount_cents))
        )
          fail(
            "A tarifa ou a cobrança mudou. Atualize a cotação antes de aceitar.",
          );
        privateUpdate = {
          ...f,
          accepted_quote:
            accepted_quote && s.quote ? quoteSnapshot(s.quote) : null,
          review_status: "pending",
          reviewed_at: null,
          reviewed_by: null,
          coverage_checked: false,
        };
      } else {
        const f = before.finance!;
        if (f.review_status === "approved") fail("O frete já foi aprovado.");
        if (
          f.actual_cost_cents == null ||
          (f.billing_basis === "separate" && f.customer_charge_cents == null)
        )
          fail("Informe o custo real e a cobrança aplicável antes de aprovar.");
        if (f.accepted_quote && !sameQuote(f.accepted_quote, s.quote))
          fail("A tarifa mudou desde o aceite. Confira a cotação atual.");
        privateUpdate = {
          billing_competencia: await approvalMonth(tx, db, s),
          billing_basis: f.billing_basis,
          customer_charge_cents: f.customer_charge_cents,
          review_status: "approved",
          reviewed_at: server,
          reviewed_by: actor.uid,
          coverage_checked: true,
        };
      }
    }
    if (privateUpdate) {
      const patch = {
        ...privateUpdate,
        order_id: id,
        stock_id: s.stock,
        customer_code: s.customer,
        updated_at: server,
        updated_by: actor.uid,
      };
      tx.set(s.financeRef, patch, { merge: true });
      s.finance = { ...finance, ...patch };
    }
    tx.update(ref, { freight: op });
    if (data.operation && shipment.id)
      tx.update(s.shipRef, {
        carrier: op.carrier,
        tracking_code: op.tracking_code,
      });
    tx.create(receipt, {
      order_id: id,
      customer_code: s.customer,
      stock_id: s.stock,
      actor_uid: actor.uid,
      input_hash: payload,
      version,
      action: data.operation
        ? "operation"
        : data.measurements
          ? "measurements"
          : data.finance
            ? "finance"
            : "approve",
      created_at: server,
    });
    s.order = { ...s.order, freight: op };
    return view(s, actor);
  });
}
const streams = [
  { field: "created_at", timestamp: true },
  { field: "created_at", timestamp: false },
  { field: "data_solic", timestamp: true },
  { field: "data_solic", timestamp: false },
] as const;

type PageToken = {
  customer: string;
  month: string;
  stream: number;
  id: string;
  position?: string | [number, number];
};
function readPageToken(
  value: string | null | undefined,
  customer: string,
  month: string,
): PageToken {
  if (!value) return { customer, month, stream: 0, id: "" };
  try {
    const token = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (
      token.customer === customer &&
      token.month === month &&
      Number.isInteger(token.stream) &&
      token.stream >= 0 &&
      token.stream < streams.length &&
      (token.id === "" || key.safeParse(token.id).success) &&
      (token.position === undefined ||
        (streams[token.stream].timestamp
          ? Array.isArray(token.position) &&
            token.position.length === 2 &&
            Number.isSafeInteger(token.position[0]) &&
            token.position[0] >= -62135596800 &&
            token.position[0] <= 253402300799 &&
            Number.isInteger(token.position[1]) &&
            token.position[1] >= 0 &&
            token.position[1] < 1e9
          : typeof token.position === "string" && token.position.length <= 256))
    )
      return token;
  } catch {
    /* Invalid or mismatched pagination token. */
  }
  throw new HttpsError(
    "invalid-argument",
    "Página de fretes inválida para esta competência.",
  );
}
export async function listOrderFreightsFor(
  db: Firestore,
  actor: Actor,
  raw: unknown,
) {
  if (!operators.includes(actor.role) && !reviewers.includes(actor.role))
    deny();
  const request = input(listSchema, raw),
    customer = request.customer_code,
    month = request.competencia,
    limit = request.limit ?? 30;
  const cursor = readPageToken(request.cursor, customer, month);
  const [year, m] = month.split("-").map(Number),
    from = new Date(`${month}-01T00:00:00-03:00`),
    to = new Date(Date.UTC(year, m, 1, 3));
  return db.runTransaction(
    async (tx) => {
      const docs: DocumentSnapshot[] = [];
      const reads = freightPriceReads(tx);
      let position = cursor.position;
      let stream = cursor.stream,
        last = cursor.id,
        inspected = 0;
      const orders = db.collection("orders");
      while (
        stream < streams.length &&
        docs.length < limit &&
        inspected < 200
      ) {
        const { field, timestamp } = streams[stream];
        // Text dates from older imports may carry an offset or only a local date.
        const low = timestamp
          ? Timestamp.fromDate(from)
          : new Date(from.getTime() - 86400000).toISOString().slice(0, 10);
        const high = timestamp
          ? Timestamp.fromDate(to)
          : new Date(to.getTime() + 86400000).toISOString().slice(0, 10);
        let query = orders
          .where("customer_code", "==", customer)
          .where(field, ">=", low)
          .where(field, "<", high)
          .orderBy(field, "desc")
          .orderBy(FieldPath.documentId(), "desc")
          .select(
            "customer_code",
            "stock_id",
            "stock_name",
            "order_number",
            "num_pedido",
            "created_at",
            "data_solic",
            "status",
            "cancelled_at",
            "canceled_at",
            "entrega",
            "freight",
            "shipment_id",
            "package_count",
            "customer_request_id",
            "order_purpose",
            "source",
            "canal",
            "channel",
            "sales_channel",
            "event_edition_id",
            "title",
            "destination",
            "destino",
            "destination_state",
            "destination_address",
            "destination_postal_code",
            "destination_cep",
            "destination_zip",
          );
        if (last && position !== undefined) {
          const value =
            typeof position === "string"
              ? position
              : new Timestamp(position[0], position[1]);
          query = query.startAfter(value, last);
        } else if (last) {
          // Compatibility with a cursor issued before its sort value was included.
          const after = await tx.get(orders.doc(last));
          if (
            !after.exists ||
            after.get("customer_code") !== customer ||
            after.get(field) == null
          )
            throw new HttpsError(
              "failed-precondition",
              "A página mudou. Atualize a lista.",
            );
          query = query.startAfter(after);
        }
        const batchSize = Math.min(100, Math.max(limit - docs.length, 10));
        const rows = await tx.get(query.limit(batchSize));
        let consumed = 0;
        for (const d of rows.docs) {
          inspected++;
          consumed++;
          last = d.id;
          const sortValue = d.get(field);
          position =
            typeof sortValue === "string"
              ? sortValue
              : [sortValue.seconds, sortValue.nanoseconds];
          if (
            field === "data_solic" &&
            freightMonth(d.get("created_at")) !== null
          )
            continue;
          if (freightMonth(d.get(field)) === month) docs.push(d);
          if (docs.length >= limit || inspected >= 200) break;
        }
        if (consumed === rows.size && rows.size < batchSize) {
          stream++;
          last = "";
          position = undefined;
        }
      }
      const items = await Promise.all(
        docs.map(async (doc) => {
          const l = await load(tx, db, doc, actor, reads);
          return view(l, actor);
        }),
      );
      const next_cursor =
        stream < streams.length
          ? Buffer.from(
              JSON.stringify({
                customer,
                month,
                stream,
                id: last,
                position,
              } satisfies PageToken),
            ).toString("base64url")
          : null;
      return { items, next_cursor };
    },
    { readOnly: true },
  );
}
