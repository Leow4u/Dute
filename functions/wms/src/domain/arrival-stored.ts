import { areaDePassagem } from "./areas-de-passagem.js";

type RecordData = Record<string, unknown>;

export type ArrivalLine = RecordData & { id: string };
/** A primeira foto https da linha. http, data e javascript ficam de fora; o token que já vem na URL do Firebase permanece. */
const FOTO_HTTPS = /^https:\/\/[^\s"'<>]{1,2000}$/i;

export type ConferenciaDaChegada = "ok" | "short" | "over";

export type StoredArrivalItem = {
  sku_code: string;
  client_item_code?: string;
  product_name?: string;
  size?: string;
  category?: string;
  color?: string;
  photo_url?: string;
  /** Quantidade recebida. O item zerado entra no aviso e não no estoque. */
  quantity: number;
  received_qty: number;
  expected_qty?: number;
  difference_qty?: number;
  conference_status?: ConferenciaDaChegada;
  /** Nota da linha. A nota do recebimento fica no payload, para o e-mail decidir onde mostrá-la. */
  justification?: string;
};
export type StoredArrivalPayload = {
  notification_model: "estoque_disponivel";
  id: string;
  receipt_id: string;
  receipt_number: string;
  invoice_number?: string;
  operation_note?: string;
  qty_expected?: number;
  divergence_count?: number;
  items: StoredArrivalItem[];
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numero(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function registro(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function conferencia(value: unknown): ConferenciaDaChegada | null {
  return value === "ok" || value === "short" || value === "over" ? value : null;
}

function shelf(value: unknown) {
  return Boolean(text(value)) && areaDePassagem(value) === null;
}

/** A primeira URL https de `photo_urls`, ou `primary_photo_url` quando a lista não tem nenhuma. */
export function fotoHttpsDaLinha(line: Record<string, unknown>): string {
  const lista = Array.isArray(line.photo_urls) ? line.photo_urls : [];
  for (const candidato of [...lista, line.primary_photo_url]) {
    const url = text(candidato);
    if (FOTO_HTTPS.test(url)) return url;
  }
  return "";
}

/** Nota da linha: a conferência por linha, ou o detalhe da falta por caixa. Sem isso, o e-mail usa a nota do recebimento. */
export function justificativaDaLinha(line: Record<string, unknown>): string {
  const notas = text(line.conference_notes);
  if (notas) return notas;
  const falta = registro(line.shortage);
  const detalhe = text(falta.detail);
  if (detalhe) return detalhe;
  if (falta.reason === "falta") return "Falta na carga";
  if (falta.reason === "avaria") return "Avaria";
  return "";
}

/** Recebido entra no aviso. Zerado só entra quando a NF previa quantidade: é falta, não estoque. */
export function linhaEntraNoAviso(line: Record<string, unknown>): boolean {
  const received = numero(line.received_qty);
  if (received == null || received < 0) return false;
  if (received > 0) return true;
  const expected = numero(line.expected_qty);
  return expected != null && expected > 0;
}

/** O item do evento, igual na guarda por linha e na guarda por caixa. Sem valor, caixa ou posição. */
export function storedArrivalItem(line: Record<string, unknown>, quantity: number): StoredArrivalItem {
  const foto = fotoHttpsDaLinha(line);
  const categoria = text(line.category);
  const cor = text(line.color);
  const expected = numero(line.expected_qty);
  const difference = numero(line.difference_qty) ?? (expected != null ? quantity - expected : null);
  const status = conferencia(line.conference_status)
    ?? (difference == null ? null : difference === 0 ? "ok" : difference < 0 ? "short" : "over");
  const justificativa = justificativaDaLinha(line);
  return {
    sku_code: text(line.sku_code),
    ...(text(line.client_item_code) ? { client_item_code: text(line.client_item_code) } : {}),
    ...(text(line.product_name) ? { product_name: text(line.product_name) } : {}),
    ...(text(line.size) ? { size: text(line.size) } : {}),
    ...(categoria ? { category: categoria } : {}),
    ...(cor ? { color: cor } : {}),
    ...(foto ? { photo_url: foto } : {}),
    quantity,
    received_qty: quantity,
    ...(expected != null ? { expected_qty: expected } : {}),
    ...(difference != null ? { difference_qty: difference } : {}),
    ...(status ? { conference_status: status } : {}),
    ...(justificativa ? { justification: justificativa } : {}),
  };
}

export function itemDaChegadaDiverge(item: Pick<StoredArrivalItem, "conference_status" | "difference_qty" | "expected_qty" | "quantity">): boolean {
  if (item.conference_status === "short" || item.conference_status === "over") return true;
  if (typeof item.difference_qty === "number" && item.difference_qty !== 0) return true;
  return typeof item.expected_qty === "number" && item.quantity !== item.expected_qty;
}

/** Nota, total da NF e quantos itens diferem. Some quando não há o que dizer, para o evento antigo continuar igual. */
export function complementoDaChegada(receipt: Record<string, unknown>, items: readonly StoredArrivalItem[]) {
  const divergentes = items.filter(itemDaChegadaDiverge).length;
  const nota = text(receipt.operation_note);
  const previsto = numero(receipt.qty_expected);
  const soma = items.reduce((total, item) => total + (item.expected_qty ?? 0), 0);
  const qty = previsto ?? (items.some((item) => item.expected_qty != null) ? soma : null);
  return {
    ...(nota ? { operation_note: nota } : {}),
    ...(qty != null ? { qty_expected: qty } : {}),
    ...(divergentes > 0 ? { divergence_count: divergentes } : {}),
  };
}

/** Itens do aviso, na ordem da linha, inclusive a falta total. A guarda por caixa publica esta lista. */
export function itensDaChegadaPorCaixa(linhas: readonly Record<string, unknown>[]): StoredArrivalItem[] {
  return linhas
    .filter(linhaEntraNoAviso)
    .sort((left, right) => (Number(left.line_number) || 0) - (Number(right.line_number) || 0))
    .map((item) => storedArrivalItem(item, Number(item.received_qty) || 0));
}

/**
 * Prova a guarda pela própria chegada, nunca pelo saldo total do SKU: outra
 * chegada, saída ou descarte pode zerar o RECEBIMENTO. A guarda parcial
 * encerra a tarefa com o que moveu; o restante sem vínculo não autoriza aviso.
 */
export function lineArrivalStored(
  receiptId: string,
  receipt: RecordData,
  lines: readonly ArrivalLine[],
  putaways: readonly RecordData[],
): StoredArrivalPayload | null {
  const customer = text(receipt.customer_code);
  if (!customer || receipt.status !== "received" || receipt.conference_mode === "per_box") return null;
  const items: StoredArrivalPayload["items"] = [];
  for (const line of [...lines].sort((a, b) => Number(a.line_number ?? 0) - Number(b.line_number ?? 0))) {
    const quantity = Number(line.received_qty);
    if (!Number.isFinite(quantity) || quantity < 0) return null;
    const expected = numero(line.expected_qty);
    const faltaTotal = quantity === 0 && expected != null && expected > 0;
    if (quantity === 0 && !faltaTotal) continue;
    const sku = text(line.sku_code);
    if (!sku || (text(line.customer_code) && text(line.customer_code) !== customer)) return null;
    if (faltaTotal) {
      items.push(storedArrivalItem(line, quantity));
      continue;
    }
    if (!shelf(line.location_id)) {
      if (areaDePassagem(line.location_id) !== "RECEBIMENTO") return null;
      const stored = putaways.reduce((sum, task) => {
        if (task.status !== "completed" || text(task.box_code) || task.source !== "wms_receiving" ||
          text(task.receipt_id) !== receiptId || text(task.inbound_item_id) !== line.id ||
          text(task.customer_code) !== customer || text(task.sku_code) !== sku ||
          areaDePassagem(task.source_location_id) !== "RECEBIMENTO" ||
          !shelf(task.destination_location_id || task.location_id)) return sum;
        const moved = Number(task.quantity ?? task.total_units);
        return Number.isFinite(moved) && moved > 0 ? sum + moved : sum;
      }, 0);
      if (!(stored > 0) || quantity - stored > Number.EPSILON * (Math.abs(stored) + quantity) * 8) return null;
    }
    items.push(storedArrivalItem(line, quantity));
  }
  if (!items.some((item) => item.quantity > 0)) return null;
  return {
    notification_model: "estoque_disponivel",
    id: receiptId,
    receipt_id: receiptId,
    receipt_number: text(receipt.receipt_number) || receiptId,
    ...(text(receipt.invoice_number) ? { invoice_number: text(receipt.invoice_number) } : {}),
    ...complementoDaChegada(receipt, items),
    items,
  };
}
