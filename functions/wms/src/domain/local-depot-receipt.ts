import { createHash } from "node:crypto";
import {
  FieldValue,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import {
  assertLocalDepot,
  localBalanceRef,
  localDocumentId,
  localStockRef,
} from "./local-depot-access.js";
import {
  clientScopedInventoryId,
  assertInventoryOperationsEnabled,
} from "./operations.js";
import { stockIdOf, type StockActor } from "./customer-stocks.js";
import { recordOwner } from "./customer-scope.js";
import { normalizeBarcode, scanCodeCandidates } from "./catalog-codes.js";

const id = z
  .string()
  .min(1)
  .max(180)
  .refine(
    (v) => !v.includes("/") && v !== "." && v !== ".." && !/^__.*__$/.test(v),
  );
const barcode = z.string().trim().min(1).max(200);
const scopeSchema = z.object({
  customer_code: id,
  stock_id: id,
  request_id: id,
});
const mutationFields = {
  ...scopeSchema.shape,
  box_code: barcode,
  idempotency_key: id,
};
const mutationSchema = z.discriminatedUnion("action", [
  z.object({ ...mutationFields, action: z.literal("arrive") }),
  z.object({
    ...mutationFields,
    action: z.literal("scan"),
    piece_code: barcode,
  }),
  z.object({
    ...mutationFields,
    action: z.literal("undo"),
    sku_code: id,
    expected_revision: z.number().int().nonnegative(),
  }),
  z.object({
    ...mutationFields,
    action: z.literal("finish"),
    expected_revision: z.number().int().nonnegative(),
    note: z.string().trim().max(500).optional(),
  }),
]);

type Scope = z.output<typeof scopeSchema>;
type Item = {
  sku_code: string;
  client_item_code: string;
  product_name: string;
  barcode: string;
  size: string;
  photo_url: string;
  quantity: number;
};
type Box = {
  id: string;
  code: string;
  status: string;
  revision: number;
  expected: Item[];
  counted: Item[];
  note: string;
};
type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const positive = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;

function parse<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.output<T> {
  const result = schema.safeParse(raw);
  if (!result.success)
    throw new HttpsError(
      "invalid-argument",
      "Confira a identificação da reposição, do volume e da leitura.",
    );
  return result.data;
}

function items(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r: Row) => {
    const sku = localDocumentId(r.sku_code, "SKU");
    if (!positive(r.quantity))
      throw new HttpsError(
        "failed-precondition",
        "O romaneio possui uma quantidade inválida.",
      );
    return {
      sku_code: sku,
      client_item_code: text(r.client_item_code),
      product_name: text(r.product_name) || sku,
      barcode: text(r.barcode),
      size: text(r.size),
      photo_url: text(r.photo_url),
      quantity: Number(r.quantity),
    };
  });
}
function volume(doc: DocumentSnapshot): Box {
  return {
    id: doc.id,
    code: text(doc.get("code")),
    status: text(doc.get("status")),
    revision: Number(doc.get("revision")) || 0,
    expected: items(doc.get("expected")),
    counted: items(doc.get("counted")),
    note: text(doc.get("note")),
  };
}
async function shipment(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  scope: Scope,
  mode: "read" | "operate",
) {
  const customer = scope.customer_code;
  const grant = await assertLocalDepot(tx, db, actor, customer, scope.stock_id, mode);
  const stock = grant.source_stock_id;
  const root = localStockRef(db, customer, stock);
  const requestRef = root
    .collection("local_replenishments")
    .doc(scope.request_id);
  const request = await tx.get(requestRef);
  const receiptId = request.get("receipt_id") || request.get("order_id");
  if (!receiptId)
    throw new HttpsError(
      "not-found",
      "A reposição ainda não possui recebimento expedido.",
    );
  const receiptRef = root
    .collection("local_receipts")
    .doc(localDocumentId(receiptId, "Recebimento"));
  const receipt = await tx.get(receiptRef);
  if (
    !receipt.exists ||
    receipt.get("customer_code") !== customer ||
    receipt.get("stock_id") !== stock ||
    receipt.get("request_id") !== scope.request_id ||
    receipt.get("order_id") !== receipt.id
  ) {
    throw new HttpsError(
      "not-found",
      "Recebimento não encontrado neste estoque.",
    );
  }
  return { receipt, receiptRef, requestRef, stock, canOperate: grant.can_operate };
}

