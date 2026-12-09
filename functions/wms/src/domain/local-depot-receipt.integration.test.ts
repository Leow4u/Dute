import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/https";
import { localDepotHandlers } from "../local-depot-callables.js";
import { assertStockConnectionManager, localBalanceRef, localStockRef } from "./local-depot-access.js";
import { getLocalShopBalancesFor } from "./bling-shop-mirror.js";
import { createLocalShipment } from "./local-replenishment-shipping.js";
import {
  getLocalDepotReceipt,
  updateLocalDepotReceipt,
} from "./local-depot-receipt.js";

const project = "demo-estoque-local-recebimento";
const customer = "BTG Pactual";
const stock = "store";
const scope = { customer_code: customer, stock_id: stock, request_id: "req1" };
const actor = {
  uid: "operador-local",
  role: "cliente",
  customer_code: customer,
};
const staff = { uid: "equipe", role: "admin" };
const labelA = "PED-0001-V1";
const labelB = "PED-0001-V2";
let db: Firestore;
let app: ReturnType<typeof initializeApp>;
let sequence = 0;
const root = () => localStockRef(db, customer, stock);
const req = () => root().collection("local_replenishments").doc("req1");
const shipment = () => root().collection("local_receipts").doc("ord1");
const local = (sku: string) => localBalanceRef(db, customer, stock, sku);
const call = (
  action: string,
  box_code: string,
  extra: Record<string, unknown> = {},
) =>
  updateLocalDepotReceipt(db, actor, {
    ...scope,
    action,
    box_code,
    idempotency_key: "leitura-" + ++sequence,
    ...extra,
  });
async function box(code: string) {
  const result = await getLocalDepotReceipt(db, actor, scope);
  return result.boxes.find((b) => b.code === code)!;
}

before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST);
  app = initializeApp({ projectId: project }, project);
  db = getFirestore(app);
});
after(async () => {
  await deleteApp(app);
});
beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  assert.ok(
    (
      await fetch(
        `http://${host}/emulator/v1/projects/${project}/databases/(default)/documents`,
        { method: "DELETE" },
      )
    ).ok,
  );
  await Promise.all([
    db.collection("users").doc(actor.uid).set(actor),
    db.collection("users").doc(staff.uid).set(staff),
    db
      .collection("client_access")
      .doc(customer)
      .set({ portal_ativo: true, modules: ["wms"] }),
    root().set({
      stock_id: stock,
      name: "STORE",
      allowed_user_ids: [actor.uid],
    }),
    root()
      .collection("local_settings")
      .doc("depot")
      .set({ enabled: true, operator_ids: [actor.uid] }),
    req().set({ order_id: "ord1", receipt_id: "ord1", status: "shipped" }),
    db
      .collection("skus")
      .doc("BTG-1")
      .set({
        sku_code: "BTG-1",
        customer_code: customer,
        stock_id: stock,
        barcode: "7890000000017",
      }),
    db
      .collection("skus")
      .doc("BTG-2")
      .set({
        sku_code: "BTG-2",
        customer_code: customer,
        stock_id: stock,
        barcode: "7890000000024",
        produto: "Toalha",
      }),
    db
      .collection("skus")
      .doc("NÃO-STORE")
      .set({
        sku_code: "NÃO-STORE",
        customer_code: customer,
        stock_id: "inst",
        barcode: "EXCLUSIVO",
      }),
    db
      .collection("client_inventory")
      .doc("cinv_BTG_Pactual__BTG-1")
      .set({
        customer_code: customer,
        sku_code: "BTG-1",
        primary_photo_url: "https://example.test/polo.jpg",
        estoque_disponivel: 9,
      }),
  ]);
  const origin = { customer_code: customer, stock_id: stock, order_id: "ord1" };
  await db.runTransaction(async (tx) => {
    createLocalShipment(
      tx,
      db,
      {
        customerCode: customer,
        stockId: stock,
        orderId: "ord1",
        orderNumber: "PED-0001",
        requestId: "req1",
      },
      [1, 2].map((n) => ({
        id: "volume-" + n,
        data: { ...origin, volume_number: n, packed_units: n === 1 ? 2 : 1 },
      })),
      [1, 2].map((n) => ({
        id: "linha-" + n,
        data: {
          ...origin,
          package_id: "volume-" + n,
          sku_code: "BTG-1",
          product_name: "Polo M",
          client_item_code: "POLO.M",
          qty_packed: n === 1 ? 2 : 1,
        },
      })),
    );
  });
});

