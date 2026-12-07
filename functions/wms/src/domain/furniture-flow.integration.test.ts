import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { saveCustomerStockFor } from "./customer-stocks.js";
import { armazenagemApi } from "../api/module.js";
import { authorizePersonalRoute, loadPersonalPrincipal } from "../api/shared/principal.js";
import type { ApiContext } from "../api/shared/core.js";
import { readFurnitureSnapshot, runFurnitureCommand, authorizeFurniturePhoto } from "./furniture.js";
import type { FurnitureActor, FurnitureData } from "./furniture-context.js";

const app = initializeApp({ projectId: "demo-dute-furniture-flow" }, "furniture-flow");
const db = getFirestore(app);
const customer = "Administrativo-" + randomUUID();
const position = "PISO-" + randomUUID().toUpperCase();
const admin: FurnitureActor = { uid: randomUUID(), role: "admin" };
const user: FurnitureActor = { uid: randomUUID(), role: "cliente", customer_code: customer };
const manager: FurnitureActor = { ...user, uid: randomUUID() };
const call = (actor: FurnitureActor, action: string, data: FurnitureData = {}, key = randomUUID()) =>
  runFurnitureCommand(db, actor, {customer_code: customer, action, data, idempotency_key: key});
type Snapshot = Record<"stocks"|"products"|"history"|"projects"|"reservations"|"balances"|"shipments"|"receipts", Array<Record<string, any>>>;
const view = async (actor: FurnitureActor, stock_id?: string) => await readFurnitureSnapshot(db, actor, {customer_code:customer, stock_id}) as Snapshot;
before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST);
  await Promise.all([
    ...[admin, user, manager].map(actor => db.collection("users").doc(actor.uid).set(actor)),
    db.doc("warehouse_positions/" + position).set({customer_code:customer,status:"active"}),
    db.doc("customers/" + customer).set({customer_code:customer, status:"active", operation_template:"mobiliario", modules:["wms"]}),
    db.doc("client_access/" + customer).set({customer_id:customer, customer_code:customer, portal_ativo:true, modules:["wms"]}),
  ]);
});
after(() => deleteApp(app));

