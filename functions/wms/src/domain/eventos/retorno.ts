import { DEFAULT_STOCK_ID, readCustomerStock, type StockSummary } from "../customer-stocks.js";
import { itemDoEstoqueDeEventos } from "./estoque.js";
import { createHash } from "node:crypto";

import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import {
  applyCatalogStockAggregates,
  assertInventoryOperationsEnabled,
  balancesAfter,
  clientSplit,
  createEvent,
  createMovement,
  movementId,
  readRows,
  resolveCatalogAggregateTargets,
  skuBalancesQuery,
  updateClientInventory,
  type CatalogAggregateTarget,
  type OperationalActor,
  type OperationalEventSummary,
  type Row,
} from "../operations.js";
import { LOCAL_DO_CANCELADO } from "../order-cancel.js";
import { eventPeriodsEnabled, eventToday } from "../event-periods.js";
import { eventReservationRef, touchEventCalendar } from "../event-calendar.js";
import { resolveGuardDestination } from "../warehouse-positions.js";

import { LIMITES, naoVoltaram, podeTransitar, referenciaDaDevolucaoConfere } from "./dominio.js";
import { iso, nomeDoItem, viewDaEdicao, type EdicaoView } from "./edicao.js";
import { OPERATIONS_COLLECTION, actorRef, descricaoDaEdicao } from "./edicao-gravacao.js";
import { createEventoEvent } from "./eventos-auditoria.js";
import { lerEdicao, type FeitoDoMomento } from "./momentos.js";

/**
 * O retorno da edição do evento ao estoque
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "O retorno ao
 * estoque"): item a item, o que voltou, as avariadas e o que não voltou; a
 * ENTRADA do que voltou na EXPEDICAO, com a guarda de volta à prateleira de
 * onde o item saiu mais; as avariadas como devolução para a triagem de
 * Devoluções; o que voltou da coleta; o feito do momento retorno_ao_estoque
 * e a edição em retornado. Tudo numa transação só, com o recibo
 * (operational_operations) e o evento evento.retorno_registrado.
 *
 * A ENTRADA é interna (origem functions_event_return): fica fora do relógio
 * do estoque (ORIGENS_QUE_CONTAM) e da cobrança (billingMovementDirection).
 * O pedido fica ENTREGUE: nada se escreve em orders. Nenhum valor na edição,
 * no evento nem no recibo; o custo do catálogo acompanha o razão, como na
 * entrega.
 */

/** A origem da ENTRADA do retorno, do saldo novo da EXPEDICAO e da guarda de volta. */
export const EVENT_RETURN_SOURCE = "functions_event_return";

const quantidade = z.number().int().min(0).max(LIMITES.quantidade);

/** Uma linha do retorno: o SKU da edição, o que voltou, as avariadas e a observação da linha. */
export const ItemDoRetornoSchema = z
  .object({
    sku_code: z.string().trim().min(1).max(120),
    client_item_code: z.string().trim().max(120).nullish(),
    voltou: quantidade,
    avariadas: quantidade,
    observacao: z.string().trim().max(LIMITES.retornoObservacaoDoItem).nullish(),
  })
  .strict();

/** A entrada de receiveEventReturn: a chegada, as linhas, o que voltou da coleta e a observação do retorno. */
export const ReceberRetornoSchema = z
  .object({
    edition_id: z.string().trim().min(1).max(120),
    chegou_em: z.string().datetime({ offset: true }),
    itens: z
      .array(ItemDoRetornoSchema)
      .max(LIMITES.itens)
      .superRefine((itens, ctx) => {
        const vistos = new Set<string>();
        itens.forEach((linha, indice) => {
          if (vistos.has(linha.sku_code)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `O item ${linha.sku_code} se repete.`, path: [indice, "sku_code"] });
          }
          vistos.add(linha.sku_code);
        });
      }),
    coleta: z.object({ voltou: quantidade }).strict().optional(),
    sem_estoque: z.object({ return_id: z.string().trim().min(1).max(120).refine((id) => !id.includes("/") && id !== "." && id !== "..", "Devolução inválida.") }).strict().optional(),
    observacao: z.string().trim().max(LIMITES.retornoObservacao).nullish(),
    idempotency_key: z.string().trim().min(8).max(200),
  })
  .strict();

