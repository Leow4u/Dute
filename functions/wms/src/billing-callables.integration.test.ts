import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";

import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { competenciaFromDate, emissionAvailableFrom, type BillingSourceEvidence } from "./billing.js";
import { customerBillingConfigId, loadBillingCustomerSettings } from "./domain/billing-customer-policy.js";
import { billingDocumentId } from "./domain/billing-scope.js";
import {
  completeInboundBoxReceipt,
  confirmInboundBoxDestination,
  saveInboundBoxLine,
  setInboundBoxState,
  startInboundBox,
  storeInboundBox,
} from "./domain/inbound-boxes.js";
import { createInboundReceiptTransaction } from "./domain/operations.js";
import { upsertWarehousePositions } from "./domain/warehouse-positions.js";

/**
 * As trilhas de dinheiro do WMS (parte 7.1,
 * docs/plataforma/fase-7-financeiro-unificado.md): as callables de verdade,
 * pelo `.run` do `onCall`, no emulador. Fixam o comportamento de hoje antes de
 * a Fase 7 mexer no faturamento; os números estão resolvidos à mão.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const SAFRA = "Banco Safra";
const SETEMBRO = "2026-09";
const ID_BTG = billingDocumentId(BTG, SETEMBRO);
const ID_SAFRA = billingDocumentId(SAFRA, SETEMBRO);

type Wms = typeof import("./index.js");
type Callable = { run: (request: never) => unknown };

type Linha = {
  price_list_id: number | string;
  qtde: number;
  valor_unit: number;
  total_cents: number;
  item?: string;
  furniture_pallet_qty?: number | null;
};

type Previa = {
  competencia: string;
  status: string;
  fatura_id: string | null;
  pago_em: string | null;
  review_version: string | null;
  evidence: Record<string, BillingSourceEvidence>;
  review_items: Array<{ price_list_id: string | number; suggested_qty: number; override_qty: number | null; internal_note: string | null; pending_reason: string | null; furniture_pallet_qty?: number | null }>;
  emission: { can_emit: boolean; available_from: string };
  custo_estoque: number;
  ad_valorem_rate: number;
  grupos: Array<{ grupo: string; total_cents: number; itens: Linha[] }>;
  total: number;
  total_cents: number;
  calculated_at: string | null;
};

type Emissao = {
  ok: true;
  invoice: { total_cents: number; total: number; issued_at: string; status: string };
  email: { sent: boolean };
};

let wms: Wms;
let db: Firestore;

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  }
  wms = await import("./index.js");
  db = getFirestore();
});

beforeEach(async () => {
  await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: "DELETE" },
  );
  await semear();
});

async function chamar<T>(
  callable: Callable,
  uid: string | null,
  data: Record<string, unknown>,
): Promise<T> {
  const request = {
    auth: uid ? { uid, token: { email: `${uid}@dutelog.com.br` } } : undefined,
    data,
    rawRequest: {},
  };
  return (await callable.run(request as never)) as T;
}

const previa = (data: Record<string, unknown>, uid = "adm") =>
  chamar<Previa>(wms.getBillingPreview, uid, data);
async function withVersion(data: Record<string, unknown>, uid: string) {
  if ("expected_review_version" in data) return data;
  const { review_version } = await previa(data, uid);
  return { ...data, ...(review_version ? { expected_review_version: review_version } : {}) };
}
const emitir = async (data: Record<string, unknown>, uid = "adm") =>
  chamar<Emissao>(wms.emitBillingInvoice, uid, await withVersion(data, uid));
const pagar = (data: Record<string, unknown>, uid = "fin") =>
  chamar<{ status: string; pago_em: string }>(wms.payBillingInvoice, uid, data);
const salvarManual = async (data: Record<string, unknown>, uid = "fin") =>
  chamar<{ ok: boolean; status: string; review_version: string }>(wms.saveBillingManual, uid, await withVersion(data, uid));

/** A competência de setembro aberta, com a hora extra (item 7) em 2,5. */
const abrirSetembro = () =>
  salvarManual({
    competencia: SETEMBRO,
    idempotency_key: "abrir-setembro",
    items: [{ price_list_id: 7, qtde: 2.5, observacao: null }],
  });

async function recusa(
  promessa: Promise<unknown>,
  code: string,
  billingCode?: string,
) {
  await assert.rejects(promessa, (error: unknown) => {
    const erro = error as { code?: string; details?: { billing_code?: string } };
    assert.equal(erro.code, code);
    if (billingCode) assert.equal(erro.details?.billing_code, billingCode);
    return true;
  });
}

function linhas(resultado: Pick<Previa, "grupos">): Map<string, Linha> {
  return new Map(
    resultado.grupos.flatMap((grupo) =>
      grupo.itens.map((linha) => [String(linha.price_list_id), linha] as const),
    ),
  );
}

async function contar(colecao: string, campo: string, valor: string) {
  return (await db.collection(colecao).where(campo, "==", valor).get()).size;
}

/**
 * A BTG em setembro de 2026:
 *
 * - Valor da mercadoria: 10 × 100 (preço unitário) + 250 (total do preço; o
 *   total legado de 9999 não vale) + 75 (sem preço, total legado) = 1325.
 * - Entradas: 20 + 5 (tipo ENTRADA sem sinal) + 2 (22h30 de 30/09 em São
 *   Paulo, 01/10 em UTC) = 27 peças.
 * - Saídas: 8 + 4 (quantidade negativa conta pelo módulo) = 12 peças.
 * - Movimentos: 5. Ficam de fora o `billable: false`, o de outubro, o das 23h
 *   de 31/08 (01/09 em UTC) e o do Safra.
 *
 * Linhas: ad valorem 1325 × 0,004 = 5,30; entradas 27 × 1,25 = 33,75; saídas
 * 12 × 2,10 = 25,20; movimentos 5 × 0,50 = 2,50; pallet 0 × 15 = 0; hora extra
 * 2,5 × 3,333 = 8,3325 → 8,33. Total 75,08. O item inativo e o do Safra saem.
 */
const TOTAL_BTG = 7508;

async function semear() {
  const lote = db.batch();
  const pessoas: Record<string, Record<string, unknown>> = {
    adm: { role: "admin", nome: "Administração" },
    fin: { role: "financeiro", nome: "Financeiro" },
    sup: { role: "suporte", nome: "Suporte" },
    arm: { role: "wms", nome: "Armazém" },
    cli: { role: "cliente", nome: "Cliente", customer_code: BTG },
  };
  for (const [uid, perfil] of Object.entries(pessoas)) {
    lote.set(db.collection("users").doc(uid), { ...perfil, email: `${uid}@dutelog.com.br` });
  }

  lote.set(db.collection("billing_config").doc("default"), { ad_valorem_rate: 0.004 });

  const lpu: Array<Record<string, unknown>> = [
    { doc: "btg_1", id: 1, customer_code: BTG, grupo: "Armazenagem", item: "Ad valorem", valor_unit: 0, auto_source: "ad_valorem", ordem: 1 },
    { doc: "btg_2", id: 2, customer_code: BTG, grupo: "Movimentação", item: "Entrada por peça", valor_unit: 1.25, auto_source: "mov_entrada_pecas", ordem: 2 },
    { doc: "btg_3", id: 3, customer_code: BTG, grupo: "Movimentação", item: "Saída por peça", valor_unit: 2.1, auto_source: "mov_saida_pecas", ordem: 3 },
    // Criado antes de 01/10/2026, sem cliente: vale para a BTG.
    { doc: "btg_4", id: 4, grupo: "Movimentação", item: "Movimento", valor_unit: 0.5, auto_source: "mov_count", ordem: 4 },
    { doc: "btg_5", id: 5, customer_code: BTG, grupo: "Armazenagem", item: "Pallet", valor_unit: 15, auto_source: "pallet", ordem: 5 },
    { doc: "btg_7", id: 7, customer_code: BTG, grupo: "Serviços", item: "Hora extra", unidade: "h", valor_unit: 3.333, auto_source: null, ordem: 7 },
    { doc: "btg_8", id: 8, customer_code: BTG, grupo: "Serviços", item: "Inativo", valor_unit: 99, auto_source: "mov_count", ordem: 8, ativo: false },
    // O mesmo id em outro cliente: a lista de cada um é só dele.
    { doc: "safra_1", id: 1, customer_code: SAFRA, grupo: "Movimentação", item: "Entrada por peça", valor_unit: 1, auto_source: "mov_entrada_pecas", ordem: 1 },
  ];
  for (const { doc, ...item } of lpu) {
    lote.set(db.collection("billing_price_list").doc(String(doc)), item);
  }

  const estoque: Array<[string, Record<string, unknown>]> = [
    ["inv_a", { customer_code: BTG, sku_code: "BTG-000001", qty_on_hand: 10 }],
    ["inv_b", { customer_code: BTG, sku_code: "BTG-000002", qty_on_hand: 5, total_cost: 9999 }],
    ["inv_c", { customer_code: BTG, sku_code: "BTG-000003", qty_on_hand: 3, total_cost: 75 }],
    ["inv_s", { customer_code: SAFRA, sku_code: "SAF-000001", qty_on_hand: 1000 }],
  ];
  for (const [id, linha] of estoque) lote.set(db.collection("client_inventory").doc(id), linha);

  const precos: Array<[string, Record<string, unknown>]> = [
    ["BTG-000001", { customer_code: BTG, sku_code: "BTG-000001", preco_unit: 100 }],
    ["BTG-000002", { customer_code: BTG, sku_code: "BTG-000002", preco_unit: 50, total_cost: 250 }],
    ["SAF-000001", { customer_code: SAFRA, sku_code: "SAF-000001", total_cost: 100000 }],
  ];
  for (const [id, preco] of precos) lote.set(db.collection("catalog_prices").doc(id), preco);

  const movimentos: Array<[string, Record<string, unknown>]> = [
    ["m1", { customer_code: BTG, occurred_at: "2026-09-10T13:00:00.000Z", sinal: 1, qtde: 20, tipo_mov: "ENTRADA" }],
    ["m2", { customer_code: BTG, occurred_at: "2026-09-12T13:00:00.000Z", qtde: 5, tipo_mov: "ENTRADA" }],
    ["m3", { customer_code: BTG, occurred_at: "2026-10-01T02:30:00.000Z", sinal: 1, qtde: 2 }],
    ["m4", { customer_code: BTG, occurred_at: "2026-09-15T13:00:00.000Z", sinal: -1, qtde: 8, tipo_mov: "SAIDA" }],
    ["m5", { customer_code: BTG, occurred_at: "2026-09-20T13:00:00.000Z", sinal: -1, qtde: -4 }],
    ["x1", { customer_code: BTG, occurred_at: "2026-09-11T13:00:00.000Z", sinal: 1, qtde: 100, billable: false }],
    ["x2", { customer_code: BTG, occurred_at: "2026-10-05T13:00:00.000Z", sinal: 1, qtde: 50 }],
    ["x3", { customer_code: BTG, occurred_at: "2026-09-01T02:00:00.000Z", sinal: 1, qtde: 60 }],
    ["x4", { customer_code: SAFRA, occurred_at: "2026-09-10T13:00:00.000Z", sinal: 1, qtde: 30 }],
  ];
  for (const [id, movimento] of movimentos) lote.set(db.collection("movements").doc(id), movimento);

  await lote.commit();
}

