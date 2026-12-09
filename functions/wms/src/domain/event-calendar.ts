import { conferirEstoqueDeEventos, itemDoEstoqueDeEventos } from "./eventos/estoque.js";
import type { StockActor } from "./customer-stocks.js";
import { createHash } from "node:crypto";

import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import { areaDePassagem } from "./areas-de-passagem.js";
import { separarAteDoCronograma } from "./eventos/dominio.js";
import { descricaoDaEdicao, previstoDoMomento, type EdicaoView } from "./eventos/edicao.js";
import {
  DEFAULT_RETURN_BUFFER_DAYS, eventAvailability, eventCapacity, eventToday,
  isEventPeriod, isReturnBufferDays, type EventAvailability, type EventCommitment, type EventPeriod,
} from "./event-periods.js";
import { clientSplit, readRows, skuBalancesQuery } from "./operations.js";

function key(first: string, second: string) {
  return createHash("sha256").update(JSON.stringify([first, second])).digest("hex");
}

export function eventReservationRef(db: Firestore, requestId: string, skuCode: string) {
  return db.collection("event_reservations").doc(key(requestId, skuCode));
}

export function eventCalendarRef(db: Firestore, customerCode: string, skuCode: string) {
  return db.collection("event_calendars").doc(key(customerCode, skuCode));
}

export function touchEventCalendar(tx: Transaction, db: Firestore, customerCode: string, skuCode: string) {
  tx.set(eventCalendarRef(db, customerCode, skuCode), {
    customer_code: customerCode, sku_code: skuCode, revision: FieldValue.increment(1),
  }, { merge: true });
}

function checkedPeriod(period: { separation_date?: unknown; return_date?: unknown }): EventPeriod {
  if (!isEventPeriod(period)) {
    throw new HttpsError("invalid-argument", "Informe a data da separação e uma data de retorno igual ou posterior.");
  }
  return { separation_date: period.separation_date, return_date: period.return_date };
}

export function editionEventPeriod(view: Pick<EdicaoView, "separar_ate" | "cronograma">, separarAte?: string | null) {
  return checkedPeriod({
    separation_date: separarAte ?? view.separar_ate ?? separarAteDoCronograma(view.cronograma.map(previstoDoMomento)),
    return_date: view.cronograma.find((moment) => moment.tipo === "retorno_ao_estoque")?.previsto.data,
  });
}

type CalendarInput = {
  customerCode: string;
  skuCode: string;
  period: EventPeriod;
  quantity: number;
  returnBufferDays?: number;
  freeStock: number;
  freeInExpedition?: number;
  /** Baixa manual na área de expedição. Só a parte devolvida à espera de guarda compõe a capacidade. */
  expeditionWithdrawal?: number;
  excludeRequestId?: string | null;
  today?: string;
};

/** O guard serializa decisões simultâneas inclusive quando a consulta ainda não encontra nenhum documento. */
export async function readEventAvailability(tx: Transaction, db: Firestore, input: CalendarInput) {
  const { customerCode, skuCode, period, quantity, freeStock } = input;
  const buffer = input.returnBufferDays ?? DEFAULT_RETURN_BUFFER_DAYS;
  checkedPeriod(period);
  if (!isReturnBufferDays(buffer)) throw new HttpsError("invalid-argument", "A folga de retorno deve ser de 0 a 365 dias.");
  const [, snapshot] = await Promise.all([
    tx.get(eventCalendarRef(db, customerCode, skuCode)),
    tx.get(db.collection("event_reservations").where("customer_code", "==", customerCode).where("sku_code", "==", skuCode)),
  ]);
  const commitments = snapshot.docs.filter((doc) => itemDoEstoqueDeEventos(doc.data())).map((doc) => doc.data() as EventCommitment);
  let freeInExpedition = input.freeInExpedition ?? 0;
  if (input.freeInExpedition === undefined && commitments.some((entry) => (entry.pending_putaway_qty ?? 0) > 0)) {
    const balances = (await readRows(tx, skuBalancesQuery(db, customerCode, skuCode))).filter(row => itemDoEstoqueDeEventos(row.data));
    freeInExpedition = expeditionFree(balances);
  }
  // No teste da baixa, available mede o que se pode retirar desta origem preservando o pico da agenda.
  const withdrawal = input.expeditionWithdrawal ?? 0;
  const capacity = eventCapacity(freeStock, commitments, Math.max(0, freeInExpedition - withdrawal)) + withdrawal;
  return eventAvailability(period, quantity, capacity,
    commitments.filter((entry) => entry.event_id !== input.excludeRequestId), input.today ?? eventToday(), buffer);
}

export function expeditionFree(rows: Array<{ data: Record<string, unknown> }>) {
  return rows.reduce((sum, { data }) => areaDePassagem(data.location_id) === "EXPEDICAO"
    ? sum + Math.max(0, Number(data.qty_on_hand ?? 0) - Number(data.qty_reserved ?? 0)) : sum, 0);
}

const dateLabel = (day: string) => day.split("-").reverse().join("/");
const units = (count: number) => count + (count === 1 ? " unidade" : " unidades");

