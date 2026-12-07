"use strict";

const assert = require("node:assert/strict");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

// Preços de ensaio independentes da configuração comercial do cliente.
const boxRate = { id: 8402, item: "Recebimento do ensaio por caixa", unidade: "Caixa", valor_unit: 4.25, auto_source: "recebimento_caixas" };
const pieceRate = { id: 8403, item: "Recebimento do ensaio por peça", unidade: "Peça", valor_unit: 0.37, auto_source: "mov_entrada_pecas" };

function checkRate(result, rate, expected) {
  const rows = result.grupos.flatMap(group => group.itens).filter(row => row.price_list_id === rate.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].auto, true);
  assert.equal(rows[0].auto_source, rate.auto_source);
  const quantity = expected.reduce((sum, document) => sum + document.quantity, 0);
  const cents = quantity * Math.round(rate.valor_unit * 100);
  assert.equal(rows[0].qtde, quantity);
  assert.equal(rows[0].valor_unit, rate.valor_unit);
  assert.equal(rows[0].total_cents, cents);
  const evidence = result.evidence[rate.auto_source];
  assert.equal(evidence.status, "verified");
  assert.equal(evidence.unresolved_count, 0);
  assert.equal(evidence.references.length, expected.length);
  for (const document of expected) {
    const found = evidence.references.find(ref => ref.id === document.id);
    assert.ok(found, "Documento de origem ausente");
    for (const [field, value] of Object.entries(document)) assert.equal(found[field], value);
  }
  return cents;
}

