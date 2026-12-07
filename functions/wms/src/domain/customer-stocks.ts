import { createHash } from "node:crypto";
import {
  FieldValue,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import {
  CLIENT_ACCESS_COLLECTION,
  contractedModulesFrom,
  customerCodeProblem,
  isProspect,
  portalAtivoFrom,
} from "./customer-profile.js";
import { eligibleCustomer } from "./furniture-eligibility.js";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";

/**
 * O estoque original mantém seus saldos, pedidos e IDs. Registro sem stock_id
 * pertence a 'store'. Enquanto o documento desse estoque não existir, usuários
 * ativos do próprio cliente mantêm o acesso histórico. Salvar os acessos gera o
 * documento e desliga a herança, inclusive se ninguém for selecionado.
 * Criar o primeiro estoque adicional também materializa o acesso então vigente
 * ao estoque original. Convites posteriores precisam de liberação individual.
 * Todos os outros estoques nascem com uma lista explícita, vazia por padrão.
 */
export const DEFAULT_STOCK_ID = "store";
const STAFF_READ = ["owner", "admin", "interno", "wms", "suporte"];
const MANAGERS = ["owner", "admin"];

export type StockActor = { uid: string; role: string; customer_code?: string };
export type StockSummary = { stock_id: string; name: string };
export type ManagedStock = StockSummary & { allowed_user_ids: string[]; furniture_write_user_ids: string[]; legacy_open: boolean };

function deny(): never {
  throw new HttpsError("permission-denied", "Você não tem acesso a este estoque.");
}

function checkedCustomerCode(value: unknown): string {
  const code = typeof value === "string" ? value.trim() : "";
  const problem = customerCodeProblem(code);
  if (problem) throw new HttpsError("invalid-argument", problem);
  return code;
}

function checkedStockId(id: unknown): string {
  if (id === undefined || id === null) return DEFAULT_STOCK_ID;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || /^__.*__$/.test(id)) {
    throw new HttpsError("invalid-argument", "Identificador de estoque inválido.");
  }
  return id;
}

export function stockIdOf(record?: { stock_id?: unknown } | Record<string, unknown> | null): string {
  return checkedStockId(record?.stock_id);
}

function defaultName(code: string) {
  return code === LEGACY_CUSTOMER_CODE ? "STORE" : "Estoque principal";
}

function stockLabel(value: unknown): string {
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}]/u.test(value)) {
    throw new HttpsError("invalid-argument", "Informe um nome válido para o estoque.");
  }
  const label = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!label.length || label.length > 80)
    throw new HttpsError("invalid-argument", "Use de 1 a 80 caracteres no nome do estoque.");
  return label;
}

function nameKey(label: string): string {
  return label.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}

function grantIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (id) =>
        typeof id !== "string" || !id || id.trim() !== id || id.length > 128 || customerCodeProblem(id),
    )
  ) {
    throw new HttpsError("invalid-argument", "Selecione usuários válidos para o acesso.");
  }
  return [...new Set<string>(value)].sort();
}

export function stockCollection(db: Firestore, code: string) {
  return db.collection(CLIENT_ACCESS_COLLECTION).doc(checkedCustomerCode(code)).collection("stocks");
}

function stockFrom(snapshot: DocumentSnapshot, code: string): ManagedStock | undefined {
  if (!snapshot.exists) {
    if (snapshot.id !== DEFAULT_STOCK_ID) return undefined;
    return { stock_id: snapshot.id, name: defaultName(code), allowed_user_ids: [], furniture_write_user_ids: [], legacy_open: true };
  }
  const doc = snapshot.data()!;
  const allowed = Array.isArray(doc.allowed_user_ids)
    ? doc.allowed_user_ids.filter((id): id is string => typeof id === "string") : [];
  // A ACL inválida ou ausente num documento existente não recupera a herança.
  return {
    stock_id: snapshot.id,
    name: String(doc.name || (snapshot.id === DEFAULT_STOCK_ID ? defaultName(code) : snapshot.id)),
    allowed_user_ids: allowed,
    furniture_write_user_ids: Array.isArray(doc.furniture_write_user_ids)
      ? doc.furniture_write_user_ids.filter((id): id is string => allowed.includes(id)) : [],
    legacy_open: false,
  };
}

