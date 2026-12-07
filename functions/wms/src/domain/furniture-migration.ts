import {
  FieldValue,
  type DocumentData,
  type DocumentSnapshot,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import {
  DEFAULT_STOCK_ID,
  readCustomerStock,
  stockCollection,
  stockIdOf,
} from "./customer-stocks.js";
import { LEGACY_CUSTOMER_CODE, recordOwner } from "./customer-scope.js";
import { areaDePassagem } from "./areas-de-passagem.js";
import { catalogSkuCode } from "./catalog-codes.js";
import {
  furnitureDigest,
  furnitureId,
  type FurnitureContext,
  type FurnitureData,
} from "./furniture-context.js";
import { recordFurnitureOccupancy } from "./furniture-billing.js";
import { eligibleCustomer } from "./furniture-eligibility.js";

const BATCH_SIZE = 48;
const GENERAL = "geral";
type Collection = "products" | "balances" | "reservations" | "receipts";
type Entry = {
  collection: Collection;
  id: string;
  fields: FurnitureData;
  hash: string;
};
type Stored = {
  collection: Collection;
  id: string;
  hash: string;
  managed: boolean;
};
type Legacy = { id: string; fields: DocumentData };
type Candidate = {
  balances: number;
  reservations: number;
  units: number;
  blocked: string[];
  entries: Map<string, Entry>;
};

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const signature = (values: unknown[]) => furnitureDigest(values);
const positive = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const absentStock = (value: unknown) =>
  typeof value !== "number" || !Number.isSafeInteger(value) || value < 0;
const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const key = (collection: string, id: string) => signature([collection, id]);
const sourceKey = (row: DocumentData) =>
  signature([stockIdOf(row), row.sku_code, row.location_id]);
const collectionNames = [
  "stock_balances",
  "stock_reservations",
  "skus",
  "client_inventory",
  "shipments",
  "inbound_receipts",
  "putaway_tasks",
  "returns",
  "opening_inventory_sessions",
  "customer_requests",
] as const;
type Sources = Record<(typeof collectionNames)[number], Legacy[]>;

async function sourceRows(ctx: FurnitureContext): Promise<Sources> {
  const source = {} as Sources;
  await Promise.all(
    collectionNames.map(async (name) => {
      const collection = ctx.db.collection(name);
      const query =
        ctx.customer === LEGACY_CUSTOMER_CODE
          ? collection
          : collection.where("customer_code", "==", ctx.customer);
      const snap = await ctx.tx.get(query);
      source[name] = snap.docs
        .filter((doc) => recordOwner(doc.data()) === ctx.customer)
        .map((doc) => ({ id: doc.id, fields: doc.data() }));
    }),
  );
  return source;
}

function candidate(source: Sources, registered: Set<string>): Candidate {
  const result: Candidate = {
    balances: 0,
    reservations: 0,
    units: 0,
    blocked: [],
    entries: new Map(),
  };
  const add = (collection: Collection, id: string, fields: FurnitureData) => {
    result.entries.set(key(collection, id), {
      collection,
      id,
      fields,
      hash: signature([fields]),
    });
  };
  const addProduct = (
    sku: string,
    name: string,
    details: FurnitureData = {},
  ) => {
    if (!result.entries.has(key("products", sku)))
      add("products", sku, {
        sku,
        name: name || sku,
        tracking: "quantity",
        ...details,
      });
  };

  // Linhas ainda em separação/entrega ou triagem precisam terminar no fluxo que as abriu.
  // O estoque original é explícito ou herdado conforme a mesma regra do WMS.
  // Um código órfão continua no manifesto, isolado no Geral até classificação.
  for (const name of [
    "stock_reservations",
    "stock_balances",
    "client_inventory",
  ] as const) {
    source[name] = source[name].filter(({ id, fields }) => {
      try {
        stockIdOf(fields);
        return true;
      } catch {
        result.blocked.push(
          `Registro ${name}/${id}: identificador de estoque inválido.`,
        );
        return false;
      }
    });
  }
  const unfinished: Array<[Legacy[], readonly string[], string]> = [
    [source.shipments, ["ready_to_dispatch", "dispatched"], "Expedição"],
    [source.inbound_receipts, ["created", "checking"], "Recebimento"],
    [source.putaway_tasks, ["planned", "in_progress"], "Guarda"],
    [source.returns, ["received", "in_disposition"], "Devolução"],
    [
      source.opening_inventory_sessions,
      ["active", "open", "in_progress", "counting"],
      "Inventário de abertura",
    ],
  ];
  for (const [docs, statuses, label] of unfinished) {
    for (const { id, fields } of docs) {
      if (statuses.includes(str(fields.status)))
        result.blocked.push(`${label} ${id}: concluir no WMS atual.`);
    }
  }
  for (const row of source.customer_requests) {
    if (
      row.fields.status === "open" &&
      row.fields.stock_reservation_status !== "reserved"
    ) {
      result.blocked.push(
        `Solicitação ${row.id}: concluir ou cancelar no WMS antes do corte.`,
      );
    }
  }
  for (const { id, fields } of source.skus) {
    const sku = catalogSkuCode(fields) || id;
    try {
      furnitureId(sku, "SKU");
    } catch {
      result.blocked.push(`SKU inválido no cadastro ${id}.`);
      continue;
    }
    const details = Object.fromEntries(
      Object.entries({
        type: str(fields.type || fields.category || fields.categoria),
        brand: str(fields.brand || fields.marca),
        model: str(fields.model || fields.modelo),
        color: str(fields.color || fields.cor),
        dimensions: str(fields.dimensions || fields.medidas),
      }).filter(([, value]) => value.length > 0),
    );
    addProduct(
      sku,
      str(fields.product_name || fields.produto || fields.name),
      details,
    );
  }

  const groups = new Map<string, Legacy[]>();
  for (const item of source.stock_reservations) {
    const { fields } = item;
    if (
      ["released", "consumed", "cancelled", "canceled"].includes(
        str(fields.status),
      )
    )
      continue;
    if (fields.status !== "reserved" || fields.order_id) {
      result.blocked.push(
        `Reserva ${item.id}: concluir o pedido em andamento no WMS atual.`,
      );
      continue;
    }
    const group = sourceKey(fields);
    const assigned = groups.get(group);
    if (assigned) assigned.push(item);
    else groups.set(group, [item]);
  }
  const seen = new Set<string>();
  const totalsBySku = new Map<string, { onHand: number; reserved: number }>();
  for (const { id: sourceId, fields } of source.stock_balances) {
    const sku = str(fields.sku_code),
      location = str(fields.location_id),
      stockKey = sourceKey(fields);
    const amount = fields.qty_on_hand,
      reserved = fields.qty_reserved ?? 0;
    if (
      absentStock(amount) ||
      absentStock(reserved) ||
      amount < reserved ||
      !sku ||
      !location ||
      seen.has(stockKey)
    ) {
      result.blocked.push(
        `Saldo ${sourceId}: confira produto, posição, duplicidade e quantidades no WMS atual.`,
      );
      continue;
    }
    seen.add(stockKey);
    const lines = groups.get(stockKey) ?? [];
    groups.delete(stockKey);
    if (
      lines.some(
        (l) => !positive(l.fields.reserved_qty ?? l.fields.requested_qty),
      ) ||
      lines.reduce(
        (sum, r) => sum + (r.fields.reserved_qty ?? r.fields.requested_qty),
        0,
      ) !== reserved
    ) {
      result.blocked.push(
        `Saldo ${sourceId}: a soma das reservas diverge da quantidade reservada.`,
      );
      continue;
    }
    if (!amount) continue;
    try {
      furnitureId(sku, "SKU");
    } catch {
      result.blocked.push(`Saldo ${sourceId}: SKU inválido.`);
      continue;
    }
    const passage = areaDePassagem(location);
    if (passage === "EXPEDICAO" || (passage && reserved)) {
      result.blocked.push(
        `Saldo ${sourceId}: regularize o material em ${location} antes do corte.`,
      );
      continue;
    }
    const free = amount - reserved;
    const available = fields.qty_available ?? free;
    if (absentStock(available) || available > free) {
      result.blocked.push(
        `Saldo ${sourceId}: quantidade disponível inconsistente.`,
      );
      continue;
    }
    const unavailable =
      passage ||
      ["blocked", "quarantine", "damaged", "hold"].includes(
        str(fields.status),
      ) ||
      ["ruim", "danificado"].includes(str(fields.condition))
        ? free
        : free - available;
    const name = str(fields.product_name || fields.produto) || sku;
    addProduct(sku, name);
    const originalStock = stockIdOf(fields);
    const finalStock =
      registered.has(originalStock) && originalStock !== GENERAL
        ? originalStock
        : GENERAL;
    const sum = totalsBySku.get(sku) ?? { onHand: 0, reserved: 0 };
    totalsBySku.set(sku, {
      onHand: sum.onHand + amount,
      reserved: sum.reserved + reserved,
    });
    result.balances++;
    result.units += amount;
    // Cada parcela de uma reserva permanece identificável e pode ser atribuída
    // junto do próprio compromisso, mesmo em SKUs com centenas de pedidos.
    const portion = (quantity: number, reservation?: Legacy) => {
      const id = "leg_" + signature([sourceId, reservation?.id ?? null]);
      const reservationId = reservation
        ? "leg_" + signature([reservation.id])
        : null;
      if (passage && finalStock !== GENERAL) {
        add("receipts", id, {
          stock_id: finalStock,
          legacy_stock_id: originalStock,
          legacy_balance_id: sourceId,
          kind: "receipt",
          status: "received",
          sku,
          name,
          quantity,
          tracking: "quantity",
          condition: str(fields.condition) || null,
        });
        return;
      }
      add("balances", id, {
        stock_id: finalStock,
        legacy_stock_id: originalStock,
        legacy_balance_id: sourceId,
        legacy_reservation_id: reservationId,
        sku,
        name,
        location,
        tracking: "quantity",
        condition: str(fields.condition) || null,
        quantity,
        reserved: reservation ? quantity : 0,
        blocked: reservation ? 0 : unavailable,
        awaiting_putaway: Boolean(passage),
        asset_id: null,
        asset_tag: null,
      });
      if (!reservation || !reservationId) return;
      add("reservations", reservationId, {
        stock_id: finalStock,
        legacy_stock_id: originalStock,
        sku,
        quantity,
        initial_quantity: quantity,
        status: "active",
        condition: null,
        asset_id: null,
        project_id: null,
        allocations: [{ balance_id: id, quantity }],
        legacy_reservation_id: reservation.id,
        legacy_request_id: str(reservation.fields.customer_request_id) || null,
        legacy_line_number: reservation.fields.line_number ?? null,
      });
      result.reservations++;
    };
    if (amount > reserved) portion(amount - reserved);
    for (const reservation of lines)
      portion(
        reservation.fields.reserved_qty ?? reservation.fields.requested_qty,
        reservation,
      );
  }
  for (const lines of groups.values()) {
    for (const row of lines)
      result.blocked.push(`Reserva ${row.id} sem saldo de origem.`);
  }
  for (const row of source.client_inventory) {
    const sku = str(row.fields.sku_code);
    if (!sku || row.fields.qty_on_hand == null) continue;
    // clientScopedInventoryId identifica a projeção por cliente e SKU.
    const sum = totalsBySku.get(sku);
    if (
      row.fields.qty_on_hand !== (sum?.onHand ?? 0) ||
      (row.fields.qty_reserved != null &&
        row.fields.qty_reserved !== (sum?.reserved ?? 0))
    ) {
      result.blocked.push(
        `SKU ${sku}: o total publicado ao cliente diverge das posições do armazém.`,
      );
    }
  }
  return result;
}

async function readPlan(ctx: FurnitureContext) {
  const [source, index, stocks] = await Promise.all([
    sourceRows(ctx),
    ctx.tx.get(ctx.account.collection("migration_rows")),
    ctx.tx.get(stockCollection(ctx.db, ctx.customer)),
  ]);
  const next = candidate(
    source,
    new Set([DEFAULT_STOCK_ID, ...stocks.docs.map((doc) => doc.id)]),
  );
  const markers = new Map(
    index.docs.map((doc) => [doc.id, doc.data() as Stored]),
  );
  const keys = [...new Set([...next.entries.keys(), ...markers.keys()])].sort(
    ordinal,
  );
  const changed = keys.filter(
    (k) =>
      !markers.has(k) ||
      !next.entries.has(k) ||
      next.entries.get(k)!.hash !== markers.get(k)!.hash,
  );
  const answer = {
    balances: next.balances,
    reservations: next.reservations,
    units: next.units,
    total: keys.length,
    processed: keys.length - changed.length,
    blocked: next.blocked,
    reconciled: !changed.length && !next.blocked.length,
    fingerprint: signature(
      [...next.entries]
        .sort(([a], [b]) => ordinal(a, b))
        .map(([k, e]) => [k, e.hash]),
    ),
  };
  return { next, markers, changed, answer };
}

export async function assertFurnitureMigrationReady(ctx: FurnitureContext) {
  const { answer } = await readPlan(ctx);
  if (!answer.reconciled) {
    throw new HttpsError(
      "failed-precondition",
      answer.blocked[0] ??
        "Atualize a conciliação dos saldos e reservas antes de ativar.",
      { ...answer, blocked: answer.blocked.slice(0, 20) },
    );
  }
}

async function prepare(ctx: FurnitureContext, action: string) {
  if (ctx.scope.enabled)
    throw new HttpsError(
      "failed-precondition",
      "O corte já foi realizado neste cliente.",
    );
  await eligibleCustomer(ctx);
  const { next, markers, changed, answer } = await readPlan(ctx);
  if (action === "migration.preview" || answer.blocked.length) return answer;
  const changes = changed.slice(0, BATCH_SIZE);
  // Preserve cadastro de produto feito antes da preparação. Movimentações da
  // conta só são liberadas depois da conferência de todos os lotes.
  const productDocs = new Map<string, DocumentSnapshot>();
  await Promise.all(
    changes.map(async (k) => {
      const entry = next.entries.get(k);
      if (entry?.collection === "products")
        productDocs.set(
          k,
          await ctx.tx.get(ctx.account.collection("products").doc(entry.id)),
        );
    }),
  );
  for (const k of changes) {
    const entry = next.entries.get(k);
    const old = markers.get(k);
    const { collection, id } = (entry ?? old)!;
    const managed =
      old?.managed ??
      !(collection === "products" && productDocs.get(k)?.exists);
    const doc = ctx.account.collection(collection).doc(id);
    const marker = ctx.account.collection("migration_rows").doc(k);
    if (entry) {
      if (managed)
        ctx.tx.set(doc, {
          ...entry.fields,
          migrated: true,
          updated_at: FieldValue.serverTimestamp(),
        });
      ctx.tx.set(marker, { collection, id, managed, hash: entry.hash });
    } else {
      if (managed) ctx.tx.delete(doc);
      ctx.tx.delete(marker);
    }
    if (collection === "balances") {
      const opening = ctx.account.collection("opening_occupancy").doc(id);
      if (entry && !entry.fields.awaiting_putaway) {
        ctx.tx.set(opening, {
          balance_id: id,
          stock_id: entry.fields.stock_id,
          location: entry.fields.location,
          quantity: entry.fields.quantity,
        });
      } else ctx.tx.delete(opening);
    }
  }
  const reconciled = changes.length === changed.length;
  const result = {
    ...answer,
    processed: answer.processed + changes.length,
    reconciled,
  };
  ctx.tx.set(ctx.account.collection("migration").doc("cutover"), {
    fingerprint: answer.fingerprint,
    balances: answer.balances,
    reservations: answer.reservations,
    units: answer.units,
    total: answer.total,
    processed: result.processed,
    reconciled,
    updated_at: FieldValue.serverTimestamp(),
  });
  return result;
}

async function assign(ctx: FurnitureContext, data: FurnitureData) {
  if (!ctx.scope.enabled)
    throw new HttpsError(
      "failed-precondition",
      "Ative os estoques antes de atribuir o saldo.",
    );
  const balanceId = furnitureId(data.balance_id, "saldo"),
    stock = furnitureId(data.target_stock_id, "estoque");
  if (stock === GENERAL)
    throw new HttpsError("invalid-argument", "Escolha o estoque de uma área.");
  const balance = ctx.account.collection("balances").doc(balanceId);
  const source = await ctx.tx.get(balance);
  await readCustomerStock(ctx.tx, ctx.db, ctx.customer, stock);
  if (
    !source.exists ||
    source.get("stock_id") !== GENERAL ||
    !source.get("migrated")
  )
    throw new HttpsError(
      "failed-precondition",
      "Escolha uma linha conciliada do estoque Geral.",
    );
  const reservationId = source.get("legacy_reservation_id");
  const reservation = reservationId
    ? ctx.account.collection("reservations").doc(reservationId)
    : null;
  if (reservation) {
    const reserved = await ctx.tx.get(reservation);
    if (
      reserved.get("stock_id") !== GENERAL ||
      reserved.get("quantity") !== source.get("reserved")
    ) {
      throw new HttpsError(
        "failed-precondition",
        "A reserva diverge do saldo conciliado.",
      );
    }
    ctx.tx.update(reservation, {
      stock_id: stock,
      updated_at: FieldValue.serverTimestamp(),
    });
  }
  if (source.get("awaiting_putaway")) {
    const { sku, name, quantity, condition } = source.data()!;
    const receipt = ctx.account.collection("receipts").doc(balanceId);
    ctx.tx.create(receipt, {
      kind: "receipt",
      status: "received",
      stock_id: stock,
      sku,
      name,
      quantity,
      tracking: "quantity",
      condition,
      legacy_balance_id: source.get("legacy_balance_id"),
      migrated: true,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    ctx.tx.delete(balance);
    return { stock_id: stock, receipt_id: balanceId };
  }
  const opening = { balance_id: balanceId, location: source.get("location") };
  recordFurnitureOccupancy(ctx, {
    ...opening,
    stock_id: GENERAL,
    delta_quantity: -source.get("quantity"),
  });
  recordFurnitureOccupancy(ctx, {
    ...opening,
    stock_id: stock,
    delta_quantity: source.get("quantity"),
  });
  ctx.tx.update(balance, {
    stock_id: stock,
    updated_at: FieldValue.serverTimestamp(),
  });
  return { stock_id: stock, balance_id: balanceId };
}

export async function migrateFurniture(
  ctx: FurnitureContext,
  action: string,
  data: FurnitureData = {},
): Promise<FurnitureData> {
  ctx.admin();
  if (action === "migration.assign") return assign(ctx, data);
  if (action !== "migration.prepare" && action !== "migration.preview")
    throw new HttpsError(
      "invalid-argument",
      "Ação de conciliação desconhecida.",
    );
  return prepare(ctx, action);
}