export type ReceberRetorno = z.output<typeof ReceberRetornoSchema>;

/**
 * O rótulo da `observacao` da raiz nesta callable, que a linha de
 * receiveEventReturn passa a `entradaDe` (a parte 8 passa o dela,
 * ROTULOS_DO_REGISTRO): nenhuma grava `observacao` em ROTULO_DO_CAMPO.
 */
export const ROTULOS_DO_RETORNO: Record<string, string> = { observacao: "a observação do retorno" };

// ------------------------------------------------------------------ as regras

const emInstante = (valor: unknown) => typeof valor === "string" && valor.trim() !== "" && !Number.isNaN(Date.parse(valor));

/**
 * A primeira recusa do retorno, ou null. `pedido` é o pedido da edição lido
 * na transação (null na edição sem pedido, só com coleta).
 */
export function problemaDoRetorno(edicao: EdicaoView, pedido: { status: string } | null, input: ReceberRetorno): string | null {
  if (edicao.status === "retornado" || edicao.status === "fechado" || edicao.retorno) return "O retorno desta edição já foi registrado.";
  if (edicao.status === "cancelado") return "A edição foi cancelada.";
  if (!podeTransitar(edicao.status, "retornado")) return "A edição ainda não está no evento.";
  if (!emInstante(input.chegou_em)) return "Informe a hora da chegada";
  if (pedido && pedido.status !== "ENTREGUE") return "O pedido ainda não foi entregue.";
  if (input.sem_estoque && (!edicao.pedido?.adotado_em || !edicao.pedido.order_id || !pedido)) return "Sem mexer no estoque só numa edição que adotou o pedido.";
  const doSku = new Map(edicao.itens.map((item) => [item.sku_code, item]));
  for (const linha of input.itens) {
    if (!doSku.has(linha.sku_code)) return `O item ${linha.sku_code} não é desta edição.`;
  }
  const daLinha = new Map(input.itens.map((linha) => [linha.sku_code, linha]));
  for (const item of edicao.itens) {
    const foi = item.foi ?? 0;
    const linha = daLinha.get(item.sku_code);
    if (foi > 0 && !linha) return `Falta a linha do retorno de ${nomeDoItem(item)}`;
    if (linha && linha.voltou + linha.avariadas > foi) return `${nomeDoItem(item)}: voltou e avariadas passam do que foi (${foi})`;
  }
  const coletado = edicao.coleta.quantidade;
  if (coletado > 0 && input.coleta?.voltou == null) return "Informe o que voltou da coleta";
  if (input.coleta && input.coleta.voltou > coletado) return `O que voltou da coleta passa do que foi coletado (${coletado})`;
  return null;
}

/** Uma linha do retorno como se grava: o item da edição com o que foi, voltou, as avariadas e o que não voltou. */
export type LinhaDoRetorno = {
  sku_code: string;
  client_item_code: string | null;
  product_name: string;
  size: string | null;
  foi: number;
  voltou: number;
  avariadas: number;
  nao_voltaram: number;
  observacao: string | null;
};

/** Uma linha por item que foi (foi > 0), na ordem da edição. Roda depois de problemaDoRetorno: cada uma tem a linha da entrada. */
export function linhasDoRetorno(edicao: EdicaoView, input: ReceberRetorno): LinhaDoRetorno[] {
  const daLinha = new Map(input.itens.map((linha) => [linha.sku_code, linha]));
  return edicao.itens
    .filter((item) => (item.foi ?? 0) > 0)
    .map((item) => {
      const linha = daLinha.get(item.sku_code);
      const foi = item.foi ?? 0;
      const voltou = linha?.voltou ?? 0;
      const avariadas = linha?.avariadas ?? 0;
      return {
        sku_code: item.sku_code,
        client_item_code: item.client_item_code,
        product_name: item.product_name,
        size: item.size,
        foi,
        voltou,
        avariadas,
        nao_voltaram: naoVoltaram(foi, voltou, avariadas),
        observacao: linha?.observacao?.trim() || null,
      };
    });
}

export function totaisDoRetorno(linhas: readonly LinhaDoRetorno[]): { itens: number; voltaram: number; avariadas: number; nao_voltaram: number } {
  return {
    itens: linhas.length,
    voltaram: linhas.reduce((soma, linha) => soma + linha.voltou, 0),
    avariadas: linhas.reduce((soma, linha) => soma + linha.avariadas, 0),
    nao_voltaram: linhas.reduce((soma, linha) => soma + linha.nao_voltaram, 0),
  };
}