function summary(stock: StockSummary): StockSummary {
  return { stock_id: stock.stock_id, name: stock.name };
}

function activePerson(row: Record<string, unknown> | undefined) {
  return !!row && row.access_disabled !== true && row.directory_hidden !== true;
}

async function actorProfile(
  tx: Transaction,
  db: Firestore,
  actor: Pick<StockActor, "uid"> & Partial<StockActor>,
) {
  const row = (await tx.get(db.collection("users").doc(actor.uid))).data();
  if (!row || !activePerson(row) || (actor.role !== undefined && row.role !== actor.role)) deny();
  return {
    uid: actor.uid,
    role: String(row.role),
    customer_code: row.customer_code as string | undefined,
  };
}

function customerFor(profile: StockActor, requested: unknown) {
  if (profile.role !== "cliente") {
    if (!STAFF_READ.includes(profile.role)) deny();
    return checkedCustomerCode(requested);
  }
  if (!profile.customer_code || (requested !== undefined && profile.customer_code !== requested)) deny();
  return checkedCustomerCode(profile.customer_code);
}

async function assertPortalContract(tx: Transaction, db: Firestore, code: string) {
  const row = (await tx.get(db.collection(CLIENT_ACCESS_COLLECTION).doc(code))).data();
  if (!portalAtivoFrom(row?.portal_ativo) || !contractedModulesFrom(row?.modules).includes("wms"))
    deny();
  const furnitureEnabled = row?.furniture_enabled === true;
  if (furnitureEnabled) await eligibleCustomer({ db, tx, customer: code });
  return furnitureEnabled;
}

function visibleStock(stock: ManagedStock, uid: string, furnitureEnabled: boolean) {
  if (furnitureEnabled && (stock.stock_id === "geral" || stock.legacy_open)) return false;
  return stock.legacy_open || stock.allowed_user_ids.includes(uid);
}

/** Para operação interna já autorizada. Sempre ler antes das escritas da transação. */
export async function readCustomerStock(
  tx: Transaction,
  db: Firestore,
  customerCode: string,
  stockId?: unknown,
): Promise<StockSummary> {
  const snapshot = await tx.get(stockCollection(db, customerCode).doc(checkedStockId(stockId)));
  const stock = stockFrom(snapshot, customerCode);
  if (!stock || (stock.legacy_open && (await tx.get(snapshot.ref.parent.parent!)).get("furniture_enabled") === true)) {
    throw new HttpsError("not-found", "Estoque não encontrado para este cliente.");
  }
  return summary(stock);
}

/** Valida o perfil e a ACL na mesma transação que usa/reserva o saldo. */
export async function assertStockAccess(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customerCode: string,
  stockId?: unknown,
): Promise<StockSummary> {
  const current = await actorProfile(tx, db, actor);
  const code = customerFor(current, customerCode);
  if (current.role !== "cliente") return readCustomerStock(tx, db, code, stockId);
  const [snapshot, furnitureEnabled] = await Promise.all([
    tx.get(stockCollection(db, code).doc(checkedStockId(stockId))),
    assertPortalContract(tx, db, code),
  ]);
  const stock = stockFrom(snapshot, code);
  if (!stock || !visibleStock(stock, actor.uid, furnitureEnabled)) deny();
  return summary(stock);
}

export async function customerStocks(tx: Transaction, db: Firestore, code: string): Promise<ManagedStock[]> {
  const ref = stockCollection(db, code);
  const snapshot = await tx.get(ref);
  const stocks = snapshot.docs.map((doc) => stockFrom(doc, code)!);
  if (!stocks.some((stock) => stock.stock_id === DEFAULT_STOCK_ID)
      && (await tx.get(ref.parent!)).get("furniture_enabled") !== true) {
    stocks.push({
      stock_id: DEFAULT_STOCK_ID,
      name: defaultName(code),
      allowed_user_ids: [], furniture_write_user_ids: [],
      legacy_open: true,
    });
  }
  return stocks.sort(
    (a, b) =>
      Number(b.stock_id === DEFAULT_STOCK_ID) - Number(a.stock_id === DEFAULT_STOCK_ID) ||
      a.name.localeCompare(b.name, "pt-BR"),
  );
}

