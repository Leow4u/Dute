import {
  FieldValue,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import {
  assertStockAccess,
  assertManagedWarehouseCustomer,
  DEFAULT_STOCK_ID,
  type StockActor,
} from "./customer-stocks.js";
import { CLIENT_ACCESS_COLLECTION } from "./customer-profile.js";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";

export function supportsLocalShopMirror(customer: string, stock: string) {
  return customer === LEGACY_CUSTOMER_CODE && stock === DEFAULT_STOCK_ID;
}

export function localDocumentId(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim() !== value ||
    Buffer.byteLength(value, "utf8") > 1500 ||
    /[\/\p{Cc}]/u.test(value) ||
    value === "." ||
    value === ".." ||
    /^__.*__$/.test(value)
  )
    throw new HttpsError("invalid-argument", `${label} inválido.`);
  return value;
}

export function localStockRef(
  db: Firestore,
  customerCode: string,
  stockId: string,
) {
  return db
    .collection(CLIENT_ACCESS_COLLECTION)
    .doc(localDocumentId(customerCode, "Cliente"))
    .collection("stocks")
    .doc(localDocumentId(stockId, "Estoque"));
}
export function localBalanceRef(
  db: Firestore,
  customerCode: string,
  stockId: string,
  sku: string,
) {
  return localStockRef(db, customerCode, stockId)
    .collection("local_balances")
    .doc(localDocumentId(sku, "SKU"));
}

export async function localDepotSettings(
  tx: Transaction,
  db: Firestore,
  customer: string,
  stock: string,
) {
  const ref = localStockRef(db, customer, stock)
    .collection("local_settings")
    .doc("depot");
  const doc = await tx.get(ref);
  return {
    enabled: doc.exists
      ? doc.get("enabled") === true
      : customer === LEGACY_CUSTOMER_CODE && stock === DEFAULT_STOCK_ID,
    operator_ids: (Array.isArray(doc.get("operator_ids"))
      ? doc.get("operator_ids")
      : []) as string[],
    stock_id: stock,
  };
}

export async function localDepotScope(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customer: string,
  stock: string,
) {
  const identity = await assertStockAccess(tx, db, actor, customer, stock);
  const settings = await localDepotSettings(
    tx,
    db,
    customer,
    identity.stock_id,
  );
  return {
    ...identity,
    ...settings,
    can_operate:
      settings.enabled &&
      actor.role === "cliente" &&
      settings.operator_ids.includes(actor.uid),
  };
}

export async function assertLocalDepot(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customer: string,
  stock: string,
  mode: "read" | "operate" | "manage",
) {
  const scope = await localDepotScope(tx, db, actor, customer, stock);
  if (mode === "manage") {
    if (!["owner", "admin"].includes(actor.role))
      throw new HttpsError(
        "permission-denied",
        "Somente a administração pode configurar o depósito local.",
      );
    await assertManagedWarehouseCustomer(tx, db, customer);
  } else {
    if (!scope.enabled)
      throw new HttpsError(
        "failed-precondition",
        "Depósito local desativado para este estoque.",
      );
    if (mode === "operate" && !scope.can_operate)
      throw new HttpsError(
        "permission-denied",
        "Você não está liberado para operar este depósito local.",
      );
  }
  return scope;
}

export async function saveLocalDepotConfig(
  db: Firestore,
  actor: StockActor,
  customer: string,
  stock: string,
  enabled: unknown,
  operators: unknown,
) {
  if (
    typeof enabled !== "boolean" ||
    !Array.isArray(operators) ||
    operators.length > 500
  )
    throw new HttpsError(
      "invalid-argument",
      "Informe a situação do depósito e os operadores liberados.",
    );
  const ids = [
    ...new Set(operators.map((id) => localDocumentId(id, "Usuário"))),
  ].sort();
  return db.runTransaction(async (tx) => {
    await assertLocalDepot(tx, db, actor, customer, stock, "manage");
    // Cada concessão depende do usuário ativo do cliente e da ACL do estoque. O operador
    // é revalidado no momento de cada movimento, inclusive quando seu acesso for revogado.
    await Promise.all(
      ids.map((uid) =>
        assertStockAccess(
          tx,
          db,
          { uid, role: "cliente", customer_code: customer },
          customer,
          stock,
        ),
      ),
    );
    const ref = localStockRef(db, customer, stock)
      .collection("local_settings")
      .doc("depot");
    tx.set(ref, {
      enabled,
      operator_ids: ids,
      updated_at: FieldValue.serverTimestamp(),
      updated_by: actor.uid,
    });
    return { enabled, operator_ids: ids, stock_id: stock };
  });
}
