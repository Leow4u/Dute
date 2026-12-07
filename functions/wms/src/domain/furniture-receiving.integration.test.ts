import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import {
  makeFurnitureContext,
  type FurnitureActor,
} from "./furniture-context.js";
import { furniturePhotoPath, receiveFurniture } from "./furniture-receiving.js";

const customer = `recebimento-${randomUUID()}`;
const ownPosition = "PISO-" + randomUUID().toUpperCase();
const projectId = "demo-dute-operations";
const app = initializeApp({ projectId }, customer);
const db = getFirestore(app);
const account = db.collection("furniture_accounts").doc(customer);
const operator = { uid: "operador", role: "wms" };
const scope = { enabled: true, read: null, write: null };
const rows = (name: string) => account.collection(name);

function run(
  action: string,
  data: Record<string, unknown>,
  actor: FurnitureActor = operator,
) {
  const key = randomUUID();
  return db.runTransaction(async (tx): Promise<Record<string, unknown>> =>
    receiveFurniture(
      makeFurnitureContext(db, tx, actor, customer, scope, key),
      action,
      data,
    ),
  );
}

before(async () => {
  assert.ok(
    process.env.FIRESTORE_EMULATOR_HOST,
    "O teste exige o emulador do Firestore.",
  );
  await Promise.all(
    ["espacos", "predial"].map((stock) =>
      db
        .collection("client_access")
        .doc(customer)
        .collection("stocks")
        .doc(stock)
        .set({ name: stock }),
    ),
  );
  await db
    .collection("warehouse_positions")
    .doc(ownPosition)
    .set({ customer_code: customer, status: "active" });
  await rows("projects")
    .doc("reforma")
    .set({ status: "active", stock_ids: ["espacos"] });
  await run("product.save", {
    sku: "CAD",
    name: "Cadeira",
    tracking: "quantity",
  });
  await run("product.save", { sku: "MON", name: "Monitor", tracking: "piece" });
});

after(async () => {
  await db.collection("warehouse_positions").doc(ownPosition).delete();
  await deleteApp(app);
});

test("aviso com obra pode chegar em partes; a guarda reserva só a quantidade apta", async () => {
  const stock = { stock_id: "espacos", sku: "CAD" };
  const notice = await run("receipt.notice", {
    ...stock,
    quantity: 6,
    project_id: "reforma",
  });
  const reception = { ...stock, receipt_id: notice.receipt_id };
  const good = await run("receipt.receive", {
    ...reception,
    quantity: 5,
    condition: "bom",
  });
  const movement = await db
    .collection("movements")
    .doc(`furniture_${good.receipt_id}`)
    .get();
  assert.equal(movement.get("stock_id"), stock.stock_id);
  assert.equal(
    (
      await rows("receipts")
        .doc(notice.receipt_id as string)
        .get()
    ).get("status"),
    "partial",
  );
  await assert.rejects(
    run("receipt.receive", { ...reception, quantity: 2, condition: "bom" }),
    /excede/,
  );
  const damaged = await run("receipt.receive", {
    ...reception,
    quantity: 1,
    condition: "danificado",
  });
  assert.equal(
    (
      await rows("receipts")
        .doc(notice.receipt_id as string)
        .get()
    ).get("status"),
    "complete",
  );
  assert.equal((await rows("balances").get()).size, 0);

  await assert.rejects(
    run("receipt.store", {
      receipt_id: good.receipt_id,
      location: "RECEBIMENTO",
    }),
    /definitiva/,
  );
  const position = `PISO-${randomUUID().toUpperCase()}`;
  const positionRef = db.collection("warehouse_positions").doc(position);
  await assert.rejects(
    run("receipt.store", { receipt_id: good.receipt_id, location: position }),
    /indisponível/,
  );
  await positionRef.set({ customer_code: "outro", status: "active" });
  await assert.rejects(
    run("receipt.store", { receipt_id: good.receipt_id, location: position }),
    /indisponível/,
  );
  await positionRef.set({
    customer_code: customer,
    status: "active",
    length_m: 2,
    depth_m: 2,
  });
  const stored = await run("receipt.store", {
    receipt_id: good.receipt_id,
    location: position,
    area_m2: 2.5,
    volume: "palete",
  });
  const goodBalance = await rows("balances")
    .doc(stored.balance_id as string)
    .get();
  assert.equal(goodBalance.get("reserved"), 5);
  assert.equal(goodBalance.get("area_m2"), 2.5);
  const reservation = await rows("reservations")
    .doc(stored.reservation_id as string)
    .get();
  assert.deepEqual(reservation.get("allocations"), [
    { balance_id: stored.balance_id, quantity: 5 },
  ]);
  assert.equal(reservation.get("project_id"), "reforma");
  await assert.rejects(
    run("receipt.store", {
      receipt_id: damaged.receipt_id,
      location: position,
      area_m2: 2,
    }),
    /área livre/,
  );
  const quarantine = await run("receipt.store", {
    receipt_id: damaged.receipt_id,
    location: position,
  });
  assert.equal(quarantine.reservation_id, null);
  assert.equal(
    (
      await rows("balances")
        .doc(quarantine.balance_id as string)
        .get()
    ).get("blocked"),
    1,
  );
  await assert.rejects(
    run("receipt.store", { receipt_id: good.receipt_id, location: position }),
    /aguarda guarda/,
  );
  await assert.rejects(
    run("transfer", {
      balance_id: stored.balance_id,
      target_stock_id: "predial",
      quantity: 1,
    }),
    /livre/,
  );
  await positionRef.delete();
});

