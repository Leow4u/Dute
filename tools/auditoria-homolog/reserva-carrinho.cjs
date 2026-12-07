"use strict";

const assert = require("node:assert/strict");

const origin = "https://dute-app-368642218894.southamerica-east1.run.app";
const callable = "https://southamerica-east1-dute-homolog.cloudfunctions.net/createCustomerRequest";
const visible = { state: "visible", timeout: 35000 };

async function testarPedidoDaRoupa(ctx, { nomeEvento, inicio, fim, quantidade }) {
  assert.equal(new URL(ctx.baseURL).origin, origin);
  assert.match(ctx.runId, /^[a-z0-9][a-z0-9-]{0,35}$/);
  assert.equal(ctx.customerCode, "DEMO-LOCAL-" + ctx.runId.toUpperCase());
  assert.equal(ctx.marker, "DEMO-E2E-LOCAL-" + ctx.runId);
  assert.equal(ctx.storeId, "store");
  assert.equal(ctx.stockId, "store");
  const item = ctx.item;
  assert.match(item.sku, /^DEMO-[0-9A-F]{12}-000001$/);
  assert.equal(item.code, item.sku.slice(0, -7) + "-POL.M");
  assert.equal(item.name, "DEMO Camisa polo azul");
  assert.equal(typeof nomeEvento, "string");
  assert.ok(nomeEvento.trim());
  for (const day of [inicio, fim]) assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(inicio <= fim && Number.isSafeInteger(quantidade) && quantidade >= 1);
  const title = ctx.marker + "-pedido-avulso-roupa";
  const pedidos = ctx.db.collection("customer_requests").where("customer_code", "==", ctx.customerCode);
  const pedidoGravado = async () => (await pedidos.get()).docs.some((snap) => snap.get("title") === title);
  assert.equal(await pedidoGravado(), false, "O identificador do ensaio já foi usado por um pedido.");
  const page = await ctx.page("store");
  const botao = (where, name) => where.getByRole("button", { name, exact: true });
  await page.goto(origin + "/portal/estoque", { waitUntil: "domcontentloaded" });
  assert.equal(new URL(page.url()).origin, origin);
  const heading = page.getByRole("heading", { name: "Estoque · STORE", exact: true });
  const compact = botao(page, "Selecionar estoque");
  const choice = botao(page, "STORE");
  const group = botao(page, "Estoque");
  await heading.or(compact).or(choice).or(group).first().waitFor(visible);
  if (!(await heading.isVisible())) {
    if (await compact.isVisible()) {
      await compact.click();
      await page.getByRole("menuitem", { name: "STORE", exact: true }).click();
    } else {
      if (!(await choice.isVisible())) await group.click();
      await choice.click();
    }
  }
  await heading.waitFor(visible);
  await page.getByRole("textbox", { name: "Buscar por nome ou código", exact: true }).fill(item.code);
  const card = page.getByTestId("stock-card").filter({ hasText: item.name });
  await card.waitFor(visible);
  assert.equal(await card.count(), 1);
  const qty = card.getByRole("spinbutton", { name: /^Quantidade de / });
  await qty.waitFor(visible);
  assert.ok(Number(await qty.getAttribute("max")) >= quantidade, "A fixture deve ter saldo físico para o pedido.");
  await botao(page, "Abrir pedido com 0 peças").waitFor(visible);
  await qty.fill(String(quantidade));
  await qty.blur();
  assert.equal(await qty.inputValue(), String(quantidade));
  await botao(card, "Adicionar").click();
  const pieces = quantidade.toLocaleString("pt-BR") + (quantidade === 1 ? " peça" : " peças");
  await botao(page, "Abrir pedido com " + pieces).click();
  const drawer = page.getByRole("dialog", { name: "Seu pedido", exact: true });
  await drawer.waitFor(visible);
  await drawer.getByText(item.code, { exact: false }).waitFor(visible);
  assert.equal(await drawer.getByRole("spinbutton", { name: /^Quantidade de / }).inputValue(), String(quantidade));
  await drawer.getByLabel("Nome do pedido (opcional)", { exact: true }).fill(title);
  await drawer.getByLabel(/^Entregar em/).fill("Unidade DEMO de auditoria");

  // Observa exclusivamente o POST disparado pelo botão. O Admin SDK abaixo só lê
  // os pedidos do cliente da fixture, inclusive se o portal devolver sucesso indevido.
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === callable && r.request().method() === "POST" &&
      r.request().postDataJSON()?.data?.title === title, { timeout: 65000 }),
    botao(drawer, "Enviar pedido para a Dutelog").click(),
  ]);
  const body = response.request().postDataJSON().data;
  assert.equal(body.type, "retirada");
  assert.equal(body.stock_id, ctx.storeId);
  if (body.customer_code) assert.equal(body.customer_code, ctx.customerCode);
  assert.ok(!body.event_id && !body.event_edition_id);
  assert.ok(Array.isArray(body.items) && body.items.length > 0);
  assert.ok(body.items.every((row) => row.sku_code === item.sku && row.client_item_code === item.code));
  assert.equal(body.items.reduce((sum, row) => sum + row.quantity, 0), quantidade);
  assert.equal(await pedidoGravado(), false, "O pedido avulso foi aceito mesmo comprometendo o evento.");
  assert.equal(response.status(), 400);
  const envelope = await response.json();
  assert.equal(envelope.error?.status, "FAILED_PRECONDITION");
  const details = envelope.error.details;
  assert.equal(details?.code, "EVENT_PERIOD_CONFLICT");
  assert.equal(details.sku_code, item.sku);
  assert.equal(details.requested, quantidade);
  assert.ok(Number.isSafeInteger(details.available) && details.available >= 0 && details.available < quantidade);
  assert.ok(details.conflicts.some((e) => e.event_name.includes(nomeEvento) &&
    e.separation_date === inicio && e.return_date === fim));
  const message = envelope.error.message;
  for (const part of [nomeEvento, item.sku, inicio.split("-").reverse().join("/"), fim.split("-").reverse().join("/")]) {
    assert.ok(message.includes(part), "O conflito deve nomear o item, o evento e ambas as datas.");
  }
  const alert = drawer.getByRole("alert").filter({ hasText: nomeEvento });
  await alert.waitFor(visible);
  assert.equal((await alert.innerText()).trim(), message);
  assert.equal(new URL(page.url()).pathname, "/portal/estoque");
  await ctx.capture(page, "pedido-avulso-roupa-conflito", alert);
  await drawer.getByRole("button", { name: /^Remover / }).click();
  await drawer.getByText("Nenhum item no pedido", { exact: true }).waitFor(visible);
  await botao(drawer, "Fechar pedido").click();
}

module.exports = { testarPedidoDaRoupa };
