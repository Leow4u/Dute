"use strict";

const assert = require("node:assert/strict");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

const HML = "https://dute-app-368642218894.southamerica-east1.run.app";
const SKUS = 218;
const RODADAS = 5;
const viewport = { width: 390, height: 844 };

async function revision(expected) {
  assert.match(expected, /^[0-9a-f]{7,40}$/, "Informe a revisão esperada");
  const response = await fetch(HML + "/telas-no-aparelho.json?medir=" + Date.now(), { cache: "no-store" });
  assert.ok(response.ok);
  const { versao } = await response.json();
  assert.match(versao, /^[0-9a-f]{7,40}$/);
  assert.ok(expected.startsWith(versao) || versao.startsWith(expected), "A revisão publicada mudou");
  return versao;
}

async function seed(ctx) {
  const s = spec(ctx.runId);
  assert.equal(ctx.marker, s.marker);
  assert.equal(ctx.customerCode, s.customerCode);
  const { catalogPriceId } = await import("../../functions/wms/lib/domain/catalog-prices.js");
  const scope = { customer_code: s.customerCode, stock_id: "store", audit_run: s.marker };
  const id = s.marker + "-desempenho";
  const title = "Retirada de medição " + s.runId;
  const now = new Date().toISOString();
  // Um dos 218 códigos e seu saldo já fazem parte da fixture do STORE.
  const docs = [];
  for (let i = 1; i < SKUS; i++) {
    const suffix = String(i).padStart(3, "0");
    const sku = s.marker + "-sku-medicao-" + suffix;
    const rowId = id + "-" + suffix;
    const attributes = { ...scope, sku_code: sku, client_item_code: sku, product_name: "Produto de ensaio " + suffix };
    const balance = { ...attributes, qty_available: 5, qty_on_hand: 5, qty_reserved: 0, location_id: s.position, status: "available" };
    docs.push(["client_inventory/" + rowId, { ...balance, id: rowId, updated_at: now, published_at: now }],
      ["stock_balances/" + rowId, { ...balance, id: rowId }],
      ["catalog_prices/" + catalogPriceId(s.customerCode, sku), { ...attributes, item_code: sku, preco_unit: 1 }]);
  }
  const row = { ...scope, id, description: title, title, type: "retirada", status: "open", stock_reservation_status: "pending",
    request_number: "MEDICAO-218", created_at: now, updated_at: now, requested_by_uid: ctx.users.store.uid,
    items: [{ sku_code: s.item.sku, client_item_code: s.item.code, quantity: 1 }], item_count: 1 };
  docs.push(["customer_requests/" + id, row], ["client_request_status/" + id, row]);

  // A limpeza relê o marcador e usa a versão lida como precondição. Grupos
  // anteriores também são removidos se a preparação parar no meio.
  const batches = [];
  ctx.cleanup(async () => {
    for (const entries of batches) {
      const snaps = await ctx.db.getAll(...entries.map(entry => entry.ref));
      const cleanup = ctx.db.batch();
      for (const [i, snap] of snaps.entries()) {
        if (!snap.exists) continue;
        assert.equal(snap.get("audit_run"), s.marker);
        assert.equal(snap.get("customer_code"), s.customerCode);
        cleanup.delete(snap.ref, { lastUpdateTime: snap.updateTime });
      }
      await cleanup.commit();
    }
  });
  for (let offset = 0; offset < docs.length; offset += 250) {
    const entries = docs.slice(offset, offset + 250).map(([path, data]) => ({ ref: ctx.db.doc(path), data }));
    batches.push(entries);
    const batch = ctx.db.batch();
    for (const { ref, data } of entries) batch.create(ref, data);
    await batch.commit();
  }
  return { id, title };
}

