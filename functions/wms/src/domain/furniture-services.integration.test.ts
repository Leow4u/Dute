import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore } from "firebase-admin/firestore";
import { calculateBillingPeriod } from "../billing.js";
import { customerBillingConfigId } from "./billing-customer-policy.js";
import { readBillingOrderFreights } from "./billing-order-freight.js";
import { supplyOrders } from "./billing-operational-sources.js";
import { billingDocumentId } from "./billing-scope.js";
import { makeFurnitureContext } from "./furniture-context.js";
import {
  FURNITURE_SOURCES,
  furnitureInvoiceStockIds,
  furniturePublishedInvoices,
  furnitureStorageDays,
  loadFurnitureBillingMetrics,
  recordFurnitureOccupancy,
  recordFurnitureTrip,
} from "./furniture-billing.js";
import { serviceFurniture } from "./furniture-services.js";

const app = initializeApp(
  { projectId: "demo-dute-operations" },
  "furniture-services-" + randomUUID(),
);
const db = getFirestore(app);
const customer = "Service-" + randomUUID();
const account = db.collection("furniture_accounts").doc(customer);
const positionA = "A-" + randomUUID().toUpperCase(),
  positionB = "B-" + randomUUID().toUpperCase();
const scope = { enabled: true, read: ["predial"], write: ["predial"] };
const services = account.collection("services");
const balances = account.collection("balances");
const photo = "furniture/" + customer + "/predial/photos/triagem.jpg";
const month = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric",
  month: "2-digit",
  timeZone: "America/Sao_Paulo",
}).format(new Date());
const command = (role: string, action: string, data: Record<string, unknown>) =>
  db.runTransaction((tx) =>
    serviceFurniture(
      makeFurnitureContext(
        db,
        tx,
        { uid: role, role },
        customer,
        scope,
        randomUUID(),
      ),
      action,
      data,
    ),
  );

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Use o emulador.");
  await account.set({ enabled: true });
  await Promise.all(
    [positionA, positionB].map((location) =>
      db
        .collection("warehouse_positions")
        .doc(location)
        .set({ customer_code: customer, status: "active" }),
    ),
  );
});
after(() => deleteApp(app));

it("mantém as unidades não classificadas no Geral até a conciliação", async () => {
  const ref = balances.doc("inventario-geral");
  await ref.set({ stock_id: "geral", quantity: 1, blocked: 1, reserved: 0 });
  await assert.rejects(
    db.runTransaction((tx) =>
      serviceFurniture(
        makeFurnitureContext(
          db,
          tx,
          { uid: "admin", role: "admin" },
          customer,
          { enabled: true, read: null, write: null },
          randomUUID(),
        ),
        "service.request",
        {
          stock_id: "geral",
          balance_id: ref.id,
          kind: "maintenance",
          quantity: 1,
        },
      ),
    ),
    /Classifique o saldo/,
  );
  assert.equal((await ref.get()).get("service_held"), undefined);
});

it("reserva unidades avariadas para manutenção, libera somente as reparadas e mede um serviço", async () => {
  const row = balances.doc("lote");
  await row.set({
    sku: "cadeira",
    name: "Cadeira",
    stock_id: "predial",
    location: positionA,
    condition: "ruim",
    quantity: 8,
    blocked: 8,
    reserved: 0,
  });
  const req = await command("cliente", "service.request", {
    stock_id: "predial",
    balance_id: row.id,
    kind: "maintenance",
    quantity: 3,
  });
  assert.equal((await row.get()).get("blocked"), 8);
  await assert.rejects(
    command("cliente", "service.complete", {
      service_id: req.id,
      photo,
      condition: "bom",
      location: positionA,
    }),
    /acesso/,
  );
  await assert.rejects(
    command("wms", "service.complete", {
      service_id: req.id,
      photo: "https://externo",
      condition: "bom",
      location: positionA,
    }),
    /foto/,
  );
  await command("wms", "service.complete", {
    service_id: req.id,
    photo,
    condition: "bom",
    location: positionA,
  });
  const target = await balances
    .doc((await services.doc(req.id).get()).get("target_balance_id"))
    .get();
  assert.deepEqual(
    [target.get("quantity"), target.get("blocked"), target.get("condition")],
    [3, 0, "bom"],
  );
  const source = await row.get();
  assert.deepEqual(
    [source.get("quantity"), source.get("blocked"), source.get("service_held")],
    [5, 5, 0],
  );
  await assert.rejects(
    command("wms", "service.complete", {
      service_id: req.id,
      photo,
      condition: "bom",
      location: positionA,
    }),
    /encerrado/,
  );
  const metrics = await loadFurnitureBillingMetrics(account, month);
  assert.equal(metrics[FURNITURE_SOURCES.maintenance], 1);
});