/**
 * A prateleira de onde o SKU saiu mais, pelas reservas consumidas do pedido
 * (no empate, a primeira em ordem alfabética); sem reserva do SKU, null.
 */
export function prateleiraDeOrigem(
  reservas: ReadonlyArray<{ sku_code?: unknown; location_id?: unknown; consumed_qty?: unknown }>,
  skuCode: string,
): string | null {
  const porLocal = new Map<string, number>();
  for (const reserva of reservas) {
    if (String(reserva.sku_code ?? "") !== skuCode) continue;
    const local = String(reserva.location_id ?? "").trim();
    if (!local) continue;
    const quantidade = typeof reserva.consumed_qty === "number" && Number.isFinite(reserva.consumed_qty) ? reserva.consumed_qty : 0;
    porLocal.set(local, (porLocal.get(local) ?? 0) + quantidade);
  }
  const ordenados = [...porLocal.entries()].sort(([localA, a], [localB, b]) => b - a || localA.localeCompare(localB));
  return ordenados[0]?.[0] ?? null;
}

// ------------------------------------------------------------------ apoio

type Data = Record<string, unknown>;

const ORDERS_COLLECTION = "orders";
const RESERVATIONS_COLLECTION = "stock_reservations";
const POSITIONS_COLLECTION = "warehouse_positions";
const PUTAWAY_COLLECTION = "putaway_tasks";
const BALANCES_COLLECTION = "stock_balances";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Data)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

function digest(value: unknown, length = 32) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex").slice(0, length);
}

/** O ator do recibo, como momentos.ts. */
function actorFields(actor: OperationalActor) {
  return Object.fromEntries(
    Object.entries({ uid: actor.uid, role: actor.role, email: actor.email, name: actor.name }).filter(([, value]) => value !== undefined),
  );
}

function registro(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
}

function lista(value: unknown): Data[] {
  return Array.isArray(value) ? value.map(registro) : [];
}