export function eventConflictMessage(skuCode: string, quantity: number, availability: EventAvailability) {
  const summary = skuCode + " precisa de " + units(quantity) + " e tem " + units(availability.available) +
    (availability.available === 1 ? " disponível" : " disponíveis") + " no período.";
  return [summary, ...availability.conflicts.map((conflict) => {
    let suffix = "";
    if (conflict.overdue) suffix = " (o retorno está em atraso)";
    else if (conflict.blocked_through && conflict.blocked_through > conflict.return_date) {
      suffix = " (indisponível até " + dateLabel(conflict.blocked_through) + ", incluindo a conferência)";
    }
    return conflict.event_name + " compromete " + units(conflict.quantity) + " de " +
      dateLabel(conflict.separation_date) + " a " + dateLabel(conflict.return_date) + suffix + ".";
  })].join(" ");
}

export function assertEventAvailable(skuCode: string, quantity: number, availability: EventAvailability) {
  if (quantity > availability.available) {
    throw new HttpsError("failed-precondition", eventConflictMessage(skuCode, quantity, availability), {
      code: "EVENT_PERIOD_CONFLICT", sku_code: skuCode, requested: quantity, ...availability,
    });
  }
}

type PreviewInput = EventPeriod & {
  return_buffer_days?: number;
  items: Array<{ sku_code: string; quantity: number }>;
  /** O chamador já conferiu na edição a qual cliente esta solicitação pertence. */
  exclude_request_id?: string | null;
};

async function previewInTransaction(tx: Transaction, db: Firestore, customerCode: string, input: PreviewInput) {
  const totals = new Map<string, number>();
  for (const item of input.items) totals.set(item.sku_code, (totals.get(item.sku_code) ?? 0) + item.quantity);
  return Promise.all([...totals].map(async ([sku_code, quantity]) => {
    const balances = (await readRows(tx, skuBalancesQuery(db, customerCode, sku_code))).filter(row => itemDoEstoqueDeEventos(row.data));
    const availability = await readEventAvailability(tx, db, {
      customerCode, skuCode: sku_code, period: input, quantity, returnBufferDays: input.return_buffer_days,
      freeStock: clientSplit(balances).qty_available, freeInExpedition: expeditionFree(balances), excludeRequestId: input.exclude_request_id,
    });
    return { sku_code, quantity, ...availability };
  }));
}

export async function previewEventReservation(db: Firestore, customerCode: string, input: PreviewInput, actor?: StockActor) {
  const results = await db.runTransaction(async tx => {
    if (actor) await conferirEstoqueDeEventos(tx, db, actor, customerCode);
    return previewInTransaction(tx, db, customerCode, input);
  });
  return {
    items: results.map(({ sku_code, quantity, available }) => ({ sku_code, quantity, available })),
    conflicts: results.flatMap(({ sku_code, conflicts }) => conflicts.map((conflict) => ({ ...conflict, sku_code }))),
    messages: results.filter((item) => item.quantity > item.available)
      .map((item) => eventConflictMessage(item.sku_code, item.quantity, item)),
  };
}

/** O reagendamento só troca o compromisso depois de revalidar todos os SKUs na transação da edição. */
export async function rescheduleEventReservation(
  tx: Transaction, db: Firestore, before: EdicaoView, after: EdicaoView, returnBufferDays: number,
) {
  const requestId = before.pedido?.request_id;
  const orderId = before.pedido?.order_id;
  if (before.status !== "confirmado" || !requestId || !orderId || before.customer_code !== after.customer_code) {
    throw new HttpsError("failed-precondition", "Só uma edição confirmada com pedido pode reagendar a reserva.");
  }
  const sameItems = before.itens.length === after.itens.length && before.itens.every((item) =>
    after.itens.some((next) => next.sku_code === item.sku_code && next.quantity === item.quantity));
  if (!sameItems) throw new HttpsError("failed-precondition", "Os itens do evento mudaram desde a confirmação.");
  const period = editionEventPeriod(after);
  const customer = before.customer_code;
  const refs = after.itens.map((item) => eventReservationRef(db, requestId, item.sku_code));
  const [task, reservations, results] = await Promise.all([
    tx.get(db.collection("pick_tasks").where("order_id", "==", orderId)),
    Promise.all(refs.map((ref) => tx.get(ref))),
    previewInTransaction(tx, db, customer, { ...period, return_buffer_days: returnBufferDays, items: after.itens, exclude_request_id: requestId }),
  ]);
  if (task.size !== 1 || !itemDoEstoqueDeEventos(task.docs[0]!.data()) || task.docs[0]!.get("status") !== "planned") {
    throw new HttpsError("failed-precondition", "A separação já começou. O período da reserva está fechado.");
  }
  reservations.forEach((doc, index) => {
    if (!itemDoEstoqueDeEventos(doc.data()) || doc.get("status") !== "scheduled" || doc.get("customer_code") !== customer || doc.get("quantity") !== after.itens[index]!.quantity) {
      throw new HttpsError("failed-precondition", "A reserva da edição ainda não está agendada por período. Confira a migração antes de reagendar.");
    }
  });
  for (const item of results) assertEventAvailable(item.sku_code, item.quantity, item);
  for (const [index, ref] of refs.entries()) {
    tx.update(ref, { ...period, return_buffer_days: returnBufferDays, event_name: descricaoDaEdicao(after.event_name, after.label) });
    touchEventCalendar(tx, db, customer, after.itens[index]!.sku_code);
  }
  return task;
}
