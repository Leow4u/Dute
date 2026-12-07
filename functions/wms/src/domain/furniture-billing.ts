import { furnitureDigest } from "./furniture-context.js";
import {
  FieldValue,
  type DocumentReference,
  type Transaction,
} from "firebase-admin/firestore";

import type { FurnitureContext } from "./furniture-context.js";
import { billingDocumentId } from "./billing-scope.js";
import { customerStocks } from "./customer-stocks.js";

export const FURNITURE_SOURCES = {
  pieces: "mobiliario_peca_dia",
  positions: "mobiliario_posicao_dia",
  trips: "mobiliario_viagem",
  maintenance: "mobiliario_manutencao",
} as const;

export function furnitureBillingUnit(source: unknown): string | null {
  switch (source) {
    case FURNITURE_SOURCES.pieces:
      return "peça-dia";
    case FURNITURE_SOURCES.positions:
      return "posição-dia";
    case FURNITURE_SOURCES.trips:
      return "viagem";
    case FURNITURE_SOURCES.maintenance:
      return "serviço";
    default:
      return null;
  }
}

const localDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const operationDays = new WeakMap<FurnitureContext, string>();

function dayOf(ctx: FurnitureContext): string {
  let day = operationDays.get(ctx);
  if (!day) {
    day = localDay.format(new Date());
    operationDays.set(ctx, day);
  }
  return day;
}

function key(...parts: string[]): string {
  return furnitureDigest(parts);
}

export type OccupancyChange = {
  balance_id: string;
  stock_id: string;
  location: string;
  delta_quantity: number;
};