it("bloqueia descarte sem autorização, permite desistência e baixa após execução", async () => {
  const ref = balances.doc("mesa");
  await ref.set({
    sku: "mesa",
    name: "Mesa",
    stock_id: "predial",
    location: "MESAS",
    quantity: 5,
    blocked: 0,
    reserved: 1,
  });
  await db.runTransaction(async (tx) =>
    recordFurnitureOccupancy(
      makeFurnitureContext(
        db,
        tx,
        { uid: "admin", role: "admin" },
        customer,
        scope,
        randomUUID(),
      ),
      {
        stock_id: "predial",
        balance_id: ref.id,
        location: "MESAS",
        delta_quantity: 5,
      },
    ),
  );
  const args = {
    kind: "discard",
    balance_id: ref.id,
    stock_id: "predial",
    quantity: 2,
    notes: "Tampo avariado.",
  };
  const first = await command("cliente", "service.request", args);
  await assert.rejects(
    command("wms", "service.authorize", { service_id: first.id }),
    /acesso/,
  );
  await assert.rejects(
    command("wms", "service.complete", { service_id: first.id }),
    /autorização/,
  );
  await command("cliente", "service.cancel", { service_id: first.id });
  assert.equal((await ref.get()).get("blocked"), 0);
  const next = await command("cliente", "service.request", args);
  await command("admin", "service.authorize", { service_id: next.id });
  await command("wms", "service.complete", { service_id: next.id });
  const final = await ref.get();
  assert.deepEqual(
    [final.get("quantity"), final.get("reserved"), final.get("blocked")],
    [3, 1, 0],
  );
  assert.equal(
    (
      await db
        .collection("movements")
        .doc("furniture_service_" + next.id)
        .get()
    ).get("billable"),
    false,
  );
});

it("limita devoluções à entrega de origem mesmo sob concorrência e mantém a peça bloqueada se voltar avariada", async () => {
  const ref = balances.doc("monitor");
  await ref.set({
    sku: "monitor",
    name: "Monitor",
    asset_id: ref.id,
    stock_id: "predial",
    location: positionB,
    quantity: 0,
    reserved: 0,
    blocked: 0,
  });
  await account
    .collection("shipments")
    .doc("entrega")
    .set({
      stock_id: "predial",
      status: "delivered",
      allocations: [{ balance_id: ref.id, quantity: 1 }],
    });
  const args = {
    balance_id: ref.id,
    stock_id: "predial",
    kind: "return",
    quantity: 1,
    shipment_id: "entrega",
  };
  const results = await Promise.allSettled([
    command("cliente", "service.request", args),
    command("cliente", "service.request", args),
  ]);
  const successes = results.filter((r) => r.status === "fulfilled");
  assert.equal(successes.length, 1);
  assert.equal((await ref.get()).get("quantity"), 0);
  await command("wms", "service.complete", {
    service_id: successes[0].value.id,
    condition: "danificado",
    location: positionB,
    photo,
  });
  assert.deepEqual(
    [(await ref.get()).get("quantity"), (await ref.get()).get("blocked")],
    [1, 1],
  );
  await assert.rejects(command("cliente", "service.request", args), /saldo/);
});