describe("frete separado na fatura de armazenagem", () => {
  it("fecha cada pedido uma vez, preserva o valor emitido e publica só a parcela ao cliente", async () => {
    const customer = "DEMO-FRETE-MENSAL";
    const competencia = SETEMBRO, req = { customer_code: customer, competencia };
    const periodId = billingDocumentId(customer, competencia);
    const sample = async (id: string, order: Record<string, unknown> = {}, finance: Record<string, unknown> = {}) => {
      await db.doc(`orders/${id}`).set({ customer_code: customer, stock_id: "privado",
        created_at: competencia + "-12", freight: { mode: "carrier" }, status: "shipped", order_number: `ROM-${id}`, ...order });
      await db.doc(`order_freight_finance/${id}`).set({ order_id: id, customer_code: customer, stock_id: "privado",
        review_status: "approved", billing_basis: "separate", reviewed_at: competencia + "-27", coverage_checked: true, billing_competencia: competencia,
        actual_cost_cents: 8567, customer_charge_cents: 317, ...finance });
    };
    await sample("sintetico-a");
    await sample("sintetico-b", {}, { customer_charge_cents: 39 });
    await sample("ordem-operacional", { entrega: { demanda: "10009" } });
    await sample("legado");
    await db.doc("demands/10010").set({ customer_code: customer, pedido_wms: { order_id: "legado" } });
    await sample("cancelado", { status: "cancelled" });
    await sample("retirada", { freight: { mode: "pickup" } });
    await sample("em-revisao", {}, { review_status: "pending" });
    await sample("sem-cobranca", {}, { billing_basis: "no_charge" });
    const p = await previa(req);
    assert.equal(p.total_cents, 356);
    assert.equal(linhas(p).get("order_freight:sintetico-a")?.valor_unit, 3.17);
    assert.equal(p.review_items.length, 0);
    await db.doc("order_freight_finance/sintetico-b").update({customer_charge_cents: 49});
    await recusa(emitir({...req, expected_review_version: p.review_version}), "failed-precondition", "STALE_REVIEW");
    const last = await previa(req);
    assert.equal(last.total_cents, 366);
    const invoice = await emitir({...req, expected_review_version: last.review_version});
    assert.equal(invoice.invoice.total_cents, 366);
    for (const id of ["sintetico-a","sintetico-b"]) assert.equal((await db.doc(`order_freight_finance/${id}`).get()).get("wms_invoice_id"), periodId);
    assert.equal((await db.doc("order_freight_finance/legado").get()).get("wms_invoice_id"), undefined);
    const publicDoc = await db.doc(`client_invoices/${periodId}`).get();
    assert.equal(publicDoc.get("total_cents"), 366);
    assert.doesNotMatch(JSON.stringify(publicDoc.data()), /sintetico|ROM-|privado|actual_cost|quoted_cost|8567/);
    assert.deepEqual(publicDoc.get("lines").map((line: Linha) => line.total_cents), [317,49]);
    await db.doc("orders/sintetico-a").update({ status: "cancelled" });
    assert.equal((await previa(req)).total_cents, 366);
    assert.deepEqual((await emitir({...req, expected_review_version: last.review_version})).invoice, invoice.invoice);
    assert.ok((await publicDoc.ref.get()).updateTime?.isEqual(publicDoc.updateTime!));
  });
});

describe("a prévia do mês fechado", () => {
  it("soma as linhas da LPU com o uso do mês no horário de São Paulo", async () => {
    await abrirSetembro();
    const resultado = await previa({ competencia: SETEMBRO });

    assert.equal(resultado.status, "aberto");
    assert.equal(resultado.fatura_id, null);
    assert.deepEqual(resultado.emission, { can_emit: true, available_from: "2026-10-01" });
    assert.equal(resultado.custo_estoque, 1325);
    assert.equal(resultado.ad_valorem_rate, 0.004);

    // Por grupo, na ordem em que o grupo aparece na LPU.
    assert.deepEqual(
      resultado.grupos.map((grupo) => [grupo.grupo, grupo.itens.map((linha) => linha.price_list_id)]),
      [
        ["Armazenagem", [1, 5]],
        ["Movimentação", [2, 3, 4]],
        ["Serviços", [7]],
      ],
    );
    const porItem = linhas(resultado);
    const esperado: Record<string, [qtde: number, valorUnit: number, centavos: number]> = {
      1: [1325, 0.004, 530],
      2: [27, 1.25, 3375],
      3: [12, 2.1, 2520],
      4: [5, 0.5, 250],
      5: [0, 15, 0],
      7: [2.5, 3.333, 833],
    };
    for (const [id, [qtde, valorUnit, centavos]] of Object.entries(esperado)) {
      const linha = porItem.get(id);
      assert.ok(linha, `linha ${id}`);
      assert.deepEqual([linha.qtde, linha.valor_unit, linha.total_cents], [qtde, valorUnit, centavos], `linha ${id}`);
    }
    assert.equal(resultado.total_cents, TOTAL_BTG);
    assert.equal(resultado.total, 75.08);
  });

  it("sem a BTG pedida, o papel interno fatura a BTG", async () => {
    const semCliente = await previa({ competencia: SETEMBRO });
    const comCliente = await previa({ competencia: SETEMBRO, customer_code: BTG });
    assert.equal(semCliente.total_cents, comCliente.total_cents);
  });
});

describe("o valor da mercadoria", () => {
  it("é o saldo vezes o preço unitário, com o total gravado zerado por um pedido ou velho depois da entrega", async () => {
    await abrirSetembro();
    // O pedido zerava o total do BTG-000002 (5 peças a 50), e a entrega
    // deixava no BTG-000001 (10 peças a 100) o total de quando havia 50.
    await db.collection("catalog_prices").doc("BTG-000002").update({ total_cost: 0 });
    await db.collection("catalog_prices").doc("BTG-000001").update({ total_cost: 5000 });
    assert.equal((await previa({ competencia: SETEMBRO })).custo_estoque, 10 * 100 + 5 * 50 + 75);
  });
});

describe("o uso congelado", () => {
  it("a primeira prévia grava a foto uma vez; o movimento que chega depois não muda nada", async () => {
    await abrirSetembro();
    await previa({ competencia: SETEMBRO });

    const foto = await db.collection("billing_operational_snapshots").doc(ID_BTG).get();
    assert.equal(foto.get("mode"), "frozen");
    assert.equal(foto.get("customer_code"), BTG);
    assert.deepEqual(foto.get("usage"), {
      custo_estoque: 1325,
      entradas_pecas: 27,
      saidas_pecas: 12,
      movimentacoes: 5,
    });

    await db.collection("movements").doc("m6").set({
      customer_code: BTG,
      occurred_at: "2026-09-25T13:00:00.000Z",
      sinal: 1,
      qtde: 40,
    });
    await db.collection("client_inventory").doc("inv_a").update({ qty_on_hand: 100 });
    assert.equal((await previa({ competencia: SETEMBRO })).total_cents, TOTAL_BTG);

    // O preço não é congelado: vale o da LPU até a emissão (27 × 2,00 = 54,00).
    await db.collection("billing_price_list").doc("btg_2").update({ valor_unit: 2 });
    const comPrecoNovo = TOTAL_BTG - 3375 + 5400;
    assert.equal((await previa({ competencia: SETEMBRO })).total_cents, comPrecoNovo);
    assert.equal((await emitir({ competencia: SETEMBRO })).invoice.total_cents, comPrecoNovo);
  });

  it("a emissão sem prévia também congela o uso antes de calcular", async () => {
    await abrirSetembro();
    await emitir({ competencia: SETEMBRO });
    const foto = await db.collection("billing_operational_snapshots").doc(ID_BTG).get();
    assert.equal(foto.get("mode"), "frozen");
    assert.equal(foto.get("usage.entradas_pecas"), 27);
  });
});

