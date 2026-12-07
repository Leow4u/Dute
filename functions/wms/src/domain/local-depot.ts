import { assertLegacyStockWritable } from "./furniture-legacy.js";
import { createHash } from "node:crypto";
import {
  FieldValue,
  type DocumentData,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { stockIdOf, type StockActor } from "./customer-stocks.js";
import {
  assertLocalDepot,
  canReadDepotSource,
  localBalanceRef,
  localDepotScope,
  localDocumentId,
  localStockRef,
  supportsLocalShopMirror,
} from "./local-depot-access.js";
import {
  assertInventoryOperationsEnabled,
  createCustomerRequestInTransaction,
  type OperationalActor,
} from "./operations.js";

type Row = Record<string, unknown>;
type Line = { sku_code: string; quantity: number };
type StockScope = { customer_code: string; stock_id: string };
const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const amount = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
function iso(value: any): string | null {
  if (typeof value === "string") return value;
  return typeof value?.toDate === "function"
    ? value.toDate().toISOString()
    : null;
}
function linesOf(value: unknown): Line[] {
  if (!Array.isArray(value) || !value.length || value.length > 50)
    throw new HttpsError("invalid-argument", "Informe de 1 a 50 itens.");
  const seen = new Set<string>();
  return value
    .map((line) => {
      const sku_code = localDocumentId(line?.sku_code, "SKU");
      const quantity = amount(line?.quantity);
      if (!quantity || quantity > 999999 || seen.has(sku_code))
        throw new HttpsError(
          "invalid-argument",
          "Confira as quantidades e remova os SKUs repetidos.",
        );
      seen.add(sku_code);
      return { sku_code, quantity };
    })
    .sort((left, right) => left.sku_code.localeCompare(right.sku_code));
}
function checkScope(row: Row, scope: StockScope) {
  return (
    row.customer_code === scope.customer_code &&
    stockIdOf(row) === scope.stock_id
  );
}
function itemFrom(row: DocumentData) {
  return {
    sku_code: text(row.sku_code),
    client_item_code: text(row.client_item_code),
    product_name: text(row.product_name) || text(row.sku_code),
    size: text(row.size),
    color: text(row.color),
    detail: [row.color, row.size].filter(Boolean).join(" · "),
    photo_url:
      text(row.primary_photo_url) ||
      text(row.photo_url) ||
      text(row.photo_urls?.[0]),
    barcode: text(row.barcode),
    central_available: amount(row.qty_available),
  };
}
async function findCatalogItem(
  tx: Transaction,
  db: Firestore,
  scope: StockScope,
  sku: string,
) {
  const rows = await tx.get(
    db
      .collection("client_inventory")
      .where("customer_code", "==", scope.customer_code)
      .where("sku_code", "==", sku),
  );
  const matches = rows.docs.filter((d) => checkScope(d.data(), scope));
  if (matches.length !== 1)
    throw new HttpsError(
      "failed-precondition",
      "O SKU não tem um cadastro único neste estoque.",
    );
  return itemFrom(matches[0]!.data());
}
const params = [
  "minimum_stock",
  "target_stock",
  "shop_minimum_stock",
  "shop_target_stock",
] as const;
type Policy = Record<(typeof params)[number], number | null>;
function policyValues(row?: Row): Policy {
  return Object.fromEntries(
    params.map((k) => [k, typeof row?.[k] === "number" ? row[k] : null]),
  ) as Policy;
}
export async function setLocalPolicy(
  db: Firestore,
  actor: StockActor,
  selected: StockScope,
  data: Row,
) {
  const sku = localDocumentId(data.sku_code, "SKU");
  const policy = policyValues(data);
  for (const [minimum, target] of [
    ["minimum_stock", "target_stock"],
    ["shop_minimum_stock", "shop_target_stock"],
  ] as const) {
    const a = policy[minimum],
      b = policy[target];
    if (
      (data[minimum] !== null && data[minimum] !== a) ||
      (data[target] !== null && data[target] !== b) ||
      (a === null) !== (b === null) ||
      (a !== null &&
        b !== null &&
        (!Number.isSafeInteger(a) ||
          !Number.isSafeInteger(b) ||
          a < 0 ||
          b < a ||
          b > 999999))
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Informe mínimo e alvo juntos. O alvo precisa cobrir o mínimo.",
      );
    }
  }
  return db.runTransaction(async (tx) => {
    await assertLocalDepot(
      tx,
      db,
      actor,
      selected.customer_code,
      selected.stock_id,
      "manage",
    );
    const depot = await localDepotScope(tx, db, actor, selected.customer_code, selected.stock_id);
    const scope = { ...selected, stock_id: depot.source_stock_id };
    await findCatalogItem(tx, db, scope, sku);
    tx.set(
      localStockRef(db, scope.customer_code, scope.stock_id)
        .collection("local_policies")
        .doc(sku),
      {
        ...policy,
        sku_code: sku,
        updated_by: actor.uid,
        updated_at: FieldValue.serverTimestamp(),
      },
    );
    return { sku_code: sku, ...policy };
  });
}