function enrich(item: Item, catalog: Row): Item {
  return {
    ...item,
    barcode: item.barcode || text(catalog.barcode),
    size: item.size || text(catalog.size) || text(catalog.tamanho),
    product_name:
      item.product_name === item.sku_code
        ? text(catalog.product_name || catalog.produto) || item.product_name
        : item.product_name,
    client_item_code:
      item.client_item_code ||
      text(catalog.client_item_code || catalog.cod_cliente),
    photo_url:
      item.photo_url ||
      text(catalog.primary_photo_url) ||
      text(Array.isArray(catalog.photo_urls) && catalog.photo_urls[0]),
  };
}
async function catalogData(
  tx: Transaction,
  db: Firestore,
  scope: Scope,
  skus: string[],
) {
  const refs = skus.map((sku) =>
    db
      .collection("client_inventory")
      .doc(clientScopedInventoryId(scope.customer_code, sku)),
  );
  const data = new Map<string, Row>();
  if (refs.length) {
    for (const row of await tx.getAll(...refs)) {
      if (
        row.exists &&
        recordOwner(row.data()) === scope.customer_code &&
        stockIdOf(row.data()) === scope.stock_id
      ) {
        data.set(text(row.get("sku_code")), row.data()!);
      }
    }
  }
  return data;
}

export async function getLocalDepotReceipt(
  db: Firestore,
  actor: StockActor,
  raw: unknown,
) {
  const scope = parse(scopeSchema, raw);
  return db.runTransaction(async (tx) => {
    const { receipt, receiptRef, stock, canOperate } = await shipment(
      tx,
      db,
      actor,
      scope,
      "read",
    );
    const docs = await tx.get(
      receiptRef.collection("volumes").orderBy("volume_number"),
    );
    const boxes = docs.docs.map(volume);
    const skus = [
      ...new Set(
        boxes.flatMap((b) =>
          [...b.expected, ...b.counted].map((item) => item.sku_code),
        ),
      ),
    ];
    const catalog = await catalogData(tx, db, { ...scope, stock_id: stock }, skus);
    const details = (list: Item[]) =>
      list.map((item) => enrich(item, catalog.get(item.sku_code) || {}));
    return {
      id: receipt.id,
      request_id: scope.request_id,
      order_number: text(receipt.get("order_number")),
      can_operate: canOperate,
      status: text(receipt.get("status")),
      boxes: boxes.map((b) => ({
        ...b,
        expected: details(b.expected),
        counted: details(b.counted),
      })),
    };
  });
}

function matches(item: Item, code: string) {
  return [item.sku_code, item.client_item_code, item.barcode].some(
    (alias) => alias && normalizeBarcode(alias) === code,
  );
}

