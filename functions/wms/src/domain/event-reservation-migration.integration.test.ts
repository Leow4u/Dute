import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, type Firestore } from "firebase-admin/firestore";
import { randomUUID } from "node:crypto";

const projectId = "demo-dute-homolog";
assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? "", /^(localhost|127\.0\.0\.1):\d+$/);
process.env.GCLOUD_PROJECT = projectId;
const { eventReservationRef } = await import("./event-calendar.js");
const { migrateEventReservation } = await import("./event-reservation-migration.js");
const { confirmEventEditionTransaction } = await import("./eventos/confirmacao.js");
const { adoptOrderIntoEditionTransaction } = await import("./eventos/adocao.js");
const { advanceWarehouseTaskTransaction, clientScopedInventoryId } = await import("./operations.js");

const customer = "Cliente de teste";
let app: ReturnType<typeof initializeApp>;
let db: Firestore;
before(() => {
  app = initializeApp({ projectId }, "migracao-reservas-test");
  db = getFirestore(app, "migracao-reservas-testes");
});
after(async () => { await deleteApp(app); });

async function seed(status: "enviado" | "confirmado", taskStatus = "planned") {
  const id = randomUUID();
  const sku = `SKU-${id}`;
  const request = `req_${id}`;
  const order = `ord_${request}`;
  const stock = db.doc(`stock_balances/${id}`);
  const catalog = db.doc(`skus/${sku.toUpperCase()}`);
  const projection = db.collection("client_inventory").doc(clientScopedInventoryId(customer, sku));
  const item = { sku_code: sku, quantity: 3 };
  const confirmed = status === "confirmado";
  const batch = db.batch();
  batch.set(db.doc(`client_event_editions/${id}`), {
    status, edicao: 1, customer_code: customer, event_name: "Feira de teste", label: "Edição A", itens: [item],
    separar_ate: "2031-01-27",
    cronograma: [{ tipo: "retorno_ao_estoque", previsto: { data: "2031-01-31" } }],
    pedido: { request_id: request, order_id: confirmed ? order : null },
  });
  batch.set(db.doc(`customer_requests/${request}`), {
    event_edition_id: id, status: confirmed ? "approved" : "open", type: "retirada",
    customer_code: customer, items: [item], stock_reservation_status: "reserved",
  });
  batch.set(db.doc(`client_request_status/${request}`), { customer_code: customer, reserved_quantity_total: 3 });
  // Duas linhas no mesmo saldo. A quarta unidade foi reservada para outro pedido.
  for (const [i, qty] of [1, 2].entries()) {
    batch.set(db.doc(`stock_reservations/${id}_${i}`), {
      status: "reserved", sku_code: sku, location_id: "A-01", reserved_qty: qty,
      customer_request_id: request, customer_code: customer, ...(confirmed && { order_id: order }),
    });
  }
  batch.set(stock, { sku_code: sku, customer_code: customer, location_id: "A-01", qty_on_hand: 7, qty_reserved: 4, qty_available: 3 });
  batch.set(projection, { sku_code: sku, customer_code: customer, qty_on_hand: 7, qty_reserved: 4, qty_available: 3 });
  batch.set(catalog, { sku_code: sku, customer_code: customer, estoque_atual: 7, estoque_disponivel: 3, estoque_reservado: 4 });
  if (confirmed) {
    const linked = { customer_code: customer, customer_request_id: request, order_id: order };
    batch.set(db.doc(`orders/${order}`), { ...linked, event_edition_id: id, status: "PENDENTE" });
    batch.set(db.doc(`pick_tasks/${id}`), { ...linked, status: taskStatus, picked_units: 0 });
    batch.set(db.doc(`order_items/${id}`), { ...linked, status: "open", picked_qty: 0 });
    batch.set(db.doc(`pick_lines/${id}`), { ...linked, pick_task_id: id, status: "open", qty_picked: 0 });
  }
  await batch.commit();
  return { id, sku, request, order, stock, catalog, projection };
}

