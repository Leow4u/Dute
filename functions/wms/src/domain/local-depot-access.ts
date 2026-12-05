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
    destination_state: typeof doc.get("destination_state") === "string" ? String(doc.get("destination_state")) : null,
    operator_ids: (Array.isArray(doc.get("operator_ids"))
      ? doc.get("operator_ids")
      : []) as string[],
    connection_manager_ids: supportsLocalShopMirror(customer, stock)
      ? ((Array.isArray(doc.get("connection_manager_ids"))
          ? doc.get("connection_manager_ids")
          : []) as string[])
      : undefined,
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
    can_manage_connections:
      settings.enabled &&
      actor.role === "cliente" &&
      settings.connection_manager_ids?.includes(actor.uid) === true,
  };
}

/** Revalida a ACL do estoque e a concessão da conexão na própria transação. */
export async function assertStockConnectionManager(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customer: string,
  stock: string,
) {
  const scope = await localDepotScope(tx, db, actor, customer, stock);
  if (!scope.can_manage_connections)
    throw new HttpsError(
      "permission-denied",
      "Você não tem permissão para gerenciar a conexão deste estoque.",
    );
  return scope;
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
  connectionManagers?: unknown,
  expectedManagers?: unknown,
  destinationState?: unknown,
) {
  if (destinationState != null && (typeof destinationState !== "string" ||
    !/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(destinationState))) {
    throw new HttpsError("invalid-argument", "Selecione uma UF válida para o depósito.");
  }
  if (
    typeof enabled !== "boolean" ||
    !Array.isArray(operators) ||
    operators.length > 500
  )
    throw new HttpsError(
      "invalid-argument",
      "Informe a situação do depósito e os operadores liberados.",
    );
  if (
    [connectionManagers, expectedManagers].some(
      (list) =>
        list !== undefined && (!Array.isArray(list) || list.length > 500),
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Selecione usuários válidos para gerenciar a conexão.",
    );
  }
  const uniqueUsers = (selected: unknown[]): string[] =>
    [...new Set(selected.map((id) => localDocumentId(id, "Usuário")))].sort();
  const ids = uniqueUsers(operators);
  const managers = !Array.isArray(connectionManagers)
    ? undefined
    : uniqueUsers(connectionManagers);
  const expected = Array.isArray(expectedManagers)
    ? uniqueUsers(expectedManagers)
    : undefined;
  return db.runTransaction(async (tx) => {
    const current = await assertLocalDepot(
      tx,
      db,
      actor,
      customer,
      stock,
      "manage",
    );
    if (managers !== undefined && current.connection_manager_ids === undefined)
      throw new HttpsError(
        "invalid-argument",
        "Este estoque não oferece gestão de conexão.",
      );
    if (
      expected &&
      JSON.stringify(expected) !==
        JSON.stringify([...(current.connection_manager_ids ?? [])].sort())
    )
      throw new HttpsError(
        "failed-precondition",
        "As permissões da conexão mudaram. Reabra a configuração para revisar a seleção.",
      );
    // Cada concessão depende do usuário ativo do cliente e da ACL do estoque. O operador
    // é revalidado no momento de cada movimento, inclusive quando seu acesso for revogado.
    await Promise.all(
      [...new Set([...ids, ...(managers ?? [])])].map((uid) =>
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
    // Clientes da API anteriores não enviam gestores. Preservamos o campo em
    // atualizações parciais; uma lista vazia explícita revoga todas as pessoas.
    tx.set(
      ref,
      {
        enabled,
        operator_ids: ids,
        ...(destinationState !== undefined ? { destination_state: destinationState } : {}),
        ...(managers !== undefined ? { connection_manager_ids: managers } : {}),
        updated_at: FieldValue.serverTimestamp(),
        updated_by: actor.uid,
      },
      { merge: true },
    );
    return {
      enabled,
      operator_ids: ids,
      stock_id: stock,
      destination_state: destinationState === undefined ? current.destination_state : destinationState,
      ...(current.connection_manager_ids !== undefined
        ? { connection_manager_ids: managers ?? current.connection_manager_ids }
        : {}),
    };
  });
}
