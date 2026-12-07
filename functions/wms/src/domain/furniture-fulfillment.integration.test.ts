import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { deleteApp, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { makeFurnitureContext, type FurnitureScope } from "./furniture-context.js";
import { fulfillFurniture } from "./furniture-fulfillment.js";
import { cancelWarehouseOrderTransaction } from "./operations.js";
import { stockCollection } from "./customer-stocks.js";

const client = "Cliente teste mobiliário";
const projectId = process.env.GCLOUD_PROJECT || "demo-furniture-fulfillment";
let db: Firestore, app: App;

function account() {
  return db.collection("furniture_accounts").doc(client);
}

async function command(
  action: string,
  data: Record<string, unknown>,
  role = "wms",
  scope: FurnitureScope = { enabled: true, read: null, write: null },
) {
  const operation = randomUUID();
  return db.runTransaction((tx) =>
    fulfillFurniture(makeFurnitureContext(db, tx, { uid: role, role }, client, scope, operation), action, data),
  );
}

async function seed(
  name: string,
  rows: Array<{ id: string; qty: number; asset?: boolean; blocked?: number; condition?: string }>,
) {
  const stock = randomUUID();
  await stockCollection(db, client).doc(stock).set({ name, allowed_user_ids: [], furniture_write_user_ids: [] });
  for (const row of rows) {
    await account()
      .collection("balances")
      .doc(row.id)
      .set({
        stock_id: stock,
        sku: "MESA",
        name: "Mesa",
        location: "PISO 2",
        condition: row.condition ?? "bom",
        quantity: row.qty,
        reserved: 0,
        blocked: row.blocked ?? 0,
        asset_id: row.asset ? row.id : null,
      });
  }
  return stock;
}

async function document(collection: string, id: unknown) {
  return (await account().collection(collection).doc(String(id)).get()).data()!;
}

describe("reservas de obra e expedições de mobiliário", () => {
  before(() => {
    assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Este teste exige o emulador.");
    app = initializeApp({ projectId }, "furniture-fulfillment-" + randomUUID());
    db = getFirestore(app);
  });
  after(async () => {
    if (app) await deleteApp(app);
  });

  it("converte sem duplicar e remaneja uma reserva genérica para um equivalente na mesma condição", async () => {
    const prefix = randomUUID();
    const [a, b, c] = ["a", "b", "c"].map((x) => prefix + x);
    const stock_id = await seed("Centro", [
      { id: a!, qty: 1, asset: true },
      { id: b!, qty: 1, asset: true },
      { id: c!, qty: 1, asset: true, condition: "ruim" },
    ]);
    const { project_id } = await command("project.create", { stock_id, name: "Obra Centro", address: "Rua A" });
    const request = { stock_id, project_id, sku: "MESA", quantity: 1 };
    const generic = await command("reserve", { ...request, condition: "bom" });
    const exact = await command("reserve", { ...request, asset_id: a });
    assert.equal((await document("reservations", generic.reservation_id)).allocations[0].balance_id, b);
    assert.equal((await document("reservations", exact.reservation_id)).asset_id, a);
    await assert.rejects(
      command("reserve", { ...request, reservation_id: generic.reservation_id, asset_id: c }),
      /condição/,
    );
    const converted = await command("reserve", { ...request, reservation_id: generic.reservation_id, asset_id: b });
    assert.equal((await document("reservations", generic.reservation_id)).quantity, 0);
    assert.equal((await document("reservations", converted.reservation_id)).condition, "bom");
    assert.equal((await document("balances", b)).reserved, 1);
    assert.equal((await document("balances", c)).reserved, 0);
  });

  it("envia por etapa, cancela só a etapa planejada, dá baixa física no despacho e registra SAIDA uma vez na entrega", async () => {
    const lot = randomUUID();
    const stock_id = await seed("Administrativo", [{ id: lot, qty: 6, blocked: 1 }]);
    await account().collection("balances").doc(lot).update({ area_m2: 12 });
    const { reservation_id } = await command("reserve", { stock_id, sku: "MESA", quantity: 5 });
    const trip_id = randomUUID();
    const request = { reservation_id, quantity: 2, destination: "Rua A", trip_id, date: "2026-12-20" };
    const first = await command("shipment.create", request);
    const cancelled = await command("shipment.create", { ...request, quantity: 1 });
    assert.equal((await document("reservations", reservation_id)).quantity, 2);
    await command("shipment.cancel", { shipment_id: cancelled.shipment_id });
    assert.equal((await document("reservations", reservation_id)).quantity, 3);
    assert.equal((await document("balances", lot)).reserved, 5);
    const reference = { shipment_id: first.shipment_id };
    await assert.rejects(command("shipment.deliver", { ...reference, proof: "canhoto" }), /retirada/);
    await command("shipment.dispatch", reference);
    const afterDispatch = await document("balances", lot);
    assert.deepEqual(
      [afterDispatch.quantity, afterDispatch.reserved, afterDispatch.blocked, afterDispatch.area_m2],
      [4, 3, 1, 8],
    );
    await assert.rejects(command("shipment.cancel", reference), /retirada/);
    const movements = db.collection("movements").where("furniture_balance_id", "==", lot);
    assert.equal((await movements.get()).size, 0);
    assert.equal((await document("shipments", first.shipment_id)).dispatch_lines[0].area_m2, 4);
    await command("shipment.deliver", { ...reference, proof: "Canhoto 42" });
    assert.equal((await document("balances", lot)).quantity, 4);
    const movement = (await movements.get()).docs;
    assert.equal(movement.length, 1);
    assert.equal(movement[0]!.data().tipo_mov, "SAIDA");
    assert.equal(movement[0]!.data().quantity, 2);
    await assert.rejects(command("shipment.deliver", { ...reference, proof: "canhoto" }), /retirada/);
    const second = await command("shipment.create", { ...request, quantity: 1 });
    await command("shipment.dispatch", { shipment_id: second.shipment_id });
    assert.equal((await account().collection("billing_events").where("trip_id", "==", trip_id).get()).size, 1);
    await command("release", { reservation_id, quantity: 2 });
    const final = await document("balances", lot);
    assert.deepEqual([final.quantity, final.reserved, final.blocked], [3, 0, 1]);
  });

  it("cria um pedido canônico de várias linhas, escolhe peças no despacho e exige comprovante para concluir", async () => {
    const prefix = randomUUID();
    const first = prefix + "a",
      chosen = prefix + "b",
      lot = prefix + "cadeira";
    const stock_id = await seed("Sede", [
      { id: first, qty: 1, asset: true },
      { id: chosen, qty: 1, asset: true },
    ]);
    await account().collection("balances").doc(lot).set({
      stock_id,
      sku: "CADEIRA",
      name: "Cadeira",
      location: "PISO 4",
      condition: "bom",
      quantity: 10,
      reserved: 0,
      blocked: 0,
    });
    const r1 = await command("reserve", { stock_id, sku: "MESA", quantity: 1 });
    const another = await command("reserve", { stock_id, sku: "MESA", quantity: 1 });
    const r2 = await command("reserve", { stock_id, sku: "CADEIRA", quantity: 5 });
    const trip_id = randomUUID();
    const { shipment_id, order_id } = await command("shipment.create", {
      destination: "Sede reformada",
      trip_id,
      items: [
        { reservation_id: r1.reservation_id, quantity: 1 },
        { reservation_id: r2.reservation_id, quantity: 2 },
      ],
    });
    const order = db.collection("orders").doc(String(order_id));
    const plannedOrder = await order.get();
    assert.equal(plannedOrder.get("source"), "furniture_shipment");
    assert.deepEqual([plannedOrder.get("stock_id"), plannedOrder.get("stock_name")], [stock_id, "Sede"]);
    assert.match((await order.get()).get("num_pedido"), /^PED-\d+$/);
    assert.equal((await order.get()).get("qtd_solic"), 3);
    assert.equal((await document("reservations", r2.reservation_id)).quantity, 3);
    const orderLines = db.collection("order_items").where("order_id", "==", order_id);
    const canonicalLines = await orderLines.get();
    assert.equal(canonicalLines.size, 2);
    for (const line of canonicalLines.docs) assert.deepEqual([line.get("stock_id"), line.get("stock_name")], [stock_id, "Sede"]);
    await account().set({ enabled: true }, { merge: true });
    await assert.rejects(cancelWarehouseOrderTransaction(db, { order_id: String(order_id), reason: "Cancelar na operação", idempotency_key: randomUUID() }, { role: "wms", uid: "operador" }), /estoque por área/);
    assert.equal((await order.get()).get("status"), "PENDENTE");
    await command("shipment.dispatch", {
      shipment_id,
      items: [{ reservation_id: r1.reservation_id, asset_ids: [chosen] }],
    });
    assert.equal((await order.get()).get("status"), "EXPEDIDO");
    assert.equal((await document("balances", first)).quantity, 1);
    assert.equal((await document("balances", first)).reserved, 1);
    assert.deepEqual((await document("reservations", another.reservation_id)).allocations, [
      { balance_id: first, quantity: 1 },
    ]);
    assert.equal((await document("balances", chosen)).quantity, 0);
    assert.equal((await document("balances", lot)).quantity, 8);
    await assert.rejects(command("shipment.deliver", { shipment_id }), /comprovante/);
    await command("shipment.deliver", { shipment_id, proof: "Recebido por Maria" });
    assert.equal((await order.get()).get("status"), "ENTREGUE");
    assert.equal((await order.get()).get("proof_reference"), "Recebido por Maria");
    const mov = await db.collection("movements").where("order_id", "==", order_id).get();
    for (const movement of mov.docs) assert.equal(movement.get("stock_id"), stock_id);
    const events = await db.collection("events").where("entity_id", "==", shipment_id).get();
    assert.equal(events.size, 3);
    for (const event of events.docs) assert.equal(event.get("stock_id"), stock_id);
    assert.deepEqual(mov.docs.map((doc) => [doc.get("sku_code"), doc.get("quantity")]).sort(), [
      ["CADEIRA", 2],
      ["MESA", 1],
    ]);
  });

  it("rejeita remessa com múltiplos estoques sem modificar a primeira reserva", async () => {
    const left = await seed("Sul", [{ id: randomUUID(), qty: 2 }]);
    const right = await seed("Norte", [{ id: randomUUID(), qty: 2 }]);
    const reservations = await Promise.all(
      [left, right].map((stock_id) => command("reserve", { stock_id, sku: "MESA", quantity: 1 })),
    );
    const items = reservations.map((row) => ({ reservation_id: row.reservation_id, quantity: 1 }));
    await assert.rejects(command("shipment.create", { destination: "Centro", items }), /mesmo estoque/);
    for (const row of reservations) assert.equal((await document("reservations", row.reservation_id)).quantity, 1);
  });

  it("uma viagem atende a pedidos de estoques diferentes com uma única cobrança", async () => {
    const trip_id = randomUUID();
    const sources = await Promise.all([
      seed("Sul", [{ id: randomUUID(), qty: 1 }]),
      seed("Oeste", [{ id: randomUUID(), qty: 1 }]),
    ]);
    const orders = [];
    for (const stock_id of sources) {
      const { reservation_id } = await command("reserve", { stock_id, sku: "MESA", quantity: 1 });
      const { shipment_id } = await command("shipment.create", {
        reservation_id,
        quantity: 1,
        destination: "Obra A",
        trip_id,
      });
      orders.push(shipment_id);
    }
    await Promise.all(orders.map((shipment_id) => command("shipment.dispatch", { shipment_id })));
    const rows = await db.collection("orders").where("trip_id", "==", trip_id).get();
    assert.equal(rows.size, 2);
    assert.deepEqual(rows.docs.map((doc) => doc.get("furniture_stock_id")).sort(), sources.sort());
    assert.equal((await account().collection("billing_events").where("trip_id", "==", trip_id).get()).size, 1);
  });

  it("limita concorrência ao saldo disponível e impede acesso cruzado e despacho pelo cliente", async () => {
    const lot = randomUUID();
    const stock_id = await seed("Norte", [{ id: lot, qty: 3, blocked: 1 }]);
    const request = { stock_id, sku: "MESA", quantity: 2 };
    const results = await Promise.allSettled([command("reserve", request), command("reserve", request)]);
    const successful = results.filter((result) => result.status === "fulfilled");
    assert.equal(successful.length, 1);
    assert.equal((await document("balances", lot)).reserved, 2);
    if (successful[0]?.status !== "fulfilled") assert.fail("Reserva ausente");
    const { reservation_id } = successful[0].value;
    const restricted = { enabled: true, read: ["outro"], write: ["outro"] };
    await assert.rejects(command("release", { reservation_id, quantity: 1 }, "cliente", restricted), /acesso/);
    const { shipment_id } = await command("shipment.create", { reservation_id, quantity: 2, destination: "Centro" });
    await assert.rejects(command("shipment.dispatch", { shipment_id }, "cliente"), /acesso/);
  });
});