it("uma viagem compartilhada por remessas é cobrada uma vez pelo preço da LPU", async () => {
  await Promise.all(
    ["predial", "espacos"].map((stockId) =>
      db.runTransaction(async (tx) =>
        recordFurnitureTrip(
          makeFurnitureContext(
            db,
            tx,
            { uid: "wms", role: "wms" },
            customer,
            scope,
            randomUUID(),
          ),
          "TRIP-1",
          stockId,
        ),
      ),
    ),
  );
  const metrics = await loadFurnitureBillingMetrics(account, month);
  assert.equal(metrics[FURNITURE_SOURCES.trips], 1);
  const events = await account
    .collection("billing_events")
    .where("trip_id", "==", "TRIP-1")
    .get();
  assert.equal(events.size, 1);
  assert.deepEqual(events.docs[0].get("stock_ids").sort(), [
    "espacos",
    "predial",
  ]);
  const result = calculateBillingPeriod({
    competencia: month,
    usage: { metrics },
    priceList: [
      {
        id: "item",
        grupo: "transporte",
        item: "Viagem para obra",
        auto_source: FURNITURE_SOURCES.trips,
        valor_unit: "123.45",
      },
    ],
  });
  assert.equal(result.total_cents, 12345);
});

it("a ordem espelhada de uma viagem não gera frete avulso nem abastecimento de loja", async () => {
  const orderId = "mobilia-" + randomUUID();
  const order = {
    id: orderId,
    customer_code: customer,
    stock_id: "predial",
    source: "furniture_shipment",
    status: "delivered",
    order_purpose: "store_replenishment",
    destination_state: "SP",
    freight: { mode: "carrier" },
    created_at: new Date(),
  };
  await Promise.all([
    db.collection("orders").doc(orderId).set(order),
    db.collection("order_freight_finance").doc(orderId).set({
      order_id: orderId,
      customer_code: customer,
      stock_id: "predial",
      billing_competencia: month,
      review_status: "approved",
      billing_basis: "separate",
      customer_charge_cents: 200,
    }),
  ]);
  assert.deepEqual(
    await db.runTransaction((tx) =>
      readBillingOrderFreights(db, tx, customer, month),
    ),
    [],
  );
  const supply = supplyOrders(month, [order], [], []);
  assert.equal(
    supplyOrders(month, [{ ...order, source: "wms" }], [], []).metrics
      .abastecimento_sp,
    1,
  );
  assert.deepEqual(supply.metrics, {
    abastecimento_sp: 0,
    abastecimento_rj: 0,
  });
});

it("posição física compartilhada é cobrada uma vez ao dia e transferência de área preserva o pico físico", () => {
  const entry = {
    day: "2026-09-02",
    seconds: 12,
    nanos: 0,
    operation: "troca",
  };
  const result = furnitureStorageDays(
    [
      { location: "A", delta: 7 },
      { location: "A", delta: 3 },
    ],
    [
      { ...entry, location: "A", delta: -7 },
      { ...entry, location: "A", delta: 7 },
      {
        ...entry,
        day: "2026-09-03",
        operation: "saida",
        location: "A",
        delta: -10,
      },
    ],
    "2026-09-04",
  );
  assert.deepEqual(result, {
    [FURNITURE_SOURCES.pieces]: 30,
    [FURNITURE_SOURCES.positions]: 3,
  });
});