/** Journaliza o delta físico e compacta o saldo de abertura dos meses seguintes. */
export function recordFurnitureOccupancy(
  ctx: FurnitureContext,
  change: OccupancyChange,
): void {
  if (!Number.isSafeInteger(change.delta_quantity))
    throw new Error("Movimento físico de mobiliário inválido.");
  if (!change.delta_quantity) return;
  const day = dayOf(ctx);
  const month = day.slice(0, 7);
  const { location, balance_id, stock_id, delta_quantity } = change;
  if (stock_id === "geral")
    ctx.tx.set(
      ctx.account.collection("general_months").doc(month),
      {
        month,
        delta: FieldValue.increment(delta_quantity),
      },
      { merge: true },
    );
  const id = key(ctx.operationId, stock_id, balance_id, location);
  ctx.tx.set(
    ctx.account.collection("occupancy_changes").doc(id),
    {
      customer_code: ctx.customer,
      operation_id: ctx.operationId,
      stock_id,
      balance_id,
      location,
      delta: FieldValue.increment(delta_quantity),
      day,
      month,
      recorded_at: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  ctx.tx.set(
    ctx.account.collection("occupancy_months").doc(key(month, location)),
    {
      month,
      location,
      delta: FieldValue.increment(delta_quantity),
    },
    { merge: true },
  );
}

export async function recordFurnitureTrip(
  ctx: FurnitureContext,
  tripId: string,
  stockId: string,
): Promise<void> {
  const ref = ctx.account.collection("billing_events").doc(key("trip", tripId));
  if ((await ctx.tx.get(ref)).exists) {
    ctx.tx.update(ref, { stock_ids: FieldValue.arrayUnion(stockId) });
    return;
  }
  ctx.tx.create(ref, {
    customer_code: ctx.customer,
    source: FURNITURE_SOURCES.trips,
    quantity: 1,
    trip_id: tripId,
    stock_ids: [stockId],
    month: dayOf(ctx).slice(0, 7),
    operation_id: ctx.operationId,
    recorded_at: FieldValue.serverTimestamp(),
  });
}

export function recordFurnitureMaintenance(
  ctx: FurnitureContext,
  serviceId: string,
  stockId: string,
): void {
  ctx.tx.create(
    ctx.account.collection("billing_events").doc(key("maintenance", serviceId)),
    {
      customer_code: ctx.customer,
      source: FURNITURE_SOURCES.maintenance,
      quantity: 1,
      service_id: serviceId,
      stock_id: stockId,
      month: dayOf(ctx).slice(0, 7),
      operation_id: ctx.operationId,
      recorded_at: FieldValue.serverTimestamp(),
    },
  );
}

type MetricDelta = { location: string; delta: number };
export type DailyChange = MetricDelta & {
  day: string;
  operation: string;
  seconds: number;
  nanos: number;
};

/**
 * Uma peça-dia é uma unidade do pico físico do cliente naquele dia. Cada
 * endereço físico ocupado conta uma posição-dia, mesmo se compartilhado
 * entre estoques lógicos. A mudança de endereço de uma mesma operação é atômica.
 */
export function furnitureStorageDays(
  opening: MetricDelta[],
  changes: DailyChange[],
  lastDay: string,
) {
  const positions = new Map<string, number>();
  function apply({ location, delta }: MetricDelta) {
    const amount = (positions.get(location) ?? 0) + delta;
    if (amount === 0) positions.delete(location);
    else positions.set(location, amount);
  }
  for (const entry of opening) apply(entry);
  let physical = [...positions.values()].reduce((sum, value) => sum + value, 0);
  let pieceDays = 0,
    positionDays = 0;
  const sorted = [...changes].sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.seconds - b.seconds ||
      a.nanos - b.nanos ||
      a.operation.localeCompare(b.operation),
  );
  let cursor = 0;
  for (let number = 1; number <= Number(lastDay.slice(-2)); number++) {
    const day = lastDay.slice(0, 8) + String(number).padStart(2, "0");
    const occupiedToday = new Set(positions.keys());
    let peak = physical;
    while (cursor < sorted.length && sorted[cursor].day === day) {
      const operation = sorted[cursor].operation;
      const changedPositions = new Set<string>();
      do {
        const change = sorted[cursor++];
        apply(change);
        physical += change.delta;
        changedPositions.add(change.location);
      } while (
        cursor < sorted.length &&
        sorted[cursor].day === day &&
        sorted[cursor].operation === operation
      );
      for (const location of changedPositions) {
        const count = positions.get(location) ?? 0;
        if (count < 0)
          throw new Error(
            "O histórico de ocupação do mobiliário tem saldo negativo.",
          );
        if (count > 0) occupiedToday.add(location);
      }
      peak = Math.max(peak, physical);
    }
    pieceDays += peak;
    positionDays += occupiedToday.size;
  }
  return {
    [FURNITURE_SOURCES.pieces]: pieceDays,
    [FURNITURE_SOURCES.positions]: positionDays,
  };
}

export async function loadFurnitureBillingMetrics(
  account: DocumentReference,
  month: string,
  transaction?: Transaction,
) {
  const accountSnapshot = transaction
    ? await transaction.get(account)
    : await account.get();
  if (!accountSnapshot.exists) return {};
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = String(
    new Date(Date.UTC(year, monthNumber, 0)).getUTCDate(),
  ).padStart(2, "0");
  const today = localDay.format(new Date());
  if (today.slice(0, 7) < month) return {};
  const through = today.slice(0, 7) === month ? today : month + "-" + lastDay;
  const reads = [
    account.collection("occupancy_months").where("month", "<", month),
    account.collection("occupancy_changes").where("month", "==", month),
    account.collection("billing_events").where("month", "==", month),
  ];
  const [opening, changes, services] = await Promise.all(
    reads.map((query) => (transaction ? transaction.get(query) : query.get())),
  );
  const initial = opening.docs.map((d) => ({
    location: d.get("location") as string,
    delta: d.get("delta") as number,
  }));
  const daily: DailyChange[] = changes.docs.map((d) => ({
    location: d.get("location"),
    delta: d.get("delta"),
    day: d.get("day"),
    operation: d.get("operation_id"),
    seconds: d.get("recorded_at").seconds,
    nanos: d.get("recorded_at").nanoseconds,
  }));
  const activatedAt = accountSnapshot.get("activated_at");
  if (activatedAt && typeof activatedAt.toDate === "function") {
    const activationDay = localDay.format(activatedAt.toDate());
    if (activationDay <= through) {
      const rows = account.collection("opening_occupancy");
      const snapshot = await (transaction ? transaction.get(rows) : rows.get());
      for (const doc of snapshot.docs) {
        const entry = {
          location: doc.get("location"),
          delta: doc.get("quantity"),
        };
        if (activationDay.slice(0, 7) < month) initial.push(entry);
        else
          daily.push({
            ...entry,
            day: activationDay,
            seconds: activatedAt.seconds,
            nanos: activatedAt.nanoseconds,
            operation: "opening",
          });
      }
    }
  }
  const metrics: Record<string, number> = furnitureStorageDays(
    initial,
    daily,
    through,
  );
  for (const d of services.docs) {
    const source = d.get("source");
    if (
      source === FURNITURE_SOURCES.trips ||
      source === FURNITURE_SOURCES.maintenance
    ) {
      metrics[source] = (metrics[source] ?? 0) + d.get("quantity");
    }
  }
  return metrics;
}

export function frozenFurnitureMetrics(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object") return {};
  const saved = value as Record<string, unknown>;
  const metrics: Record<string, number> = {};
  for (const field of Object.values(FURNITURE_SOURCES)) {
    if (
      typeof saved[field] === "number" &&
      Number.isSafeInteger(saved[field]) &&
      Number(saved[field]) >= 0
    ) {
      metrics[field] = Number(saved[field]);
    }
  }
  return metrics;
}

/** Só o estoque Geral é interno. A classificação posterior preserva o mês em que ele foi usado. */
export function markGeneralActivity(ctx: FurnitureContext): void {
  const month = dayOf(ctx).slice(0, 7);
  ctx.tx.set(
    ctx.account.collection("general_months").doc(month),
    { month, activity: true },
    { merge: true },
  );
}

export async function furnitureInvoiceStockIds(
  account: DocumentReference,
  tx: Transaction,
  month: string,
): Promise<string[] | null> {
  const pilot = await tx.get(account);
  const activated = pilot.get("activated_at");
  if (
    !activated?.toDate ||
    !pilot.get("enabled") ||
    localDay.format(activated.toDate()).slice(0, 7) >= month
  )
    return null;
  const months = account.collection("general_months");
  const [current, previous, opening, stocks] = await Promise.all([
    tx.get(months.doc(month)),
    tx.get(months.where("month", "<", month)),
    tx.get(account.collection("opening_occupancy")),
    customerStocks(tx, account.firestore, account.id),
  ]);
  if (current.exists) return null;
  const initial = opening.docs.reduce((n, doc) => {
    // O corte já classifica o estoque canônico quando a origem é comprovada.
    const stockId = doc.get("stock_id");
    return !stockId || stockId === "geral"
      ? n + Number(doc.get("quantity"))
      : n;
  }, 0);
  const carried = previous.docs.reduce(
    (n, doc) => n + Number(doc.get("delta") ?? 0),
    initial,
  );
  if (carried !== 0) return null;
  const ids = stocks
    .map((stock) => stock.stock_id)
    .filter((id) => id !== "geral")
    .sort();
  return ids.length ? ids : null;
}

export type FurnitureInvoice = {
  id: string;
  competencia: string;
  status: "emitido" | "pago";
  total_cents: number;
  linhas: {
    item: string;
    unidade: string | null;
    quantidade: number;
    total_cents: number;
  }[];
};

export async function furniturePublishedInvoices(
  ctx: FurnitureContext,
  stocks: { id: string }[],
) {
  if (ctx.role !== "cliente" || !ctx.scope.read?.length) return;
  const [access, grant] = await ctx.tx.getAll(
    ctx.db.collection("client_access").doc(ctx.customer),
    ctx.account.collection("grants").doc(ctx.uid),
  );
  if (
    grant.get("billing_consolidated") !== true ||
    !access.get("modules")?.includes("financeiro")
  )
    return;
  const permitted = new Set(ctx.scope.read);
  if (stocks.some((stock) => stock.id !== "geral" && !permitted.has(stock.id)))
    return;
  const period = localDay.format(new Date()).slice(0, 7);
  const [year, monthNo] = period.split("-").map(Number);
  const refs = Array.from({ length: 12 }, (_, index) => {
    const month = new Date(Date.UTC(year, monthNo - 2 - index, 1))
      .toISOString()
      .slice(0, 7);
    return ctx.db
      .collection("client_invoices")
      .doc(billingDocumentId(ctx.customer, month));
  });
  const docs = await ctx.tx.getAll(...refs);
  const invoices: FurnitureInvoice[] = [];
  for (const doc of docs) {
    const row = doc.data();
    if (
      !row ||
      row.customer_code !== ctx.customer ||
      !["emitido", "pago"].includes(row.status) ||
      !Array.isArray(row.furniture_stock_ids) ||
      !row.furniture_stock_ids.length ||
      !row.furniture_stock_ids.every(
        (id: string) => permitted.has(id) && id !== "geral",
      ) ||
      !Array.isArray(row.lines) ||
      !Number.isSafeInteger(row.total_cents)
    )
      continue;
    const charged = row.lines.filter(
      (line: Record<string, unknown>) => line.total_cents !== 0,
    );
    if (
      charged.some(
        (line: Record<string, unknown>) =>
          !Object.values(FURNITURE_SOURCES).some(
            (source) => source === line.auto_source,
          ) || !Number.isSafeInteger(line.total_cents),
      ) ||
      charged.reduce(
        (n: number, line: { total_cents: number }) => n + line.total_cents,
        0,
      ) !== row.total_cents
    )
      continue;
    invoices.push({
      id: doc.id,
      competencia: row.competencia,
      status: row.status,
      total_cents: row.total_cents,
      linhas: charged.map((line: Record<string, unknown>) => ({
        item: String(line.item),
        unidade: line.unidade == null ? null : String(line.unidade),
        quantidade: Number(line.qtde),
        total_cents: Number(line.total_cents),
      })),
    });
  }
  return { invoices };
}