describe("a emissão", () => {
  it("congela a fatura com o total da prévia, publica no portal e grava o evento uma vez", async () => {
    await abrirSetembro();
    const antes = await previa({ competencia: SETEMBRO });
    const emitida = await emitir({ competencia: SETEMBRO });

    assert.equal(emitida.ok, true);
    assert.equal(emitida.email.sent, false);
    assert.equal(emitida.invoice.status, "emitido");
    assert.equal(emitida.invoice.total_cents, antes.total_cents);
    assert.equal(emitida.invoice.total, 75.08);

    const periodo = await db.collection("billing_periods").doc(ID_BTG).get();
    assert.equal(periodo.get("status"), "emitido");
    assert.equal(periodo.get("customer_code"), BTG);
    assert.equal(periodo.get("total_cents"), TOTAL_BTG);
    assert.equal(periodo.get("emitido_em"), emitida.invoice.issued_at);
    assert.equal(periodo.get("invoice_snapshot.total_cents"), TOTAL_BTG);
    assert.equal(periodo.get("invoice_snapshot.custo_estoque"), 1325);
    assert.equal(periodo.get("invoice_snapshot.currency"), "BRL");
    assert.equal(periodo.get("invoice_snapshot.linhas").length, 6);

    const portal = await db.collection("client_invoices").doc(ID_BTG).get();
    assert.equal(portal.get("customer_code"), BTG);
    assert.equal(portal.get("competencia"), SETEMBRO);
    assert.equal(portal.get("status"), "emitido");
    assert.equal(portal.get("payment_status"), "issued");
    assert.equal(portal.get("total_cents"), TOTAL_BTG);
    assert.equal(portal.get("total"), 75.08);
    assert.equal(portal.get("emitido_em"), emitida.invoice.issued_at);

    const evento = await db.collection("events").where("type", "==", "billing.invoice_emitted").get();
    assert.equal(evento.size, 1);
    assert.equal(evento.docs[0].get("customer_code"), BTG);
    assert.equal(evento.docs[0].get("entity_id"), SETEMBRO);
    // Sem valor: o evento é lido por papéis que não veem o faturamento (interno, wms, suporte).
    assert.deepEqual(evento.docs[0].get("payload"), {});

    const deNovo = await emitir({ competencia: SETEMBRO });
    assert.equal(deNovo.invoice.issued_at, emitida.invoice.issued_at);
    assert.equal(deNovo.invoice.total_cents, TOTAL_BTG);
    assert.equal(await contar("events", "type", "billing.invoice_emitted"), 1);
  });

  it("depois de emitida, a prévia é a foto, mesmo com o preço e o uso mudados", async () => {
    await abrirSetembro();
    const emitida = await emitir({ competencia: SETEMBRO });
    await db.collection("billing_price_list").doc("btg_2").update({ valor_unit: 9 });
    await db.collection("billing_operational_snapshots").doc(ID_BTG).update({ "usage.entradas_pecas": 1000 });

    const resultado = await previa({ competencia: SETEMBRO });
    assert.equal(resultado.status, "emitido");
    assert.equal(resultado.emission.can_emit, false);
    assert.equal(resultado.total_cents, TOTAL_BTG);
    assert.equal(resultado.calculated_at, emitida.invoice.issued_at);
    assert.equal(linhas(resultado).get("2")?.valor_unit, 1.25);
  });

  it("a competência que ninguém salvou emite o que a prévia mostrou e nasce na emissão", async () => {
    const mostrada = await previa({ competencia: SETEMBRO });
    assert.equal(mostrada.status, "aberto");
    assert.equal(mostrada.emission.can_emit, true);
    assert.equal((await db.collection("billing_periods").get()).size, 0);

    const emitida = await emitir({ competencia: SETEMBRO });
    // Sem a hora extra (item 7), que ninguém salvou: 75,08 − 8,33.
    assert.equal(emitida.invoice.total_cents, TOTAL_BTG - 833);
    assert.equal(emitida.invoice.total_cents, mostrada.total_cents);
    const periodo = await db.collection("billing_periods").doc(ID_BTG).get();
    assert.equal(periodo.get("status"), "emitido");
    assert.equal(periodo.get("customer_code"), BTG);
    assert.equal(periodo.get("created_by"), "adm");
    assert.equal(periodo.get("invoice_snapshot.total_cents"), TOTAL_BTG - 833);
    assert.equal((await db.collection("client_invoices").doc(ID_BTG).get()).get("status"), "emitido");
    const foto = await db.collection("billing_operational_snapshots").doc(ID_BTG).get();
    assert.equal(foto.get("mode"), "frozen");
  });
});

describe("o mês em aberto", () => {
  it("não emite, e a prévia dele não congela nada", async () => {
    const atual = competenciaFromDate(new Date());
    await salvarManual({ competencia: atual, idempotency_key: "abrir-atual", items: [] });

    const resultado = await previa({ competencia: atual });
    assert.equal(resultado.status, "aberto");
    assert.deepEqual(resultado.emission, {
      can_emit: false,
      available_from: emissionAvailableFrom(atual),
    });
    await recusa(emitir({ competencia: atual }), "failed-precondition", "COMPETENCIA_NOT_CLOSED");

    const id = billingDocumentId(BTG, atual);
    assert.equal((await db.collection("billing_operational_snapshots").doc(id).get()).exists, false);
    assert.equal((await db.collection("billing_periods").doc(id).get()).get("status"), "aberto");
  });

  it("o mês que ainda não começou não abre", async () => {
    const seguinte = emissionAvailableFrom(competenciaFromDate(new Date())).slice(0, 7);
    await recusa(
      salvarManual({ competencia: seguinte, idempotency_key: "abrir-seguinte", items: [] }),
      "failed-precondition",
      "FUTURE_COMPETENCIA",
    );
  });
});

describe("as quantidades manuais", () => {
  it("a mesma chave não grava duas vezes, com outro conteúdo recusa, e depois da emissão recusa", async () => {
    const pedido = {
      competencia: SETEMBRO,
      idempotency_key: "k1",
      items: [{ price_list_id: 7, qtde: 2.5, observacao: "Inventário" }],
    };
    const primeiraVersao = (await previa(pedido)).review_version;
    const primeiraGravacao = { ...pedido, expected_review_version: primeiraVersao };
    const salvo = await salvarManual(primeiraGravacao);
    assert.equal(salvo.ok, true);
    assert.equal(salvo.status, "aberto");
    assert.notEqual(salvo.review_version, primeiraVersao);
    assert.deepEqual(await salvarManual(primeiraGravacao), salvo);
    assert.equal(await contar("operational_operations", "kind", "billing.manual_quantities"), 1);
    assert.equal(await contar("events", "type", "billing.manual_quantities_saved"), 1);

    await recusa(
      salvarManual({ ...pedido, items: [{ price_list_id: 7, qtde: 3, observacao: null }] }),
      "already-exists",
    );

    // Outra chave troca a lista inteira: 4 × 3,333 = 13,332 → 13,33.
    await salvarManual({ ...pedido, idempotency_key: "k2", items: [{ price_list_id: 7, qtde: 4, observacao: null }] });
    const manual = await db.collection("billing_manual").doc(ID_BTG).get();
    assert.deepEqual(manual.get("items"), [{ price_list_id: 7, qtde: 4, observacao: null }]);
    const resultado = await previa({ competencia: SETEMBRO });
    assert.equal(linhas(resultado).get("7")?.total_cents, 1333);
    assert.equal(resultado.total_cents, TOTAL_BTG - 833 + 1333);

    await emitir({ competencia: SETEMBRO });
    await recusa(
      salvarManual({ ...pedido, idempotency_key: "k3" }),
      "failed-precondition",
      "PERIOD_NOT_OPEN",
    );
    assert.equal((await db.collection("billing_manual").doc(ID_BTG).get()).get("items")[0].qtde, 4);
  });
});

