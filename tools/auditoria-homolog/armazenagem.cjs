"use strict";

const assert = require("node:assert/strict");
const { spec } = require("../homolog-estoque-local/fixture.cjs");
const { auditReceiptBilling, auditReceiptBillingMobile } = require("./recebimento-faturamento.cjs");

const HML = "https://dute-app-368642218894.southamerica-east1.run.app";
const STR = "store";
const INS = "institucional";
const until = { timeout: 35_000 };

function guard(ctx) {
  const expected = spec(ctx.runId);
  assert.equal(new URL(ctx.baseURL).origin, HML);
  assert.equal(ctx.customerCode, expected.customerCode);
  assert.equal(ctx.otherCustomerCode, "DEMO-AUD-OUTRO-" + ctx.runId);
  assert.equal(ctx.marker, expected.marker);
  assert.equal(ctx.storeId, STR);
  assert.equal(ctx.institutionalId, INS);
  assert.equal(ctx.position, expected.position);
  for (const name of ["item", "institutionalItem"]) {
    for (const key of ["sku", "code", "name"]) assert.equal(ctx[name][key], expected[name][key]);
  }
  assert.equal(new Set(["store", "institucional", "other", "wms"].map((role) => ctx.users[role].uid)).size, 4);
  return expected;
}

function id(value) {
  assert.ok(typeof value === "string" && value.length > 0 && !value.includes("/"), "Identificador oficial necessário");
  return value;
}

async function owned(ctx, collection, key, stock) {
  const snapshot = await ctx.db.collection(collection).doc(id(key)).get();
  assert.equal(snapshot.exists, true, collection + " sintético ausente");
  assert.equal(snapshot.get("customer_code"), ctx.customerCode, collection + " pertence a outro cliente");
  if (stock) assert.equal(snapshot.get("stock_id"), stock, collection + " pertence a outro estoque");
  return snapshot;
}

async function related(ctx, collection, field, key) {
  return (await ctx.db.collection(collection).where(field, "==", id(key)).get()).docs;
}

function scope(ctx, stock) {
  return { customer_code: ctx.customerCode, stock_id: stock };
}

function nonce(ctx, action) {
  return ctx.marker + "-" + action;
}

async function inventory(ctx, role) {
  const result = await ctx.call(role, "readPortalStockData", scope(ctx, role));
  for (const value of result.inventory) {
    assert.equal(value.customer_code, ctx.customerCode);
    assert.equal(value.stock_id, role);
  }
  return result.inventory;
}

async function selectPortalStock(page, ctx, name) {
  const url = new URL("/portal/estoque", ctx.baseURL);
  await page.goto(url.href, { waitUntil: "domcontentloaded" });
  assert.equal(new URL(page.url()).origin, url.origin);
  const choice = page.getByRole("button", { name, exact: true });
  const compact = page.getByRole("button", { name: "Selecionar estoque", exact: true });
  const group = page.getByRole("button", { name: "Estoque", exact: true });
  await choice.or(compact).or(group).first().waitFor(until);
  if (await compact.isVisible()) {
    await compact.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  } else {
    if (!(await choice.isVisible())) await group.click();
    await choice.click();
  }
  await page.getByRole("heading", { name: "Estoque · " + name, exact: true }).waitFor(until);
}

async function inspectPortal(ctx, role, item, excluded) {
  const label = "estoque-portal-" + role;
  const api = await ctx.step("estoque-acesso-" + role, async () => {
    const allowed = await ctx.call(role, "listCustomerStocks", { customer_code: ctx.customerCode });
    assert.deepEqual(allowed.stocks.map((s) => s.stock_id), [role]);
    const rows = await inventory(ctx, role);
    assert.ok(rows.some((r) => r.sku_code === item.sku));
    assert.ok(!rows.some((r) => r.sku_code === excluded.sku));
  }, role);
  if (!api) {
    ctx.skip(label, "consulta-de-acesso-indisponivel", role);
    return;
  }
  let page;
  const loggedIn = await ctx.step("estoque-login-" + role, async () => {
    page = await ctx.page(role);
  }, role);
  if (!loggedIn) {
    ctx.skip(label, "login-indisponivel", role);
    return;
  }
  const selected = await ctx.step("estoque-selecionar-" + role, () =>
    selectPortalStock(page, ctx, role === STR ? "STORE" : "INSTITUCIONAL"), role);
  if (!selected) {
    ctx.skip(label, "selecao-de-estoque-indisponivel", role);
    return;
  }
  const present = await ctx.step("estoque-item-proprio-" + role, async () => {
    const search = page.getByRole("textbox", { name: "Buscar por nome ou código" });
    await search.fill(item.code);
    const card = page.getByTestId("stock-card").filter({ hasText: item.name });
    await card.waitFor(until);
    assert.equal(await card.count(), 1);
    await ctx.capture(page, "catalogo-" + role, card);
  }, role);
  if (!present) {
    ctx.skip(label, "item-sintetico-indisponivel", role);
    return;
  }
  await ctx.step(label, async () => {
    await page.getByRole("textbox", { name: "Buscar por nome ou código" }).fill(excluded.code);
    await page.getByTestId("client-module-scroll").getByText("Nenhum produto encontrado", { exact: true }).waitFor(until);
    assert.equal(await page.getByTestId("stock-card").count(), 0);
  }, role);
}

