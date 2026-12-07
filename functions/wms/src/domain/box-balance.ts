import { type Firestore, type Transaction } from "firebase-admin/firestore";

import { DEFAULT_STOCK_ID, stockIdOf } from "./customer-stocks.js";
import { readRows, type Row } from "./operations.js";
import { saldoDaCaixa, unidadesAjustadas, unidadesDaCaixa, type AjusteDaCaixa, type CaixaComOItem, type LinhaDaCaixa } from "./saldo-da-caixa.js";
import { WAREHOUSE_BOXES_COLLECTION } from "./warehouse-boxes.js";

/**
 * O saldo da caixa no banco (docs/plataforma/separacao-com-caixas.md, seção
 * 4.3, parte 3). O conteúdo de entrada continua onde sempre esteve: nas
 * linhas da abertura (`opening_inventory_lines`, pelo `box_code`) ou na
 * própria caixa do recebimento (`lines[]`). O que as separações tiram fica na
 * caixa (`taken_lines`, `taken_units`, `balance_at`), o que as recontagens
 * acertam também (`count_adjustments`, com o id da contagem), e o saldo é a
 * entrada menos o retirado mais os ajustes (a regra sem banco em
 * saldo-da-caixa.ts).
 *
 * Aqui fica só a leitura das caixas de uma prateleira, dentro da transação de
 * quem separa (pick-progress.ts) ou de quem reconta.
 */

const OPENING_LINES_COLLECTION = "opening_inventory_lines";

/** A caixa guardada na prateleira: a que ainda está fechando o destino não conta. */
export const BOX_STATUS_STORED = "stored";
/**
 * A caixa vazia (parte 3c): a separação tirou tudo. Sai do Mapa, de
 * "Posições ocupadas" e do encaixe da prateleira, que só olham a guardada.
 */
export const BOX_STATUS_EMPTIED = "emptied";

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return value == null ? "" : String(value).trim();
}

function quantity(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** O que as separações já tiraram da caixa, por SKU. */
export function retiradoDaCaixa(box: Row): LinhaDaCaixa[] {
  const lines = Array.isArray(box.data.taken_lines) ? (box.data.taken_lines as Array<Record<string, unknown>>) : [];
  return saldoDaCaixa(
    lines.map((line) => ({ sku_code: text(line.sku_code), qty: quantity(line.qty) })),
    [],
  );
}

/**
 * Os ajustes das recontagens gravados na caixa (`count_adjustments`), com o
 * sinal, na ordem em que foram gravados. Cada um traz o id da contagem; aqui
 * fica só o SKU e a quantidade, que a conta do saldo usa.
 */
export function ajustesDaCaixa(data: Record<string, unknown>): AjusteDaCaixa[] {
  const lines = Array.isArray(data.count_adjustments) ? (data.count_adjustments as unknown[]) : [];
  return lines.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const line = item as Record<string, unknown>;
    const sku_code = text(line.sku_code);
    const qty = quantity(line.qty);
    return sku_code && qty ? [{ sku_code, qty }] : [];
  });
}

/**
 * As unidades da caixa agora: a entrada (`unit_count`) menos o retirado mais
 * os ajustes das recontagens, nunca negativo.
 */
export function unidadesDaCaixaAgora(data: Record<string, unknown>): number {
  return Math.max(0, quantity(data.unit_count) - quantity(data.taken_units) + unidadesAjustadas(ajustesDaCaixa(data)));
}

export type CaixasDaPrateleira = {
  /** As caixas do cliente na prateleira, pelo código. */
  porCodigo: Map<string, Row>;
  /** O que entrou do item em cada caixa (zero na caixa em que ele não entrou). */
  entradaDoItem: Map<string, number>;
};

/**
 * As caixas do cliente numa prateleira e o que entrou de um item em cada
 * uma. Leitura de transação: quem separa a linha grava o retirado nas mesmas
 * caixas.
 */
