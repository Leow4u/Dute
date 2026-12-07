import { dataValida, separarAteDoCronograma, type MomentoPrevisto } from "@workspace/dominio";

import { EMULADORES_LIGADOS } from "../emuladores";
import type { ItemDaEdicao } from "./tipos";

const projeto = import.meta.env.VITE_FIREBASE_PROJECT_ID ?? "";
export const RESERVA_POR_PERIODO = projeto === "dute-homolog" || (EMULADORES_LIGADOS && projeto === "demo-dute-homolog");

export type ConsultaDaReserva =
  | { edition_id: string; customer_code?: string; separar_ate?: string; return_buffer_days?: number }
  | { customer_code?: string; separation_date: string; return_date: string; items: Array<{ sku_code: string; quantity: number }> };
export type ConsultaDoRascunho = Extract<ConsultaDaReserva, { items: unknown }>;

export type PreviaDaReserva = {
  message: string;
  conflicts: Array<{ sku_code: string; event_id: string; event_name: string; separation_date: string; return_date: string; quantity: number; overdue: boolean; blocked_through?: string | null }>;
  items: Array<{ sku_code: string; quantity: number; available: number }>;
};

/** A consulta do rascunho usa o que está na tela, inclusive o que ainda espera o autosave. */
export function consultaDoRascunho(
  cronograma: readonly MomentoPrevisto[],
  itens: readonly Pick<ItemDaEdicao, "sku_code" | "quantity">[],
  customerCode: string,
): ConsultaDoRascunho | null {
  const inicio = separarAteDoCronograma(cronograma);
  const volta = cronograma.find((linha) => linha.tipo === "retorno_ao_estoque")?.data;
  if (!customerCode || !itens.length || !dataValida(inicio) || !dataValida(volta) || volta < inicio) return null;
  return { customer_code: customerCode, separation_date: inicio, return_date: volta, items: itens.map(({ sku_code, quantity }) => ({ sku_code, quantity })) };
}