function numero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function texto(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

type QuantidadesRecebidas = { total: number; boas: number; avariadas: number };

/** Uma devolução manual antiga pode atestar somente as peças boas. Se a triagem
 * classificou quantidades, a edição deve comportar também essa classificação. */
export function confereQuantidade(fonte: QuantidadesRecebidas, voltou: number, avariadas: number): boolean {
  return voltou <= fonte.total - fonte.avariadas && fonte.total <= voltou + avariadas && fonte.boas <= voltou && fonte.avariadas <= avariadas;
}

async function conferirDevolucao(
  db: Firestore, transaction: Transaction, edicao: EdicaoView, pedido: Data, returnId: string, linhas: readonly LinhaDoRetorno[],
): Promise<{ ref: DocumentReference; recebidoEm: string | null }> {
  const original = await transaction.get(db.collection(RETURNS_COLLECTION).doc(returnId));
  const fonte = original.data();
  const recusar = (motivo: string): never => { throw new HttpsError("failed-precondition", motivo); };
  if (!fonte) throw new HttpsError("failed-precondition", "A devolução não foi encontrada em Devoluções.");
  if (!itemDoEstoqueDeEventos(fonte)) recusar("A devolução é de outro estoque.");
  if (fonte.customer_code !== edicao.customer_code) recusar("A devolução é de outro cliente.");
  const recebido = iso(fonte.received_at);
  const recebidoEm = recebido && emInstante(recebido) ? new Date(recebido).toISOString() : null;
  const estadosRecebidos = ["received", "in_disposition", "completed"];
  if (fonte.status ? !estadosRecebidos.includes(fonte.status) : !recebidoEm) {
    recusar("A devolução ainda não foi recebida em Devoluções.");
  }
  const pedidoAdotado = edicao.pedido!;
  const returnIdNoPedido = texto(registro(pedido.retorno).return_id);
  const numerosDoPedido = [pedidoAdotado.order_number || texto(pedido.order_number || pedido.num_pedido), pedidoAdotado.request_number || texto(pedido.request_number)];
  if (pedido.customer_code !== edicao.customer_code || (returnIdNoPedido && returnIdNoPedido !== returnId) ||
      (fonte.order_id && fonte.order_id !== pedidoAdotado.order_id) || !referenciaDaDevolucaoConfere(texto(fonte.reference), texto(fonte.order_number), numerosDoPedido)) {
    recusar("A devolução é de outro pedido.");
  }
  const vinculo = db.collection(OPERATIONS_COLLECTION).doc(`op_evento_devolucao_${digest(returnId)}`);
  if (fonte.source === RETORNO_DO_EVENTO_FONTE || (fonte.event_edition_id && fonte.event_edition_id !== edicao.id) || (await transaction.get(vinculo)).exists) recusar("A devolução já está ligada a uma edição.");
  const recebidas = await transaction.get(db.collection(RETURN_ITEMS_COLLECTION).where("return_id", "==", returnId));
  const quantidades = new Map<string, QuantidadesRecebidas>();
  for (const doc of recebidas.docs) {
    const item = doc.data();
    if (!itemDoEstoqueDeEventos(item)) recusar("A devolução contém uma linha de outro estoque.");
    if (item.customer_code && item.customer_code !== edicao.customer_code) recusar("A devolução é de outro cliente.");
    const sku = texto(item.sku_code);
    if (!sku || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) recusar("Confira as quantidades registradas em Devoluções.");
    const q = quantidades.get(sku) ?? { total: 0, boas: 0, avariadas: 0 };
    q.total += item.quantity;
    if (item.condition === "damaged_return" || item.disposition === "damaged") q.avariadas += item.quantity;
    else if (item.disposition === "available") q.boas += item.quantity;
    quantidades.set(sku, q);
  }
  const totalItens = [...quantidades.values()].reduce((soma, sku) => soma + sku.total, 0);
  const total = fonte.qty_total ?? totalItens;
  const totais = totaisDoRetorno(linhas);
  if (!Number.isSafeInteger(total) || total <= 0 || (quantidades.size > 0 && totalItens !== total) ||
      !confereQuantidade({ total, boas: 0, avariadas: 0 }, totais.voltaram, totais.avariadas)) {
    recusar("As quantidades da edição não conferem com a devolução registrada.");
  }
  if (quantidades.size) {
    for (const linha of linhas) {
      const recebido = quantidades.get(linha.sku_code) ?? { total: 0, boas: 0, avariadas: 0 };
      if (!confereQuantidade(recebido, linha.voltou, linha.avariadas)) recusar(`A quantidade de ${linha.sku_code} não confere com a devolução registrada.`);
      quantidades.delete(linha.sku_code);
    }
    if (quantidades.size) recusar("A devolução contém um item que não foi nesta edição.");
  }
  return { ref: vinculo, recebidoEm };
}

/** O que se grava sem os campos undefined (o recibo e o resultado vão ao Firestore). */
function semIndefinidos<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const chaveUsada = () => new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");

/** O ator gravado na devolução (created_by), na forma de operations.ts. */
function actorPayload(actor: OperationalActor) {
  return Object.fromEntries(
    Object.entries({ uid: actor.uid, email: actor.email, name: actor.name, role: actor.role, customer_code: actor.customer_code }).filter(
      ([, value]) => value !== undefined,
    ),
  );
}

// ------------------------------------------------------------------ a devolução das avariadas

/** A origem da devolução que o retorno do evento abre em Devoluções. */
export const RETORNO_DO_EVENTO_FONTE = "retorno_do_evento";

const RETURNS_COLLECTION = "returns";
const RETURN_ITEMS_COLLECTION = "return_items";

/** A chave da devolução do evento: uma por edição. */
export function chaveDaDevolucaoDoEvento(editionId: string): string {
  return `evento:${editionId}`;
}

/** O id da devolução do evento, pela fórmula de createReturnReceiptTransaction com a chave da edição. */
export function returnIdDoEvento(customerCode: string, editionId: string): string {
  return `ret_${digest({ customer: customerCode, nonce: chaveDaDevolucaoDoEvento(editionId) })}`;
}

/**
 * As avariadas do retorno como devolução para a triagem de Devoluções, na
 * transação do retorno e na forma de createReturnReceiptTransaction (que
 * abre transação própria e por isso não entra aqui): a devolução received,
 * uma linha damaged_return por item com avariadas, pendente de disposição, e
 * o evento return.received. Sem avariadas, nada nasce e devolve null.
 */
export function devolucaoDasAvariadas(
  transaction: Transaction,
  db: Firestore,
  dados: { customerCode: string; stock: StockSummary; edicao: EdicaoView; linhas: readonly LinhaDoRetorno[]; chegouEm: string; observacao: string | null; operationId: string; periodRequestId?: string },
  actor: OperationalActor,
): { return_id: string; event: OperationalEventSummary } | null {
  const avariadas = dados.linhas.filter((linha) => linha.avariadas > 0);
  if (!avariadas.length) return null;
  const { customerCode, stock, edicao, chegouEm, observacao } = dados;
  const stockFields = { stock_id: stock.stock_id, stock_name: stock.name };
  const returnId = returnIdDoEvento(customerCode, edicao.id);
  const reference = [`Evento ${descricaoDaEdicao(edicao.event_name, edicao.label)}`, edicao.pedido?.order_number].filter(Boolean).join(" · ");
  const qtyTotal = avariadas.reduce((soma, linha) => soma + linha.avariadas, 0);
  transaction.create(db.collection(RETURNS_COLLECTION).doc(returnId), {
    id: returnId,
    customer_code: customerCode,
    ...stockFields,
    source: RETORNO_DO_EVENTO_FONTE,
    reference,
    notes: observacao,
    status: "received",
    item_count: avariadas.length,
    qty_total: qtyTotal,
    qty_pending_disposition: qtyTotal,
    received_at: chegouEm,
    created_by: actorPayload(actor),
    created_at: FieldValue.serverTimestamp(),
    updated_at: FieldValue.serverTimestamp(),
  });
  const itens = avariadas.map((linha, indice) => {
    const lineNumber = indice + 1;
    const itemId = `reti_${returnId}_${String(lineNumber).padStart(2, "0")}`;
    const item = {
      sku_code: linha.sku_code,
      client_item_code: linha.client_item_code || linha.sku_code,
      product_name: linha.product_name,
      quantity: linha.avariadas,
    };
    transaction.create(db.collection(RETURN_ITEMS_COLLECTION).doc(itemId), {
      id: itemId,
      return_id: returnId,
      customer_code: customerCode,
      ...stockFields,
      line_number: lineNumber,
      ...item,
      condition: "damaged_return",
      ...(dados.periodRequestId ? { event_period_request_id: dados.periodRequestId } : {}),
      notes: linha.observacao,
      status: "pending_disposition",
      disposition: "pending",
      source: "wms_return",
      received_at: chegouEm,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    return item;
  });
  const event = createEvent(
    transaction,
    db,
    `evt_${digest({ operationId: dados.operationId, suffix: "return_received" })}`,
    {
      type: "return.received",
      title: "Devolução recebida para triagem",
      description: observacao || `${avariadas.length} linha(s), ${qtyTotal} unidade(s) aguardando disposição física.`,
      severity: "attention",
      entity_type: "return",
      entity_id: returnId,
      customer_code: customerCode,
      ...stockFields,
      payload: { return_id: returnId, reference, source: RETORNO_DO_EVENTO_FONTE, item_count: avariadas.length, qty_total: qtyTotal, items: itens },
    },
    actor,
  );
  return { return_id: returnId, event };
}

// ------------------------------------------------------------------ receber

export type GuardaDoRetorno = { putaway_task_id: string; sku_code: string; quantity: number; destination: string | null };

export type ResultadoDoRetorno = {
  ok: true;
  edition_id: string;
  status: "retornado";
  return_id: string | null;
  itens: number;
  voltaram: number;
  avariadas: number;
  nao_voltaram: number;
  coleta: { voltou: number; distribuidos: number } | null;
  guardas: GuardaDoRetorno[];
  events: OperationalEventSummary[];
};

/** O que a fase de leitura achou de cada SKU que voltou: os saldos, o catálogo e a reserva consumida que dá o nome e o custo. */
type LeituraDoSku = { linha: LinhaDoRetorno; rows: Row[]; alvo: CatalogAggregateTarget; reserva: Data | null };

/**
 * receiveEventReturn: o retorno da edição no evento, numa transação só, com
 * as leituras antes das escritas. Com pedido (o estoque se move), o estoque
 * congelado recusa; o retorno só de coleta passa. Por SKU que voltou: o saldo
 * da EXPEDICAO sobe, a ENTRADA interna, a guarda de volta à prateleira de
 * onde o SKU saiu mais (sem destino quando ela não recebe mais guarda), o
 * portal e o catálogo. Depois, a edição (o retorno de cada item, a coleta, o
 * feito do momento retorno_ao_estoque e retornado), o evento e o recibo.
 */
export async function receiveEventReturnTransaction(db: Firestore, input: ReceberRetorno, actor: OperationalActor): Promise<ResultadoDoRetorno> {
  const opRef = db.collection(OPERATIONS_COLLECTION).doc(`op_evento_return_${digest({ edition: input.edition_id, nonce: input.idempotency_key })}`);
  const operationId = opRef.id;
  const inputHash = digest(input, 64);

  return db.runTransaction(async (transaction) => {
    const previous = await transaction.get(opRef);
    if (previous.exists) {
      if (previous.get("input_hash") !== inputHash) throw chaveUsada();
      return previous.get("result") as ResultadoDoRetorno;
    }

    const { ref, data } = await lerEdicao(transaction, db, input.edition_id);
    const edicao = viewDaEdicao(ref.id, data);
    const customerCode = edicao.customer_code;
    const stock = await readCustomerStock(transaction, db, customerCode, DEFAULT_STOCK_ID);
    const stockFields = { stock_id: stock.stock_id, stock_name: stock.name };
    const orderId = edicao.pedido?.order_id ?? null;
    if (orderId && !input.sem_estoque) await assertInventoryOperationsEnabled(transaction, db);
    const pedidoLido = orderId ? await transaction.get(db.collection(ORDERS_COLLECTION).doc(orderId)) : null;
    if (pedidoLido?.exists && !itemDoEstoqueDeEventos(pedidoLido.data())) throw new HttpsError("failed-precondition", "O pedido é de outro estoque.");
    const pedido = pedidoLido ? { status: texto(pedidoLido.get("status")) } : null;
    const problema = problemaDoRetorno(edicao, pedido, input);
    if (problema) throw new HttpsError("failed-precondition", problema);

    const linhas = linhasDoRetorno(edicao, input);
    const returnIdRecebido = input.sem_estoque?.return_id;
    const vinculo = returnIdRecebido ? await conferirDevolucao(db, transaction, edicao, pedidoLido?.data() ?? {}, returnIdRecebido, linhas) : null;
    const voltaram = vinculo ? [] : linhas.filter((linha) => linha.voltou > 0);
    const reservas =
      orderId && voltaram.length
        ? (await readRows(transaction, db.collection(RESERVATIONS_COLLECTION).where("order_id", "==", orderId)))
            .map((row) => row.data)
            .filter((reserva) => itemDoEstoqueDeEventos(reserva) && texto(reserva.status) === "consumed")
        : [];
    const positions = voltaram.length ? (await transaction.get(db.collection(POSITIONS_COLLECTION))).docs.map((documento) => documento.data()) : [];
    const leituras: LeituraDoSku[] = [];
    for (const linha of voltaram) {
      const rows = (await readRows(transaction, skuBalancesQuery(db, customerCode, linha.sku_code))).filter(row => itemDoEstoqueDeEventos(row.data));
      const alvo = await resolveCatalogAggregateTargets(transaction, db, linha.sku_code, linha.client_item_code ?? undefined, { customerCode, stockId: DEFAULT_STOCK_ID });
      const reserva = reservas.find((candidata) => texto(candidata.sku_code) === linha.sku_code) ?? null;
      leituras.push({ linha, rows, alvo, reserva });
    }

    // ------------------------------------------------ as escritas do estoque
    const chegouEm = vinculo?.recebidoEm ?? new Date(input.chegou_em).toISOString();
    const periodRequestId = eventPeriodsEnabled() && pedidoLido?.get("event_period_dispatched") === true
      ? edicao.pedido?.request_id ?? undefined
      : undefined;
    if (periodRequestId) {
      const date = eventToday(new Date(chegouEm));
      for (const linha of linhas) {
        transaction.update(eventReservationRef(db, periodRequestId, linha.sku_code), {
          status: "returned",
          outstanding_qty: 0,
          pending_putaway_qty: vinculo ? 0 : linha.voltou,
          pending_disposition_qty: vinculo ? 0 : linha.avariadas,
          written_off_qty: linha.nao_voltaram,
          returns: linha.voltou ? [{ date, quantity: linha.voltou }] : [],
          updated_at: FieldValue.serverTimestamp(),
        });
        touchEventCalendar(transaction, db, customerCode, linha.sku_code);
      }
      const status = { stock_reservation_status: "returned", updated_at: FieldValue.serverTimestamp() };
      transaction.update(db.collection("customer_requests").doc(periodRequestId), status);
      transaction.set(db.collection("client_request_status").doc(periodRequestId), status, { merge: true });
    }
    const orderNumber = edicao.pedido?.order_number ?? null;
    const guardas: GuardaDoRetorno[] = [];
    leituras.forEach(({ linha, rows, alvo, reserva }, indice) => {
      const { sku_code: skuCode, voltou } = linha;
      const clientItemCode = texto(reserva?.client_item_code) || linha.client_item_code || undefined;
      const productName = texto(reserva?.product_name) || linha.product_name || undefined;
      const unitCost = numero(reserva?.unit_cost) || undefined;
      const expedicao = rows.find((row) => texto(row.data.location_id).toUpperCase() === LOCAL_DO_CANCELADO);
      const saldoRef: DocumentReference =
        expedicao?.ref ?? db.collection(BALANCES_COLLECTION).doc(`bal_${digest({ customerCode, skuCode, locationId: LOCAL_DO_CANCELADO })}`);
      const antes = numero(expedicao?.data.qty_on_hand);
      const reservado = numero(expedicao?.data.qty_reserved);
      const depois = antes + voltou;
      const saldo = { qty_on_hand: depois, qty_reserved: reservado, qty_available: depois - reservado, status: depois > 0 ? "available" : "empty" };
      if (expedicao) {
        transaction.update(saldoRef, { ...saldo, updated_at: FieldValue.serverTimestamp() });
      } else {
        transaction.create(saldoRef, {
          id: saldoRef.id,
          customer_code: customerCode,
          ...stockFields,
          sku_code: skuCode,
          client_item_code: clientItemCode ?? null,
          product_name: productName ?? skuCode,
          location_id: LOCAL_DO_CANCELADO,
          ...saldo,
          source: EVENT_RETURN_SOURCE,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }

      const putawayTaskId = `put_${digest({ editionId: ref.id, skuCode, motivo: "event_return" })}`;
      // A guarda devolve à prateleira de onde o SKU saiu mais; a que não recebe mais guarda deixa quem guarda escolher.
      const volta = resolveGuardDestination(prateleiraDeOrigem(reservas, skuCode) ?? "", positions, customerCode);
      const destino = "code" in volta ? volta.code : null;
      createMovement(
        transaction,
        db,
        movementId(operationId, `return_in_${indice}`),
        {
          type: "ENTRADA",
          quantity: voltou,
          customerCode,
          stockId: stock.stock_id,
          skuCode,
          clientItemCode,
          productName,
          locationId: LOCAL_DO_CANCELADO,
          beforeQty: antes,
          afterQty: depois,
          source: EVENT_RETURN_SOURCE,
          occurredAt: chegouEm,
          entity: {
            edition_id: ref.id,
            order_id: orderId,
            order_number: orderNumber,
            putaway_task_id: putawayTaskId,
            destino: LOCAL_DO_CANCELADO,
            movement_kind: "event_return_in",
          },
        },
        actor,
      );
      transaction.create(db.collection(PUTAWAY_COLLECTION).doc(putawayTaskId), {
        id: putawayTaskId,
        customer_code: customerCode,
        ...stockFields,
        event_edition_id: ref.id,
        ...(periodRequestId ? { event_period_request_id: periodRequestId } : {}),
        order_id: orderId,
        order_number: orderNumber,
        sku_code: skuCode,
        client_item_code: clientItemCode ?? null,
        product_name: productName ?? skuCode,
        source_location_id: LOCAL_DO_CANCELADO,
        ...(destino ? { location_id: destino, destination_location_id: destino } : {}),
        quantity: voltou,
        total_units: voltou,
        status: "planned",
        priority: "normal",
        title: `Guardar ${nomeDoItem(linha)}`,
        next_action: "Devolver à prateleira o que voltou do evento.",
        source: EVENT_RETURN_SOURCE,
        created_from_operation_id: operationId,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
      guardas.push({ putaway_task_id: putawayTaskId, sku_code: skuCode, quantity: voltou, destination: destino });

      // O portal: o total sobe; a EXPEDICAO não entra no disponível nem no em recebimento.
      updateClientInventory(transaction, db, {
        customerCode,
        stockId: stock.stock_id,
        skuCode,
        clientItemCode,
        productName,
        unitCost,
        onHandDelta: voltou,
        split: clientSplit(balancesAfter(rows, [{ ref: saldoRef, data: { location_id: LOCAL_DO_CANCELADO, qty_on_hand: depois, qty_reserved: reservado } }])),
      });
      applyCatalogStockAggregates(transaction, alvo, { onHand: voltou });
    });

    // ------------------------------------------------ as avariadas, para a triagem de Devoluções
    if (vinculo) transaction.create(vinculo.ref, { kind: "evento.devolucao_vinculada", edition_id: edicao.id, return_id: returnIdRecebido, customer_code: customerCode, created_at: FieldValue.serverTimestamp() });
    const devolucao = vinculo ? null : devolucaoDasAvariadas(
      transaction,
      db,
      { customerCode, stock, edicao, linhas, chegouEm, observacao: input.observacao?.trim() || null, operationId, periodRequestId },
      actor,
    );
    const returnId = returnIdRecebido ?? devolucao?.return_id ?? null;

    // ------------------------------------------------ a edição
    const totais = totaisDoRetorno(linhas);
    const daLinha = new Map(linhas.map((linha) => [linha.sku_code, linha]));
    const agora = new Date().toISOString();
    const autor = actorRef(actor);
    // Os itens e o cronograma partem do documento gravado: o que não voltou nem foi fica como está.
    const itens = lista(data.itens).map((item) => {
      const linha = daLinha.get(texto(item.sku_code));
      if (!linha) return item;
      return { ...item, voltou: linha.voltou, avariadas: linha.avariadas, nao_voltaram: linha.nao_voltaram, observacao: linha.observacao };
    });
    const feito: FeitoDoMomento = { inicio: chegouEm, fim: null, observacao: null, origem: "retorno", registrado_por: autor, registrado_em: agora, corrigido_em: null };
    let marcado = false;
    const cronograma = lista(data.cronograma).map((momento) => {
      if (marcado || momento.tipo !== "retorno_ao_estoque") return momento;
      marcado = true;
      return { ...momento, feito };
    });
    const coletado = edicao.coleta.quantidade;
    const voltouDaColeta = input.coleta?.voltou ?? 0;
    const coleta = coletado > 0 ? { voltou: voltouDaColeta, distribuidos: coletado - voltouDaColeta } : null;
    transaction.update(ref, {
      itens,
      ...(coleta ? { "coleta.voltou": coleta.voltou, "coleta.distribuidos": coleta.distribuidos } : {}),
      retorno: { chegou_em: chegouEm, registrado_por: autor, registrado_em: agora, observacao: input.observacao?.trim() || null, return_id: returnId, sem_estoque: Boolean(vinculo) },
      cronograma,
      status: "retornado",
      edicao: edicao.edicao + 1,
      updated_by: autor,
      updated_at: FieldValue.serverTimestamp(),
    });
    const evento = createEventoEvent(
      transaction,
      db,
      {
        type: "evento.retorno_registrado",
        customer_code: customerCode,
        edition_id: ref.id,
        descricao: descricaoDaEdicao(edicao.event_name, edicao.label),
        payload: { edition_id: ref.id, return_id: returnId, ...totais },
      },
      actor,
    );

    const result: ResultadoDoRetorno = semIndefinidos({
      ok: true,
      edition_id: ref.id,
      status: "retornado",
      return_id: returnId,
      ...totais,
      coleta,
      guardas,
      events: devolucao ? [devolucao.event, evento] : [evento],
    });
    transaction.create(opRef, {
      id: opRef.id,
      kind: "evento.return",
      target_id: ref.id,
      customer_code: customerCode,
      input_hash: inputHash,
      status: "completed",
      actor: actorFields(actor),
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
}
