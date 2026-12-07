"use strict";

const assert = require("node:assert/strict");

const OFFICIAL = new Set([
  "https://dute-app-368642218894.southamerica-east1.run.app",
  "https://dute-app-u2iwz5xjyq-rj.a.run.app",
]);
const FUNCTIONS = "https://southamerica-east1-dute-homolog.cloudfunctions.net";
const RECEIPTS = "/portal/recebimentos-locais";
const BALANCES = "/portal/estoque/saldos";

function fixture(ctx) {
  const base = new URL(ctx.baseURL);
  assert.ok(
    OFFICIAL.has(base.origin) && !base.username && !base.password,
    "Origem de homologação esperada",
  );
  assert.match(ctx.runId, /^[a-z0-9][a-z0-9-]{0,35}$/);
  assert.equal(ctx.customerCode, "DEMO-LOCAL-" + ctx.runId.toUpperCase());
  assert.equal(ctx.stockId, "store");
  assert.equal(ctx.institutionalId, "institucional");
  assert.ok(
    ctx.item.sku &&
      ctx.item.code &&
      ctx.item.barcode &&
      ctx.institutionalItem.sku,
  );
  assert.notEqual(ctx.item.sku, ctx.institutionalItem.sku);
  return base.origin;
}

const visible = (el) => el.waitFor({ state: "visible", timeout: 45000 });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const stockKey = (ctx) => ({
  customer_code: ctx.customerCode,
  stock_id: ctx.stockId,
});
const modulePane = (page) => page.getByTestId("client-module-scroll");

async function open(page, ctx, path) {
  const origin = fixture(ctx);
  await page.goto(new URL(path, origin).href, {
    waitUntil: "domcontentloaded",
  });
  assert.equal(new URL(page.url()).origin, origin);
}

// Identifica a resposta da própria ação da tela, sem emitir uma chamada paralela
// e sem persistir o tráfego, cabeçalhos, tokens ou documentos da sessão.
async function withResult(page, name, matches, action) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => {
        if (
          r.url() !== FUNCTIONS + "/" + name ||
          r.request().method() !== "POST"
        )
          return false;
        return matches(r.request().postDataJSON()?.data ?? {});
      },
      { timeout: 65000 },
    ),
    action(),
  ]);
  assert.equal(response.status(), 200, "Resposta de " + name);
  const envelope = await response.json();
  const result = envelope.result ?? envelope.data;
  assert.ok(result && typeof result === "object", "Resultado de " + name);
  return result;
}

async function depotPage(page, ctx, path, canOperate = true) {
  const scope = stockKey(ctx);
  const data = await withResult(
    page,
    "getLocalDepot",
    (d) =>
      d.customer_code === scope.customer_code && d.stock_id === scope.stock_id,
    () => open(page, ctx, path),
  );
  assert.equal(data.stock_id, scope.stock_id);
  assert.equal(data.enabled, true);
  assert.equal(data.can_operate, canOperate);
  assert.equal(
    data.has_shop_mirror,
    false,
    "A fixture DEMO não acessa a loja real no Bling",
  );
  assert.equal(
    data.items.some((i) => i.sku_code === ctx.institutionalItem.sku),
    false,
  );
  assert.equal(
    data.items.filter(
      (i) =>
        i.sku_code === ctx.item.sku && i.client_item_code === ctx.item.code,
    ).length,
    1,
  );
  await visible(modulePane(page).getByText("Estoque · STORE", { exact: true }));
  return data;
}

async function photo(page, row) {
  const image = row.locator("img").first();
  await image.scrollIntoViewIfNeeded();
  const handle = await image.elementHandle();
  try {
    await page.waitForFunction(
      (img) => img.complete && img.naturalWidth > 0,
      handle,
      { timeout: 15000 },
    );
  } finally {
    await handle.dispose();
  }
}

