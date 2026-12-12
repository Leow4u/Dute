import type { Firestore, Transaction } from "firebase-admin/firestore";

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

/**
 * A primeira URL https de `photo_urls`, ou `primary_photo_url` quando a lista
 * não tem nenhuma. `photo_url` e `image_url` entram por último: são nomes
 * antigos do cadastro. http, data, javascript e gs:// ficam de fora.
 */
export function fotoHttpsDaLinha(line: Record<string, unknown>): string {
  const lista = Array.isArray(line.photo_urls) ? line.photo_urls : [];
  for (const candidato of [...lista, line.primary_photo_url, line.photo_url, line.image_url]) {
    const url = text(candidato);
    if (FOTO_HTTPS.test(url)) return url;
  }
  return "";
}

/**
 * A foto que o e-mail pode abrir: a principal do cadastro, depois a lista.
 * O token da URL do Firebase não expira; URL assinada de upload (15 min) não
 * entra aqui porque o cadastro já guarda a URL com token.
 */
export function fotoHttpsDoCadastro(registro: Record<string, unknown>): string {
  const lista = Array.isArray(registro.photo_urls) ? registro.photo_urls : [];
  for (const candidato of [registro.primary_photo_url, ...lista, registro.photo_url, registro.image_url]) {
    const url = text(candidato);
    if (FOTO_HTTPS.test(url)) return url;
  }
  return "";
}

function atributo(registro: Record<string, unknown> | undefined, ...chaves: string[]): string {
  if (!registro) return "";
  for (const chave of chaves) {
    const valor = text(registro[chave]);
    if (valor) return valor;
  }
  return "";
}

/** O que o aviso usa do SKU quando a linha da chegada veio vazia. Outro cliente não entra. */
export type CadastroDoAviso = {
  category?: string;
  color?: string;
  size?: string;
  photo_url?: string;
};

export function cadastroDoAviso(registro: Record<string, unknown> | undefined, cliente: string): CadastroDoAviso | undefined {
  if (!registro) return undefined;
  const dono = text(registro.customer_code);
  // Sem dono, o documento não serve: o aviso não pega foto de outro cliente.
  if (!dono || dono !== cliente) return undefined;
  const category = atributo(registro, "category", "categoria");
  const color = atributo(registro, "color", "cor");
  const size = atributo(registro, "size", "tamanho");
  const photo = fotoHttpsDoCadastro(registro);
  if (!category && !color && !size && !photo) return undefined;
  return {
    ...(category ? { category } : {}),
    ...(color ? { color } : {}),
    ...(size ? { size } : {}),
    ...(photo ? { photo_url: photo } : {}),
  };
}

/** A linha ganha: o cadastro só preenche o que ela não trouxe. */
export function completarItemDoAviso(item: StoredArrivalItem, cadastro: CadastroDoAviso | undefined): StoredArrivalItem {
  if (!cadastro) return item;
  return {
    ...item,
    ...(item.category || !cadastro.category ? {} : { category: cadastro.category }),
    ...(item.color || !cadastro.color ? {} : { color: cadastro.color }),
    ...(item.size || !cadastro.size ? {} : { size: cadastro.size }),
    ...(item.photo_url || !cadastro.photo_url ? {} : { photo_url: cadastro.photo_url }),
  };
}

function comCadastro(
  line: Record<string, unknown>,
  quantity: number,
  cadastros?: ReadonlyMap<string, CadastroDoAviso>,
): StoredArrivalItem {
  return completarItemDoAviso(storedArrivalItem(line, quantity), cadastros?.get(text(line.sku_code)));
}

/** O id do documento em `skus`, o mesmo de `safeDocId` da operação. É global: o código, sem o cliente. */
export function idDoDocumentoDoSku(sku: string): string {
  return sku.replace(/[^\w.-]/g, "_").slice(0, 900);
}

