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
  readCustomerStock,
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
    destination_stock_id: typeof doc.get("destination_stock_id") === "string" ? String(doc.get("destination_stock_id")) : null,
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

function sourceLink(db: Firestore, customer: string, destination: string) {
  return localStockRef(db, customer, destination).collection("local_settings").doc("source");
}

export async function incomingDepotSourceId(tx: Transaction, db: Firestore, customer: string, destination: string) {
  const link = await tx.get(sourceLink(db, customer, destination));
  return link.exists ? localDocumentId(link.get("stock_id"), "Origem") : null;
}

async function depotAtStock(tx: Transaction, db: Firestore, customer: string, stock: string) {
  const [settings, sourceId] = await Promise.all([
    localDepotSettings(tx, db, customer, stock),
    incomingDepotSourceId(tx, db, customer, stock),
  ]);
  if (!sourceId) return { own: settings, source: settings, incoming: false };
  const source = await localDepotSettings(tx, db, customer, sourceId);
  return { own: settings, source, incoming: true };
}

/** O seletor do portal anuncia a operação no destino. A conexão da loja continua na origem. */
export async function depotPortalFlags(tx: Transaction, db: Firestore, customer: string, stock: string, visibleStocks: Set<string>) {
  const { own, source, incoming } = await depotAtStock(tx, db, customer, stock);
  const local = source.enabled && (incoming ? source.destination_stock_id === stock : !own.destination_stock_id);
  const shop = own.enabled && supportsLocalShopMirror(customer, stock);
  const shopDepot = own.destination_stock_id ?? stock;
  return {
    ...(local && { local_depot_enabled: true }),
    ...(shop && { stock_connection_enabled: true }),
    ...(shop && visibleStocks.has(shopDepot) && { shop_depot_stock_id: shopDepot }),
  };
}

async function sourceSettingsScope(tx: Transaction, db: Firestore, actor: StockActor, customer: string, stock: string) {
  const identity = await assertStockAccess(tx, db, actor, customer, stock);
  const settings = await localDepotSettings(tx, db, customer, identity.stock_id);
  return {
    ...settings,
    ...identity,
    source_stock_id: identity.stock_id,
    can_operate: settings.enabled && actor.role === "cliente" && settings.operator_ids.includes(actor.uid),
    can_manage_connections: settings.enabled && actor.role === "cliente" && settings.connection_manager_ids?.includes(actor.uid) === true,
  };
}

export async function localDepotScope(tx: Transaction, db: Firestore, actor: StockActor, customer: string, stock: string) {
  const identity = await assertStockAccess(tx, db, actor, customer, stock);
  const { source, incoming } = await depotAtStock(tx, db, customer, identity.stock_id);
  // A operação interna pode consultar o livro da origem. No portal o único endereço autorizado é o destino.
  if ((incoming && source.destination_stock_id !== stock) ||
      (!incoming && source.destination_stock_id && actor.role === "cliente")) {
    throw new HttpsError("permission-denied", "Você não tem acesso a este depósito local.");
  }
  return {
    ...source,
    ...identity,
    source_stock_id: source.stock_id,
    can_operate: source.enabled && actor.role === "cliente" && source.operator_ids.includes(actor.uid),
    can_manage_connections: !incoming && source.enabled && actor.role === "cliente" && source.connection_manager_ids?.includes(actor.uid) === true,
  };
}

export async function canReadDepotSource(
  tx: Transaction, db: Firestore, actor: StockActor, customer: string, destination: string, source: string,
) {
  if (source === destination || actor.role !== "cliente") return true;
  try {
    await assertStockAccess(tx, db, actor, customer, source);
    return true;
  } catch (error) {
    if (error instanceof HttpsError && error.code === "permission-denied") return false;
    throw error;
  }
}

export async function assertStockConnectionReader(tx: Transaction, db: Firestore, actor: StockActor, customer: string, stock: string) {
  const scope = await sourceSettingsScope(tx, db, actor, customer, stock);
  if (!scope.enabled) throw new HttpsError("failed-precondition", "Depósito local desativado para este estoque.");
  return scope;
}

/** Revalida a ACL do estoque e a concessão da conexão na própria transação. */
export async function assertStockConnectionManager(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customer: string,
  stock: string,
) {
  const scope = await sourceSettingsScope(tx, db, actor, customer, stock);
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
  if (mode === "manage") {
    const source = await sourceSettingsScope(tx, db, actor, customer, stock);
    if (!["owner", "admin"].includes(actor.role))
      throw new HttpsError(
        "permission-denied",
        "Somente a administração pode configurar o depósito local.",
      );
    await assertManagedWarehouseCustomer(tx, db, customer);
    return source;
  }
  const scope = await localDepotScope(tx, db, actor, customer, stock);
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
  return scope;
}

function signalDepotChange(tx: Transaction, db: Firestore, customer: string) {
  tx.set(db.collection("client_portal_status").doc(customer), {
    customer_code: customer, stock_access_updated_at: FieldValue.serverTimestamp(),
  }, { merge: true });
}

async function hasDepotHistory(tx: Transaction, db: Firestore, customer: string, stock: string) {
  const root = localStockRef(db, customer, stock);
  const collections = ["local_replenishments", "local_issues", "local_balances", "local_receipts", "local_policies"];
  const history = await Promise.all(collections.map(name => tx.get(root.collection(name).limit(1))));
  return history.some(result => !result.empty);
}

