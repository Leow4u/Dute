"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

async function testarImpactoDoRetorno(ctx, ontem, inicio, fim) {
  const { eventReservationRef } = await import("../../functions/wms/lib/domain/event-calendar.js");
  const fixture = spec(ctx.runId);
  assert.equal(ctx.customerCode, fixture.customerCode);
  assert.equal(ctx.marker, fixture.marker);
  assert.equal(ctx.storeId, "store");
  const escopo = { customer_code: ctx.customerCode, stock_id: ctx.storeId };
  const sku = "QA-" + ctx.runId.toUpperCase() + "-RETORNO";
  const item = { sku_code: sku, client_item_code: sku, product_name: "Painel de treinamento", quantity: 1 };
  const solicitacao = ctx.marker + "-retorno";
  const proxima = ctx.marker + "-proxima";
  const edicaoId = (pedido) => "ced_" + createHash("sha256").update(pedido).digest("hex").slice(0, 16);
  const nomeProxima = "Próxima feira " + ctx.runId;
  const agenda = (pedido) => eventReservationRef(ctx.db, pedido, sku);
  const lerFaltas = async () => {
    const { items } = await ctx.call("wms", "listScheduledStockEvents", escopo);
    return items.filter((entrada) => entrada.sku_code === sku).map((entrada) => [entrada.event_edition_id, entrada.deficit_qty]);
  };

  // O ponto de partida reproduz um despacho já entregue e outra edição agendada para depois.
  // O recebimento e a leitura da falta passam pelas mesmas funções usadas pelas telas.
  const preparou = await ctx.step("reservas-identificar-proxima-feira-com-retorno-atrasado", async () => {
    for (const colecao of ["returns", "return_items"]) ctx.trackQuery(colecao, "customer_code", ctx.customerCode);
    const pedido = "ord_" + solicitacao;
    for (const [id, nome, de, ate, saiu] of [
      [solicitacao, "Feira anterior " + ctx.runId, ontem, ontem, true],
      [proxima, nomeProxima, inicio, fim, false],
    ]) {
      const edicao = edicaoId(id);
      await ctx.create("client_event_editions/" + edicao, {
        ...escopo, event_name: nome, event_id: id, edicao: 1, status: saiu ? "no_evento" : "confirmado",
        separar_ate: de, itens: [{ ...item, foi: saiu ? 1 : null }], itens_total: 1, pecas_total: 1,
        cronograma: [{ id: "retorno", tipo: "retorno_ao_estoque", previsto: { data: ate } }],
        pedido: { request_id: id, order_id: saiu ? pedido : null },
      });
      await ctx.create(agenda(id).path, {
        ...escopo, sku_code: sku, event_id: id, event_edition_id: edicao, event_name: nome, quantity: 1,
        separation_date: de, return_date: ate, return_buffer_days: 1,
        status: saiu ? "dispatched" : "scheduled", outstanding_qty: saiu ? 1 : 0, physical_qty: 0,
      });
    }
    await ctx.create("orders/" + pedido, { ...escopo, status: "ENTREGUE", event_period_dispatched: true });
    await ctx.create("customer_requests/" + solicitacao, { ...escopo, order_id: pedido });
    await ctx.create("client_request_status/" + solicitacao, { ...escopo, order_id: pedido });
    assert.deepEqual(await lerFaltas(), [[edicaoId(proxima), 1]]);
    const previa = await ctx.call("store", "previewEventReservation", { customer_code: ctx.customerCode, edition_id: edicaoId(proxima) });
    assert.ok(previa.conflicts.some((entrada) => entrada.event_id === solicitacao && entrada.overdue));
  }, "wms");
  if (!preparou) return;

  await ctx.step("reservas-ver-na-ficha-evento-afetado-pela-avaria", async () => {
    const retorno = await ctx.call("wms", "receiveEventReturn", {
      edition_id: edicaoId(solicitacao), chegou_em: new Date().toISOString(), idempotency_key: solicitacao + "-avaria",
      itens: [{ sku_code: sku, voltou: 0, avariadas: 1 }],
    });
    assert.equal(retorno.status, "retornado");
    assert.equal(retorno.avariadas, 1);
    assert.equal(retorno.guardas.length, 0);
    assert.equal((await ctx.db.doc("returns/" + retorno.return_id).get()).get("qty_pending_disposition"), 1);
    assert.deepEqual(await lerFaltas(), [[edicaoId(proxima), 1]]);
    const page = await ctx.page("wms");
    await page.goto(ctx.baseURL + "/eventos/edicao?id=" + edicaoId(solicitacao), { waitUntil: "domcontentloaded" });
    const aviso = page.locator("section").filter({ has: page.getByRole("heading", { name: "Outros eventos com saldo insuficiente", exact: true }) });
    const link = aviso.getByRole("link", { name: nomeProxima, exact: true });
    await link.waitFor({ timeout: 35000 });
    assert.equal(await link.getAttribute("href"), "/eventos/edicao?id=" + edicaoId(proxima));
    assert.match(await aviso.innerText(), /1 unidade em falta/);
    await ctx.capture(page, "reservas-evento-afetado-pela-avaria", aviso);
  }, "wms");
}

module.exports = { testarImpactoDoRetorno };