test("peças com tags concorrentes são únicas para o cliente; o ID sobrevive à transferência", async () => {
  const stock = "predial";
  const input = {
    stock_id: stock,
    sku: "MON",
    quantity: 1,
    condition: "bom",
    photo: `furniture/${customer}/${stock}/photos/monitor.jpg`,
    asset_tag: "IT-492",
  };
  await assert.rejects(
    run("receipt.receive", { ...input, quantity: 2 }),
    /individualmente/,
  );
  await assert.rejects(
    run("receipt.receive", { ...input, photo: "" }),
    /Fotografe/,
  );
  const outcomes = await Promise.allSettled([
    run("receipt.receive", input),
    run("receipt.receive", { ...input, asset_tag: "it-492" }),
  ]);
  const success = outcomes.filter((outcome) => outcome.status === "fulfilled");
  assert.equal(success.length, 1);
  assert.equal(
    outcomes.filter((outcome) => outcome.status === "rejected").length,
    1,
  );
  const { receipt_id, asset_id } = success[0].value;
  await assert.rejects(
    run("receipt.receive", { ...input, asset_tag: asset_id }),
    /patrimônio/,
  );
  const { balance_id } = await run("receipt.store", {
    receipt_id,
    location: ownPosition,
  });
  assert.equal(balance_id, asset_id);
  await run("transfer", {
    balance_id,
    target_stock_id: "espacos",
    quantity: 1,
  });
  const moved = await rows("balances")
    .doc(balance_id as string)
    .get();
  assert.equal(moved.get("stock_id"), "espacos");
  assert.equal(moved.get("quantity"), 1);
  assert.equal(moved.get("asset_id"), asset_id);
  const withoutTag = await run("receipt.receive", {
    ...input,
    asset_tag: "",
    serial: "SN-470",
  });
  assert.match(withoutTag.asset_id as string, /^DT-/);
  assert.equal(
    (
      await rows("receipts")
        .doc(withoutTag.receipt_id as string)
        .get()
    ).get("asset_tag"),
    withoutTag.asset_id,
  );
});

test("transferência fracionada preserva área ocupada, saldo total e restrições de acesso", async () => {
  await assert.rejects(
    run("product.save", { sku: "CAD", name: "Cadeira", tracking: "piece" }),
    /controle/,
  );
  const data = {
    stock_id: "espacos",
    sku: "CAD",
    quantity: 10,
    condition: "bom",
  };
  await assert.rejects(
    run("receipt.receive", data, { uid: "cliente", role: "cliente" }),
    /acesso/,
  );
  const received = await run("receipt.receive", data);
  const stored = await run("receipt.store", {
    receipt_id: received.receipt_id,
    location: ownPosition,
    area_m2: 4,
  });
  const transfer = await run("transfer", {
    balance_id: stored.balance_id,
    target_stock_id: "predial",
    quantity: 4,
  });
  const [source, target] = await Promise.all([
    rows("balances")
      .doc(stored.balance_id as string)
      .get(),
    rows("balances")
      .doc(transfer.target_balance_id as string)
      .get(),
  ]);
  assert.deepEqual([source.get("quantity"), target.get("quantity")], [6, 4]);
  assert.deepEqual([source.get("area_m2"), target.get("area_m2")], [2.4, 1.6]);
  assert.equal(source.get("location"), target.get("location"));
});

test("foto só aceita arquivo privado do estoque conferido", () => {
  assert.throws(
    () => furniturePhotoPath("https://somewhere/photo.png", "A", "B"),
    /foto/,
  );
  assert.throws(
    () => furniturePhotoPath("furniture/A/C/photos/id.png", "A", "B"),
    /foto/,
  );
  assert.equal(
    furniturePhotoPath("furniture/A/B/photos/id.png", "A", "B"),
    "furniture/A/B/photos/id.png",
  );
});

test("duas guardas concorrentes disputam a área medida da mesma posição", async () => {
  const position = "PISO-" + randomUUID().toUpperCase();
  const ref = db.collection("warehouse_positions").doc(position);
  await ref.set({
    customer_code: customer,
    status: "active",
    length_m: 2,
    depth_m: 2,
  });
  const receipts = await Promise.all(
    ["predial", "espacos"].map((stock_id) =>
      run("receipt.receive", {
        sku: "CAD",
        stock_id,
        condition: "bom",
        quantity: 1,
      }),
    ),
  );
  const stored = await Promise.allSettled(
    receipts.map((receipt) =>
      run("receipt.store", {
        receipt_id: receipt.receipt_id,
        location: position,
        area_m2: 3,
      }),
    ),
  );
  assert.equal(
    stored.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    stored.filter((result) => result.status === "rejected").length,
    1,
  );
  assert.equal(
    (await rows("balances").where("location", "==", position).get()).size,
    1,
  );
  await ref.delete();
});
