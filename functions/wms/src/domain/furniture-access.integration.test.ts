import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { adminFurniture, assertLegacyFurniturePortalAllowed, loadFurnitureScope } from "./furniture-access.js";
import { getCustomerStockManagementFor, listAuthorizedStocks, readCustomerStock, saveCustomerStockFor } from "./customer-stocks.js";
import { receiveEventReturnTransaction } from "./eventos/retorno.js";
import { createInventoryMovementTransaction } from "./operations.js";
import { makeFurnitureContext } from "./furniture-context.js";

const projectId = "demo-furniture-access";
const app = initializeApp({ projectId }, projectId);
const db = getFirestore(app);
let rules: RulesTestEnvironment;

before(async () => {
  const address = process.env.FIRESTORE_EMULATOR_HOST;
  assert.ok(address, "Execute com o emulador do Firestore.");
  const [host, port] = address.split(":");
  rules = await initializeTestEnvironment({ projectId, firestore: {
    host, port: Number(port), rules: readFileSync(new URL("../../../../firestore.rules", import.meta.url), "utf8"),
  } });
});
beforeEach(async () => {
  await rules.clearFirestore();
  await Promise.all([
    db.doc("customers/cliente1").set({ customer_code: "MOB", operation_template: "mobiliario", modules: ["wms"] }),
    db.doc("client_access/MOB").set({ customer_id: "cliente1", customer_code: "MOB", modules: ["wms"] }),
    db.doc("users/admin").set({ role: "admin" }),
    db.doc("users/cliente").set({ role: "cliente", customer_code: "MOB" }),
    db.doc("users/terceiro").set({ role: "cliente", customer_code: "EXT" }),
    db.doc("users/consulta").set({ role: "suporte" }),
    db.doc("users/financeiro").set({ role: "financeiro" }),
    db.doc("users/inativo").set({ role: "cliente", customer_code: "MOB", access_disabled: true }),
    db.doc("users/oculto").set({ role: "cliente", customer_code: "MOB", directory_hidden: true }),
  ]);
});
after(async () => { await rules?.cleanup(); await deleteApp(app); });

function scope(uid: string, role: string) {
  return db.runTransaction(tx => loadFurnitureScope(db, tx, "MOB", uid, role));
}

function manage(action: string, data: Record<string, unknown>, uid = "admin", role = "admin") {
  return db.runTransaction(async tx => {
    const permissions = await loadFurnitureScope(db, tx, "MOB", uid, role);
    return adminFurniture(makeFurnitureContext(db, tx, { uid, role }, "MOB", permissions, "teste"), action, data);
  });
}

test("concessões por estoque têm vigência imediata e exigem o usuário e estoque do mesmo cliente", async () => {
  await manage("activate", {});
  await manage("stock.save", { stock_id: "predial", name: "Predial" });
  await manage("stock.save", { stock_id: "espacos", name: "Espaços" });
  assert.deepEqual(await scope("cliente", "cliente"), { enabled: true, read: ["store"], write: [] });
  assert.deepEqual(await scope("consulta", "suporte"), { enabled: true, read: null, write: [] });
  await assert.rejects(scope("terceiro", "cliente"), /acesso/);
  await assert.rejects(scope("cliente", "admin"), /acesso/);
  await assert.rejects(scope("financeiro", "financeiro"), /Você não tem acesso a este estoque/);
  const grant = { uid: "cliente", read_stock_ids: ["predial"], write_stock_ids: ["predial"] };
  await assert.rejects(manage("grant.save", { ...grant, uid: "terceiro" }), /deste cliente/);
  await assert.rejects(manage("grant.save", { ...grant, read_stock_ids: ["geral"] }), /estoques de área/);
  await assert.rejects(manage("grant.save", { ...grant, write_stock_ids: ["espacos"] }), /consulta/);
  await assert.rejects(manage("grant.save", { ...grant, read_stock_ids: ["fantasma"], write_stock_ids: [] }), /não existe/);
  await assert.rejects(manage("grant.save", grant, "cliente", "cliente"), /acesso/);
  await manage("grant.save", { ...grant, billing_consolidated: true });
  await manage("grant.save", grant);
  assert.equal((await db.doc("furniture_accounts/MOB/grants/cliente").get()).get("billing_consolidated"), true);
  assert.deepEqual(await scope("cliente", "cliente"), { enabled: true, read: ["predial"], write: ["predial"] });
  await manage("grant.save", { ...grant, write_stock_ids: [] });
  assert.deepEqual(await scope("cliente", "cliente"), { enabled: true, read: ["predial"], write: [] });
  await db.doc("users/cliente").update({ access_disabled: true });
  await assert.rejects(scope("cliente", "cliente"), /acesso/);
  await db.doc("users/cliente").update({ access_disabled: false });
});