export async function lerCaixasDaPrateleira(
  transaction: Transaction,
  db: Firestore,
  alvo: { stockId?: string; customerCode: string; locationId: string; skuCode: string },
): Promise<CaixasDaPrateleira> {
  const [boxes, openingLines] = await Promise.all([
    readRows(
      transaction,
      db.collection(WAREHOUSE_BOXES_COLLECTION).where("customer_code", "==", alvo.customerCode).where("location_id", "==", alvo.locationId),
    ),
    readRows(
      transaction,
      db
        .collection(OPENING_LINES_COLLECTION)
        .where("customer_code", "==", alvo.customerCode)
        .where("location_id", "==", alvo.locationId)
        .where("sku_code", "==", alvo.skuCode),
    ),
  ]);
  const daAbertura = new Map<string, number>();
  for (const line of openingLines) {
    if (stockIdOf(line.data) !== (alvo.stockId ?? DEFAULT_STOCK_ID)) continue;
    const code = text(line.data.box_code).toUpperCase();
    if (code) daAbertura.set(code, (daAbertura.get(code) ?? 0) + Math.max(0, quantity(line.data.counted_qty)));
  }
  const porCodigo = new Map<string, Row>();
  const entradaDoItem = new Map<string, number>();
  for (const box of boxes) {
    if (stockIdOf(box.data) !== (alvo.stockId ?? DEFAULT_STOCK_ID)) continue;
    const code = (text(box.data.code) || box.id).toUpperCase();
    porCodigo.set(code, box);
    // A caixa do recebimento traz o conteúdo nela; a da abertura, nas linhas da sessão.
    const proprias = Array.isArray(box.data.lines) ? (box.data.lines as Array<Record<string, unknown>>) : [];
    const entrada = proprias.length
      ? proprias.filter((line) => text(line.sku_code) === alvo.skuCode).reduce((soma, line) => soma + Math.max(0, quantity(line.counted_qty)), 0)
      : (daAbertura.get(code) ?? 0);
    // A caixa sem o item na entrada pode tê-lo pela recontagem (o item fora da lista).
    entradaDoItem.set(code, Math.max(0, entrada));
  }
  return { porCodigo, entradaDoItem };
}

/**
 * As caixas guardadas que têm o item agora. `retirados` é o retirado de cada
 * caixa como a transação o deixou até aqui (a linha que muda devolve antes o
 * que tinha tirado); sem entrada nele, vale o gravado na caixa. A caixa vazia
 * a que a transação devolveu algo volta a contar. O que cada caixa tem do
 * item é a conta do saldo (saldo-da-caixa.ts): a entrada menos o retirado
 * mais os ajustes das recontagens.
 */
export function caixasComOItem(prateleira: CaixasDaPrateleira, retirados: ReadonlyMap<string, LinhaDaCaixa[]>, skuCode: string): CaixaComOItem[] {
  const caixas: CaixaComOItem[] = [];
  for (const [code, box] of prateleira.porCodigo) {
    const status = text(box.data.status);
    if (status !== BOX_STATUS_STORED && !(status === BOX_STATUS_EMPTIED && retirados.has(code))) continue;
    const entrada = prateleira.entradaDoItem.get(code) ?? 0;
    const retirado = retirados.get(code) ?? retiradoDaCaixa(box);
    const ajustes = ajustesDaCaixa(box.data);
    const disponivel = saldoDaCaixa([{ sku_code: skuCode, qty: entrada }], retirado, ajustes).find((line) => line.sku_code === skuCode)?.qty ?? 0;
    if (!disponivel) continue;
    const tirou = unidadesDaCaixa(retirado);
    caixas.push({
      code,
      stored_at: text(box.data.stored_at) || null,
      disponivel,
      saldo: Math.max(0, quantity(box.data.unit_count) - tirou + unidadesAjustadas(ajustes)),
      intacta: tirou === 0,
    });
  }
  return caixas;
}
