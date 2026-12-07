import { createHash } from "node:crypto";
import { FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";
import { readCustomerStock } from "./customer-stocks.js";
import { areaDePassagem } from "./areas-de-passagem.js";
import { furnitureId, type FurnitureContext } from "./furniture-context.js";
import {
  checkFurnitureProject,
  furnitureReservationRecord,
} from "./furniture-fulfillment.js";
import { recordFurnitureOccupancy } from "./furniture-billing.js";
import { createMovement } from "./operations.js";
import { WAREHOUSE_POSITIONS_COLLECTION } from "./warehouse-positions.js";

const id = z.string().transform((value) => furnitureId(value, "mobiliário"));
const quantity = z.number().int().positive().max(1_000_000);
const text = z.string().trim().max(200).optional();
const condition = z.enum(["otimo", "bom", "ruim", "danificado"]);
const productSchema = z.object({
  sku: id,
  name: z.string().trim().min(1).max(240),
  tracking: z.enum(["piece", "quantity"]),
  type: text,
  brand: text,
  model: text,
  color: text,
  dimensions: text,
});
const noticeSchema = z.object({
  stock_id: id,
  sku: id,
  quantity,
  project_id: id.optional(),
});
const receiveSchema = noticeSchema.extend({
  receipt_id: id.optional(),
  condition,
  asset_tag: text,
  serial: text,
  photo: z.string().trim().max(600).optional(),
});
const storeSchema = z.object({
  receipt_id: id,
  location: id.transform((s) => s.toUpperCase()),
  volume: z.enum(["peca", "caixa", "palete"]).optional(),
  area_m2: z.number().positive().max(1_000_000).optional(),
  condition: condition.optional(),
});
const transferSchema = z.object({
  balance_id: id,
  target_stock_id: id,
  quantity,
});

function parse<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  data: Record<string, unknown>,
): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new HttpsError(
      "invalid-argument",
      `Confira o campo ${first.path.join(".")}: ${first.message}`,
    );
  }
  return result.data;
}

function rowOf(snapshot: DocumentSnapshot, label: string) {
  const row = snapshot.data();
  if (!row) throw new HttpsError("not-found", `${label} não encontrado(a).`);
  return row;
}

const stamp = () => FieldValue.serverTimestamp();

async function activeStock(ctx: FurnitureContext, stockId: string) {
  ctx.stock(stockId, true);
  if (stockId === "geral")
    throw new HttpsError(
      "invalid-argument",
      "Classifique o saldo em um estoque da área antes de movimentar.",
    );
  await readCustomerStock(ctx.tx, ctx.db, ctx.customer, stockId);
}

export function furniturePhotoPath(
  path: string | undefined,
  customer: string,
  stock: string,
) {
  if (!path) return null;
  const parts = path.split("/");
  if (
    parts.length !== 5 ||
    parts[0] !== "furniture" ||
    parts[1] !== customer ||
    parts[2] !== stock ||
    parts[3] !== "photos" ||
    !/^[a-z0-9_-]{1,171}\.(jpeg|jpg|png|webp)$/i.test(parts[4])
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Envie a foto para este estoque do cliente.",
    );
  }
  return path;
}

export function furnitureTagKey(tag: string) {
  return createHash("sha256")
    .update(tag.trim().normalize("NFKC").toUpperCase())
    .digest("hex");
}

/** O piso e as prateleiras seguem o mesmo cadastro de zona e situação do WMS. */
export async function furnitureStorageLocation(
  ctx: FurnitureContext,
  raw: unknown,
  additionalAreaM2?: number | null,
) {
  const location = parse(storeSchema.pick({ location: true }), {
    location: raw,
  }).location;
  if (areaDePassagem(location))
    throw new HttpsError(
      "failed-precondition",
      "Escolha uma posição de guarda definitiva.",
    );
  const position = await ctx.tx.get(
    ctx.db.collection(WAREHOUSE_POSITIONS_COLLECTION).doc(location),
  );
  if (
    !position.exists ||
    position.get("customer_code") !== ctx.customer ||
    (position.get("status") ?? "active") !== "active"
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Posição indisponível para este cliente.",
    );
  }
  if (additionalAreaM2 && additionalAreaM2 > 0) {
    const capacity =
      Number(position.get("length_m")) * Number(position.get("depth_m"));
    if (Number.isFinite(capacity) && capacity > 0) {
      const occupied = await ctx.tx.get(
        ctx.account.collection("balances").where("location", "==", location),
      );
      const measured = occupied.docs.reduce(
        (sum, row) =>
          sum + (row.get("quantity") > 0 ? Number(row.get("area_m2") || 0) : 0),
        0,
      );
      if (measured + additionalAreaM2 > capacity + 1e-8) {
        throw new HttpsError(
          "failed-precondition",
          "A área informada excede a área livre da posição.",
        );
      }
      // Duas guardas podem criar saldos diferentes na mesma posição vazia.
      // Escrever na posição serializa também a disputa pela última área livre.
      ctx.tx.update(position.ref, { furniture_occupancy_updated_at: stamp() });
    }
  }
  return location;
}