test("ativação troca perfil, contratos e regras antigas atomicamente", async () => {
  const proj = { customer_code: "MOB", customer_visible: true };
  for (const path of ["client_inventory/legado", "client_documents/legado", "client_request_status/legado", "client_order_tracking/legado"]) {
    await db.doc(path).set(proj);
  }
  await db.doc("client_profiles/cliente1").set(proj);
  const client = rules.authenticatedContext("cliente").firestore();
  await assertSucceeds(getDoc(doc(client, "client_inventory", "legado")));
  await manage("activate", {});
  assert.equal((await db.doc("client_access/MOB").get()).get("furniture_enabled"), true);
  const original = await db.doc("client_access/MOB/stocks/store").get();
  assert.deepEqual(original.get("allowed_user_ids"), ["cliente"]);
  assert.deepEqual(original.get("furniture_write_user_ids"), []);
  await db.doc("users/novo").set({ role: "cliente", customer_code: "MOB" });
  assert.deepEqual(await scope("novo", "cliente"), { enabled: true, read: [], write: [] });
  assert.equal((await db.doc("client_profiles/cliente1").get()).get("furniture_enabled"), true);
  assert.equal((await db.doc("users/cliente").get()).get("furniture_restricted"), true);
  await assertSucceeds(getDoc(doc(client, "client_profiles", "cliente1")));
  for (const path of ["client_inventory/legado", "client_documents/legado", "client_request_status/legado", "client_order_tracking/legado"]) {
    await assertFails(getDoc(doc(client, path)));
  }
  await assertFails(setDoc(doc(client, "furniture_accounts/MOB/grants/cliente"), { read_stock_ids: ["predial"] }));
  await assert.rejects(assertLegacyFurniturePortalAllowed(db, { role: "cliente", customer_code: "MOB" }), /estoques por área/);
  await assert.doesNotReject(assertLegacyFurniturePortalAllowed(db, { role: "cliente", customer_code: "EXT" }));
  await assert.rejects(createInventoryMovementTransaction(db, {
    customer_code: "MOB", sku_code: "MOB-1", quantity: 2, type: "ENTRADA", location_id: "A1",
    reason: "Receber no sistema anterior", idempotency_key: "indevido",
  }, { uid: "admin", role: "admin" }), /movimenta materiais pelo estoque por área/);
  await db.doc("client_event_editions/obra-antiga").set({ customer_code: "MOB", status: "no_evento" });
  await assert.rejects(receiveEventReturnTransaction(db, {
    edition_id: "obra-antiga", chegou_em: "2026-11-01T12:00:00Z", itens: [], idempotency_key: "retorno-antigo",
  }, { uid: "admin", role: "admin" }), /movimenta materiais pelo estoque por área/);
  assert.equal((await db.collection("stock_balances").get()).empty, true);
  await db.doc("customers/cliente1").update({ status: "paused" });
  await assert.rejects(scope("cliente", "cliente"), /estar ativo/);
  await db.doc("customers/cliente1").update({ status: "active", modules: ["financeiro"] });
  await assert.rejects(scope("cliente", "cliente"), /armazenagem contratada/);
  await db.doc("customers/cliente1").update({ modules: ["wms"] });
});

test("ativar mantém ACLs explícitas do cadastro e as duas telas revogam a mesma concessão", async () => {
  const customer_code = "MOB";
  const admin = "admin";
  const actor = { uid: "cliente", role: "cliente", customer_code };
  const registry = () => db.runTransaction(tx => listAuthorizedStocks(tx, db, actor));
  const edit = (stock_id: string, allowed_user_ids: string[], writers?: string[]) =>
    saveCustomerStockFor(db, admin, { customer_code, stock_id, allowed_user_ids, furniture_write_user_ids: writers }, false);
  await edit("store", []);
  const { stock_id } = await saveCustomerStockFor(db, admin, {
    customer_code, name: "Gestão de espaços", allowed_user_ids: [actor.uid],
  }, true);
  await manage("activate", {});
  assert.deepEqual(await scope(actor.uid, actor.role), { enabled: true, read: [stock_id], write: [] });
  assert.deepEqual((await registry()).map(s => s.stock_id), [stock_id]);
  assert.equal((await db.collection("furniture_accounts/MOB/stocks").get()).empty, true);
  await assert.rejects(edit(stock_id, [], [actor.uid]), /Conceda consulta/);
  await edit(stock_id, [actor.uid], [actor.uid]);
  await edit(stock_id, [actor.uid]);
  assert.deepEqual((await scope(actor.uid, actor.role)).write, [stock_id]);
  await manage("billing.grant", { uid: actor.uid, billing_consolidated: true });
  const management = await getCustomerStockManagementFor(db, admin, customer_code);
  assert.equal(management.users.find(user => user.uid === actor.uid)?.furniture_billing_consolidated, true);
  assert.deepEqual(management.stocks.find(s => s.stock_id === stock_id)?.furniture_write_user_ids, [actor.uid]);
  await edit(stock_id, []);
  assert.deepEqual(await scope(actor.uid, actor.role), { enabled: true, read: [], write: [] });
  assert.deepEqual(await registry(), []);
  await edit(stock_id, [actor.uid]);
  assert.deepEqual(await scope(actor.uid, actor.role), { enabled: true, read: [stock_id], write: [] });
  await manage("grant.save", { uid: actor.uid, read_stock_ids: ["store"], write_stock_ids: [] });
  assert.deepEqual((await registry()).map(s => s.stock_id), ["store"]);
  const grant = (await db.doc("furniture_accounts/MOB/grants/cliente").get()).data();
  assert.equal(grant?.read_stock_ids, undefined);
  assert.equal(grant?.write_stock_ids, undefined);
  assert.deepEqual((await db.doc("client_access/MOB").get()).get("event_store_user_ids"), [actor.uid]);
  // Um cadastro incompleto depois do corte não pode reativar a herança do STORE.
  await db.doc("client_access/MOB/stocks/store").delete();
  await assert.rejects(db.runTransaction(tx => readCustomerStock(tx, db, customer_code, "store")), /não encontrado/);
  assert.deepEqual((await scope(actor.uid, actor.role)).read, []);
  assert.deepEqual(await registry(), []);
  await saveCustomerStockFor(db, admin, { customer_code, name: "Área nova", allowed_user_ids: [] }, true);
  assert.deepEqual((await db.doc("client_access/MOB/stocks/store").get()).get("allowed_user_ids"), []);
  assert.deepEqual(await registry(), []);
});
