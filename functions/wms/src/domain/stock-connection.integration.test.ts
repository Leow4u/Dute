import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import {
  getFirestore,
  Timestamp,
  type Firestore,
} from "firebase-admin/firestore";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import { getLocalShopBalancesFor } from "./bling-shop-mirror.js";
import {
  createStockConnectionService,
  type StockConnectionProvider,
} from "./stock-connection.js";

const project = "demo-dute-stock-connection";
const scope = {
  customer_code: LEGACY_CUSTOMER_CODE,
  stock_id: "store",
  provider: "bling",
};
const customer = (uid: string) => ({
  uid,
  role: "cliente",
  customer_code: scope.customer_code,
});
const manager = customer("gestor"),
  manager2 = customer("gestor2"),
  viewer = customer("consulta");
const staff = { uid: "interno", role: "interno" };
const denied = { code: "permission-denied" },
  precondition = { code: "failed-precondition" };
const internalSKU = "INT-0032",
  commercialSKU = "POLO-AZ-M";
const linkInput = { ...scope, sku_code: internalSKU, deposit_id: "42" };
const deposits = [
  { id: "42", name: "Loja física" },
  { id: "7", name: "Filial" },
];
let app: ReturnType<typeof initializeApp>, db: Firestore;
let provider: StockConnectionProvider,
  service: ReturnType<typeof createStockConnectionService>;
let exchanges: string[],
  discarded: string[],
  tests: { id: string; sku: string }[];
const stockPath = "client_access/" + scope.customer_code + "/stocks/store";
const settings = () => db.doc(stockPath + "/local_settings/depot");
const config = () => db.doc(stockPath + "/local_integrations/bling_shop");
const control = () => db.doc(stockPath + "/local_integrations/bling_oauth");
const cache = () =>
  db.doc(stockPath + "/local_integrations/bling_shop_snapshot");
const stateRef = (state: string) =>
  db
    .collection("stock_connection_oauth_states")
    .doc(createHash("sha256").update(state).digest("hex"));

before(() => {
  assert.match(
    process.env.FIRESTORE_EMULATOR_HOST || "",
    /^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/,
  );
  app = initializeApp({ projectId: project }, project);
  db = getFirestore(app);
});
after(async () => deleteApp(app));
beforeEach(async () => {
  const result = await fetch(
    "http://" +
      process.env.FIRESTORE_EMULATOR_HOST +
      "/emulator/v1/projects/" +
      project +
      "/databases/(default)/documents",
    { method: "DELETE" },
  );
  assert.ok(result.ok);
  const write = db.batch();
  for (const actor of [
    manager,
    manager2,
    viewer,
    staff,
    customer("sem-acesso"),
    { ...manager, uid: "outro-cliente", customer_code: "Outro" },
  ]) {
    write.set(db.doc("users/" + actor.uid), actor);
  }
  write.set(db.doc("client_access/" + scope.customer_code), {
    modules: ["wms"],
    portal_ativo: true,
  });
  const allowed_user_ids = [manager.uid, manager2.uid, viewer.uid];
  write.set(db.doc(stockPath), { allowed_user_ids });
  write.set(
    db.doc("client_access/" + scope.customer_code + "/stocks/institucional"),
    { allowed_user_ids },
  );
  write.set(
    db.doc(
      "client_access/" +
        scope.customer_code +
        "/stocks/institucional/local_settings/depot",
    ),
    { enabled: true },
  );
  write.set(settings(), {
    enabled: true,
    operator_ids: [viewer.uid],
    connection_manager_ids: [manager.uid, manager2.uid],
  });
  // O cadastro legado do STORE não possui stock_id.
  write.set(db.doc("client_inventory/loja"), {
    customer_code: scope.customer_code,
    sku_code: internalSKU,
    client_item_code: commercialSKU,
  });
  write.set(db.doc("client_inventory/outro-estoque"), {
    customer_code: scope.customer_code,
    stock_id: "institucional",
    sku_code: "INST-001",
    client_item_code: commercialSKU,
  });
  write.set(db.doc("client_inventory/outro-cliente"), {
    customer_code: "Outro",
    sku_code: "OUTRO",
  });
  write.set(db.doc("client_inventory/arquivado"), {
    customer_code: scope.customer_code,
    sku_code: "ANTIGO",
    client_archived: true,
  });
  await write.commit();
  exchanges = [];
  discarded = [];
  tests = [];
  provider = {
    authorizationUrl: (state) =>
      "https://example.test/authorize?state=" + state,
    async exchangeAndStore(_code, ref) {
      exchanges.push(ref);
    },
    async listDeposits() {
      return deposits;
    },
    async testDeposit(_ref, id, sku) {
      tests.push({ id, sku });
    },
    async discard(ref) {
      discarded.push(ref);
    },
  };
  service = createStockConnectionService(db, provider, project);
});

