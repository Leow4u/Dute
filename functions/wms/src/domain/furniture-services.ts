import {
  FieldValue,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";
import { furnitureId, type FurnitureContext } from "./furniture-context.js";
import {
  recordFurnitureMaintenance,
  recordFurnitureOccupancy,
} from "./furniture-billing.js";
import {
  furniturePhotoPath,
  furnitureStorageLocation,
} from "./furniture-receiving.js";
import { createMovement } from "./operations.js";

const id = z.string().transform((v) => furnitureId(v, "mobiliário"));
const qty = z.number().int().positive().max(1_000_000);
const notes = z.string().trim().max(2000).optional();
const condition = z.enum(["otimo", "bom", "ruim", "danificado"]);
const request = z
  .object({
    stock_id: id,
    balance_id: id,
    kind: z.enum(["return", "maintenance", "discard"]),
    quantity: qty,
    shipment_id: id.optional(),
    notes,
  })
  .strict();
const change = z
  .object({
    service_id: id,
    notes,
    condition: condition.optional(),
    location: id.optional(),
    photo: z.string().trim().max(600).optional(),
  })
  .strict();
const stamp = () => FieldValue.serverTimestamp();
function conflict(message: string): never {
  throw new HttpsError("failed-precondition", message);
}
function row(snap: DocumentSnapshot, label: string) {
  const data = snap.data();
  if (!data) throw new HttpsError("not-found", label + " não encontrado.");
  return data;
}

function movement(
  ctx: FurnitureContext,
  serviceId: string,
  service: DocumentData,
  balance: DocumentData,
  incoming: boolean,
  location: string,
  previousQuantity: number,
) {
  createMovement(
    ctx.tx,
    ctx.db,
    "furniture_service_" + serviceId,
    {
      type: incoming ? "ENTRADA" : "SAIDA",
      quantity: service.quantity,
      customerCode: ctx.customer,
      stockId: service.stock_id,
      skuCode: balance.sku,
      productName: balance.name,
      locationId: location,
      beforeQty: previousQuantity,
      afterQty:
        previousQuantity + (incoming ? service.quantity : -service.quantity),
      source: incoming ? "furniture_return" : "furniture_discard",
      occurredAt: new Date().toISOString(),
      entity: {
        furniture_stock_id: service.stock_id,
        service_id: serviceId,
        asset_id: balance.asset_id ?? null,
        // Descarte é baixa autorizada, sem expedição nem transporte ao cliente.
        ...(incoming ? {} : { billable: false }),
      },
    },
    { uid: ctx.uid, role: ctx.role },
  );
}

async function open(ctx: FurnitureContext, data: z.infer<typeof request>) {
  ctx.stock(data.stock_id, true);
  if (data.stock_id === "geral")
    conflict(
      "Classifique o saldo em um estoque da área antes de solicitar um serviço.",
    );
  const balanceRef = ctx.account.collection("balances").doc(data.balance_id);
  const balance = row(await ctx.tx.get(balanceRef), "Saldo");
  if (balance.stock_id !== data.stock_id)
    conflict("A peça precisa pertencer ao estoque escolhido.");
  if (balance.asset_id && data.quantity !== 1)
    conflict("Uma peça patrimonial tem quantidade um.");
  if (data.kind === "discard" && !data.notes)
    throw new HttpsError("invalid-argument", "Informe o motivo do descarte.");
  const ref = ctx.account.collection("services").doc();
  let heldFromBlocked = 0;
  let returnArea: number | null = null;
  if (data.kind === "return") {
    if (!data.shipment_id)
      throw new HttpsError(
        "invalid-argument",
        "Informe a entrega de origem da devolução.",
      );
    const shipmentRef = ctx.account
      .collection("shipments")
      .doc(data.shipment_id);
    const claimedRef = shipmentRef
      .collection("returned_balances")
      .doc(balanceRef.id);
    const shipment = row(await ctx.tx.get(shipmentRef), "Entrega");
    if (shipment.stock_id !== data.stock_id || shipment.status !== "delivered")
      conflict("Selecione uma entrega concluída deste estoque.");
    const delivered = (
      shipment.allocations as { balance_id: string; quantity: number }[]
    )
      .filter((allocation) => allocation.balance_id === balanceRef.id)
      .reduce((sum, allocation) => sum + allocation.quantity, 0);
    const dispatch = Array.isArray(shipment.dispatch_lines)
      ? shipment.dispatch_lines.find(
          (line: { balance_id: string }) => line.balance_id === balanceRef.id,
        )
      : null;
    if (typeof dispatch?.area_m2 === "number" && dispatch.quantity > 0)
      returnArea = (dispatch.area_m2 * data.quantity) / dispatch.quantity;
    const claimed = (await ctx.tx.get(claimedRef)).get("quantity") ?? 0;
    if (claimed + data.quantity > delivered)
      conflict(
        "A quantidade supera o saldo que ainda pode voltar desta entrega.",
      );
    ctx.tx.set(
      claimedRef,
      { quantity: claimed + data.quantity },
      { merge: true },
    );
  } else {
    if (data.shipment_id)
      throw new HttpsError(
        "invalid-argument",
        "A entrega de origem pertence à devolução.",
      );
    const held = balance.service_held ?? 0;
    heldFromBlocked = Math.min(data.quantity, balance.blocked - held);
    if (
      heldFromBlocked < 0 ||
      data.quantity > balance.quantity - balance.reserved - held
    ) {
      conflict("Existe outra reserva ou serviço para essas unidades.");
    }
    ctx.tx.update(balanceRef, {
      service_held: held + data.quantity,
      blocked: balance.blocked + data.quantity - heldFromBlocked,
      updated_at: stamp(),
    });
  }
  const status =
    data.kind === "discard" ? "awaiting_authorization" : "requested";
  ctx.tx.create(ref, {
    ...data,
    sku: balance.sku,
    name: balance.name,
    asset_id: balance.asset_id ?? null,
    stock_id: data.stock_id,
    status,
    return_area_m2: returnArea,
    originally_blocked: heldFromBlocked,
    created_at: stamp(),
    updated_at: stamp(),
    created_by: ctx.uid,
  });
  return { id: ref.id, service_id: ref.id, stock_id: data.stock_id, status };
}

function inspect(
  ctx: FurnitureContext,
  service: DocumentData,
  source: DocumentData,
  sourceRef: DocumentReference,
  location: string,
  newCondition: string,
  photo: string,
  measuredArea: number | null,
) {
  const returning = service.kind === "return";
  const n = service.quantity;
  if (returning && source.asset_id && source.quantity !== 0)
    conflict("Este patrimônio já está no armazém.");
  const held = source.service_held ?? 0;
  if (!returning && (source.quantity < n || held < n || source.blocked < n))
    conflict("O bloqueio desta manutenção mudou.");
  const blocked =
    newCondition === "ruim" || newCondition === "danificado" ? n : 0;
  // Um lote parcialmente inspecionado pode ter condição, foto e endereço próprios.
  const split = returning ? source.quantity > 0 : source.quantity > n;
  const target = split ? ctx.account.collection("balances").doc() : sourceRef;
  if (split && !returning) {
    ctx.tx.update(sourceRef, {
      quantity: source.quantity - n,
      blocked: source.blocked - n,
      service_held: held - n,
      area_m2:
        source.area_m2 == null
          ? null
          : (source.area_m2 * (source.quantity - n)) / source.quantity,
      updated_at: stamp(),
    });
  }
  const updated = {
    quantity: n,
    reserved: 0,
    blocked,
    service_held: 0,
    location,
    condition: newCondition,
    photo,
    area_m2: measuredArea,
    updated_at: stamp(),
  };
  if (split) {
    ctx.tx.create(target, { ...source, ...updated, created_at: stamp() });
  } else {
    ctx.tx.update(target, updated);
  }
  if (!returning && location !== source.location) {
    recordFurnitureOccupancy(ctx, {
      stock_id: source.stock_id,
      balance_id: sourceRef.id,
      location: source.location,
      delta_quantity: -n,
    });
  }
  if (returning || location !== source.location) {
    recordFurnitureOccupancy(ctx, {
      stock_id: source.stock_id,
      balance_id: target.id,
      location,
      delta_quantity: n,
    });
  }
  return target;
}

async function update(
  ctx: FurnitureContext,
  action: string,
  data: z.infer<typeof change>,
) {
  const ref = ctx.account.collection("services").doc(data.service_id);
  const service = row(await ctx.tx.get(ref), "Serviço");
  ctx.stock(service.stock_id, true);
  if (service.stock_id === "geral" && action !== "service.cancel")
    conflict(
      "Classifique o saldo em um estoque da área antes de executar um serviço.",
    );
  if (["completed", "cancelled"].includes(service.status))
    conflict("Este serviço já foi encerrado.");
  const result = (status: string, fields: DocumentData = {}) => {
    ctx.tx.update(ref, { ...fields, status, updated_at: stamp() });
    return {
      id: ref.id,
      service_id: ref.id,
      stock_id: service.stock_id,
      status,
    };
  };
  if (action === "service.authorize") {
    ctx.admin();
    if (
      service.kind !== "discard" ||
      service.status !== "awaiting_authorization"
    )
      conflict("Este serviço não aguarda autorização.");
    return result("authorized", {
      authorized_by: ctx.uid,
      authorized_at: stamp(),
      authorization_notes: data.notes ?? null,
    });
  }
  const balanceRef = ctx.account.collection("balances").doc(service.balance_id);
  const balance = row(await ctx.tx.get(balanceRef), "Saldo");
  if (balance.stock_id !== service.stock_id)
    conflict("O estoque de origem mudou.");
  const n = service.quantity;
  const held = balance.service_held ?? 0;
  if (action === "service.cancel") {
    if (service.status === "authorized") ctx.admin();
    if (service.kind === "return") {
      ctx.tx.update(
        ctx.account
          .collection("shipments")
          .doc(service.shipment_id)
          .collection("returned_balances")
          .doc(balanceRef.id),
        { quantity: FieldValue.increment(-n) },
      );
    } else {
      if (held < n || balance.blocked < n)
        conflict("O bloqueio desta solicitação mudou.");
      ctx.tx.update(balanceRef, {
        service_held: held - n,
        blocked: balance.blocked - n + service.originally_blocked,
        updated_at: stamp(),
      });
    }
    return result("cancelled", {
      cancelled_by: ctx.uid,
      cancelled_at: stamp(),
      cancellation_notes: data.notes ?? null,
    });
  }
  ctx.internal();
  const completed = {
    completed_at: stamp(),
    completed_by: ctx.uid,
    completion_notes: data.notes ?? null,
  };
  if (service.kind === "discard") {
    if (service.status !== "authorized")
      conflict("O descarte precisa de autorização antes da baixa.");
    if (held < n || balance.blocked < n || balance.quantity < n)
      conflict("A quantidade autorizada não está bloqueada.");
    ctx.tx.update(balanceRef, {
      quantity: balance.quantity - n,
      blocked: balance.blocked - n,
      service_held: held - n,
      area_m2:
        balance.area_m2 == null
          ? null
          : (balance.area_m2 * (balance.quantity - n)) / balance.quantity,
      updated_at: stamp(),
    });
    recordFurnitureOccupancy(ctx, {
      balance_id: balanceRef.id,
      stock_id: service.stock_id,
      location: balance.location,
      delta_quantity: -n,
    });
    movement(
      ctx,
      ref.id,
      service,
      balance,
      false,
      balance.location,
      balance.quantity,
    );
    return result("completed", completed);
  }
  const photo = furniturePhotoPath(data.photo, ctx.customer, service.stock_id);
  if (!data.location || !data.condition || !photo) {
    throw new HttpsError(
      "invalid-argument",
      "Informe posição, condição e foto da inspeção.",
    );
  }
  const measuredArea =
    service.kind === "return"
      ? (service.return_area_m2 ?? null)
      : typeof balance.area_m2 === "number" && balance.quantity > 0
        ? (balance.area_m2 * n) / balance.quantity
        : null;
  const additionalArea =
    service.kind === "return" ||
    data.location.trim().toUpperCase() !== balance.location
      ? (measuredArea ?? 0)
      : 0;
  const location = await furnitureStorageLocation(
    ctx,
    data.location,
    additionalArea,
  );
  const target = inspect(
    ctx,
    service,
    balance,
    balanceRef,
    location,
    data.condition,
    photo,
    measuredArea,
  );
  if (service.kind === "maintenance")
    recordFurnitureMaintenance(ctx, ref.id, service.stock_id);
  else movement(ctx, ref.id, service, balance, true, location, 0);
  return result("completed", {
    ...completed,
    condition: data.condition,
    location,
    photo,
    target_balance_id: target.id,
  });
}

export async function serviceFurniture(
  ctx: FurnitureContext,
  action: string,
  data: Record<string, unknown>,
) {
  if (action === "service.request") {
    const parsed = request.safeParse(data);
    if (!parsed.success)
      throw new HttpsError(
        "invalid-argument",
        "Confira estoque, saldo, quantidade e serviço.",
      );
    return open(ctx, parsed.data);
  }
  if (
    !["service.authorize", "service.cancel", "service.complete"].includes(
      action,
    )
  )
    throw new HttpsError("invalid-argument", "Ação de serviço desconhecida.");
  const parsed = change.safeParse(data);
  if (!parsed.success)
    throw new HttpsError(
      "invalid-argument",
      "Os dados do serviço são inválidos.",
    );
  return update(ctx, action, parsed.data);
}