type DepotOperationSettings = Pick<Awaited<ReturnType<typeof localDepotSettings>>, "enabled" | "operator_ids" | "destination_state">;

async function assertAvailableDepotDestination(
  tx: Transaction, db: Firestore, customer: string, destination: string, operation: DepotOperationSettings,
) {
  await readCustomerStock(tx, db, customer, destination);
  const target = await localDepotSettings(tx, db, customer, destination);
  if (target.destination_stock_id || await incomingDepotSourceId(tx, db, customer, destination)) {
    throw new HttpsError("failed-precondition", "O destino já possui um vínculo com outro estoque.");
  }
  if (await hasDepotHistory(tx, db, customer, destination)) {
    throw new HttpsError("failed-precondition", "O depósito de destino possui histórico ou políticas de reposição próprios.");
  }
  if (supportsLocalShopMirror(customer, destination)) {
    throw new HttpsError("failed-precondition", "O STORE do BTG administra a conexão da loja e deve permanecer como origem.");
  }
  const integrations = localStockRef(db, customer, destination).collection("local_integrations");
  const [connected, oauth] = await Promise.all([
    tx.get(integrations.where("enabled", "==", true).limit(1)),
    tx.get(integrations.doc("bling_oauth")),
  ]);
  if (!connected.empty || oauth.get("state_hash") || oauth.get("processing_secret") || oauth.get("pending_secret")) {
    throw new HttpsError("failed-precondition", "O destino possui uma conexão de loja ativa ou em andamento.");
  }
  if (!target.enabled) return;
  if (!operation.enabled) {
    throw new HttpsError("failed-precondition", "O destino está habilitado. Habilite o depósito de origem antes de vinculá-lo.");
  }
  if (target.operator_ids.some(uid => !operation.operator_ids.includes(uid))) {
    throw new HttpsError("failed-precondition", "O destino possui operadores ausentes na configuração da origem.");
  }
  if (target.destination_state && target.destination_state !== operation.destination_state) {
    throw new HttpsError("failed-precondition", "A UF configurada para o depósito de destino difere da UF da origem.");
  }
}

/** Após autorização administrativa, altera ambas as pontas sem mover o livro existente nem alterar concessões. */
export async function setLocalDepotDestinationInTransaction(
  tx: Transaction, db: Firestore, customer: string, stock: string, destination: string | null, expectedDestination: string | null,
  operation?: DepotOperationSettings,
) {
  if (destination === stock) throw new HttpsError("invalid-argument", "Escolha um estoque de destino diferente da origem.");
  await readCustomerStock(tx, db, customer, stock);
  const current = await depotAtStock(tx, db, customer, stock);
  if (current.incoming) throw new HttpsError("failed-precondition", "Este estoque já recebe reposições de uma origem.");
  const previous = current.own.destination_stock_id;
  if (previous !== expectedDestination) throw new HttpsError("failed-precondition", "O destino mudou. Reabra a configuração do depósito.");
  if (previous) {
    const link = await tx.get(sourceLink(db, customer, previous));
    if (link.get("stock_id") !== stock) throw new HttpsError("failed-precondition", "Confira o vínculo de origem deste depósito.");
  }
  if (destination === previous) return;
  if (destination) {
    await assertAvailableDepotDestination(tx, db, customer, destination, operation ?? current.own);
  }
  // O histórico de uma relação explícita pertence ao seu destino, inclusive após uma desativação.
  if (previous && await hasDepotHistory(tx, db, customer, stock)) {
    throw new HttpsError("failed-precondition", "Este vínculo possui histórico no depósito. Desative-o para suspender a operação.");
  }
  if (previous) tx.delete(sourceLink(db, customer, previous));
  if (destination) tx.create(sourceLink(db, customer, destination), { stock_id: stock });
  const config = localStockRef(db, customer, stock).collection("local_settings").doc("depot");
  tx.set(config, { destination_stock_id: destination, enabled: current.own.enabled, ...operation }, { merge: true });
  signalDepotChange(tx, db, customer);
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
  destinationStock?: unknown,
  expectedDestination?: unknown,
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
    if (expectedDestination !== undefined && expectedDestination !== current.destination_stock_id) {
      throw new HttpsError("failed-precondition", "O destino mudou. Reabra a configuração do depósito.");
    }
    const destination = destinationStock === undefined ? current.destination_stock_id :
      destinationStock === null ? null : localDocumentId(destinationStock, "Estoque de destino");
    if (await incomingDepotSourceId(tx, db, customer, stock))
      throw new HttpsError("failed-precondition", "Este estoque já recebe reposições de uma origem.");
    const validateMember = (uid: string, stockId: string) =>
      assertStockAccess(tx, db, { uid, role: "cliente", customer_code: customer }, customer, stockId);
    await Promise.all([
      ...ids.map(uid => validateMember(uid, destination ?? stock)),
      ...(managers ?? []).map(uid => validateMember(uid, stock)),
    ]);
    if (destination !== current.destination_stock_id) {
      await setLocalDepotDestinationInTransaction(tx, db, customer, stock, destination, current.destination_stock_id, {
        enabled, operator_ids: ids,
        destination_state: destinationState === undefined ? current.destination_state : destinationState,
      });
    } else {
      signalDepotChange(tx, db, customer);
    }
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
      destination_stock_id: destination,
      destination_state: destinationState === undefined ? current.destination_state : destinationState,
      ...(current.connection_manager_ids !== undefined
        ? { connection_manager_ids: managers ?? current.connection_manager_ids }
        : {}),
    };
  });
}