it("publica só as linhas das áreas autorizadas depois do corte, com concessão financeira explícita", async () => {
  const [year, m] = month.split("-").map(Number);
  const previous = new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 7);
  const earlier = new Date(Date.UTC(year, m - 3, 1)).toISOString().slice(0, 7);
  const project = "Billing-" + randomUUID();
  const a = db.collection("furniture_accounts").doc(project);
  const grant = a.collection("grants").doc("caixa");
  const adminAreas = [
    { id: "predial" },
    { id: "espacos" },
    { id: "store" },
    { id: "geral" },
  ];
  await a.set({
    enabled: true,
    activated_at: Timestamp.fromDate(new Date(Date.UTC(year - 1, 0, 1))),
  });
  await Promise.all(
    adminAreas
      .filter((area) => area.id !== "geral")
      .map(({ id }) =>
        db
          .collection("client_access")
          .doc(project)
          .collection("stocks")
          .doc(id)
          .set({ name: id }),
      ),
  );
  await a
    .collection("opening_occupancy")
    .doc("monitores")
    .set({ stock_id: "predial", location: "M", quantity: 12 });
  const coverage = () =>
    db.runTransaction((tx) => furnitureInvoiceStockIds(a, tx, previous));
  await a
    .collection("opening_occupancy")
    .doc("cadeiras")
    .set({ stock_id: "geral", location: "A", quantity: 3 });
  assert.equal(await coverage(), null);
  await a
    .collection("general_months")
    .doc(earlier)
    .set({ month: earlier, delta: -3 });
  await a
    .collection("general_months")
    .doc(month)
    .set({ month, delta: 5, activity: true });
  assert.deepEqual(await coverage(), ["espacos", "predial", "store"]);
  await a
    .collection("general_months")
    .doc(previous)
    .set({ month: previous, activity: true });
  assert.equal(await coverage(), null);
  const projected = db
    .collection("client_invoices")
    .doc(billingDocumentId(project, previous));
  await projected.set({
    customer_code: project,
    competencia: previous,
    status: "pago",
    total_cents: 4500,
    furniture_stock_ids: ["predial", "espacos", "store"],
    private_link: "nao-publicar",
    lines: [
      {
        item: "Viagem",
        auto_source: FURNITURE_SOURCES.trips,
        qtde: 1,
        total_cents: 4500,
        unidade: "viagem",
        email: "interno",
      },
    ],
  });
  await db
    .collection("client_access")
    .doc(project)
    .set({ modules: ["wms", "financeiro"] });
  const read = (ids: string[]) =>
    db.runTransaction((tx) =>
      furniturePublishedInvoices(
        makeFurnitureContext(
          db,
          tx,
          { uid: "caixa", role: "cliente" },
          project,
          { enabled: true, read: ids, write: [] },
          "",
        ),
        adminAreas,
      ),
    );
  assert.equal(await read(["predial", "espacos", "store"]), undefined);
  await grant.set({ billing_consolidated: true });
  assert.equal(await read(["predial"]), undefined);
  assert.deepEqual(await read(["predial", "espacos", "store"]), {
    invoices: [
      {
        id: projected.id,
        competencia: previous,
        status: "pago",
        total_cents: 4500,
        linhas: [
          {
            item: "Viagem",
            quantidade: 1,
            total_cents: 4500,
            unidade: "viagem",
          },
        ],
      },
    ],
  });
  await projected.update({
    lines: [{ item: "Cobrança manual", qtde: 1, total_cents: 4500 }],
  });
  assert.deepEqual(await read(["predial", "espacos", "store"]), {
    invoices: [],
  });
  await db
    .collection("client_access")
    .doc(project)
    .update({ modules: ["wms"] });
  assert.equal(await read(["predial", "espacos", "store"]), undefined);
});

