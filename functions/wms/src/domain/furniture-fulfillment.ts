import { FieldValue, type DocumentReference, type DocumentSnapshot } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import { furnitureDigest, furnitureId, type FurnitureContext } from "./furniture-context.js";
import { readCustomerStock } from "./customer-stocks.js";
import { recordFurnitureOccupancy, recordFurnitureTrip } from "./furniture-billing.js";
import { createEvent, createMovement, movementId } from "./operations.js";
import { commitRequestNumber, reserveRequestNumber } from "./request-numbers.js";

type Data = Record<string, unknown>;
type Allocation = { balance_id: string; quantity: number };
type Stored = { id: string; ref: DocumentReference; data: Data };

const id = z
  .string()
  .trim()
  .transform((value) => furnitureId(value, "identificador"));
const quantity = z.number().int().positive().max(1_000_000);
const condition = z.enum(["otimo", "bom", "ruim", "danificado"]);
const address = z.string().trim().min(1).max(500);
const projectInput = z.object({ name: z.string().trim().min(1).max(160), address, stock_id: id.optional() }).strict();
const reserveInput = z
  .object({
    stock_id: id,
    sku: id,
    quantity,
    project_id: id.optional(),
    asset_id: id.optional(),
    condition: condition.optional(),
    reservation_id: id.optional(),
  })
  .strict();
const releaseInput = z.object({ reservation_id: id, quantity }).strict();
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value + "T12:00:00Z");
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
  }, "Data inválida.");
const assets = z.array(id).min(1).max(100);
const shipmentItem = z.object({ reservation_id: id, quantity, asset_ids: assets.optional() }).strict();
const destinationFields = { destination: address, trip_id: id.optional(), date: date.optional() };
const shipmentInput = z.union([
  shipmentItem.extend(destinationFields).strict(),
  z.object({ ...destinationFields, items: z.array(shipmentItem).min(1).max(50) }).strict(),
]);
const pickInput = z.object({ reservation_id: id, asset_ids: assets }).strict();
const dispatchInput = z.object({ shipment_id: id, items: z.array(pickInput).max(50).optional() }).strict();
const cancelInput = z.object({ shipment_id: id }).strict();
const deliverInput = z
  .object({
    shipment_id: id,
    proof: z
      .string({ required_error: "Informe o comprovante da entrega." })
      .trim()
      .min(1, "Informe o comprovante da entrega.")
      .max(2000),
  })
  .strict();

function invalid(message: string): never {
  throw new HttpsError("invalid-argument", message);
}
function conflict(message: string): never {
  throw new HttpsError("failed-precondition", message);
}

function parse<T>(schema: z.ZodType<T>, data: Data): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    if (issue?.path[0] === "proof") invalid("Informe o comprovante da entrega (até 2.000 caracteres).");
    invalid("Dados inválidos: " + result.error.issues.map((item) => item.path.join(".") || item.message).join(", "));
  }
  return result.data;
}

function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) conflict("Quantidade de estoque inconsistente.");
  return value as number;
}

function allocations(data: Data): Allocation[] {
  const rows = data.allocations;
  if (!Array.isArray(rows)) conflict("A reserva não possui alocações válidas.");
  const result = rows.map((row) => {
    if (!row || typeof row.balance_id !== "string" || !row.balance_id || row.balance_id.includes("/"))
      conflict("Alocação de saldo inválida.");
    const units = count(row.quantity);
    if (!units) conflict("Alocação sem unidades.");
    return { balance_id: row.balance_id, quantity: units };
  });
  if (new Set(result.map((row) => row.balance_id)).size !== result.length || total(result) !== count(data.quantity)) {
    conflict("As alocações divergem da quantidade.");
  }
  return result;
}

function total(rows: Allocation[]): number {
  return rows.reduce((sum, row) => sum + row.quantity, 0);
}

function merge(rows: Allocation[], delta: Allocation, sign: 1 | -1): Allocation[] {
  const combined = new Map(rows.map((row) => [row.balance_id, row.quantity]));
  const next = (combined.get(delta.balance_id) ?? 0) + sign * delta.quantity;
  if (next < 0) conflict("Quantidade superior à alocada.");
  if (next) combined.set(delta.balance_id, next);
  else combined.delete(delta.balance_id);
  return [...combined].map(([balance_id, quantity]) => ({ balance_id, quantity }));
}

function split(rows: Allocation[], units: number): { selected: Allocation[]; remaining: Allocation[] } {
  if (total(rows) < units) conflict("A quantidade excede a reserva disponível.");
  const selected: Allocation[] = [],
    remaining: Allocation[] = [];
  for (const row of rows) {
    const take = Math.min(row.quantity, units);
    if (take) selected.push({ ...row, quantity: take });
    if (row.quantity > take) remaining.push({ ...row, quantity: row.quantity - take });
    units -= take;
  }
  return { selected, remaining };
}