function publicOrder(d: FirebaseFirestore.QueryDocumentSnapshot) {
  const row = d.data();
  return {
    id: d.id,
    source: row.source,
    status: row.status,
    items: row.items || [],
    request_number: row.request_number || null,
    order_id: row.order_id || null,
    order_number: row.order_number || null,
    pick_task_id: row.pick_task_id || null,
    receipt_id: row.receipt_id || null,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}
function add(sum: Map<string, number>, sku: string, qty: number) {
  sum.set(sku, (sum.get(sku) || 0) + qty);
}

async function pipeline(
  tx: Transaction,
  orders: { status: string; items: Line[] }[],
  receipts: FirebaseFirestore.QueryDocumentSnapshot[],
) {
  const awaiting = new Map<string, number>(),
    inTransit = new Map<string, number>();
  for (const order of orders)
    if (order.status === "pending" || order.status === "approved") {
      for (const line of order.items)
        add(awaiting, line.sku_code, amount(line.quantity));
    }
  await Promise.all(
    receipts
      .filter((d) => d.get("checked_count") < d.get("boxes_count"))
      .map(async (receipt) => {
        const volumes = await tx.get(receipt.ref.collection("volumes"));
        for (const volume of volumes.docs)
          if (volume.get("status") !== "checked") {
            for (const line of volume.get("expected") as Line[])
              add(inTransit, line.sku_code, amount(line.quantity));
          }
      }),
  );
  return { awaiting, inTransit };
}

export async function getLocalDepotFor(
  db: Firestore,
  actor: StockActor,
  selected: StockScope,
) {
  return db.runTransaction(
    async (tx) => {
      const auth = await localDepotScope(tx, db, actor, selected.customer_code, selected.stock_id);
      const scope = { ...selected, stock_id: auth.source_stock_id };
      const canReadCentral = auth.enabled && await canReadDepotSource(
        tx, db, actor, scope.customer_code, selected.stock_id, scope.stock_id,
      );
      const hasShopMirror = auth.enabled && canReadCentral && supportsLocalShopMirror(scope.customer_code, scope.stock_id);
      const summary = {
        enabled: auth.enabled,
        has_shop_mirror: hasShopMirror,
        ...(hasShopMirror && { shop_stock_id: scope.stock_id }),
        can_operate: auth.can_operate,
        can_manage_connections: auth.can_manage_connections,
        stock_id: selected.stock_id,
        stock_name: auth.name,
      };
      if (!auth.enabled)
        return {
          ...summary,
          items: [],
          issues: [],
          receipts: [],
          replenishments: [],
        };
      const ref = localStockRef(db, scope.customer_code, scope.stock_id);
      const [catalog, balances, policies, orders, receipts, issues] =
        await Promise.all([
          tx.get(
            db
              .collection("client_inventory")
              .where("customer_code", "==", scope.customer_code),
          ),
          tx.get(ref.collection("local_balances")),
          tx.get(ref.collection("local_policies")),
          tx.get(
            ref
              .collection("local_replenishments")
              .orderBy("created_at", "desc"),
          ),
          tx.get(
            ref.collection("local_receipts").orderBy("shipped_at", "desc"),
          ),
          tx.get(ref.collection("local_issues").orderBy("created_at", "desc")),
        ]);
      const policy = new Map(
        policies.docs.map((d) => [d.id, policyValues(d.data())]),
      );
      const local = new Map(
        balances.docs.map((d) => [d.id, amount(d.get("qty_on_hand"))]),
      );
      const replenishments = orders.docs.map(publicOrder);
      const { awaiting, inTransit } = await pipeline(
        tx,
        replenishments,
        receipts.docs,
      );
      const items = catalog.docs
        .filter((d) => checkScope(d.data(), scope))
        .map((d) => {
          const item = itemFrom(d.data()),
            sku = item.sku_code;
          return {
            ...item,
            central_available: canReadCentral ? item.central_available : null,
            local_on_hand: local.get(sku) || 0,
            ...(policy.get(sku) || policyValues()),
            awaiting_qty: awaiting.get(sku) || 0,
            in_transit_qty: inTransit.get(sku) || 0,
          };
        })
        .sort(
          (a, b) =>
            a.product_name.localeCompare(b.product_name, "pt-BR") ||
            a.sku_code.localeCompare(b.sku_code),
        );
      return {
        ...summary,
        items,
        replenishments,
        receipts: receipts.docs.map((d) => ({
          id: d.id,
          order_id: d.get("order_id"),
          order_number: d.get("order_number"),
          request_id: d.get("request_id"),
          status: d.get("status"),
          boxes_count: d.get("boxes_count"),
          checked_count: d.get("checked_count"),
          arrived_count: d.get("arrived_count"),
          shipped_at: iso(d.get("shipped_at")),
        })),
        issues: issues.docs.map((d) => ({
          id: d.id,
          items: d.get("items") || [],
          created_at: iso(d.get("created_at")),
        })),
      };
    },
    { readOnly: true },
  );
}

export async function mutateLocalDepot(
  db: Firestore,
  actor: OperationalActor,
  selected: StockScope,
  data: Row,
  kind: "issue" | "replenish",
) {
  const items = linesOf(data.items);
  const key = localDocumentId(data.idempotency_key, "Chave de idempotência");
  const src = kind === "replenish" ? data.source : null;
  if (kind === "replenish" && src !== "manual" && src !== "suggested")
    throw new HttpsError("invalid-argument", "Informe a origem da reposição.");
  const checksum = (input: unknown) =>
    createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const signature = checksum([src, items]);
  const submit = () =>
    db.runTransaction(async (tx) => {
      const stock = await assertLocalDepot(tx, db, actor, selected.customer_code, selected.stock_id, "operate");
      const scope = { ...selected, stock_id: stock.source_stock_id };
      const id = checksum([actor.uid, scope.customer_code, scope.stock_id, kind, key]);
      const ref = localStockRef(db, scope.customer_code, scope.stock_id);
      const command = ref.collection("local_commands").doc(id);
      const replay = await tx.get(command);
      if (replay.exists) {
        if (replay.get("signature") !== signature)
          throw new HttpsError(
            "already-exists",
            "Esta chave já foi usada com outros itens.",
          );
        return replay.get("result") as {
          id: string;
          status: string;
          request_number?: string;
        };
      }
      await assertLegacyStockWritable(tx, db, scope.customer_code);
      if (kind === "issue") await assertInventoryOperationsEnabled(tx, db);
      const catalog = await Promise.all(
        items.map((line) => findCatalogItem(tx, db, scope, line.sku_code)),
      );
      const lines = items.map((line, i) => ({
        ...line,
        product_name: catalog[i]!.product_name,
        client_item_code: catalog[i]!.client_item_code,
        barcode: catalog[i]!.barcode,
        size: catalog[i]!.size,
        color: catalog[i]!.color,
        photo_url: catalog[i]!.photo_url,
      }));
      const stamp = {
        ...scope,
        created_by: actor.uid,
        created_at: FieldValue.serverTimestamp(),
      };
      let result: { id: string; status: string; request_number?: string };
      if (kind === "issue") {
        const balances = await tx.getAll(
          ...lines.map((l) =>
            localBalanceRef(
              db,
              scope.customer_code,
              scope.stock_id,
              l.sku_code,
            ),
          ),
        );
        for (const [i, balance] of balances.entries()) {
          const item = lines[i]!,
            onHand = amount(balance.get("qty_on_hand"));
          if (
            !balance.exists ||
            !checkScope(balance.data()!, scope) ||
            balance.get("sku_code") !== item.sku_code ||
            onHand < item.quantity
          )
            throw new HttpsError(
              "failed-precondition",
              `Saldo local insuficiente para ${item.client_item_code || item.sku_code}.`,
            );
        }
        for (const [i, balance] of balances.entries())
          tx.update(balance.ref, {
            qty_on_hand:
              amount(balance.get("qty_on_hand")) - lines[i]!.quantity,
            updated_at: FieldValue.serverTimestamp(),
          });
        result = { id, status: "issued" };
        tx.create(ref.collection("local_issues").doc(id), {
          ...stamp,
          ...result,
          items: lines,
        });
      } else {
        // Uma solicitação ainda sem documento também concorre com as demais.
        // A versão serializa duas sugestões calculadas antes de qualquer pedido pendente.
        const planning = ref.collection("local_settings").doc("planning");
        await tx.get(planning);
        if (src === "suggested") {
          const [policies, balances, orders, receipts] = await Promise.all([
            tx.getAll(
              ...items.map((l) =>
                ref.collection("local_policies").doc(l.sku_code),
              ),
            ),
            tx.getAll(
              ...items.map((l) =>
                localBalanceRef(
                  db,
                  scope.customer_code,
                  scope.stock_id,
                  l.sku_code,
                ),
              ),
            ),
            tx.get(
              ref
                .collection("local_replenishments")
                .where("status", "in", ["pending", "approved"]),
            ),
            tx.get(
              ref
                .collection("local_receipts")
                .where("status", "in", [
                  "in_transit",
                  "arrived",
                  "checking",
                  "receiving",
                ]),
            ),
          ]);
          const { awaiting, inTransit } = await pipeline(
            tx,
            orders.docs.map(publicOrder),
            receipts.docs,
          );
          items.forEach((line, i) => {
            const policy = policyValues(policies[i]!.data());
            const position =
              amount(balances[i]!.get("qty_on_hand")) +
              (awaiting.get(line.sku_code) || 0) +
              (inTransit.get(line.sku_code) || 0);
            if (
              policy.minimum_stock === null ||
              policy.target_stock === null ||
              position >= policy.minimum_stock ||
              line.quantity > policy.target_stock - position
            )
              throw new HttpsError(
                "failed-precondition",
                "A reposição sugerida mudou. Atualize o depósito e confira as quantidades.",
              );
          });
        }
        const request = await createCustomerRequestInTransaction(
          tx,
          db,
          {
            ...scope,
            type: "retirada",
            priority: "normal",
            destination: `Depósito local · ${stock.name}`,
            ...(stock.destination_state ? { destination_state: stock.destination_state } : {}),
            title: "Reposição do depósito local",
            idempotency_key: id,
            items: lines,
          },
          actor,
          { destinationStockId: selected.stock_id },
        );
        tx.set(planning, { version: FieldValue.increment(1) });
        result = {
          id: String(request.id),
          request_number: String(request.request_number),
          status: "pending",
        };
        tx.create(ref.collection("local_replenishments").doc(result.id), {
          ...stamp,
          ...result,
          source: src,
          items: lines,
        });
      }
      tx.create(command, { ...stamp, signature, kind, result });
      return result;
    });
  try {
    return await submit();
  } catch (error) {
    // Sob contenção, o serviço também pode devolver a transação encerrada como
    // INVALID_ARGUMENT. Reiniciamos com a mesma chave e revalidamos a ACL.
    const failure = error as { code?: unknown; details?: unknown };
    if (
      failure?.code !== 3 ||
      failure.details !== "Transaction is invalid or closed."
    )
      throw error;
    return submit();
  }
}