describe("revisão privada da competência", () => {
  const pedido = { competencia: SETEMBRO, customer_code: BTG };
  const privado = "Contagem confirmada pelo responsável do contrato";

  it("mantém o total do período importado e as linhas históricas efetivamente gravadas", async () => {
    await db.collection("billing_periods").doc(SETEMBRO).set({ competencia: SETEMBRO, status: "historico", total_planilha: 12.34 });
    await db.collection("billing_price_list").doc("btg_2").update({ lpu_item_id: "preco-ausente" });
    const historico = await previa(pedido);
    assert.equal(historico.total_cents, 1234);
    assert.equal(historico.review_version, null);
    assert.deepEqual(historico.grupos, []);
    await db.collection("client_invoices").doc(SETEMBRO).set({
      competencia: SETEMBRO, status: "historico", lines: [{ price_list_id: 2, grupo: "Serviços", item: "Serviço antigo", qtde: 1, valor_unit: 12.34, total: 12.34 }],
    });
    assert.equal(linhas(await previa(pedido)).get("2")?.total_cents, 1234);
    assert.equal((await db.collection("billing_operational_snapshots").get()).empty, true);
  });

  it("grava a quantidade automática, publica sua versão e mantém o papel de trabalho privado", async () => {
    const antes = await previa(pedido);
    const revisao = {
      ...pedido, expected_review_version: antes.review_version,
      review_items: [{ price_list_id: 2, override_qty: 4, internal_note: privado }],
    };
    const salvo = await salvarManual(revisao);
    const depois = await previa(pedido);
    assert.equal(depois.review_version, salvo.review_version);
    assert.notEqual(depois.review_version, antes.review_version);
    assert.deepEqual(depois.review_items.find((row) => row.price_list_id === 2), {
      price_list_id: 2, suggested_qty: 27, override_qty: 4, internal_note: privado, pending_reason: null,
    });
    assert.equal(linhas(depois).get("2")?.total_cents, 500);
    await recusa(emitir({ ...pedido, expected_review_version: antes.review_version }), "failed-precondition", "STALE_REVIEW");
    assert.equal((await db.collection("client_invoices").get()).empty, true);
    const emitida = await emitir({ ...pedido, expected_review_version: salvo.review_version });
    const periodo = await db.collection("billing_periods").doc(ID_BTG).get();
    const portal = await db.collection("client_invoices").doc(ID_BTG).get();
    assert.equal(emitida.invoice.total_cents, depois.total_cents);
    assert.equal(periodo.get("review_snapshot.validated_by"), "adm");
    assert.equal(periodo.get("review_snapshot.validated_at"), emitida.invoice.issued_at);
    assert.deepEqual((await previa(pedido)).review_items, depois.review_items);
    for (const value of [portal.data(), periodo.get("invoice_snapshot"), emitida.invoice]) {
      assert.doesNotMatch(JSON.stringify(value), /Contagem confirmada|internal_note|review_items|suggested_qty|override_qty|pending_reason/);
    }
    await db.collection("billing_price_list").doc("btg_2").update({ lpu_item_id: "preco-ausente" });
    const repetida = await emitir({ ...pedido, expected_review_version: salvo.review_version });
    assert.deepEqual(repetida.invoice, emitida.invoice);
    assert.equal((await portal.ref.get()).updateTime!.isEqual(portal.updateTime!), true);
  });

  it("recusa gravações concorrentes e uma prévia desatualizada por alteração de preço", async () => {
    const original = await previa(pedido);
    await recusa(chamar(wms.saveBillingManual, "fin", { ...pedido, review_items: [] }), "failed-precondition", "STALE_REVIEW");
    await recusa(chamar(wms.emitBillingInvoice, "adm", pedido), "failed-precondition", "STALE_REVIEW");
    const results = await Promise.allSettled([1, 2].map((qtde) =>
      salvarManual({ ...pedido, expected_review_version: original.review_version, review_items: [{ price_list_id: 7, override_qty: qtde, internal_note: null }] }),
    ));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const recusado = results.find((r) => r.status === "rejected");
    assert.equal(recusado?.reason.details.billing_code, "STALE_REVIEW");
    const conferida = await previa(pedido);
    await db.collection("billing_price_list").doc("btg_7").update({ valor_unit: 5 });
    await recusa(emitir({ ...pedido, expected_review_version: conferida.review_version }), "failed-precondition", "STALE_REVIEW");
    assert.equal((await db.collection("client_invoices").get()).empty, true);
  });

  it("permite salvar o rascunho, exige motivo para ajuste automático e aceita restabelecer a sugestão", async () => {
    await salvarManual({ ...pedido, review_items: [{ price_list_id: 2, override_qty: 0, internal_note: null }] });
    const rascunho = await previa(pedido);
    assert.match(rascunho.review_items.find((r) => r.price_list_id === 2)!.pending_reason!, /motivo/);
    await recusa(emitir(pedido), "failed-precondition", "INCOMPLETE_REVIEW");
    await salvarManual({ ...pedido, review_items: [{ price_list_id: 2, override_qty: null, internal_note: null }] });
    assert.equal(linhas(await previa(pedido)).get("2")?.qtde, 27);
    assert.equal((await emitir(pedido)).invoice.total_cents, TOTAL_BTG - 833);
  });
});

describe("detalhamento da ocupação em pallets", () => {
  const pedido = { customer_code: BTG, competencia: SETEMBRO };
  const linhaAntiga = { item: "→ Quantidade de móveis armazenados", unidade: "Peça(s)", grupo: "armazenamento", valor_unit: 23 };
  const ocupacao = (review: Previa) => review.review_items.find((r) => r.price_list_id === 5)!;
  const editar = (total: number | null, moveis?: number | null) => ({
    price_list_id: 5, override_qty: total, internal_note: null,
    ...(moveis !== undefined ? { furniture_pallet_qty: moveis } : {}),
  });
  async function cadastroAntigo() {
    await db.doc("billing_price_list/btg_5").update({ auto_source: null, item: "Posição Pallet – Armazenamento mensal", unidade: "Pallet/mês" });
    await db.doc("billing_price_list/moveis").set({ ...linhaAntiga, id: 90 });
    await db.doc("billing_price_list/produtos").set({ ...linhaAntiga, id: 91, item: "→ Quantidade de produtos armazenados" });
    await db.doc("billing_manual/" + SETEMBRO).set({
      competencia: SETEMBRO, customer_code: BTG, items: [{ price_list_id: 5, qtde: 6 }, { price_list_id: 90, qtde: 50 }, { price_list_id: 91, qtde: 2 }],
      review_items: [{ price_list_id: 90, override_qty: 10, internal_note: "Contagem antiga em peças" }],
    });
  }

  it("ignora quantidades positivas em peças e publica o subconjunto junto da única cobrança por pallet", async () => {
    await cadastroAntigo();
    const original = await previa(pedido);
    assert.equal(linhas(original).has("90"), false);
    assert.equal(linhas(original).get("91")?.qtde, 2);
    assert.equal(linhas(original).get("5")?.qtde, 6);
    assert.equal(ocupacao(original).furniture_pallet_qty, null);
    assert.equal(original.review_items.filter((r) => "furniture_pallet_qty" in r).length, 1);
    await salvarManual({ ...pedido, review_items: [editar(null, 4)] });
    const ajustada = await previa(pedido);
    assert.notEqual(ajustada.review_version, original.review_version);
    assert.equal(linhas(ajustada).get("5")?.furniture_pallet_qty, 4);
    assert.equal(ajustada.total_cents, original.total_cents);
    // Um editor antigo não deve apagar o novo campo ao salvar outro serviço.
    await salvarManual({ ...pedido, review_items: [{ price_list_id: 7, override_qty: 1, internal_note: null }] });
    assert.equal(ocupacao(await previa(pedido)).furniture_pallet_qty, 4);
    await recusa(emitir({ ...pedido, expected_review_version: original.review_version }), "failed-precondition", "STALE_REVIEW");
    const antes = await previa(pedido);
    await emitir({ ...pedido, expected_review_version: antes.review_version });
    const publico = (await db.doc("client_invoices/" + ID_BTG).get()).data()!;
    const armazenagem = publico.lines.find((r: Linha) => r.price_list_id === 5);
    assert.deepEqual([armazenagem.qtde, armazenagem.furniture_pallet_qty, armazenagem.total_cents], [6, 4, 9000]);
    assert.equal(publico.total_cents, antes.total_cents);
    assert.deepEqual(publico.groups, antes.grupos);
    assert.equal(publico.lines.some((r: Linha) => r.price_list_id === 90), false);
    await db.doc("billing_price_list/btg_5").delete();
    assert.deepEqual((await previa(pedido)).grupos, antes.grupos);
  });

  it("distingue zero de ausente, recusa contagem inválida e protege serviços não habilitados", async () => {
    await cadastroAntigo();
    for (const row of [editar(2, 3), editar(2, -1), editar(2, 1.5), editar(1.5, null), { ...editar(2, 1), price_list_id: 7 }]) {
      await recusa(salvarManual({ ...pedido, review_items: [row] }), "failed-precondition", "INVALID_REVIEW");
    }
    await salvarManual({ ...pedido, review_items: [editar(0, 0)] });
    const zero = await previa(pedido);
    assert.equal(ocupacao(zero).furniture_pallet_qty, 0);
    assert.equal(linhas(zero).get("5")?.total_cents, 0);
    await salvarManual({ ...pedido, review_items: [editar(0, null)] });
    const limpo = await previa(pedido);
    assert.equal(ocupacao(limpo).furniture_pallet_qty, null);
    assert.equal(limpo.total_cents, zero.total_cents);
    assert.notEqual(limpo.review_version, zero.review_version);
  });

  it("exibe faturas antigas em peças exatamente como foram publicadas", async () => {
    const linha = { ...linhaAntiga, price_list_id: 90, qtde: 12, total_cents: 27600, total: 276 };
    const grupos = [{ grupo: "armazenamento", itens: [linha], total_cents: 27600, total: 276 }];
    await db.doc("billing_periods/" + ID_BTG).set({
      ...pedido, status: "pago", invoice_snapshot: { competencia: SETEMBRO, total_cents: 27600, total: 276, grupos, linhas: [linha] },
    });
    assert.deepEqual((await previa(pedido)).grupos, grupos);
    assert.equal((await previa(pedido)).review_items.length, 0);
  });

  it("conserva um total fracionário antigo até a edição e recusa reativar a linha de peças como tarifa", async () => {
    await cadastroAntigo();
    await db.doc("billing_manual/" + SETEMBRO).update({ items: [{ price_list_id: 5, qtde: 1.5 }] });
    assert.equal(linhas(await previa(pedido)).get("5")?.qtde, 1.5);
    await recusa(salvarManual({ ...pedido, review_items: [editar(null, 1)] }), "failed-precondition", "INVALID_REVIEW");
    await salvarManual({ ...pedido, review_items: [{ price_list_id: 7, override_qty: 2, internal_note: null }] });
    await recusa(chamar(wms.mutateManagedEntity, "adm", {
      resource: "billing_price_list", action: "update", id: "moveis",
      data: { customer_code: BTG, item: "Serviço adicional", valor_unit: 88 }, idempotency_key: "renomear-moveis",
    }), "failed-precondition");
    assert.equal((await db.doc("billing_price_list/moveis").get()).get("item"), linhaAntiga.item);
    await salvarManual({ ...pedido, review_items: [editar(3, 2)] });
    assert.equal(linhas(await previa(pedido)).get("5")?.furniture_pallet_qty, 2);
  });

  it("ativa a informação no cadastro de demonstração e em outro cliente só quando configurado", async () => {
    for (const customer of ["DEMO-BTG", SAFRA]) {
      const docs = db.collection("billing_price_list");
      await docs.doc(customer + "_pallet").set({ id: "pos", customer_code: customer, item: "Posição de pallet", valor_unit: 4 });
      await docs.doc(customer + "_antigo").set({ ...linhaAntiga, id: "pecas", customer_code: customer });
      const check = await previa({ ...pedido, customer_code: customer });
      assert.equal("furniture_pallet_qty" in linhas(check).get("pos")!, customer !== SAFRA);
      assert.equal(linhas(check).has("pecas"), customer === SAFRA);
    }
    await db.doc("billing_price_list/" + SAFRA + "_pallet").update({ furniture_pallet_detail: true });
    const config = await previa({ ...pedido, customer_code: SAFRA });
    assert.equal(linhas(config).get("pos")?.furniture_pallet_qty, null);
    assert.equal(linhas(config).has("pecas"), false);
  });
});

