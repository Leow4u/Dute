import assert from "node:assert/strict";
import { before, beforeEach, describe, it, after } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import {
  Timestamp,
  getFirestore,
  type DocumentData,
  type Firestore,
} from "firebase-admin/firestore";
import { readBillingOperationalSources } from "./billing-operational-sources.js";
import {
  getOrderFreightFor,
  listOrderFreightsFor,
  saveOrderFreightFor,
  assertFreightCancellationOpen,
} from "./order-freight.js";

const projectId = "demo-order-freight",
  customer = "Distribuidora de Exemplo",
  id = "pedido-1",
  when = "2026-03-08T12:00:00Z";
const wms = { uid: "expedicao", role: "wms" },
  fin = { uid: "financeiro", role: "financeiro" },
  owner = { uid: "coord", role: "owner" };
let db: Firestore, app: ReturnType<typeof initializeApp>;
before(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw Error("Emulador obrigatório.");
  app = initializeApp({ projectId }, "frete-por-pedido");
  db = getFirestore(app);
});
beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST!;
  await fetch(
    `http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  await db.doc("orders/" + id).set({
    customer_code: customer,
    order_number: "DEM-1",
    source: "online",
    status: "EM_EXPEDICAO",
    created_at: when,
    destination_state: "SP",
  });
});
after(async () => {
  await deleteApp(app);
});
const ref = () => db.doc("orders/" + id);
const get = (actor = wms) => getOrderFreightFor(db, actor, { order_id: id });
const save = (v: number, body: DocumentData, actor = wms, key = "save-" + v) =>
  saveOrderFreightFor(db, actor, {
    order_id: id,
    expected_version: v,
    idempotency_key: key,
    ...body,
  });
const op = {
  mode: "carrier",
  carrier: "Transportadora Modelo",
  tracking_code: "DEMO-99",
};
const amounts = {
  billing_basis: "separate",
  quoted_cost_cents: 732,
  actual_cost_cents: 650,
  customer_charge_cents: 935,
};
const code = (c: string) => (e: unknown) => (e as { code: string }).code === c;

describe("frete único do pedido e revisão", () => {
  it("separa a identificação e o rastreio dos custos privativos e da permissão de aprovação", async () => {
    await db
      .doc("shipments/ship_" + id)
      .set({ order_id: id, customer_code: customer, package_count: 2 });
    const initial = await get();
    assert.equal(initial.finance, null);
    assert.equal(initial.freight.stock_name, "Estoque principal");
    assert.equal(initial.freight.package_count, 2);
    const first = await save(0, { operation: op });
    assert.deepEqual(await save(0, { operation: op }), first);
    await assert.rejects(
      save(0, { operation: { ...op, tracking_code: "OUTRO" } }),
      code("already-exists"),
    );
    await assert.rejects(
      save(0, { operation: op }, wms, "other-key"),
      code("failed-precondition"),
    );
    for (const role of ["cliente", "campo", "comercial", "suporte"])
      await assert.rejects(get({ uid: "u", role }), code("permission-denied"));
    await assert.rejects(
      save(1, { finance: amounts }),
      code("permission-denied"),
    );
    await assert.rejects(
      save(1, { operation: op }, fin),
      code("permission-denied"),
    );
    await save(1, { finance: amounts }, fin);
    const approved = await save(2, { review: "approve" }, fin);
    assert.equal(approved.finance?.customer_charge_cents, 935);
    assert.equal(approved.finance?.review_status, "approved");
    const p = (await db.doc("order_freight_finance/" + id).get()).data()!;
    assert.equal(p.reviewed_by, fin.uid);
    assert.equal(p.billing_competencia, "2026-03");
    assert.equal(p.coverage_checked, true);
    for (const row of [
      (await ref().get()).data(),
      (await db.doc("shipments/ship_" + id).get()).data(),
      (await get()).freight,
    ]) {
      assert.ok(!JSON.stringify(row).includes("cost_cents"));
      assert.ok(!JSON.stringify(row).includes("customer_charge"));
    }
  });
  it("confere a versão ao salvar duas edições simultâneas e mantém o documento legado da solicitação", async () => {
    await ref().update({
      customer_request_id: "antiga",
      stock_name: "Materiais",
    });
    const unresolved = await get(fin);
    assert.equal(unresolved.finance?.locked, true);
    await db
      .doc("customer_requests/antiga")
      .set({ customer_code: customer, stock_id: "store", order_id: id });
    const results = await Promise.allSettled(
      ["a", "b"].map((k) =>
        save(0, { operation: { ...op, tracking_code: k } }, wms, k),
      ),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await get()).freight.stock_name, "Materiais");
    await db
      .doc("customer_requests/antiga")
      .update({ customer_code: "Cliente B" });
    assert.equal((await get(fin)).finance?.locked, true);
    await assert.rejects(
      save(1, { finance: amounts }, fin),
      code("failed-precondition"),
    );
  });
  it("usa medidas das caixas, completa ausências, recota no aceite e conserva a origem confirmada", async () => {
    const book = db.doc("freight_rate_books/" + customer);
    const tariff = {
      id: "modelo",
      name: "Frete de ensaio",
      purpose: "all",
      destination_state: null,
      stock_id: null,
      postal_from: null,
      postal_to: null,
      valid_from: "2026-01-01",
      valid_until: null,
      basis: "weight_kg",
      bands: [{ up_to: null, flat_cents: 200, unit_cents: 150 }],
    };
    await book.set({ customer_code: customer, version: 3, rates: [tariff] });
    assert.equal((await get(fin)).finance?.quote?.status, "missing_measure");
    await save(0, { measurements: { weight_kg: 2.5 } });
    assert.equal((await get(fin)).finance?.quote?.amount_cents, 575);
    await db.doc("packages/P-1").set({
      order_id: id,
      customer_code: customer,
      stock_id: "store",
      weight_kg: 3,
    });
    const calc = await get(fin);
    assert.equal(calc.freight.measurements.weight_kg, 3);
    assert.equal(calc.freight.manual_measurements.weight_kg, 2.5);
    assert.equal(calc.freight.package_measurements.weight_kg, 3);
    assert.equal(calc.finance?.quote?.amount_cents, 650);
    await assert.rejects(
      save(1, { measurements: { weight_kg: 5 } }),
      code("failed-precondition"),
    );
    const accepted = { rate_id: "modelo", table_version: 3, amount_cents: 650 };
    await save(
      1,
      {
        finance: {
          ...amounts,
          customer_charge_cents: 650,
          accepted_quote: accepted,
        },
      },
      fin,
    );
    await book.update({ version: 4 });
    await assert.rejects(
      save(2, { review: "approve" }, fin),
      code("failed-precondition"),
    );
    const corrected = { ...accepted, table_version: 4 };
    await save(
      2,
      {
        finance: {
          ...amounts,
          customer_charge_cents: 650,
          accepted_quote: corrected,
        },
      },
      fin,
    );
    assert.equal(
      (await save(3, { review: "approve" }, fin)).finance?.accepted_quote
        .source,
      "table",
    );
    await db
      .doc("order_freight_finance/" + id)
      .update({ wms_invoice_id: "fatura-demo" });
    assert.equal((await get(wms)).freight.measurements_locked, true);
    await assert.rejects(
      save(4, { measurements: { length_cm: 15 } }),
      code("failed-precondition"),
    );
    await assert.rejects(
      db.runTransaction((tx) =>
        assertFreightCancellationOpen(tx, db, id, { customer_code: customer }),
      ),
      code("failed-precondition"),
    );
  });
  it("o abastecimento faturável no WMS não admite taxa separada e uma decisão separada prévia preserva sua única origem", async () => {
    await ref().update({ source: "wms", order_purpose: "store_replenishment" });
    const rate = db.doc("billing_price_list/ficticio");
    const config = {
      customer_code: customer,
      auto_source: "abastecimento_sp",
      ativo: true,
      valor_unit: 9.39,
      item: "Reposição teste",
    };
    await rate.set(config);
    assert.equal((await get(fin)).finance?.covered_by_wms, true);
    await assert.rejects(
      save(0, { finance: amounts }, fin),
      code("failed-precondition"),
    );
    await rate.delete();
    await save(0, { finance: amounts }, fin);
    await save(1, { review: "approve" }, fin);
    await rate.set(config);
    assert.equal((await get(fin)).finance?.covered_by_wms, false);
    const closed = await readBillingOperationalSources(
      db,
      undefined,
      customer,
      "2026-03",
      ["abastecimento_sp"],
    );
    assert.equal(closed.metrics.abastecimento_sp, 0);
    await db.doc("billing_periods/Distribuidora_de_Exemplo__2026-03").set({
      customer_code: customer,
      review_snapshot: {
        evidence: {
          abastecimento_sp: {
            references: [{ id, stock_id: "store", quantity: 1 }],
          },
        },
      },
    });
    assert.equal((await get(fin)).finance?.covered_by_wms, true);
  });
  it("UF fora de SP e RJ fica fora da tarifa da armazenagem; endereço sem UF fica pendente e o legado inequívoco continua válido", async () => {
    const sources = ["abastecimento_sp","abastecimento_rj"];
    for (const source of sources) await db.doc("billing_price_list/" + source).set({
      customer_code: customer, auto_source: source, item: source, ativo: true, valor_unit: 1,
    });
    const read = () => readBillingOperationalSources(db, undefined, customer, "2026-03", sources);
    const order = ref();
    await order.update({ source:"wms", order_purpose:"store_replenishment", destination_state:"AM", destination:"Rua São Paulo, 4" });
    assert.equal((await get(fin)).finance?.covered_by_wms, false);
    const outside = await read();
    for (const route of sources) {
      assert.equal(outside.metrics[route], 0);
      assert.equal(outside.evidence[route].unresolved_count, 0);
    }
    await order.update({ destination_state:null });
    assert.equal((await get(fin)).finance?.quote?.status, "missing_destination");
    const pending = await read();
    for (const route of sources) {
      assert.equal(pending.metrics[route], undefined);
      assert.equal(pending.evidence[route].unresolved_count, 1);
    }
    await order.update({ "entrega.uf":"MG" });
    assert.equal((await get(fin)).finance?.covered_by_wms, false);
    assert.equal((await read()).evidence.abastecimento_sp.unresolved_count, 0);
    await order.update({ "entrega.uf":null, destination:"Rua São Paulo, 4, Manaus/AM" });
    assert.equal((await get(fin)).finance?.covered_by_wms, false);
    await order.update({ destination:"Loja de São Paulo", order_purpose:null, canal:"Abastecimento" });
    assert.equal((await get(fin)).finance?.covered_by_wms, true);
    assert.equal((await read()).metrics.abastecimento_sp, 1);
    await order.update({ destination:"Rua São Paulo, 4", order_purpose:"online_sale", destination_state:"SP" });
    assert.equal((await get(fin)).finance?.covered_by_wms, false);
    await order.update({ order_purpose:"other_delivery" });
    assert.equal((await get(fin)).finance?.covered_by_wms, false);
    assert.equal((await read()).metrics.abastecimento_sp, 0);
  });

  it("exclui o frete já faturado pela OS, sinaliza a tarifa incerta e libera após estorno registrado", async () => {
    const number = "10630",
      invoice = db.doc("faturas/teste-frete"),
      revision = db.doc("quotes/10630/revisoes/1");
    await ref().update({
      source: "wms",
      order_purpose: "store_replenishment",
      entrega: { demanda: number },
    });
    await db.doc("demands/" + number).set({
      customer_code: customer,
      pedido_wms: { order_id: id },
      faturamento: { fatura_id: invoice.id },
      etapa: "faturada",
    });
    await invoice.set({
      customer_code: customer,
      status: "emitida",
      demandas: [{ numero: number, rv: 1, valor_cents: 317 }],
    });
    await revision.set({
      customer_code: customer,
      total_cents: 317,
      linhas: [{ item: "Transporte do pedido", total_cents: 317 }],
    });
    const read = () =>
      readBillingOperationalSources(db, undefined, customer, "2026-03", [
        "abastecimento_sp",
      ]);
    assert.equal((await read()).metrics.abastecimento_sp, 0);
    await revision.update({ linhas: [] });
    const unknown = await read();
    assert.equal(unknown.evidence.abastecimento_sp.status, "unavailable");
    assert.equal(unknown.metrics.abastecimento_sp, undefined);
    await invoice.update({ status: "cancelada" });
    assert.equal((await read()).metrics.abastecimento_sp, 1);
  });
  it("congela valores aprovados para medição em aprovação e NF sem impedir demais leituras", async () => {
    await ref().update({ entrega: { modo: "dutelog", demanda: "10051" } });
    await db.doc("demands/10051").set({
      customer_code: customer,
      pedido_wms: { order_id: id },
      medicao_id: "medicao1",
    });
    await db
      .doc("medicoes/medicao1")
      .set({ customer_code: customer, status: "enviada" });
    const locked = await get(fin);
    assert.ok(locked.finance?.locked);
    assert.match(locked.finance?.locked_reason ?? "", /medição/);
    await assert.rejects(
      save(0, { finance: amounts }, fin),
      code("failed-precondition"),
    );
    await db.doc("medicoes/medicao1").update({ status: "rascunho" });
    assert.equal((await get(fin)).finance?.locked, false);
    await db
      .doc("demands/10051")
      .update({ emissao_nf: { id: "nota-exemplo" } });
    await assert.rejects(
      save(0, { finance: amounts }, fin),
      code("failed-precondition"),
    );
    const order = (await ref().get()).data()!;
    await assert.rejects(
      db.runTransaction((tx) =>
        assertFreightCancellationOpen(tx, db, id, order),
      ),
      code("failed-precondition"),
    );
    await ref().update({ status: "CANCELADO" });
    await assert.rejects(
      save(0, { operation: op }, owner),
      code("failed-precondition"),
    );
  });
  it("lista a tarifa automática do pedido sem edição e continua o cursor se o registro anterior for removido", async () => {
    const rate = {
      id: "peso-demo",
      name: "Peso de demonstração",
      purpose: "all",
      destination_state: null,
      stock_id: null,
      postal_from: null,
      postal_to: null,
      valid_from: "2026-01-01",
      valid_until: null,
      basis: "weight_kg",
      bands: [{ up_to: null, flat_cents: 100, unit_cents: 25 }],
    };
    await db
      .doc("freight_rate_books/" + customer)
      .set({ customer_code: customer, version: 1, rates: [rate] });
    await db
      .doc("packages/volume")
      .set({ customer_code: customer, order_id: id, weight_kg: 4 });
    const stamp = new Timestamp(Math.floor(Date.parse(when) / 1000), 117000);
    for (const key of ["stamp-a", "stamp-b"])
      await db
        .doc("orders/" + key)
        .set({ customer_code: customer, created_at: stamp });
    const options = {
      customer_code: customer,
      competencia: "2026-03",
      limit: 1,
    };
    const first = await listOrderFreightsFor(db, fin, options);
    assert.deepEqual(
      first.items.map((row) => row.freight.order_id),
      ["stamp-b"],
    );
    const legacy = JSON.parse(
      Buffer.from(first.next_cursor!, "base64url").toString("utf8"),
    );
    delete legacy.position;
    assert.equal(
      (
        await listOrderFreightsFor(db, fin, {
          ...options,
          cursor: Buffer.from(JSON.stringify(legacy)).toString("base64url"),
        })
      ).items[0].freight.order_id,
      "stamp-a",
    );
    await db.doc("orders/stamp-b").delete();
    const next = await listOrderFreightsFor(db, fin, {
      ...options,
      cursor: first.next_cursor,
    });
    assert.equal(next.items[0].freight.order_id, "stamp-a");
    const last = await listOrderFreightsFor(db, fin, {
      ...options,
      cursor: next.next_cursor,
    });
    assert.equal(last.items[0].freight.order_id, id);
    assert.equal(last.items[0].freight.version, 0);
    assert.deepEqual(
      last.items[0].finance?.quote,
      (await get(fin)).finance?.quote,
    );
    assert.equal(last.items[0].finance?.quote?.amount_cents, 200);
    assert.equal(
      (await db.doc("order_freight_finance/" + id).get()).exists,
      false,
    );
  });
  it("pagina registros de dois formatos e da data legada sem repetir ou misturar períodos e clientes", async () => {
    await Promise.all(
      Object.entries({
        stamp: {
          created_at: Timestamp.fromDate(new Date("2026-04-01T01:00:00Z")),
        },
        legacy: { data_solic: "2026-03-20" },
        outside: {
          created_at: "2026-04-01T09:00:00Z",
          data_solic: "2026-03-01",
        },
        double: { created_at: "2026-03-02", data_solic: "2026-03-10" },
        foreign: { created_at: when, customer_code: "Cliente B" },
      }).map(([id, row]) =>
        db.doc("orders/" + id).set({ customer_code: customer, ...row }),
      ),
    );
    const q = { customer_code: customer, competencia: "2026-03", limit: 1 };
    let cursor: string | null = null;
    const collected: string[] = [];
    do {
      const page = await listOrderFreightsFor(db, wms, { ...q, cursor });
      collected.push(...page.items.map((x) => x.freight.order_id));
      cursor = page.next_cursor;
      if (cursor)
        await assert.rejects(
          listOrderFreightsFor(db, wms, {
            ...q,
            cursor,
            competencia: "2026-04",
          }),
          code("invalid-argument"),
        );
    } while (cursor);
    assert.deepEqual(
      collected.sort(),
      ["double", "legacy", id, "stamp"].sort(),
    );
  });
});