// Observa o fetch lógico da tela: a API local /api/... pode fazer várias
// leituras do Firestore. A janela mede até a Promise que a própria tela espera.
function prepareBrowserMeasurement({ id, title, path }) {
  const admin = path === "/pedidos";
  const state = { started: null, list: null, ready: null, balanceStart: null, balanceEnd: null, balanceRequests: 0 };
  window.__duteMedicao = state;
  if (!window.__duteMedicaoFetch) {
    window.__duteMedicaoFetch = true;
    const original = window.fetch;
    window.fetch = async function (...args) {
      const current = window.__duteMedicao;
      const input = args[0];
      const url = new URL(typeof input === "string" ? input : (input.url ?? input.href), location.href);
      const watch = current.started !== null && url.pathname === "/api/stock-balances";
      if (watch) {
        current.balanceStart ??= performance.now();
        current.balanceRequests++;
      }
      const result = await original.apply(this, args);
      if (watch) current.balanceEnd = performance.now();
      return result;
    };
  }
  const start = event => {
    const link = event.target.closest("a");
    if (!link || new URL(link.href).pathname !== path) return;
    state.started = performance.now();
    document.removeEventListener("click", start, true);
    requestAnimationFrame(sample);
  };
  document.addEventListener("click", start, true);
  function sample() {
    const shown = el => el && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const at = performance.now();
    if (admin) {
      const titleNode = [...document.querySelectorAll("p")].find(el => el.firstChild?.textContent === title && shown(el));
      if (titleNode) {
        state.list ??= at;
        let parent = titleNode.parentElement;
        while (parent && parent.tagName !== "MAIN" && !parent.querySelector("button,a")) parent = parent.parentElement;
        const button = [...(parent?.querySelectorAll("button") ?? [])].find(node =>
          (node.querySelector('[data-camada="repouso"]')?.textContent ?? node.textContent).trim() === "Aprovar");
        if (shown(button) && !button.disabled && button.getAttribute("aria-disabled") !== "true") state.ready = at;
      }
    } else {
      const order = document.querySelector('button[data-pedido="' + CSS.escape(id) + '"]');
      if (shown(order) && !order.disabled) state.list = state.ready = at;
    }
    if (state.ready === null && at - state.started < 75000) requestAnimationFrame(sample);
  }
}

async function visit(page, route, data, round, cache) {
  const link = page.locator('a[href="' + route + '"]:visible').first();
  await link.waitFor({ timeout: 40000 });
  await page.evaluate(prepareBrowserMeasurement, { ...data, path: route });
  await link.click();
  await page.waitForFunction(() => window.__duteMedicao?.ready != null, null, { timeout: 76000 });
  const timing = await page.evaluate(() => {
    const s = window.__duteMedicao;
    return {
      lista_ms: Math.round(s.list - s.started), aprovar_ms: Math.round(s.ready - s.started),
      saldo_ms: s.balanceEnd === null ? null : Math.round(s.balanceEnd - s.balanceStart),
      apos_saldo_ms: s.balanceEnd === null ? null : Math.round(s.ready - s.balanceEnd),
      leituras_saldo: s.balanceRequests,
    };
  });
  if (route !== "/pedidos") delete timing.aprovar_ms;
  return { rota: route, rodada: round, cache, ...timing };
}

async function run(ctx) {
  assert.equal(ctx.baseURL, HML);
  const expected = process.env.AUDITORIA_REVISAO_ESPERADA;
  const initial = await revision(expected);
  const seedData = await seed(ctx);
  const rows = [];
  for (const [role, source, target] of [
    ["store", "/portal/reposicoes", "/portal/pedidos"],
    ["admin", "/estoque/posicoes", "/pedidos"],
  ]) {
    const logged = await ctx.page(role);
    // Mantém somente autenticação e preferências não sensíveis na memória
    // do runner. Cada par começa sem cache HTTP, Firestore, página ou Query.
    const auth = await logged.context().storageState({ indexedDB: true });
    auth.origins = auth.origins.filter(entry => entry.origin === HML).map(entry => ({
      ...entry, indexedDB: (entry.indexedDB ?? []).filter(db => db.name === "firebaseLocalStorageDb"),
    }));
    const browser = logged.context().browser();
    for (let round = 1; round <= RODADAS; round++) {
      const context = await browser.newContext({ storageState: auth, viewport, locale: "pt-BR", isMobile: true, hasTouch: true, serviceWorkers: "block" });
      try {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 100, downloadThroughput: 500000, uploadThroughput: 125000 });
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await page.goto(HML + source, { waitUntil: "domcontentloaded", timeout: 45000 });
        for (const cache of ["frio", "quente"]) {
          if (cache === "quente") {
            await page.goBack({ waitUntil: "domcontentloaded", timeout: 35000 });
            await page.waitForURL(url => url.pathname === source, { timeout: 15000 });
          }
          const row = await visit(page, target, seedData, round, cache);
          rows.push(row);
          console.log("DUTE_PEDIDOS_AMOSTRA " + JSON.stringify({ revisao: initial, ...row }));
        }
      } finally {
        await context.close();
      }
    }
  }
  assert.equal(await revision(expected), initial, "A revisão mudou durante o percurso");
  console.log("DUTE_PEDIDOS_MEDICAO " + JSON.stringify({ revisao: initial, skus: SKUS, pedidos: 1, amostras: rows.length }));
}

module.exports = { run, prepareBrowserMeasurement, revision };