async function pieceForScan(
  tx: Transaction,
  db: Firestore,
  scope: Scope,
  box: Box,
  raw: string,
) {
  const codes = scanCodeCandidates(raw);
  let candidates = [
    ...new Map(
      [...box.expected, ...box.counted].map((row) => [row.sku_code, row]),
    ).values(),
  ].filter((item) =>
    codes.some((code) => matches(item, normalizeBarcode(code))),
  );
  if (!candidates.length || codes.length > 1) {
    // Um EAN antigo pode existir só no catálogo. Um item imprevisto só entra como sobra
    // após o operador justificar a diferença, e pertence ao mesmo cliente e estoque.
    const fields = codes.flatMap((code) => [
      ["barcode_key", normalizeBarcode(code)],
      ["barcode", code],
      ["sku_code_key", code],
      ["cod_cliente", code],
      ["sku_code", code],
    ]);
    const found = await Promise.all(
      fields.map(([field, val]) =>
        tx.get(db.collection("skus").where(field, "==", val)),
      ),
    );
    const skus = new Map(candidates.map((item) => [item.sku_code, item]));
    for (const row of found.flatMap((snapshot) => snapshot.docs)) {
      const data = row.data();
      if (
        recordOwner(data) !== scope.customer_code ||
        stockIdOf(data) !== scope.stock_id ||
        data.archived === true ||
        data.status === "archived"
      )
        continue;
      const sku = text(data.sku_code || data.cod_btg || row.id);
      const base = box.expected.find((i) => i.sku_code === sku) ?? {
        sku_code: sku,
        client_item_code: "",
        product_name: sku,
        barcode: "",
        size: "",
        photo_url: "",
        quantity: 0,
      };
      skus.set(sku, enrich(base, data));
    }
    if (!skus.size || codes.length > 1) {
      const catalog = await catalogData(
        tx,
        db,
        scope,
        box.expected.map((i) => i.sku_code),
      );
      for (const i of box.expected) {
        const item = enrich(i, catalog.get(i.sku_code) || {});
        if (codes.some((code) => matches(item, normalizeBarcode(code))))
          skus.set(item.sku_code, item);
      }
    }
    candidates = [...skus.values()];
  }
  if (!candidates.length)
    throw new HttpsError(
      "not-found",
      "Etiqueta de peça desconhecida para este estoque. Confira o código.",
    );
  if (candidates.length !== 1)
    throw new HttpsError(
      "failed-precondition",
      "Esta etiqueta identifica mais de um SKU. Confira o cadastro.",
    );
  return candidates[0]!;
}

