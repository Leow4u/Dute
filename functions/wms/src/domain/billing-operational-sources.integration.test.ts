import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import {
  getFirestore,
  Timestamp,
  type Firestore,
} from "firebase-admin/firestore";
import type { BillingGroup, BillingReviewLine, BillingSourceEvidence } from "../billing.js";
import { readBillingMovements } from "./billing-movements.js";
import { customerBillingConfigId } from "./billing-customer-policy.js";
import { billingDocumentId } from "./billing-scope.js";

const P = "2026-10",
  customer = "Clientes de Exemplo",
  month = "2026-10-20T12:00:00Z";
const sources = [
  "ad_valorem",
  "mov_entrada_pecas",
  "inventario_pecas",
  "abastecimento_sp",
  "abastecimento_rj",
];
let db: Firestore;
let wms: typeof import("../index.js");
const snapshot = () =>
  db
    .collection("billing_operational_snapshots")
    .doc(billingDocumentId(customer, P));
async function preview(competencia = P) {
  const data = await wms.getBillingPreview.run({
    auth: { uid: "qa-finance", token: {} },
    rawRequest: {},
    data: { customer_code: customer, competencia },
  } as never);
  return data as {
    grupos: BillingGroup[];
    review_items: BillingReviewLine[];
    total_cents: number;
    ad_valorem_rate: number;
    status: string;
    evidence: Record<string, BillingSourceEvidence>;
  };
}
const totals = (p: Awaited<ReturnType<typeof preview>>) =>
  Object.fromEntries(
    p.grupos.flatMap((g) => g.itens.map((i) => [String(i.auto_source), i.qtde])),
  );
const add = (ref: string, row: Record<string, unknown>) =>
  db.doc(ref).set({ customer_code: customer, stock_id: "store", ...row });