function requiresInspection(value: string) {
  return value === "ruim" || value === "danificado";
}

async function saveProduct(
  ctx: FurnitureContext,
  raw: Record<string, unknown>,
) {
  ctx.internal();
  const product = parse(productSchema, raw);
  const ref = ctx.account.collection("products").doc(product.sku);
  const snap = await ctx.tx.get(ref);
  if (snap.exists && snap.get("tracking") !== product.tracking) {
    throw new HttpsError(
      "failed-precondition",
      "O tipo de controle de um produto cadastrado é fixo.",
    );
  }
  ctx.tx.set(
    ref,
    {
      ...product,
      updated_at: stamp(),
      ...(!snap.exists && { created_at: stamp() }),
    },
    { merge: true },
  );
  return { sku: product.sku };
}

async function notice(ctx: FurnitureContext, raw: Record<string, unknown>) {
  const input = parse(noticeSchema, raw);
  await activeStock(ctx, input.stock_id);
  const project = await checkFurnitureProject(
    ctx,
    input.project_id,
    input.stock_id,
  );
  const product = rowOf(
    await ctx.tx.get(ctx.account.collection("products").doc(input.sku)),
    "Produto",
  );
  const ref = ctx.account.collection("receipts").doc();
  if (project)
    ctx.tx.update(project, {
      stock_ids: FieldValue.arrayUnion(input.stock_id),
    });
  ctx.tx.create(ref, {
    ...input,
    kind: "notice",
    status: "expected",
    name: product.name,
    tracking: product.tracking,
    received_quantity: 0,
    created_by: ctx.uid,
    created_at: stamp(),
    updated_at: stamp(),
  });
  return { stock_id: input.stock_id, receipt_id: ref.id };
}

