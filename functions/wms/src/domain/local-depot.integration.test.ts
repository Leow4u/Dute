import assert from "node:assert/strict";
import { before, beforeEach, after, describe, it } from "node:test";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { clientScopedInventoryId } from "./operations.js";
import type { CallableRequest } from "firebase-functions/https";
import { customerStockHandlers } from "../customer-stock-callables.js";
import { localDepotHandlers } from "../local-depot-callables.js";
import {
  assertLocalDepot,
  assertStockConnectionManager,
  localBalanceRef,
  localStockRef,
  saveLocalDepotConfig,
  setLocalDepotDestinationInTransaction,
} from "./local-depot-access.js";
import { saveCustomerStockFor, type StockActor } from "./customer-stocks.js";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import {
  getLocalDepotFor,
  mutateLocalDepot,
  setLocalPolicy,
} from "./local-depot.js";

const project = "demo-dute-local-depot";
const scope = { customer_code: "ACME", stock_id: "store" };
const sku = "ACME-000001",
  line = { sku_code: sku, quantity: 3 };
const client = { uid: "local-user", role: "cliente", customer_code: "ACME" };
const admin = { uid: "manager", role: "admin" };
let app: ReturnType<typeof initializeApp>, db: Firestore;
const stock = () => localStockRef(db, scope.customer_code, scope.stock_id);
const balance = () =>
  localBalanceRef(db, scope.customer_code, scope.stock_id, sku);
const issue = (key: string, quantity = 3) =>
  mutateLocalDepot(
    db,
    client,
    scope,
    { idempotency_key: key, items: [{ sku_code: sku, quantity }] },
    "issue",
  );
const replenish = (key: string, quantity: number, source = "manual") =>
  mutateLocalDepot(
    db,
    client,
    scope,
    { idempotency_key: key, items: [{ sku_code: sku, quantity }], source },
    "replenish",
  );
const denied = { code: "permission-denied" };
before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST);
  app = initializeApp({ projectId: project }, "local-depot-test");
  db = getFirestore(app);
});
after(async () => deleteApp(app));
beforeEach(async () => {
  const cleared = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${project}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  assert.ok(cleared.ok);
  const fields = {
    ...scope,
    sku_code: sku,
    client_item_code: "POLO",
    product_name: "Camisa polo",
    qty_on_hand: 20,
    qty_reserved: 0,
    qty_available: 20,
  };
  await Promise.all([
    db.doc("users/" + client.uid).set(client),
    db.doc("users/" + admin.uid).set(admin),
    db.doc("client_access/ACME").set({ modules: ["wms"], portal_ativo: true }),
    db
      .doc("client_access/ACME/stocks/inst")
      .set({ name: "Institucional", allowed_user_ids: [] }),
    db
      .doc("stock_balances/bal")
      .set({ ...fields, id: "bal", location_id: "A-01" }),
    db.doc("skus/" + sku).set({
      ...fields,
      id: sku,
      cod_btg: sku,
      sku_code_key: sku,
      cod_cliente: "POLO",
      cod_cliente_key: "POLO",
      estoque_atual: 20,
      estoque_reservado: 0,
      estoque_disponivel: 20,
    }),
    db.doc("products/POLO").set({
      id: "POLO",
      ...scope,
      cod_cliente: "POLO",
      cod_cliente_key: "POLO",
      estoque_btg: 20,
    }),
    db.doc("client_inventory/" + clientScopedInventoryId("ACME", sku)).set({
      ...fields,
      primary_photo_url: "https://example.test/real-polo.png",
    }),
    db.doc("client_inventory/other-stock").set({
      ...fields,
      stock_id: "inst",
      sku_code: "OUTRO",
      primary_photo_url: "private",
    }),
    balance().set({ ...scope, sku_code: sku, qty_on_hand: 4 }),
  ]);
  await saveLocalDepotConfig(db, admin, "ACME", "store", true, [client.uid]);
});

