import type { Firestore } from "firebase-admin/firestore";
import { z } from "genkit";
import { customerCodeProblem } from "../customer-profile.js";
import { DEFAULT_STOCK_ID, type StockActor } from "../customer-stocks.js";
import { expeditionFree } from "../event-calendar.js";
import { eventAvailability, eventCapacity, eventToday, type EventCommitment } from "../event-periods.js";
import { clientSplit, readRows, skuBalancesQuery } from "../operations.js";
import { conferirEstoqueDeEventos, itemDoEstoqueDeEventos } from "./estoque.js";

export const ScheduledStockEventsSchema = z.object({
  customer_code: z.string().trim().min(1).max(120).refine(code => !customerCodeProblem(code)),
  stock_id: z.literal(DEFAULT_STOCK_ID),
}).strict();

type StockCommitment = EventCommitment & { event_edition_id?: string | null };

/** A lista e a ficha partem só dos SKUs que têm agendamentos; não percorrem o catálogo ou todo o histórico. */
export function listScheduledStockEventsFor(db: Firestore, customerCode: string, actor: StockActor) {
  return db.runTransaction(async tx => {
    await conferirEstoqueDeEventos(tx, db, actor, customerCode);
    const calendar = db.collection("event_reservations").where("customer_code", "==", customerCode);
    const scheduled = await tx.get(calendar.where("status", "==", "scheduled").select("sku_code", "stock_id"));
    const skus = new Set(scheduled.docs.filter(doc => itemDoEstoqueDeEventos(doc.data())).map(doc => String(doc.get("sku_code"))));
    const today = eventToday();
    const groups = await Promise.all([...skus].map(async sku_code => {
      const [reservations, balances] = await Promise.all([
        tx.get(calendar.where("sku_code", "==", sku_code)),
        readRows(tx, skuBalancesQuery(db, customerCode, sku_code)),
      ]);
      const stock = balances.filter(row => itemDoEstoqueDeEventos(row.data));
      const commitments = reservations.docs.filter(doc => itemDoEstoqueDeEventos(doc.data())).map(doc => doc.data() as StockCommitment);
      const capacity = eventCapacity(clientSplit(stock).qty_available, commitments, expeditionFree(stock));
      return commitments.filter(entry => entry.status === "scheduled").map(entry => {
        const otherEvents = commitments.filter(other => other.event_id !== entry.event_id);
        const { available } = eventAvailability(entry, entry.quantity, capacity, otherEvents, today, entry.return_buffer_days);
        return {
          sku_code, event_id: entry.event_id, event_edition_id: entry.event_edition_id ?? null,
          event_name: entry.event_name, quantity: entry.quantity, separation_date: entry.separation_date,
          return_date: entry.return_date, return_buffer_days: entry.return_buffer_days,
          deficit_qty: Math.max(0, entry.quantity - available),
        };
      });
    }));
    return { items: groups.flat().sort((a, b) => a.separation_date.localeCompare(b.separation_date)
      || a.event_id.localeCompare(b.event_id) || a.sku_code.localeCompare(b.sku_code)) };
  }, { readOnly: true });
}