/**
 * O cadastro deste cliente. O documento no id do código só vale se for dele:
 * outro cliente pode ocupar esse id. As listas já vêm das consultas filtradas
 * por `customer_code`; a primeira que for deste cliente ganha, `sku_code`
 * antes de `cod_btg`.
 */
export function escolherRegistroDoCadastro(
  cliente: string,
  direto: Record<string, unknown> | undefined,
  porCodigo: readonly (Record<string, unknown> | undefined)[],
  porBtg: readonly (Record<string, unknown> | undefined)[],
): Record<string, unknown> | undefined {
  if (cadastroDoAviso(direto, cliente)) return direto;
  for (const registro of [...porCodigo, ...porBtg]) {
    if (cadastroDoAviso(registro, cliente)) return registro;
  }
  return undefined;
}

/**
 * Lê o cadastro de cada SKU antes da primeira escrita da transação.
 * O id do documento é o código, compartilhado entre clientes. Se esse
 * documento for de outro, as consultas por `sku_code` e `cod_btg` filtram
 * `customer_code`, para o `limit(1)` não devolver o cartão alheio e esconder
 * o deste cliente.
 */
export async function lerCadastrosDoAviso(
  transaction: Transaction,
  db: Firestore,
  cliente: string,
  skus: readonly string[],
): Promise<Map<string, CadastroDoAviso>> {
  const unicos = [...new Set(skus.map((sku) => text(sku)).filter(Boolean))];
  const colecao = db.collection("skus");
  const doCliente = (sku: string, campo: "sku_code" | "cod_btg") =>
    transaction.get(colecao.where("customer_code", "==", cliente).where(campo, "==", sku).limit(1));
  const registros = await Promise.all(unicos.map(async (sku) => {
    const [direto, porCodigo, porBtg] = await Promise.all([
      transaction.get(colecao.doc(idDoDocumentoDoSku(sku))),
      doCliente(sku, "sku_code"),
      doCliente(sku, "cod_btg"),
    ]);
    return escolherRegistroDoCadastro(
      cliente,
      direto.exists ? direto.data() : undefined,
      porCodigo.docs.map((doc) => doc.data()),
      porBtg.docs.map((doc) => doc.data()),
    );
  }));
  const mapa = new Map<string, CadastroDoAviso>();
  unicos.forEach((sku, indice) => {
    const cadastro = cadastroDoAviso(registros[indice], cliente);
    if (cadastro) mapa.set(sku, cadastro);
  });
  return mapa;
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
  const categoria = atributo(line, "category", "categoria");
  const cor = atributo(line, "color", "cor");
  const tamanho = atributo(line, "size", "tamanho");
  const expected = numero(line.expected_qty);
  const difference = numero(line.difference_qty) ?? (expected != null ? quantity - expected : null);
  const status = conferencia(line.conference_status)
    ?? (difference == null ? null : difference === 0 ? "ok" : difference < 0 ? "short" : "over");
  const justificativa = justificativaDaLinha(line);
  return {
    sku_code: text(line.sku_code),
    ...(text(line.client_item_code) ? { client_item_code: text(line.client_item_code) } : {}),
    ...(text(line.product_name) ? { product_name: text(line.product_name) } : {}),
    ...(tamanho ? { size: tamanho } : {}),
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
export function itensDaChegadaPorCaixa(
  linhas: readonly Record<string, unknown>[],
  cadastros?: ReadonlyMap<string, CadastroDoAviso>,
): StoredArrivalItem[] {
  return linhas
    .filter(linhaEntraNoAviso)
    .sort((left, right) => (Number(left.line_number) || 0) - (Number(right.line_number) || 0))
    .map((item) => comCadastro(item, Number(item.received_qty) || 0, cadastros));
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
  cadastros?: ReadonlyMap<string, CadastroDoAviso>,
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
      items.push(comCadastro(line, quantity, cadastros));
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
    items.push(comCadastro(line, quantity, cadastros));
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