async function receive(ctx: FurnitureContext, raw: Record<string, unknown>) {
  ctx.internal();
  const input = parse(receiveSchema, raw);
  await activeStock(ctx, input.stock_id);
  const product = rowOf(
    await ctx.tx.get(ctx.account.collection("products").doc(input.sku)),
    "Produto",
  );
  const pieces = product.tracking === "piece";
  if (
    (pieces && input.quantity !== 1) ||
    (!pieces && (input.asset_tag || input.serial))
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Confira cada peça individualmente. Patrimônio e série exigem controle por peça.",
    );
  }
  const photo = furniturePhotoPath(input.photo, ctx.customer, input.stock_id);
  if (pieces && !photo)
    throw new HttpsError(
      "invalid-argument",
      "Fotografe a peça durante a conferência.",
    );

  const receipts = ctx.account.collection("receipts");
  const noticeRef = input.receipt_id ? receipts.doc(input.receipt_id) : null;
  const advised = noticeRef
    ? rowOf(await ctx.tx.get(noticeRef), "Aviso")
    : null;
  let received = 0;
  let projectId = input.project_id;
  if (advised) {
    if (
      advised.kind !== "notice" ||
      advised.sku !== input.sku ||
      advised.stock_id !== input.stock_id ||
      (projectId && advised.project_id && advised.project_id !== projectId)
    ) {
      throw new HttpsError(
        "failed-precondition",
        "O aviso é de outro item, estoque ou obra.",
      );
    }
    received = (advised.received_quantity ?? 0) + input.quantity;
    if (received > advised.quantity)
      throw new HttpsError(
        "failed-precondition",
        "Esta quantidade excede o saldo a receber do aviso.",
      );
    projectId = advised.project_id || projectId;
  }
  const project = await checkFurnitureProject(ctx, projectId, input.stock_id);
  const ref = receipts.doc();
  const assetId = pieces ? `DT-${ref.id}` : null;
  const tag = input.asset_tag || assetId;
  const tagKeys = assetId
    ? new Set([furnitureTagKey(assetId), furnitureTagKey(tag!)])
    : new Set<string>();
  const tagRefs = [...tagKeys].map((key) =>
    ctx.account.collection("asset_tags").doc(key),
  );
  if (
    tagRefs.length &&
    (await ctx.tx.getAll(...tagRefs)).some((doc) => doc.exists)
  ) {
    throw new HttpsError(
      "already-exists",
      "Este patrimônio já está cadastrado para o cliente.",
    );
  }

  if (project)
    ctx.tx.update(project, {
      stock_ids: FieldValue.arrayUnion(input.stock_id),
    });
  for (const refTag of tagRefs) {
    ctx.tx.create(refTag, {
      asset_id: assetId,
      asset_tag: tag,
      receipt_id: ref.id,
    });
  }
  if (noticeRef && advised) {
    ctx.tx.update(noticeRef, {
      received_quantity: received,
      status: received === advised.quantity ? "complete" : "partial",
      updated_at: stamp(),
    });
  }
  ctx.tx.create(ref, {
    kind: "receipt",
    status: "received",
    stock_id: input.stock_id,
    sku: input.sku,
    name: product.name,
    quantity: input.quantity,
    tracking: product.tracking,
    condition: input.condition,
    photo,
    asset_id: assetId,
    asset_tag: tag,
    serial: input.serial || null,
    project_id: projectId || null,
    notice_id: noticeRef?.id ?? null,
    created_at: stamp(),
    received_at: stamp(),
    created_by: ctx.uid,
    updated_at: stamp(),
  });
  createMovement(
    ctx.tx,
    ctx.db,
    `furniture_${ref.id}`,
    {
      type: "ENTRADA",
      quantity: input.quantity,
      customerCode: ctx.customer,
      stockId: input.stock_id,
      skuCode: input.sku,
      productName: product.name,
      locationId: "RECEBIMENTO",
      beforeQty: 0,
      afterQty: input.quantity,
      source: "furniture_receipt",
      occurredAt: new Date().toISOString(),
      entity: {
        furniture_stock_id: input.stock_id,
        receipt_id: ref.id,
        asset_id: assetId,
      },
    },
    { uid: ctx.uid, role: ctx.role },
  );
  return { stock_id: input.stock_id, receipt_id: ref.id, asset_id: assetId };
}

async function store(ctx: FurnitureContext, raw: Record<string, unknown>) {
  ctx.internal();
  const input = parse(storeSchema, raw);
  const ref = ctx.account.collection("receipts").doc(input.receipt_id);
  const receipt = rowOf(await ctx.tx.get(ref), "Recebimento");
  await activeStock(ctx, receipt.stock_id);
  if (receipt.kind !== "receipt" || receipt.status !== "received") {
    throw new HttpsError(
      "failed-precondition",
      "Escolha uma linha conferida que aguarda guarda.",
    );
  }
  const inspection = receipt.migrated
    ? (input.condition ?? receipt.condition)
    : receipt.condition;
  if (!condition.safeParse(inspection).success)
    throw new HttpsError(
      "failed-precondition",
      "Informe a conservação do material antes da guarda.",
    );
  const blocked = requiresInspection(inspection) ? receipt.quantity : 0;
  const reserved = receipt.project_id && !blocked ? receipt.quantity : 0;
  const project = reserved
    ? await checkFurnitureProject(ctx, receipt.project_id, receipt.stock_id)
    : null;
  await furnitureStorageLocation(ctx, input.location, input.area_m2);
  const balance = ctx.account
    .collection("balances")
    .doc(receipt.asset_id || ref.id);
  const reservation = reserved
    ? ctx.account.collection("reservations").doc()
    : null;
  if (project)
    ctx.tx.update(project, {
      stock_ids: FieldValue.arrayUnion(receipt.stock_id),
    });
  ctx.tx.create(balance, {
    stock_id: receipt.stock_id,
    sku: receipt.sku,
    name: receipt.name,
    tracking: receipt.tracking,
    location: input.location,
    volume: input.volume ?? "peca",
    area_m2: input.area_m2 ?? null,
    condition: inspection,
    photo: receipt.photo || null,
    asset_id: receipt.asset_id || null,
    asset_tag: receipt.asset_tag || null,
    serial: receipt.serial || null,
    quantity: receipt.quantity,
    blocked,
    reserved,
    receipt_id: ref.id,
    created_at: stamp(),
    updated_at: stamp(),
  });
  recordFurnitureOccupancy(ctx, {
    balance_id: balance.id,
    location: input.location,
    stock_id: receipt.stock_id,
    delta_quantity: receipt.quantity,
  });
  if (reservation) {
    ctx.tx.create(
      reservation,
      furnitureReservationRecord({
        stock_id: receipt.stock_id,
        project_id: receipt.project_id,
        sku: receipt.sku,
        ...(receipt.asset_id && { asset_id: receipt.asset_id }),
        condition: inspection,
        allocations: [{ balance_id: balance.id, quantity: reserved }],
        uid: ctx.uid,
      }),
    );
  }
  ctx.tx.update(ref, {
    status: "stored",
    condition: inspection,
    stored_at: stamp(),
    stored_by: ctx.uid,
    balance_id: balance.id,
    location: input.location,
    reserved_quantity: reserved,
    blocked_quantity: blocked,
    reservation_id: reservation?.id ?? null,
    updated_at: stamp(),
  });
  return {
    stock_id: receipt.stock_id,
    receipt_id: ref.id,
    balance_id: balance.id,
    reservation_id: reservation?.id ?? null,
  };
}

