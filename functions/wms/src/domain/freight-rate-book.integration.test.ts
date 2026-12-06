import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import {
  listFreightRatesFor,
  saveFreightRatesFor,
  type FreightRate,
} from "./freight-rate-book.js";
import { quoteOrderFreight } from "./freight-rates.js";
import { wmsFreightCoverage } from "../api/shared/freight-supply.js";

if (!process.env.FIRESTORE_EMULATOR_HOST)
  throw new Error("Execute no emulador do Firestore.");
const app = initializeApp(
  { projectId: "demo-frete-tarifas" },
  "freight-rate-book",
);
const db = getFirestore(app);
after(async () => {
  await deleteApp(app);
});
const actor = { role: "comercial", uid: "demo_comercial" };
const rule: FreightRate = {
  id: "volume",
  stock_id: "store",
  name: "Volume MG",
  basis: "volume_m3",
  purpose: "online",
  destination_state: "MG",
  postal_from: null,
  postal_to: null,
  valid_from: "2026-01-01",
  valid_until: null,
  bands: [{ up_to: null, flat_cents: 900, unit_cents: 2200 }],
};
const cust = "DEMO-TESTE-TARIFA-" + randomUUID();
test("cadastro pelo comercial, controle de versão, releitura pelo financeiro e aplicação isolada na conta", async (t) => {
  const ref = db.collection("freight_rate_books").doc(cust);
  t.after(async () => {
    await db
      .batch()
      .delete(ref.collection("versions").doc("1"))
      .delete(ref)
      .commit();
  });
  const input = { customer_code: cust, rates: [rule], expected_version: 0 };
  await assert.rejects(
    saveFreightRatesFor(db, { uid: "operador", role: "wms" }, input),
    { code: "permission-denied" },
  );
  const before = await listFreightRatesFor(db, actor, { customer_code: cust });
  assert.equal(before.version, 0);
  assert.deepEqual(
    before.stocks.map((x) => x.stock_id),
    ["store"],
  );
  await assert.rejects(
    saveFreightRatesFor(db, actor, {
      ...input,
      rates: [{ ...rule, stock_id: "alheio" }],
    }),
    { code: "invalid-argument" },
  );
  const saved = await saveFreightRatesFor(db, actor, input);
  assert.equal(saved.version, 1);
  assert.deepEqual(await saveFreightRatesFor(db, actor, input), saved);
  await assert.rejects(
    saveFreightRatesFor(db, actor, { ...input, rates: [] }),
    { code: "aborted" },
  );
  const other = cust + "-B";
  assert.deepEqual(
    (
      await listFreightRatesFor(
        db,
        { uid: "fin", role: "financeiro" },
        { customer_code: other },
      )
    ).rates,
    [],
  );
  const quote = (customer_code: string) =>
    db.runTransaction((tx) =>
      quoteOrderFreight(
        tx,
        db,
        "pedido",
        {
          customer_code,
          stock_id: "store",
          destination_state: "MG",
          channel: "online",
          created_at: "2026-05-20",
        },
        undefined,
        [{ volume_m3: 0.125 }, { volume_m3: 0.375 }],
        {},
        undefined,
        false,
      ),
    );
  assert.equal((await quote(cust)).amount_cents, 2000);
  assert.equal((await quote(other)).status, "missing_rate");
  assert.equal((await ref.collection("versions").get()).size, 1);
});
test("abastecimento puxa a tarifa do próprio cliente e da rota sem multiplicar por volumes", async (t) => {
  const code = cust + "-ABAST";
  const price = db.collection("billing_price_list").doc(cust + "-fixa");
  t.after(async () => {
    await price.delete();
  });
  await price.set({
    customer_code: code,
    auto_source: "abastecimento_sp",
    valor_unit: 67.89,
    ativo: true,
    item: "Demo SP",
  });
  const order = {
    customer_code: code,
    order_purpose: "store_replenishment",
    destination_state: "SP",
    created_at: "2026-04-01",
  };
  const quote = await db.runTransaction((tx) =>
    quoteOrderFreight(
      tx,
      db,
      "abast",
      order,
      undefined,
      [{ weight_kg: 6 }, { weight_kg: 14 }],
      {},
    ),
  );
  assert.equal(quote.source, "wms_supply");
  assert.equal(quote.amount_cents, 6789);
  assert.equal(quote.quantity, 1);
});

test("cotação e cobertura respeitam o corte das rotas e a fatura já emitida", async (t) => {
  const code = cust + "-VIGENCIA";
  const route = "abastecimento_sp";
  const price = db.collection("billing_price_list").doc(code + "-preco");
  const cfg = db.collection("billing_config").doc("customer_" + code);
  const period = db.collection("billing_periods").doc(code + "__2026-03");
  const oldMonth = "2026-03-25", newMonth = "2026-04-01";
  const order = (date: string) => ({ customer_code: code, order_purpose: "store_replenishment", destination_state: "SP", created_at: date });
  const quote = (date: string, weight: number, forceCoverage?: boolean) => db.runTransaction(tx =>
    quoteOrderFreight(tx, db, "abast", order(date), undefined, [{ weight_kg: weight }], {}, code, forceCoverage));
  const coverage = (date: string) => db.runTransaction(tx => wmsFreightCoverage(tx, db, "abast", order(date), undefined, code));
  const activation = {
    effective_month: "2026-04", previous_policy: null, inherited_sources: ["ad_valorem"],
    lines: [{document_id: price.id, source: route, auto_source: null, unidade: "Viagem"}],
  };
  t.after(() => db.batch().delete(price).delete(cfg).delete(period).commit().then(() => {}));
  await db.batch().set(price, {customer_code: code, id: 207, auto_source: route, valor_unit: 14.07, ativo: true})
    .set(cfg, {customer_code: code, operational_policy: {sources: [route, "ad_valorem"], max_supply_weight_kg: 80}, supply_activation: activation}).commit();
  assert.equal(await coverage(oldMonth), null);
  assert.equal((await quote(oldMonth, 4, true)).status, "missing_rate");
  assert.equal(await coverage(newMonth), "wms_supply");
  assert.equal((await quote(newMonth, 4)).amount_cents, 1407);
  assert.equal((await quote(newMonth, 81)).status, "missing_rate");
  // A linha antiga já automática tem seu próprio limite e passa pelo caminho que consulta sem customer_code.
  await cfg.update({
    "supply_activation.previous_policy": {sources: [route], max_supply_weight_kg: 2},
    "supply_activation.inherited_sources": [],
    "supply_activation.lines": [{...activation.lines[0], auto_source:route}],
  });
  await price.update({auto_source: "abastecimento_rj"});
  assert.equal(await coverage(oldMonth), "wms_supply");
  assert.equal((await quote(oldMonth, 1)).amount_cents, 1407);
  assert.equal((await quote(oldMonth, 3)).status, "missing_rate");
  await period.set({customer_code:code, status:"emitido", invoice_snapshot: {linhas:[{auto_source:route, qtde:1, valor_unit:3.17}]}});
  assert.equal((await quote(oldMonth, 10)).amount_cents, 317);
  await period.update({"invoice_snapshot.linhas":[]});
  assert.equal(await coverage(oldMonth), null);
});