export function furnitureReservationRecord(input: {
  stock_id: string;
  project_id?: string | null;
  sku: string;
  asset_id?: string | null;
  condition?: string | null;
  allocations: Allocation[];
  uid: string;
}) {
  const units = total(input.allocations);
  return {
    stock_id: input.stock_id,
    project_id: input.project_id ?? null,
    sku: input.sku,
    asset_id: input.asset_id ?? null,
    condition: input.condition ?? null,
    allocations: input.allocations,
    quantity: units,
    initial_quantity: units,
    status: "active",
    created_by: input.uid,
    created_at: FieldValue.serverTimestamp(),
    updated_at: FieldValue.serverTimestamp(),
  };
}

function reservationUpdate(rows: Allocation[], emptyStatus: string) {
  const units = total(rows);
  return {
    allocations: rows,
    quantity: units,
    status: units ? "active" : emptyStatus,
    updated_at: FieldValue.serverTimestamp(),
  };
}

function stored(snapshot: DocumentSnapshot, missing: string): Stored {
  if (!snapshot.exists) throw new HttpsError("not-found", missing);
  return { id: snapshot.id, ref: snapshot.ref, data: snapshot.data()! };
}

async function read(ctx: FurnitureContext, collection: string, key: string, missing: string) {
  return stored(await ctx.tx.get(ctx.account.collection(collection).doc(key)), missing);
}

function requireOperatingStock(ctx: FurnitureContext, key: string) {
  ctx.stock(key, true);
  if (key === "geral") conflict("Classifique o saldo em um estoque da área antes de movimentar.");
}

async function stock(ctx: FurnitureContext, key: string) {
  requireOperatingStock(ctx, key);
  return readCustomerStock(ctx.tx, ctx.db, ctx.customer, key);
}

async function scoped(ctx: FurnitureContext, collection: string, key: string, missing: string) {
  const row = await read(ctx, collection, key, missing);
  requireOperatingStock(ctx, String(row.data.stock_id));
  return row;
}

function derivedId(ctx: FurnitureContext, kind: string) {
  return kind + "_" + furnitureDigest([ctx.customer, ctx.operationId]).slice(0, 28);
}