/** Metadados da tabela comercial. As permissões individuais não fazem parte desta projeção. */
export async function stocksForFreightRates(tx: Transaction, db: Firestore, code: string): Promise<StockSummary[]> {
  return (await customerStocks(tx, db, code)).map(summary);
}

export async function authorizedStockRegistry(
  tx: Transaction,
  db: Firestore,
  actor: Pick<StockActor, "uid"> & Partial<StockActor>,
  requested?: unknown,
) {
  const profile = await actorProfile(tx, db, actor);
  const code = customerFor(profile, requested);
  const furnitureEnabled = profile.role === "cliente" && await assertPortalContract(tx, db, code);
  const stocks = await customerStocks(tx, db, code);
  return {
    managed: stocks.some((stock) => !stock.legacy_open),
    stocks: stocks
      .filter(
        (stock) =>
          profile.role !== "cliente" || visibleStock(stock, actor.uid, furnitureEnabled),
      )
      .map(summary),
  };
}

export async function listAuthorizedStocks(
  tx: Transaction,
  db: Firestore,
  actor: Pick<StockActor, "uid"> & Partial<StockActor>,
  requested?: unknown,
): Promise<StockSummary[]> {
  return (await authorizedStockRegistry(tx, db, actor, requested)).stocks;
}

async function authorizeManagement(tx: Transaction, db: Firestore, uid: string, code: string) {
  const current = await actorProfile(tx, db, { uid });
  if (!MANAGERS.includes(current.role)) deny();
  await assertManagedWarehouseCustomer(tx, db, code);
}

export async function assertManagedWarehouseCustomer(tx: Transaction, db: Firestore, code: string) {
  const projection = await tx.get(db.collection(CLIENT_ACCESS_COLLECTION).doc(code));
  if (projection.exists) {
    if (!contractedModulesFrom(projection.get("modules")).includes("wms")) {
      throw new HttpsError("failed-precondition", "O contrato deste cliente não inclui armazenagem.");
    }
    return;
  }
  // O cadastro legado pode anteceder a projeção client_access/{código}.
  if (code === LEGACY_CUSTOMER_CODE) return;
  const customers = db.collection("customers");
  const matches = await Promise.all(
    ["code", "customer_code"].map((field) => tx.get(customers.where(field, "==", code))),
  );
  const existing = matches
    .flatMap((s) => s.docs)
    .some((s) => {
      const customer = s.data();
      return (
        !isProspect(customer) &&
        !customer.archived &&
        customer.status !== "archived" &&
        contractedModulesFrom(customer.modules).includes("wms")
      );
    });
  if (!existing) throw new HttpsError("not-found", "Cliente de armazenagem não encontrado.");
}

export function eligibleStockUser(row: Record<string, unknown> | undefined, code: string) {
  return activePerson(row) && row?.role === "cliente" && row?.customer_code === code;
}

