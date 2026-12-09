import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Transaction, type Firestore } from "firebase-admin/firestore";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import { CATALOG_PRICES } from "./catalog-prices.js";
import { listScheduledStockEventsFor, ScheduledStockEventsSchema } from "./eventos/agendamentos-do-estoque.js";
import { readPortalStockDataFor, readPortalNotificationsFor } from "./portal-stock-data.js";
import {
  DEFAULT_STOCK_ID,
  assertStockAccess,
  authorizedStockRegistry,
  getCustomerStockManagementFor,
  listAuthorizedStocks,
  readCustomerStock,
  saveCustomerStockFor,
  stockIdOf,
} from "./customer-stocks.js";

const project = "demo-dute-stock-registry";
const customer = LEGACY_CUSTOMER_CODE;
const another = "Outro cliente";
const ana = { uid: "ana", role: "cliente", customer_code: customer };
const owner = "owner-stock";
const denied = { code: "permission-denied" };
const invalid = { code: "invalid-argument" };
let app: ReturnType<typeof initializeApp>;
let db: Firestore;
const members = () => db.collection("users");
const stocks = (code = customer) => db.collection("client_access").doc(code).collection("stocks");

function list(uid: string, code?: string) {
  return db.runTransaction((tx) => listAuthorizedStocks(tx, db, { uid }, code));
}

function permit(uid: string, id: string, code = customer) {
  return db.runTransaction((tx) => assertStockAccess(tx, db, { uid, role: "cliente" }, code, id));
}

function create(name: string, users: string[] = [], code = customer) {
  return saveCustomerStockFor(db, owner, { customer_code: code, name, allowed_user_ids: users }, true);
}

function grants(id: string, users: string[]) {
  return saveCustomerStockFor(
    db,
    owner,
    { customer_code: customer, stock_id: id, allowed_user_ids: users },
    false,
  );
}