describe("o pagamento", () => {
  it("só da emitida e uma vez, com o portal em pago", async () => {
    await recusa(pagar({ competencia: SETEMBRO }), "failed-precondition", "PERIOD_NOT_FOUND");
    await abrirSetembro();
    await recusa(pagar({ competencia: SETEMBRO }), "failed-precondition", "INVALID_STATUS_TRANSITION");

    await emitir({ competencia: SETEMBRO });
    const paga = await pagar({ competencia: SETEMBRO });
    assert.equal(paga.status, "pago");

    const periodo = await db.collection("billing_periods").doc(ID_BTG).get();
    assert.equal(periodo.get("status"), "pago");
    assert.equal(periodo.get("pago_em"), paga.pago_em);
    assert.equal(periodo.get("paid_by"), "fin");
    assert.equal(periodo.get("invoice_snapshot.total_cents"), TOTAL_BTG);

    const portal = await db.collection("client_invoices").doc(ID_BTG).get();
    assert.equal(portal.get("status"), "pago");
    assert.equal(portal.get("payment_status"), "paid");
    assert.equal(portal.get("total_cents"), TOTAL_BTG);
    assert.equal(await contar("events", "type", "billing.invoice_paid"), 1);

    await recusa(pagar({ competencia: SETEMBRO }), "failed-precondition", "INVALID_STATUS_TRANSITION");
    await recusa(emitir({ competencia: SETEMBRO }), "failed-precondition", "PERIOD_NOT_OPEN");
    assert.equal(await contar("events", "type", "billing.invoice_paid"), 1);

    const resultado = await previa({ competencia: SETEMBRO });
    assert.equal(resultado.status, "pago");
    assert.equal(resultado.pago_em, paga.pago_em);
    assert.equal(resultado.total_cents, TOTAL_BTG);
  });

  it("a competência numa NF do Financeiro não se paga no WMS (parte 7.2a)", async () => {
    await abrirSetembro();
    await emitir({ competencia: SETEMBRO });
    await db.collection("billing_periods").doc(ID_BTG).update({
      faturamento: { fatura_id: "fat_0123456789abcdef01234567", vencimento: "2026-11-10" },
    });
    await recusa(pagar({ competencia: SETEMBRO }), "failed-precondition", "PERIOD_INVOICED");
    // A prévia diz em que NF ela está (parte 7.2c).
    assert.equal((await previa({ competencia: SETEMBRO })).fatura_id, "fat_0123456789abcdef01234567");
    assert.equal((await db.collection("billing_periods").doc(ID_BTG).get()).get("status"), "emitido");
    assert.equal((await db.collection("client_invoices").doc(ID_BTG).get()).get("payment_status"), "issued");
    assert.equal(await contar("events", "type", "billing.invoice_paid"), 0);
  });

  it("a competência antiga da BTG, no id do mês, é paga no mesmo documento", async () => {
    const snapshot = {
      schema_version: 1,
      competencia: "2026-08",
      status: "emitido",
      currency: "BRL",
      issued_at: "2026-09-02T12:00:00.000Z",
      emitted_by: "fin@dutelog.com.br",
      custo_estoque: 0,
      ad_valorem_rate: 0.004,
      linhas: [],
      grupos: [],
      total_cents: 1234,
      total: 12.34,
    };
    await db.collection("billing_periods").doc("2026-08").set({
      competencia: "2026-08",
      status: "emitido",
      total_cents: 1234,
      invoice_snapshot: snapshot,
    });
    await db.collection("client_invoices").doc("2026-08").set({
      competencia: "2026-08",
      status: "emitido",
      payment_status: "issued",
      total_cents: 1234,
    });

    const resultado = await previa({ competencia: "2026-08" });
    assert.equal(resultado.status, "emitido");
    assert.equal(resultado.total_cents, 1234);

    await pagar({ competencia: "2026-08" });
    assert.equal((await db.collection("billing_periods").doc("2026-08").get()).get("status"), "pago");
    const portal = await db.collection("client_invoices").doc("2026-08").get();
    assert.equal(portal.get("payment_status"), "paid");
    assert.equal(portal.get("customer_code"), BTG);
    const id = billingDocumentId(BTG, "2026-08");
    assert.equal((await db.collection("billing_periods").doc(id).get()).exists, false);
    assert.equal((await db.collection("client_invoices").doc(id).get()).exists, false);
  });
});

describe("a virada", () => {
  it("com a foto baseline, só o recebimento e a expedição do WMS somam ao que a foto trouxe", async () => {
    const usage = { custo_estoque: 900, entradas_pecas: 100, saidas_pecas: 40, movimentacoes: 10 };
    await db.collection("billing_operational_snapshots").doc(ID_BTG).set({
      mode: "baseline",
      customer_code: BTG,
      competencia: SETEMBRO,
      usage,
    });
    await db.collection("movements").doc("r1").set({
      customer_code: BTG,
      occurred_at: "2026-09-26T13:00:00.000Z",
      sinal: 1,
      qtde: 6,
      source: "wms_receiving",
    });
    await db.collection("movements").doc("s1").set({
      customer_code: BTG,
      occurred_at: "2026-09-27T13:00:00.000Z",
      sinal: -1,
      qtde: 3,
      source: "wms_shipping",
    });

    // Custo de agora (1325 × 0,004 = 5,30); entradas 106 × 1,25 = 132,50;
    // saídas 43 × 2,10 = 90,30; movimentos 12 × 0,50 = 6,00. Sem hora extra.
    const baseline = await previa({ competencia: SETEMBRO });
    assert.equal(baseline.custo_estoque, 1325);
    assert.equal(linhas(baseline).get("2")?.qtde, 106);
    assert.equal(linhas(baseline).get("3")?.qtde, 43);
    assert.equal(linhas(baseline).get("4")?.qtde, 12);
    assert.equal(baseline.total_cents, 530 + 13250 + 9030 + 600);
    assert.equal(
      (await db.collection("billing_operational_snapshots").doc(ID_BTG).get()).get("mode"),
      "baseline",
    );

    // Com a abertura do estoque em curso, o custo é o da foto: 900 × 0,004 = 3,60.
    await db.collection("system_controls").doc("inventory").set({ opening_inventory_required: true });
    assert.equal((await previa({ competencia: SETEMBRO })).total_cents, 360 + 13250 + 9030 + 600);

    // replace: só a foto, sem o que veio depois.
    await db.collection("billing_operational_snapshots").doc(ID_BTG).update({ mode: "replace" });
    assert.equal((await previa({ competencia: SETEMBRO })).total_cents, 360 + 12500 + 8400 + 500);
  });
});

describe("o mês sem foto", () => {
  /**
   * Um cliente que só tem os movimentos do WMS de hoje, cada um com a origem
   * que o `createMovement` grava, e nenhuma foto da virada (a zeragem de
   * 16/10/2026 apagou todas). Só o recebimento é entrada e só a expedição é
   * saída; a abertura do estoque, o estorno dela, a guarda, a contagem, a
   * devolução, a ENTRADA do retorno do evento (eventos, parte 9) e o ajuste
   * manual são do armazém. Entradas 10 × 1,00; saídas
   * 4 × 2,00; movimentos 2 × 0,50: 19,00.
   */
  it("só o recebimento e a expedição se cobram; o que o armazém faz por dentro, não", async () => {
    const NOVO = "Cliente Novo";
    const lote = db.batch();
    const lpu: Array<[string, Record<string, unknown>]> = [
      ["novo_1", { id: 1, customer_code: NOVO, grupo: "Movimentação", item: "Entrada por peça", valor_unit: 1, auto_source: "mov_entrada_pecas", ordem: 1 }],
      ["novo_2", { id: 2, customer_code: NOVO, grupo: "Movimentação", item: "Saída por peça", valor_unit: 2, auto_source: "mov_saida_pecas", ordem: 2 }],
      ["novo_3", { id: 3, customer_code: NOVO, grupo: "Movimentação", item: "Movimento", valor_unit: 0.5, auto_source: "mov_count", ordem: 3 }],
    ];
    for (const [doc, item] of lpu) lote.set(db.collection("billing_price_list").doc(doc), item);
    const movimento = (source: string, sinal: 1 | -1, qtde: number, dia: number) => ({
      customer_code: NOVO,
      occurred_at: `2026-09-${String(dia).padStart(2, "0")}T13:00:00.000Z`,
      tipo_mov: sinal > 0 ? "ENTRADA" : "SAIDA",
      sinal,
      qtde,
      source,
    });
    const movimentos: Array<[string, Record<string, unknown>]> = [
      ["n_abertura", movimento("functions_opening_inventory", 1, 500, 2)],
      ["n_estorno", movimento("functions_opening_inventory_reversal", -1, 5, 3)],
      ["n_recebe", movimento("wms_receiving", 1, 10, 4)],
      ["n_guarda_sai", movimento("wms_putaway", -1, 10, 5)],
      ["n_guarda_entra", movimento("wms_putaway", 1, 10, 5)],
      ["n_contagem", movimento("functions_cycle_count", -1, 2, 6)],
      ["n_devolucao", movimento("functions_return_disposition", 1, 1, 7)],
      ["n_retorno_evento", movimento("functions_event_return", 1, 6, 7)],
      ["n_ajuste", movimento("functions_manual_inventory", 1, 7, 8)],
      ["n_expede", movimento("wms_shipping", -1, 4, 9)],
    ];
    for (const [id, dado] of movimentos) lote.set(db.collection("movements").doc(id), dado);
    await lote.commit();

    const resultado = await previa({ competencia: SETEMBRO, customer_code: NOVO });
    const porItem = linhas(resultado);
    assert.deepEqual(["1", "2", "3"].map((id) => porItem.get(id)?.qtde), [10, 4, 2]);
    assert.equal(resultado.total_cents, 1900);
    const foto = await db
      .collection("billing_operational_snapshots")
      .doc(billingDocumentId(NOVO, SETEMBRO))
      .get();
    assert.deepEqual(foto.get("usage"), {
      custo_estoque: 0,
      entradas_pecas: 10,
      saidas_pecas: 4,
      movimentacoes: 2,
    });
  });
});