async function openCatalog(page, ctx, role) {
  const data = await withResult(
    page,
    "listCustomerStocks",
    () => true,
    () => open(page, ctx, "/portal/estoque"),
  );
  const allowed =
    role === "operador" ? [ctx.stockId] : [ctx.stockId, ctx.institutionalId];
  assert.equal(data.managed, true);
  assert.deepEqual(data.stocks.map((s) => s.stock_id).sort(), allowed.sort());
  await visible(
    page.getByRole("textbox", { name: "Buscar por nome ou código" }),
  );
}

async function selectStock(page, name) {
  // O ensaio usa o menu do desktop e também aceita a lateral recolhida.
  const menu = button(page, "Selecionar estoque");
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  } else {
    const select = button(page, name);
    if (!(await select.isVisible())) await button(page, "Estoque").click();
    await select.click();
  }
  await visible(
    page.getByRole("heading", { name: "Estoque · " + name, exact: true }),
  );
}

async function catalogItem(page, item, excluded) {
  const search = page.getByRole("textbox", {
    name: "Buscar por nome ou código",
  });
  await search.fill(excluded.code);
  await visible(
    modulePane(page).getByText("Nenhum produto encontrado", { exact: true }),
  );
  await search.fill(item.code);
  const card = page.getByTestId("stock-card");
  await visible(card);
  assert.equal(await card.count(), 1);
  await photo(page, card);
  assert.ok(
    (await card.locator("img").first().getAttribute("src")) === item.photoUrl,
    "Foto da fixture esperada",
  );
  return card;
}

function openCartWith(page, quantity) {
  return button(
    page,
    "Abrir pedido de abastecimento com " +
      quantity +
      (quantity === 1 ? " peça" : " peças"),
  );
}

async function verificarAcessoPortal(page, ctx, perfil) {
  assert.ok(["operador", "consulta"].includes(perfil));
  await openCatalog(page, ctx, perfil);
  await selectStock(page, "STORE");
  const card = await catalogItem(page, ctx.item, ctx.institutionalItem);
  assert.equal(await button(page, "Conexões da loja").count(), 0, "O cliente DEMO não tem conexões de loja habilitadas.");
  await ctx.capture(page, "portal-store-" + perfil, card);

  if (perfil === "consulta") {
    // São rascunhos do usuário sintético. O envio do pedido normal não faz
    // parte desta etapa: a reposição criada adiante passa pela expedição real.
    await visible(openCartWith(page, 0));
    await button(card, "Adicionar").click();
    await visible(openCartWith(page, 1));
    await selectStock(page, "INSTITUCIONAL");
    const institutional = await catalogItem(
      page,
      ctx.institutionalItem,
      ctx.item,
    );
    await ctx.capture(page, "portal-institucional-consulta", institutional);
    await openCartWith(page, 0).click();
    const drawer = page.getByRole("dialog", { name: "Seu pedido" });
    await visible(drawer.getByText("Nenhum item no pedido", { exact: true }));
    await button(drawer, "Fechar pedido").click();
    await selectStock(page, "STORE");
    await openCartWith(page, 1).click();
    await visible(drawer.getByText(ctx.item.code, { exact: false }));
    await drawer.getByRole("button", { name: /^Remover / }).click();
    await visible(drawer.getByText("Nenhum item no pedido", { exact: true }));
    await button(drawer, "Fechar pedido").click();
  } else {
    assert.equal(await button(page, "INSTITUCIONAL").count(), 0);
  }

  const local = perfil === "operador";
  await depotPage(page, ctx, "/portal/reposicoes", local);
  const suggestions = modulePane(page).getByRole("heading", {
    name: "Sugestão de reposição",
  });
  await visible(suggestions);
  assert.equal(
    await button(page, "Solicitar reposição manual").isVisible(),
    local,
  );
  if (!local) {
    assert.equal(await button(page, "Revisar sugestão").count(), 0);
    await depotPage(page, ctx, BALANCES, false);
    await visible(page.getByRole("heading", { name: "Entrega à loja" }));
    assert.equal(await button(page, "Registrar saída para a loja").count(), 0);
    await ctx.capture(page, "portal-consulta-sem-operacao", modulePane(page));
  }
  return { perfil, estoqueLocal: "STORE", podeOperar: local };
}