async function auditReceiptBilling(ctx, perLineReceipt, supplier) {
  const fixture = spec(ctx.runId);
  assert.equal(ctx.marker, fixture.marker);
  assert.equal(ctx.customerCode, fixture.customerCode);
  assert.equal(perLineReceipt.get("customer_code"), ctx.customerCode);
  assert.deepEqual(supplier, fixture.fornecedor);
  const { customerBillingConfigId } = await import("../../functions/wms/lib/domain/billing-customer-policy.js");
  const { freightMonth } = await import("../../functions/wms/lib/api/shared/freight-supply.js");
  const customer = ctx.customerCode;
  const receipts = [];
  const rates = [boxRate, pieceRate];
  await ctx.create("billing_config/" + customerBillingConfigId(customer), {
    customer_code: customer, ad_valorem_rate: 0,
    operational_policy: { sources: rates.map(rate => rate.auto_source) },
  });
  for (const rate of rates) {
    await ctx.create("billing_price_list/" + ctx.marker + "-receber-" + rate.id, {
      ...rate, customer_code: customer, grupo: "Recebimento", ordem: rate.id, ativo: true,
    });
  }
  ctx.trackQuery("billing_operational_snapshots", "customer_code", customer);

  async function addReceipt(receipt, stock, boxes, quantities) {
    assert.equal(receipt.get("customer_code"), customer);
    assert.equal(receipt.get("stock_id"), stock);
    assert.equal(receipt.get("status"), "received");
    const month = freightMonth(receipt.get("received_at"));
    assert.match(month, /^\d{4}-\d{2}$/);
    const movements = await ctx.db.collection("movements").where("receipt_id", "==", receipt.id).get();
    assert.deepEqual(movements.docs.map(doc => doc.get("quantity")).sort((a, b) => a - b), quantities);
    const origin = { stock_id: stock, receipt_number: receipt.get("receipt_number") };
    const units = [];
    for (const doc of movements.docs) {
      assert.equal(doc.get("stock_id"), stock);
      assert.equal(doc.get("customer_code"), customer);
      assert.equal(doc.get("source"), "wms_receiving");
      units.push({ ...origin, receipt_id: receipt.id, id: doc.id, quantity: doc.get("quantity") });
    }
    const volumes = { ...origin, id: receipt.id, invoice_number: receipt.get("invoice_number"), quantity: boxes };
    receipts.push({ month, volumes, units });
    return month;
  }

  async function preview(month) {
    const expected = receipts.filter(receipt => receipt.month === month);
    const result = await ctx.call("financeiro", "getBillingPreview", { customer_code: customer, competencia: month });
    assert.equal(result.status, "aberto");
    assert.equal(result.fatura_id, null);
    const boxes = checkRate(result, boxRate, expected.map(receipt => receipt.volumes));
    const pieces = checkRate(result, pieceRate, expected.flatMap(receipt => receipt.units));
    assert.equal(result.total_cents, boxes + pieces);
    assert.ok(result.review_version);
    return result.review_version;
  }

  const firstMonth = await addReceipt(perLineReceipt, ctx.institutionalId, 2, [2, 3]);
  const firstVersion = await preview(firstMonth);

  // A outra NF é da STORE. Leituras por caixa já iniciadas só entram na prévia
  // depois da conclusão, inclusive quando uma etiqueta foi lida duas vezes.
  const boxReceipt = ctx.db.collection("inbound_receipts").doc(supplier.receiptId);
  const draft = await boxReceipt.get();
  assert.equal(draft.get("customer_code"), customer);
  assert.equal(draft.get("status"), "created");
  assert.equal(draft.get("invoice_number"), supplier.invoiceNumber);
  const warehouse = (action, key, data = {}) => ctx.call("wms", action, {
    customer_code: customer, receipt_id: boxReceipt.id, idempotency_key: ctx.marker + "-volume-" + key, ...data,
  });
  const scanBox = (index, key) => warehouse("startInboundBox", key, {
    supplier_box_code: supplier.boxCodes[index], expected_boxes: 2,
  });
  const boxes = [];
  for (const [n, label] of supplier.boxCodes.entries()) {
    const { box } = await scanBox(n, "ler-" + n);
    assert.equal(box.supplier_box_code, label);
    boxes.push(box.code);
  }
  assert.equal(new Set(boxes).size, 2);
  assert.equal((await scanBox(0, "reler")).box.code, boxes[0]);
  for (const [i, box_code] of boxes.entries()) {
    let scan;
    const units = i === 0 ? 2 : 1;
    for (let n = 1; n <= units; n++) {
      const read = () => warehouse("scanInboundBoxPiece", "peca-" + i + "-" + n, { box_code, barcode: supplier.barcode });
      scan = await read();
      assert.equal(scan.draft_unit_count, n);
      if (n === 1) assert.equal((await read()).draft_unit_count, n);
    }
    await warehouse("setInboundBoxState", "fechar-" + i, {
      action: "close", box_code, expected_revision: scan.conference_revision,
      length_m: 0.4, width_m: 0.3, height_m: 0.2, gross_weight_kg: 3,
    });
  }
  assert.equal(await preview(firstMonth), firstVersion);
  const finish = () => warehouse("completeInboundBoxReceipt", "concluir", { expected_status: "created" });
  await finish();
  await finish();
  const month = await addReceipt(await boxReceipt.get(), ctx.storeId, 2, [3]);
  const version = await preview(month);
  assert.equal(await preview(month), version);
  const invoices = await ctx.db.collection("client_invoices").where("customer_code", "==", customer).get();
  assert.ok(invoices.docs.every(doc => !receipts.some(r => r.month === doc.get("competencia"))));
  return month;
}

async function auditReceiptBillingMobile(ctx, month, supplier) {
  const page = await ctx.page("financeiro");
  const previous = page.viewportSize();
  const url = new URL("/faturamento", ctx.baseURL);
  url.searchParams.set("competencia", month);
  try {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      assert.equal(new URL(page.url()).origin, url.origin);
      for (const rate of [boxRate, pieceRate]) {
        const card = page.getByRole("article", { name: rate.item, exact: true });
        await card.locator("summary").filter({ hasText: /^Ver origem$/ }).click({ timeout: 35000 });
        const reference = rate === boxRate ? "NF " + supplier.invoiceNumber : "Recebimento " + supplier.receiptNumber;
        await card.getByRole("listitem").filter({ hasText: reference }).first().waitFor();
        const fits = await card.evaluate(el => {
          const viewport = document.documentElement.clientWidth;
          return [el, ...el.querySelectorAll("h3, dd, summary, li")].every(part => {
            const rect = part.getBoundingClientRect();
            return !rect.width || (rect.left >= -1 && rect.right <= viewport + 1 && part.scrollWidth <= part.clientWidth + 1);
          });
        });
        assert.ok(fits, "Valor ou origem excedeu a largura do celular");
        await ctx.capture(page, "recebimento-" + rate.auto_source + "-" + width, card);
      }
    }
  } finally {
    if (previous) await page.setViewportSize(previous);
  }
}

module.exports = { auditReceiptBilling, auditReceiptBillingMobile };
