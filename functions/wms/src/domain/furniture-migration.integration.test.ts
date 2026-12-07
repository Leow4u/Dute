import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import {
  makeFurnitureContext,
  type FurnitureActor,
  type FurnitureContext,
} from "./furniture-context.js";
import {
  assertFurnitureMigrationReady,
  migrateFurniture,
} from "./furniture-migration.js";

const projectId = "demo-dute-operations";
const app = initializeApp({ projectId }, "migration-" + randomUUID());
const db = getFirestore(app);
before(() =>
  assert.ok(
    process.env.FIRESTORE_EMULATOR_HOST,
    "Use o emulador do Firestore.",
  ),
);
after(() => deleteApp(app));

async function fixture() {
  const customer = "migration-" + randomUUID();
  const actor: FurnitureActor = { role: "admin", uid: "gestora" };
  const account = db.collection("furniture_accounts").doc(customer);
  const dbRows = (name: string, code: string) =>
    db.collection(name).doc(customer + "-" + code);
  await Promise.all([
    db
      .collection("customers")
      .doc(customer)
      .set({
        customer_code: customer,
        operation_template: "mobiliario",
        portal_status: "active",
        modules: ["wms"],
      }),
    db
      .collection("client_access")
      .doc(customer)
      .set({ customer_id: customer, portal_ativo: true, modules: ["wms"] }),
    db
      .collection("client_access")
      .doc(customer)
      .collection("stocks")
      .doc("predial")
      .set({ name: "Predial" }),
  ]);
  const withContext = <T>(
    f: (ctx: FurnitureContext) => Promise<T>,
    enabled = false,
  ) =>
    db.runTransaction((tx) =>
      f(
        makeFurnitureContext(
          db,
          tx,
          actor,
          customer,
          { enabled, read: null, write: null },
          randomUUID(),
        ),
      ),
    );
  const cmd = (action: string, fields = {}, enabled = false) =>
    withContext((ctx) => migrateFurniture(ctx, action, fields), enabled);
  return { customer, account, dbRows, withContext, cmd };
}

test("o corte detecta alteração entre ensaio e ativação e concilia a reserva sem perder o pedido de origem", async () => {
  const { customer, account, dbRows, withContext, cmd } = await fixture();
  const original = {
    customer_code: customer,
    stock_id: "estoque-sem-cadastro",
    sku_code: "CADEIRA",
    location_id: "PISO-1",
    qty_on_hand: 10,
    qty_reserved: 3,
  };
  await dbRows("stock_balances", "1").set(original);
  await dbRows("stock_reservations", "res").set({
    ...original,
    status: "reserved",
    reserved_qty: 3,
    customer_request_id: "pedido-1",
    line_number: 2,
  });
  await account
    .collection("products")
    .doc("CADEIRA")
    .set({ sku: "CADEIRA", name: "Nome verificado", tracking: "quantity" });

  const preview = await cmd("migration.preview");
  assert.equal(preview.reconciled, false);
  assert.equal(preview.units, 10);
  assert.equal(preview.reservations, 1);
  assert.equal((await account.collection("balances").get()).size, 0);
  const completed = await cmd("migration.prepare");
  assert.equal(completed.reconciled, true);
  assert.equal(
    (await account.collection("products").doc("CADEIRA").get()).get("name"),
    "Nome verificado",
  );
  await withContext(assertFurnitureMigrationReady);

  await dbRows("stock_balances", "1").update({ qty_on_hand: 11 });
  await assert.rejects(
    withContext(assertFurnitureMigrationReady),
    /conciliação/,
  );
  await cmd("migration.prepare");
  await withContext(assertFurnitureMigrationReady);
  assert.equal(
    (await dbRows("stock_balances", "1").get()).get("qty_on_hand"),
    11,
  );
  const all = (await account.collection("balances").get()).docs;
  assert.equal(
    all.reduce((q, row) => q + row.get("quantity"), 0),
    11,
  );
  assert.equal(
    all.reduce((q, row) => q + row.get("reserved"), 0),
    3,
  );
  assert.ok(all.every((row) => row.get("stock_id") === "geral"));
  assert.equal(
    (await account.collection("opening_occupancy").get()).docs.reduce(
      (q, row) => q + row.get("quantity"),
      0,
    ),
    11,
  );
  const held = all.find((row) => row.get("reserved") === 3)!;
  await cmd(
    "migration.assign",
    { balance_id: held.id, target_stock_id: "predial" },
    true,
  );
  const reservation = (await account.collection("reservations").get()).docs[0];
  assert.equal(reservation.get("stock_id"), "predial");
  assert.equal(reservation.get("legacy_request_id"), "pedido-1");
  assert.deepEqual(reservation.get("allocations"), [
    { balance_id: held.id, quantity: 3 },
  ]);
  await assert.rejects(
    cmd(
      "migration.assign",
      { balance_id: held.id, target_stock_id: "predial" },
      true,
    ),
    /Geral/,
  );
});