export async function getCustomerStockManagementFor(db: Firestore, uid: string, customerCode: unknown) {
  const code = checkedCustomerCode(customerCode);
  return db.runTransaction(async (tx) => {
    await authorizeManagement(tx, db, uid, code);
    const [records, stocks, grants] = await Promise.all([
      tx.get(db.collection("users").where("customer_code", "==", code)),
      customerStocks(tx, db, code),
      tx.get(db.collection("furniture_accounts").doc(code).collection("grants").where("billing_consolidated", "==", true)),
    ]);
    const billing = new Set(grants.docs.map(grant => grant.id));
    const users = records.docs
      .filter((doc) => eligibleStockUser(doc.data(), code))
      .map((doc) => ({
        uid: doc.id,
        name: String(doc.get("nome") || doc.get("email") || doc.id),
        email: String(doc.get("email") || ""),
        ...(billing.has(doc.id) && { furniture_billing_consolidated: true }),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    // A tela começa com o acesso efetivo do legado já selecionado. Revogados
    // ou movidos de cliente não devem se tornar selecionáveis pela ACL antiga.
    const activeIds = new Set(users.map((u) => u.uid));
    return {
      users,
      stocks: stocks.map((s) => ({
        ...summary(s), legacy_open: s.legacy_open,
        ...(s.furniture_write_user_ids.length ? { furniture_write_user_ids: s.furniture_write_user_ids.filter(id => activeIds.has(id)) } : {}),
        allowed_user_ids: s.legacy_open
          ? [...activeIds]
          : s.allowed_user_ids.filter((id) => activeIds.has(id)),
      })),
    };
  });
}

type StockMutation = {
  customer_code?: unknown;
  name?: unknown;
  stock_id?: unknown;
  allowed_user_ids?: unknown;
  furniture_write_user_ids?: unknown;
};
export async function saveCustomerStockFor(
  db: Firestore,
  uid: string,
  data: StockMutation,
  create: boolean,
): Promise<ManagedStock> {
  return db.runTransaction(tx => saveCustomerStockInTransaction(tx, db, uid, data, create));
}

/** Chamadas do cadastro canônico e do piloto usam a mesma validação, escrita e sinal de atualização. */
export async function saveCustomerStockInTransaction(
  tx: Transaction, db: Firestore, uid: string, data: StockMutation, create: boolean, customId?: string,
): Promise<ManagedStock> {
  const code = checkedCustomerCode(data.customer_code);
  const requested = grantIds(create && data.allowed_user_ids === undefined ? [] : data.allowed_user_ids);
  const label = create ? stockLabel(data.name) : "";
  if (!create && (data.stock_id === undefined || data.stock_id === null))
    throw new HttpsError("invalid-argument", "Escolha um estoque.");
  // O cadastro oficial gera o mesmo ID para o mesmo nome normalizado.
  // A interface de compatibilidade também aceita o identificador fornecido.
  const key = nameKey(label);
  const id = customId === undefined ? (create
    ? "s_" +
      createHash("sha256")
        .update(JSON.stringify([code, key]))
        .digest("hex")
    : checkedStockId(data.stock_id)) : checkedStockId(customId);
  const ref = stockCollection(db, code).doc(id);
  await authorizeManagement(tx, db, uid, code);
  const inventory = await tx.get(db.collection("system_controls").doc("inventory"));
  if (inventory.get("reconciliation_status") === "full_reset_running") {
    throw new HttpsError("failed-precondition", "Aguarde o fim da zeragem para alterar os estoques ou seus acessos.");
  }
  const snapshot = await tx.get(ref);
  const current = stockFrom(snapshot, code);
  const nameChanged = !create && customId !== undefined && data.name !== undefined;
  const nextName = create ? label : (nameChanged ? stockLabel(data.name) : current?.name);
  if ((create || nameChanged) && (await customerStocks(tx, db, code))
    .some(s => s.stock_id !== id && nameKey(s.name) === nameKey(nextName!))) {
    throw new HttpsError("already-exists", "Já existe um estoque com esse nome para este cliente.");
  }
  if (create && (current || key === nameKey(defaultName(code))))
    throw new HttpsError("already-exists", "Já existe um estoque com esse nome para este cliente.");
  if (!create && !current)
    throw new HttpsError("not-found", "Estoque não encontrado para este cliente.");
  const writers = data.furniture_write_user_ids === undefined
    ? (current?.furniture_write_user_ids ?? []).filter(id => requested.includes(id))
    : grantIds(data.furniture_write_user_ids);
  if (writers.some(id => !requested.includes(id))) {
    throw new HttpsError("invalid-argument", "Conceda consulta ao estoque antes da permissão de movimentar.");
  }
  if (requested.length) {
    const members = await tx.getAll(...requested.map((userId) => db.collection("users").doc(userId)));
    if (members.some((member) => !eligibleStockUser(member.data(), code))) {
      throw new HttpsError(
        "invalid-argument",
        "Selecione apenas pessoas com acesso ativo ao portal deste cliente.",
      );
    }
  }
  if (id === DEFAULT_STOCK_ID) await pruneConnectionManagers(tx, db, code, requested);
  const stock: ManagedStock = {
    stock_id: id, name: nextName!, allowed_user_ids: requested,
    furniture_write_user_ids: writers, legacy_open: false,
  };
  if (create) await materializeOriginalStock(tx, db, code, uid);
  writeStock(tx, db, code, uid, stock, !snapshot.exists);
  return stock;
}

async function pruneConnectionManagers(tx: Transaction, db: Firestore, code: string, members: string[]) {
  if (code !== LEGACY_CUSTOMER_CODE) return;
  const depot = stockCollection(db, code).doc(DEFAULT_STOCK_ID).collection("local_settings").doc("depot");
  const managers: unknown = (await tx.get(depot)).get("connection_manager_ids");
  if (Array.isArray(managers)) {
    const retained = managers.filter((person) => members.includes(person));
    if (retained.length !== managers.length) tx.update(depot, { connection_manager_ids: retained });
  }
}

function writeStock(tx: Transaction, db: Firestore, code: string, uid: string, stock: ManagedStock, create: boolean) {
  const ref = stockCollection(db, code).doc(stock.stock_id);
  const fields = {
    customer_code: code, stock_id: stock.stock_id, name: stock.name,
    allowed_user_ids: stock.allowed_user_ids, furniture_write_user_ids: stock.furniture_write_user_ids,
    updated_by: uid, updated_at: FieldValue.serverTimestamp(),
  };
  if (create) tx.create(ref, { ...fields, created_by: uid, created_at: FieldValue.serverTimestamp() });
  else tx.update(ref, fields);
  // Storage consulta só dois documentos. O espelho de Eventos segue a ACL do STORE.
  if (stock.stock_id === DEFAULT_STOCK_ID) {
    tx.set(ref.parent.parent!, { event_store_user_ids: stock.allowed_user_ids }, { merge: true });
  }
  tx.set(db.collection("client_portal_status").doc(code), {
    customer_code: code, stock_access_updated_at: FieldValue.serverTimestamp(),
  }, { merge: true });
}

export async function materializeOriginalStock(tx: Transaction, db: Firestore, code: string, uid: string) {
  const ref = stockCollection(db, code).doc(DEFAULT_STOCK_ID);
  const [current, access] = await tx.getAll(ref, ref.parent.parent!);
  if (current.exists) return;
  const ids = access.get("furniture_enabled") === true ? [] :
    (await tx.get(db.collection("users").where("customer_code", "==", code))).docs
      .filter(row => eligibleStockUser(row.data(), code)).map(row => row.id).sort();
  writeStock(tx, db, code, uid, {
    stock_id: DEFAULT_STOCK_ID, name: defaultName(code),
    allowed_user_ids: ids,
    furniture_write_user_ids: [], legacy_open: false,
  }, true);
}

function adjustMembership(members: string[], member: string, include: boolean) {
  const result = members.filter(id => id !== member);
  if (include) result.push(member);
  return result.sort();
}

/** Edição por pessoa. Substitui só a participação dela nas mesmas ACLs que a tela por estoque. */
export async function replaceStockMembership(
  tx: Transaction, db: Firestore, code: string, actor: string, member: string, read: string[], write: string[],
) {
  const current = await customerStocks(tx, db, code);
  if (read.some(id => !current.some(s => s.stock_id === id))) {
    throw new HttpsError("not-found", "Um dos estoques informados não existe neste cliente.");
  }
  const inventory = await tx.get(db.collection("system_controls").doc("inventory"));
  if (inventory.get("reconciliation_status") === "full_reset_running") {
    throw new HttpsError("failed-precondition", "Aguarde o fim da zeragem para alterar os acessos.");
  }
  const active = current.some(s => s.legacy_open)
    ? (await tx.get(db.collection("users").where("customer_code", "==", code))).docs.filter(d => eligibleStockUser(d.data(), code)).map(d => d.id) : [];
  const updated: { stock: ManagedStock; create: boolean }[] = [];
  for (const stock of current) {
    const readers = stock.legacy_open ? active : stock.allowed_user_ids;
    const canRead = read.includes(stock.stock_id);
    const canWrite = write.includes(stock.stock_id);
    if (!stock.legacy_open && readers.includes(member) === canRead && stock.furniture_write_user_ids.includes(member) === canWrite) continue;
    updated.push({
      stock: {
        ...stock, legacy_open: false, allowed_user_ids: adjustMembership(readers, member, canRead),
        furniture_write_user_ids: adjustMembership(stock.furniture_write_user_ids, member, canWrite),
      },
      create: stock.legacy_open,
    });
  }
  const original = updated.find(row => row.stock.stock_id === DEFAULT_STOCK_ID);
  if (original) await pruneConnectionManagers(tx, db, code, original.stock.allowed_user_ids);
  for (const update of updated) writeStock(tx, db, code, actor, update.stock, update.create);
}
