"use strict";

const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

const { spec } = require("./fixture.cjs");

const ORIGIN = "https://dute-app-368642218894.southamerica-east1.run.app";
const WAIT = 60_000;

function assertSpec(ctx) {
  assert.equal(
    new URL(ctx.baseUrl).origin,
    ORIGIN,
    "Este ensaio é exclusivo da homologação.",
  );
  const fixture = spec(ctx.runId);
  for (const key of [
    "customerCode",
    "customerName",
    "stockId",
    "stockName",
    "skuCode",
    "position",
    "boxCode",
  ]) {
    assert.equal(
      ctx[key],
      fixture[key],
      "O campo " + key + " deve identificar somente a fixture desta execução.",
    );
  }
  for (const key of ["sku", "name", "code"])
    assert.equal(ctx.item[key], fixture.item[key]);
  assert.equal(ctx.quantity, 2);
  for (const id of [ctx.requestId, ctx.skuCode, ctx.position, ctx.boxCode])
    assert.ok(
      typeof id === "string" && id.trim() && !/[/?#]/.test(id),
      "Falta o identificador seguro da fixture.",
    );
  assert.ok(
    ctx.requestNumber && ctx.item.name && ctx.item.code,
    "A fixture precisa identificar a solicitação e o item na interface.",
  );
  assert.equal(typeof ctx.capture, "function");
  assert.equal(typeof ctx.call, "function");
}

function onlyRequestedItem(items, ctx) {
  assert.ok(Array.isArray(items), "As linhas do pedido devem vir do WMS.");
  assert.equal(items.length, 1, "Esta prova só opera uma linha.");
  assert.equal(
    items[0].sku_code,
    ctx.skuCode,
    "SKU diferente do SKU da execução.",
  );
  assert.equal(
    items[0].quantity,
    ctx.quantity,
    "Quantidade diferente das duas peças da execução.",
  );
}

function selectedRequest(depot, ctx) {
  assert.equal(depot.enabled, true);
  assert.equal(depot.stock_id, ctx.stockId);
  assert.equal(depot.stock_name, ctx.stockName ?? "STORE");
  const rows = depot.replenishments.filter((r) => r.id === ctx.requestId);
  assert.equal(
    rows.length,
    1,
    "A solicitação da execução deve existir uma única vez no depósito DEMO.",
  );
  const row = rows[0];
  assert.equal(row.request_number, ctx.requestNumber);
  onlyRequestedItem(row.items, ctx);
  return row;
}

function officialReceipt(receipt, row, ctx) {
  assert.equal(receipt.id, row.receipt_id);
  assert.equal(receipt.request_id, ctx.requestId);
  assert.equal(receipt.order_number, row.order_number);
  assert.equal(
    receipt.boxes.length,
    1,
    "O pedido de duas peças deve sair em um único volume.",
  );
  const box = receipt.boxes[0];
  onlyRequestedItem(box.expected, ctx);
  assert.equal(
    box.code,
    row.order_number + "-V1",
    "O código de expedição deve coincidir com o código oficial impresso.",
  );
  return [{ code: box.code, quantity: ctx.quantity }];
}

async function visible(locator) {
  await locator.waitFor({ state: "visible", timeout: WAIT });
  assert.equal(
    await locator.count(),
    1,
    "O controle da execução deve ser único.",
  );
  return locator;
}

async function waitFor(test, description, timeout = WAIT) {
  const end = Date.now() + timeout;
  do {
    const result = await test();
    if (result) return result;
    await delay(500);
  } while (Date.now() < end);
  throw new Error("Não foi possível confirmar " + description + ".");
}

function unwrapped(result) {
  return result?.data ?? result?.result ?? result;
}

// Este módulo não inicia browser, não cria usuário nem grava diretamente no Firestore.
// A página e o cliente das callables são autenticados pelo orquestrador da homologação.
async function runWms(ctx) {
  assertSpec(ctx);
  const { page, capture } = ctx;
  const scope = { customer_code: ctx.customerCode, stock_id: ctx.stockId };
  const actions = [],
    evidence = [];
  const official = async (name, data) => unwrapped(await ctx.call(name, data));
  const demoRow = async () =>
    selectedRequest(await official("getLocalDepot", scope), ctx);
  const targetName = ctx.customerName ?? ctx.customerCode;
  const customerTrigger = page.locator('[data-cliente-ativo="pronto"]:visible');
  const activeLabel = `Cliente ativo: ${targetName}. Trocar cliente`;
  function guardOrigin() {
    assert.equal(
      new URL(page.url()).origin,
      ORIGIN,
      "A página saiu da homologação.",
    );
  }
  async function guardCustomer() {
    guardOrigin();
    assert.equal(
      await (await visible(customerTrigger)).getAttribute("aria-label"),
      activeLabel,
      "O cliente ativo na UI deve ser o cliente sintético desta execução.",
    );
  }
  function guardOrderUrl(id) {
    const u = new URL(page.url());
    assert.equal(u.origin, ORIGIN);
    assert.equal(u.pathname, "/pedidos/separar");
    assert.equal(u.searchParams.get("pedido"), id);
  }
  async function captureRegion(name, region) {
    await guardCustomer();
    await visible(region);
    await capture(name, region);
    evidence.push(name);
  }
  async function guardOrder(row) {
    await guardCustomer();
    guardOrderUrl(row.order_id);
    const current = await demoRow();
    assert.equal(current.order_id, row.order_id);
    assert.equal(current.pick_task_id, row.pick_task_id);
    assert.equal(
      current.status,
      "approved",
      "A expedição só pode prosseguir com a própria reposição aprovada.",
    );
    await visible(page.locator("h1").filter({ hasText: row.order_number }));
  }

  if (page.url() !== "about:blank") guardOrigin();
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(ORIGIN + "/estoque/reposicoes?stock_id=store", {
    waitUntil: "domcontentloaded",
  });
  guardOrigin();
  await visible(customerTrigger);
  if ((await customerTrigger.getAttribute("aria-label")) !== activeLabel) {
    await customerTrigger.click();
    const option = page
      .getByRole("menuitem")
      .filter({ has: page.getByText(targetName, { exact: true }) });
    await (await visible(option)).click();
  }
  await waitFor(
    async () =>
      (await customerTrigger.getAttribute("aria-label")) === activeLabel,
    "a troca para o cliente DEMO",
  );
  await guardCustomer();
  await visible(
    page.getByRole("heading", {
      name: "Reposições do depósito local",
      exact: true,
    }),
  );
  const stock = page
    .locator("label")
    .filter({ hasText: /^Estoque/ })
    .locator("select");
  await visible(stock);
  if ((await stock.inputValue()) !== ctx.stockId)
    await stock.selectOption(ctx.stockId);
  assert.equal(await stock.inputValue(), ctx.stockId);
  const snapshotApproved = async () => {
    await guardCustomer();
    assert.equal(await stock.inputValue(), ctx.stockId);
    return demoRow();
  };

  let row = await snapshotApproved();
  if (row.status === "pending") {
    const requestCard = page
      .locator("li")
      .filter({ has: page.getByText(ctx.requestNumber, { exact: true }) })
      .filter({
        has: page.getByRole("button", {
          name: "Aprovar reposição",
          exact: true,
        }),
      });
    await visible(requestCard);
    await visible(requestCard.getByText(ctx.item.name, { exact: true }));
    await visible(
      requestCard.getByText(ctx.quantity + " un.", { exact: true }),
    );
    await captureRegion("wms-01-reposicao-demo", requestCard);
    assert.equal((await snapshotApproved()).status, "pending");
    await requestCard
      .getByRole("button", { name: "Aprovar reposição", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Aprovar reposição?" });
    await visible(dialog);
    assert.equal((await snapshotApproved()).status, "pending");
    await dialog
      .getByRole("button", { name: "Confirmar", exact: true })
      .click();
    row = await waitFor(async () => {
      const actual = await demoRow();
      return actual.status === "approved" &&
        actual.order_id &&
        actual.pick_task_id
        ? actual
        : false;
    }, "a aprovação e a geração do pedido da execução");
    actions.push({
      via: "interface",
      action: "Aprovar reposição",
      requestId: ctx.requestId,
      orderId: row.order_id,
      pickTaskId: row.pick_task_id,
    });
  }
  assert.ok(
    ["approved", "shipped", "received"].includes(row.status),
    "Situação da solicitação não admite o ensaio.",
  );
  assert.ok(
    row.order_id && row.order_number && row.pick_task_id,
    "O WMS deve informar pedido, número e tarefa de separação.",
  );
  const labelCode = row.order_number + "-V1";
  let shipId = null;
  if (row.status === "approved") {
    const card = page
      .locator("li")
      .filter({ has: page.getByText(row.order_number, { exact: true }) })
      .filter({
        has: page.getByRole("link", {
          name: "Abrir separação e volumes",
          exact: true,
        }),
      });
    const link = await visible(
      card.getByRole("link", {
        name: "Abrir separação e volumes",
        exact: true,
      }),
    );
    const dest = new URL(await link.getAttribute("href"), ORIGIN);
    assert.equal(dest.pathname, "/pedidos/separar");
    assert.equal(dest.origin, ORIGIN);
    assert.equal(dest.searchParams.get("pedido"), row.order_id);
    await link.click();
    await page.waitForURL(
      (u) =>
        u.pathname === dest.pathname &&
        u.searchParams.get("pedido") === row.order_id,
      { timeout: WAIT },
    );
    await guardOrder(row);
    const line = page
      .locator("li")
      .filter({ hasText: ctx.item.name })
      .filter({ hasText: ctx.item.code })
      .filter({
        has: page.getByRole("button", { name: "Separar", exact: true }),
      });
    const start = page.getByRole("button", {
      name: "Iniciar separação",
      exact: true,
    });
    const conclusion = page.getByRole("button", {
      name: "Concluir separação",
      exact: true,
    });
    const state = await waitFor(
      async () =>
        (await start.isVisible())
          ? "start"
          : (await line.isVisible())
            ? "pick"
            : (await conclusion.isVisible())
              ? "started"
              : false,
      "a bancada do pedido DEMO",
    );
    if (state === "start") {
      await guardOrder(row);
      await start.click();
      actions.push({
        via: "interface",
        action: "Iniciar separação",
        pickTaskId: row.pick_task_id,
      });
    }
    const volumes = page.getByRole("region", { name: "Volumes" });
    const separate = line.getByRole("button", { name: "Separar", exact: true });
    const closed = page.getByRole("link", {
      name: "Etiqueta do volume 1",
      exact: true,
    });
    const volumeItem = volumes.locator("li").filter({ hasText: ctx.item.name });
    const stage = await waitFor(
      async () =>
        (await separate.isVisible())
          ? "pick"
          : (await closed.isVisible())
            ? "closed"
            : (await volumeItem.isVisible())
              ? "volume"
              : false,
      "a linha da fixture ou o seu volume já separado",
    );
    if (stage === "pick") {
      await guardOrder(row);
      await visible(line);
      await visible(line.getByText(ctx.quantity + " un.", { exact: true }));
      const boxText = line.getByText(ctx.boxCode, { exact: false });
      await visible(boxText);
      await visible(
        line
          .locator("xpath=ancestor::section[1]")
          .getByText(ctx.position, { exact: true }),
      );
      await captureRegion("wms-02-separacao-demo", line);
      await separate.click();
      actions.push({
        via: "interface",
        action: "Separar",
        skuCode: ctx.skuCode,
        boxCode: ctx.boxCode,
        quantity: ctx.quantity,
      });
    }
    if (stage !== "closed") {
      await guardOrder(row);
      await visible(volumeItem);
      assert.match(await volumeItem.innerText(), /^\s*2\s*×/);
      const closeVolume = volumes.getByRole("button", {
        name: "Fechar volume",
        exact: true,
      });
      await (await visible(closeVolume)).click();
      actions.push({
        via: "interface",
        action: "Fechar volume",
        quantity: ctx.quantity,
      });
    }
    await visible(closed);
    await guardOrder(row);
    await (await visible(conclusion)).click();
    const confirmation = page.getByRole("dialog").filter({
      has: page.getByRole("button", {
        name: "Confirmar separação",
        exact: true,
      }),
    });
    await visible(confirmation);
    const seal = ("DEMO-" + ctx.runId).slice(0, 60);
    await confirmation.locator("#concluir-separacao-lacre").fill(seal);
    await captureRegion("wms-03-confirmar-embalagem-demo", confirmation);
    await guardOrder(row);
    const [wire] = await Promise.all([
      page.waitForResponse(
        (response) => {
          const req = response.request();
          if (
            req.method() !== "POST" ||
            !/\/completeOrderSeparation\/?$/.test(
              new URL(response.url()).pathname,
            )
          )
            return false;
          try {
            return req.postDataJSON()?.data?.pick_task_id === row.pick_task_id;
          } catch {
            return false;
          }
        },
        { timeout: WAIT },
      ),
      confirmation
        .getByRole("button", { name: "Confirmar separação", exact: true })
        .click(),
    ]);
    assert.ok(wire.ok(), "A conclusão oficial da separação falhou.");
    // A navegação pode descartar o corpo antes da leitura se a aba for recarregada.
    const readDeadline = AbortSignal.timeout(WAIT);
    const packed = unwrapped(
      await Promise.race([
        wire.json(),
        new Promise((_, reject) =>
          readDeadline.addEventListener(
            "abort",
            () =>
              reject(
                new Error(
                  "A confirmação da remessa não retornou os identificadores a tempo.",
                ),
              ),
            { once: true },
          ),
        ),
      ]),
    );
    assert.equal(packed.order_id, row.order_id);
    assert.equal(packed.pick_task_id, row.pick_task_id);
    assert.ok(
      packed.shipment_id && packed.pack_task_id,
      "A embalagem deve ter gerado uma remessa.",
    );
    shipId = packed.shipment_id;
    actions.push({
      via: "interface",
      action: "Confirmar separação e embalagem",
      orderId: row.order_id,
      shipmentId: shipId,
      packTaskId: packed.pack_task_id,
    });

    // Apenas a prévia, sem registrar uma impressão nem mostrar outras etiquetas.
    const allLabels = page
      .locator('a[href*="/estoque/etiquetas"]')
      .filter({ hasText: /[Ee]tiquetas dos volumes/ });
    await visible(allLabels);
    const href = new URL(await allLabels.getAttribute("href"), ORIGIN);
    assert.equal(href.origin, ORIGIN);
    assert.equal(href.pathname, "/estoque/etiquetas");
    assert.equal(href.searchParams.get("pedido"), row.order_id);
    await allLabels.click();
    const barcode = await visible(
      page.getByRole("img", {
        name: "Código de barras " + labelCode,
        exact: true,
      }),
    );
    const label = barcode.locator(
      'xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," lbl ")][1]',
    );
    await captureRegion("wms-04-etiqueta-oficial-demo", label);
    assert.ok(
      (await label.innerText()).includes(labelCode),
      "Identificação legível e código de barras devem coincidir.",
    );

    await guardCustomer();
    const approvedForShipment = await demoRow();
    assert.equal(approvedForShipment.order_id, row.order_id);
    assert.equal(approvedForShipment.status, "approved");
    // Na fila de Pedidos a ação Entregue dispara dois avanços. O ensaio despacha e
    // deixa a chegada pendente para a conferência física no portal do operador.
    await official("advanceWarehouseTask", {
      task_uid: "shipping:" + shipId,
      expected_status: "ready_to_dispatch",
      idempotency_key: "demo-dispatch-" + ctx.runId,
      operation: {
        carrier: "Dutelog",
        driver_name: "DEMO Operador " + ctx.runId,
        vehicle_plate: "DEM0A01",
      },
    });
    actions.push({
      via: "callable",
      action: "advanceWarehouseTask",
      from: "ready_to_dispatch",
      to: "dispatched",
      shipmentId: shipId,
      reason:
        "O comando Entregue da fila também confirma a entrega. A prova termina a expedição antes da chegada física.",
    });
    row = await waitFor(async () => {
      const updated = await demoRow();
      return updated.status === "shipped" && updated.receipt_id
        ? updated
        : false;
    }, "a remessa expedida e o recebimento do depósito");
  }
  assert.ok(row.receipt_id, "O pedido ainda não gerou recebimento local.");
  const receipt = await official("getLocalDepotReceipt", {
    ...scope,
    request_id: ctx.requestId,
  });
  const labels = officialReceipt(receipt, row, ctx);
  await page.goto(ORIGIN + "/estoque/reposicoes?stock_id=store", {
    waitUntil: "domcontentloaded",
  });
  await guardCustomer();
  assert.equal(await stock.inputValue(), ctx.stockId);
  const shippedCard = page
    .locator("li")
    .filter({ has: page.getByText(row.order_number, { exact: true }) })
    .filter({
      has: page.getByRole("link", {
        name: "Abrir separação e volumes",
        exact: true,
      }),
    });
  await visible(
    shippedCard.getByText(
      row.status === "received" ? "Recebida" : "Em trânsito",
      { exact: true },
    ),
  );
  await captureRegion("wms-05-remessa-demo", shippedCard);
  return {
    orderId: row.order_id,
    orderNumber: row.order_number,
    pickTaskId: row.pick_task_id,
    shipmentId: shipId,
    receiptId: row.receipt_id,
    labels,
    evidence,
    actions,
  };
}

module.exports = { runWms };