describe("a chegada por caixa de verdade (recebimento com caixas, parte 4)", () => {
  /**
   * A régua com a conclusão e a guarda da caixa rodando de verdade, sem
   * movimento semeado: a entrada cobra as peças uma vez, como uma linha de
   * recebimento, na competência da conclusão, e a guarda da caixa (o par
   * wms_putaway) não cobra. Entradas 10 × 1,00; movimento 1 × 0,50: 10,50.
   * A recontagem da caixa guardada (contagem por caixa), pela callable de
   * verdade, com falta e item fora da lista, também não cobra; nem o mover
   * da caixa para outra prateleira (Mover caixa, 19/11/2026).
   */
  it("a entrada da NF cobra as peças uma vez, na competência da conclusão, e a guarda, a recontagem e o mover da caixa não cobram", async () => {
    const CAIXAS = "Cliente das Caixas";
    const operacao = { uid: "arm", role: "wms", name: "Armazém" };
    const competencia = competenciaFromDate(new Date());
    const lote = db.batch();
    lote.set(db.collection("billing_config").doc(customerBillingConfigId(CAIXAS)), {
      customer_code: CAIXAS,
      operational_policy: { sources: ["mov_entrada_pecas"] },
    });
    lote.set(db.collection("customers").doc("cliente_das_caixas"), { code: CAIXAS, customer_code: CAIXAS, name: CAIXAS, sku_prefix: "CXA", status: "active", operation_template: "uniformes" });
    lote.set(db.collection("products").doc("CXA.POLO"), { id: "CXA.POLO", customer_code: CAIXAS, cod_cliente: "CXA.POLO", produto: "POLO", status: "active" });
    lote.set(db.collection("skus").doc("CXA-000001"), { id: "CXA-000001", customer_code: CAIXAS, cod_cliente: "CXA.POLO", cod_btg: "CXA-000001", sku_code: "CXA-000001", produto: "POLO", status: "active" });
    for (const [doc, item] of [
      ["cxa_1", { id: 1, customer_code: CAIXAS, grupo: "Movimentação", item: "Entrada por peça", valor_unit: 1, auto_source: "mov_entrada_pecas", ordem: 1 }],
      ["cxa_2", { id: 2, customer_code: CAIXAS, grupo: "Movimentação", item: "Saída por peça", valor_unit: 2, auto_source: "mov_saida_pecas", ordem: 2 }],
      ["cxa_3", { id: 3, customer_code: CAIXAS, grupo: "Movimentação", item: "Movimento", valor_unit: 0.5, auto_source: "mov_count", ordem: 3 }],
    ] as const) lote.set(db.collection("billing_price_list").doc(doc), item);
    await lote.commit();
    await upsertWarehousePositions(
      db,
      {
        positions: [
          { aisle: "Z", shelf: 1, length_m: 1.8, depth_m: 0.75, height_m: 0.65, customer_code: CAIXAS },
          { aisle: "Z", shelf: 2, length_m: 1.8, depth_m: 0.75, height_m: 0.65, customer_code: CAIXAS },
        ],
      },
      { uid: "coord", role: "interno", name: "Coordenação" },
    );

    const chegada = (await createInboundReceiptTransaction(
      db,
      {
        customer_code: CAIXAS,
        supplier: "Confecções",
        invoice_number: "NF-CX",
        idempotency_key: "regua-chegada",
        conference_mode: "per_box",
        items: [{ line_number: 1, sku_code: "CXA-000001", client_item_code: "CXA.POLO", product_name: "POLO", product_registration: "existing", quantity: 10 }],
      },
      operacao,
      { boxReceivingEnabled: true },
    )) as Record<string, unknown>;
    const receiptId = String(chegada.receipt_id);
    const [linha] = (await db.collection("inbound_items").where("receipt_id", "==", receiptId).get()).docs;
    const caixa = String(((await startInboundBox(db, { receipt_id: receiptId, idempotency_key: "regua-iniciar" }, operacao)) as { box: { code: string } }).box.code);
    const revisao = async () => Number((await db.collection("warehouse_boxes").doc(caixa).get()).get("conference_revision") ?? 0);
    await saveInboundBoxLine(db, { receipt_id: receiptId, box_code: caixa, inbound_item_id: linha!.id, counted_qty: 10, expected_revision: await revisao(), idempotency_key: "regua-linha" }, operacao);
    await setInboundBoxState(db, { action: "close", receipt_id: receiptId, box_code: caixa, length_m: 0.48, width_m: 0.38, height_m: 0.3, gross_weight_kg: 9.4, expected_revision: await revisao(), idempotency_key: "regua-fechar" }, operacao);
    await confirmInboundBoxDestination(db, { receipt_id: receiptId, box_code: caixa, location_id: "Z-01", expected_revision: await revisao(), idempotency_key: "regua-destino" }, operacao);
    await completeInboundBoxReceipt(db, { receipt_id: receiptId, expected_status: "created", idempotency_key: "regua-concluir" }, operacao);

    const depoisDaEntrada = await previa({ competencia, customer_code: CAIXAS });
    assert.deepEqual(["1", "2", "3"].map((id) => linhas(depoisDaEntrada).get(id)?.qtde ?? 0), [10, 0, 1]);
    assert.equal(depoisDaEntrada.total_cents, 1050);
    const comprovante = depoisDaEntrada.evidence.mov_entrada_pecas;
    assert.equal(comprovante?.status, "verified");
    assert.equal(comprovante?.references?.length, 1);
    const referencia = comprovante!.references![0]!;
    assert.equal(referencia.quantity, 10);
    assert.equal((await db.collection("movements").doc(referencia.id).get()).get("receipt_id"), receiptId);

    await storeInboundBox(db, { receipt_id: receiptId, box_code: caixa, location_id: "Z-01", expected_revision: await revisao(), idempotency_key: "regua-guardar" }, operacao);
    const depoisDaGuarda = await previa({ competencia, customer_code: CAIXAS });
    assert.deepEqual(["1", "2", "3"].map((id) => linhas(depoisDaGuarda).get(id)?.qtde ?? 0), [10, 0, 1]);
    assert.equal(depoisDaGuarda.total_cents, 1050);

    // A recontagem achou 8 polos e um boné fora da lista: a saída e a entrada da contagem não cobram.
    await db.collection("skus").doc("CXA-000002").set({ id: "CXA-000002", customer_code: CAIXAS, cod_cliente: "CXA.BONE", cod_btg: "CXA-000002", sku_code: "CXA-000002", produto: "BONE", status: "active" });
    const recontada = await chamar<{ difference_units: number; shelf_delta_units: number }>(wms.recountWarehouseBox, "arm", {
      customer_code: CAIXAS,
      box_code: caixa,
      location_id: "Z-01",
      lines: [{ sku_code: "CXA-000001", counted_qty: 8 }],
      extra_lines: [{ sku_code: "CXA-000002", counted_qty: 1 }],
      idempotency_key: "regua-recontar",
    });
    assert.deepEqual([recontada.difference_units, recontada.shelf_delta_units], [-1, -1]);
    const depoisDaRecontagem = await previa({ competencia, customer_code: CAIXAS });
    assert.deepEqual(["1", "2", "3"].map((id) => linhas(depoisDaRecontagem).get(id)?.qtde ?? 0), [10, 0, 1]);
    assert.equal(depoisDaRecontagem.total_cents, 1050);

    // A caixa muda de prateleira, pela callable de verdade: a saída e a entrada do mover não cobram.
    const movida = await chamar<{ to_location_id: string; units: number }>(wms.moveWarehouseBox, "arm", {
      customer_code: CAIXAS,
      box_code: caixa,
      from_location_id: "Z-01",
      to_location_id: "Z-02",
      idempotency_key: "regua-mover",
    });
    assert.deepEqual([movida.to_location_id, movida.units], ["Z-02", 9]);
    const depoisDoMover = await previa({ competencia, customer_code: CAIXAS });
    assert.deepEqual(["1", "2", "3"].map((id) => linhas(depoisDoMover).get(id)?.qtde ?? 0), [10, 0, 1]);
    assert.equal(depoisDoMover.total_cents, 1050);
    // Um comprovante corrigido muda a versão, mesmo sem mudar a quantia cobrada.
    const documento = db.collection("movements").doc(referencia.id);
    await documento.update({ occurred_at: new Date(Date.parse(referencia.date!) + 1).toISOString() });
    const corrigida = await previa({ competencia, customer_code: CAIXAS });
    assert.equal(corrigida.total_cents, depoisDoMover.total_cents);
    assert.notEqual(corrigida.review_version, depoisDoMover.review_version);
    await recusa(salvarManual({
      competencia, customer_code: CAIXAS, expected_review_version: depoisDoMover.review_version, review_items: [],
    }), "failed-precondition", "STALE_REVIEW");
  });
});

describe("a quantidade salva de um item que saiu da tabela", () => {
  it("a emissão recusa e nada se emite; salvar as quantidades de novo libera", async () => {
    await abrirSetembro();
    // A hora extra (item 7, 2,5 salvas) sai da Tabela de preços antes da emissão.
    await db.collection("billing_price_list").doc("btg_7").update({ ativo: false });
    assert.equal((await previa({ competencia: SETEMBRO })).total_cents, TOTAL_BTG - 833);
    await recusa(emitir({ competencia: SETEMBRO }), "failed-precondition", "MANUAL_ITEM_NOT_BILLED");
    assert.equal((await db.collection("billing_periods").doc(ID_BTG).get()).get("status"), "aberto");
    assert.equal((await db.collection("client_invoices").doc(ID_BTG).get()).exists, false);

    // A tela salva só os itens da tabela: salvar de novo tira a quantidade velha.
    await salvarManual({ competencia: SETEMBRO, idempotency_key: "sem-a-hora-extra", items: [] });
    assert.equal((await emitir({ competencia: SETEMBRO })).invoice.total_cents, TOTAL_BTG - 833);
  });
});

