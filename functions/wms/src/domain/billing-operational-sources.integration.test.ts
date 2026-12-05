import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import {
  getFirestore,
  Timestamp,
  type Firestore,
} from "firebase-admin/firestore";
import type { BillingSourceEvidence } from "../billing.js";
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
async function preview() {
  const data = await wms.getBillingPreview.run({
    auth: { uid: "qa-finance", token: {} },
    rawRequest: {},
    data: { customer_code: customer, competencia: P },
  } as never);
  return data as {
    grupos: { itens: { auto_source: string; qtde: number }[] }[];
    evidence: Record<string, BillingSourceEvidence>;
  };
}
const totals = (p: Awaited<ReturnType<typeof preview>>) =>
  Object.fromEntries(
    p.grupos.flatMap((g) => g.itens.map((i) => [i.auto_source, i.qtde])),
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
