// Eventos V2 opera o estoque original, inclusive para saldos e pedidos
// antigos sem stock_id. O editor e o catálogo de eventos usam esse mesmo lote.
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { assertLegacyStockWritable } from "../furniture-legacy.js";
import { assertStockAccess, DEFAULT_STOCK_ID, stockIdOf, type StockActor } from "../customer-stocks.js";

export function itemDoEstoqueDeEventos(row?: Record<string, unknown> | null) {
  return stockIdOf(row) === DEFAULT_STOCK_ID;
}

export async function conferirEstoqueDeEventos(tx: Transaction, db: Firestore, actor: StockActor, customerCode: string) {
  await assertLegacyStockWritable(tx, db, customerCode);
  if (actor.role === "cliente") await assertStockAccess(tx, db, actor, customerCode, DEFAULT_STOCK_ID);
}