async function start(actor = manager) {
  const result = await service.start(actor, scope);
  const state = new URL(result.authorization_url).searchParams.get("state");
  assert.ok(state);
  assert.match(state, /^[a-zA-Z0-9_-]{43}$/);
  const duration = Date.parse(result.expires_at) - Date.now();
  assert.ok(duration > 9 * 60_000 && duration <= 10 * 60_000);
  return state;
}
const finish = (state: string, actor = manager) =>
  service.finish(actor, { state, code: "teste-oauth-apenas" });
function gate() {
  let notify!: () => void, release!: () => void;
  return {
    started: new Promise<void>((r) => {
      notify = r;
    }),
    continue: new Promise<void>((r) => {
      release = r;
    }),
    notify: () => notify(),
    release: () => release(),
  };
}

describe("Conexão OAuth do depósito Bling no estoque", () => {
  it("separa leitura e gestão por pessoa, cliente, estoque e ambiente", async () => {
    assert.deepEqual(await service.status(viewer, scope), {
      ...scope,
      can_manage: false,
      status: "disconnected",
      deposit: null,
    });
    assert.equal((await service.status(manager, scope)).can_manage, true);
    for (const actor of [viewer, staff]) {
      await assert.rejects(service.start(actor, scope), denied);
      await assert.rejects(service.listDeposits(actor, scope), denied);
      await assert.rejects(service.link(actor, linkInput), denied);
      await assert.rejects(service.disconnect(actor, scope), denied);
    }
    await assert.rejects(service.status(customer("sem-acesso"), scope), denied);
    await assert.rejects(
      service.status(customer("outro-cliente"), scope),
      denied,
    );
    await assert.rejects(
      service.start(manager, { ...scope, stock_id: "institucional" }),
      denied,
    );
    await assert.rejects(
      service.status(manager, { ...scope, stock_id: "institucional" }),
      precondition,
    );
    await assert.rejects(
      service.start(manager, { ...scope, provider: "outro" }),
      { code: "invalid-argument" },
    );
    await assert.rejects(
      createStockConnectionService(db, provider, "dute-btg").start(
        manager,
        scope,
      ),
      precondition,
    );
    await settings().update({ enabled: false });
    await assert.rejects(service.status(manager, scope), precondition);
    await assert.rejects(service.start(manager, scope), denied);
    assert.equal(
      (await db.collection("stock_connection_oauth_states").get()).size,
      0,
    );
  });
  it("valida state por hash, UID, validade e geração e verifica a concessão novamente no retorno", async () => {
    const first = await start();
    const saved = await stateRef(first).get();
    assert.deepEqual(
      Object.keys(saved.data()!).sort(),
      ["customer_code", "stock_id", "uid", "expires_at"].sort(),
    );
    assert.equal(saved.get("uid"), manager.uid);
    assert.ok(!JSON.stringify((await control().get()).data()).includes(first));
    const second = await start();
    assert.notEqual(first, second);
    assert.equal((await stateRef(first).get()).exists, false);
    await assert.rejects(finish(first), precondition);
    await assert.rejects(finish(second, manager2), precondition);
    await assert.rejects(
      service.finish(manager, {
        state: second,
        code: "ok",
        stock_id: "institucional",
      }),
      precondition,
    );
    await stateRef(second).update({
      expires_at: Timestamp.fromMillis(Date.now() - 1),
    });
    await assert.rejects(finish(second), precondition);
    const third = await start();
    await settings().update({ connection_manager_ids: [manager2.uid] });
    await assert.rejects(finish(third), denied);
    assert.equal(exchanges.length, 0);
    await settings().update({ connection_manager_ids: [manager.uid] });
    await db.doc(stockPath).update({ allowed_user_ids: [viewer.uid] });
    await assert.rejects(finish(third), denied);
    assert.equal(exchanges.length, 0);
  });
  it("consome um callback uma vez e só vincula depois de testar o SKU comercial do catálogo no depósito escolhido", async () => {
    const state = await start();
    const attempts = await Promise.allSettled([finish(state), finish(state)]);
    assert.equal(attempts.filter((s) => s.status === "fulfilled").length, 1);
    assert.equal(exchanges.length, 1);
    const ref = exchanges[0]!;
    assert.match(ref, /^bling-shop-oauth-[a-f0-9]{64}$/);
    assert.equal((await stateRef(state).get()).exists, false);
    assert.equal((await config().get()).exists, false);
    assert.equal(
      (await service.status(manager, scope)).status,
      "awaiting_deposit",
    );
    for (const other of [viewer, manager2])
      assert.equal((await service.status(other, scope)).status, "disconnected");
    await assert.rejects(service.listDeposits(manager2, scope), precondition);
    assert.deepEqual(await service.listDeposits(manager, scope), { deposits });
    for (const sku_code of ["INST-001", "OUTRO", "ANTIGO"]) {
      await assert.rejects(
        service.link(manager, { ...linkInput, sku_code }),
        precondition,
      );
    }
    await assert.rejects(
      service.link(manager, { ...linkInput, deposit_id: "8888" }),
      precondition,
    );
    assert.equal(tests.length, 0);
    const readBalance = provider.testDeposit;
    provider.testDeposit = async () => {
      throw new Error("RESPOSTA_PRIVADA_DO_ERP");
    };
    await assert.rejects(
      service.link(manager, linkInput),
      /confirmar o saldo do SKU/,
    );
    assert.equal((await config().get()).exists, false);
    provider.testDeposit = readBalance;
    await cache().set({ items: [{ sku_code: "OUTRO", quantity: 100 }] });
    const linked = await service.link(manager, linkInput);
    assert.deepEqual(linked, {
      ...scope,
      can_manage: true,
      status: "linked",
      deposit: deposits[0],
    });
    assert.deepEqual(tests, [{ id: "42", sku: commercialSKU }]);
    assert.equal((await config().get()).get("oauth_secret"), ref);
    assert.equal((await cache().get()).exists, false);
    assert.ok(
      !JSON.stringify((await control().get()).data()).includes(
        "teste-oauth-apenas",
      ),
    );
    assert.deepEqual(await service.status(viewer, scope), {
      ...linked,
      can_manage: false,
    });
    const balances = await getLocalShopBalancesFor(
      db,
      viewer,
      scope,
      async (connection, codes) => {
        assert.equal(connection.secret, ref);
        assert.equal(connection.deposit, "42");
        assert.deepEqual(codes, [commercialSKU]);
        return [{ sku_code: commercialSKU, quantity: 0 }];
      },
    );
    assert.equal(balances.status, "current");
    assert.deepEqual(balances.items, [
      { sku_code: commercialSKU, quantity: 0 },
    ]);
    assert.deepEqual(
      (await service.link(manager2, { ...linkInput, deposit_id: "7" })).deposit,
      deposits[1],
    );
    assert.deepEqual(discarded, []);
    const disconnected = await service.disconnect(manager2, scope);
    assert.equal(disconnected.status, "disconnected");
    assert.deepEqual(discarded, [ref]);
    assert.equal((await config().get()).get("oauth_secret"), undefined);
    assert.equal((await cache().get()).exists, false);
    assert.equal((await control().get()).exists, false);
    assert.equal(
      (await service.disconnect(manager2, scope)).status,
      "disconnected",
    );
    assert.deepEqual(discarded, [ref]);
    await assert.rejects(finish(state), precondition);
  });
  it("mantém a conexão legada durante reautorização, evita expor falhas da troca e preserva a credencial legada ao substituir", async () => {
    const legacy = "bling-shop-acesso-legado";
    await config().set({
      enabled: true,
      deposit_id: "7",
      oauth_secret: legacy,
    });
    assert.deepEqual((await service.status(viewer, scope)).deposit, {
      id: "7",
      name: "Depósito 7",
    });
    const exchange = provider.exchangeAndStore;
    provider.exchangeAndStore = async (_code, ref) => {
      exchanges.push(ref);
      throw new Error("refresh_token=segredo");
    };
    await assert.rejects(
      finish(await start()),
      /Bling não confirmou a autorização/,
    );
    assert.deepEqual(discarded, exchanges);
    assert.equal((await config().get()).get("oauth_secret"), legacy);
    provider.exchangeAndStore = exchange;
    const pending = await finish(await start());
    assert.equal(pending.status, "awaiting_deposit");
    assert.equal(pending.deposit?.id, "7");
    assert.equal((await service.status(viewer, scope)).status, "linked");
    assert.equal((await service.link(manager, linkInput)).deposit?.id, "42");
    assert.ok(!discarded.includes(legacy));
    const managed = exchanges.at(-1)!;
    assert.equal((await config().get()).get("oauth_secret"), managed);
    await finish(await start());
    await service.link(manager, linkInput);
    assert.ok(discarded.includes(managed));
    assert.ok(!discarded.includes(legacy));
    await service.disconnect(manager, scope);
    assert.ok(!discarded.includes(legacy));
  });
  it("não reativa uma conexão desconectada durante a troca, mesmo com o provedor já em execução", async () => {
    const inFlight = gate();
    provider.exchangeAndStore = async (_code, ref) => {
      exchanges.push(ref);
      inFlight.notify();
      await inFlight.continue;
    };
    const callback = finish(await start());
    await inFlight.started;
    await service.disconnect(manager2, scope);
    inFlight.release();
    await assert.rejects(callback, { code: "aborted" });
    assert.equal((await service.status(manager, scope)).status, "disconnected");
    assert.deepEqual(discarded, exchanges);
    assert.equal((await control().collection("retirements").get()).size, 0);
  });
  it("revalida a concessão, a geração e o catálogo após consultar o provedor", async () => {
    await finish(await start());
    const balance = provider.testDeposit;
    for (const scenario of ["cadastro", "concessão", "desconectar"]) {
      const pending = gate();
      provider.testDeposit = async () => {
        pending.notify();
        await pending.continue;
      };
      const request = service.link(manager, linkInput);
      await pending.started;
      if (scenario === "cadastro")
        await db
          .doc("client_inventory/loja")
          .update({ client_item_code: "RENOMEADO" });
      if (scenario === "concessão")
        await settings().update({ connection_manager_ids: [manager2.uid] });
      if (scenario === "desconectar") await service.disconnect(manager2, scope);
      pending.release();
      await assert.rejects(
        request,
        scenario === "concessão"
          ? denied
          : scenario === "cadastro"
            ? { code: "aborted" }
            : precondition,
      );
      assert.notEqual((await config().get()).get("enabled"), true);
      if (scenario === "cadastro")
        await db
          .doc("client_inventory/loja")
          .update({ client_item_code: commercialSKU });
      if (scenario === "concessão")
        await settings().update({
          connection_manager_ids: [manager.uid, manager2.uid],
        });
    }
    provider.testDeposit = balance;
  });
  it("descarta a credencial quando a permissão é revogada durante a autorização e protege as consultas em andamento", async () => {
    const duringExchange = gate();
    provider.exchangeAndStore = async (_code, alias) => {
      exchanges.push(alias);
      duringExchange.notify();
      await duringExchange.continue;
    };
    const callback = finish(await start());
    await duringExchange.started;
    await settings().update({ connection_manager_ids: [manager2.uid] });
    duringExchange.release();
    await assert.rejects(callback, denied);
    assert.deepEqual(discarded, exchanges);
    assert.equal((await control().get()).get("pending_secret"), undefined);
    assert.equal(
      (await service.status(manager2, scope)).status,
      "disconnected",
    );

    await finish(await start(manager2), manager2);
    const duringList = gate();
    provider.listDeposits = async () => {
      duringList.notify();
      await duringList.continue;
      return deposits;
    };
    const list = service.listDeposits(manager2, scope);
    await duringList.started;
    await db.doc(stockPath).update({ allowed_user_ids: [viewer.uid] });
    duringList.release();
    await assert.rejects(list, denied);
  });

  it("mantém o descarte para nova tentativa se o cofre estiver indisponível", async () => {
    await finish(await start());
    await service.link(manager, linkInput);
    provider.discard = async () => {
      throw new Error("cofre indisponível");
    };
    assert.equal(
      (await service.disconnect(manager, scope)).status,
      "disconnected",
    );
    assert.equal((await control().collection("retirements").get()).size, 1);
    provider.discard = async (ref) => {
      discarded.push(ref);
    };
    await service.disconnect(manager, scope);
    assert.deepEqual(discarded, exchanges);
    assert.equal((await control().collection("retirements").get()).size, 0);
  });
});
