import { conferirEstoqueDeEventos } from "./estoque.js";
import type { StockActor } from "../customer-stocks.js";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "genkit";

import { editionEventPeriod, previewEventReservation } from "../event-calendar.js";
import { DEFAULT_RETURN_BUFFER_DAYS, isEventDate, isReturnBufferDays } from "../event-periods.js";
import { lerEdicaoDoCliente } from "./edicao-gravacao.js";
import { viewDaEdicao } from "./edicao.js";

const customer = z.string().trim().min(1).max(120).optional();
const buffer = z.number().int().min(0).max(365).optional();
const civilDate = z.string().refine(isEventDate, "Informe uma data válida.");

const editionInput = z.object({
  customer_code: customer,
  edition_id: z.string().trim().min(1).max(120),
  separar_ate: civilDate.optional(),
  return_buffer_days: buffer,
}).strict();

const draftInput = z.object({
  customer_code: customer,
  separation_date: civilDate,
  return_date: civilDate,
  return_buffer_days: buffer,
  items: z.array(z.object({
    sku_code: z.string().trim().min(1).max(120),
    quantity: z.number().int().positive().max(1_000_000),
  }).strict()).min(1).max(100),
}).strict();

export const PreviewEventReservationSchema = z.union([editionInput, draftInput]);

export async function previewEditionReservation(db: Firestore, customerCode: string, input: z.output<typeof PreviewEventReservationSchema>, actor?: StockActor) {
  let criteria;
  if ("edition_id" in input) {
    const { ref, data } = await db.runTransaction(async tx => {
      if (actor) await conferirEstoqueDeEventos(tx, db, actor, customerCode);
      return lerEdicaoDoCliente(tx, db, input.edition_id, customerCode);
    });
    const edition = viewDaEdicao(ref.id, data);
    if (edition.itens.length === 0 || ["cancelado", "retornado", "fechado"].includes(edition.status)) {
      return { conflicts: [], items: [], message: "" };
    }
    criteria = {
      ...editionEventPeriod(edition, input.separar_ate),
      items: edition.itens.map(({ sku_code, quantity }) => ({ sku_code, quantity })),
      return_buffer_days: input.return_buffer_days ?? (isReturnBufferDays(data.return_buffer_days) ? data.return_buffer_days : DEFAULT_RETURN_BUFFER_DAYS),
      exclude_request_id: edition.pedido?.request_id ?? undefined,
    };
  } else {
    criteria = input;
  }
  const { items, conflicts, messages } = await previewEventReservation(db, customerCode, criteria, actor);
  return { items, conflicts, message: messages.join(" ") };
}