it("a competência congela o uso, precifica pela LPU do cliente e preserva a fatura emitida", async () => {
  const wms = await import("../index.js");
  const company = "Contract-" + randomUUID();
  const financeUid = "fin-" + randomUUID();
  const adminUid = "admin-" + randomUUID();
  const ac = db.collection("furniture_accounts").doc(company);
  const [year, m] = month.split("-").map(Number);
  const closedMonth = new Date(Date.UTC(year, m - 2, 1))
    .toISOString()
    .slice(0, 7);
  const data = { customer_code: company, competencia: closedMonth };
  const call = (
    fn: { run(request: never): unknown },
    body: Record<string, unknown>,
    uid = financeUid,
  ) =>
    fn.run({
      auth: { uid, token: { email: uid + "@example.org" } },
      data: body,
      rawRequest: {},
    } as never) as Promise<{ total_cents?: number; review_version?: string }>;
  await Promise.all([
    db
      .collection("users")
      .doc(financeUid)
      .set({ role: "financeiro", access_disabled: false }),
    db
      .collection("users")
      .doc(adminUid)
      .set({ role: "admin", access_disabled: false }),
    ac.set({
      enabled: true,
      activated_at: Timestamp.fromDate(new Date(Date.UTC(year - 1, 0, 1))),
    }),
    db
      .collection("billing_config")
      .doc(customerBillingConfigId(company))
      .set({
        customer_code: company,
        operational_policy: {
          sources: ["inventario_pecas"],
          vigente_de: "2020-01",
        },
      }),
    db
      .collection("billing_price_list")
      .doc("inventory-" + randomUUID())
      .set({
        customer_code: company,
        item: "Inventário",
        grupo: "servicos",
        unidade: "peça",
        auto_source: "inventario_pecas",
        ativo: true,
        valor_unit: 1,
      }),
    db
      .collection("client_access")
      .doc(company)
      .collection("stocks")
      .doc("predial")
      .set({ name: "Predial" }),
    ac
      .collection("billing_events")
      .doc("viagem")
      .set({
        source: FURNITURE_SOURCES.trips,
        quantity: 1,
        stock_ids: ["predial"],
        month: closedMonth,
      }),
    db
      .collection("price_tables")
      .doc(company)
      .set({
        customer_code: company,
        vigente_de: "2020-01-01",
        precos: {
          trip: { codigo: "TR", descricao_cliente: "Viagem", preco: "141.55" },
        },
      }),
  ]);
  const itemId = "rate-" + randomUUID();
  await call(wms.mutateManagedEntity, {
    resource: "billing_price_list",
    action: "create",
    id: itemId,
    idempotency_key: itemId,
    data: {
      customer_code: company,
      item: "Viagem por obra",
      grupo: "transporte",
      auto_source: FURNITURE_SOURCES.trips,
      lpu_item_id: "trip",
      valor_unit: 0,
    },
  });
  assert.equal(
    (await db.collection("billing_price_list").doc(itemId).get()).get(
      "customer_code",
    ),
    company,
  );
  const preview = await call(wms.getBillingPreview, data);
  assert.equal(preview.total_cents, 14155);
  const frozen = await db
    .collection("billing_operational_snapshots")
    .doc(billingDocumentId(company, closedMonth))
    .get();
  assert.equal(frozen.get("usage.metrics.mobiliario_viagem"), 1);
  assert.ok(frozen.get("operational_sources.evidence.inventario_pecas"));
  await ac
    .collection("billing_events")
    .doc("viagem-posterior")
    .set({ source: FURNITURE_SOURCES.trips, quantity: 1, month: closedMonth });
  const emission = {
    ...data,
    expected_review_version: preview.review_version,
  };
  await assert.rejects(call(wms.emitBillingInvoice, emission), /administração/);
  await call(wms.emitBillingInvoice, emission, adminUid);
  const projected = await db
    .collection("client_invoices")
    .doc(billingDocumentId(company, closedMonth))
    .get();
  assert.equal(projected.get("total_cents"), 14155);
  assert.deepEqual(projected.get("furniture_stock_ids"), ["predial", "store"]);
  const trip = projected
    .get("lines")
    .find(
      (line: { auto_source: string }) =>
        line.auto_source === FURNITURE_SOURCES.trips,
    );
  assert.equal(trip.tabela_id, company);
  assert.equal(trip.unidade, "viagem");

  const earlierMonth = new Date(Date.UTC(year, m - 3, 1))
    .toISOString()
    .slice(0, 7);
  const earlier = { customer_code: company, competencia: earlierMonth };
  const earlierPreview = await call(wms.getBillingPreview, earlier);
  const adjusted = await call(wms.saveBillingManual, {
    ...earlier,
    expected_review_version: earlierPreview.review_version,
    review_items: [
      {
        price_list_id: itemId,
        override_qty: 2,
        internal_note: "Ajuste comercial da competência.",
      },
    ],
  });
  await call(
    wms.emitBillingInvoice,
    { ...earlier, expected_review_version: adjusted.review_version },
    adminUid,
  );
  const manualInvoice = await db
    .collection("client_invoices")
    .doc(billingDocumentId(company, earlierMonth))
    .get();
  assert.equal(manualInvoice.get("total_cents"), 28310);
  assert.equal(manualInvoice.get("furniture_stock_ids"), undefined);
});