test("duas áreas, mesma posição, uma obra e entregas em duas viagens com acesso por área", async () => {
  for (const stock_id of ["espacos","predial"]) await call(admin, "stock.save", {stock_id,name:stock_id});
  for (const [actor, ids] of [[user, ["predial"]], [manager, ["predial","espacos"]]] as const) {
    await call(admin, "grant.save", {uid:actor.uid, read_stock_ids:ids, write_stock_ids:ids});
  }
  await call(admin, "activate");
  await call(admin, "product.save", {sku:"CAD-01", name:"Cadeira de escritório", tracking:"quantity"});
  for (const [stock_id,quantity] of [["espacos",20],["predial",10]] as const) {
    const receipt = await call(admin,"receipt.receive",{stock_id, sku:"CAD-01",quantity,condition:"bom"});
    await call(admin,"receipt.store",{receipt_id:receipt.receipt_id, location:position,volume:"palete",area_m2:2});
  }
  const {project_id} = await call(manager,"project.create",{stock_id:"espacos", name:"Reforma da agência",address:"Rua da Agência, 15"});
  assert.equal((await view(manager, "predial")).projects.some(project => project.id === project_id), true);
  assert.equal((await view(user, "predial")).projects.some(project => project.id === project_id), false);
  const {reservation_id} = await call(manager,"reserve",{project_id,stock_id:"espacos",sku:"CAD-01",quantity:8,condition:"bom"});
  await call(manager,"reserve",{project_id,stock_id:"predial",sku:"CAD-01",quantity:2});
  assert.deepEqual((await view(manager,"espacos")).balances.map(b=>[b.quantity,b.reserved]), [[20,8]]);
  const own = await view(user);
  assert.deepEqual(own.stocks.map(s=>s.id),["predial"]);
  assert.deepEqual(own.balances.map(b=>[b.quantity,b.reserved]),[[10,2]]);
  assert.equal(own.projects[0]?.id, project_id);
  assert.deepEqual(own.projects[0]?.stock_ids, ["predial"]);
  assert.equal(own.history.every(row=>row.stock_id === "predial"),true);
  await assert.rejects(view(user,"espacos"),/acesso/);
  await assert.rejects(call(user,"release",{reservation_id,quantity:1}),/acesso/);
  await assert.rejects(authorizeFurniturePhoto(db,user,{customer_code:customer,path:`furniture/${customer}/espacos/photos/foto.jpg`}),/estoque/);

  for (const [qty,remaining] of [[5,3],[3,0]]) {
    const {shipment_id} = await call(manager,"shipment.create",{reservation_id,quantity:qty,destination:"Rua da Agência, 15"});
    await call(admin,"shipment.dispatch",{shipment_id});
    const dispatch = await view(manager,"espacos");
    assert.deepEqual(dispatch.balances.map(b=>[b.quantity,b.reserved]),[[12 + remaining, remaining]]);
    assert.equal(dispatch.shipments.find(item=>item.id===shipment_id)?.status,"dispatched");
    const key = randomUUID();
    const delivery = {shipment_id,proof:"Recebido pela equipe da agência"};
    const first = await call(admin,"shipment.deliver",delivery,key);
    assert.deepEqual(await call(admin,"shipment.deliver",delivery,key),first);
    assert.equal((await view(manager,"espacos")).reservations[0]?.quantity,remaining);
  }
  assert.equal((await view(user)).shipments.length,0);
  assert.equal((await view(manager,"espacos")).shipments.filter(s=>s.status==="delivered").length,2);

  await call(admin, "product.save", {sku: "MON", name: "Monitor", tracking: "piece"});
  const monitor = await call(admin, "receipt.receive", {
    stock_id: "predial", sku: "MON", condition: "bom", quantity: 1, project_id,
    photo: `furniture/${customer}/predial/photos/monitor.jpg`, asset_tag: "M-001", serial: "SN-01",
  });
  await call(admin, "receipt.store", {receipt_id: monitor.receipt_id, location: position, volume: "peca"});
  const stored = (await view(user)).balances.find(balance => balance.asset_id === monitor.asset_id);
  assert.equal(stored?.reserved, 1);
  assert.equal((await view(manager, "espacos")).balances.some(balance => balance.asset_id === monitor.asset_id), false);

  const principal = await loadPersonalPrincipal(db,user.uid);
  const path = "/api/v1/armazenagem/mobiliario";
  assert.throws(() => authorizePersonalRoute(principal,"GET","/api/v1/armazenagem/estoque","armazenagem:ler"),/estoques por área/);
  const route = armazenagemApi.routes.find(r=>r.path === path)!;
  const context: ApiContext = {db, project:"demo-dute-furniture-flow", actor:{uid:user.uid,role:"cliente",name:"Área"}, idempotencyKey:"",
    integration:{id:"test",kind:"personal", delegated_by:user.uid, scopes:["armazenagem:ler"], customers:[customer], write_policy:"scoped", principal}};
  const request = { method:"GET", path, headers:{}, query:{} };
  const result = await route.run(context,{},request) as {data:Snapshot};
  assert.deepEqual(result.data.stocks.map(s=>s.id),["predial"]);
  await assert.rejects(route.run(context,{}, {...request,query:{stock_id:"espacos"}}),/acesso/);
  const replayKey = randomUUID();
  const input = {stock_id:"predial",sku:"CAD-01",quantity:1};
  await call(user,"reserve",input,replayKey);
  await saveCustomerStockFor(db, admin.uid, {
    customer_code: customer, stock_id: "predial", allowed_user_ids: [manager.uid],
    furniture_write_user_ids: [manager.uid],
  }, false);
  await assert.rejects(call(user,"reserve",input,replayKey),/consulta|acesso/);
  assert.equal((await view(user)).projects.length,0);
});
