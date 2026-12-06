"use strict";

const assert = require("node:assert/strict");
const zapOrigin = "https://dute-zap-368642218894.southamerica-east1.run.app";

async function run(ctx) {
  const scope = { customer_code: ctx.customerCode };
  const title = "Evento de demonstração " + ctx.runId;
  let edition;
  for (const collection of ["client_events", "client_event_editions", "client_event_prices"]) {
    ctx.trackQuery(collection, "customer_code", ctx.customerCode);
  }
  await ctx.step("eventos-criar-e-reabrir-rascunho", async () => {
    const draft = { ...scope, name: title, idempotency_key: ctx.marker + "-evento",
      patch: { onde: { local: "Sala de treinamento" } } };
    edition = await ctx.call("store", "saveEventEdition", draft);
    assert.equal(edition.created, true);
    assert.equal(edition.edition.status, "rascunho");
    const reopened = await ctx.call("store", "saveEventEdition", draft);
    assert.equal(reopened.id, edition.id);
    assert.equal(reopened.created, false);
    const changed = await ctx.call("store", "saveEventEdition", { ...scope, id: edition.id,
      expected_edicao: edition.edicao, patch: { onde: { local: "Sala de demonstração" } } });
    assert.equal(changed.edition.onde.local, "Sala de demonstração");
    const count = await ctx.db.collection("client_event_editions").where("customer_code","==",ctx.customerCode).get();
    assert.equal(count.docs.filter(doc=>doc.id===edition.id && doc.get("status")==="rascunho").length,1);
  }, "store");
  if (edition?.id) {
    await ctx.step("eventos-consultar-edicao-no-portal", async () => {
      const page = await ctx.page("store");
      await page.goto(ctx.baseURL + "/portal/eventos/edicao?id=" + encodeURIComponent(edition.id));
      const name = page.getByRole("textbox", { name: /Nome do evento/i });
      await name.waitFor({state:"visible", timeout:20000});
      await page.waitForFunction((expected) => document.querySelector("#evento-nome")?.value === expected, title, {timeout:15000});
    }, "store");
  }
  const conversationId = ctx.marker + "-consulta";
  for (const collection of ["agent_messages","agent_usage"]) {
    ctx.trackQuery(collection, "conversation_id", conversationId);
  }
  ctx.track("agent_conversations/" + conversationId);
  await ctx.step("agente-consultar-estoque-no-portal", async () => {
    const response = await ctx.call("store", "chatWithAgentDute", {
      stock_id: ctx.storeId, conversation_id: conversationId,
      message: "Como consulto a disponibilidade dos itens do meu estoque no portal? Só preciso das orientações de navegação."
    });
    assert.equal(response.conversation.id, conversationId);
    assert.equal(response.conversation.customer_code, ctx.customerCode);
    const answer = response.messages.find(m=>m.role==="assistant");
    assert.ok(typeof answer?.content === "string" && answer.content.trim().length > 0);
    assert.ok(!answer.draft);
  }, "store");
  await ctx.step("documentos-abrir-no-portal", async () => {
    const page = await ctx.page("store");
    await page.goto(ctx.baseURL + "/portal/documentos");
    await page.getByRole("heading",{name:/Documentos/i}).first().waitFor({state:"visible", timeout:20000});
  }, "store");
  await ctx.step("painel-tv-consultar-quadro-da-sala", async () => {
    const board = await ctx.call("painel", "getRoomBoard", {});
    assert.ok(board.gerado_em);
    assert.ok(Array.isArray(board.ordens));
  }, "painel");
  await ctx.step("painel-tv-entrar-com-perfil-dedicado", async () => {
    const page = await ctx.page("painel");
    if (new URL(page.url()).pathname !== "/tv") {
      await page.goto(ctx.baseURL + "/tv", {waitUntil:"domcontentloaded"});
    }
    await page.getByRole("heading",{name:"Sala de Operações"}).waitFor({state:"visible",timeout:35000});
    await page.getByText("OS hoje", {exact:true}).first().waitFor({state:"visible",timeout:35000});
  }, "painel");
  const searched = await ctx.step("zap-entrar-e-pesquisar-no-painel", async () => {
    const page = await ctx.page("zap",zapOrigin);
    await page.getByRole("heading",{name:"Conversas",exact:true}).waitFor({state:"visible",timeout:20000});
    const search = page.getByPlaceholder("Buscar conversas");
    await search.fill(ctx.marker);
    await page.getByText(/nenhuma conversa/i).first().waitFor({state:"visible",timeout:15000});
  }, "zap");
  if (searched) await ctx.step("zap-confirmar-registro-de-entrada", async () => {
    // A interface registra a entrada em paralelo à abertura do painel.
    const query = ctx.db.collection("zap_access").where("uid","==",ctx.users.zap.uid);
    const end = Date.now() + 40000;
    while (Date.now() < end) {
      const audit = await query.get();
      if (audit.docs.some(doc=>doc.get("action")==="entered")) return;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.fail("Entrada sem registro no intervalo do ensaio");
  }, "zap");
}
module.exports = {run};