const supply = {
  order_purpose: "store_replenishment",
  type: "retirada",
  created_at: Timestamp.fromDate(new Date(month)),
  status: "open",
};
const count = {
  status: "completed",
  mode: "cycle",
  source: "functions_cycle_count",
  sku_code: "SKU",
  location_id: "A-01",
  occurred_at: month,
};
before(async () => {
  assert.match(
    process.env.FIRESTORE_EMULATOR_HOST ?? "",
    /^(localhost|127\.0\.0\.1|\[::1\]):\d+$/,
  );
  wms = await import("../index.js");
  db = getFirestore();
});
beforeEach(async () => {
  const project = process.env.GCLOUD_PROJECT || "demo-dute-operations";
  assert.match(project, /^demo-/);
  const deleted = await fetch(
    "http://" +
      process.env.FIRESTORE_EMULATOR_HOST +
      "/emulator/v1/projects/" +
      project +
      "/databases/(default)/documents",
    { method: "DELETE" },
  );
  assert.ok(deleted.ok);
  await Promise.all([
    db.doc("users/qa-finance").set({ role: "financeiro" }),
    db
      .collection("billing_config")
      .doc(customerBillingConfigId(customer))
      .set({
        customer_code: customer,
        ad_valorem_rate: 0.0173,
        operational_policy: { sources, insured_stock_ids: ["store"], max_supply_weight_kg: 80 },
      }),
    ...sources.map((s, i) =>
      add("billing_price_list/item" + i, {
        id: i + 1,
        auto_source: s,
        item: s,
        grupo: "Tarifas",
        valor_unit: 1,
        ativo: true,
      }),
    ),
  ]);
});
describe("Apuração das regras operacionais do cliente", () => {
  it("seleciona a competência pelas duas datas históricas e verifica atividade posterior só no estoque segurado", async () => {
    const scope = db.collection("movements").where("customer_code", "==", customer);
    await Promise.all([
      add("movements/local", { data: "2026-10" }),
      add("movements/timestamp", { occurred_at: Timestamp.fromDate(new Date("2026-11-01T02:59:59Z")) }),
      add("movements/offset", { data: "2026-09-30T18:10:00-10:00" }),
      add("movements/duplicado", { data: month, occurred_at: month }),
      add("movements/legado-com-espaco", { data: "  " + month }),
      add("movements/legado-textual", { data: "Oct 15, 2026 12:00:00Z" }),
      add("movements/fim", { data: month, occurred_at: "2026-11-01T03:00:00Z", stock_id: "outro" }),
      add("movements/datas-divergentes", { data: "2026-12-15", occurred_at: "2026-09-30" }),
      add("movements/fora", { data: "2024-01-02" }),
      add("movements/registro-de-outro", { data: "2027-01-01", customer_code: "outro" }),
      add("movements/guarda", { data: month, billable: false }),
    ]);
    // Mais que a leitura curta: exercita os índices, inclusive texto não ISO.
    const history = db.batch();
    for (let i = 0; i < 40; i++) history.set(db.doc("movements/h" + i), { customer_code: customer, data: "2023-05-02" });
    await history.commit();
    const first = await db.runTransaction(tx => readBillingMovements(scope, tx, P, true, ["store"]));
    assert.deepEqual(first.movements.map(m => m.id), ["duplicado", "legado-com-espaco", "legado-textual", "local", "offset", "timestamp"]);
    assert.equal(first.laterActivity, false);
    assert.equal((await readBillingMovements(scope, undefined, P, true, ["outro"])).laterActivity, true);
    await add("movements/futuro", { data: "Jan 1, 2027 12:00:00Z", billable: false });
    assert.equal((await readBillingMovements(scope, undefined, P, true, ["store"])).laterActivity, true);
  });
  it("preserva a prévia do cliente que continua com a medição anterior de entradas", async () => {
    await Promise.all([
      add("movements/legado", { source: "wms_receiving", qtde: 12, occurred_at: month }),
      add("movements/legado-estornado", { source: "wms_receiving", qtde: 5, occurred_at: month, reversed_at: month }),
      add("billing_price_list/movimentos", { id: 27, item: "Movimentos", grupo: "Serviços",
        auto_source: "mov_count", valor_unit: 1, ativo: true }),
    ]);
    const current = totals(await preview());
    assert.equal(current.mov_entrada_pecas, 17);
    assert.equal(current.mov_count, 2);
    await db.doc("movements/legado").update({qtde: 15});
    assert.equal(totals(await preview()).mov_entrada_pecas, 20);
  });
  it("apura caixas e peças da mesma chegada, uma vez, por competência e cliente", async () => {
    const source = "recebimento_caixas", received = Timestamp.fromDate(new Date("2026-11-01T02:30:00Z"));
    const receipt = {
      source: "wms_unplanned_receipt", status: "received", created_at: month, received_at: received,
      stock_id: "institucional", invoice_number: "NF-TESTE", receipt_number: "REC-1",
      conference_mode: "per_box", box_count: 2, box_codes: ["CX-1", "CX-2"],
    };
    const incoming = { source: "wms_receiving", stock_id: receipt.stock_id, occurred_at: received,
      receipt_id: "avulso", receipt_number: receipt.receipt_number };
    await Promise.all([
      db.collection("billing_config").doc(customerBillingConfigId(customer)).update({
        "operational_policy.sources": [...sources, source],
      }),
      add("billing_price_list/caixas", { id: 26, item: "Caixas de chegada", grupo: "Tarifas",
        auto_source: source, valor_unit: 8.5, ativo: true }),
      db.doc("billing_price_list/item1").update({ valor_unit: 0.3 }),
      add("inbound_receipts/avulso", receipt),
      add("movements/linha-a", { ...incoming, qtde: 12 }),
      add("movements/linha-b", { ...incoming, qtde: 8 }),
      add("movements/linha-estornada", { ...incoming, qtde: 25, reversed_at: month }),
      add("movements/transferencia", { ...incoming, source: "local_replenishment", qtde: 200 }),
      add("movements/guarda", { ...incoming, source: "wms_putaway", qtde: 20 }),
      add("inbound_receipts/aviso", { ...receipt, stock_id: "store", source: "customer_request",
        receipt_number: "REC-2", conference_mode: "per_line", confirmed_box_count: 3 }),
      add("inbound_receipts/solto", { ...receipt, conference_mode: "per_line", confirmed_box_count: 0 }),
      add("inbound_receipts/cancelada", { ...receipt, status: "cancelled" }),
      add("inbound_receipts/estornada", { ...receipt, reversed_at: month }),
      add("inbound_receipts/nao-faturavel", { ...receipt, billable: false }),
      add("inbound_receipts/fora", { ...receipt, customer_code: "OUTRA EMPRESA" }),
      add("inbound_receipts/aberta", { ...receipt, status: "checking" }),
      add("inbound_receipts/transferencia", { ...receipt, source: "local_replenishment" }),
      add("inbound_receipts/outro-mes", { ...receipt, received_at: "2026-11-01T03:00:00Z" }),
    ]);
    const first = await preview();
    const lines = first.grupos.flatMap(group => group.itens);
    assert.equal(lines.find(row => row.auto_source === source)?.total_cents, 4250);
    assert.equal(lines.find(row => row.auto_source === "mov_entrada_pecas")?.total_cents, 600);
    assert.equal(first.total_cents, 4850);
    const evidence = first.evidence[source]!;
    assert.equal(evidence.status, "verified");
    assert.equal(evidence.record_count, 3);
    assert.deepEqual(evidence.references?.map(ref => [ref.id, ref.quantity]), [
      ["aviso", 3], ["avulso", 2], ["solto", 0],
    ]);
    assert.deepEqual(evidence.references?.find(ref => ref.id === "avulso"), {
      id: "avulso", quantity: 2, stock_id: "institucional", date: received.toDate().toISOString(),
      invoice_number: "NF-TESTE", receipt_number: "REC-1",
    });
    assert.deepEqual(first.evidence.mov_entrada_pecas!.references?.map(ref => ref.receipt_id), ["avulso", "avulso"]);
    assert.equal((await preview()).total_cents, first.total_cents);

    await Promise.all([
      db.doc("inbound_receipts/aviso").update({ confirmed_box_count: 1 }),
      add("inbound_receipts/somente-previsao", { ...receipt, conference_mode: "per_line", expected_boxes: 18, qty_received: 500 }),
      add("inbound_receipts/etiqueta-duplicada", { ...receipt, box_codes: ["CX-2","CX-2"] }),
      add("inbound_receipts/sem-data", { ...receipt, received_at: null }),
    ]);
    const corrected = await preview();
    assert.equal(corrected.evidence[source]!.status, "partial");
    assert.equal(corrected.evidence[source]!.unresolved_count, 3);
    assert.equal(totals(corrected)[source], 3);
    assert.equal(totals(corrected).mov_entrada_pecas, 20);
    await Promise.all(["avulso", "aviso", "solto"].map(id =>
      db.doc("inbound_receipts/" + id).update({ billable: false })));
    assert.equal((await preview()).evidence[source]!.status, "unavailable");
  });

  it("mede os serviços na competência local, preserva o escopo e conta o pedido uma vez desde sua entrada", async () => {
    await Promise.all([
      add("client_inventory/item", { sku_code: "SKU", qty_on_hand: 100 }),
      add("catalog_prices/item", { sku_code: "SKU", preco_unit: 10 }),
      add("client_inventory/outside", {
        stock_id: "institucional",
        sku_code: "OUTRO",
        qty_on_hand: 10,
        total_cost: 800,
      }),
      add("movements/in", {
        source: "wms_receiving",
        qtde: 1000,
        occurred_at: month,
      }),
      add("movements/count", {
        source: "functions_cycle_count",
        qtde: 80,
        occurred_at: month,
      }),
      add("movements/void", {
        source: "wms_receiving",
        billable: false,
        qtde: 300,
        occurred_at: month,
      }),
      add("cycle_counts/count", { ...count, counted_qty: 500 }),
      add("cycle_counts/later", {
        ...count,
        counted_qty: 600,
        occurred_at: "2026-10-21T17:00:00Z",
      }),
      add("count_rounds/outubro", { status: "closed", closed_at: month }),
      add("cycle_counts/round", {
        ...count,
        mode: "box",
        round_id: "outubro",
        box_code: "CX1",
        box_recount_id: "a",
        counted_qty: 300,
        occurred_at: "2026-09-28T12:00:00Z",
      }),
      add("events/round", {
        type: "inventory.box_recounted",
        occurred_at: "2026-09-28T12:00:00Z",
        payload: {
          round_id: "outubro",
          box_code: "CX1",
          box_recount_id: "a",
          counted_units: 300,
        },
      }),
      add("events/last", {
        type: "inventory.box_recounted",
        occurred_at: month,
        payload: {
          round_id: "outubro",
          box_code: "CX1",
          box_recount_id: "b",
          counted_units: 100,
        },
      }),
      add("cycle_counts/opening", {
        ...count,
        mode: "opening",
        counted_qty: 5000,
      }),
      add("customer_requests/sem-expedir", {
        ...supply,
        destination: "Loja Aurora SP",
      }),
      add("customer_requests/legado", {
        ...supply,
        order_purpose: null,
        title: "Reposição",
        destination: "Loja Aurora RJ",
        description: "Pedido montado no estoque para Loja Aurora RJ | observação",
        created_at: "2026-11-01T02:30:00Z",
      }),
      add("orders/operacional", {
        customer_request_id: "legado",
        status: "PENDENTE",
        created_at: "2026-11-05T12:00:00Z",
      }),
      add("packages/rj", { order_id: "operacional", weight_kg: 8 }),
      add("customer_requests/cancelado", {
        ...supply,
        destination: "SP",
        status: "cancelled",
      }),
      add("customer_requests/negado", {
        ...supply,
        destination: "SP",
        status: "rejected",
      }),
      add("orders/online", {
        order_purpose: "store_replenishment",
        canal: "E-commerce",
        destination: "RJ",
        created_at: month,
      }),
      add("orders/qualquer", { destination: "SP", created_at: month }),
      add("customer_requests/de-fora", {
        ...supply,
        destination: "SP",
        customer_code: "outro",
      }),
      add("orders/pedido-antigo", {
        canal: "Abastecimento",
        destino: "Loja Aurora SP",
        data_solic: "2026-10-01",
      }),
      add("customer_requests/outubro-em-utc", {
        ...supply,
        destination: "RJ",
        created_at: "2026-10-01T01:59:00Z",
      }),
    ]);
    const result = await preview();
    assert.deepEqual(totals(result), {
      ad_valorem: 1000,
      mov_entrada_pecas: 1000,
      inventario_pecas: 700,
      abastecimento_sp: 2,
      abastecimento_rj: 1,
    });
    assert.equal(result.evidence.abastecimento_sp!.status, "verified");
    assert.deepEqual(
      result.evidence.abastecimento_sp!.references?.map((x) => x.id),
      ["pedido-antigo", "sem-expedir"],
    );
    await add("customer_requests/atrasado", { ...supply, destination: "SP" });
    assert.equal(totals(await preview()).abastecimento_sp, 3);
    await db
      .doc("customer_requests/sem-expedir")
      .update({ status: "cancelled" });
    await db.doc("cycle_counts/later").update({ counted_qty: 550 });
    const corrected = totals(await preview());
    assert.equal(corrected.abastecimento_sp, 2);
    assert.equal(corrected.inventario_pecas, 650);
    await db
      .doc("customer_requests/legado")
      .update({
        destination: "Loja Aurora SP/RJ",
        description: "Pedido montado no estoque para Loja Aurora SP/RJ",
      });
    const ambiguous = await preview();
    assert.equal(totals(ambiguous).abastecimento_rj, 0);
    assert.equal(
      ambiguous.evidence.abastecimento_rj!.status,
      "unavailable",
    );
    assert.equal(
      ambiguous.evidence.ad_valorem!.references?.[0]?.quantity,
      1000,
    );
  });
  it("distingue ausência de ocorrência, base incompleta, pedidos sem rota e peso excedente", async () => {
    await Promise.all([
      add("customer_requests/ambiguo", { ...supply, destination: "Loja Aurora SP/RJ" }),
      add("customer_requests/grande", { ...supply, destination: "Loja Aurora SP" }),
      add("orders/ordem", { customer_request_id: "grande", created_at: month }),
      add("packages/p1", { order_id: "ordem", weight_kg: 81 }),
      add("movements/faltou-qty", {
        source: "wms_receiving",
        occurred_at: month,
      }),
      add("client_inventory/sem-custo", { sku_code: "SKU", qty_on_hand: 20 }),
    ]);
    const { evidence } = await preview();
    assert.equal(evidence.inventario_pecas!.status, "verified");
    assert.equal(evidence.inventario_pecas!.record_count, 0);
    assert.equal(evidence.abastecimento_sp!.unresolved_count, 2);
    assert.equal(evidence.abastecimento_rj!.unresolved_count, 1);
    assert.equal(evidence.mov_entrada_pecas!.status, "unavailable");
    assert.equal(evidence.ad_valorem!.status, "unavailable");
  });
  it("a regra sem limite de peso cobra o pedido identificado", async () => {
    await db.collection("billing_config").doc(customerBillingConfigId(customer)).update({
      operational_policy: { sources, insured_stock_ids: ["store"] },
    });
    await Promise.all([
      add("customer_requests/loja-oeste", { ...supply, destination: "Loja Aurora SP" }),
      add("orders/pedido-oeste", { customer_request_id: "loja-oeste", created_at: month }),
      add("packages/volume-oeste", { order_id: "pedido-oeste", weight_kg: 640 }),
    ]);
    const resultado = await preview();
    assert.equal(totals(resultado).abastecimento_sp, 1);
    assert.equal(resultado.evidence.abastecimento_sp?.unresolved_count, 0);
    assert.equal(resultado.evidence.abastecimento_sp?.status, "verified");
  });
  it("mantém as bases antigas; uma métrica ausente na foto histórica sem registros não vira zero apurado", async () => {
    await snapshot().set({
      mode: "frozen",
      customer_code: customer,
      competencia: P,
      usage: {
        custo_estoque: 567,
        entradas_pecas: 80,
        movimentacoes: 2,
        saidas_pecas: 1,
      },
    });
    const p = await preview();
    assert.equal(totals(p).ad_valorem, 567);
    assert.equal(totals(p).mov_entrada_pecas, 80);
    assert.equal(p.evidence.inventario_pecas!.status, "unavailable");
    assert.equal(p.evidence.abastecimento_sp!.status, "unavailable");
    assert.ok(
      (await snapshot().get()).get(
        "operational_sources.evidence.inventario_pecas",
      ),
    );
    assert.equal((await snapshot().get()).get("usage.custo_estoque"), 567);
  });
});