function history(ctx: FurnitureContext, action: string, stockId: string | null, entityId: string, details: Data) {
  const ref = ctx.account.collection("history").doc(ctx.operationId);
  ctx.tx.set(
    ref,
    {
      action,
      stock_id: stockId,
      entity_id: entityId,
      ...details,
      actor_uid: ctx.uid,
      created_at: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  createEvent(
    ctx.tx,
    ctx.db,
    derivedId(ctx, "evt_furniture"),
    {
      type: "furniture." + action,
      title: (
        {
          "project.create": "Obra cadastrada",
          reserve: "Mobiliário reservado",
          release: "Reserva liberada",
          "shipment.create": "Retirada solicitada",
          "shipment.dispatch": "Mobiliário despachado",
          "shipment.deliver": "Mobiliário entregue",
          "shipment.cancel": "Retirada cancelada",
        } as Record<string, string>
      )[action],
      entity_type: "mobiliario",
      entity_id: entityId,
      customer_code: ctx.customer,
      stock_id: stockId ?? undefined,
      stock_name: typeof details.stock_name === "string" ? details.stock_name : undefined,
      payload: { stock_id: stockId, ...details },
      source: "functions_furniture",
    },
    { uid: ctx.uid, role: ctx.role },
  );
}

async function createProject(ctx: FurnitureContext, data: Data) {
  const input = parse(projectInput, data);
  let stockId = input.stock_id;
  if (!stockId && ctx.role === "cliente") {
    if (ctx.scope.write?.length !== 1) invalid("Escolha o estoque de origem da obra.");
    stockId = ctx.scope.write[0];
  }
  if (stockId) await stock(ctx, stockId);
  else ctx.internal();
  const project_id = derivedId(ctx, "project");
  ctx.tx.create(ctx.account.collection("projects").doc(project_id), {
    name: input.name,
    address: input.address,
    stock_id: stockId ?? null,
    stock_ids: stockId ? [stockId] : [],
    status: "active",
    created_by: ctx.uid,
    created_at: FieldValue.serverTimestamp(),
  });
  history(ctx, "project.create", stockId ?? null, project_id, { project_id, name: input.name });
  return { project_id, stock_id: stockId ?? null };
}

export async function checkFurnitureProject(ctx: FurnitureContext, projectId: string | undefined, stockId: string) {
  if (!projectId) return;
  const project = await read(ctx, "projects", projectId, "Obra não encontrada.");
  const stockIds = Array.isArray(project.data.stock_ids) ? (project.data.stock_ids as string[]) : [];
  if (project.data.status === "closed" || project.data.status === "archived") conflict("A obra está encerrada.");
  if (stockIds.includes(stockId)) return;
  if (!stockIds.length) {
    ctx.internal();
    return project.ref;
  }
  const accessible = stockIds.some(
    (value) =>
      (ctx.role !== "cliente" || value !== "geral") && (ctx.scope.write === null || ctx.scope.write.includes(value)),
  );
  if (!accessible) throw new HttpsError("permission-denied", "Sem acesso à obra.");
  return project.ref;
}

type Balance = { id: string; ref: DocumentReference; data: Data; available: number; delta: number };

function stockBalance(doc: DocumentSnapshot): Balance {
  const row = stored(doc, "Saldo físico não encontrado.");
  const available = count(row.data.quantity) - count(row.data.reserved ?? 0) - count(row.data.blocked ?? 0);
  if (available < 0) conflict("O saldo reservado ou bloqueado excede o físico.");
  return { ...row, available, delta: 0 };
}

async function readBalances(ctx: FurnitureContext, stockId: string, sku: string) {
  const result = await ctx.tx.get(
    ctx.account.collection("balances").where("stock_id", "==", stockId).where("sku", "==", sku),
  );
  return new Map(result.docs.map((doc) => [doc.id, stockBalance(doc)]));
}

function selectFree(balances: Map<string, Balance>, units: number, wanted?: string): Allocation[] {
  const rows = [...balances.values()]
    .filter((row) => !wanted || row.data.condition === wanted)
    .sort((left, right) => Number(Boolean(left.data.asset_id)) - Number(Boolean(right.data.asset_id)));
  const candidates = rows
    .map((row) => ({ balance_id: row.id, quantity: row.available - row.delta }))
    .filter((row) => row.quantity > 0);
  if (total(candidates) < units) conflict("Estoque disponível insuficiente para a condição solicitada.");
  const { selected } = split(candidates, units);
  if (selected.length > 100) invalid("Separe esta reserva em lotes com até 100 linhas físicas.");
  return selected;
}

function addDelta(balances: Map<string, Balance>, row: Allocation, sign: 1 | -1) {
  const balance = balances.get(row.balance_id);
  if (!balance) conflict("A alocação não corresponde ao estoque e SKU da reserva.");
  balance.delta += sign * row.quantity;
  const reserved = count(balance.data.reserved ?? 0) + balance.delta;
  if (reserved < 0 || balance.delta > balance.available) conflict("O saldo da reserva mudou. Atualize o estoque.");
}

function persistDeltas(ctx: FurnitureContext, balances: Map<string, Balance>) {
  for (const row of balances.values()) {
    if (row.delta)
      ctx.tx.update(row.ref, {
        reserved: count(row.data.reserved ?? 0) + row.delta,
        updated_at: FieldValue.serverTimestamp(),
      });
  }
}

async function reserve(ctx: FurnitureContext, data: Data) {
  const input = parse(reserveInput, data);
  if (input.asset_id && input.quantity !== 1) invalid("A reserva de um patrimônio tem quantidade 1.");
  if (input.reservation_id && !input.asset_id) invalid("Escolha o patrimônio para converter a reserva.");
  await stock(ctx, input.stock_id);
  const previous = input.reservation_id
    ? await scoped(ctx, "reservations", input.reservation_id, "Reserva não encontrada.")
    : undefined;
  if (
    previous &&
    (previous.data.stock_id !== input.stock_id ||
      previous.data.sku !== input.sku ||
      previous.data.asset_id ||
      previous.data.status !== "active" ||
      (input.project_id && previous.data.project_id !== input.project_id))
  )
    conflict("Escolha uma reserva por quantidade da mesma obra, estoque e SKU.");
  const projectId = input.project_id ?? (previous?.data.project_id as string | undefined) ?? undefined;
  const projectToExtend = await checkFurnitureProject(ctx, projectId, input.stock_id);
  const balances = await readBalances(ctx, input.stock_id, input.sku);
  const wanted = input.condition ?? (previous?.data.condition as string | undefined);
  let selected: Allocation[];
  let previousRemaining: Allocation[] | undefined;
  let replacement: { ref: DocumentReference; allocations: Allocation[] } | undefined;
  if (input.asset_id) {
    const asset = balances.get(input.asset_id);
    if (
      !asset ||
      asset.data.asset_id !== asset.id ||
      count(asset.data.quantity) !== 1 ||
      count(asset.data.blocked ?? 0)
    )
      conflict("O patrimônio não está disponível neste estoque.");
    if (
      (wanted && wanted !== asset.data.condition) ||
      (previous?.data.condition && previous.data.condition !== asset.data.condition)
    )
      conflict("O patrimônio está em outra condição.");
    const desired = { balance_id: asset.id, quantity: 1 };
    if (previous) {
      const existing = allocations(previous.data);
      const source =
        existing.find((r) => r.balance_id === asset.id) ??
        existing.find((r) => balances.get(r.balance_id)?.data.condition === asset.data.condition);
      if (!source) conflict("A condição do patrimônio não corresponde às unidades reservadas.");
      const one = { balance_id: source.balance_id, quantity: 1 };
      previousRemaining = merge(existing, one, -1);
      addDelta(balances, one, -1);
    }
    if (asset.available - asset.delta < 1) {
      const others = await ctx.tx.get(
        ctx.account.collection("reservations").where("stock_id", "==", input.stock_id).where("sku", "==", input.sku),
      );
      const owner = others.docs.find((doc) => {
        const value = doc.data();
        return (
          doc.id !== previous?.id &&
          value.status === "active" &&
          !value.asset_id &&
          allocations(value).some((line) => line.balance_id === asset.id)
        );
      });
      if (!owner) conflict("O patrimônio já está comprometido com outra retirada ou reserva específica.");
      const replacementRow = selectFree(balances, 1, String(asset.data.condition))[0]!;
      addDelta(balances, replacementRow, 1);
      addDelta(balances, desired, -1);
      replacement = {
        ref: owner.ref,
        allocations: merge(merge(allocations(owner.data()), desired, -1), replacementRow, 1),
      };
    }
    selected = [desired];
  } else {
    selected = selectFree(balances, input.quantity, wanted);
  }
  for (const row of selected) addDelta(balances, row, 1);
  persistDeltas(ctx, balances);
  if (projectToExtend) ctx.tx.update(projectToExtend, { stock_ids: FieldValue.arrayUnion(input.stock_id) });
  if (previousRemaining && previous) ctx.tx.update(previous.ref, reservationUpdate(previousRemaining, "converted"));
  if (replacement)
    ctx.tx.update(replacement.ref, { allocations: replacement.allocations, updated_at: FieldValue.serverTimestamp() });
  const reservation_id = derivedId(ctx, "reserve");
  ctx.tx.create(
    ctx.account.collection("reservations").doc(reservation_id),
    furnitureReservationRecord({
      ...input,
      project_id: projectId,
      condition: wanted ?? (input.asset_id ? String(balances.get(input.asset_id)!.data.condition) : null),
      allocations: selected,
      uid: ctx.uid,
    }),
  );
  history(ctx, "reserve", input.stock_id, reservation_id, {
    reservation_id,
    project_id: projectId ?? null,
    sku: input.sku,
    quantity: input.quantity,
    asset_id: input.asset_id ?? null,
    converted_from: previous?.id ?? null,
    reallocated_reservation_id: replacement?.ref.id ?? null,
  });
  return { reservation_id, stock_id: input.stock_id };
}

async function release(ctx: FurnitureContext, data: Data) {
  const input = parse(releaseInput, data);
  const reservation = await scoped(ctx, "reservations", input.reservation_id, "Reserva não encontrada.");
  if (reservation.data.status !== "active") conflict("A reserva não possui saldo livre para liberação.");
  const stockId = String(reservation.data.stock_id);
  const sku = String(reservation.data.sku);
  const { selected, remaining } = split(allocations(reservation.data), input.quantity);
  const balances = await readBalances(ctx, stockId, sku);
  for (const row of selected) addDelta(balances, row, -1);
  persistDeltas(ctx, balances);
  ctx.tx.update(reservation.ref, reservationUpdate(remaining, "released"));
  history(ctx, "release", stockId, reservation.id, {
    reservation_id: reservation.id,
    sku,
    project_id: reservation.data.project_id ?? null,
    quantity: input.quantity,
    released_quantity: input.quantity,
    remaining_quantity: total(remaining),
  });
  return { stock_id: stockId, reservation_id: reservation.id, quantity: total(remaining) };
}

type ShipmentItem = {
  reservation_id: string;
  sku: string;
  asset_id: string | null;
  quantity: number;
  allocations: Allocation[];
};

function combinedAllocations(items: ShipmentItem[]): Allocation[] {
  let result: Allocation[] = [];
  for (const item of items) {
    for (const line of item.allocations) result = merge(result, line, 1);
  }
  if (result.length > 100) invalid("Cada remessa pode conter até 100 linhas físicas.");
  return result;
}

function shipmentItems(data: Data): ShipmentItem[] {
  // As primeiras remessas tinham uma única reserva no documento.
  const raw = Array.isArray(data.items) ? data.items : [data];
  const items = raw.map((item: Data) => {
    if (typeof item.reservation_id !== "string" || typeof item.sku !== "string")
      conflict("A retirada possui uma linha sem reserva ou SKU.");
    return {
      reservation_id: item.reservation_id,
      sku: item.sku,
      asset_id: item.asset_id ? String(item.asset_id) : null,
      quantity: count(item.quantity),
      allocations: allocations(item),
    };
  });
  const rows = combinedAllocations(items);
  if (!items.length || !rows.length || total(rows) !== count(data.quantity))
    conflict("As linhas divergem da quantidade da retirada.");
  return items;
}

type ReservationState = { row: Stored; remaining: Allocation[]; changed: boolean };

async function pickingStock(
  ctx: FurnitureContext,
  stockId: string,
  requested: ShipmentItem[],
  selections: Map<string, string[]>,
  current: Map<string, ReservationState>,
) {
  const balances = new Map<string, Balance>();
  if (selections.size) {
    const skus = [...new Set(requested.map((item) => item.sku))];
    const groups = await Promise.all(skus.map((sku) => readBalances(ctx, stockId, sku)));
    for (const rows of groups) for (const [key, row] of rows) balances.set(key, row);
  } else {
    const refs = combinedAllocations(requested).map((line) => ctx.account.collection("balances").doc(line.balance_id));
    for (const doc of await ctx.tx.getAll(...refs)) balances.set(doc.id, stockBalance(doc));
  }
  for (const item of requested) {
    for (const line of item.allocations) {
      const balance = balances.get(line.balance_id);
      if (balance?.data.sku !== item.sku || balance.data.stock_id !== stockId)
        conflict("A reserva aponta para saldo de outro estoque ou SKU.");
    }
  }
  if (!selections.size) return balances;

  // Antes de escolher as identificações, solta somente a parcela desta
  // remessa. As reservas de outras etapas continuam comprometidas.
  const needed = new Map<string, Map<unknown, number>>();
  const ownerRows = new Map(current);
  for (const item of requested) {
    const chosen = selections.get(item.reservation_id);
    if (!chosen) continue;
    if (chosen.length !== item.quantity || new Set(chosen).size !== chosen.length)
      invalid("Informe um patrimônio diferente por unidade.");
    if (item.asset_id && (chosen.length !== 1 || chosen[0] !== item.asset_id))
      conflict("O patrimônio difere da reserva específica.");
    const conditions = new Map<unknown, number>();
    for (const row of item.allocations) {
      const balance = balances.get(row.balance_id);
      if (!balance) conflict("A peça reservada não pertence ao estoque.");
      conditions.set(balance.data.condition, (conditions.get(balance.data.condition) ?? 0) + row.quantity);
      addDelta(balances, row, -1);
    }
    needed.set(item.reservation_id, conditions);
  }
  // Uma reserva genérica pode trocar de peça, desde que haja saldo livre do
  // mesmo SKU e condição. Aqui também entram as sobras das reservas do pedido.
  const actorSelected = new Set([...selections.values()].flat());
  if (actorSelected.size !== [...selections.values()].flat().length)
    invalid("A mesma peça foi indicada em duas linhas.");
  const itemsToRebalance = [...new Set(requested.filter((i) => selections.has(i.reservation_id)).map((i) => i.sku))];
  for (const sku of itemsToRebalance) {
    const rows = await ctx.tx.get(
      ctx.account.collection("reservations").where("stock_id", "==", stockId).where("sku", "==", sku),
    );
    for (const snap of rows.docs) {
      const row = stored(snap, "Reserva ausente.");
      if (row.data.status === "active" && !row.data.asset_id && !ownerRows.has(snap.id)) {
        ownerRows.set(snap.id, { row, remaining: allocations(row.data), changed: false });
      }
    }
  }
  for (const item of requested) {
    const chosen = selections.get(item.reservation_id);
    if (!chosen) continue;
    const conditions = needed.get(item.reservation_id)!;
    const next: Allocation[] = [];
    for (const key of chosen) {
      const asset = balances.get(key);
      if (
        !asset ||
        asset.data.sku !== item.sku ||
        asset.data.asset_id !== key ||
        count(asset.data.quantity) !== 1 ||
        count(asset.data.blocked ?? 0)
      )
        conflict("Patrimônio indisponível para esta retirada.");
      const stillNeeded = conditions.get(asset.data.condition) ?? 0;
      if (stillNeeded <= 0) conflict("A condição do patrimônio difere da reserva.");
      conditions.set(asset.data.condition, stillNeeded - 1);
      const target = { balance_id: key, quantity: 1 };
      if (asset.available - asset.delta < 1) {
        const owner = [...ownerRows.values()].find(
          (state) => !state.row.data.asset_id && state.remaining.some((r) => r.balance_id === key),
        );
        if (!owner) conflict("O patrimônio está comprometido com outra remessa ou reserva específica.");
        const equivalent = [...balances.values()].find(
          (row) =>
            row.available > row.delta &&
            row.data.sku === item.sku &&
            row.data.condition === asset.data.condition &&
            !actorSelected.has(row.id),
        );
        if (!equivalent) conflict("Não há unidade equivalente para substituir o patrimônio reservado.");
        const replacement = { balance_id: equivalent.id, quantity: 1 };
        addDelta(balances, target, -1);
        addDelta(balances, replacement, 1);
        owner.remaining = merge(merge(owner.remaining, target, -1), replacement, 1);
        owner.changed = true;
        current.set(owner.row.id, owner);
      }
      addDelta(balances, target, 1);
      next.push(target);
    }
    item.allocations = next;
  }
  return balances;
}

function syncWmsOrder(ctx: FurnitureContext, shipmentId: string, data: Data, items: ShipmentItem[], status: string) {
  const number = String(data.order_number ?? shipmentId);
  const states: Record<string, string> = {
    planned: "PENDENTE",
    dispatched: "EXPEDIDO",
    delivered: "ENTREGUE",
    cancelled: "CANCELADO",
  };
  const now = FieldValue.serverTimestamp();
  const common = {
    order_id: shipmentId,
    order_number: number,
    customer_code: ctx.customer,
    stock_id: data.stock_id,
    stock_name: data.stock_name || data.stock_id,
    furniture_stock_id: data.stock_id,
    furniture_shipment_id: shipmentId,
    furniture_project_id: data.project_id ?? null,
    trip_id: data.trip_id,
    source: "furniture_shipment",
    updated_at: now,
  };
  const hasLeft = status === "dispatched" || status === "delivered";
  const products = [...new Set(items.map((item) => item.sku))];
  ctx.tx.set(
    ctx.db.collection("orders").doc(shipmentId),
    {
      ...common,
      id: shipmentId,
      cod_cliente: ctx.customer,
      num_pedido: number,
      status: states[status],
      canal: "Mobiliário",
      produto: products.join(", "),
      qtd_solic: data.quantity,
      qtd_sep: hasLeft ? data.quantity : 0,
      item_count: items.length,
      destination: data.destination,
      due_at: data.date ?? null,
      ...(status === "planned" && { created_at: now, data_solic: new Date().toISOString() }),
      ...(status === "dispatched" && { dispatched_at: now, data_exped: new Date().toISOString() }),
      ...(status === "delivered" && { delivered_at: now, proof_reference: data.proof }),
      ...(status === "cancelled" && { cancelled_at: now }),
    },
    { merge: true },
  );
  items.forEach((item, index) => {
    const ref = ctx.db.collection("order_items").doc(shipmentId + "_" + (index + 1));
    ctx.tx.set(
      ref,
      {
        ...common,
        id: ref.id,
        line_number: index + 1,
        sku_code: item.sku,
        requested_qty: item.quantity,
        allocated_qty: status === "cancelled" ? 0 : item.quantity,
        picked_qty: hasLeft ? item.quantity : 0,
        reservation_id: item.reservation_id,
        allocations: item.allocations,
        status,
        ...(status === "planned" && { created_at: now }),
      },
      { merge: true },
    );
  });
}

async function createShipment(ctx: FurnitureContext, data: Data) {
  const input = parse(shipmentInput, data);
  const lines = "items" in input ? input.items : [input];
  if (new Set(lines.map((line) => line.reservation_id)).size !== lines.length)
    invalid("Agrupe cada reserva em uma só linha da retirada.");
  const states = new Map<string, ReservationState>();
  const selections = new Map<string, string[]>();
  const items: ShipmentItem[] = [];
  let stockId = "";
  let projectId: unknown = null;
  for (const line of lines) {
    const res = await scoped(ctx, "reservations", line.reservation_id, "Reserva não encontrada.");
    if (res.data.status !== "active") conflict("A reserva não possui saldo para retirada.");
    if (stockId && (stockId !== res.data.stock_id || projectId !== (res.data.project_id ?? null)))
      conflict("Uma remessa deve sair do mesmo estoque e atender à mesma obra.");
    stockId = String(res.data.stock_id);
    projectId = res.data.project_id ?? null;
    let existing = allocations(res.data);
    if (line.asset_ids) {
      const preferred = new Set(line.asset_ids);
      existing = [...existing].sort(
        (a, b) => Number(preferred.has(b.balance_id)) - Number(preferred.has(a.balance_id)),
      );
      selections.set(res.id, line.asset_ids);
    }
    const { selected, remaining } = split(existing, line.quantity);
    states.set(res.id, { row: res, remaining, changed: true });
    items.push({
      reservation_id: res.id,
      sku: String(res.data.sku),
      quantity: line.quantity,
      asset_id: res.data.asset_id ? String(res.data.asset_id) : null,
      allocations: selected,
    });
  }
  const balances = await pickingStock(ctx, stockId, items, selections, states);
  const all = combinedAllocations(items);
  for (const line of all) {
    const balance = balances.get(line.balance_id);
    if (!balance || count(balance.data.reserved ?? 0) + balance.delta < line.quantity)
      conflict("As unidades reservadas já não estão no estoque.");
  }
  const origin = await stock(ctx, stockId);
  const number = await reserveRequestNumber(ctx.tx, ctx.db, ctx.customer, "PED");
  const shipment_id = derivedId(ctx, "ship");
  const products = new Set(items.map((item) => item.sku));
  const details = {
    shipment_id,
    order_id: shipment_id,
    order_number: number.number,
    stock_id: stockId,
    stock_name: origin.name,
    project_id: projectId,
    reservation_id: items.length === 1 ? items[0]!.reservation_id : null,
    sku: products.size === 1 ? items[0]!.sku : "",
    quantity: total(all),
    trip_id: input.trip_id ?? shipment_id,
    destination: input.destination,
    date: input.date ?? null,
  };
  commitRequestNumber(ctx.tx, number, ctx.customer, "PED");
  persistDeltas(ctx, balances);
  for (const { row, remaining, changed } of states.values()) {
    if (changed) ctx.tx.update(row.ref, reservationUpdate(remaining, "allocated"));
  }
  ctx.tx.create(ctx.account.collection("shipments").doc(shipment_id), {
    ...details,
    items,
    status: "planned",
    allocations: all,
    asset_id: items.length === 1 ? items[0]!.asset_id : null,
    created_at: FieldValue.serverTimestamp(),
    created_by: ctx.uid,
    updated_at: FieldValue.serverTimestamp(),
  });
  syncWmsOrder(ctx, shipment_id, details, items, "planned");
  history(ctx, "shipment.create", stockId, shipment_id, details);
  return { shipment_id, order_id: shipment_id, order_number: number.number, stock_id: stockId, status: "planned" };
}

async function cancelShipment(ctx: FurnitureContext, items: ShipmentItem[], data: Data) {
  const restored: Array<{ ref: DocumentReference; rows: Allocation[] }> = [];
  for (const item of items) {
    const reservation = await scoped(ctx, "reservations", item.reservation_id, "Reserva não encontrada.");
    if (
      reservation.data.stock_id !== data.stock_id ||
      reservation.data.sku !== item.sku ||
      (reservation.data.project_id ?? null) !== (data.project_id ?? null)
    )
      conflict("A retirada não corresponde à reserva.");
    let rows = allocations(reservation.data);
    for (const line of item.allocations) rows = merge(rows, line, 1);
    restored.push({ ref: reservation.ref, rows });
  }
  for (const entry of restored) ctx.tx.update(entry.ref, reservationUpdate(entry.rows, "active"));
}

type DispatchLine = {
  area_m2?: number;
  balance_id: string;
  location: string;
  before: number;
  after: number;
  quantity: number;
  sku: string;
};
async function dispatchShipment(
  ctx: FurnitureContext,
  shipment: Stored,
  items: ShipmentItem[],
  choices: z.infer<typeof pickInput>[],
) {
  const stockId = String(shipment.data.stock_id);
  const selections = new Map(choices.map((item) => [item.reservation_id, item.asset_ids]));
  if (
    selections.size !== choices.length ||
    [...selections.keys()].some((key) => !items.some((line) => line.reservation_id === key))
  )
    invalid("Selecione uma linha válida de separação.");
  const modified = new Map<string, ReservationState>();
  const balances = await pickingStock(ctx, stockId, items, selections, modified);
  const all = combinedAllocations(items);
  const dispatch: DispatchLine[] = [];
  for (const line of all) {
    const row = balances.get(line.balance_id);
    if (
      !row ||
      count(row.data.reserved ?? 0) + row.delta < line.quantity ||
      count(row.data.quantity) < line.quantity ||
      (row.data.asset_id && (line.quantity !== 1 || row.data.asset_id !== row.id))
    )
      conflict("A retirada diverge do saldo reservado.");
    const before = count(row.data.quantity);
    dispatch.push({
      ...line,
      sku: String(row.data.sku),
      location: String(row.data.location),
      before,
      after: before - line.quantity,
      ...(typeof row.data.area_m2 === "number" && { area_m2: (row.data.area_m2 * line.quantity) / before }),
    });
  }
  await recordFurnitureTrip(ctx, String(shipment.data.trip_id), stockId);
  for (const state of modified.values()) ctx.tx.update(state.row.ref, reservationUpdate(state.remaining, "allocated"));
  for (const line of dispatch) {
    const row = balances.get(line.balance_id)!;
    ctx.tx.update(row.ref, {
      quantity: line.after,
      ...(typeof row.data.area_m2 === "number" && { area_m2: (row.data.area_m2 * line.after) / line.before }),
      reserved: count(row.data.reserved ?? 0) + row.delta - line.quantity,
      updated_at: FieldValue.serverTimestamp(),
    });
    row.delta = 0;
    recordFurnitureOccupancy(ctx, {
      balance_id: row.id,
      location: line.location,
      delta_quantity: -line.quantity,
      stock_id: stockId,
    });
  }
  persistDeltas(ctx, balances);
  ctx.tx.update(shipment.ref, { items, allocations: all, dispatch_lines: dispatch });
}

function deliverShipment(ctx: FurnitureContext, record: Data, items: ShipmentItem[], shipment: Stored) {
  const now = new Date().toISOString();
  const dispatch = record.dispatch_lines as DispatchLine[] | undefined;
  const lines = combinedAllocations(items);
  if (!Array.isArray(dispatch) || dispatch.length !== lines.length)
    conflict("Não foi possível localizar o despacho físico.");
  for (const line of lines) {
    const movement = dispatch.find((entry) => entry.balance_id === line.balance_id);
    if (
      !movement ||
      movement.quantity !== line.quantity ||
      count(movement.before) - count(movement.after) !== line.quantity
    )
      conflict("As unidades entregues divergem do despacho.");
    createMovement(
      ctx.tx,
      ctx.db,
      movementId(derivedId(ctx, "mob_delivery"), line.balance_id),
      {
        type: "SAIDA",
        quantity: line.quantity,
        customerCode: ctx.customer,
        stockId: String(record.stock_id),
        skuCode: movement.sku || String(record.sku),
        locationId: movement.location,
        beforeQty: movement.before,
        afterQty: movement.after,
        source: "furniture_delivery",
        occurredAt: now,
        entity: {
          furniture_stock_id: record.stock_id,
          furniture_balance_id: line.balance_id,
          order_id: shipment.id,
          shipment_id: shipment.id,
          project_id: record.project_id ?? null,
          trip_id: record.trip_id,
        },
      },
      { uid: ctx.uid, role: ctx.role },
    );
  }
}

async function advanceShipment(ctx: FurnitureContext, action: string, data: Data) {
  if (action !== "shipment.cancel") ctx.internal();
  const input =
    action === "shipment.deliver"
      ? parse(deliverInput, data)
      : action === "shipment.dispatch"
        ? parse(dispatchInput, data)
        : parse(cancelInput, data);
  const shipment = await scoped(ctx, "shipments", input.shipment_id, "Retirada não encontrada.");
  const record = shipment.data;
  const stockId = String(record.stock_id);
  const required = action === "shipment.deliver" ? "dispatched" : "planned";
  if (record.status !== required) conflict("A retirada já avançou ou foi cancelada. Atualize a tela.");
  const items = shipmentItems(record);
  let status: string;
  const proof = "proof" in input ? input.proof : undefined;
  if (action === "shipment.cancel") {
    await cancelShipment(ctx, items, record);
    status = "cancelled";
  } else if (action === "shipment.dispatch") {
    await dispatchShipment(
      ctx,
      shipment,
      items,
      "items" in input ? ((input.items as z.infer<typeof pickInput>[]) ?? []) : [],
    );
    status = "dispatched";
  } else {
    deliverShipment(ctx, record, items, shipment);
    status = "delivered";
  }
  ctx.tx.update(shipment.ref, {
    status,
    [status + "_at"]: FieldValue.serverTimestamp(),
    [status + "_by"]: ctx.uid,
    ...(proof ? { proof } : {}),
    updated_at: FieldValue.serverTimestamp(),
  });
  syncWmsOrder(ctx, shipment.id, { ...record, proof }, items, status);
  history(ctx, action, stockId, shipment.id, {
    shipment_id: shipment.id,
    order_id: shipment.id,
    project_id: record.project_id ?? null,
    stock_name: record.stock_name || stockId,
    sku: record.sku,
    trip_id: record.trip_id,
    quantity: record.quantity,
    destination: record.destination,
    status,
  });
  return { shipment_id: shipment.id, order_id: shipment.id, stock_id: stockId, status };
}

export async function fulfillFurniture(
  ctx: FurnitureContext,
  action: string,
  data: Data,
): Promise<Record<string, unknown>> {
  switch (action) {
    case "project.create":
      return createProject(ctx, data);
    case "reserve":
      return reserve(ctx, data);
    case "release":
      return release(ctx, data);
    case "shipment.create":
      return createShipment(ctx, data);
    case "shipment.dispatch":
    case "shipment.deliver":
    case "shipment.cancel":
      return advanceShipment(ctx, action, data);
    default:
      invalid("Operação de mobiliário desconhecida.");
  }
}
