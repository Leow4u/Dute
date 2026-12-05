import assert from "node:assert/strict";
import { before, beforeEach, after, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import { getLocalShopBalancesFor } from "./bling-shop-mirror.js";
import { SecretNotConfigured, type ShopBalance } from "./bling-shop.js";

const project = "demo-shop-mirror";
const tenant = LEGACY_CUSTOMER_CODE;
const clerk = { uid: "ana", role: "cliente", customer_code: tenant };
const input = { customer_code: tenant, stock_id: "store" };
let app: ReturnType<typeof initializeApp>, db: Firestore;
const stock = () => db.doc(`client_access/${tenant}/stocks/store`);
const config = () => stock().collection("local_integrations").doc("bling_shop");
const snapshot = () =>
  stock().collection("local_integrations").doc("bling_shop_snapshot");
const results = [
  { sku_code: "A-01.P", quantity: 32 },
  { sku_code: "B-02", quantity: 0 },
];
const enable = () =>
  config().set({
    enabled: true,
    deposit_id: "107",
    oauth_secret: "bling-shop-piloto",
  });
const doNotRead = async (): Promise<ShopBalance[]> => {
  throw new Error("external_read_unexpected");
};

before(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error("Inicie o emulador Firestore para este teste.");
  app = initializeApp({ projectId: project }, "test-shop");
  db = getFirestore(app);
});
after(async () => {
  await deleteApp(app);
});
beforeEach(async () => {
  const cleared = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${project}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  assert.ok(cleared.ok);
  await Promise.all([
    db.doc("users/ana").set(clerk),
    stock().set({ name: "STORE", allowed_user_ids: ["ana"] }),
    db
      .doc("client_inventory/a")
      .set({
        customer_code: tenant,
        client_item_code: "A-01.P",
        sku_code: "interno",
      }),
    db
      .doc("client_inventory/b")
      .set({ customer_code: tenant, stock_id: "store", sku_code: "B-02" }),
    db
      .doc("client_inventory/c")
      .set({
        customer_code: tenant,
        stock_id: "institucional",
        sku_code: "Outro estoque",
      }),
    db
      .doc("client_inventory/d")
      .set({ customer_code: "Outro cliente", sku_code: "Outro cliente" }),
  ]);
});

describe("espelho do Bling sem credenciais externas", () => {
  it("configuração ausente ou segredo ainda não entregue não publica saldo nem data", async () => {
    assert.deepEqual(
      await getLocalShopBalancesFor(db, clerk, input, doNotRead),
      { status: "not_configured", last_read_at: null, items: [] },
    );
    await enable();
    assert.deepEqual(
      await getLocalShopBalancesFor(db, clerk, input, async () => {
        throw new SecretNotConfigured();
      }),
      { status: "not_configured", last_read_at: null, items: [] },
    );
  });

  it("aplica a ACL antes da leitura, inclusive ao cache aquecido e pedidos forjados para outro estoque/cliente", async () => {
    await enable();
    await getLocalShopBalancesFor(db, clerk, input, async () => results);
    await stock().update({ allowed_user_ids: [] });
    for (const scoped of [
      input,
      { ...input, stock_id: "institucional" },
      { ...input, customer_code: "Outro cliente" },
    ]) {
      await assert.rejects(
        getLocalShopBalancesFor(db, clerk, scoped, doNotRead),
        { code: "permission-denied" },
      );
    }
  });

  it("mesmo com acesso a outro estoque e seu depósito habilitado, o espelho continua exclusivo da loja", async () => {
    const other = db.doc(`client_access/${tenant}/stocks/institucional`);
    await Promise.all([
      other.set({ name: "Institucional", allowed_user_ids: [clerk.uid] }),
      other.collection("local_settings").doc("depot").set({ enabled: true }),
    ]);
    const foreign = { ...input, stock_id: "institucional" };
    await assert.rejects(
      getLocalShopBalancesFor(db, clerk, foreign, doNotRead),
      { code: "failed-precondition" },
    );
  });

  it("catálogo vazio não recebe data de consulta simulada", async () => {
    await Promise.all([
      enable(),
      db.doc("client_inventory/a").delete(),
      db.doc("client_inventory/b").delete(),
    ]);
    const mirror = await getLocalShopBalancesFor(
      db,
      clerk,
      input,
      async (_connection, codes) => {
        assert.deepEqual(codes, []);
        return [];
      },
    );
    assert.deepEqual(mirror, {
      status: "current",
      items: [],
      last_read_at: null,
    });
  });

  it("serviço recebe somente os SKUs ativos do STORE e não consulta de novo durante a vigência da leitura", async () => {
    await enable();
    let count = 0;
    const first = await getLocalShopBalancesFor(
      db,
      clerk,
      input,
      async (connection, codes) => {
        count++;
        assert.equal(connection.deposit, "107");
        assert.deepEqual(codes, ["A-01.P", "B-02"]);
        return results;
      },
    );
    assert.equal(count, 1);
    assert.equal(first.status, "current");
    assert.deepEqual(first.items, results);
    assert.ok(first.last_read_at);
    assert.deepEqual(
      await getLocalShopBalancesFor(db, clerk, input, doNotRead),
      first,
    );
    assert.ok(
      !(await db.collection("inventory_movements").limit(1).get()).size,
    );
  });

  it("falha após uma leitura inteira mantém data e saldo antigos, restritos ao catálogo ainda visível", async () => {
    await enable();
    const first = await getLocalShopBalancesFor(
      db,
      clerk,
      input,
      async () => results,
    );
    await Promise.all([
      db.doc("client_inventory/a").update({ stock_id: "institucional" }),
      snapshot().update({ retry_at: 0 }),
    ]);
    assert.deepEqual(
      await getLocalShopBalancesFor(db, clerk, input, async () => {
        throw new Error("429");
      }),
      {
        status: "unavailable",
        last_read_at: first.last_read_at,
        items: [results[1]],
      },
    );
    await config().update({ deposit_id: "108" });
    assert.deepEqual(
      await getLocalShopBalancesFor(db, clerk, input, async () => {
        throw new Error("offline");
      }),
      { status: "unavailable", last_read_at: null, items: [] },
    );
  });

  it("duas abas compartilham a mesma consulta, e revogação durante o HTTP impede entregar o resultado", async () => {
    await enable();
    let entered!: () => void, done!: () => void;
    const inHTTP = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      done = resolve;
    });
    const ongoing = getLocalShopBalancesFor(db, clerk, input, async () => {
      entered();
      await resume;
      return results;
    });
    await inHTTP;
    assert.deepEqual(
      await getLocalShopBalancesFor(db, clerk, input, doNotRead),
      { status: "refreshing", items: [], last_read_at: null },
    );
    await stock().update({ allowed_user_ids: [] });
    done();
    await assert.rejects(ongoing, { code: "permission-denied" });
    assert.equal((await snapshot().get()).get("lease"), null);
  });
});