describe("o isolamento", () => {
  it("cada cliente fatura o dele, no documento dele", async () => {
    // Safra: só a entrada de 30 peças × 1,00. O valor da mercadoria entra na
    // prévia, mas a LPU dele não tem ad valorem.
    const safra = await previa({ competencia: SETEMBRO, customer_code: SAFRA });
    assert.equal(safra.custo_estoque, 100000);
    assert.deepEqual([...linhas(safra).keys()], ["1"]);
    assert.equal(linhas(safra).get("1")?.qtde, 30);
    assert.equal(safra.total_cents, 3000);
    const foto = await db.collection("billing_operational_snapshots").doc(ID_SAFRA).get();
    assert.deepEqual(foto.get("usage"), {
      custo_estoque: 100000,
      entradas_pecas: 30,
      saidas_pecas: 0,
      movimentacoes: 1,
    });

    await salvarManual({ competencia: SETEMBRO, customer_code: SAFRA, idempotency_key: "safra", items: [] });
    await emitir({ competencia: SETEMBRO, customer_code: SAFRA });
    const portal = await db.collection("client_invoices").doc(ID_SAFRA).get();
    assert.equal(portal.get("customer_code"), SAFRA);
    assert.equal(portal.get("total_cents"), 3000);
    assert.equal((await db.collection("billing_periods").doc(ID_SAFRA).get()).get("status"), "emitido");

    // A BTG segue aberta e sem a hora extra: 75,08 − 8,33 = 66,75.
    assert.equal((await db.collection("client_invoices").doc(ID_BTG).get()).exists, false);
    assert.equal((await db.collection("client_invoices").doc(SETEMBRO).get()).exists, false);
    const btg = await previa({ competencia: SETEMBRO });
    assert.equal(btg.status, "aberto");
    assert.equal(btg.total_cents, TOTAL_BTG - 833);
  });
});

describe("quem fatura", () => {
  it("o armazém e o cliente não veem a prévia; o suporte vê e não grava", async () => {
    await recusa(previa({ competencia: SETEMBRO }, "arm"), "permission-denied");
    await recusa(emitir({ competencia: SETEMBRO }, "arm"), "permission-denied");
    await recusa(previa({ competencia: SETEMBRO }, "cli"), "permission-denied");
    await recusa(pagar({ competencia: SETEMBRO }, "cli"), "permission-denied");
    await recusa(previa({ competencia: SETEMBRO }, "sem-perfil"), "permission-denied");
    await recusa(chamar(wms.getBillingPreview, null, { competencia: SETEMBRO }), "unauthenticated");

    assert.equal((await previa({ competencia: SETEMBRO }, "sup")).total_cents, TOTAL_BTG - 833);
    await recusa(
      salvarManual({ competencia: SETEMBRO, idempotency_key: "sup", items: [] }, "sup"),
      "permission-denied",
    );
    await recusa(chamar(wms.emitBillingInvoice, "sup", { competencia: SETEMBRO }), "permission-denied");
    await recusa(chamar(wms.emitBillingInvoice, "fin", { competencia: SETEMBRO }), "permission-denied");
    assert.equal((await previa({ competencia: SETEMBRO }, "fin")).emission.can_emit, false);
    await recusa(pagar({ competencia: SETEMBRO }, "sup"), "permission-denied");

    assert.equal((await db.collection("billing_periods").get()).size, 0);
    assert.equal((await db.collection("client_invoices").get()).size, 0);
  });
});

describe("o ajuste manual da fatura", () => {
  const ajustar = async (adjustments: Array<{ id: string; description: string; cents: number }>, chave: string, uid = "fin") =>
    chamar<{ ok: boolean; status: string; review_version: string; total_cents: number }>(
      wms.saveBillingAdjustments, uid, await withVersion({ competencia: SETEMBRO, idempotency_key: chave, adjustments }, uid));

  it("soma o desconto e o acréscimo no total, na prévia e na fatura emitida, e grava o evento", async () => {
    await abrirSetembro();
    const antes = await previa({ competencia: SETEMBRO });
    const feito = await ajustar([
      { id: "a1", description: "Crédito de outubro", cents: -1000 },
      { id: "a2", description: "Reentrega do pedido 4821", cents: 250 },
    ], "ajuste-1");
    assert.equal(feito.total_cents, antes.total_cents - 750);

    const depois = await previa({ competencia: SETEMBRO });
    assert.equal(depois.total_cents, antes.total_cents - 750);
    assert.notEqual(depois.review_version, antes.review_version);
    const grupo = depois.grupos.find((g) => g.grupo === "ajustes");
    assert.equal(grupo?.total_cents, -750);
    assert.deepEqual(grupo?.itens.map((l) => [l.item, l.total_cents]), [["Crédito de outubro", -1000], ["Reentrega do pedido 4821", 250]]);
    assert.deepEqual((depois as unknown as { ajustes: unknown[] }).ajustes.length, 2);

    const evento = await db.collection("events").where("type", "==", "billing.adjustments_saved").get();
    assert.equal(evento.size, 1);
    assert.equal(evento.docs[0].get("payload.added").length, 2);

    const emitida = await emitir({ competencia: SETEMBRO });
    assert.equal(emitida.invoice.total_cents, antes.total_cents - 750);
    const portal = await db.collection("client_invoices").doc(ID_BTG).get();
    assert.equal(portal.get("total_cents"), antes.total_cents - 750);
    const linhasDoPortal = (portal.get("lines") ?? []) as Array<{ item: string; total_cents: number }>;
    assert.ok(linhasDoPortal.some((l) => l.item === "Crédito de outubro" && l.total_cents === -1000));
  });

  it("editar e remover trocam a lista inteira; a mesma chave não grava duas vezes", async () => {
    await abrirSetembro();
    const antes = await previa({ competencia: SETEMBRO });
    await ajustar([{ id: "a1", description: "Crédito", cents: -500 }], "ajuste-2");
    await ajustar([{ id: "a1", description: "Crédito corrigido", cents: -300 }], "ajuste-3");
    assert.equal((await previa({ competencia: SETEMBRO })).total_cents, antes.total_cents - 300);
    await ajustar([], "ajuste-4");
    const limpo = await previa({ competencia: SETEMBRO });
    assert.equal(limpo.total_cents, antes.total_cents);
    assert.equal(limpo.grupos.some((g) => g.grupo === "ajustes"), false);
    assert.equal(await contar("events", "type", "billing.adjustments_saved"), 3);
  });

  it("recusa o ajuste que deixa o total negativo, valor zero e a competência já emitida", async () => {
    await abrirSetembro();
    const total = (await previa({ competencia: SETEMBRO })).total_cents;
    await recusa(ajustar([{ id: "a1", description: "Crédito enorme", cents: -(total + 1) }], "ajuste-5"), "failed-precondition", "NEGATIVE_TOTAL");
    await assert.rejects(ajustar([{ id: "a1", description: "Nada", cents: 0 }], "ajuste-6"));
    await recusa(ajustar([{ id: "a1", description: "Igual", cents: 1 }, { id: "a1", description: "Repetido", cents: 2 }], "ajuste-7"), "invalid-argument");
    assert.equal(await contar("events", "type", "billing.adjustments_saved"), 0);

    await emitir({ competencia: SETEMBRO });
    await recusa(chamar(wms.saveBillingAdjustments, "fin", {
      competencia: SETEMBRO, idempotency_key: "ajuste-8", adjustments: [{ id: "a1", description: "Tarde", cents: -100 }],
    }), "failed-precondition", "PERIOD_NOT_OPEN");
  });

  it("só a administração e o financeiro gravam", async () => {
    await abrirSetembro();
    await recusa(chamar(wms.saveBillingAdjustments, "sup", {
      competencia: SETEMBRO, idempotency_key: "ajuste-9", adjustments: [{ id: "a1", description: "Não", cents: -100 }],
    }), "permission-denied");
  });
});