before(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error("Inicie o emulador Firestore para este teste.");
  app = initializeApp({ projectId: project }, "stock-registry-test");
  db = getFirestore(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const cleared = await fetch(
    `http://${host}/emulator/v1/projects/${project}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  assert.ok(cleared.ok);
  const batch = db.batch();
  const seed = (uid: string, role: string, code?: string, extra = {}) =>
    batch.set(members().doc(uid), { role, ...(code ? { customer_code: code } : {}), ...extra });
  seed(owner, "owner");
  seed("warehouse", "wms");
  seed("finance", "financeiro");
  seed("ana", "cliente", customer, { nome: "Ana" });
  seed("bruno", "cliente", customer);
  seed("disabled", "cliente", customer, { access_disabled: true });
  seed("removed", "cliente", customer, { access_disabled: true, directory_hidden: true });
  seed("cross", "cliente", another);
  batch.set(db.collection("invites").doc("later"), {
    role: "cliente",
    customer_code: customer,
    status: "pending",
  });
  batch.set(db.collection("client_access").doc(another), {
    customer_code: another,
    modules: ["wms"],
    portal_ativo: true,
  });
  await batch.commit();
});
after(async () => {
  await deleteApp(app);
});

describe("registro e acessos de estoques do cliente", () => {
  it("lista só agendamentos do estoque principal e calcula o déficit por SKU e período", async () => {
    const sku = "BTG-000227";
    const agendamentos = db.collection("event_reservations");
    const base = {
      sku_code: sku, customer_code: customer, quantity: 1, separation_date: "2099-01-20", return_date: "2099-01-25",
      status: "scheduled", event_name: "Espelho em janeiro", return_buffer_days: 1, event_edition_id: "edicao-jan",
    };
    const batch = db.batch();
    const agenda = (event_id: string, extra = {}) => batch.set(agendamentos.doc(event_id), { ...base, event_id, ...extra });
    agenda("jan");
    agenda("fev", { separation_date: "2099-02-20", return_date: "2099-02-25", event_edition_id: null });
    agenda("cancelado", { status: "cancelled" });
    agenda("estoque-local", { stock_id: "local", quantity: 50 });
    agenda("outro-cliente", { customer_code: another });
    agenda("retornado", { status: "returned", separation_date: "2099-01-09", return_date: "2099-01-19",
      returns: [{ date: "2099-01-19", quantity: 1 }], outstanding_qty: 0 });
    const balances = db.collection("stock_balances");
    batch.set(balances.doc("prateleira"), { customer_code: customer, sku_code: sku, location_id: "A-04", qty_on_hand: 1, qty_reserved: 0 });
    batch.set(balances.doc("de-outro-estoque"), { customer_code: customer, stock_id: "local", sku_code: sku, location_id: "B-01", qty_on_hand: 20 });
    await batch.commit();
    const list = () => listScheduledStockEventsFor(db, customer, { uid: "warehouse", role: "wms" });
    const { items } = await list();
    assert.deepEqual(items.map(i => [i.event_id, i.event_edition_id, i.quantity, i.deficit_qty]), [
      ["jan", "edicao-jan", 1, 1], ["fev", null, 1, 0],
    ]);
    await agendamentos.doc("atrasado").set({ ...base, event_id: "atrasado", separation_date: "2000-02-20", return_date: "2000-02-25",
      status: "dispatched", outstanding_qty: 1 });
    await balances.doc("prateleira").update({ qty_on_hand: 0 });
    assert.deepEqual((await list()).items.map(i => i.deficit_qty), [1, 1]);
    assert.equal(ScheduledStockEventsSchema.safeParse({ customer_code: customer, stock_id: "local" }).success, false);
    await db.collection("furniture_accounts").doc(customer).set({ enabled: true });
    await assert.rejects(list, { code: "failed-precondition" });
  });

  it("preserva o cadastro e os acessos enquanto a zeragem total está em andamento", async () => {
    const stock = await create("INSTITUCIONAL", ["ana"]);
    const control = db.doc("system_controls/inventory");
    await control.set({ reconciliation_status: "full_reset_running" });
    await assert.rejects(create("EVENTOS", []), /fim da zeragem/);
    await assert.rejects(grants(stock.stock_id, []), /fim da zeragem/);
    assert.deepEqual((await db.doc(`client_access/${customer}/stocks/${stock.stock_id}`).get()).get("allowed_user_ids"), ["ana"]);
    await control.update({ reconciliation_status: "full_reset_completed" });
    await grants(stock.stock_id, []);
  });

  it("o sino mantém os avisos gerais e carrega somente avisos WMS de estoques liberados", async () => {
    const second = await create("INSTITUCIONAL", ["ana"]);
    await grants(DEFAULT_STOCK_ID, ["bruno"]);
    const notices = db.collection("client_notifications");
    const notice = (id: string, modelo: string, stock_id?: string) =>
      notices.doc(id).set({ customer_code: customer, modelo, created_at: new Date(), ...(stock_id ? { stock_id } : {}) });
    await Promise.all([
      notice("recebimento-antigo", "estoque_disponivel"),
      notice("aviso-institucional", "estoque_disponivel", second.stock_id),
      notice("parado-misto-antigo", "estoque_parado"),
      notice("geral", "nf_emitida"),
    ]);
    const visible = async (uid: string) => {
      const { notifications } = await readPortalNotificationsFor(db, { ...ana, uid }, customer);
      return notifications.map((row) => (row as { id: string }).id).sort();
    };
    assert.deepEqual(await visible("ana"), ["aviso-institucional", "geral"]);
    assert.deepEqual(await visible("bruno"), ["geral", "recebimento-antigo"]);
    await grants(second.stock_id, []);
    assert.deepEqual(await visible("ana"), ["geral"]);
  });

  it("consulta pedidos sem acessar catálogo, preços ou documentos e mantém a visibilidade do estoque legado", async (t) => {
    const otherStock = await create("INSTITUCIONAL", ["bruno"]);
    await grants(DEFAULT_STOCK_ID, ["ana"]);
    const request = { customer_code: customer, updated_at: "2026-11-01", type: "retirada", status: "closed" };
    const legacy = { ...request, request_number: "PED-0012" }; // STORE anterior ao campo stock_id
    const other = { ...request, stock_id: otherStock.stock_id, request_number: "PED-0013" };
    const batch = db.batch();
    batch.set(db.doc("client_request_status/creq_legacy"), legacy);
    batch.set(db.doc("client_order_tracking/ord_creq_legacy"), { ...legacy, status: "delivered" });
    batch.set(db.doc("client_request_status/creq_outro"), other);
    batch.set(db.doc("client_request_status/aviso"), { ...legacy, type: "recebimento" });
    batch.set(db.doc("client_order_tracking/ord_aviso"), { ...legacy, customer_request_id: "aviso" });
    batch.set(db.doc("client_request_status/creq_outro_cliente"), { ...legacy, customer_code: another });
    const proof = { customer_code: customer, customer_visible: true, created_at: "2026-11-02", document_type: "comprovante_entrega" };
    batch.set(db.doc("client_documents/legado"), { ...proof, reference: "Entrega do PED-0012" });
    batch.set(db.doc("client_documents/por_id"), { ...proof, entity_id: "creq_legacy" });
    batch.set(db.doc("client_documents/estruturado"), { ...proof, order_id: "ord_creq_legacy" });
    batch.set(db.doc("client_documents/pedido_vizinho"), { ...proof, reference: "PED-0013", stock_id: otherStock.stock_id });
    batch.set(db.doc("client_documents/cruzado"), { ...proof, reference: "PED-0012", order_id: "creq_outro" });
    batch.set(db.doc("client_documents/privado"), { ...proof, customer_visible: false, reference: "PED-0012" });
    batch.set(db.doc("client_documents/arquivado"), { ...proof, archived: true, reference: "PED-0012" });
    batch.set(db.doc("client_documents/sem_vinculo"), proof);
    for (let i = 0; i < 35; i++) {
      const item = {customer_code: customer, sku_code: "SKU-" + i};
      batch.set(db.doc("client_inventory/item-" + i), item);
      batch.set(db.doc(CATALOG_PRICES + "/preco-" + i), { ...item, preco_unit: 1 });
    }
    await batch.commit();
    const collections = t.mock.method(db, "collection");
    const gets = t.mock.method(Transaction.prototype, "get");
    const overview = await readPortalStockDataFor(db, ana, customer);
    assert.equal(overview.inventory.length, 35);
    const fullReads = gets.mock.callCount();
    collections.mock.resetCalls();
    gets.mock.resetCalls();
    const list = await readPortalStockDataFor(db, ana, customer, undefined, { kind: "orders" });
    assert.ok(gets.mock.callCount() < fullReads);
    assert.equal(gets.mock.callCount(), 5);
    const lists = collections.mock.calls.map((call) => call.arguments[0]);
    for (const separate of ["client_inventory", CATALOG_PRICES, "client_documents"]) assert.ok(!lists.includes(separate));
    assert.deepEqual(list.orders, overview.orders.filter((row) => row.id === "ord_creq_legacy"));
    assert.deepEqual(list.requests, overview.requests.filter((row) => row.type === "retirada"));
    assert.deepEqual(list.requests.map((row) => row.id), ["creq_legacy"]);
    assert.equal(list.requests[0].status, "closed");
    assert.equal(list.orders[0].status, "delivered");

    const details = (id: string) => readPortalStockDataFor(db, ana, customer, undefined, { kind: "order_documents", requestId: id });
    const documents = (await details("creq_legacy")).documents;
    assert.deepEqual(documents.map((row) => row.id).sort(), ["estruturado", "legado", "por_id"]);
    for (const id of ["creq_outro", "creq_outro_cliente", "aviso", "inventado"]) {
      await assert.rejects(details(id), { code: "not-found" });
    }
    await grants(DEFAULT_STOCK_ID, ["bruno"]);
    assert.deepEqual((await readPortalStockDataFor(db, ana, customer, undefined, { kind: "orders" })).requests, []);
    await assert.rejects(details("creq_legacy"), { code: "not-found" });
  });

  it("mantém o legado sem alterar saldos ou pedidos e exige pessoa ativa, cliente e contrato", async () => {
    assert.equal(stockIdOf({}), DEFAULT_STOCK_ID);
    assert.equal(stockIdOf(null), DEFAULT_STOCK_ID);
    const legacy = { stock_id: "store", name: "STORE" };
    assert.deepEqual(await list("ana"), [legacy]);
    assert.equal((await db.runTransaction((tx) => authorizedStockRegistry(tx, db, ana))).managed, false);
    assert.deepEqual(await db.runTransaction((tx) => assertStockAccess(tx, db, ana, customer)), legacy);
    assert.deepEqual(await list("cross"), [{ stock_id: "store", name: "Estoque principal" }]);
    assert.deepEqual(await list("warehouse", customer), [legacy]);
    await assert.rejects(list("finance", customer), denied);
    await assert.rejects(list("cross", customer), denied);
    await assert.rejects(permit("cross", "store"), denied);
    await assert.rejects(permit("disabled", "store"), denied);
    await assert.rejects(permit("nonexistent-user", "store"), denied);
    await assert.rejects(permit("ana", "inexistente"), denied);
    assert.equal((await stocks().doc("store").get()).exists, false);

    const contract = db.collection("client_access").doc(customer);
    await contract.set({ modules: ["wms"], portal_ativo: false });
    await assert.rejects(permit("ana", "store"), denied);
    await contract.set({ modules: ["financeiro"], portal_ativo: true });
    await assert.rejects(list("ana"), denied);
    await assert.rejects(permit("ana", "store"), denied);
  });

  it("na primeira criação congela membros do STORE e só libera o novo estoque às pessoas escolhidas", async () => {
    const m = await getCustomerStockManagementFor(db, owner, customer);
    assert.deepEqual(m.stocks[0], {
      stock_id: "store",
      name: "STORE",
      legacy_open: true,
      allowed_user_ids: ["ana", "bruno"],
    });
    assert.deepEqual(
      m.users.map((x) => x.uid),
      ["ana", "bruno"],
    );
    const signal = db.collection("client_portal_status").doc(customer);
    await signal.set({ inventory_updated_at: "anterior" });
    const stock = await create(" INSTITUCIONAL ", ["bruno", "bruno"]);
    const published = (await signal.get()).data()!;
    assert.deepEqual(Object.keys(published).sort(), [
      "customer_code",
      "inventory_updated_at",
      "stock_access_updated_at",
    ]);
    assert.equal(published.customer_code, customer);
    assert.equal(published.inventory_updated_at, "anterior");
    assert.ok(published.stock_access_updated_at.toDate() instanceof Date);
    assert.equal(stock.legacy_open, false);
    assert.deepEqual(stock.allowed_user_ids, ["bruno"]);
    assert.deepEqual((await stocks().doc("store").get()).get("allowed_user_ids"), ["ana", "bruno"]);
    const contract = db.collection("client_access").doc(customer);
    assert.deepEqual((await contract.get()).get("event_store_user_ids"), ["ana", "bruno"]);
    await members().doc("later").set({ role: "cliente", customer_code: customer });
    assert.deepEqual(await list("later"), []);
    assert.deepEqual(
      (await list("ana")).map((x) => x.stock_id),
      ["store"],
    );
    assert.deepEqual(
      (await list("bruno")).map((x) => x.stock_id),
      ["store", stock.stock_id],
    );
    assert.deepEqual((await list("bruno"))[1], { stock_id: stock.stock_id, name: "INSTITUCIONAL" });
    await assert.rejects(permit("ana", stock.stock_id), denied);
    await assert.rejects(permit("cross", stock.stock_id), denied);
    await grants("store", []);
    await grants(stock.stock_id, ["later"]);
    assert.deepEqual((await contract.get()).get("event_store_user_ids"), []);
    await assert.rejects(permit("bruno", stock.stock_id), denied);
    await assert.rejects(permit("bruno", "store"), denied);
    assert.deepEqual(
      (await list("later")).map((x) => x.stock_id),
      [stock.stock_id],
    );

    await members().doc("later").update({ customer_code: another });
    await assert.rejects(permit("later", stock.stock_id), denied);
    assert.deepEqual(
      (await getCustomerStockManagementFor(db, owner, customer)).stocks[1].allowed_user_ids,
      [],
    );
  });

  it("editar o STORE implícito já encerra a herança, mesmo com lista vazia e depois de outras criações", async () => {
    await grants("store", []);
    const newStock = await saveCustomerStockFor(
      db,
      owner,
      { customer_code: customer, name: "Brindes" },
      true,
    );
    assert.deepEqual(newStock.allowed_user_ids, []);
    assert.deepEqual(await db.runTransaction((tx) => authorizedStockRegistry(tx, db, ana)), {
      managed: true,
      stocks: [],
    });
    await grants(newStock.stock_id, ["ana"]);
    await members().doc("ana").update({ access_disabled: true });
    await assert.rejects(permit("ana", newStock.stock_id), denied);
    await members().doc("ana").update({ access_disabled: false, role: "interno" });
    await assert.rejects(permit("ana", newStock.stock_id), denied);
  });

  it("nega administração sem privilégio vigente e rejeita convidados, usuários desativados, internos e de outros clientes", async () => {
    await assert.rejects(getCustomerStockManagementFor(db, "warehouse", customer), denied);
    await assert.rejects(getCustomerStockManagementFor(db, "ana", customer), denied);
    for (const uid of ["bruno", "warehouse"]) {
      await assert.rejects(
        saveCustomerStockFor(db, uid, { customer_code: customer, name: "Restrito" }, true),
        denied,
      );
    }
    for (const uid of ["cross", "disabled", "removed", owner, "later", "missing"]) {
      await assert.rejects(create("Restrito", [uid]), invalid);
    }
    assert.equal((await stocks().get()).empty, true);
    await assert.rejects(create("store"), { code: "already-exists" });
    await assert.rejects(create("   "), invalid);
    await assert.rejects(create("nome\ninvalido"), invalid);
    await assert.rejects(create("Inválido", [], "sem cadastro"), { code: "not-found" });
    await assert.rejects(grants("inexistente", []), { code: "not-found" });
    await assert.rejects(
      db.runTransaction((tx) => readCustomerStock(tx, db, another, "inexistente")),
      { code: "not-found" },
    );
    await members().doc(owner).update({ access_disabled: true });
    await assert.rejects(grants("store", []), denied);
  });

  it("mantém nomes únicos por cliente inclusive com acentos, caixa e criações concorrentes", async () => {
    const attempts = await Promise.allSettled([create(" Ações   Internas "), create("ACOES INTERNAS")]);
    assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
    assert.equal(attempts.find((a) => a.status === "rejected")?.reason.code, "already-exists");
    await create("ações internas", ["cross"], another);
    assert.equal((await stocks().get()).size, 2);
    assert.equal((await stocks(another).get()).size, 2);
  });
});