describe("Depósito local por estoque do cliente", () => {
  describe("vinculação de um depósito já habilitado", () => {
    const customer = scope.customer_code;
    const sourceId = "inst";
    const targetId = "s_filial_02";
    const target = () => localStockRef(db, customer, targetId);
    const settings = (id: string) => localStockRef(db, customer, id).collection("local_settings").doc("depot");
    const link = (id: string | null, expected: string | null = null) =>
      db.runTransaction(tx => setLocalDepotDestinationInTransaction(tx, db, customer, sourceId, id, expected));
    const conflict = { code: "failed-precondition" };
    beforeEach(async () => {
      await Promise.all([
        target().set({ name: "Filial", allowed_user_ids: [client.uid] }),
        settings(sourceId).set({ enabled: true, operator_ids: [], destination_state: "SP" }),
        settings(targetId).set({ enabled: true, operator_ids: [], destination_state: "SP" }),
      ]);
    });

    it("vincula o depósito vazio e recupera a configuração própria do destino ao desfazer", async () => {
      await settings(sourceId).update({ operator_ids: [client.uid] });
      const original = (await settings(targetId).get()).data();
      const destination = { customer_code: customer, stock_id: targetId };
      assert.equal((await getLocalDepotFor(db, client, destination)).can_operate, false);
      await link(targetId);
      assert.equal((await getLocalDepotFor(db, client, destination)).can_operate, true);
      await link(null, targetId);
      assert.equal((await getLocalDepotFor(db, client, destination)).can_operate, false);
      assert.deepEqual((await settings(targetId).get()).data(), original);
    });

    it("compara a UF e os operadores que o admin está salvando junto com o vínculo", async () => {
      await settings(targetId).update({ operator_ids: [client.uid], destination_state: "RJ" });
      await assert.rejects(link(targetId), conflict);
      await saveLocalDepotConfig(db, admin, customer, sourceId, true, [client.uid], undefined, undefined, "RJ", targetId, null);
      assert.equal((await settings(sourceId).get()).get("destination_stock_id"), targetId);
    });

    it("rejeita destino com operadores exclusivos, UF incompatível, histórico ou vínculo vigente", async () => {
      await settings(targetId).update({ operator_ids: [client.uid] });
      await assert.rejects(link(targetId), conflict);
      await settings(targetId).update({ operator_ids: [], destination_state: "RJ" });
      await assert.rejects(link(targetId), conflict);
      await settings(targetId).update({ destination_state: null });
      const history = target().collection("local_receipts").doc("anterior");
      await history.set({ status: "received" });
      await assert.rejects(link(targetId), conflict);
      await history.delete();
      const integration = target().collection("local_integrations").doc("bling_shop");
      await integration.set({ enabled: true });
      await assert.rejects(link(targetId), { code: "failed-precondition", message: /conexão/i });
      await integration.delete();
      await settings(targetId).update({ destination_stock_id: "outra-filial" });
      await assert.rejects(link(targetId), conflict);
      assert.equal((await target().collection("local_settings").doc("source").get()).exists, false);
    });

    it("preserva a conexão do STORE quando um outro depósito tenta usá-lo como destino", async () => {
      const tenant = LEGACY_CUSTOMER_CODE;
      await localStockRef(db, tenant, sourceId).set({ name: "Origem", allowed_user_ids: [] });
      await localStockRef(db, tenant, sourceId).collection("local_settings").doc("depot").set({ enabled: true });
      await assert.rejects(db.runTransaction(tx =>
        setLocalDepotDestinationInTransaction(tx, db, tenant, sourceId, "store", null)), conflict);
      assert.equal((await localStockRef(db, tenant, "store").collection("local_settings").doc("source").get()).exists, false);
    });
  });
  describe("depósito com destino cadastrado", () => {
    const destination = { ...scope, stock_id: "s_filial_02" };
    const warehouseUser = { ...client, uid: "usuario-galpao" };
    const reader = { ...client, uid: "leitor-filial" };
    const both = { ...client, uid: "consulta-dos-dois" };
    const online = { ...client, uid: "usuario-online" };
    const request = <T>(data: T) => ({ data } as CallableRequest<T>);
    const configure = (origin: string, target: string, operators = [client.uid]) =>
      localDepotHandlers(db, async () => admin).configure(request({
        customer_code: scope.customer_code, stock_id: origin,
        enabled: true, operator_ids: operators, destination_stock_id: target,
      }));
    async function visibleDepots(actor: StockActor) {
      const registry = await customerStockHandlers(db, async () => actor, () => {}).list(request({}));
      return registry.stocks.map(stock => [
        stock.stock_id, "local_depot_enabled" in stock && stock.local_depot_enabled === true,
      ]);
    }
    beforeEach(async () => {
      await Promise.all([
        ...[warehouseUser, reader, both, online].map(user => db.doc("users/" + user.uid).set(user)),
        stock().set({ name: "Galpão", allowed_user_ids: [warehouseUser.uid, both.uid] }),
        localStockRef(db, scope.customer_code, destination.stock_id).set({
          name: "Filial", allowed_user_ids: [client.uid, reader.uid, both.uid],
        }),
        localStockRef(db, scope.customer_code, "online").set({ name: "Loja virtual", allowed_user_ids: [online.uid] }),
      ]);
      await configure(scope.stock_id, destination.stock_id);
    });

    it("exibe o depósito no destino e protege as consultas independentemente do menu", async () => {
      assert.deepEqual(await visibleDepots(warehouseUser), [["store", false]]);
      assert.deepEqual(await visibleDepots(online), [["online", false]]);
      assert.deepEqual(await visibleDepots(reader), [[destination.stock_id, true]]);
      assert.deepEqual(await visibleDepots(both), [["store", false], [destination.stock_id, true]]);
      for (const actor of [warehouseUser, online]) {
        await assert.rejects(getLocalDepotFor(db, actor, destination), denied);
      }
      for (const actor of [warehouseUser, both]) {
        await assert.rejects(getLocalDepotFor(db, actor, scope), denied);
      }
      const local = await getLocalDepotFor(db, reader, destination);
      assert.equal(local.can_operate, false);
      assert.deepEqual(local.items.map(item => [item.sku_code, item.local_on_hand, item.central_available]), [
        [sku, 4, null],
      ]);
      assert.equal((await getLocalDepotFor(db, both, destination)).items[0]?.central_available, 20);
    });

    it("preserva o vínculo em uma edição antiga e rejeita duas origens para o mesmo destino", async () => {
      const configuration = localDepotHandlers(db, async () => admin);
      const input = { ...scope, enabled: true, operator_ids: [client.uid] };
      await configuration.configure(request(input));
      const conflict = { code: "failed-precondition" };
      await assert.rejects(configure("online", destination.stock_id, []), conflict);
      // A origem já contém saldo local. Mudá-la de destino exporia o histórico da filial à loja virtual.
      await assert.rejects(configure(scope.stock_id, "online", []), conflict);
      const sourceConfig = await configuration.config(request(scope));
      assert.equal(sourceConfig.destination_stock_id, destination.stock_id);
      assert.deepEqual(await visibleDepots(online), [["online", false]]);
      assert.deepEqual(await visibleDepots(client), [[destination.stock_id, true]]);
    });

    it("permite operar pelo destino, cria a reposição na origem e revalida a ACL antes de uma retentativa", async () => {
      const data = { items: [line], idempotency_key: "reposicao-filial", source: "manual" };
      await assert.rejects(mutateLocalDepot(db, reader, destination, data, "replenish"), denied);
      await assert.rejects(mutateLocalDepot(db, warehouseUser, scope, data, "replenish"), denied);
      const created = await mutateLocalDepot(db, client, destination, data, "replenish");
      const fromWarehouse = await db.collection("customer_requests").doc(created.id).get();
      assert.equal(fromWarehouse.get("stock_id"), scope.stock_id);
      assert.equal(fromWarehouse.get("local_replenishment"), true);
      assert.equal((await db.doc("stock_balances/bal").get()).get("qty_reserved"), line.quantity);
      assert.equal((await stock().collection("local_replenishments").doc(created.id).get()).exists, true);
      assert.equal((await getLocalDepotFor(db, client, destination)).can_operate, true);
      await mutateLocalDepot(db, client, destination, { ...data, idempotency_key: "saida-filial" }, "issue");
      assert.equal((await balance().get()).get("qty_on_hand"), 1);

      await saveCustomerStockFor(db, admin.uid, { ...destination, allowed_user_ids: [reader.uid, both.uid] }, false);
      assert.deepEqual(await visibleDepots(client), []);
      await assert.rejects(getLocalDepotFor(db, client, destination), denied);
      await assert.rejects(mutateLocalDepot(db, client, destination, data, "replenish"), denied);
      assert.equal((await db.collection("customer_requests").get()).size, 1);
    });
  });

  it("autoriza a conexão do STORE separadamente da operação e revalida a concessão em cada uso", async () => {
    const customer = LEGACY_CUSTOMER_CODE;
    const store = { customer_code: customer, stock_id: "store" };
    const person = (uid: string) => ({
      uid,
      role: "cliente",
      customer_code: customer,
    });
    const manager = person("gestora"),
      operator = person("operador");
    const canConnect = (actor: typeof manager | typeof admin) =>
      db.runTransaction((tx) =>
        assertStockConnectionManager(tx, db, actor, customer, "store"),
      );
    await Promise.all([
      db.doc("users/" + manager.uid).set(manager),
      db.doc("users/" + operator.uid).set(operator),
      db
        .doc("client_access/" + customer)
        .set({ modules: ["wms"], portal_ativo: true }),
      localStockRef(db, customer, "institucional").set({
        name: "INSTITUCIONAL",
        allowed_user_ids: [manager.uid],
      }),
    ]);
    const missingGrant = await getLocalDepotFor(db, manager, store);
    assert.equal(missingGrant.can_manage_connections, false);
    const configured = await saveLocalDepotConfig(
      db,
      admin,
      customer,
      "store",
      true,
      [operator.uid],
      [manager.uid],
    );
    assert.deepEqual(configured.connection_manager_ids, [manager.uid]);
    await assert.rejects(canConnect(operator), denied);
    await assert.rejects(canConnect(admin), denied);
    const granted = await canConnect(manager);
    assert.equal(granted.can_operate, false);
    const publicView = await getLocalDepotFor(db, manager, store);
    assert.equal(publicView.can_manage_connections, true);
    assert.equal("connection_manager_ids" in publicView, false);
    await assert.rejects(
      saveLocalDepotConfig(
        db,
        operator,
        customer,
        "store",
        true,
        [],
        [operator.uid],
      ),
      denied,
    );
    await assert.rejects(
      saveLocalDepotConfig(
        db,
        admin,
        customer,
        "store",
        true,
        [],
        [client.uid],
      ),
      denied,
    );
    await assert.rejects(
      saveLocalDepotConfig(
        db,
        admin,
        scope.customer_code,
        "store",
        true,
        [],
        [client.uid],
      ),
      { code: "invalid-argument" },
    );
    await assert.rejects(
      saveLocalDepotConfig(
        db,
        admin,
        customer,
        "institucional",
        true,
        [],
        [manager.uid],
      ),
      { code: "invalid-argument" },
    );
    await assert.rejects(
      db.runTransaction((tx) =>
        assertStockConnectionManager(
          tx,
          db,
          manager,
          customer,
          "institucional",
        ),
      ),
      denied,
    );

    // Uma versão antiga do painel altera os operadores sem substituir a concessão.
    await saveLocalDepotConfig(db, admin, customer, "store", false, []);
    await assert.rejects(canConnect(manager), denied);
    await saveLocalDepotConfig(db, admin, customer, "store", true, []);
    assert.equal((await canConnect(manager)).can_manage_connections, true);
    await db.doc("users/" + manager.uid).update({ access_disabled: true });
    await assert.rejects(canConnect(manager), denied);
    await db.doc("users/" + manager.uid).update({ access_disabled: false });

    await saveCustomerStockFor(
      db,
      admin.uid,
      { ...store, allowed_user_ids: [operator.uid] },
      false,
    );
    await assert.rejects(canConnect(manager), denied);
    await saveCustomerStockFor(
      db,
      admin.uid,
      { ...store, allowed_user_ids: [operator.uid, manager.uid] },
      false,
    );
    await assert.rejects(canConnect(manager), denied);
    await saveLocalDepotConfig(
      db,
      admin,
      customer,
      "store",
      true,
      [],
      [manager.uid],
    );
    await saveLocalDepotConfig(db, admin, customer, "store", true, [], []);
    await assert.rejects(
      saveLocalDepotConfig(
        db,
        admin,
        customer,
        "store",
        true,
        [],
        [manager.uid, operator.uid],
        [manager.uid],
      ),
      { code: "failed-precondition" },
    );
    await assert.rejects(canConnect(manager), denied);
  });
  it("mantém o contrato de acesso legado ao salvar operadores e revalida as duas concessões", async () => {
    assert.equal((await stock().get()).exists, false);
    const initial = await getLocalDepotFor(db, client, scope);
    assert.deepEqual(
      initial.items.map((i) => [
        i.sku_code,
        i.central_available,
        i.local_on_hand,
        i.photo_url,
      ]),
      [[sku, 20, 4, "https://example.test/real-polo.png"]],
    );
    assert.equal(initial.can_operate, true);
    assert.equal(initial.has_shop_mirror, false);
    assert.equal(
      (
        await getLocalDepotFor(db, admin, {
          customer_code: "BTG Pactual",
          stock_id: "store",
        })
      ).has_shop_mirror,
      true,
    );
    await assert.rejects(
      saveLocalDepotConfig(db, admin, "Sem cliente", "store", true, []),
      { code: "not-found" },
    );
    await assert.rejects(
      getLocalDepotFor(db, client, { ...scope, stock_id: "inst" }),
      denied,
    );
    await assert.rejects(
      mutateLocalDepot(
        db,
        admin,
        scope,
        { idempotency_key: "x", items: [line] },
        "issue",
      ),
      denied,
    );
    await assert.rejects(
      saveLocalDepotConfig(db, client, "ACME", "store", true, [client.uid]),
      denied,
    );
    await db
      .doc("users/estranho")
      .set({ role: "cliente", customer_code: "OUTRO" });
    await assert.rejects(
      saveLocalDepotConfig(db, admin, "ACME", "store", true, ["estranho"]),
      denied,
    );
    const previous = await issue("entrega");
    await saveLocalDepotConfig(db, admin, "ACME", "store", true, []);
    await assert.rejects(issue("entrega"), denied);
    assert.equal(
      (await getLocalDepotFor(db, client, scope)).can_operate,
      false,
    );
    assert.ok(previous.id);
    await stock().set({ name: "Loja", allowed_user_ids: [] });
    await assert.rejects(getLocalDepotFor(db, client, scope), denied);
  });

  it("respeita a pausa do WMS e devolve o comprovante de uma saída já confirmada", async () => {
    const beforePause = await issue("confirmada", 1);
    const control = db.doc("system_controls/inventory");
    for (const flags of [
      { movements_frozen: true },
      { reconciliation_status: "running" },
    ]) {
      await control.set(flags);
      assert.deepEqual(await issue("confirmada", 1), beforePause);
      await assert.rejects(issue("nova", 2), {
        code: "failed-precondition",
        details: {
          code: "INVENTORY_RECONCILIATION_IN_PROGRESS",
          reconciliation_id: null,
        },
      });
      assert.equal((await balance().get()).get("qty_on_hand"), 3);
      assert.equal((await stock().collection("local_issues").get()).size, 1);
      assert.equal((await stock().collection("local_commands").get()).size, 1);
    }
    await control.delete();
    await stock()
      .collection("local_replenishments")
      .doc("anterior")
      .set({
        status: "cancelled",
        archived: true,
        source: "suggested",
        items: [line],
        created_at: new Date(),
      });
    assert.equal((await issue("nova", 2)).status, "issued");
    assert.equal((await balance().get()).get("qty_on_hand"), 1);
  });

  it("uma saída concorrente não duplica a baixa e nunca toca o saldo central", async () => {
    const [a, b] = await Promise.all([issue("uma"), issue("uma")]);
    assert.deepEqual(a, b);
    assert.equal((await balance().get()).get("qty_on_hand"), 1);
    await assert.rejects(issue("uma", 1), { code: "already-exists" });
    await assert.rejects(issue("outra"), { code: "failed-precondition" });
    assert.equal((await stock().collection("local_issues").get()).size, 1);
    assert.equal(
      (await db.doc("stock_balances/bal").get()).get("qty_on_hand"),
      20,
    );
    await balance().set({ qty_on_hand: 4 }, { merge: true });
    const concurrent = await Promise.allSettled([
      issue("nova-1"),
      issue("nova-2"),
    ]);
    assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await balance().get()).get("qty_on_hand"), 1);
  });

  it("materializa uma única solicitação WMS com reserva real e bloqueia repetição da sugestão aberta", async () => {
    await saveLocalDepotConfig(db, admin, "ACME", "store", true, [client.uid], undefined, undefined, "RJ");
    await setLocalPolicy(db, admin, scope, {
      sku_code: sku,
      minimum_stock: 6,
      target_stock: 9,
      shop_minimum_stock: null,
      shop_target_stock: null,
    });
    const [one, other] = await Promise.allSettled([
      replenish("sug1", 5, "suggested"),
      replenish("sug2", 5, "suggested"),
    ]);
    assert.equal(
      [one, other].filter((r) => r.status === "fulfilled").length,
      1,
    );
    const created = one.status === "fulfilled" ? one : other;
    assert.equal(created.status, "fulfilled");
    const accepted = created.value;
    assert.equal(
      (await db.collection("customer_requests").doc(accepted.id).get()).get(
        "local_replenishment",
      ),
      true,
    );
    const pedido = await db.collection("customer_requests").doc(accepted.id).get();
    assert.equal(pedido.get("order_purpose"), "store_replenishment");
    assert.equal(pedido.get("destination_state"), "RJ");
    assert.equal((await db.collection("customer_requests").get()).size, 1);
    assert.equal(
      (await db.doc("stock_balances/bal").get()).get("qty_reserved"),
      5,
    );
    const retry = await replenish(
      one.status === "fulfilled" ? "sug1" : "sug2",
      5,
      "suggested",
    );
    assert.deepEqual(retry, accepted);
    const read = await getLocalDepotFor(db, client, scope);
    assert.equal(read.items[0]!.awaiting_qty, 5);
    assert.equal(read.items[0]!.target_stock, 9);
    assert.equal(read.items[0]!.local_on_hand, 4);
    assert.equal(read.items[0]!.central_available, 15);
    await assert.rejects(replenish("novo", 50), {
      code: "failed-precondition",
    });
    assert.equal(
      (await stock().collection("local_replenishments").get()).size,
      1,
    );
  });

  it("a conferência parcial desconta apenas as caixas já encerradas e o saldo da loja segue separado", async () => {
    const r = stock().collection("local_receipts").doc("ord");
    await r.set({
      id: r.id,
      status: "receiving",
      order_id: "ord",
      order_number: "PED-001",
      request_id: "req",
      boxes_count: 2,
      arrived_count: 2,
      checked_count: 1,
      shipped_at: new Date(),
    });
    await r
      .collection("volumes")
      .doc("v1")
      .set({
        status: "checked",
        expected: [{ sku_code: sku, quantity: 4 }],
        counted: [line],
      });
    await r
      .collection("volumes")
      .doc("v2")
      .set({
        status: "arrived",
        expected: [{ sku_code: sku, quantity: 2 }],
        counted: [],
      });
    const result = await getLocalDepotFor(db, client, scope);
    assert.deepEqual(
      [result.items[0]?.in_transit_qty, result.items[0]?.awaiting_qty],
      [2, 0],
    );
    assert.equal(result.issues.length, 0);
    assert.equal(
      (
        await db.runTransaction((tx) =>
          assertLocalDepot(tx, db, admin, "ACME", "store", "read"),
        )
      ).can_operate,
      false,
    );
  });
});