async function request(ctx, stock, type, label, items, extra = {}) {
  const result = await ctx.call(stock, "createCustomerRequest", {
    ...scope(ctx, stock), type, priority: "normal", title: nonce(ctx, label),
    description: "Ensaio sintético de armazenagem", items, ...extra, idempotency_key: nonce(ctx, label),
  });
  const document = await owned(ctx, "customer_requests", result.id, stock);
  assert.equal(document.get("title"), nonce(ctx, label));
  return document.id;
}

async function approve(ctx, key, stock) {
  const document = await owned(ctx, "customer_requests", key, stock);
  assert.equal(document.get("status"), "open");
  return ctx.call("staff", "decideCustomerRequest", {
    request_id: key, action: "approve", expected_status: "open", idempotency_key: nonce(ctx, "aprovar-" + key),
  });
}

async function approveStoreOnMobile(ctx, key) {
  const expected = guard(ctx);
  const title = expected.marker + "-pedido-store";
  assert.match(key, /^creq_[0-9a-f]{32}$/);
  const request = await owned(ctx, "customer_requests", key, STR);
  assert.equal(request.get("title"), title);
  assert.equal(request.get("description"), title);
  assert.equal(request.get("requested_by.uid"), ctx.users.store.uid);
  assert.equal(request.get("status"), "open");
  assert.equal((await related(ctx, "orders", "customer_request_id", key)).length, 0);

  const logged = (await ctx.page("admin")).context();
  const storageState = await logged.storageState({ indexedDB: true });
  storageState.origins = storageState.origins.filter(entry => entry.origin === HML).map(entry => ({
    ...entry, indexedDB: (entry.indexedDB ?? []).filter(db => db.name === "firebaseLocalStorageDb"),
  }));
  const mobile = await logged.browser().newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "pt-BR", storageState, serviceWorkers: "block",
  });
  try {
    const page = await mobile.newPage();
    const start = performance.now();
    await page.goto(HML + "/pedidos", { waitUntil: "domcontentloaded" });
    const queue = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Para aprovar/ }) });
    const row = queue.locator('[data-chave="' + key + '"]').filter({ has: page.getByText(title, { exact: true }) });
    await row.waitFor(until);
    assert.equal(await row.count(), 1);
    const listMs = Math.round(performance.now() - start);
    const scopedRow = row.filter({ hasText: expected.customerCode }).filter({ hasText: "Origem · " + expected.stockName });
    const button = scopedRow.getByRole("button", { name: "Aprovar", exact: true })
      .and(page.locator('button:not(:disabled):not([aria-disabled="true"])'));
    await button.waitFor(until);
    assert.equal(await button.count(), 1);
    assert.equal(page.url().split(/[?#]/)[0], HML + "/pedidos");
    const readyMs = Math.round(performance.now() - start);
    const [response] = await Promise.all([
      page.waitForResponse(r => {
        if (r.url() !== "https://southamerica-east1-dute-homolog.cloudfunctions.net/decideCustomerRequest" || r.request().method() !== "POST") return false;
        const data = r.request().postDataJSON()?.data;
        return data?.request_id === key && data.action === "approve" && data.expected_status === "open";
      }, { timeout: 65_000 }),
      button.tap(until),
    ]);
    assert.ok(response.ok(), "A aprovação pelo celular falhou.");
    const body = await response.json();
    const approval = body.result ?? body.data;
    assert.equal(approval?.ok, true);
    assert.equal(approval.id, key);
    assert.equal(approval.status, "approved");
    const saved = await request.ref.get();
    assert.equal(saved.get("status"), "approved");
    assert.equal(saved.get("decided_by.uid"), ctx.users.admin.uid);
    assert.equal(saved.get("created_entities.pick_task_id"), id(approval.pick_task_id));
    const orders = await related(ctx, "orders", "customer_request_id", key);
    assert.equal(orders.length, 1);
    assert.equal(orders[0].id, id(approval.order_id));
    assert.equal(orders[0].get("customer_code"), expected.customerCode);
    assert.equal(orders[0].get("stock_id"), STR);
    console.log("DUTE_PEDIDOS_TOQUE " + JSON.stringify({ viewport: 390, lista_ms: listMs, aprovar_ms: readyMs, ordens_criadas: orders.length }));
    return approval;
  } finally {
    await mobile.close();
  }
}

async function advance(ctx, task, status, operation) {
  return ctx.call("wms", "advanceWarehouseTask", {
    task_uid: task, expected_status: status, idempotency_key: nonce(ctx, task + "-" + status),
    ...(operation ? { operation } : {}),
  });
}

function physicalLine(item, quantity) {
  return { sku_code: item.sku, client_item_code: item.code, product_name: item.name, quantity };
}

async function run(ctx) {
  const fixture = guard(ctx);
  // O limpador da fixture histórica cuida das transações WMS e do cliente. Estas
  // coleções adicionais também podem receber novos documentos deste cadastro.
  for (const name of ["products", "skus", "movements", "events", "ai_agent_inbox"]) {
    ctx.trackQuery(name, "customer_code", ctx.customerCode);
  }
  for (const role of ["wms", "staff", "admin", STR, INS]) {
    ctx.trackQuery("operational_operations", "actor.uid", ctx.users[role].uid);

  }
  const newCode = ctx.item.code.replace(/-POL\.M$/, "-AVISO.U");
  assert.notEqual(newCode, ctx.item.code);
  const stores = [[STR, ctx.item, ctx.institutionalItem], [INS, ctx.institutionalItem, ctx.item]];
  for (const [role, item, other] of stores) {
    await inspectPortal(ctx, role, item, other);
  }
  await ctx.step("estoque-isolamento-cliente", async () => {
    const peer = await ctx.call("other", "readPortalStockData", { customer_code: ctx.otherCustomerCode });
    for (const group of [peer.inventory, peer.orders, peer.requests]) {
      for (const record of group) assert.equal(record.customer_code, ctx.otherCustomerCode);
    }
    assert.ok(!peer.inventory.some((row) => [ctx.item.sku, ctx.institutionalItem.sku].includes(row.sku_code)));
  }, "other");

  // A criação em /catalogo é recusada por assertManagedCatalogCreateAllowed.
  // O aviso e a conferência abaixo percorrem o cadastro suportado pelo WMS.
  const control = await ctx.db.doc("system_controls/inventory").get();
  const frozen = control.get("movements_frozen") === true || control.get("reconciliation_status") === "running";
  const slugs = ["conferir-aviso-fornecedor", "cadastro-produto-sku-recebimento", "despachar-volume-store"];
  ctx.skip("catalogo-manual", "cadastro-via-receber-ou-contagem", "staff");

  const tag = "aviso-fornecedor";
  let noticeId;
  const notice = await ctx.step("aviso-fornecedor-portal", async () => {
    const known = physicalLine(ctx.institutionalItem, 2);
    const items = [{ ...known, product_registration: "existing" }];
    if (!frozen) items.push({
      product_registration: "new", sku_code: newCode, client_item_code: newCode, product_name: "Envelope de auditoria",
      category: "Papelaria", size: "U", quantity: 3,
    });
    noticeId = await request(ctx, INS, "recebimento", tag, items, {
      supplier: "Fornecedor DEMO", invoice_number: nonce(ctx, "nf"),
    });
  }, INS);

  if (frozen) {
    for (const slug of [...slugs, "pedido-reserva-store", "pedido-reserva-institucional"])
      ctx.skip(slug, "movimentacao-congelada", "wms");
    ctx.skip("faturar-recebimento-caixas-e-pecas", "movimentacao-congelada", "financeiro");
    ctx.skip("origem-do-recebimento-no-celular", "movimentacao-congelada", "financeiro");
    return;
  }

  let confirmedReceipt;
  let newSku;
  let productPhoto;
  let checked = false;
  if (notice && noticeId) {
    checked = await ctx.step("conferir-aviso-fornecedor", async () => {
      const before = await inventory(ctx, INS);
      assert.ok(!before.some((r) => r.client_item_code === newCode));
      const previous = before.find((r) => r.sku_code === ctx.institutionalItem.sku);
      assert.ok(previous);
      const approval = await approve(ctx, noticeId, INS);
      const receipt = await owned(ctx, "inbound_receipts", approval.inbound_id, INS);
      assert.equal(receipt.get("customer_request_id"), noticeId);
      assert.equal(receipt.get("invoice_number"), nonce(ctx, "nf"));
      const task = "receiving:" + receipt.id;
      await advance(ctx, task, "created");
      const lines = await related(ctx, "inbound_items", "receipt_id", receipt.id);
      assert.equal(lines.length, 2);
      const expected = new Map([[newCode, 3], [ctx.institutionalItem.code, 2]]);
      const conference = [];
      for (const line of lines) {
        const code = line.get("client_item_code");
        assert.equal(line.get("customer_code"), ctx.customerCode);
        assert.equal(line.get("stock_id"), INS);
        assert.equal(line.get("expected_qty"), expected.get(code));
        const row = { inbound_item_id: line.id, received_qty: expected.get(code), location_id: ctx.position };
        if (code === newCode) {
          assert.equal(line.get("product_registration"), "new");
          newSku = id(line.get("sku_code"));
          productPhoto = await ctx.uploadProductPhoto(line.id);
          if (productPhoto) row.photo_storage_path = productPhoto.path;
          else ctx.skip("anexar-foto-ao-sku-novo", "sem-permissao-de-limpar-imagem-do-ensaio", "wms");
        } else {
          assert.equal(line.get("sku_code"), ctx.institutionalItem.sku);
          assert.equal(line.get("primary_photo_url"), ctx.institutionalItem.photoUrl);
        }
        conference.push(row);
        expected.delete(code);
      }
      assert.equal(expected.size, 0);
      const confirmation = {
        receipt_id: receipt.id, expected_status: "checking", confirmed_box_count: 2,
        lines: conference, idempotency_key: nonce(ctx, "conferencia"),
      };
      const result = await ctx.call("wms", "updateInboundReceiptConference", confirmation);
      assert.equal(result.confirmed_box_count, 2);
      assert.equal(result.checked_lines, 2);
      assert.equal(result.received_quantity, 5);
      assert.equal(result.difference_quantity, 0);
      assert.deepEqual(await ctx.call("wms", "updateInboundReceiptConference", confirmation), result);
      const entry = await advance(ctx, task, "checking");
      assert.equal((await advance(ctx, task, "checking")).status, entry.status);
      confirmedReceipt = await receipt.ref.get();
      assert.equal(confirmedReceipt.get("status"), "received");
      const after = await inventory(ctx, INS);
      assert.equal(after.find((r) => r.sku_code === ctx.institutionalItem.sku)?.qty_on_hand, Number(previous.qty_on_hand) + 2);
    }, "wms");
  } else ctx.skip("conferir-aviso-fornecedor", "aviso-nao-criado", "wms");

  if (checked) {
    let month;
    const billed = await ctx.step("faturar-recebimento-caixas-e-pecas", async () => {
      month = await auditReceiptBilling(ctx, confirmedReceipt, fixture.fornecedor);
    }, "financeiro");
    if (billed) {
      await ctx.step("origem-do-recebimento-no-celular", () =>
        auditReceiptBillingMobile(ctx, month, fixture.fornecedor), "financeiro");
    } else ctx.skip("origem-do-recebimento-no-celular", "previa-do-recebimento-indisponivel", "financeiro");
    await ctx.step("cadastro-produto-sku-recebimento", async () => {
      const sku = await owned(ctx, "skus", newSku, INS);
      assert.equal(sku.get("cod_cliente"), newCode);
      const products = (await related(ctx, "products", "customer_code", ctx.customerCode)).filter((r) => r.get("cod_cliente") === newCode);
      assert.equal(products.length, 1);
      assert.equal(products[0].get("stock_id"), INS);
      const newItem = (await inventory(ctx, INS)).find((r) => r.sku_code === newSku);
      assert.equal(newItem?.qty_on_hand, 3);
      assert.equal(newItem?.qty_available, 3);
      if (productPhoto) {
        assert.equal(sku.get("primary_photo_url"), productPhoto.url);
        assert.deepEqual(sku.get("photo_storage_paths"), [productPhoto.path]);
        assert.equal(products[0].get("primary_photo_url"), productPhoto.url);
        assert.equal(newItem.primary_photo_url, productPhoto.url);
      } else {
        assert.ok(!newItem.primary_photo_url && !newItem.photo_urls?.length);
      }
      const knownItem = (await inventory(ctx, INS)).find((r) => r.sku_code === ctx.institutionalItem.sku);
      assert.equal(knownItem?.primary_photo_url, ctx.institutionalItem.photoUrl);
      assert.ok(!(await inventory(ctx, STR)).some((r) => r.sku_code === newSku));
    }, "wms");
  } else {
    ctx.skip("faturar-recebimento-caixas-e-pecas", "conferencia-nao-concluida", "financeiro");
    ctx.skip("origem-do-recebimento-no-celular", "conferencia-nao-concluida", "financeiro");
    ctx.skip("cadastro-produto-sku-recebimento", "conferencia-nao-concluida", "wms");
  }

  let shipmentInput;
  for (const [stock, item] of stores) {
    await ctx.step("pedido-reserva-" + stock, async () => {
      const availableBefore = (await inventory(ctx, stock)).find((r) => r.sku_code === item.sku);
      assert.ok(availableBefore && availableBefore.qty_available >= 2);
      const key = await request(ctx, stock, "retirada", "pedido-" + stock, [
        { ...physicalLine(item, 2), stock_id: stock },
      ], { destination: "Unidade DEMO de auditoria", ...(stock === STR ? { description: nonce(ctx, "pedido-store") } : {}) });
      const approval = stock === STR ? await approveStoreOnMobile(ctx, key) : await approve(ctx, key, stock);
      const order = await owned(ctx, "orders", approval.order_id, stock);
      assert.equal(order.get("customer_request_id"), key);
      const reservations = await related(ctx, "stock_reservations", "order_id", order.id);
      assert.ok(reservations.length);
      assert.equal(reservations.reduce((sum, r) => {
        assert.equal(r.get("customer_code"), ctx.customerCode);
        assert.equal(r.get("sku_code"), item.sku);
        return sum + Number(r.get("reserved_qty"));
      }, 0), 2);
      const current = (await inventory(ctx, stock)).find((r) => r.sku_code === item.sku);
      assert.equal(current.qty_available, availableBefore.qty_available - 2);
      if (stock === STR) shipmentInput = { approval, order, starting: availableBefore.qty_on_hand };
    }, stock);
  }
  if (!shipmentInput) {
    ctx.skip("despachar-volume-store", "pedido-store-sem-reserva", "wms");
    return;
  }
  await ctx.step("despachar-volume-store", async () => {
    const { approval, order, starting } = shipmentInput;
    const task = await owned(ctx, "pick_tasks", approval.pick_task_id, STR);
    assert.equal(task.get("order_id"), order.id);
    const lines = await related(ctx, "pick_lines", "pick_task_id", task.id);
    assert.equal(lines.length, 1);
    const line = lines[0];
    assert.equal(line.get("sku_code"), ctx.item.sku);
    assert.equal(line.get("qty_to_pick"), 2);
    const box = await owned(ctx, "warehouse_boxes", fixture.boxCode, STR);
    assert.equal(box.get("location_id"), ctx.position);
    assert.ok(box.get("sku_codes").includes(ctx.item.sku));
    const picked = await ctx.call("wms", "setPickLineSeparated", {
      pick_task_id: task.id, pick_line_id: line.id, separated: true,
      boxes: [{ box_code: box.id, qty: 2 }], idempotency_key: nonce(ctx, "separar"),
    });
    assert.equal(picked.pick_task_id, task.id);
    assert.equal(picked.separated_qty, 2);
    const packed = await ctx.call("wms", "completeOrderSeparation", {
      pick_task_id: task.id, seal_code: "DEMO-" + ctx.runId, idempotency_key: nonce(ctx, "embalar"),
    });
    assert.equal(packed.order_id, order.id);
    const shipment = await owned(ctx, "shipments", packed.shipment_id);
    assert.equal(shipment.get("order_id"), order.id);
    assert.equal(shipment.get("total_units"), 2);
    await advance(ctx, "shipping:" + shipment.id, "ready_to_dispatch", {
      carrier: "Transportadora DEMO", driver_name: "Condutor de teste", vehicle_plate: "DEM0A01",
    });
    assert.equal((await shipment.ref.get()).get("status"), "dispatched");
    const remaining = (await inventory(ctx, STR)).find((r) => r.sku_code === ctx.item.sku);
    // Pedido comum: as peças ficam reservadas em trânsito. A baixa final é na
    // entrega, outro ato físico que este ensaio de expedição não confirma.
    assert.equal((await order.ref.get()).get("status"), "EXPEDIDO");
    assert.equal(remaining.qty_on_hand, starting);
    assert.equal(remaining.qty_reserved, 2);
  }, "wms");
}

module.exports = { run };