async function transfer(ctx: FurnitureContext, raw: Record<string, unknown>) {
  ctx.internal();
  const input = parse(transferSchema, raw);
  const balances = ctx.account.collection("balances");
  const sourceRef = balances.doc(input.balance_id);
  const source = rowOf(await ctx.tx.get(sourceRef), "Saldo");
  await activeStock(ctx, source.stock_id);
  await activeStock(ctx, input.target_stock_id);
  if (source.stock_id === input.target_stock_id)
    throw new HttpsError(
      "invalid-argument",
      "Escolha um estoque de destino diferente.",
    );
  const free = source.quantity - source.reserved - source.blocked;
  if (!(free >= input.quantity) || (source.asset_id && input.quantity !== 1)) {
    throw new HttpsError(
      "failed-precondition",
      "O estoque de origem não tem essa quantidade livre.",
    );
  }
  // Peças preservam o identificador. Lotes quantitativos podem mudar de área em parcelas.
  const destination = source.asset_id ? sourceRef : balances.doc();
  if (source.asset_id) {
    ctx.tx.update(sourceRef, {
      stock_id: input.target_stock_id,
      updated_at: stamp(),
    });
  } else {
    const remaining = source.quantity - input.quantity;
    const movedArea =
      source.area_m2 == null
        ? null
        : (source.area_m2 * input.quantity) / source.quantity;
    ctx.tx.update(sourceRef, {
      quantity: remaining,
      area_m2: movedArea == null ? null : source.area_m2 - movedArea,
      updated_at: stamp(),
    });
    ctx.tx.create(destination, {
      ...source,
      stock_id: input.target_stock_id,
      quantity: input.quantity,
      reserved: 0,
      blocked: 0,
      service_held: 0,
      area_m2: movedArea,
      created_at: stamp(),
      updated_at: stamp(),
    });
  }
  recordFurnitureOccupancy(ctx, {
    balance_id: sourceRef.id,
    location: source.location,
    stock_id: source.stock_id,
    delta_quantity: -input.quantity,
  });
  recordFurnitureOccupancy(ctx, {
    balance_id: destination.id,
    location: source.location,
    stock_id: input.target_stock_id,
    delta_quantity: input.quantity,
  });
  const history = ctx.account.collection("history");
  const event = {
    sku: source.sku,
    asset_id: source.asset_id || null,
    quantity: input.quantity,
    actor: ctx.uid,
    created_at: stamp(),
    operation_id: ctx.operationId,
  };
  ctx.tx.create(history.doc(), {
    ...event,
    action: "transfer.out",
    stock_id: source.stock_id,
    balance_id: sourceRef.id,
  });
  ctx.tx.create(history.doc(), {
    ...event,
    action: "transfer.in",
    stock_id: input.target_stock_id,
    balance_id: destination.id,
  });
  return {
    stock_id: source.stock_id,
    balance_id: sourceRef.id,
    target_balance_id: destination.id,
  };
}

export function receiveFurniture(
  ctx: FurnitureContext,
  action: string,
  data: Record<string, unknown>,
) {
  switch (action) {
    case "product.save":
      return saveProduct(ctx, data);
    case "receipt.notice":
      return notice(ctx, data);
    case "receipt.receive":
      return receive(ctx, data);
    case "receipt.store":
      return store(ctx, data);
    case "transfer":
      return transfer(ctx, data);
    default:
      throw new HttpsError(
        "invalid-argument",
        "Operação de recebimento desconhecida.",
      );
  }
}