describe("recebimento de reposição do depósito local", () => {
  it("confere o recebimento pelo destino e conserva a autorização do Bling na origem", async () => {
    const destination = { ...scope, stock_id: "filial" };
    const storeManager = { ...actor, uid: "gestor-conexao" };
    await Promise.all([
      db.doc("users/" + storeManager.uid).set(storeManager),
      root().update({ allowed_user_ids: [storeManager.uid] }),
      localStockRef(db, customer, destination.stock_id).set({
        name: "Depósito da filial", allowed_user_ids: [actor.uid],
      }),
    ]);
    const data = {
      ...scope, enabled: true, operator_ids: [actor.uid],
      destination_stock_id: destination.stock_id, connection_manager_ids: [storeManager.uid],
    };
    await localDepotHandlers(db, async () => staff).configure({ data } as CallableRequest<typeof data>);
    const grant = (user: typeof actor) => db.runTransaction(tx => assertStockConnectionManager(tx, db, user, customer, stock));
    await grant(storeManager);
    const denied = { code: "permission-denied" };
    await assert.rejects(grant(actor), denied);
    const shopBalances = (user: typeof actor) => getLocalShopBalancesFor(db, user, scope, async () => {
      throw new Error("A conexão externa não deve ser consultada.");
    });
    await assert.rejects(shopBalances(storeManager), denied);
    await assert.rejects(shopBalances(actor), denied);
    await assert.rejects(getLocalDepotReceipt(db, storeManager, destination), denied);
    await assert.rejects(getLocalDepotReceipt(db, storeManager, scope), denied);
    const receipt = await getLocalDepotReceipt(db, actor, destination);
    assert.equal(receipt.can_operate, true);
    assert.equal(receipt.boxes[0].expected[0].photo_url, "https://example.test/polo.jpg");
    const arrival = { ...destination, action: "arrive", box_code: labelA, idempotency_key: "chegada-pelo-destino" };
    await updateLocalDepotReceipt(db, actor, arrival);
    await updateLocalDepotReceipt(db, actor, { ...arrival, box_code: labelB, idempotency_key: "chegada-b" });
    await updateLocalDepotReceipt(db, actor, {
      ...destination, action: "scan", box_code: labelB, piece_code: "7890000000017", idempotency_key: "leitura-b",
    });
    const revision = (await getLocalDepotReceipt(db, actor, destination)).boxes.find(b => b.code === labelB)!.revision;
    const finish = { ...destination, action: "finish", box_code: labelB, idempotency_key: "conferencia-b", expected_revision: revision };
    await updateLocalDepotReceipt(db, actor, finish);
    assert.equal((await local("BTG-1").get()).get("qty_on_hand"), 1);
    await localStockRef(db, customer, destination.stock_id).update({ allowed_user_ids: [storeManager.uid] });
    assert.equal((await shopBalances(storeManager)).status, "not_configured");
    await assert.rejects(getLocalDepotReceipt(db, actor, destination), denied);
    await assert.rejects(updateLocalDepotReceipt(db, actor, finish), denied);
    assert.equal((await shipment().get()).get("checked_count"), 1);
  });

  it("chegada sem crédito, conferência por caixa, retentativas, falta e sobra somente no local autorizado", async () => {
    const view = await getLocalDepotReceipt(db, actor, scope);
    assert.equal(
      view.boxes[0].expected[0].photo_url,
      "https://example.test/polo.jpg",
    );
    assert.equal(view.can_operate, true);
    assert.equal(
      (await getLocalDepotReceipt(db, staff, scope)).can_operate,
      false,
    );
    await assert.rejects(
      updateLocalDepotReceipt(db, staff, {
        ...scope,
        action: "arrive",
        box_code: labelB,
        idempotency_key: "equipe",
      }),
      { code: "permission-denied" },
    );
    await assert.rejects(call("arrive", "PED-OUTRO-V1"), { code: "not-found" });
    await call("arrive", "]C0" + labelA);
    await call("arrive", labelA);
    await assert.rejects(
      call("scan", labelA, { piece_code: "POLO.M" }),
      /todas as caixas/,
    );
    await call("arrive", labelB);
    assert.equal((await local("BTG-1").get()).exists, false);
    await assert.rejects(
      call("scan", labelA, { piece_code: "EXCLUSIVO" }),
      /desconhecida/,
    );
    await Promise.all([
      call("scan", labelA, {
        piece_code: "]E07890000000017",
        idempotency_key: "scan-1",
      }),
      call("scan", labelA, {
        piece_code: "]E07890000000017",
        idempotency_key: "scan-1",
      }),
      call("scan", labelA, { piece_code: "POLO.M" }),
    ]);
    let a = await box(labelA);
    assert.equal(a.counted[0].quantity, 2);
    await call("undo", labelA, {
      sku_code: "BTG-1",
      expected_revision: a.revision,
    });
    await assert.rejects(
      call("finish", labelA, {
        expected_revision: a.revision,
        note: "Amostra",
      }),
      { code: "aborted" },
    );
    a = await box(labelA);
    await assert.rejects(
      call("finish", labelA, { expected_revision: a.revision }),
      /Justifique/,
    );
    await call("finish", labelA, {
      expected_revision: a.revision,
      note: "Faltou uma polo",
      idempotency_key: "fechar-1",
    });
    await call("finish", labelA, {
      expected_revision: a.revision,
      note: "Faltou uma polo",
      idempotency_key: "fechar-1",
    });
    assert.equal((await local("BTG-1").get()).get("qty_on_hand"), 1);
    await call("scan", labelB, { piece_code: "BTG-1" });
    await call("scan", labelB, { piece_code: "7890000000024" });
    await call("finish", labelB, {
      expected_revision: (await box(labelB)).revision,
      note: "Recebemos uma toalha extra.",
    });
    assert.equal((await req().get()).get("status"), "received");
    assert.equal((await shipment().get()).get("checked_count"), 2);
    assert.equal((await local("BTG-1").get()).get("qty_on_hand"), 2);
    assert.equal((await local("BTG-2").get()).get("qty_on_hand"), 1);
    assert.equal(
      (
        await db
          .collection("client_inventory")
          .doc("cinv_BTG_Pactual__BTG-1")
          .get()
      ).get("estoque_disponivel"),
      9,
    );
    const first = (
      await shipment().collection("volumes").doc("volume-1").get()
    ).data();
    assert.deepEqual(first?.differences, [
      { sku_code: "BTG-1", difference_qty: -1 },
    ]);
  });
  it("revalida as permissões e o depósito antes de repetir uma leitura e de creditar a caixa", async () => {
    await call("arrive", labelA, { idempotency_key: "autorizado" });
    await call("arrive", labelB);
    await call("scan", labelA, { piece_code: "BTG-1" });
    const revision = (await box(labelA)).revision;
    await root()
      .collection("local_settings")
      .doc("depot")
      .update({ operator_ids: [] });
    await assert.rejects(
      call("arrive", labelA, { idempotency_key: "autorizado" }),
      { code: "permission-denied" },
    );
    await assert.rejects(
      call("finish", labelA, {
        expected_revision: revision,
        note: "Uma peça faltante.",
      }),
      { code: "permission-denied" },
    );
    assert.equal((await local("BTG-1").get()).exists, false);
    await root().update({ allowed_user_ids: [] });
    await assert.rejects(getLocalDepotReceipt(db, actor, scope), {
      code: "permission-denied",
    });
  });
});
