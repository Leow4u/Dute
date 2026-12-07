import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { readPortalServices } from "./portal-service-orders.js";
import { readPortalOrderFreight } from "./portal-order-freight.js";
import { readPortalNotificationsFor } from "./portal-stock-data.js";

const id = "demo-dute-portal-freight";
const app = initializeApp({ projectId: id }, "portal-freight-test");
const db = getFirestore(app);
const customer = "DEMO";
const acct = (uid: string) => ({
  uid,
  role: "cliente",
  customer_code: customer,
});
const denied = { code: "permission-denied" };
const path = "os/12345-01/fotos/ft_0123456789abcdef.jpg";
const fieldName = "ft_0123456789abcdef.jpg";
const base = {
  customer_code: customer,
  status: "em_revisao",
  edicao: 1,
  tipo: "servico",
  servicos: ["transporte"],
  internal_note: "privado",
};
const seed = (p: string, v: Record<string, unknown>) => db.doc(p).set(v);

before(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw Error("Este teste exige o emulador Firestore.");
  await fetch(
    "http://" +
      host +
      "/emulator/v1/projects/" +
      id +
      "/databases/(default)/documents",
    { method: "DELETE" },
  );
  await Promise.all([
    seed("users/loja", acct("loja")),
    seed("users/eventos", acct("eventos")),
    seed("client_access/DEMO", {
      modules: ["operacao", "wms"],
      portal_ativo: true,
    }),
    seed("client_access/DEMO/stocks/store", {
      stock_id: "store",
      name: "STORE",
      allowed_user_ids: ["loja"],
    }),
    seed("client_access/DEMO/stocks/institucional", {
      stock_id: "institucional",
      name: "INSTITUCIONAL",
      allowed_user_ids: ["eventos"],
    }),
    seed("orders/ord-store", {
      customer_code: customer,
      customer_request_id: "req-store",
      freight: {
        mode: "carrier",
        carrier: "Entrega DEMO",
        tracking_code: "DEMO-1",
      },
      actual_cost_cents: 999,
    }),
    seed("orders/ord-inst", {
      customer_code: customer,
      stock_id: "institucional",
      customer_request_id: "req-inst",
      freight: { mode: "dutelog" },
    }),
    seed("customer_requests/req-store", {
      customer_code: customer,
      order_id: "ord-store",
    }),
    seed("customer_requests/req-inst", {
      customer_code: customer,
      stock_id: "institucional",
      order_id: "ord-inst",
    }),
    seed("order_freight_finance/ord-store", {
      order_id: "ord-store",
      customer_code: customer,
      stock_id: "store",
      billing_basis: "separate",
      customer_charge_cents: 1400,
      actual_cost_cents: 999,
      review_status: "pending",
    }),
    seed("demands/12345", {
      customer_code: customer,
      canal: "wms",
      pedido_wms: { order_id: "ord-store" },
    }),
    seed("demands/12346", {
      customer_code: customer,
      canal: "wms",
      pedido_wms: { order_id: "ord-inst" },
    }),
    seed("demands/12347", { customer_code: customer, canal: "telefone" }),
    seed("service_orders/12345-01", {
      ...base,
      demanda: "12345",
      conclusao: {
        instante: "2026-12-01T10:00:00Z",
        aceite: "sem_aceite",
        arquivos_do_final: [fieldName],
      },
    }),
    seed("service_orders/12346-01", {
      ...base,
      demanda: "12346",
      portal_origin: "wms",
      stock_id: "institucional",
      pedido_wms: { order_id: "ord-inst" },
    }),
    seed("service_orders/12347-01", { ...base, demanda: "12347" }),
    seed("service_orders/12348-01", { ...base, demanda: "12348" }),
    seed("client_notifications/n1", {
      customer_code: customer,
      modelo: "os_concluida",
      entidade: "12345-01",
      created_at: new Date(),
    }),
    seed("client_notifications/n2", {
      customer_code: customer,
      modelo: "os_agendada",
      entidade: "12346-01",
      created_at: new Date(),
    }),
  ]);
});
after(() => deleteApp(app));
describe("frete e comprovante do pedido no portal", () => {
  it("mostra a cada profissional sua OS e as OS comuns, inclusive a ida antiga de STORE; a autorização vale no arquivo e no sino", async () => {
    for (const [uid, own, other, notif] of [
      ["loja", "12345-01", "12346-01", "n1"],
      ["eventos", "12346-01", "12345-01", "n2"],
    ]) {
      const result = await readPortalServices(db, acct(uid), customer);
      assert.deepEqual(
        result.services.map((s) => s.numero).sort(),
        [own, "12347-01"].sort(),
      );
      assert.equal(JSON.stringify(result).includes("privado"), false);
      assert.equal(
        (await readPortalServices(db, acct(uid), customer, own)).services
          .length,
        1,
      );
      await assert.rejects(
        readPortalServices(db, acct(uid), customer, other),
        denied,
      );
      const { notifications } = await readPortalNotificationsFor(
        db,
        acct(uid),
        customer,
      );
      assert.deepEqual(
        notifications.map((n: any) => n.id),
        [notif],
      );
    }
    await readPortalServices(db, acct("loja"), customer, "12345-01", path);
    await assert.rejects(
      readPortalServices(db, acct("eventos"), customer, "12345-01", path),
      denied,
    );
    await assert.rejects(
      readPortalServices(
        db,
        acct("loja"),
        customer,
        "12345-01",
        "os/12345-01/fotos/ft_abcdef0123456789.jpg",
      ),
      denied,
    );
  });
  it("publica somente o valor contratual aprovado e cruza cliente, estoque e pedido em cada consulta", async () => {
    const expected = {
      mode: "carrier",
      status: "pending",
      carrier: "Entrega DEMO",
      tracking_code: "DEMO-1",
    };
    const read = () =>
      readPortalOrderFreight(db, acct("loja"), customer, "store", "req-store");
    assert.deepEqual((await read()).freight, expected);
    assert.equal(
      (
        await readPortalOrderFreight(
          db,
          acct("eventos"),
          customer,
          "institucional",
          "req-inst",
        )
      ).freight?.mode,
      "dutelog",
    );
    await assert.rejects(
      readPortalOrderFreight(
        db,
        acct("eventos"),
        customer,
        "store",
        "req-store",
      ),
      denied,
    );
    await assert.rejects(
      readPortalOrderFreight(
        db,
        acct("loja"),
        customer,
        "institucional",
        "req-inst",
      ),
      denied,
    );
    const finance = db.doc("order_freight_finance/ord-store");
    await finance.update({ review_status: "approved" });
    assert.deepEqual((await read()).freight, {
      ...expected,
      customer_charge_cents: 1400,
    });
    await finance.update({ billing_basis: "no_charge" });
    assert.deepEqual((await read()).freight, expected);
    await finance.update({
      billing_basis: "separate",
      stock_id: "institucional",
    });
    assert.deepEqual((await read()).freight, expected);
    await finance.update({ stock_id: "store", review_status: "pending" });
  });
  it("o cliente só com operação consulta serviços comuns", async () => {
    const access = db.doc("client_access/DEMO");
    await access.update({ modules: ["operacao"] });
    try {
      assert.deepEqual(
        (await readPortalServices(db, acct("loja"), customer)).services.map(
          (s) => s.numero,
        ),
        ["12347-01"],
      );
      await assert.rejects(
        readPortalServices(db, acct("loja"), customer, "12345-01"),
        denied,
      );
    } finally {
      await access.update({ modules: ["operacao", "wms"] });
    }
  });
});