export async function updateLocalDepotReceipt(
  db: Firestore,
  actor: StockActor,
  raw: unknown,
) {
  const selected = parse(mutationSchema, raw);
  const { customer_code: customer, request_id: request } = selected;
  const hash = (v: unknown) =>
    createHash("sha256").update(JSON.stringify(v)).digest("hex");
  return db.runTransaction(async (tx) => {
    const { receipt, receiptRef, requestRef, stock } = await shipment(tx, db, actor, selected, "operate");
    const input = { ...selected, stock_id: stock };
    const operation = db.collection("operational_operations").doc(
      "local_receipt_" + hash([customer, stock, request, actor.uid, input.idempotency_key]),
    );
    const fingerprint = hash(input);
    const previous = await tx.get(operation);
    if (previous.exists) {
      if (previous.get("input_hash") !== fingerprint)
        throw new HttpsError(
          "already-exists",
          "Esta leitura já foi usada com outros dados.",
        );
      return { ok: true };
    }
    await assertInventoryOperationsEnabled(tx, db);
    const boxes = await tx.get(
      receiptRef
        .collection("volumes")
        .where("code", "in", scanCodeCandidates(input.box_code))
        .limit(2),
    );
    if (boxes.size !== 1)
      throw new HttpsError(
        "not-found",
        "A caixa lida não pertence a esta transferência.",
      );
    const doc = boxes.docs[0]!;
    const box = volume(doc);
    const now = FieldValue.serverTimestamp();
    const checked = Number(receipt.get("checked_count"));
    const arrived = Number(receipt.get("arrived_count"));
    const total = Number(receipt.get("boxes_count"));
    if (
      !positive(total) ||
      !Number.isInteger(arrived) ||
      !Number.isInteger(checked) ||
      checked < 0 ||
      arrived < checked ||
      arrived > total
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Os totais do romaneio precisam de revisão.",
      );
    }
    if (input.action === "arrive") {
      if (box.status === "in_transit") {
        tx.update(doc.ref, {
          status: "arrived",
          arrived_by: actor.uid,
          arrived_at: now,
          revision: box.revision + 1,
        });
        tx.update(receiptRef, {
          arrived_count: arrived + 1,
          status: "receiving",
          updated_at: now,
        });
      }
    } else {
      if (arrived !== total)
        throw new HttpsError(
          "failed-precondition",
          "Registre a chegada de todas as caixas antes de conferir as peças.",
        );
      if (box.status !== "arrived")
        throw new HttpsError(
          "failed-precondition",
          "Esta caixa já foi conferida ou ainda está em trânsito.",
        );
      if (input.action === "scan") {
        const item = await pieceForScan(tx, db, input, box, input.piece_code);
        const counted = new Map(box.counted.map((row) => [row.sku_code, row]));
        const quantity = (counted.get(item.sku_code)?.quantity || 0) + 1;
        counted.set(item.sku_code, { ...item, quantity });
        if (counted.size > 200)
          throw new HttpsError(
            "failed-precondition",
            "A caixa excede o limite de SKUs do volume.",
          );
        tx.update(doc.ref, {
          counted: [...counted.values()],
          revision: box.revision + 1,
          updated_at: now,
        });
      } else if (input.action === "undo") {
        if (box.revision !== input.expected_revision)
          throw new HttpsError(
            "aborted",
            "A caixa mudou. Confira a contagem atual antes de desfazer.",
          );
        const current = box.counted.find(
          (item) => item.sku_code === input.sku_code,
        );
        if (!current)
          throw new HttpsError(
            "failed-precondition",
            "Nenhuma unidade lida para este SKU.",
          );
        const counted = box.counted
          .map((item) =>
            item.sku_code === current.sku_code
              ? { ...item, quantity: item.quantity - 1 }
              : item,
          )
          .filter((item) => item.quantity > 0);
        tx.update(doc.ref, {
          counted,
          revision: box.revision + 1,
          updated_at: now,
        });
      } else {
        if (box.revision !== input.expected_revision)
          throw new HttpsError(
            "aborted",
            "A conferência mudou. Releia a caixa antes de confirmar.",
          );
        const diffs = new Map(
          box.expected.map((row) => [row.sku_code, -row.quantity]),
        );
        for (const item of box.counted)
          diffs.set(
            item.sku_code,
            (diffs.get(item.sku_code) || 0) + item.quantity,
          );
        const differences = [...diffs]
          .filter(([, n]) => n !== 0)
          .map(([sku_code, difference_qty]) => ({ sku_code, difference_qty }));
        if (differences.length && !input.note)
          throw new HttpsError(
            "failed-precondition",
            "Justifique a falta, a sobra ou a peça diferente antes de confirmar.",
          );
        for (const item of box.counted) {
          tx.set(
            localBalanceRef(db, customer, stock, item.sku_code),
            {
              customer_code: customer,
              stock_id: stock,
              sku_code: item.sku_code,
              product_name: item.product_name,
              client_item_code: item.client_item_code,
              qty_on_hand: FieldValue.increment(item.quantity),
              updated_at: now,
            },
            { merge: true },
          );
        }
        tx.update(doc.ref, {
          status: "checked",
          revision: box.revision + 1,
          note: input.note || "",
          differences,
          checked_at: now,
          checked_by: actor.uid,
        });
        const last = checked + 1 === total;
        tx.update(receiptRef, {
          checked_count: checked + 1,
          status: last ? "received" : "receiving",
          updated_at: now,
        });
        if (last)
          tx.update(requestRef, {
            status: "received",
            received_at: now,
            updated_at: now,
          });
      }
    }
    tx.create(operation, {
      kind: "local_receipt." + input.action,
      customer_code: customer,
      stock_id: stock,
      request_id: request,
      target_id: box.id,
      actor_uid: actor.uid,
      input_hash: fingerprint,
      status: "completed",
      created_at: now,
    });
    return { ok: true };
  });
}