describe("Vigência das origens de abastecimento na prévia", () => {
  for (const policyWasConfigured of [false, true]) {
    it(`altera somente as rotas a partir do corte, com política anterior ${policyWasConfigured ? "configurada" : "ausente"}`, async (t) => {
      t.mock.timers.enable({
        apis: ["Date"],
        now: new Date("2026-10-23T12:00:00Z"),
      });
      const prior = "2026-09",
        issued = "2026-08";
      const config = db
        .collection("billing_config")
        .doc(customerBillingConfigId(customer));
      const otherSources = sources.slice(0, 3);
      const previousPolicy = policyWasConfigured
        ? { sources: otherSources, insured_stock_ids: ["store"] }
        : null;
      const routes = [
        {
          document_id: "item3",
          auto_source: null,
          unidade: "viagem SP",
          source: "abastecimento_sp",
        },
        {
          document_id: "item4",
          auto_source: null,
          unidade: "viagem RJ",
          source: "abastecimento_rj",
        },
      ];
      const historical = db
        .collection("billing_periods")
        .doc(billingDocumentId(customer, issued));
      const historicalLine = {
        price_list_id: 4,
        item: "SP",
        unidade: "viagem SP",
        qtde: 6,
        valor_unit: 8.25,
        total: 49.5,
        total_cents: 4950,
        auto: false,
        auto_source: null,
      };
      await Promise.all([
        config.set({
          customer_code: customer,
          ...(previousPolicy ? { operational_policy: previousPolicy } : {}),
        }),
        db.doc("billing_config/default").set({ ad_valorem_rate: 0.0065 }),
        historical.set({
          customer_code: customer,
          competencia: issued,
          status: "emitido",
          invoice_snapshot: {
            competencia: issued,
            issued_at: "2026-09-01T12:00:00Z",
            total_cents: 4950,
            total: 49.5,
            grupos: [
              { grupo: "Tarifas", itens: [historicalLine], total: 49.5 },
            ],
            linhas: [historicalLine],
          },
        }),
        add("client_inventory/sku", { sku_code: "DEMO", qty_on_hand: 200 }),
        add("catalog_prices/sku", { sku_code: "DEMO", preco_unit: 3 }),
        ...routes.map((route, i) =>
          db
            .doc("billing_price_list/" + route.document_id)
            .update({
              auto_source: null,
              unidade: route.unidade,
              valor_unit: i === 0 ? 8.25 : 9.75,
            }),
        ),
      ]);
      for (const competencia of [prior, P]) {
        const instant = competencia + "-12T12:00:00Z";
        await Promise.all([
          add("movements/in-" + competencia, {
            source: "wms_receiving",
            qtde: 15,
            occurred_at: instant,
          }),
          add("cycle_counts/count-" + competencia, {
            ...count,
            counted_qty: 76,
            occurred_at: instant,
          }),
          add("billing_manual/" + billingDocumentId(customer, competencia), {
            competencia,
            items: [
              { price_list_id: 4, qtde: 3 },
              { price_list_id: 5, qtde: 2 },
            ],
            review_items: [
              {
                price_list_id: 2,
                override_qty: 7,
                internal_note: "Conferência das peças",
              },
            ],
          }),
          ...["SP", "RJ"].map((uf) =>
            add("customer_requests/" + uf + competencia, {
              ...supply,
              destination_state: uf,
              created_at: instant,
            }),
          ),
        ]);
      }
      const periods = () =>
        Promise.all([preview(prior), preview(P), preview(issued)]);
      const [oldBefore, thisBefore, issuedBefore] = await periods();
      function line(result: Awaited<ReturnType<typeof preview>>, id: number) {
        const item = result.grupos
          .flatMap((group) => group.itens)
          .find((row) => row.price_list_id === id);
        assert.ok(item, `Linha ${id} ausente na prévia`);
        return item;
      }
      for (const result of [oldBefore, thisBefore]) {
        assert.equal(result.ad_valorem_rate, 0.0065);
        assert.equal(line(result, 2).qtde, 7);
        assert.equal(line(result, 4).qtde, 3);
        assert.equal(line(result, 5).qtde, 2);
        assert.equal(line(result, 4).auto, false);
        assert.equal(line(result, 5).auto, false);
      }
      assert.equal(line(thisBefore, 1).qtde, 600);
      assert.equal(issuedBefore.total_cents, 4950);
      const frozenBefore = await historical.get();
      const changes = db.batch();
      changes.set(
        config,
        {
          operational_policy: {
            ...previousPolicy,
            sources,
            max_supply_weight_kg: 350,
          },
          supply_activation: {
            effective_month: P,
            previous_policy: previousPolicy,
            lines: routes,
            inherited_sources: policyWasConfigured ? [] : otherSources,
          },
        },
        { merge: true },
      );
      for (const route of routes) {
        changes.update(db.doc("billing_price_list/" + route.document_id), {
          auto_source: route.source,
          unidade: "pedido",
        });
      }
      await changes.commit();

      const [oldAfter, thisAfter, issuedAfter] = await periods();
      assert.deepEqual(
        oldAfter,
        oldBefore,
        "A prévia da competência anterior deve continuar idêntica",
      );
      assert.deepEqual(issuedAfter, issuedBefore);
      const frozenAfter = await historical.get();
      assert.deepEqual(frozenAfter.data(), frozenBefore.data());
      assert.ok(frozenAfter.updateTime!.isEqual(frozenBefore.updateTime!));
      assert.equal(thisAfter.ad_valorem_rate, thisBefore.ad_valorem_rate);
      for (const [index, source] of otherSources.entries()) {
        const id = index + 1;
        assert.deepEqual(line(thisAfter, id), line(thisBefore, id), source);
        assert.deepEqual(
          thisAfter.evidence[source],
          thisBefore.evidence[source],
          source,
        );
        assert.deepEqual(
          thisAfter.review_items.find((i) => i.price_list_id === id),
          thisBefore.review_items.find((i) => i.price_list_id === id),
          source,
        );
      }
      for (const [index, route] of routes.entries()) {
        const id = index + 4;
        const row = line(thisAfter, id);
        assert.equal(row.auto_source, route.source);
        assert.equal(row.unidade, "pedido");
        assert.equal(row.valor_unit, line(thisBefore, id).valor_unit);
        assert.equal(row.qtde, 1);
        assert.equal(row.total_cents, index === 0 ? 825 : 975);
        assert.equal(thisAfter.evidence[route.source]?.status, "verified");
      }
    });
  }
});