describe("migração das reservas físicas de eventos", () => {
  it("converte a confirmada ainda planejada uma única vez e mantém a reserva do outro pedido", async () => {
    const { id, sku, request, order, stock, catalog, projection } = await seed("confirmado");
    assert.equal(await migrateEventReservation(db, id), "pronta_para_converter");
    assert.equal((await stock.get()).get("qty_reserved"), 4);
    assert.equal(await migrateEventReservation(db, id, true), "convertida");
    assert.equal(await migrateEventReservation(db, id, true), "sem_reserva_fisica");
    const reservation = await eventReservationRef(db, request, sku).get();
    assert.equal(reservation.get("event_edition_id"), id);
    assert.equal(reservation.get("order_id"), order);
    assert.equal(reservation.get("quantity"), 3);
    assert.equal(reservation.get("separation_date"), "2031-01-27");
    assert.equal(reservation.get("return_date"), "2031-01-31");
    assert.equal(reservation.get("return_buffer_days"), 1);
    assert.equal(reservation.get("status"), "scheduled");
    assert.equal((await stock.get()).get("qty_reserved"), 1);
    assert.equal((await projection.get()).get("qty_available"), 6);
    assert.equal((await catalog.get()).get("estoque_reservado"), 1);
    assert.equal((await db.doc(`pick_lines/${id}`).get()).exists, false);
    assert.equal((await db.doc(`order_items/${id}`).get()).exists, false);
    assert.equal((await db.doc(`pick_tasks/${id}`).get()).get("status"), "planned");
    await advanceWarehouseTaskTransaction(db, {
      task_uid: `picking:${id}`, expected_status: "planned", idempotency_key: `separar-${id}`,
    }, { uid: "operador-de-teste", role: "wms" });
    const lines = await db.collection("pick_lines").where("pick_task_id", "==", id).get();
    assert.equal(lines.size, 1);
    assert.equal(lines.docs[0]!.get("location_id"), "A-01");
    assert.equal((await stock.get()).get("qty_reserved"), 4);
    assert.equal(await migrateEventReservation(db, id, true), "separacao_iniciada");
  });

  it("recusa converter pedidos ou saldos de um estoque nomeado, sem desfazer a reserva", async () => {
    const { id, sku, request, stock } = await seed("confirmado");
    const pedido = db.doc(`customer_requests/${request}`);
    await pedido.update({ stock_id: "institucional" });
    await assert.rejects(migrateEventReservation(db, id, true), { code: "failed-precondition" });
    await pedido.update({ stock_id: "store" });
    await stock.update({ stock_id: "institucional" });
    await assert.rejects(migrateEventReservation(db, id, true), { code: "failed-precondition" });
    assert.equal((await stock.get()).get("qty_reserved"), 4);
    assert.equal((await eventReservationRef(db, request, sku).get()).exists, false);
  });

  it("libera o legado da edição enviada sem comprometer o período antes da confirmação", async () => {
    const { id, sku, request, stock } = await seed("enviado");
    assert.equal(await migrateEventReservation(db, id, true), "liberada");
    assert.equal((await eventReservationRef(db, request, sku).get()).exists, false);
    assert.equal((await stock.get()).get("qty_reserved"), 1);
    assert.equal((await db.doc(`client_request_status/${request}`).get()).get("reserved_quantity_total"), 0);
    assert.equal((await db.doc(`client_event_editions/${id}`).get()).get("status"), "enviado");
  });

  it("confirma o envio legado sem dupla contagem, antes de executar o migrador em lote", async () => {
    const { id, request, sku, stock, catalog, projection } = await seed("enviado");
    await Promise.all([
      stock.update({ qty_on_hand: 4, qty_available: 0 }),
      projection.update({ qty_on_hand: 4, qty_available: 0 }),
      catalog.update({ estoque_atual: 4, estoque_disponivel: 0 }),
    ]);
    const result = await confirmEventEditionTransaction(db, {
      id, expected_edicao: 1, separar_ate: "2031-01-27", idempotency_key: `confirmar-${id}`,
    }, { uid: "coordenacao-de-teste", role: "admin" });
    assert.equal(result.status, "confirmado");
    assert.equal((await eventReservationRef(db, request, sku).get()).get("quantity"), 3);
    assert.equal((await stock.get()).get("qty_reserved"), 1);
    assert.equal((await db.doc(`customer_requests/${request}`).get()).get("stock_reservation_status"), "scheduled");
  });

  it("preserva saldos, linhas e reservas de uma separação iniciada", async () => {
    const { id, request, sku, stock } = await seed("confirmado", "in_progress");
    assert.equal(await migrateEventReservation(db, id, true), "separacao_iniciada");
    assert.equal((await stock.get()).get("qty_reserved"), 4);
    assert.equal((await db.doc(`pick_lines/${id}`).get()).exists, true);
    assert.equal((await db.doc(`stock_reservations/${id}_1`).get()).exists, true);
    assert.equal((await eventReservationRef(db, request, sku).get()).exists, false);
  });

  it("adota um pedido planejado e converte suas reservas na mesma operação", async () => {
    const { id, request, order, sku, stock } = await seed("confirmado");
    const edition = db.doc(`client_event_editions/${id}`);
    await Promise.all([
      edition.update({
        status: "enviado", pedido: null, edicao: 2, itens: [],
        cronograma: [
          { tipo: "entrega_no_local", previsto: { data: "2031-01-28", hora: "07:00" } },
          { tipo: "evento", previsto: { data: "2031-01-29" } },
          { tipo: "retorno_ao_estoque", previsto: { data: "2031-01-31" } },
        ],
      }),
      db.doc(`customer_requests/${request}`).update({ event_edition_id: FieldValue.delete() }),
      db.doc(`orders/${order}`).update({ event_edition_id: FieldValue.delete(), created_at: "2030-12-01T14:00:00Z" }),
    ]);
    const input = { edition_id: id, request_id: request, idempotency_key: `adotar-${id}` };
    const actor = { uid: "operador-de-teste", role: "admin" };
    const first = await adoptOrderIntoEditionTransaction(db, input, actor);
    assert.deepEqual(await adoptOrderIntoEditionTransaction(db, input, actor), first);
    assert.equal(first.status, "confirmado");
    assert.equal((await stock.get()).get("qty_reserved"), 1);
    assert.equal((await eventReservationRef(db, request, sku).get()).get("quantity"), 3);
    assert.equal((await db.doc(`pick_tasks/${id}`).get()).get("stock_reservation_status"), "scheduled");
    assert.equal((await edition.get()).get("pedido.order_id"), order);
  });

  it("mantém a reserva física inteira se o saldo não permite a conversão", async () => {
    const { id, request, sku, stock } = await seed("confirmado");
    await stock.update({ qty_reserved: 2 });
    await assert.rejects(migrateEventReservation(db, id, true), /saldo.*liberação/);
    assert.equal((await db.doc(`stock_reservations/${id}_0`).get()).exists, true);
    assert.equal((await eventReservationRef(db, request, sku).get()).exists, false);
  });
});