async function solicitarReposicao(page, ctx) {
  const before = await depotPage(page, ctx, "/portal/reposicoes");
  const product = before.items.find((item) => item.sku_code === ctx.item.sku);
  assert.equal(product.local_on_hand, 0);
  assert.equal(product.central_available, 20);
  assert.equal(product.awaiting_qty + product.in_transit_qty, 0);
  assert.equal(product.minimum_stock, 2);
  assert.equal(product.target_stock, 3);
  const recommendation = page
    .getByRole("row")
    .filter({ hasText: ctx.item.code });
  await visible(recommendation);
  assert.deepEqual(
    (await recommendation.getByRole("cell").allTextContents()).slice(1),
    ["0", "0", "0", "2", "3", "3"],
  );
  await ctx.capture(page, "portal-sugestao-de-reposicao", modulePane(page));
  await button(page, "Revisar sugestão").click();
  const qty = page.getByRole("spinbutton", { name: /^Quantidade de / });
  assert.equal(await qty.inputValue(), "3");
  await qty.fill("2");
  const created = await withResult(
    page,
    "createLocalReplenishment",
    (d) =>
      d.source === "suggested" &&
      d.customer_code === ctx.customerCode &&
      d.stock_id === ctx.stockId &&
      d.items?.length === 1 &&
      d.items[0].sku_code === ctx.item.sku &&
      d.items[0].quantity === 2,
    () => button(page, "Aprovar sugestão e solicitar").click(),
  );
  assert.ok(created.id && created.request_number);
  assert.equal(created.status, "pending");
  const request = page
    .getByRole("listitem")
    .filter({ has: page.getByText(created.request_number, { exact: true }) });
  await visible(
    request.getByText("Aguardando aprovação da Dutelog", { exact: true }),
  );
  await ctx.capture(page, "portal-reposicao-solicitada", request);
  return {
    requestId: created.id,
    requestNumber: created.request_number,
    quantity: 2,
    startingLocal: product.local_on_hand,
    startingCentral: product.central_available,
  };
}

async function scan(input, value) {
  await input.fill(value);
  await input.press("Enter");
}

async function conferirReposicao(page, ctx, request, shipment) {
  const depot = await depotPage(page, ctx, RECEIPTS);
  const inTransit = depot.items.find((item) => item.sku_code === ctx.item.sku);
  assert.equal(
    inTransit.central_available,
    request.startingCentral - request.quantity,
  );
  assert.equal(inTransit.local_on_hand, request.startingLocal);
  assert.equal(inTransit.in_transit_qty, request.quantity);
  const rec = depot.replenishments.find((row) => row.id === request.requestId);
  assert.ok(rec && rec.status === "shipped" && rec.order_number);
  assert.equal(rec.order_number, shipment.orderNumber);
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByText(shipment.orderNumber, { exact: true }) });
  const receipt = await withResult(
    page,
    "getLocalDepotReceipt",
    (d) =>
      d.customer_code === ctx.customerCode &&
      d.stock_id === ctx.stockId &&
      d.request_id === request.requestId,
    () =>
      row.getByRole("link", { name: "Conferir volumes", exact: true }).click(),
  );
  assert.equal(receipt.request_id, request.requestId);
  assert.equal(receipt.order_number, shipment.orderNumber);
  assert.equal(receipt.can_operate, true);
  assert.equal(receipt.boxes.length, 1);
  const [box] = receipt.boxes;
  assert.equal(box.status, "in_transit");
  assert.ok(
    box.code && shipment.labels.some((label) => label.code === box.code),
  );
  assert.deepEqual(
    box.expected.map((i) => [i.sku_code, i.quantity]),
    [[ctx.item.sku, request.quantity]],
  );
  assert.equal(box.counted.length, 0);
  const input = page.getByPlaceholder("Código da etiqueta");
  const volumes = page.getByRole("list", { name: "Volumes da reposição" });
  const volume = volumes
    .getByRole("listitem")
    .filter({ has: page.getByText(box.code, { exact: true }) });
  await scan(input, box.code);
  await visible(volume.getByText("Recebida", { exact: true }));
  await scan(input, box.code);
  const active = page
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Conferência de " + box.code,
        exact: true,
      }),
    })
    .last();
  const piece = active.getByRole("listitem").filter({ hasText: ctx.item.code });
  await visible(piece.getByText("2 previstos · 0 conferidos", { exact: true }));
  await photo(page, piece);
  for (let i = 1; i <= request.quantity; i++) {
    await scan(input, ctx.item.barcode);
    await visible(
      piece.getByText(request.quantity + " previstos · " + i + " conferidos", {
        exact: true,
      }),
    );
  }
  await ctx.capture(page, "portal-conferencia-das-pecas", active);
  await button(active, "Concluir a conferência desta caixa").click();
  await visible(
    page.getByText(
      "Recebimento concluído. As peças conferidas estão no depósito local.",
      { exact: true },
    ),
  );
  await ctx.capture(page, "portal-volumes-conferidos", volumes);
  const after = await depotPage(page, ctx, BALANCES);
  const counted = after.items.find((item) => item.sku_code === ctx.item.sku);
  assert.equal(counted.local_on_hand, request.startingLocal + request.quantity);
  assert.equal(counted.in_transit_qty, 0);
  assert.equal(
    counted.central_available,
    request.startingCentral - request.quantity,
  );
  return {
    orderNumber: receipt.order_number,
    boxCode: box.code,
    confirmed: request.quantity,
    local: counted.local_on_hand,
  };
}