test("recebimento não vira saldo disponível e expedição em curso impede o corte", async () => {
  const { customer, account, dbRows, withContext, cmd } = await fixture();
  await dbRows("stock_balances", "receb").set({
    customer_code: customer,
    sku_code: "MESA",
    location_id: "RECEBIMENTO",
    qty_on_hand: 2,
    qty_reserved: 0,
  });
  await dbRows("shipments", "viagem").set({
    customer_code: customer,
    status: "dispatched",
  });
  const impeded = await cmd("migration.prepare");
  assert.equal(impeded.reconciled, false);
  assert.match(String(impeded.blocked), /Expedição/);
  await assert.rejects(withContext(assertFurnitureMigrationReady), /Expedição/);
  await dbRows("shipments", "viagem").update({ status: "delivered" });
  assert.equal((await cmd("migration.prepare")).reconciled, true);
  assert.equal((await account.collection("balances").get()).size, 0);
  assert.equal((await account.collection("opening_occupancy").get()).size, 0);
  const arrival = (await account.collection("receipts").get()).docs[0];
  assert.equal(arrival.get("stock_id"), "store");
  assert.equal(arrival.get("status"), "received");
  assert.equal(arrival.get("quantity"), 2);
});

test("preparação avança em lotes, remove linhas desaparecidas e não regrava cadastros alheios", async () => {
  const { customer, account, dbRows, cmd } = await fixture();
  const batch = db.batch();
  for (let i = 0; i < 60; i++) {
    batch.set(dbRows("stock_balances", String(i)), {
      customer_code: customer,
      sku_code: "MESA",
      location_id: "PISO-" + i,
      qty_on_hand: 1,
      qty_reserved: 0,
    });
  }
  await batch.commit();
  const first = await cmd("migration.prepare");
  assert.ok(Number(first.processed) < Number(first.total));
  assert.equal(first.reconciled, false);
  assert.equal((await cmd("migration.prepare")).reconciled, true);
  await dbRows("stock_balances", "0").delete();
  const update = await cmd("migration.prepare");
  assert.equal(update.units, 59);
  assert.equal(update.reconciled, true);
  assert.equal((await account.collection("balances").get()).size, 59);
  assert.equal((await account.collection("opening_occupancy").get()).size, 59);
});

test("estoques cadastrados e o estoque original preservam saldos e reservas no mesmo endereço", async () => {
  const { customer, account, dbRows, cmd, withContext } = await fixture();
  const line = {
    customer_code: customer,
    sku_code: "MESA",
    location_id: "PISO-01",
  };
  const batch = db.batch();
  batch.set(dbRows("stock_balances", "original"), {
    ...line,
    qty_on_hand: 10,
    qty_reserved: 4,
  });
  batch.set(dbRows("stock_balances", "predial"), {
    ...line,
    stock_id: "predial",
    qty_on_hand: 20,
    qty_reserved: 5,
  });
  batch.set(dbRows("stock_reservations", "res1"), {
    ...line,
    status: "reserved",
    reserved_qty: 4,
    customer_request_id: "store-1",
  });
  batch.set(dbRows("stock_reservations", "res2"), {
    ...line,
    stock_id: "predial",
    status: "reserved",
    reserved_qty: 5,
    customer_request_id: "predial-2",
  });
  batch.set(dbRows("client_inventory", "MESA"), {
    ...line,
    stock_id: "predial",
    qty_on_hand: 30,
    qty_reserved: 9,
  });
  await batch.commit();
  const plan = await cmd("migration.prepare");
  assert.deepEqual(plan.blocked, []);
  assert.equal(plan.reconciled, true);
  const balances = (await account.collection("balances").get()).docs;
  for (const [stock, total, held] of [
    ["store", 10, 4],
    ["predial", 20, 5],
  ] as const) {
    const area = balances.filter((row) => row.get("stock_id") === stock);
    assert.equal(
      area.reduce((n, row) => n + row.get("quantity"), 0),
      total,
    );
    assert.equal(
      area.reduce((n, row) => n + row.get("reserved"), 0),
      held,
    );
    const reservations = (
      await account
        .collection("reservations")
        .where("stock_id", "==", stock)
        .get()
    ).docs;
    assert.equal(reservations.length, 1);
    assert.equal(reservations[0].get("quantity"), held);
    const opening = (
      await account
        .collection("opening_occupancy")
        .where("stock_id", "==", stock)
        .get()
    ).docs;
    assert.equal(
      opening.reduce((n, row) => n + row.get("quantity"), 0),
      total,
    );
  }
  await withContext(assertFurnitureMigrationReady);
});
