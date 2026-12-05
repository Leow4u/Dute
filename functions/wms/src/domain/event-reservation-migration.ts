import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import { editionEventPeriod, eventCalendarRef, eventReservationRef, touchEventCalendar } from "./event-calendar.js";
import { DEFAULT_RETURN_BUFFER_DAYS, isReturnBufferDays } from "./event-periods.js";
import { DEFAULT_STOCK_ID } from "./customer-stocks.js";
import { itemDoEstoqueDeEventos } from "./eventos/estoque.js";
import { descricaoDaEdicao, viewDaEdicao, type EdicaoView } from "./eventos/edicao.js";
import { EDICOES_COLLECTION } from "./eventos/edicao-gravacao.js";
import {
  assertInventoryOperationsEnabled, assertSingleBalance,
  balancesAfter, clientScopedInventoryId, clientSplit, createEvent, readRows, resolveCatalogAggregateTargets,
  skuBalancesQuery, type BalanceWrite,
} from "./operations.js";

function positiveQuantity(value: unknown) {
  const quantity = Number(value);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new HttpsError("failed-precondition", "Quantidade de reserva inválida.");
  return quantity;
}

/** Uma edição por transação, incluindo tarefa, compromissos, saldos e projeções. */
export async function migrateEventReservation(db: Firestore, editionId: string, apply = false) {
  const editionRef = db.collection(EDICOES_COLLECTION).doc(editionId);
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(editionRef)).data();
    if (!data) throw new HttpsError("failed-precondition", "Edição não encontrada.");
    if (!itemDoEstoqueDeEventos(data)) throw new HttpsError("failed-precondition", "A edição pertence a outro estoque.");
    const plan = await prepareLegacyEventConversion(tx, db, viewDaEdicao(editionId, data), data.return_buffer_days, "vinculada");
    return apply && "commit" in plan ? plan.commit() : plan.status;
  });
}

type LegacyConversion =
  | { status: "fora_do_escopo" | "sem_itens_de_estoque" | "separacao_iniciada" | "sem_reserva_fisica" }
  | {
      status: "pronta_para_converter" | "pronta_para_liberar";
      releasedBySku: Map<string, number>;
      commit(): "convertida" | "liberada";
    };