describe("o preço pela tabela do Comercial (parte 7.3a)", () => {
  const precos = (lista: Record<string, string>) =>
    Object.fromEntries(Object.entries(lista).map(([item, preco]) => [item, { codigo: "", descricao_cliente: "", preco }]));
  const tabelas = async (extra: Array<[string, Record<string, unknown>]> = []) => {
    const lote = db.batch();
    for (const [id, tabela] of [
      ["pt_a", { customer_code: BTG, contract_id: null, variante: "Armazenagem", vigente_de: "2026-01-01", vigente_ate: "2026-09-15", status: "encerrada", precos: precos({ lpu_entrada: "1.0000", lpu_hora: "3.0000" }) }],
      ["pt_b", { customer_code: BTG, contract_id: null, variante: "Armazenagem", vigente_de: "2026-09-16", vigente_ate: null, status: "ativa", precos: precos({ lpu_entrada: "1.5000", lpu_hora: "4.0000" }) }],
      ["pt_safra", { customer_code: SAFRA, contract_id: null, variante: "Armazenagem", vigente_de: "2026-01-01", vigente_ate: null, status: "ativa", precos: precos({ lpu_entrada: "9.0000", lpu_hora: "9.0000" }) }],
      ...extra,
    ] as Array<[string, Record<string, unknown>]>) {
      lote.set(db.collection("price_tables").doc(id), tabela);
    }
    await lote.commit();
  };
  const ligar = async (doc: string, lpuItemId: string) =>
    db.collection("billing_price_list").doc(doc).update({ lpu_item_id: lpuItemId });

  /**
   * A tabela vigente em 30/09 é a pt_b: entradas 27 × 1,50 = 40,50 e a hora
   * extra 2,5 × 4,00 = 10,00, no lugar de 33,75 e 8,33. O resto não muda:
   * 75,08 − 33,75 + 40,50 − 8,33 + 10,00 = 83,50.
   */
  const COM_A_TABELA = TOTAL_BTG - 3375 + 4050 - 833 + 1000;

  it("o item ligado tira o preço da tabela vigente no último dia; o resto calcula igual", async () => {
    await tabelas();
    await ligar("btg_2", "lpu_entrada");
    await ligar("btg_7", "lpu_hora");
    // O ad valorem ligado segue com a taxa do billing_config.
    await ligar("btg_1", "lpu_sem_preco");
    await abrirSetembro();

    const resultado = await previa({ competencia: SETEMBRO });
    const porItem = linhas(resultado);
    assert.deepEqual(
      [porItem.get("2")?.valor_unit, porItem.get("2")?.total_cents, (porItem.get("2") as Record<string, unknown>)?.tabela_id],
      [1.5, 4050, "pt_b"],
    );
    assert.deepEqual([porItem.get("7")?.valor_unit, porItem.get("7")?.total_cents], [4, 1000]);
    assert.deepEqual([porItem.get("1")?.valor_unit, porItem.get("1")?.total_cents], [0.004, 530]);
    assert.equal("tabela_id" in (porItem.get("3") as object), false);
    assert.equal(resultado.total_cents, COM_A_TABELA);

    const emitida = await emitir({ competencia: SETEMBRO });
    assert.equal(emitida.invoice.total_cents, COM_A_TABELA);
    const foto = (await db.collection("billing_periods").doc(ID_BTG).get()).get("invoice_snapshot.linhas") as Array<Record<string, unknown>>;
    assert.equal(foto.find((linha) => linha.price_list_id === 2)?.tabela_id, "pt_b");
  });

  it("ligado à tabela com o preço de hoje, a fatura é a mesma (o que a passagem da 7.3b grava)", async () => {
    // A tabela que a exportação gera: o preço de cada item igual ao do WMS, desde 01/09.
    await db.collection("price_tables").doc("pt_hoje").set({
      customer_code: BTG,
      contract_id: null,
      variante: "Armazenagem",
      vigente_de: "2026-09-01",
      vigente_ate: null,
      status: "ativa",
      precos: precos({ lpu_entrada: "1.25", lpu_saida: "2.1", lpu_mov: "0.5", lpu_pallet: "15", lpu_hora: "3.333" }),
    });
    for (const [doc, lpu] of [["btg_2", "lpu_entrada"], ["btg_3", "lpu_saida"], ["btg_4", "lpu_mov"], ["btg_5", "lpu_pallet"], ["btg_7", "lpu_hora"]]) await ligar(doc, lpu);
    await abrirSetembro();
    const resultado = await previa({ competencia: SETEMBRO });
    assert.equal(resultado.total_cents, TOTAL_BTG);
    assert.equal(resultado.total, 75.08);
    assert.deepEqual(
      [...linhas(resultado).values()].map((linha) => (linha as Record<string, unknown>).tabela_id ?? null),
      [null, "pt_hoje", "pt_hoje", "pt_hoje", "pt_hoje", "pt_hoje"],
    );
  });

  it("o mesmo item na tabela do outro cliente não vale para este", async () => {
    await tabelas();
    await ligar("btg_2", "lpu_entrada");
    await db.collection("price_tables").doc("pt_b").delete();
    await db.collection("price_tables").doc("pt_a").update({ vigente_ate: "2026-08-31" });
    await recusa(previa({ competencia: SETEMBRO }), "failed-precondition", "PRICE_NOT_IN_TABLE");
  });

  it("sem a tabela com o item, ou com duas no mesmo dia, a conta recusa e nada se emite", async () => {
    await tabelas([["pt_n", { customer_code: BTG, contract_id: null, variante: "Noturna", vigente_de: "2026-01-01", vigente_ate: null, status: "ativa", precos: precos({ lpu_entrada: "2.0000" }) }]]);
    await abrirSetembro();
    await ligar("btg_3", "lpu_saida");
    await assert.rejects(previa({ competencia: SETEMBRO }), (error: unknown) => {
      const erro = error as { code?: string; message?: string; details?: { billing_code?: string } };
      assert.equal(erro.details?.billing_code, "PRICE_NOT_IN_TABLE");
      assert.equal(erro.message, "O item Saída por peça não tem preço numa tabela do Comercial vigente em 30/09/2026.");
      return true;
    });
    // O uso do mês fechado congela mesmo sem o preço.
    assert.equal((await db.collection("billing_operational_snapshots").doc(ID_BTG).get()).get("mode"), "frozen");
    await db.collection("billing_price_list").doc("btg_3").update({ lpu_item_id: null });
    await ligar("btg_2", "lpu_entrada");
    await recusa(emitir({ competencia: SETEMBRO }), "failed-precondition", "PRICE_TABLE_AMBIGUOUS");
    assert.equal((await db.collection("billing_periods").doc(ID_BTG).get()).get("status"), "aberto");
  });

  it("o preço do item ligado não se muda no WMS", async () => {
    await ligar("btg_2", "lpu_entrada");
    const mudar = (valor: number, chave: string) =>
      chamar(wms.mutateManagedEntity, "fin", {
        resource: "billing_price_list",
        action: "update",
        id: "btg_2",
        idempotency_key: chave,
        data: { valor_unit: valor },
      });
    await recusa(mudar(2, "m-1"), "failed-precondition");
    assert.equal((await db.collection("billing_price_list").doc("btg_2").get()).get("valor_unit"), 1.25);
  });
});



describe("tabela de preços e taxa pelo cliente ativo", () => {
  it("grava item e configuração no cliente escolhido e recusa alterar um item alheio", async () => {
    const account = SAFRA;
    const mutate = (resource: string, action: string, id: string, data: Record<string, unknown>) =>
      chamar(wms.mutateManagedEntity, "fin", { resource, action, id, data, idempotency_key: [resource, action, id, JSON.stringify(data)].join("-") });
    await mutate("billing_price_list", "create", "tarifa-piloto", {customer_code: account, item: "Manual", valor_unit: 19});
    const row = db.doc("billing_price_list/tarifa-piloto");
    assert.equal((await row.get()).get("customer_code"), account);
    await recusa(mutate("billing_price_list", "update", "tarifa-piloto", {customer_code: BTG, valor_unit: 99}), "failed-precondition");
    assert.equal((await row.get()).get("valor_unit"), 19);
    const global = db.doc("billing_config/default");
    const old = (await global.get()).data();
    const scoped = db.doc("billing_config/" + customerBillingConfigId(account));
    await scoped.set({customer_code: account, operational_policy: {insured_stock_ids: ["central"], max_supply_weight_kg: 22}});
    const selectedPolicy = {sources: ["inventario_pecas"], vigente_de: "2026-09", vigente_ate: "2026-12"};
    await mutate("billing_config", "update", "default", {customer_code: account, ad_valorem_rate: 0.016, operational_policy: selectedPolicy});
    assert.deepEqual((await scoped.get()).get("operational_policy"), {...selectedPolicy, insured_stock_ids: ["central"], max_supply_weight_kg: 22});
    await recusa(mutate("billing_config", "update", "default", {customer_code: account, operational_policy: {sources:["fonte_inexistente"]}}), "invalid-argument");
    await recusa(mutate("billing_config", "update", "default", {customer_code: account, operational_policy: {sources:["inventario_pecas"], vigente_de: "2027-01", vigente_ate: "2026-12"}}), "invalid-argument");
    assert.deepEqual((await global.get()).data(), old);
    assert.equal((await db.doc("billing_config/" + customerBillingConfigId(account)).get()).get("ad_valorem_rate"), 0.016);
    assert.equal((await previa({competencia: SETEMBRO, customer_code: account})).ad_valorem_rate, 0.016);
    assert.equal((await previa({competencia: SETEMBRO, customer_code: BTG})).ad_valorem_rate, old?.ad_valorem_rate);
  });
});

it("a edição financeira preserva o corte e a seleção de fontes herdadas até desmarcar o serviço", async () => {
  const account = "DEMO-VIGENCIA-COBRANCA";
  const config = db.collection("billing_config").doc(customerBillingConfigId(account));
  const marker = {
    effective_month: "2026-09",
    previous_policy: null,
    lines: [{document_id: "rota-sp", auto_source:null, unidade:"Serviço", source:"abastecimento_sp"}],
    inherited_sources: ["ad_valorem"],
  };
  const sources = ["ad_valorem", "abastecimento_sp"];
  await config.set({customer_code:account, operational_policy:{sources}, supply_activation:marker});
  const save = (id: string, settings: Record<string, unknown>) => chamar(wms.mutateManagedEntity,"fin",{
    resource:"billing_config",action:"update",id:"default",idempotency_key:id,
    data:{customer_code:account,...settings},
  });
  await save("ajustar-taxas",{ad_valorem_rate:0.009, operational_policy:{sources}});
  assert.deepEqual((await config.get()).get("supply_activation"),marker);
  await save("desmarcar", {operational_policy:{sources:["abastecimento_sp"]}});
  assert.deepEqual((await config.get()).get("supply_activation"),{...marker,inherited_sources:[]});
  await save("marcar", {operational_policy:{sources}});
  assert.deepEqual((await config.get()).get("supply_activation"),{...marker,inherited_sources:[]});
  assert.deepEqual((await loadBillingCustomerSettings(db,account,"2026-10")).measuredSources,sources);
  assert.deepEqual((await loadBillingCustomerSettings(db,account,"2026-08")).measuredSources,[]);
});