async function registrarSaidaLoja(page, ctx, request) {
  const depot = await depotPage(page, ctx, BALANCES);
  assert.equal(
    depot.items.find((item) => item.sku_code === ctx.item.sku).local_on_hand,
    request.startingLocal + request.quantity,
  );
  assert.equal(depot.issues.length, 0, "Esta fixture já registrou saída");
  assert.equal(
    await page.getByRole("link", { name: "Consultar loja no Bling" }).count(),
    0,
  );
  await button(page, "Registrar saída para a loja").click();
  await page
    .getByRole("textbox", { name: "Buscar itens para adicionar" })
    .fill(ctx.item.code);
  await page.getByRole("button", { name: /^Adicionar DEMO / }).click();
  const qty = page.getByRole("spinbutton", { name: /^Quantidade de / });
  assert.equal(await qty.inputValue(), "1");
  const issued = await withResult(
    page,
    "issueLocalStock",
    (d) =>
      d.customer_code === ctx.customerCode &&
      d.stock_id === ctx.stockId &&
      d.items?.length === 1 &&
      d.items[0].sku_code === ctx.item.sku &&
      d.items[0].quantity === 1,
    () => button(page, "Confirmar saída local").click(),
  );
  assert.ok(issued.id);
  assert.equal(issued.status, "issued");
  await visible(button(page, "Registrar saída para a loja"));
  const after = await depotPage(page, ctx, BALANCES);
  const product = after.items.find((item) => item.sku_code === ctx.item.sku);
  assert.equal(product.local_on_hand, 1);
  assert.equal(product.central_available, 18);
  assert.equal(product.awaiting_qty + product.in_transit_qty, 0);
  assert.equal(after.issues.length, 1);
  assert.equal(after.issues[0].id, issued.id);
  assert.deepEqual(
    after.issues[0].items.map((i) => [i.sku_code, i.quantity]),
    [[ctx.item.sku, 1]],
  );
  const row = page.getByRole("row").filter({ hasText: ctx.item.code });
  await visible(row);
  assert.deepEqual((await row.getByRole("cell").allTextContents()).slice(1), [
    "18",
    "1",
    "0",
  ]);
  await ctx.capture(page, "portal-saldos-finais", modulePane(page));
  return {
    issueId: issued.id,
    quantity: 1,
    finalLocal: product.local_on_hand,
    finalCentral: product.central_available,
  };
}

module.exports = {
  verificarAcessoPortal,
  solicitarReposicao,
  conferirReposicao,
  registrarSaidaLoja,
};