/** A leitura antecede a primeira escrita da migração, da adoção ou da confirmação. */
export async function prepareLegacyEventConversion(
  tx: Transaction, db: Firestore, edition: EdicaoView, returnBufferDays: unknown,
  mode: "vinculada" | "adocao",
): Promise<LegacyConversion> {
  const editionId = edition.id;
  const expectedLink = mode === "adocao" ? null : editionId;
  const timestamp = FieldValue.serverTimestamp();
  if (edition.status !== "enviado" && edition.status !== "confirmado") return { status: "fora_do_escopo" };
  const requestId = edition.pedido?.request_id;
  if (!requestId) {
    if (edition.itens.length) throw new HttpsError("failed-precondition", "Edição com itens sem solicitação vinculada.");
    return { status: "sem_itens_de_estoque" };
  }
  const customer = edition.customer_code;
  const approved = edition.status === "confirmado";
  const requestRef = db.collection("customer_requests").doc(requestId);
  const orderId = edition.pedido?.order_id ?? `ord_${requestId}`;
  const orderRef = db.collection("orders").doc(orderId);
  const [requestSnap, reservations, tasks, orderSnapshot] = await Promise.all([
    tx.get(requestRef),
    readRows(tx, db.collection("stock_reservations").where("customer_request_id", "==", requestId)),
    readRows(tx, db.collection("pick_tasks").where("order_id", "==", orderId)),
    tx.get(orderRef),
  ]);
  const request = requestSnap.data();
  if (!request || !itemDoEstoqueDeEventos(request) || (request.event_edition_id ?? null) !== expectedLink || request.customer_code !== customer) {
    throw new HttpsError("failed-precondition", "A solicitação não corresponde ao cliente e à edição.");
  }
  const task = tasks[0];
  const order = orderSnapshot.data();
  if ((order && !itemDoEstoqueDeEventos(order)) || [...tasks, ...reservations].some(row => !itemDoEstoqueDeEventos(row.data))) {
    throw new HttpsError("failed-precondition", "As reservas, as tarefas e o pedido da edição devem ser do estoque original.");
  }
  if (edition.pedido?.separado_em || tasks.some(({ data }) => data.status !== "planned" || Number(data.picked_units) > 0)
    || reservations.some(({ data }) => ["picked", "consumed"].includes(String(data.status)))) {
    return { status: "separacao_iniciada" };
  }
  if (!reservations.length) {
    if (mode === "adocao" && approved) throw new HttpsError("failed-precondition", "O pedido aprovado não tem reservas físicas para adotar.");
    return { status: "sem_reserva_fisica" };
  }
  if (request.type !== "retirada" || request.status !== (approved ? "approved" : "open")
    || tasks.length > 1 || Boolean(order) !== approved || Boolean(task) !== approved
    || (order && (order.customer_code !== customer || order.customer_request_id !== requestId
      || (order.event_edition_id ?? null) !== expectedLink || order.status !== "PENDENTE"))
    || (task && (task.data.customer_code !== customer || task.data.customer_request_id !== requestId))
    || (request.created_entities?.order_id && request.created_entities.order_id !== orderId)
    || (request.created_entities?.pick_task_id && request.created_entities.pick_task_id !== task?.id)
    || reservations.some(({ data }) => data.status !== "reserved" || data.customer_code !== customer
      || (data.order_id ?? null) !== (approved ? orderId : null))) {
    throw new HttpsError("failed-precondition", "Vínculos ou situação das reservas divergem do pedido. Confira antes da conversão.");
  }
  await assertInventoryOperationsEnabled(tx, db);
  const period = approved ? editionEventPeriod(edition, edition.separar_ate) : null;
  const buffer = returnBufferDays ?? DEFAULT_RETURN_BUFFER_DAYS;
  if (!isReturnBufferDays(buffer)) throw new HttpsError("failed-precondition", "Folga de retorno inválida.");
  const event = period ? { ...period, return_buffer_days: buffer, event_name: descricaoDaEdicao(edition.event_name, edition.label) } : null;
  const items = request.items as { sku_code: string; quantity: number; location_id?: string }[];
  const requested = new Map<string, number>();
  for (const item of items) {
    requested.set(item.sku_code, (requested.get(item.sku_code) ?? 0) + positiveQuantity(item.quantity));
  }
  const bySku = new Map<string, { byLocation: Map<string, number>; quantity: number; clientItemCode?: string }>();
  for (const { data } of reservations) {
    if (!data.sku_code || !data.location_id) throw new HttpsError("failed-precondition", "SKU ou endereço ausente na reserva.");
    const qty = positiveQuantity(data.reserved_qty);
    const skuCode = String(data.sku_code);
    const location = String(data.location_id);
    const sku = bySku.get(skuCode) ?? { byLocation: new Map<string, number>(), quantity: 0, clientItemCode: typeof data.client_item_code === "string" ? data.client_item_code : undefined };
    sku.quantity += qty;
    sku.byLocation.set(location, (sku.byLocation.get(location) ?? 0) + qty);
    bySku.set(skuCode, sku);
  }
  if (requested.size !== bySku.size || [...requested].some(([sku, qty]) => bySku.get(sku)?.quantity !== qty)) {
    throw new HttpsError("failed-precondition", "O total reservado por SKU diverge dos itens do pedido.");
  }
  const [pickLines, orderItems] = await Promise.all([
    readRows(tx, db.collection("pick_lines").where("order_id", "==", orderId)),
    readRows(tx, db.collection("order_items").where("order_id", "==", orderId)),
  ]);
  const oldLines = [...pickLines, ...orderItems];
  if (pickLines.some(({ data }) => data.separated_at || Number(data.separated_qty) > 0)) return { status: "separacao_iniciada" };
  if (oldLines.some(({ data }) => !itemDoEstoqueDeEventos(data) || data.customer_code !== customer || data.status !== "open"
    || Number(data.qty_picked ?? data.picked_qty) > 0)) {
    throw new HttpsError("failed-precondition", "Há linhas fora do estado inicial de separação.");
  }
  const plans = await Promise.all([...bySku].map(async ([sku, released]) => {
    const ref = eventReservationRef(db, requestId, sku);
    const [calendarReservation, rows, catalog] = await Promise.all([
      tx.get(ref),
      readRows(tx, skuBalancesQuery(db, customer, sku)),
      resolveCatalogAggregateTargets(tx, db, sku, released.clientItemCode, { customerCode: customer, stockId: DEFAULT_STOCK_ID }),
      tx.get(eventCalendarRef(db, customer, sku)),
    ]);
    if (rows.some(row => !itemDoEstoqueDeEventos(row.data))) throw new HttpsError("failed-precondition", "O saldo usado na reserva da edição pertence a outro estoque.");
    if (calendarReservation.exists) throw new HttpsError("failed-precondition", "Já existe compromisso por período junto da reserva física antiga.");
    const writes: BalanceWrite[] = [];
    for (const [location, qty] of released.byLocation) {
      const row = assertSingleBalance(rows.filter(({ data }) => data.location_id === location), sku, location);
      const reserved = Number(row.data.qty_reserved);
      const onHand = Number(row.data.qty_on_hand);
      if (!Number.isFinite(reserved) || !Number.isFinite(onHand) || reserved < qty || reserved > onHand) {
        throw new HttpsError("failed-precondition", `O saldo em ${location} não comporta a liberação da reserva.`);
      }
      writes.push({ ref: row.ref, data: { qty_reserved: reserved - qty, qty_available: onHand - reserved + qty } });
    }
    const after = balancesAfter(rows, writes);
    const availableGain = clientSplit(after).qty_available - clientSplit(rows).qty_available;
    return { sku, released, writes, ref, catalog, after, availableGain };
  }));
  return {
    status: approved ? "pronta_para_converter" : "pronta_para_liberar",
    releasedBySku: new Map(plans.map(({ sku, availableGain }) => [sku, availableGain])),
    commit() {
      for (const { sku, released, writes, ref, catalog, after } of plans) {
        for (const write of writes) tx.update(write.ref, { ...write.data, updated_at: timestamp });
        // A migração só troca a reserva. Preserva nome, fotos e publicação da projeção.
        const projection = db.collection("client_inventory").doc(clientScopedInventoryId(customer, sku));
        tx.set(projection, {
          id: projection.id, customer_code: customer, stock_id: DEFAULT_STOCK_ID, sku_code: sku,
          qty_on_hand: after.reduce((sum, row) => sum + Number(row.data.qty_on_hand), 0),
          qty_reserved: after.reduce((sum, row) => sum + Number(row.data.qty_reserved ?? 0), 0),
          ...clientSplit(after), updated_at: timestamp,
        }, { merge: true });
        if (catalog.skuRef) {
          tx.update(catalog.skuRef, {
            estoque_reservado: FieldValue.increment(-released.quantity),
            estoque_disponivel: FieldValue.increment(released.quantity),
            updated_at: timestamp,
          });
        }
        if (event) {
          tx.create(ref, {
            ...event,
            event_id: requestId, event_edition_id: editionId, order_id: orderId,
            customer_code: customer, stock_id: DEFAULT_STOCK_ID, sku_code: sku, quantity: released.quantity,
            physical_qty: 0, status: "scheduled", created_at: timestamp,
          });
        }
        touchEventCalendar(tx, db, customer, sku);
      }
      for (const row of [...reservations, ...oldLines]) tx.delete(row.ref);
      const metadata = {
        ...event,
        stock_id: DEFAULT_STOCK_ID,
        stock_reservation_status: approved ? "scheduled" : "awaiting_confirmation",
        reserved_quantity_total: approved ? items.reduce((sum, item) => sum + item.quantity, 0) : 0,
        updated_at: timestamp,
      };
      tx.update(requestRef, metadata);
      tx.set(db.collection("client_request_status").doc(requestId), {
        ...metadata, customer_code: customer, ...(!approved && { operational_status: "awaiting_review" }),
      }, { merge: true });
      if (task && event) {
        tx.update(task.ref, { ...metadata, total_lines: items.length });
        tx.update(orderRef, { ...event, updated_at: timestamp });
      }
      createEvent(tx, db, `evt_period_migration_${editionId}_${edition.status}`, {
        type: "stock.event_reservation_migrated", title: "Reserva física de evento migrada",
        description: "Endereços liberados até o início da separação.",
        severity: "info", entity_type: "solicitacao_cliente", entity_id: requestId, customer_code: customer, stock_id: DEFAULT_STOCK_ID,
        payload: { edition_id: editionId, status: edition.status, reservation_count: reservations.length }, inbox: false,
      }, { uid: "migracao-reservas-eventos", role: "sistema" });
      return approved ? "convertida" : "liberada";
    },
  };
}
