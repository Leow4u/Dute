import { explicitDestination, isOrderPurpose, type OrderPurpose } from "../api/shared/order-destination.js";
import { requestFreightFields, requestFreightIssue } from "./request-freight-fields.js";
import { assertFreightCancellationOpen } from "./order-freight.js";
import { createLocalShipment, replenishmentRef } from "./local-replenishment-shipping.js";
import { assertLocalDepot, canReadDepotSource } from "./local-depot-access.js";
import { assertStockAccess, DEFAULT_STOCK_ID, readCustomerStock, stockIdOf } from "./customer-stocks.js";
import { assertLegacyStockWritable } from "./furniture-legacy.js";
import { createHash, randomUUID } from "node:crypto";
import {
  commitRequestNumber,
  portalRequestItems,
  requestNumberPrefix,
  reserveRequestNumber,
} from "./request-numbers.js";

import { PROJECT_ID } from "../project.js";
import { DEFAULT_RETURN_BUFFER_DAYS, eventPeriodsEnabled, eventToday } from "./event-periods.js";
import { assertEventAvailable, editionEventPeriod, eventReservationRef, expeditionFree, readEventAvailability, touchEventCalendar } from "./event-calendar.js";
import { descricaoDaEdicao } from "./eventos/edicao.js";
import { prepareLegacyEventConversion } from "./event-reservation-migration.js";
import { abreAvisoNaCaixaAntiga } from "./caixa-do-agente.js";
import { erroQuantidadeDeEnvio, hojeNoPortal, problemaDaChegadaDoAviso, quantidadeDeEnvioValida } from "../api/shared/aviso-de-envio.js";
import { receivedSummary } from "./client-shipments.js";
import { lerCadastrosDoAviso, lineArrivalStored, type CadastroDoAviso, type StoredArrivalPayload } from "./arrival-stored.js";
import { conferirSeparacao, type LinhaSeparada } from "./short-pick.js";
import {
  LOCAL_DO_CANCELADO,
  ROTULO_DO_CANCELADO,
  pedidoJaCancelado,
  problemaDoCancelamento,
  problemaDoEncerramento,
  tarefaAberta,
  type PedidoDeCancelamento,
} from "./order-cancel.js";
import {
  LEGACY_CUSTOMER_CODE,
  assertCatalogOwnedBy,
  openingInventoryBlocksOutbound,
  openingUsesGlobalControl,
  recordOwner,
} from "./customer-scope.js";
import {
  assertLineConference,
  assertLinePutaway,
  assertNewReceiptMode,
  boxReceiptLineLocation,
  conferenceModeOf,
  putawayQuantityWithinTask,
  requestedConferenceMode,
} from "./inbound-mode.js";
import {
  areaDePassagem,
  livreParaOCliente,
  problemaDoLocalDoPedido,
} from "./areas-de-passagem.js";
import {
  datasLivresPorLocal,
  entradasDoRazao,
  ordenarCandidatos,
  precisaDaAbertura,
  skusQuePrecisamDasDatas,
  type Entrada,
} from "./datas-do-saldo.js";
import {
  AREA_DE_RECEBIMENTO,
  CLIENT_NOTICE_AFTER_PUTAWAY,
  boxEntryTarget,
  boxPutawayTaskId,
  entradaPorCaixa,
  type EntradaPorCaixa,
} from "./inbound-box-entry.js";
import {
  BOX_COUNTER_DOC,
  WAREHOUSE_BOXES_COLLECTION,
  WAREHOUSE_COUNTERS_COLLECTION,
} from "./warehouse-boxes.js";
import {
  WAREHOUSE_POSITIONS_COLLECTION,
  putawayAdvanceStatus,
  resolveGuardDestination,
} from "./warehouse-positions.js";
import {
  assertBarcodeAvailable,
  catalogRecordHasQuantity,
  catalogSkuCode,
  clientCodeRelease,
  clientCodeStillHasStockMessage,
  isArchivedCatalogRecord,
  normalizeBarcode,
  openSkuAllocator,
  readCatalogQuantities,
  type SkuAllocator,
} from "./catalog-codes.js";
import {
  CATALOG_PRICES,
  catalogPriceId,
  publishedMoneyDeletes,
  rememberCatalogPrice,
  unitPriceOf,
} from "./catalog-prices.js";
import { problemaDaQuantidadeContada } from "./cycle-count-input.js";
import {
  FieldValue,
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { nomeComTamanho } from "./nome-do-produto.js";
import { nomeParaGravar } from "./nome-para-gravar.js";
import {
  cancelarEdicaoPeloPedido,
  confirmarEdicaoNaAprovacao,
  entregarEdicaoNaExpedicao,
  lerEdicaoDoPedido,
  problemaDaAprovacao,
  separarEdicaoNoPacking,
  volumesDaEdicao,
  type DepsDaConfirmacao,
  type ItemDoPacote,
  type PacoteDoPacking,
} from "./eventos/confirmacao.js";

const collections = {
  events: "events",
  agentInbox: "ai_agent_inbox",
  operations: "operational_operations",
  customerRequests: "customer_requests",
  stockBalances: "stock_balances",
  orders: "orders",
  orderItems: "order_items",
  stockReservations: "stock_reservations",
  pickTasks: "pick_tasks",
  pickLines: "pick_lines",
  putawayTasks: "putaway_tasks",
  inboundReceipts: "inbound_receipts",
  inboundItems: "inbound_items",
  returns: "returns",
  returnItems: "return_items",
  packTasks: "pack_tasks",
  packages: "packages",
  packageItems: "package_items",
  shipments: "shipments",
  shipmentItems: "shipment_items",
  movements: "movements",
  cycleCounts: "cycle_counts",
  openingInventorySessions: "opening_inventory_sessions",
  openingInventoryLines: "opening_inventory_lines",
  clientInventory: "client_inventory",
  products: "products",
  skus: "skus",
  clientOrderTracking: "client_order_tracking",
  clientRequestStatus: "client_request_status",
  systemControls: "system_controls",
  opsAggregates: "ops_aggregates",
  qualityExceptions: "quality_exceptions",
} as const;

export type OperationalActor = {
  /** Pessoa que delegou a chave pessoal; a trilha mantém a identidade da chave em uid. */
  stockAccessUid?: string;
  uid: string;
  email?: string;
  role: string;
  customer_code?: string;
  name?: string;
};

export type OperationalRequestItem = {
  stock_id?: string;
  line_number?: number;
  sku_code?: string;
  client_item_code?: string;
  product_name?: string;
  product_registration?: "existing" | "new" | string;
  location_id?: string;
  condition?: string;
  category?: string;
  barcode?: string;
  brand?: string;
  size?: string;
  color?: string;
  photo_urls?: string[];
  photo_storage_paths?: string[];
  unit_cost?: number;
  quantity: number;
  notes?: string;
};

export type CreateOperationalRequestInput = {
  stock_id?: string;
  order_purpose?: OrderPurpose;
  destination_state?: string;
  destination_postal_code?: string;
  type: string;
  priority: string;
  title?: string;
  description?: string;
  destination?: string;
  due_at?: string;
  supplier?: string;
  invoice_number?: string;
  attachments?: Array<{
    file_name: string;
    file_url: string;
    storage_path: string;
    content_type: string;
    size_bytes: number;
  }>;
  customer_code: string;
  idempotency_key: string;
  items: OperationalRequestItem[];
  /** A edição do evento que pede (eventos, parte 6): só o envio dela o manda. */
  event_edition_id?: string | null;
};

export type CreateInboundReceiptInput = {
  stock_id?: string;
  customer_code: string;
  supplier?: string;
  invoice_number?: string;
  reference?: string;
  notes?: string;
  priority?: string;
  received_at?: string;
  /** Por linha (sem o campo) ou por caixa: domain/inbound-mode.ts. */
  conference_mode?: string;
  idempotency_key: string;
  items: OperationalRequestItem[];
};

/** O que a porta da chegada sabe do ambiente (domain/inbound-mode.ts). */
export type CreateInboundReceiptOptions = {
  /** `boxReceivingEnabled(PROJECT_ID)`: só a callable da tela passa. */
  boxReceivingEnabled?: boolean;
};

export type UpdateInboundReceiptConferenceInput = {
  receipt_id: string;
  expected_status?: string;
  idempotency_key: string;
  confirmed_box_count?: number | null;
  lines: Array<{
    inbound_item_id: string;
    received_qty: number;
    location_id?: string;
    unit_cost?: number;
    notes?: string;
    /** Objeto enviado para esta linha durante a conferência. */
    photo_storage_path?: string;
    /** Código lido na etiqueta, para linha avisada com "código a definir". */
    client_item_code?: string;
  }>;
};

export type CreateReturnReceiptInput = {
  stock_id?: string;
  customer_code: string;
  source?: string;
  reference?: string;
  notes?: string;
  received_at?: string;
  idempotency_key: string;
  items: OperationalRequestItem[];
};

export type SetReturnDispositionInput = {
  return_item_id: string;
  disposition: "available" | "damaged" | "quarantine" | "discard";
  location_id?: string;
  unit_cost?: number;
  notes?: string;
  expected_status?: string;
  occurred_at?: string;
  idempotency_key: string;
};

export type DecideOperationalRequestInput = {
  request_id: string;
  action: "approve" | "reject" | "close" | "cancel";
  reason?: string;
  expected_status: string;
  idempotency_key?: string;
};

/**
 * A aprovação da solicitação de um evento confirma a edição na mesma
 * transação (eventos, parte 7, domain/eventos/confirmacao.ts). A confirmação
 * da agenda passa a opção, com a versão lida, o "separar até", o conteúdo
 * da confirmação (o digest dela inteira, com o preço, que entra no hash da
 * decisão) e o aoConfirmar (a costura do preço, parte 10), nunca o preço em
 * si; a aprovação de Pedidos e da
 * tela antiga vem sem ela e confirma com o "separar até" padrão. A opção de
 * outra edição, ou no pedido comum, recusa. A recusa (Pedidos) e o
 * cancelamento (Portal › Pedidos) da solicitação de um evento cancelam a
 * edição na mesma transação, com o motivo da decisão, sem opção nenhuma.
 */
export type DecideCustomerRequestOptions = {
  eventEdition?: { edition_id: string; expected_edicao?: number; separar_ate?: string | null; return_buffer_days?: number; conteudo?: string } & DepsDaConfirmacao;
};

export type AdvanceOperationalTaskInput = {
  task_uid: string;
  note?: string;
  expected_status?: string;
  idempotency_key?: string;
  operation?: {
    picking_lines?: Array<{
      pick_line_id: string;
      qty_picked: number;
      status?: string;
      notes?: string;
      /** A linha separada a menos (pergunta 59): falta ou avaria. */
      shortage_reason?: string;
      shortage_detail?: string;
      /**
       * Só da conclusão pela bancada (pick-progress.ts): o `separated_at` que
       * ela leu da linha. Se a linha mudou depois, a transação recusa.
       */
      separated_at?: string;
    }>;
    packing_lines?: Array<{
      order_item_id: string;
      qty_packed: number;
      status?: string;
      notes?: string;
    }>;
    package_count?: number;
    volume_label?: string;
    seal_code?: string;
    package_notes?: string;
    /**
     * Só da conclusão pela bancada (pick-progress.ts, separação com caixas,
     * parte 4a): os volumes que a separação montou. Com eles, a embalagem
     * grava um `packages` por volume, com os itens de cada um; sem eles, o
     * volume único de sempre.
     */
    volumes?: Array<{
      number: number;
      weight_kg?: number;
      box_code?: string;
      closed_at?: string;
      closed_by?: Record<string, unknown>;
      items: Array<{ order_item_id: string; qty: number }>;
    }>;
    carrier?: string;
    driver_name?: string;
    vehicle_plate?: string;
    proof_reference?: string;
    delivery_notes?: string;
    source_location_id?: string;
    destination_location_id?: string;
    location_id?: string;
    quantity?: number;
  };
};

export type CreateInventoryMovementInput = {
  stock_id?: string;
  type: "ENTRADA" | "SAIDA";
  quantity: number;
  customer_code: string;
  sku_code: string;
  client_item_code?: string;
  product_name?: string;
  location_id: string;
  unit_cost?: number;
  reason: string;
  reference?: string;
  occurred_at?: string;
  idempotency_key: string;
};

export type RecordCycleCountInput = {
  stock_id?: string;
  mode?: "cycle" | "opening";
  session_id?: string;
  customer_code: string;
  /** Produto novo na abertura vem sem SKU: ele é gerado na transação. */
  sku_code?: string;
  client_item_code?: string;
  product_name?: string;
  product_registration?: "existing" | "new" | string;
  category?: string;
  genero?: string;
  grupo?: string;
  barcode?: string;
  brand?: string;
  size?: string;
  color?: string;
  photo_urls?: string[];
  photo_storage_paths?: string[];
  location_id: string;
  counted_qty: number;
  /** Só na abertura: a cíclica ignora e usa o custo do saldo ou do catálogo. */
  unit_cost?: number;
  reason: string;
  reference?: string;
  /** Caixa (unidade de manuseio) onde o produto foi lançado; só na abertura. */
  box_code?: string;
  /** Só na abertura: a cíclica grava a hora do servidor. */
  occurred_at?: string;
  idempotency_key: string;
};

export type CreateOpeningInventorySessionInput = {
  customer_code: string;
  reference?: string;
  notes?: string;
  idempotency_key: string;
};

export type CompleteOpeningInventorySessionInput = {
  customer_code: string;
  session_id: string;
  notes?: string;
  idempotency_key: string;
};

export type RemoveOpeningInventoryLineInput = {
  customer_code: string;
  session_id: string;
  opening_line_id: string;
  idempotency_key: string;
};

export type OperationalEventInput = {
  stock_id?: string;
  stock_name?: string;
  type: string;
  title: string;
  description?: string;
  severity?: "info" | "attention" | "critical";
  entity_type?: string;
  entity_id?: string | number;
  customer_code?: string;
  customer_name?: string;
  payload?: Record<string, unknown>;
  occurred_at?: string;
  dedupe_key?: string;
  source?: string;
  /** false: grava o evento sem abrir item na caixa do agente. */
  inbox?: boolean;
};

export type OperationalEventSummary = {
  id: string;
  type: string;
  severity: "info" | "attention" | "critical";
  entity_type?: string;
  entity_id?: string | number;
  customer_code?: string;
};

export type Row = {
  id: string;
  ref: DocumentReference<DocumentData>;
  data: Record<string, unknown>;
};

type BalanceState = {
  row: Row;
  skuCode: string;
  locationId: string;
  qtyOnHand: number;
  qtyReserved: number;
};

type StockAllocation = {
  item: OperationalRequestItem;
  clientLineNumber: number;
  row: Row;
  reservationRow?: Row;
  locationId: string;
  quantity: number;
};

function compact<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  );
}

function compactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compactValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, compactValue(item)]),
    );
  }
  return value;
}

function safeDocId(value: string) {
  return value.replace(/[^\w.-]/g, "_").slice(0, 900);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
}

function digest(value: unknown, length = 32) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex")
    .slice(0, length);
}

function actorPayload(actor: OperationalActor) {
  return compact({
    uid: actor.uid,
    email: actor.email,
    name: actor.name,
    role: actor.role,
    customer_code: actor.customer_code,
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function normalizedIdentity(value: unknown) {
  return text(value)
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

/** A chave histórica permanece válida para o estoque original. O código impresso
 * do cliente continua em cod_cliente; o estoque adicional tem seu próprio cadastro. */
export function stockClientCodeKey(customerCode: string, stockId: string, clientCode: string) {
  const code = normalizedIdentity(clientCode);
  return stockId === DEFAULT_STOCK_ID ? code : `prod_stock_${digest([customerCode, stockId, code])}`;
}

export function stockProductId(customerCode: string, stockId: string, clientCode: string) {
  return safeDocId(stockClientCodeKey(customerCode, stockId, clientCode));
}

function assertCatalogStock(stockId: string, records: Array<DocumentData | undefined>) {
  if (records.some(record => record && stockIdOf(record) !== stockId)) {
    throw new HttpsError("failed-precondition", "O SKU pertence a outro estoque.");
  }
}

function number(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stringList(value: unknown, limit = 8) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item))
    .filter(Boolean)
    .slice(0, limit);
}

function requiredPositive(value: unknown, label: string) {
  const parsed = number(value);
  if (parsed <= 0) {
    throw new HttpsError(
      "invalid-argument",
      `${label} deve ser maior que zero.`,
    );
  }
  return parsed;
}

function requestType(type: unknown) {
  const normalized = text(type).toLowerCase();
  return {
    outbound: normalized.includes("retirada") || normalized.includes("ajuste"),
    inbound: normalized.includes("receb"),
  };
}

function itemSummary(items: OperationalRequestItem[], fallback: string) {
  if (!items.length) return fallback;
  const summary = items
    .slice(0, 3)
    .map(
      (item) =>
        // O tamanho ao lado do nome (padrão de 06/11/2026): o evento e o
        // rascunho de aviso dizem qual tamanho saiu.
        `${item.quantity}x ${item.product_name ? nomeComTamanho({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size }) : (item.sku_code ?? "item")}`,
    )
    .join(", ");
  return items.length > 3
    ? `${summary} +${items.length - 3} item(ns)`
    : summary;
}

function eventSummary(
  id: string,
  input: OperationalEventInput,
): OperationalEventSummary {
  return compact({
    id,
    type: input.type,
    severity: input.severity ?? "info",
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    customer_code: input.customer_code,
  }) as OperationalEventSummary;
}

function eventSummaryFromData(id: string, data: Record<string, unknown>) {
  return eventSummary(id, {
    type: text(data.type),
    title: text(data.title),
    severity:
      data.severity === "attention" || data.severity === "critical"
        ? data.severity
        : "info",
    entity_type: text(data.entity_type) || undefined,
    entity_id:
      typeof data.entity_id === "number" || typeof data.entity_id === "string"
        ? data.entity_id
        : undefined,
    customer_code: text(data.customer_code) || undefined,
  });
}

export function createEvent(
  transaction: Transaction,
  db: Firestore,
  id: string,
  input: OperationalEventInput,
  actor: OperationalActor,
) {
  const severity = input.severity ?? "info";
  const payload = compact({
    id,
    type: input.type,
    title: input.title,
    description: input.description ?? "",
    severity,
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    customer_code: input.customer_code,
    stock_id: input.stock_id,
    stock_name: input.stock_name,
    customer_name: input.customer_name,
    payload: compactValue(input.payload ?? {}),
    occurred_at: input.occurred_at ?? new Date().toISOString(),
    source: input.source ?? "functions",
    dedupe_hash: input.dedupe_key ? digest(input, 64) : undefined,
    actor: actorPayload(actor),
    created_at: FieldValue.serverTimestamp(),
  });
  transaction.create(db.collection(collections.events).doc(id), payload);

  if (
    input.inbox !== false &&
    abreAvisoNaCaixaAntiga(PROJECT_ID) &&
    (severity === "attention" || severity === "critical")
  ) {
    const inboxId = `inbox_${safeDocId(id)}`;
    transaction.create(
      db.collection(collections.agentInbox).doc(inboxId),
      compact({
        id: inboxId,
        event_id: id,
        status: "open",
        severity,
        title: input.title,
        description: input.description,
        customer_code: input.customer_code,
        stock_id: input.stock_id,
        stock_name: input.stock_name,
        entity_type: input.entity_type,
        entity_id: input.entity_id,
        source: "functions_event",
        actor: actorPayload(actor),
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
  }

  return eventSummary(id, input);
}

/**
 * A linha da separação de uma reserva do pedido: a aprovação cria o item, a
 * reserva e a linha com o mesmo número (decideCustomerRequestTransaction).
 */
export function pickLineIdOf(reservation: DocumentData): string | undefined {
  const orderId = text(reservation.order_id);
  const lineNumber = number(reservation.line_number);
  if (!orderId || !lineNumber) return undefined;
  return `pli_${safeDocId(orderId)}_${String(lineNumber).padStart(2, "0")}`;
}

/**
 * O que a linha já separou numa separação em andamento (separação com
 * caixas, parte 2): saiu da prateleira e está na bancada, embora a reserva só
 * vire "picked" na conclusão. Nunca mais que a reserva.
 */
function separatedOutOf(pickLine: Row | undefined, reservedQty: number): number {
  if (!pickLine || text(pickLine.data.status) !== "open" || !pickLine.data.separated_at) return 0;
  return Math.min(Math.max(0, number(pickLine.data.separated_qty)), reservedQty);
}

function operationEventId(operationId: string, suffix: string) {
  return `evt_${digest({ operationId, suffix })}`;
}

export function movementId(operationId: string, suffix: string) {
  return `mov_${digest({ operationId, suffix })}`;
}

function operationResult<T>(
  snapshot: DocumentData,
  inputHash: string,
): T | undefined {
  if (!snapshot.exists) return undefined;
  const data = asRecord(snapshot.data());
  if (data.input_hash !== inputHash) {
    throw new HttpsError(
      "already-exists",
      "A chave de idempotência já foi usada com outro conteúdo.",
    );
  }
  if (!data.result || typeof data.result !== "object") {
    throw new HttpsError(
      "failed-precondition",
      "A operação idempotente existe, mas não possui resultado válido.",
    );
  }
  return data.result as T;
}

function createOperationReceipt(
  transaction: Transaction,
  ref: DocumentReference<DocumentData>,
  inputHash: string,
  kind: string,
  targetId: string,
  actor: OperationalActor,
  result: Record<string, unknown>,
) {
  transaction.create(ref, {
    id: ref.id,
    kind,
    target_id: targetId,
    input_hash: inputHash,
    status: "completed",
    actor: actorPayload(actor),
    result: compactValue(result),
    created_at: FieldValue.serverTimestamp(),
    completed_at: FieldValue.serverTimestamp(),
  });
}

export async function readRows(
  transaction: Transaction,
  query: Query<DocumentData>,
): Promise<Row[]> {
  const snapshot = await transaction.get(query);
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ref: doc.ref,
    data: doc.data(),
  }));
}

export async function assertInventoryOperationsEnabled(
  transaction: Transaction,
  db: Firestore,
) {
  const snapshot = await transaction.get(
    db.collection(collections.systemControls).doc("inventory"),
  );
  if (!snapshot.exists) return {};

  const control = snapshot.data() ?? {};
  if (
    control.movements_frozen === true ||
    control.reconciliation_status === "running"
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Movimentações de estoque estão temporariamente bloqueadas para reconciliação.",
      {
        code: "INVENTORY_RECONCILIATION_IN_PROGRESS",
        reconciliation_id: control.reconciliation_id ?? null,
      },
    );
  }
  return control;
}

function exactBalanceQuery(
  db: Firestore,
  customerCode: string,
  skuCode: string,
  locationId: string,
) {
  return db
    .collection(collections.stockBalances)
    .where("customer_code", "==", customerCode)
    .where("sku_code", "==", skuCode)
    .where("location_id", "==", locationId)
    .limit(2);
}

/**
 * O SKU já dado a um código novo que ainda não tem cadastro: o de outra linha
 * desta mesma transação ou o de uma linha de recebimento ainda não concluído
 * (o cadastro do produto novo só nasce na conclusão). Sem isso, o mesmo
 * código ganhava um SKU por linha e por aviso, e a conclusão cadastrava os
 * dois. Só leitura: chamar antes das escritas da transação.
 */
async function pendingNewSkuFor(
  transaction: Transaction,
  db: Firestore,
  customerCode: string,
  clientCode: string,
  assignedHere: Map<string, string>,
  stockId: string,
): Promise<string | undefined> {
  const here = assignedHere.get(clientCode);
  if (here) return here;
  const pending = await readRows(
    transaction,
    db
      .collection(collections.inboundItems)
      .where("customer_code", "==", customerCode)
      .where("client_item_code", "==", clientCode)
      .where("product_registration", "==", "new"),
  );
  const skuCodes = [
    ...new Set(pending.filter(row => stockIdOf(row.data) === stockId).map((row) => normalizedIdentity(row.data.sku_code)).filter(Boolean)),
  ];
  if (skuCodes.length > 1) {
    throw new HttpsError(
      "failed-precondition",
      `Código ${clientCode} está ligado a mais de um SKU (${skuCodes.join(", ")}). Revise o cadastro antes de seguir.`,
    );
  }
  return skuCodes[0];
}

/**
 * O SKU arquivado deste código do cliente, quando todo o cadastro dele é
 * arquivado e do próprio cliente: o "Excluir" do Estoque › Itens só arquiva,
 * e a busca da chegada avulsa esconde arquivados, então cadastrar o código
 * como novo reativa esse SKU em vez de parar em "já existe no cadastro"
 * (a Contagem faz o mesmo em recordCycleCountTransaction).
 */
async function archivedOwnSkuFor(
  transaction: Transaction,
  db: Firestore,
  customerCode: string,
  clientCode: string,
  stockId: string,
): Promise<string> {
  const rows = await readRows(
    transaction,
    db.collection(collections.skus).where("cod_cliente_key", "==", stockClientCodeKey(customerCode, stockId, clientCode)),
  );
  const archivedOwn =
    rows.length > 0 &&
    rows.every(
      (row) =>
        isArchivedCatalogRecord(row.data) &&
        (text(row.data.customer_code) || LEGACY_CUSTOMER_CODE) === customerCode,
    );
  return archivedOwn ? normalizedIdentity(catalogSkuCode(rows[0]!.data)) : "";
}

export function skuBalancesQuery(
  db: Firestore,
  customerCode: string,
  skuCode: string,
) {
  return db
    .collection(collections.stockBalances)
    .where("customer_code", "==", customerCode)
    .where("sku_code", "==", skuCode);
}

/** Um SKU físico novo pertence a um único estoque; documentos legados são do STORE. */
function assertRowsInStock(rows: Row[], stockId: string) {
  if (rows.some((row) => stockIdOf(row.data) !== stockId)) {
    throw new HttpsError("failed-precondition", "Vínculo de estoque inconsistente para um dos itens da operação.");
  }
}

export function assertSingleBalance(rows: Row[], skuCode: string, locationId: string) {
  if (rows.length === 0) {
    throw new HttpsError(
      "failed-precondition",
      `Saldo não encontrado para SKU ${skuCode} no local ${locationId}.`,
    );
  }
  if (rows.length > 1) {
    throw new HttpsError(
      "failed-precondition",
      `Mais de um saldo existe para SKU ${skuCode} no local ${locationId}.`,
    );
  }
  return rows[0];
}

function balanceKey(customerCode: string, skuCode: string, locationId: string) {
  return `${customerCode}\u0000${skuCode}\u0000${locationId}`;
}

export function clientScopedInventoryId(customerCode: string, skuCode: string) {
  return safeDocId(`cinv_${customerCode}__${skuCode}`);
}

/** O que a transação grava num saldo do SKU; null quando apaga o saldo. */
export type BalanceWrite = {
  ref: DocumentReference<DocumentData>;
  data: Record<string, unknown> | null;
};

/**
 * Os saldos do SKU como ficam depois da transação: os lidos na fase de
 * leitura, com o que ela grava por cima. O portal tira deles o disponível e
 * o em recebimento (clientSplit), então quem grava a projeção precisa ter lido
 * todos os saldos do SKU antes da primeira escrita.
 */
export function balancesAfter(rows: Row[], writes: BalanceWrite[]): Row[] {
  const byPath = new Map(rows.map((row) => [row.ref.path, row]));
  for (const write of writes) {
    if (write.data === null) {
      byPath.delete(write.ref.path);
      continue;
    }
    const current = byPath.get(write.ref.path);
    byPath.set(write.ref.path, {
      id: write.ref.id,
      ref: write.ref,
      data: { ...(current?.data ?? {}), ...write.data },
    });
  }
  return [...byPath.values()];
}

/**
 * O livre do cliente no SKU (recebimento com caixas, decisão 10 e parte 7):
 * o das prateleiras é o disponível do portal, e o do RECEBIMENTO, o em
 * recebimento; a EXPEDICAO só conta no total.
 */
type ClientSplit = { qty_available: number; qty_receiving: number };

export function clientSplit(rows: Row[]): ClientSplit {
  return livreParaOCliente(rows.map((row) => row.data));
}

/**
 * Os saldos de onde o pedido do cliente reserva o item: só os de prateleira
 * (decisão 10), e só o do local pedido, quando o item traz um. O local pedido
 * numa área de passagem é recusado.
 */
function orderableBalanceRows(rows: Row[], requestedLocation: string): Row[] {
  const problem = problemaDoLocalDoPedido(requestedLocation);
  if (problem) throw new HttpsError("failed-precondition", problem);
  return rows.filter(
    (row) =>
      areaDePassagem(row.data.location_id) === null &&
      (!requestedLocation || text(row.data.location_id) === requestedLocation),
  );
}

/**
 * As ENTRADAs de cada SKU do pedido por local, para ele sair pela data de
 * guarda mais antiga (docs/plataforma/fifo-por-data.md, parte 4; a conta e a
 * ordem em domain/datas-do-saldo.ts). Lê o razão só dos SKUs que
 * skusQuePrecisamDasDatas aponta, aqueles em que a ordem pode mudar. A
 * consulta tem só igualdades (sem índice composto) e corre na fase de leitura
 * da transação. A ENTRADA da contagem de abertura vale o dia em que a sessão
 * do cliente começou. SKU sem leitura segue a ordem de location_id.
 */
async function ledgerEntriesForOrder(
  transaction: Transaction,
  db: Firestore,
  customerCode: string,
  balanceRowsBySku: Map<string, Row[]>,
  items: OperationalRequestItem[],
) {
  const entriesBySku = new Map<string, Map<string, Entrada[]>>();
  const sessionRef = db
    .collection(collections.openingInventorySessions)
    .doc(openingInventorySessionDocumentId(text(customerCode)));
  let openingSession: Promise<DocumentData | undefined> | undefined;
  const balancesBySku = new Map(
    [...balanceRowsBySku].map(
      ([skuCode, rows]) => [skuCode, rows.map((row) => row.data)] as const,
    ),
  );
  for (const skuCode of skusQuePrecisamDasDatas(items, balancesBySku)) {
    const entries = await readRows(
      transaction,
      db
        .collection(collections.movements)
        .where("customer_code", "==", customerCode)
        .where("sku_code", "==", skuCode)
        .where("tipo_mov", "==", "ENTRADA"),
    );
    // A contagem de abertura e a recontagem numa caixa da abertura valem o dia da sessão.
    const session = precisaDaAbertura(entries.map((row) => row.data))
      ? await (openingSession ??= transaction
          .get(sessionRef)
          .then((snapshot) => snapshot.data()))
      : undefined;
    entriesBySku.set(
      skuCode,
      entradasDoRazao(
        entries.map((row) => row.data),
        { id: sessionRef.id, started_at: session?.started_at },
      ),
    );
  }
  return entriesBySku;
}

/**
 * Os locais candidatos de um item na ordem da data livre mais antiga; no
 * empate, location_id. O que o próprio pedido já pegou num local sai das
 * datas mais antigas dele, como a reserva. Sem as entradas, a ordem de antes.
 */
function byOldestFreeDate(
  rows: Row[],
  entries: Map<string, Entrada[]> | undefined,
  alreadyAllocated: (locationId: string) => number,
): Row[] {
  if (!entries) return rows;
  const freeDates = datasLivresPorLocal(
    rows.map((row) => ({
      location_id: row.data.location_id,
      qty_on_hand: row.data.qty_on_hand,
      qty_reserved:
        number(row.data.qty_reserved) +
        alreadyAllocated(text(row.data.location_id)),
    })),
    entries,
  );
  return ordenarCandidatos(rows, freeDates, (row) => row.data.location_id);
}

/** A reserva que a transação grava em cada saldo, só nos do SKU (rows). */
function reservationWrites(
  rows: Row[],
  entries: Array<{ row: Row; reservedAfter: number }>,
): BalanceWrite[] {
  const paths = new Set(rows.map((row) => row.ref.path));
  return entries
    .filter((entry) => paths.has(entry.row.ref.path))
    .map((entry) => ({
      ref: entry.row.ref,
      data: { qty_reserved: entry.reservedAfter },
    }));
}

function clientTimelineEntry(
  status: string,
  label: string,
  actor: OperationalActor,
  occurredAt = new Date().toISOString(),
) {
  return {
    status,
    label,
    occurred_at: occurredAt,
    actor_name: actor.name ?? actor.email ?? "Dutelog",
  };
}

export function updateClientInventory(
  transaction: Transaction,
  db: Firestore,
  input: {
    customerCode: string;
    stockId?: string;
    skuCode: string;
    clientItemCode?: string;
    productName?: string;
    category?: string;
    barcode?: string;
    brand?: string;
    size?: string;
    color?: string;
    photoUrls?: string[];
    unitCost?: number;
    onHandDelta?: number;
    reservedDelta?: number;
    /** Dos saldos do SKU depois da escrita (clientSplit). */
    split: ClientSplit;
  },
) {
  const onHandDelta = number(input.onHandDelta);
  const reservedDelta = number(input.reservedDelta);
  const unitCost = number(input.unitCost);
  const ref = db
    .collection(collections.clientInventory)
    .doc(clientScopedInventoryId(input.customerCode, input.skuCode));
  rememberCatalogPrice(transaction, db, {
    stockId: input.stockId,
    customerCode: input.customerCode,
    skuCode: input.skuCode,
    itemCode: input.clientItemCode,
    unitCost,
    totalDelta: onHandDelta && unitCost ? onHandDelta * unitCost : undefined,
  });
  transaction.set(
    ref,
    compact({
      id: ref.id,
      customer_code: input.customerCode,
      stock_id: input.stockId,
      sku_code: input.skuCode,
      client_item_code: input.clientItemCode,
      product_name: input.productName ?? input.skuCode,
      category: input.category,
      barcode: input.barcode,
      brand: input.brand,
      size: input.size,
      color: input.color,
      photo_urls: input.photoUrls?.length ? input.photoUrls : undefined,
      primary_photo_url: input.photoUrls?.[0],
      qty_on_hand: onHandDelta ? FieldValue.increment(onHandDelta) : undefined,
      qty_reserved: reservedDelta
        ? FieldValue.increment(reservedDelta)
        : undefined,
      // O disponível e o em recebimento saem dos saldos, não de incremento:
      // um saldo que muda de lugar muda o disponível sem mudar o total.
      qty_available: input.split.qty_available,
      qty_receiving: input.split.qty_receiving,
      status: "active",
      source: "operational_projection",
      published_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
      ...publishedMoneyDeletes(),
    }),
    { merge: true },
  );
}

function setClientInventorySnapshot(
  transaction: Transaction,
  db: Firestore,
  input: {
    customerCode: string;
    stockId?: string;
    skuCode: string;
    clientItemCode?: string;
    productName?: string;
    category?: string;
    barcode?: string;
    brand?: string;
    size?: string;
    color?: string;
    photoUrls?: string[];
    unitCost?: number;
    qtyOnHand: number;
    qtyReserved: number;
    /** Dos saldos do SKU depois da escrita (clientSplit). */
    split: ClientSplit;
  },
) {
  const ref = db
    .collection(collections.clientInventory)
    .doc(clientScopedInventoryId(input.customerCode, input.skuCode));
  const unitCost = number(input.unitCost);
  // Sem o custo (o pedido do portal não leva, e o saldo não guarda), o valor
  // gravado fica como está: qty × 0 zerava o valor da mercadoria do SKU.
  rememberCatalogPrice(transaction, db, {
    stockId: input.stockId,
    customerCode: input.customerCode,
    skuCode: input.skuCode,
    itemCode: input.clientItemCode,
    unitCost,
    totalCost: unitCost > 0 ? input.qtyOnHand * unitCost : undefined,
  });
  transaction.set(
    ref,
    compact({
      id: ref.id,
      customer_code: input.customerCode,
      stock_id: input.stockId,
      sku_code: input.skuCode,
      client_item_code: input.clientItemCode,
      product_name: input.productName ?? input.skuCode,
      category: input.category,
      barcode: input.barcode,
      brand: input.brand,
      size: input.size,
      color: input.color,
      photo_urls: input.photoUrls?.length ? input.photoUrls : undefined,
      primary_photo_url: input.photoUrls?.[0],
      qty_on_hand: input.qtyOnHand,
      qty_reserved: input.qtyReserved,
      qty_available: input.split.qty_available,
      qty_receiving: input.split.qty_receiving,
      status: input.qtyOnHand > 0 ? "active" : "empty",
      source: "operational_projection",
      published_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
      ...publishedMoneyDeletes(),
    }),
    { merge: true },
  );
}

/**
 * Só o disponível e o em recebimento da projeção, quando o saldo muda de
 * lugar sem mudar o total (a guarda): o total, a reserva e o valor da
 * mercadoria ficam como estão. A projeção que não existe não é criada aqui.
 */
export function setClientInventorySplit(
  transaction: Transaction,
  projection: DocumentSnapshot<DocumentData>,
  split: ClientSplit,
) {
  if (!projection.exists) return;
  transaction.update(projection.ref, {
    qty_available: split.qty_available,
    qty_receiving: split.qty_receiving,
    updated_at: FieldValue.serverTimestamp(),
  });
}

/**
 * Refaz só o disponível e o em recebimento de uma projeção do portal pelos
 * saldos do SKU (recebimento com caixas, parte 7c): a projeção que não teve
 * escrita nova desde a parte 7 ainda tem o disponível de antes, que contava
 * todos os locais. O total, a reserva e o valor da mercadoria ficam como
 * estão; a projeção que não existe não é criada. Respeita o congelamento do
 * estoque, como toda escrita de estoque.
 */
export async function refreshClientInventorySplitTransaction(
  db: Firestore,
  projectionId: string,
): Promise<"changed" | "same" | "missing"> {
  const ref = db.collection(collections.clientInventory).doc(projectionId);
  return db.runTransaction(async (transaction) => {
    await assertInventoryOperationsEnabled(transaction, db);
    const projection = await transaction.get(ref);
    if (!projection.exists) return "missing";
    const data = projection.data() ?? {};
    const customerCode = text(data.customer_code);
    const skuCode = text(data.sku_code);
    if (!customerCode || !skuCode) return "same";
    await assertLegacyStockWritable(transaction, db, customerCode);
    const rows = await readRows(
      transaction,
      skuBalancesQuery(db, customerCode, skuCode),
    );
    const split = clientSplit(rows);
    if (
      data.qty_available === split.qty_available &&
      data.qty_receiving === split.qty_receiving
    ) {
      return "same";
    }
    transaction.update(ref, {
      qty_available: split.qty_available,
      qty_receiving: split.qty_receiving,
      updated_at: FieldValue.serverTimestamp(),
    });
    return "changed";
  });
}

function catalogPhotos(...rows: (DocumentData | undefined)[]): string[] {
  const urls = rows.flatMap(row => row
    ? [text(row.primary_photo_url), ...stringList(row.photo_urls), text(row.photo_url || row.image_url)].filter(Boolean)
    : []);
  return [...new Set(urls)];
}

export type CatalogAggregateTarget = {
  photoUrls?: string[];
  photoPaths?: string[];
  productRef?: DocumentReference<DocumentData>;
  skuRef?: DocumentReference<DocumentData>;
};

/**
 * Localiza os documentos de catálogo (products/skus) cujos agregados de
 * estoque (estoque_atual, estoque_disponivel, estoque_reservado, estoque_btg,
 * custo_total) devem acompanhar o ledger. Precisa rodar na fase de leitura da
 * transação (antes de qualquer write). Docs inexistentes são ignorados — os
 * agregados só são mantidos para itens já cadastrados.
 */
export async function resolveCatalogAggregateTargets(
  transaction: Transaction,
  db: Firestore,
  skuCode: string,
  clientItemCode?: string,
  scope?: { customerCode: string; stockId: string },
): Promise<CatalogAggregateTarget> {
  const normalizedSku = normalizedIdentity(skuCode);
  if (!normalizedSku) return {};
  const rawSku = text(skuCode);
  const skus = db.collection(collections.skus);
  const [directSku, ...matches] = await Promise.all([
    transaction.get(skus.doc(safeDocId(normalizedSku))),
    ...([["sku_code_key", normalizedSku], ["cod_btg", rawSku], ["sku_code", rawSku]] as const).map(
      ([field, value]) => transaction.get(skus.where(field, "==", value).limit(2)),
    ),
  ] as const);
  const sku = directSku.exists ? directSku : matches.flatMap((match) => match.docs)[0];
  const skuData = sku?.data();
  const checkScope = (record: DocumentData | undefined) => {
    if (!scope || !record) return;
    assertCatalogOwnedBy(scope.customerCode, [record], `O SKU ${skuCode}`);
    assertCatalogStock(scope.stockId, [record]);
  };
  checkScope(skuData);
  // O código físico identifica o SKU; usa o código externo cadastrado para
  // atualizar o produto certo, mesmo se o cliente mandou uma descrição antiga.
  const clientCode = normalizedIdentity(skuData?.cod_cliente || clientItemCode);
  const targets = (productRef?: DocumentReference, product?: DocumentData) => ({
    skuRef: sku?.ref, productRef, photoUrls: catalogPhotos(skuData, product),
    photoPaths: [...new Set([...stringList(skuData?.photo_storage_paths), ...stringList(product?.photo_storage_paths)])],
  });
  if (!clientCode) return targets();
  const customerCode = scope?.customerCode ?? (text(skuData?.customer_code) || LEGACY_CUSTOMER_CODE);
  const stockId = scope?.stockId ?? stockIdOf(skuData ?? {});
  const products = db.collection(collections.products);
  const direct = await transaction.get(products.doc(stockProductId(customerCode, stockId, clientCode)));
  checkScope(direct.data());
  if (direct.exists || stockId !== DEFAULT_STOCK_ID) return targets(direct.exists ? direct.ref : undefined, direct.data());
  // Produtos importados do STORE podem ter ID gerado e apenas o código cru.
  const legacy = await Promise.all([
    readRows(transaction, products.where("cod_cliente_key", "==", clientCode)),
    readRows(transaction, products.where("cod_cliente", "==", text(skuData?.cod_cliente || clientItemCode))),
  ]);
  const product = legacy.flat().find((row) => stockIdOf(row.data) === DEFAULT_STOCK_ID);
  checkScope(product?.data);
  return targets(product?.ref, product?.data);
}

/**
 * Aplica deltas de estoque nos agregados de catálogo dentro da mesma
 * transação que mutou o ledger, mantendo skus.estoque_atual/estoque_reservado/
 * estoque_disponivel/custo_total e products.estoque_btg/custo_total coerentes
 * com stock_balances.
 */
export function applyCatalogStockAggregates(
  transaction: Transaction,
  target: CatalogAggregateTarget,
  delta: { onHand?: number; reserved?: number; cost?: number },
) {
  const onHand = number(delta.onHand);
  const reserved = number(delta.reserved);
  const cost = number(delta.cost);
  if (!onHand && !reserved && !cost) return;
  if (target.skuRef) {
    transaction.update(
      target.skuRef,
      compact({
        estoque_atual: onHand ? FieldValue.increment(onHand) : undefined,
        estoque_reservado: reserved ? FieldValue.increment(reserved) : undefined,
        estoque_disponivel:
          onHand - reserved
            ? FieldValue.increment(onHand - reserved)
            : undefined,
        custo_total: FieldValue.delete(),
        preco_unit: FieldValue.delete(),
        unit_cost: FieldValue.delete(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
  }
  if (target.productRef) {
    transaction.update(
      target.productRef,
      compact({
        estoque_btg: onHand ? FieldValue.increment(onHand) : undefined,
        custo_total: FieldValue.delete(),
        preco_unit: FieldValue.delete(),
        unit_cost: FieldValue.delete(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
  }

  // Keep the dashboard rollup in sync with ledger deltas (Admin SDK path).
  const aggregateDb = target.skuRef?.firestore ?? target.productRef?.firestore;
  if (aggregateDb && (onHand || cost)) {
    transaction.set(
      aggregateDb.collection(collections.opsAggregates).doc("dashboard"),
      compact({
        id: "dashboard",
        total_pecas: onHand ? FieldValue.increment(onHand) : undefined,
        custo_total: FieldValue.delete(),
        updated_at: FieldValue.serverTimestamp(),
      }),
      { merge: true },
    );
  }
}

function updateClientTracking(
  transaction: Transaction,
  db: Firestore,
  orderId: string,
  data: Record<string, unknown>,
) {
  transaction.set(
    db.collection(collections.clientOrderTracking).doc(orderId),
    compact({
      id: orderId,
      ...data,
      published_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    }),
    { merge: true },
  );
}

export function createMovement(
  transaction: Transaction,
  db: Firestore,
  id: string,
  input: {
    type: "ENTRADA" | "SAIDA";
    quantity: number;
    customerCode: string;
    stockId?: string;
    skuCode: string;
    clientItemCode?: string;
    productName?: string;
    locationId: string;
    beforeQty: number;
    afterQty: number;
    source: string;
    occurredAt: string;
    entity: Record<string, unknown>;
  },
  actor: OperationalActor,
) {
  const sign = input.type === "ENTRADA" ? 1 : -1;
  transaction.create(
    db.collection(collections.movements).doc(id),
    compact({
      id,
      data: input.occurredAt,
      occurred_at: input.occurredAt,
      type:
        input.type === "ENTRADA" ? "inventory.received" : "inventory.shipped",
      tipo_mov: input.type,
      sign,
      sinal: sign,
      quantity: input.quantity,
      qtde: input.quantity,
      customer_code: input.customerCode,
      stock_id: input.stockId,
      cod_cliente: input.customerCode,
      sku_code: input.skuCode,
      cod_sku: input.skuCode,
      client_item_code: input.clientItemCode,
      product_name: input.productName,
      produto: input.productName ?? input.skuCode,
      location_id: input.locationId,
      qty_before: input.beforeQty,
      estoque_anterior: input.beforeQty,
      qty_after: input.afterQty,
      estoque_resultante: input.afterQty,
      saldo_delta: sign * input.quantity,
      source: input.source,
      actor: actorPayload(actor),
      ...input.entity,
      created_at: FieldValue.serverTimestamp(),
    }),
  );
}

export async function createInventoryMovementTransaction(
  db: Firestore,
  input: CreateInventoryMovementInput,
  actor: OperationalActor,
) {
  if (input.type !== "ENTRADA" && input.type !== "SAIDA") {
    throw new HttpsError(
      "invalid-argument",
      "Tipo de movimentação inválido. Use ENTRADA ou SAIDA.",
    );
  }
  const quantity = requiredPositive(input.quantity, "Quantidade");
  const customerCode = text(input.customer_code);
  const skuCode = normalizedIdentity(input.sku_code);
  const locationId = text(input.location_id);
  const reason = text(input.reason);
  if (!customerCode || !skuCode || !locationId || !reason) {
    throw new HttpsError(
      "invalid-argument",
      "Cliente, SKU, local e motivo são obrigatórios.",
    );
  }

  const occurredAt = input.occurred_at ?? new Date().toISOString();
  const operationId = `op_inventory_${digest({
    customer: customerCode,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);
    const stock = await readCustomerStock(transaction, db, customerCode, input.stock_id);

    const balanceRows = await readRows(
      transaction,
      exactBalanceQuery(db, customerCode, skuCode, locationId),
    );
    if (balanceRows.length > 1) {
      throw new HttpsError(
        "failed-precondition",
        `Mais de um saldo existe para SKU ${skuCode} no local ${locationId}.`,
      );
    }
    // Os outros locais do SKU: o portal conta o disponível de todos eles.
    const skuRows = await readRows(
      transaction,
      skuBalancesQuery(db, customerCode, skuCode),
    );

    assertRowsInStock(skuRows, stock.stock_id);
    const balanceRow = balanceRows[0];
    const beforeOnHand = number(balanceRow?.data.qty_on_hand);
    const beforeReserved = number(balanceRow?.data.qty_reserved);
    const available = beforeOnHand - beforeReserved;
    if (input.type === "SAIDA" && available < quantity) {
      throw new HttpsError(
        "failed-precondition",
        `Saldo disponível insuficiente para ${skuCode}: ${available}.`,
      );
    }

    const sourceArea = areaDePassagem(locationId);
    if (input.type === "SAIDA" && stock.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled() && sourceArea !== "RECEBIMENTO") {
      await checkPermanentAvailability(transaction, db, customerCode, skuCode, quantity, skuRows, sourceArea === "EXPEDICAO" ? quantity : 0);
    }

    const catalogTargets = await resolveCatalogAggregateTargets(
      transaction,
      db,
      skuCode,
      text(input.client_item_code) ||
        text(balanceRow?.data.client_item_code) ||
        undefined,
      {customerCode, stockId: stock.stock_id},
    );
    // A movimentação é de um item do cadastro do cliente: o SKU não se
    // digita (nasce no Receber ou na Contagem) e o saldo de um cliente não
    // soma no cadastro de outro.
    if (!catalogTargets.skuRef && !catalogTargets.productRef) {
      throw new HttpsError(
        "failed-precondition",
        `O SKU ${skuCode} não está no cadastro. Produto novo nasce no Receber ou na Contagem.`,
      );
    }
    const [catalogSku, catalogProduct] = await Promise.all([
      catalogTargets.skuRef ? transaction.get(catalogTargets.skuRef) : undefined,
      catalogTargets.productRef
        ? transaction.get(catalogTargets.productRef)
        : undefined,
    ]);
    assertCatalogOwnedBy(
      customerCode,
      [catalogSku?.data(), catalogProduct?.data()],
      `O SKU ${skuCode}`,
    );

    assertCatalogStock(stock.stock_id, [catalogSku?.data(), catalogProduct?.data(), ...skuRows.map(r => r.data)]);
    const delta = input.type === "ENTRADA" ? quantity : -quantity;
    const afterOnHand = beforeOnHand + delta;
    const balanceId =
      balanceRow?.id ??
      safeDocId(`bal_${customerCode}__${skuCode}__${locationId}`);
    const balancePayload = compact({
      stock_id: stock.stock_id,
      stock_name: stock.name,
      id: balanceId,
      customer_code: customerCode,
      sku_code: skuCode,
      client_item_code:
        text(input.client_item_code) ||
        text(balanceRow?.data.client_item_code) ||
        undefined,
      product_name:
        text(input.product_name) ||
        text(balanceRow?.data.product_name) ||
        skuCode,
      location_id: locationId,
      qty_on_hand: afterOnHand,
      qty_reserved: beforeReserved,
      qty_available: afterOnHand - beforeReserved,
      status: afterOnHand > 0 ? "available" : "empty",
      source: "functions_inventory_movement",
      updated_at: FieldValue.serverTimestamp(),
    });

    const balanceRef =
      balanceRow?.ref ?? db.collection(collections.stockBalances).doc(balanceId);
    if (balanceRow) {
      transaction.update(balanceRow.ref, {
        ...balancePayload,
        ...publishedMoneyDeletes(),
      });
    } else {
      if (input.type !== "ENTRADA") {
        throw new HttpsError(
          "failed-precondition",
          `Saldo não encontrado para SKU ${skuCode} no local ${locationId}.`,
        );
      }
      transaction.create(balanceRef, {
        ...balancePayload,
        id: balanceId,
        created_at: FieldValue.serverTimestamp(),
      });
    }

    const ledgerId = movementId(operationId, "manual");
    createMovement(
      transaction,
      db,
      ledgerId,
      {
        type: input.type,
        quantity,
        customerCode,
        stockId: stock.stock_id,
        skuCode,
        clientItemCode: text(input.client_item_code) || undefined,
        productName: text(input.product_name) || undefined,
        locationId,
        beforeQty: beforeOnHand,
        afterQty: afterOnHand,
        source: "functions_manual_inventory",
        occurredAt,
        entity: {
          reason,
          reference: text(input.reference) || undefined,
          operational_operation_id: operationId,
        },
      },
      actor,
    );

    updateClientInventory(transaction, db, {
      stockId: stock.stock_id,
      customerCode,
      skuCode,
      clientItemCode: text(input.client_item_code) || undefined,
      productName: text(input.product_name) || undefined,
      unitCost: number(input.unit_cost || balanceRow?.data.unit_cost),
      onHandDelta: delta,
      split: clientSplit(
        balancesAfter(skuRows, [{ ref: balanceRef, data: balancePayload }]),
      ),
    });
    applyCatalogStockAggregates(transaction, catalogTargets, {
      onHand: delta,
      cost: delta * number(input.unit_cost || balanceRow?.data.unit_cost),
    });

    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "inventory_moved"),
      {
        type:
          input.type === "ENTRADA" ? "inventory.received" : "inventory.shipped",
        title:
          input.type === "ENTRADA"
            ? "Entrada manual de estoque"
            : "Saída manual de estoque",
        description: `${quantity} unidade(s) de ${skuCode}. ${reason}`,
        severity: "attention",
        entity_type: "movimentacao",
        entity_id: ledgerId,
        customer_code: customerCode,
        payload: {
          movement_id: ledgerId,
          sku_code: skuCode,
          location_id: locationId,
          quantity,
          before_qty: beforeOnHand,
          after_qty: afterOnHand,
          reason,
          reference: text(input.reference) || undefined,
        },
      },
      actor,
    );

    const result = compact({
      ok: true,
      id: ledgerId,
      movement_id: ledgerId,
      stock_balance_id: balanceId,
      qty_before: beforeOnHand,
      qty_after: afterOnHand,
      events: [event],
    });
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "inventory.movement",
      ledgerId,
      actor,
      result,
    );
    return result;
  });
}

export function openingInventorySessionDocumentId(customerCode: string) {
  return safeDocId(`opening_${customerCode}`);
}

/** O portal lê este documento para travar o envio do pedido durante a abertura. */
function publishOutboundBlock(
  transaction: Transaction,
  db: Firestore,
  customerCode: string,
  blocked: boolean,
) {
  const code = text(customerCode);
  if (!code || code.includes("/")) return;
  transaction.set(
    db.collection("client_portal_status").doc(code),
    {
      customer_code: code,
      outbound_blocked: blocked,
      updated_at: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

export async function createOpeningInventorySessionTransaction(
  db: Firestore,
  input: CreateOpeningInventorySessionInput,
  actor: OperationalActor,
) {
  const customerCode = text(input.customer_code);
  if (!customerCode) {
    throw new HttpsError("invalid-argument", "Cliente é obrigatório.");
  }

  const sessionId = openingInventorySessionDocumentId(customerCode);
  const operationId = `op_opening_inventory_start_${digest({
    customer: customerCode,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const sessionRef = db
    .collection(collections.openingInventorySessions)
    .doc(sessionId);

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const [operationSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(sessionRef),
    ]);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);

    if (sessionSnapshot.exists) {
      const session = asRecord(sessionSnapshot.data());
      if (text(session.status) === "completed") {
        throw new HttpsError(
          "failed-precondition",
          "O inventário de abertura deste cliente já foi concluído.",
        );
      }
      const result = {
        ok: true,
        id: sessionId,
        session_id: sessionId,
        status: "open",
        line_count: number(session.line_count),
        unit_count: number(session.unit_count),
        total_cost: number(session.total_cost),
        resumed: true,
        events: [],
      };
      createOperationReceipt(
        transaction,
        operationRef,
        inputHash,
        "inventory.opening.start",
        sessionId,
        actor,
        result,
      );
      return result;
    }

    const occurredAt = new Date().toISOString();
    transaction.create(
      sessionRef,
      compact({
        id: sessionId,
        customer_code: customerCode,
        status: "open",
        reference: text(input.reference) || undefined,
        notes: text(input.notes) || undefined,
        line_count: 0,
        unit_count: 0,
        total_cost: 0,
        source: "functions_opening_inventory",
        actor: actorPayload(actor),
        started_at: occurredAt,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
    // system_controls/inventory é a abertura do cliente legado (a BTG):
    // a contagem de outro cliente trava só os pedidos dele, pela sessão.
    if (openingUsesGlobalControl(customerCode)) {
      transaction.set(
        db.collection(collections.systemControls).doc("inventory"),
        {
          stock_initialized: false,
          opening_inventory_required: true,
          opening_inventory_session_id: sessionId,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    publishOutboundBlock(transaction, db, customerCode, true);

    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "opening_inventory_started"),
      {
        type: "inventory.opening_started",
        title: "Inventário de abertura iniciado",
        description: `Contagem inicial de ${customerCode} aberta pela operação.`,
        severity: "info",
        entity_type: "opening_inventory_session",
        entity_id: sessionId,
        customer_code: customerCode,
        payload: {
          reference: text(input.reference) || undefined,
        },
      },
      actor,
    );
    const result = {
      ok: true,
      id: sessionId,
      session_id: sessionId,
      status: "open",
      line_count: 0,
      unit_count: 0,
      total_cost: 0,
      resumed: false,
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "inventory.opening.start",
      sessionId,
      actor,
      result,
    );
    return result;
  });
}

export async function completeOpeningInventorySessionTransaction(
  db: Firestore,
  input: CompleteOpeningInventorySessionInput,
  actor: OperationalActor,
) {
  const customerCode = text(input.customer_code);
  const sessionId = safeDocId(input.session_id);
  if (!customerCode || !sessionId) {
    throw new HttpsError(
      "invalid-argument",
      "Cliente e sessão de inventário são obrigatórios.",
    );
  }
  if (sessionId !== openingInventorySessionDocumentId(customerCode)) {
    throw new HttpsError(
      "permission-denied",
      "A sessão não pertence ao cliente informado.",
    );
  }

  const operationId = `op_opening_inventory_complete_${digest({
    customer: customerCode,
    session: sessionId,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const sessionRef = db
    .collection(collections.openingInventorySessions)
    .doc(sessionId);

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const [operationSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(sessionRef),
    ]);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;
    await assertInventoryOperationsEnabled(transaction, db);

    if (!sessionSnapshot.exists) {
      throw new HttpsError(
        "not-found",
        "Inventário de abertura não iniciado.",
      );
    }
    const session = asRecord(sessionSnapshot.data());
    const status = text(session.status);
    if (status === "completed") {
      throw new HttpsError(
        "failed-precondition",
        "O inventário de abertura já foi concluído.",
      );
    }
    // A leitura participa da mesma transação da conclusão. A criação de caixa
    // também atualiza a sessão, impedindo uma caixa nova entre a checagem e o commit.
    const pendingBoxes = await transaction.get(
      db.collection("warehouse_boxes")
        .where("customer_code", "==", customerCode)
        .where("origin.session_id", "==", sessionId),
    );
    const pendingBox = pendingBoxes.docs.find((box) =>
      ["counting", "reviewed", "committing"].includes(text(box.get("status"))),
    );
    if (pendingBox) {
      throw new HttpsError(
        "failed-precondition",
        `Finalize a conferência e a guarda da caixa ${pendingBox.id} antes de concluir o inventário. Caixas vazias podem ser removidas.`,
      );
    }
    if (number(session.line_count) < 1) {
      throw new HttpsError(
        "failed-precondition",
        "Registre ao menos um produto antes de concluir o inventário de abertura.",
      );
    }

    const occurredAt = new Date().toISOString();
    transaction.update(
      sessionRef,
      compact({
        status: "completed",
        completion_notes: text(input.notes) || undefined,
        completed_by: actorPayload(actor),
        completed_at: occurredAt,
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
    if (openingUsesGlobalControl(customerCode)) {
      transaction.set(
        db.collection(collections.systemControls).doc("inventory"),
        {
          stock_initialized: true,
          opening_inventory_required: false,
          opening_inventory_session_id: sessionId,
          opening_inventory_completed_at: occurredAt,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    publishOutboundBlock(transaction, db, customerCode, false);
    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "opening_inventory_completed"),
      {
        type: "inventory.opening_completed",
        title: "Inventário de abertura concluído",
        description: `${number(session.line_count)} produto(s) e ${number(
          session.unit_count,
        )} unidade(s) publicados no estoque.`,
        severity: "info",
        entity_type: "opening_inventory_session",
        entity_id: sessionId,
        customer_code: customerCode,
        payload: {
          line_count: number(session.line_count),
          unit_count: number(session.unit_count),
          total_cost: number(session.total_cost),
        },
      },
      actor,
    );
    const result = {
      ok: true,
      id: sessionId,
      session_id: sessionId,
      status: "completed",
      line_count: number(session.line_count),
      unit_count: number(session.unit_count),
      total_cost: number(session.total_cost),
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "inventory.opening.complete",
      sessionId,
      actor,
      result,
    );
    return result;
  });
}

/** Quem conta uma área de passagem (RECEBIMENTO, EXPEDICAO) na contagem cíclica. */
const CYCLE_COUNT_AREA_ROLES: readonly string[] = ["owner", "admin"];

export async function recordCycleCountTransaction(
  db: Firestore,
  input: RecordCycleCountInput,
  actor: OperationalActor,
  internal?: { conference_commit_id: string; conference_line_id: string; conference_version: number },
) {
  const mode = input.mode === "opening" ? "opening" : "cycle";
  const customerCode = text(input.customer_code);
  if (mode === "opening" && stockIdOf(input) !== DEFAULT_STOCK_ID) {
    throw new HttpsError("failed-precondition", "O inventário de abertura pertence ao estoque original do cliente.");
  }
  // Produto novo na abertura: o SKU é gerado na sigla do cliente dentro da
  // transação (domain/catalog-codes.ts); o que vier digitado é ignorado.
  const generatesSku =
    mode === "opening" && text(input.product_registration) === "new";
  const requestedSku = generatesSku ? "" : normalizedIdentity(input.sku_code);
  // A contagem cíclica fala da prateleira pela etiqueta: o endereço vale em
  // maiúsculas, e a área de passagem, pelo nome dela em qualquer grafia
  // (diagnóstico da Contagem cíclica, F08). A abertura grava como veio.
  const locationTyped = text(input.location_id);
  const countedArea = mode === "cycle" ? areaDePassagem(locationTyped) : null;
  const locationId =
    mode === "cycle" ? countedArea ?? locationTyped.toUpperCase() : locationTyped;
  const reason = text(input.reason);
  const countedQty = number(input.counted_qty);
  const boxCode = mode === "opening" ? text(input.box_code).toUpperCase() : "";
  if (boxCode && !/^[A-Z0-9-]{1,20}$/.test(boxCode)) {
    throw new HttpsError("invalid-argument", "Código de caixa inválido.");
  }
  if (!customerCode || (!requestedSku && !generatesSku) || !locationId || !reason) {
    throw new HttpsError(
      "invalid-argument",
      "Cliente, SKU, local e motivo da contagem são obrigatórios.",
    );
  }
  if (countedQty < 0) {
    throw new HttpsError(
      "invalid-argument",
      "A contagem física não pode ser negativa.",
    );
  }
  // A contagem cíclica é de unidades inteiras e tem teto (diagnóstico da
  // Contagem cíclica, F11); a abertura não muda aqui.
  const problemaDaQuantidade = problemaDaQuantidadeContada(mode, countedQty);
  if (problemaDaQuantidade) {
    throw new HttpsError("invalid-argument", problemaDaQuantidade);
  }
  // O RECEBIMENTO e a EXPEDICAO não são prateleira: o que está neles tem guarda
  // a caminho e muda o "Em recebimento" do portal. Só a administração conta ali.
  if (countedArea && !CYCLE_COUNT_AREA_ROLES.includes(actor.role)) {
    throw new HttpsError(
      "permission-denied",
      `O local ${countedArea} é área de passagem, não prateleira: só a administração (owner ou admin) conta nele. Conte a prateleira onde o item está ou peça à administração.`,
    );
  }

  const sessionId =
    mode === "opening" ? safeDocId(text(input.session_id)) : undefined;
  if (
    mode === "opening" &&
    (!sessionId || sessionId !== openingInventorySessionDocumentId(customerCode))
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Inicie o inventário de abertura deste cliente antes de registrar a contagem.",
    );
  }

  // A hora da contagem cíclica é a do servidor, como em recordOperationalEvent
  // (diagnóstico da Contagem cíclica, F12): o relógio do aparelho não entra no
  // movimento, no registro nem no saldo. A abertura segue com a hora digitada.
  const occurredAt =
    mode === "cycle" ? new Date().toISOString() : input.occurred_at ?? new Date().toISOString();
  const operationId = `op_${mode === "opening" ? "opening_inventory" : "cycle_count"}_${digest({
    customer: customerCode,
    // Produto novo ainda não tem SKU: o código do cliente distingue a operação.
    sku: requestedSku || `novo:${normalizedIdentity(input.client_item_code)}`,
    location: locationId,
    session: sessionId,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    // O checkpoint faz parte da transação do estoque. Duas retomadas não
    // podem liberar edição de uma linha que a outra já confirmou.
    const conferenceLineRef = internal
      ? db.collection("opening_inventory_draft_lines").doc(safeDocId(internal.conference_line_id))
      : undefined;
    if (internal && conferenceLineRef) {
      const draft = await transaction.get(conferenceLineRef);
      if (mode !== "opening" || !draft.exists ||
          draft.get("status") !== "processing" ||
          number(draft.get("version")) !== internal.conference_version ||
          text(draft.get("box_code")) !== boxCode ||
          text(draft.get("customer_code")) !== customerCode ||
          text(draft.get("session_id")) !== sessionId ||
          digest(draft.get("prepared_input"), 64) !== inputHash) {
        throw new HttpsError("aborted", "A linha da conferência mudou. Atualize antes de retomar a guarda.");
      }
    }

    await assertInventoryOperationsEnabled(transaction, db);

    // A prateleira contada existe no mapa do armazém (Estoque › Posições). A
    // área de passagem não é posição cadastrada e já passou pelo papel.
    if (mode === "cycle" && !countedArea) {
      const position = await transaction.get(
        db.collection(WAREHOUSE_POSITIONS_COLLECTION).doc(locationId),
      );
      if (!position.exists) {
        throw new HttpsError(
          "not-found",
          `A posição ${locationTyped} não está cadastrada no mapa do armazém. Confira o código na etiqueta da prateleira (a rua e o número, como B-10) ou cadastre a posição em Estoque › Posições.`,
        );
      }
    }

    // Leituras do SKU gerado (sigla, contador, código livre) e da
    // duplicidade por código de barras, antes de qualquer escrita. Recontar
    // como novo um cadastro arquivado do mesmo cliente reativa o SKU dele:
    // o histórico continua no mesmo código, sem gerar outro.
    let skuAllocator: SkuAllocator | undefined;
    let skuCode = requestedSku;
    if (generatesSku) {
      const clientKey = stockClientCodeKey(customerCode, DEFAULT_STOCK_ID, text(input.client_item_code));
      const sameClientCode = clientKey
        ? await readRows(
            transaction,
            db.collection(collections.skus).where("cod_cliente_key", "==", clientKey),
          )
        : [];
      const archivedOwn =
        sameClientCode.length > 0 &&
        sameClientCode.every(
          (row) =>
            (row.data.archived === true || text(row.data.status) === "archived") &&
            (text(row.data.customer_code) || LEGACY_CUSTOMER_CODE) === customerCode,
        );
      const reactivated = archivedOwn
        ? normalizedIdentity(
            sameClientCode[0]!.data.cod_btg ||
              sameClientCode[0]!.data.sku_code ||
              sameClientCode[0]!.data.cod_sku,
          )
        : "";
      if (reactivated) {
        skuCode = reactivated;
      } else {
        skuAllocator = await openSkuAllocator(transaction, db, customerCode);
        skuCode = await skuAllocator.next();
      }
    }

    let openingSessionRef: DocumentReference<DocumentData> | undefined;
    let openingLineRef: DocumentReference<DocumentData> | undefined;
    let boxRef: DocumentReference<DocumentData> | undefined;
    let productRows: Row[] = [];
    let skuRows: Row[] = [];
    let productCodeSnapshot: DocumentSnapshot<DocumentData> | undefined;
    let skuCodeSnapshot: DocumentSnapshot<DocumentData> | undefined;
    if (mode === "opening" && sessionId) {
      openingSessionRef = db
        .collection(collections.openingInventorySessions)
        .doc(sessionId);
      openingLineRef = db
        .collection(collections.openingInventoryLines)
        .doc(
          safeDocId(
            `line_${digest(
              boxCode
                ? { sessionId, customerCode, skuCode, locationId, boxCode }
                : { sessionId, customerCode, skuCode, locationId },
              48,
            )}`,
          ),
        );
      const lookupClientCode = normalizedIdentity(input.client_item_code || skuCode);
      const lookupKey = stockClientCodeKey(customerCode, DEFAULT_STOCK_ID, lookupClientCode);
      const [
        sessionSnapshot,
        lineSnapshot,
        foundProducts,
        foundSkus,
        productSnapshot,
        skuSnapshot,
      ] =
        await Promise.all([
          transaction.get(openingSessionRef),
          transaction.get(openingLineRef),
          readRows(
            transaction,
            db
              .collection(collections.products)
              .where("cod_cliente_key", "==", lookupKey),
          ),
          readRows(
            transaction,
            db
              .collection(collections.skus)
              .where("cod_cliente_key", "==", lookupKey),
          ),
          transaction.get(
            db.collection(collections.products).doc(stockProductId(customerCode, DEFAULT_STOCK_ID, lookupClientCode)),
          ),
          transaction.get(db.collection(collections.skus).doc(safeDocId(skuCode))),
        ]);
      assertCatalogStock(DEFAULT_STOCK_ID, [sessionSnapshot.data(), skuSnapshot.data(), productSnapshot.data(), ...foundProducts.map(row => row.data), ...foundSkus.map(row => row.data)]);
      // Caixa: precisa existir, ser do cliente e estar guardada nesta posição.
      boxRef = boxCode ? db.collection("warehouse_boxes").doc(boxCode) : undefined;
      const boxSnapshot = boxRef ? await transaction.get(boxRef) : undefined;
      if (boxRef) {
        const boxData = boxSnapshot?.exists ? boxSnapshot.data() ?? {} : undefined;
        if (!boxData) {
          throw new HttpsError(
            "not-found",
            `Caixa ${boxCode} não encontrada. Crie a caixa antes de lançar o produto.`,
          );
        }
        assertCatalogStock(DEFAULT_STOCK_ID, [boxData]);
        if (text(boxData.customer_code) !== customerCode) {
          throw new HttpsError("permission-denied", "A caixa pertence a outro cliente.");
        }
        const conferenceCommit =
          text(boxData.status) === "committing" &&
          Boolean(internal?.conference_commit_id) &&
          internal?.conference_commit_id === text(boxData.conference_commit_id);
        if (!conferenceCommit && (text(boxData.status) !== "stored" || boxData.opening_closed === true)) {
          throw new HttpsError("failed-precondition", `A caixa ${boxCode} está fechada ou ainda em conferência. Reabra a caixa antes de lançar.`);
        }
        if (conferenceCommit && text(asRecord(boxData.origin).session_id) !== sessionId) {
          throw new HttpsError("permission-denied", "A caixa pertence a outra sessão de inventário.");
        }
        if (text(boxData.location_id).toUpperCase() !== locationId.toUpperCase()) {
          throw new HttpsError(
            "failed-precondition",
            `A caixa ${boxCode} está em ${text(boxData.location_id)}, não em ${locationId}.`,
          );
        }
      }
      if (!sessionSnapshot.exists || text(sessionSnapshot.data()?.status) !== "open") {
        throw new HttpsError(
          "failed-precondition",
          "O inventário de abertura não está ativo.",
        );
      }
      if (text(sessionSnapshot.data()?.customer_code) !== customerCode) {
        throw new HttpsError(
          "permission-denied",
          "A sessão de inventário pertence a outro cliente.",
        );
      }
      if (lineSnapshot.exists) {
        throw new HttpsError(
          "already-exists",
          `O SKU ${skuCode} no local ${locationId} já foi contado neste inventário de abertura.`,
        );
      }
      productRows = foundProducts;
      skuRows = foundSkus;
      productCodeSnapshot = productSnapshot;
      skuCodeSnapshot = skuSnapshot;
    }

    const balanceRows = await readRows(
      transaction,
      exactBalanceQuery(db, customerCode, skuCode, locationId),
    );
    // O custo da contagem cíclica vem do saldo ou do preço de catálogo
    // (catalog_prices), nunca do digitado (F07): quem conta não vê preço, e o
    // digitado reescrevia a base do ad valorem.
    const catalogPriceSnapshot =
      mode === "cycle"
        ? await transaction.get(
            db.collection(CATALOG_PRICES).doc(catalogPriceId(customerCode, skuCode)),
          )
        : undefined;
    const stockId = input.stock_id ?? (mode === "opening" ? DEFAULT_STOCK_ID : stockIdOf(balanceRows[0]?.data));
    const stock = await readCustomerStock(transaction, db, customerCode, stockId);
    assertRowsInStock(balanceRows, stock.stock_id);
    if (catalogPriceSnapshot?.exists && stockIdOf(catalogPriceSnapshot.data()) !== stock.stock_id) throw new HttpsError("failed-precondition", "O preço do SKU pertence a outro estoque.");
    if (balanceRows.length > 1) {
      throw new HttpsError(
        "failed-precondition",
        `Mais de um saldo existe para SKU ${skuCode} no local ${locationId}.`,
      );
    }
    if (!balanceRows.length && mode !== "opening") {
      throw new HttpsError(
        "not-found",
        `Saldo não encontrado para SKU ${skuCode} no local ${locationId}. Cadastre o recebimento antes do inventário cíclico.`,
      );
    }

    const balanceRow =
      balanceRows[0] ??
      ({
        id: `bal_${digest({ customerCode, skuCode, locationId }, 48)}`,
        ref: db
          .collection(collections.stockBalances)
          .doc(`bal_${digest({ customerCode, skuCode, locationId }, 48)}`),
        data: {},
      } satisfies Row);
    const beforeOnHand = number(balanceRow.data.qty_on_hand);
    const beforeReserved = number(balanceRow.data.qty_reserved);
    // Com caixa, o mesmo SKU pode entrar mais de uma vez na mesma posição
    // (uma caixa por vez): a linha soma ao saldo que a própria abertura criou.
    const additive =
      Boolean(boxCode) &&
      beforeReserved === 0 &&
      (beforeOnHand === 0 ||
        text(balanceRow.data.opening_inventory_session_id) === sessionId);
    if (
      mode === "opening" &&
      !additive &&
      (beforeOnHand !== 0 || beforeReserved !== 0)
    ) {
      throw new HttpsError(
        "failed-precondition",
        `O SKU ${skuCode} no local ${locationId} já possui saldo. Use inventário cíclico para corrigir uma posição existente.`,
      );
    }
    const nextOnHand = additive ? beforeOnHand + countedQty : countedQty;
    if (nextOnHand < beforeReserved) {
      throw new HttpsError(
        "failed-precondition",
        `A contagem física (${countedQty}) é menor que a reserva ativa (${beforeReserved}). Resolva as reservas antes de ajustar o saldo.`,
      );
    }
    // A reserva separada (picked) já saiu da prateleira, mas só sai do saldo
    // na entrega: contar a prateleira nesse intervalo baixaria o mesmo item
    // agora e de novo na entrega.
    if (mode === "cycle" && beforeReserved > 0) {
      const picked = await readRows(
        transaction,
        db
          .collection(collections.stockReservations)
          .where("customer_code", "==", customerCode)
          .where("sku_code", "==", skuCode)
          .where("location_id", "==", locationId)
          .where("status", "==", "picked")
          .limit(1),
      );
      if (picked.length) {
        const order = text(picked[0]!.data.order_number);
        throw new HttpsError(
          "failed-precondition",
          `O SKU ${skuCode} no local ${locationId} tem itens separados esperando a entrega${order ? ` (pedido ${order})` : ""}. Conte depois da entrega.`,
        );
      }
      // A separação que leva dias (separação com caixas, parte 2): a linha
      // já separada saiu da prateleira, mas a reserva dela só vira "picked"
      // na conclusão. Contar agora baixaria o item duas vezes.
      const reserved = await readRows(
        transaction,
        db
          .collection(collections.stockReservations)
          .where("customer_code", "==", customerCode)
          .where("sku_code", "==", skuCode)
          .where("location_id", "==", locationId)
          .where("status", "==", "reserved"),
      );
      for (const reservation of reserved) {
        const pickLineId = pickLineIdOf(reservation.data);
        if (!pickLineId) continue;
        const pickLine = await transaction.get(db.collection(collections.pickLines).doc(pickLineId));
        // A linha separada com zero (falta total) não tirou nada da prateleira.
        if (pickLine.exists && pickLine.get("separated_at") && number(pickLine.get("separated_qty")) > 0) {
          const order = text(reservation.data.order_number);
          throw new HttpsError(
            "failed-precondition",
            `O SKU ${skuCode} no local ${locationId} tem itens já separados de um pedido em separação${order ? ` (pedido ${order})` : ""}. Conte depois da entrega.`,
          );
        }
      }
    }

    // Leituras adicionais (obrigatoriamente antes de qualquer write): a
    // projeção do cliente precisa dos saldos de TODAS as localizações do SKU
    // (o total sem divergência, e o disponível e o em recebimento sempre);
    // com ajuste em modo cíclico, os agregados de catálogo precisam ser
    // localizados.
    let cycleCatalogTargets: CatalogAggregateTarget = {};
    const aggregateBalanceRows = await readRows(
      transaction,
      skuBalancesQuery(db, customerCode, skuCode),
    );
    assertRowsInStock(aggregateBalanceRows, stock.stock_id);
    if (mode === "cycle") {
      cycleCatalogTargets = await resolveCatalogAggregateTargets(
        transaction,
        db,
        skuCode,
        normalizedIdentity(input.client_item_code) ||
          normalizedIdentity(balanceRow.data.client_item_code) ||
          undefined,
        { customerCode, stockId: stock.stock_id },
      );
    }

    const requestedClientItemCode = normalizedIdentity(
      input.client_item_code || skuCode,
    );
    const wantsNewProduct = text(input.product_registration) === "new";
    if (mode === "opening") {
      // Um código de catálogo tem dono: a contagem de um cliente não
      // reaproveita o cadastro de outro (domain/customer-scope.ts).
      assertCatalogOwnedBy(
        customerCode,
        [
          ...productRows.map((row) => row.data),
          ...skuRows.map((row) => row.data),
          productCodeSnapshot?.exists ? productCodeSnapshot.data() : undefined,
        ],
        `O código ${requestedClientItemCode}`,
      );
      assertCatalogOwnedBy(
        customerCode,
        [skuCodeSnapshot?.exists ? skuCodeSnapshot.data() : undefined],
        `O SKU ${skuCode}`,
      );
      const existingSkuCodes = new Set(
        skuRows
          .map((row) =>
            text(row.data.cod_btg || row.data.sku_code || row.data.cod_sku),
          )
          .filter(Boolean),
      );
      const catalogExists =
        productRows.length > 0 ||
        skuRows.length > 0 ||
        Boolean(productCodeSnapshot?.exists) ||
        Boolean(skuCodeSnapshot?.exists);
      // Cadastro ARQUIVADO não conta como duplicidade: a exclusão pelo
      // Catálogo só arquiva o cartão, e a busca do formulário esconde
      // arquivados — sem isto o operador ficava num beco sem saída
      // ("não encontrado" na busca + "já existe" no envio). Recontar um
      // arquivado é reativação legítima: o catalogPayload já grava
      // archived: false / status: active.
      const rowIsArchived = (row: { data: Record<string, unknown> }) =>
        row.data.archived === true || text(row.data.status) === "archived";
      const snapshotIsArchived = (
        snapshot: typeof productCodeSnapshot,
      ) => {
        if (!snapshot?.exists) return false;
        const data = snapshot.data() ?? {};
        return data.archived === true || text(data.status) === "archived";
      };
      const catalogActiveExists =
        productRows.some((row) => !rowIsArchived(row)) ||
        skuRows.some((row) => !rowIsArchived(row)) ||
        (Boolean(productCodeSnapshot?.exists) &&
          !snapshotIsArchived(productCodeSnapshot)) ||
        (Boolean(skuCodeSnapshot?.exists) &&
          !snapshotIsArchived(skuCodeSnapshot));
      const catalogProducts = [
        ...productRows.map((row) => row.data),
        productCodeSnapshot?.exists ? productCodeSnapshot.data() : undefined,
      ];
      const catalogSkus = [
        ...skuRows.map((row) => row.data),
        skuCodeSnapshot?.exists ? skuCodeSnapshot.data() : undefined,
      ];
      // Cartão sem SKU ativo (cancelamento ou arquivamento só do SKU) não
      // trava o código: a contagem substitui o cartão se não houver saldo.
      const preliminaryRelease = clientCodeRelease({
        products: catalogProducts,
        skus: catalogSkus,
      });
      if (productRows.length > 1 || skuRows.length > 1) {
        if (!(wantsNewProduct && preliminaryRelease === "free")) {
          if (wantsNewProduct && preliminaryRelease === "stock") {
            throw new HttpsError(
              "failed-precondition",
              clientCodeStillHasStockMessage(requestedClientItemCode),
            );
          }
          throw new HttpsError(
            "failed-precondition",
            `O Cod. cliente ${requestedClientItemCode} possui cadastro duplicado. Corrija o catálogo antes de contar o item.`,
          );
        }
      }
      // SKU gerado nunca está entre os existentes: para produto novo, o
      // código do cliente repetido cai no "já existe" logo abaixo.
      if (!generatesSku && existingSkuCodes.size > 0 && !existingSkuCodes.has(skuCode)) {
        throw new HttpsError(
          "failed-precondition",
          `Cod. cliente ${requestedClientItemCode} já está vinculado ao SKU ${[
            ...existingSkuCodes,
          ].join(", ")}. Use o cadastro existente.`,
        );
      }
      if (skuCodeSnapshot?.exists) {
        const skuData = skuCodeSnapshot.data() ?? {};
        const mappedClientCode = text(
          skuData.cod_cliente || skuData.client_item_code,
        );
        if (mappedClientCode && mappedClientCode !== requestedClientItemCode) {
          throw new HttpsError(
            "failed-precondition",
            `SKU ${skuCode} já está vinculado ao Cod. cliente ${mappedClientCode}.`,
          );
        }
      }
      if (wantsNewProduct && catalogActiveExists) {
        if (preliminaryRelease === "sku") {
          throw new HttpsError(
            "failed-precondition",
            `Cod. cliente ${requestedClientItemCode} ou SKU ${skuCode} já existe. Use o cadastro encontrado para evitar duplicidade.`,
          );
        }
        if (preliminaryRelease === "stock") {
          throw new HttpsError(
            "failed-precondition",
            clientCodeStillHasStockMessage(requestedClientItemCode),
          );
        }
        const balances = await readCatalogQuantities(
          transaction,
          db,
          customerCode,
          requestedClientItemCode,
          catalogSkus.map(catalogSkuCode),
          stock.stock_id,
        );
        if (
          clientCodeRelease({
            products: catalogProducts,
            skus: catalogSkus,
            balances,
          }) === "stock"
        ) {
          throw new HttpsError(
            "failed-precondition",
            clientCodeStillHasStockMessage(requestedClientItemCode),
          );
        }
      }
      if (!wantsNewProduct && !catalogExists) {
        throw new HttpsError(
          "failed-precondition",
          `Produto não encontrado. Marque ${requestedClientItemCode} como novo produto e complete o cadastro.`,
        );
      }
      if (
        !wantsNewProduct &&
        (productRows.length === 0 && !productCodeSnapshot?.exists ||
          (skuRows.length === 0 && !skuCodeSnapshot?.exists))
      ) {
        throw new HttpsError(
          "failed-precondition",
          `O cadastro de ${requestedClientItemCode} está incompleto. Corrija produto e SKU antes de lançar saldo.`,
        );
      }
      if (wantsNewProduct) {
        if (
          !text(input.product_name) ||
          !text(input.category) ||
          !text(input.genero) ||
          !text(input.grupo)
        ) {
          throw new HttpsError(
            "invalid-argument",
            "Produto novo exige descrição, categoria, gênero e grupo.",
          );
        }
        if (number(input.unit_cost) <= 0) {
          throw new HttpsError(
            "invalid-argument",
            "Produto novo exige custo unitário maior que zero.",
          );
        }
        if (!stringList(input.photo_urls).length) {
          throw new HttpsError(
            "invalid-argument",
            "Produto novo exige ao menos uma foto.",
          );
        }
        // Depois das checagens de código: o código de barras de outro produto
        // ativo do mesmo cliente é o mesmo produto (domain/catalog-codes.ts).
        await assertBarcodeAvailable(transaction, db, customerCode, input.barcode, LEGACY_CUSTOMER_CODE);
      }
      if (!text(input.genero) || !text(input.grupo)) {
        throw new HttpsError(
          "invalid-argument",
          "Inventário de abertura exige gênero e grupo do produto.",
        );
      }
    }

    const delta = nextOnHand - beforeOnHand;
    const movementType = delta >= 0 ? "ENTRADA" : "SAIDA";
    const adjustmentQty = Math.abs(delta);
    const catalogProduct =
      productRows[0]?.data ?? productCodeSnapshot?.data() ?? {};
    const catalogSku = skuRows[0]?.data ?? skuCodeSnapshot?.data() ?? {};
    const unitCost =
      mode === "cycle"
        ? number(balanceRow.data.unit_cost) || unitPriceOf(catalogPriceSnapshot?.data()) || 0
        : number(
            input.unit_cost ||
              balanceRow.data.unit_cost ||
              catalogSku.preco_unit ||
              catalogSku.unit_cost ||
              catalogProduct.preco_unit ||
              catalogProduct.unit_cost,
          );
    // A contagem cíclica não grava preço: a projeção do cliente vai sem o
    // custo, e rememberCatalogPrice não toca em catalog_prices, com ou sem
    // diferença. Só a abertura publica o custo do produto.
    const projectedUnitCost = mode === "cycle" ? undefined : unitCost;
    if (mode === "opening" && unitCost <= 0) {
      throw new HttpsError(
        "failed-precondition",
        "Todo produto do inventário de abertura precisa de custo unitário maior que zero.",
      );
    }
    const clientItemCode =
      normalizedIdentity(input.client_item_code) ||
      normalizedIdentity(balanceRow.data.client_item_code) ||
      normalizedIdentity(catalogSku.cod_cliente) ||
      normalizedIdentity(catalogProduct.cod_cliente) ||
      undefined;
    const productNameRaw =
      text(input.product_name) ||
      text(balanceRow.data.product_name) ||
      text(catalogSku.produto || catalogSku.product_name) ||
      text(catalogProduct.produto || catalogProduct.product_name) ||
      skuCode;
    const category =
      text(input.category) ||
      text(balanceRow.data.category) ||
      text(catalogSku.category || catalogSku.categoria) ||
      text(catalogProduct.category || catalogProduct.categoria) ||
      undefined;
    const genero =
      text(input.genero) ||
      text(balanceRow.data.genero) ||
      text(catalogSku.genero || catalogProduct.genero) ||
      undefined;
    const grupo =
      text(input.grupo) ||
      text(balanceRow.data.grupo) ||
      text(catalogSku.grupo || catalogProduct.grupo) ||
      undefined;
    const barcode =
      text(input.barcode) ||
      text(balanceRow.data.barcode) ||
      text(catalogSku.barcode || catalogProduct.barcode) ||
      undefined;
    const brand =
      text(input.brand) ||
      text(balanceRow.data.brand) ||
      text(catalogSku.brand || catalogSku.marca || catalogProduct.brand || catalogProduct.marca) ||
      undefined;
    const sizeRaw =
      text(input.size) ||
      text(balanceRow.data.size) ||
      text(catalogSku.size || catalogSku.tamanho || catalogProduct.size || catalogProduct.tamanho) ||
      undefined;
    const color =
      text(input.color) ||
      text(balanceRow.data.color) ||
      text(catalogSku.color || catalogSku.cor || catalogProduct.color || catalogProduct.cor) ||
      undefined;
    // Produto novo nasce com o nome no padrão de 06/11/2026 e o tamanho do
    // código (domain/nome-para-gravar.ts); o que contradiz o código para aqui.
    // O cadastrado guarda o nome que tem até o passo 3 da padronização.
    const nomeNovo = wantsNewProduct
      ? nomeParaGravar({ nome: productNameRaw, codigo: clientItemCode, genero, tamanho: sizeRaw })
      : null;
    const productName = nomeNovo?.nome || productNameRaw;
    const size = (nomeNovo ? nomeNovo.tamanho : undefined) ?? sizeRaw;
    const photoUrls =
      stringList(input.photo_urls).length > 0
        ? stringList(input.photo_urls)
        : stringList(
            balanceRow.data.photo_urls ||
              catalogSku.photo_urls ||
              catalogProduct.photo_urls,
          );
    const photoStoragePaths = stringList(input.photo_storage_paths);
    const source =
      mode === "opening" ? "functions_opening_inventory" : "functions_cycle_count";
    const cycleCountId = `${mode === "opening" ? "oic" : "cc"}_${digest({
      operationId,
      customerCode,
      skuCode,
      locationId,
    })}`;
    const movementIdValue =
      adjustmentQty > 0 ? movementId(operationId, "cycle_count") : undefined;

    // Produto novo grava no id canônico e apaga o cartão solto (outro id,
    // mesmo código do cliente). Arquivado ou não, cartão solto com saldo no
    // cadastro ou no ledger não sai: o saldo ficaria sem cadastro.
    const productId = stockProductId(customerCode, stock.stock_id, clientItemCode || skuCode);
    const skuId = safeDocId(skuCode);
    const strayCatalogRows =
      mode === "opening" && wantsNewProduct
        ? [
            ...productRows.filter((row) => row.id !== productId),
            ...skuRows.filter((row) => row.id !== skuId),
          ]
        : [];
    if (strayCatalogRows.length) {
      const strayBalances = await readCatalogQuantities(
        transaction,
        db,
        customerCode,
        requestedClientItemCode,
        strayCatalogRows.map((row) => catalogSkuCode(row.data)),
        stock.stock_id,
      );
      if (
        [...strayCatalogRows.map((row) => row.data), ...strayBalances].some(
          (row) => catalogRecordHasQuantity(row),
        )
      ) {
        throw new HttpsError(
          "failed-precondition",
          clientCodeStillHasStockMessage(requestedClientItemCode),
        );
      }
    }

    // Primeira escrita: o contador do SKU gerado.
    skuAllocator?.commit();

    if (mode === "opening" && openingSessionRef && openingLineRef) {
      const catalogPayload = compact({
        customer_code: customerCode,
        stock_id: stock.stock_id,
        stock_name: stock.name,
        cod_cliente: clientItemCode,
        cod_cliente_key: stockClientCodeKey(customerCode, stock.stock_id, clientItemCode || skuCode),
        produto: productName,
        category,
        categoria: category,
        genero,
        grupo,
        barcode,
        barcode_key: normalizeBarcode(barcode) || undefined,
        brand,
        marca: brand,
        size,
        tamanho: size,
        color,
        cor: color,
        photo_urls: photoUrls.length ? photoUrls : undefined,
        primary_photo_url: photoUrls[0],
        photo_storage_paths: photoStoragePaths.length
          ? photoStoragePaths
          : undefined,
        status: "active",
        archived: false,
        source,
        opening_inventory_session_id: sessionId,
        updated_by: actorPayload(actor),
        updated_at: FieldValue.serverTimestamp(),
      });
      rememberCatalogPrice(transaction, db, {
        stockId: stock.stock_id,
        customerCode,
        skuCode,
        itemCode: clientItemCode,
        unitCost,
      });
      if (wantsNewProduct) {
        // set (sem merge) em vez de create: a guarda catalogActiveExists já
        // barrou duplicidade ATIVA — se o doc existe aqui, está arquivado, e
        // recontar como novo é reativação com reset limpo (sem herdar
        // agregados velhos do cadastro arquivado). Cartão solto (outro id,
        // mesmo código, sem SKU ativo nem saldo) sai junto: senão a próxima
        // contagem acha dois produtos.
        for (const row of strayCatalogRows) transaction.delete(row.ref);
        transaction.set(db.collection(collections.products).doc(productId), {
          id: clientItemCode || skuCode,
          ...catalogPayload,
          estoque_btg: countedQty,
          num_skus: 1,
          created_by: actorPayload(actor),
          created_at: FieldValue.serverTimestamp(),
        });
        transaction.set(db.collection(collections.skus).doc(skuId), {
          id: skuCode,
          ...catalogPayload,
          cod_btg: skuCode,
          sku_code: skuCode,
          sku_code_key: normalizedIdentity(skuCode),
          estoque_atual: countedQty,
          estoque_reservado: 0,
          estoque_disponivel: countedQty,
          created_by: actorPayload(actor),
          created_at: FieldValue.serverTimestamp(),
        });
      } else {
        transaction.set(
          productRows[0]?.ref ??
            db
              .collection(collections.products)
              .doc(stockProductId(customerCode, stock.stock_id, requestedClientItemCode)),
          {
            ...catalogPayload,
            estoque_btg: FieldValue.increment(countedQty),
            ...publishedMoneyDeletes(),
          },
          { merge: true },
        );
        const existingSkuRef =
          skuRows[0]?.ref ??
          db.collection(collections.skus).doc(safeDocId(skuCode));
        transaction.set(
          existingSkuRef,
          compact({
            ...catalogPayload,
            cod_btg: skuCode,
            sku_code: skuCode,
            sku_code_key: normalizedIdentity(skuCode),
            estoque_atual: FieldValue.increment(countedQty),
            estoque_disponivel: FieldValue.increment(countedQty),
            ...publishedMoneyDeletes(),
          }),
          { merge: true },
        );
      }

      transaction.create(
        openingLineRef,
        compact({
          id: openingLineRef.id,
          session_id: sessionId,
          customer_code: customerCode,
          stock_id: stock.stock_id,
          stock_name: stock.name,
          sku_code: skuCode,
          client_item_code: clientItemCode,
          product_name: productName,
          product_registration: wantsNewProduct ? "new" : "existing",
          category,
          genero,
          grupo,
          barcode,
          brand,
          size,
          color,
          photo_urls: photoUrls.length ? photoUrls : undefined,
          photo_storage_paths: photoStoragePaths.length
            ? photoStoragePaths
            : undefined,
          location_id: locationId,
          box_code: boxCode || undefined,
          counted_qty: countedQty,
          unit_cost: unitCost,
          total_cost: countedQty * unitCost,
          cycle_count_id: cycleCountId,
          movement_id: movementIdValue,
          status: "counted",
          actor: actorPayload(actor),
          occurred_at: occurredAt,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
      transaction.update(openingSessionRef, {
        line_count: FieldValue.increment(1),
        unit_count: FieldValue.increment(countedQty),
        total_cost: FieldValue.increment(countedQty * unitCost),
        last_counted_at: occurredAt,
        updated_at: FieldValue.serverTimestamp(),
      });
      publishOutboundBlock(transaction, db, customerCode, true);
      if (boxRef) {
        transaction.update(boxRef, {
          line_count: FieldValue.increment(1),
          unit_count: FieldValue.increment(countedQty),
          total_cost: FieldValue.increment(countedQty * unitCost),
          sku_codes: FieldValue.arrayUnion(skuCode),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
    }

    const balancePayload = compact({
      id: balanceRow.id,
      customer_code: customerCode,
      stock_id: stock.stock_id,
      stock_name: stock.name,
      sku_code: skuCode,
      client_item_code: clientItemCode,
      product_name: productName,
      location_id: locationId,
      category,
      barcode,
      brand,
      size,
      color,
      photo_urls: photoUrls.length ? photoUrls : undefined,
      primary_photo_url: photoUrls[0],
      qty_on_hand: nextOnHand,
      qty_reserved: beforeReserved,
      qty_available: nextOnHand - beforeReserved,
      status: nextOnHand > 0 ? "available" : "empty",
      source,
      opening_inventory_session_id: sessionId,
      last_cycle_count_id: cycleCountId,
      last_cycle_count_at: occurredAt,
      updated_at: FieldValue.serverTimestamp(),
    });
    if (Object.keys(balanceRow.data).length) {
      transaction.update(balanceRow.ref, {
        ...balancePayload,
        ...publishedMoneyDeletes(),
      });
    } else {
      transaction.set(balanceRow.ref, {
        ...balancePayload,
        created_at: FieldValue.serverTimestamp(),
      });
    }

    transaction.create(
      db.collection(collections.cycleCounts).doc(cycleCountId),
      compact({
        id: cycleCountId,
        customer_code: customerCode,
        stock_id: stock.stock_id,
        stock_name: stock.name,
        sku_code: skuCode,
        client_item_code: clientItemCode,
        product_name: productName,
        category,
        barcode,
        brand,
        size,
        color,
        photo_urls: photoUrls.length ? photoUrls : undefined,
        photo_storage_paths: photoStoragePaths.length
          ? photoStoragePaths
          : undefined,
        location_id: locationId,
        box_code: boxCode || undefined,
        mode,
        opening_inventory_session_id: sessionId,
        counted_qty: countedQty,
        qty_before: beforeOnHand,
        qty_reserved: beforeReserved,
        qty_available_after: nextOnHand - beforeReserved,
        adjustment_qty: adjustmentQty,
        adjustment_delta: delta,
        adjustment_type: delta === 0 ? "SEM_DIVERGENCIA" : movementType,
        unit_cost: unitCost || undefined,
        reason,
        reference: text(input.reference) || undefined,
        movement_id: movementIdValue,
        status: "completed",
        source,
        actor: actorPayload(actor),
        occurred_at: occurredAt,
        created_at: FieldValue.serverTimestamp(),
      }),
    );

    if (adjustmentQty > 0 && movementIdValue) {
      createMovement(
        transaction,
        db,
        movementIdValue,
        {
          type: movementType,
          quantity: adjustmentQty,
          customerCode,
          stockId: stock.stock_id,
          skuCode,
          clientItemCode,
            productName,
            locationId,
            beforeQty: beforeOnHand,
            afterQty: nextOnHand,
            source,
            occurredAt,
            entity: {
              reason,
              reference: text(input.reference) || undefined,
              box_code: boxCode || undefined,
              cycle_count_id: cycleCountId,
              opening_inventory_session_id: sessionId,
              operational_operation_id: operationId,
            },
        },
        actor,
      );

      updateClientInventory(transaction, db, {
        customerCode,
        stockId: stock.stock_id,
        skuCode,
        clientItemCode,
        productName,
        category,
        barcode,
        brand,
        size,
        color,
        photoUrls,
        unitCost: projectedUnitCost,
        onHandDelta: delta,
        split: clientSplit(
          balancesAfter(aggregateBalanceRows, [
            { ref: balanceRow.ref, data: balancePayload },
          ]),
        ),
      });
      if (mode === "cycle") {
        applyCatalogStockAggregates(transaction, cycleCatalogTargets, {
          onHand: delta,
          cost: delta * unitCost,
        });
      }
    } else {
      // Sem divergência nada mudou no ledger; a projeção do cliente é
      // por SKU (todas as localizações), então o snapshot precisa somar os
      // saldos agregados — nunca os números de uma única localização.
      const aggregateOnHand = aggregateBalanceRows.reduce(
        (total, row) => total + number(row.data.qty_on_hand),
        0,
      );
      const aggregateReserved = aggregateBalanceRows.reduce(
        (total, row) => total + number(row.data.qty_reserved),
        0,
      );
      setClientInventorySnapshot(transaction, db, {
        customerCode,
        stockId: stock.stock_id,
        skuCode,
        clientItemCode,
        productName,
        category,
        barcode,
        brand,
        size,
        color,
        photoUrls,
        unitCost: projectedUnitCost,
        qtyOnHand: aggregateOnHand,
        qtyReserved: aggregateReserved,
        split: clientSplit(
          balancesAfter(aggregateBalanceRows, [
            { ref: balanceRow.ref, data: balancePayload },
          ]),
        ),
      });
    }

    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "inventory_adjusted"),
      {
        type:
          mode === "opening"
            ? "inventory.opening_counted"
            : "inventory.adjusted",
        title:
          mode === "opening"
            ? "Produto contado no inventário de abertura"
            : delta === 0
            ? "Inventário cíclico sem divergência"
            : "Inventário cíclico ajustado",
        // O evento da contagem cíclica vira rascunho de aviso ao cliente,
        // que nunca vê prateleira (P8, 02/11/2026): o local fica só no
        // payload.
        description:
          mode === "opening"
            ? `${productName} publicado com ${countedQty} unidade(s) no local ${locationId}${boxCode ? ` (caixa ${boxCode})` : ""}.`
            : delta === 0
            ? `${skuCode} conferido sem diferença.`
            : `${skuCode} ajustado em ${delta > 0 ? "+" : ""}${delta} unidade(s).`,
        severity:
          mode === "opening" || delta === 0 ? "info" : "attention",
        entity_type:
          mode === "opening" ? "opening_inventory_line" : "cycle_count",
        entity_id: cycleCountId,
        customer_code: customerCode,
        stock_id: stock.stock_id,
        stock_name: stock.name,
        payload: {
          cycle_count_id: cycleCountId,
          movement_id: movementIdValue,
          sku_code: skuCode,
          client_item_code: clientItemCode,
          product_name: productName,
          mode,
          opening_inventory_session_id: sessionId,
          location_id: locationId,
          box_code: boxCode || undefined,
          counted_qty: countedQty,
          qty_before: beforeOnHand,
          qty_reserved: beforeReserved,
          adjustment_delta: delta,
          adjustment_qty: adjustmentQty,
          reason,
          reference: text(input.reference) || undefined,
          // Cartão solto apagado nesta contagem: o id dele não está no
          // sku_code nem no client_item_code acima.
          deleted_catalog_docs: strayCatalogRows.length
            ? strayCatalogRows.map((row) => row.ref.path)
            : undefined,
        },
      },
      actor,
    );

    const result = compact({
      ok: true,
      id: cycleCountId,
      cycle_count_id: cycleCountId,
      movement_id: movementIdValue,
      stock_balance_id: balanceRow.id,
      qty_before: beforeOnHand,
      qty_counted: countedQty,
      qty_reserved: beforeReserved,
      qty_available: nextOnHand - beforeReserved,
      adjustment_delta: delta,
      adjustment_qty: adjustmentQty,
      adjustment_type: delta === 0 ? "SEM_DIVERGENCIA" : movementType,
      mode,
      sku_code: skuCode,
      client_item_code: clientItemCode,
      sku_generated: generatesSku || undefined,
      box_code: boxCode || undefined,
      opening_inventory_session_id: sessionId,
      events: [event],
    });
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      mode === "opening" ? "inventory.opening_count" : "inventory.cycle_count",
      cycleCountId,
      actor,
      result,
    );
    if (conferenceLineRef) {
      transaction.update(conferenceLineRef, {
        status: "committed", result, error: null,
        committed_at: FieldValue.serverTimestamp(),
      });
    }
    return result;
  });
}

export type MoveOpeningInventoryLineInput = {
  customer_code: string;
  session_id: string;
  opening_line_id: string;
  target_box_code: string;
  reason: string;
  idempotency_key: string;
};

/**
 * Corrige a caixa de uma linha inteira, sem recadastrar o produto.
 * Não junta linhas do mesmo SKU: a caixa de destino precisa não ter esse SKU.
 * A operação preserva catálogo, fotos, custo e totais da sessão/cliente.
 */
export async function moveOpeningInventoryLineTransaction(
  db: Firestore,
  input: MoveOpeningInventoryLineInput,
  actor: OperationalActor,
) {
  if (!["owner", "admin", "interno", "wms"].includes(actor.role)) {
    throw new HttpsError("permission-denied", "Correção permitida somente à operação de armazém.");
  }
  const customerCode = text(input.customer_code);
  const sessionId = safeDocId(text(input.session_id));
  const openingLineId = safeDocId(text(input.opening_line_id));
  const targetBoxCode = text(input.target_box_code).toUpperCase();
  const reason = text(input.reason);
  if (!customerCode || !sessionId || !openingLineId || !/^CX-\d+$/.test(targetBoxCode) || !text(input.idempotency_key) || reason.length < 3 || reason.length > 300) {
    throw new HttpsError("invalid-argument", "Informe cliente, sessão, linha, caixa de destino e motivo da correção.");
  }
  if (sessionId !== openingInventorySessionDocumentId(customerCode)) {
    throw new HttpsError("permission-denied", "A sessão não pertence ao cliente informado.");
  }
  const operationId = `op_opening_inventory_move_${digest({
    customer: customerCode, session: sessionId, line: openingLineId, nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const sessionRef = db.collection(collections.openingInventorySessions).doc(sessionId);
  const lineRef = db.collection(collections.openingInventoryLines).doc(openingLineId);
  const targetBoxRef = db.collection("warehouse_boxes").doc(targetBoxCode);

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const [receipt, sessionSnapshot, lineSnapshot, targetBoxSnapshot] = await Promise.all([
      transaction.get(operationRef), transaction.get(sessionRef),
      transaction.get(lineRef), transaction.get(targetBoxRef),
    ]);
    const previous = operationResult<Record<string, unknown>>(receipt, inputHash);
    if (previous) return previous;
    await assertInventoryOperationsEnabled(transaction, db);
    if (!sessionSnapshot.exists || text(sessionSnapshot.get("status")) !== "open") {
      throw new HttpsError("failed-precondition", "A caixa só pode ser corrigida enquanto o inventário de abertura estiver ativo.");
    }
    if (text(sessionSnapshot.get("customer_code")) !== customerCode) {
      throw new HttpsError("permission-denied", "A sessão pertence a outro cliente.");
    }
    if (!lineSnapshot.exists) throw new HttpsError("not-found", "Linha do inventário não encontrada.");
    const line = lineSnapshot.data() ?? {};
    assertCatalogStock(DEFAULT_STOCK_ID, [line, sessionSnapshot.data()]);
    if (text(line.customer_code) !== customerCode || text(line.session_id) !== sessionId) {
      throw new HttpsError("permission-denied", "A linha não pertence à sessão informada.");
    }
    const sourceBoxCode = text(line.box_code).toUpperCase();
    const sourceLocation = text(line.location_id);
    const skuCode = normalizedIdentity(line.sku_code);
    const quantity = number(line.counted_qty);
    if (!/^CX-\d+$/.test(sourceBoxCode) || !sourceLocation || !skuCode || quantity <= 0 || text(line.status) !== "counted") {
      throw new HttpsError("failed-precondition", "A linha não possui caixa e contagem válidas para transferência.");
    }
    if (sourceBoxCode === targetBoxCode) {
      throw new HttpsError("invalid-argument", "Escolha uma caixa diferente da atual.");
    }
    const sourceBoxRef = db.collection("warehouse_boxes").doc(sourceBoxCode);
    const [sourceBoxSnapshot, sessionLines, balances] = await Promise.all([
      transaction.get(sourceBoxRef),
      readRows(transaction, db.collection(collections.openingInventoryLines).where("session_id", "==", sessionId)),
      readRows(transaction, skuBalancesQuery(db, customerCode, skuCode)),
    ]);
    assertRowsInStock(balances, DEFAULT_STOCK_ID);
    for (const boxSnapshot of [sourceBoxSnapshot, targetBoxSnapshot]) {
      if (!boxSnapshot.exists) throw new HttpsError("not-found", "Caixa de origem ou destino não encontrada.");
      const box = boxSnapshot.data() ?? {};
      assertCatalogStock(DEFAULT_STOCK_ID, [box]);
      if (text(box.customer_code) !== customerCode || text(asRecord(box.origin).session_id) !== sessionId) {
        throw new HttpsError("permission-denied", "As duas caixas precisam pertencer ao mesmo cliente e inventário.");
      }
      if (text(box.status) !== "stored") {
        throw new HttpsError("failed-precondition", "As duas caixas precisam estar guardadas.");
      }
    }
    if (text(sourceBoxSnapshot.get("location_id")) !== sourceLocation) {
      throw new HttpsError("failed-precondition", "A posição da linha não corresponde à caixa de origem.");
    }
    const targetLocation = text(targetBoxSnapshot.get("location_id"));
    if (!targetLocation) throw new HttpsError("failed-precondition", "A caixa de destino não tem posição.");
    const targetLineId = safeDocId(`line_${digest({
      sessionId, customerCode, skuCode, locationId: targetLocation, boxCode: targetBoxCode,
    }, 48)}`);
    const targetLineRef = db.collection(collections.openingInventoryLines).doc(targetLineId);
    const targetLineSnapshot = await transaction.get(targetLineRef);
    const activeLines = sessionLines.filter((row) => text(row.data.status || "counted") === "counted");
    if (targetLineSnapshot.exists || activeLines.some((row) =>
      text(row.data.box_code).toUpperCase() === targetBoxCode && normalizedIdentity(row.data.sku_code) === skuCode)) {
      throw new HttpsError("already-exists", "A caixa de destino já contém este SKU. Escolha outra caixa; juntar contagens não está disponível nesta correção.");
    }
    const sourceBalance = assertSingleBalance(balances.filter((row) => text(row.data.location_id) === sourceLocation), skuCode, sourceLocation);
    const sourceOnHand = number(sourceBalance.data.qty_on_hand);
    if (number(sourceBalance.data.qty_reserved) !== 0 || sourceOnHand < quantity ||
      text(sourceBalance.data.opening_inventory_session_id) !== sessionId) {
      throw new HttpsError("failed-precondition", "O saldo de origem recebeu reserva ou não comporta esta linha. Revise as movimentações antes de corrigir.");
    }
    const changesPosition = targetLocation !== sourceLocation;
    const targetBalances = changesPosition ? balances.filter((row) => text(row.data.location_id) === targetLocation) : [];
    if (targetBalances.length > 1) {
      throw new HttpsError("failed-precondition", "Há mais de um saldo para o SKU na posição de destino.");
    }
    const targetBalance = targetBalances[0];
    if (targetBalance && (number(targetBalance.data.qty_reserved) !== 0 ||
      text(targetBalance.data.opening_inventory_session_id) !== sessionId)) {
      throw new HttpsError("failed-precondition", "O saldo de destino não pertence a esta abertura ou possui reserva.");
    }

    // Todas as leituras terminam antes de atualizar saldo, linhas ou caixas.
    if (changesPosition) {
      const remaining = sourceOnHand - quantity;
      if (remaining > 0) {
        transaction.update(sourceBalance.ref, {
          qty_on_hand: remaining, qty_available: remaining,
          ...publishedMoneyDeletes(),
          updated_at: FieldValue.serverTimestamp(),
        });
      } else {
        transaction.delete(sourceBalance.ref);
      }
      const targetBefore = number(targetBalance?.data.qty_on_hand);
      const targetBalanceId = `bal_${digest({ customerCode, skuCode, locationId: targetLocation }, 48)}`;
      const targetBalanceRef = targetBalance?.ref ?? db.collection(collections.stockBalances).doc(targetBalanceId);
      const carried = { ...(targetBalance?.data ?? sourceBalance.data) } as Record<string, unknown>;
      for (const field of ["preco_unit", "unit_cost", "custo_unit", "custo_total", "total_cost", "total_value"]) {
        delete carried[field];
      }
      transaction.set(targetBalanceRef, {
        ...carried,
        id: targetBalanceRef.id, location_id: targetLocation,
        qty_on_hand: targetBefore + quantity, qty_available: targetBefore + quantity, qty_reserved: 0,
        opening_inventory_session_id: sessionId, status: "available",
        updated_at: FieldValue.serverTimestamp(),
      });
      const now = new Date().toISOString();
      const transfer = {
        type: "inventory.relocated", billable: false,
        unit_cost: number(line.unit_cost), total_cost: number(line.total_cost),
        original_movement_id: text(line.movement_id), cycle_count_id: text(line.cycle_count_id),
        reason, opening_inventory_session_id: sessionId,
        opening_inventory_line_id: targetLineId, previous_opening_line_id: openingLineId,
        operational_operation_id: operationId,
        source_box_code: sourceBoxCode, target_box_code: targetBoxCode,
        from_location_id: sourceLocation, to_location_id: targetLocation,
      };
      const common = {
        quantity, customerCode, skuCode,
        clientItemCode: text(line.client_item_code), productName: text(line.product_name),
        source: "functions_opening_inventory_transfer", occurredAt: now, entity: transfer,
      };
      createMovement(transaction, db, movementId(operationId, "transfer_out"), {
        ...common, type: "SAIDA", locationId: sourceLocation, beforeQty: sourceOnHand, afterQty: remaining,
      }, actor);
      createMovement(transaction, db, movementId(operationId, "transfer_in"), {
        ...common, type: "ENTRADA", locationId: targetLocation, beforeQty: targetBefore, afterQty: targetBefore + quantity,
      }, actor);
    }
    transaction.create(targetLineRef, {
      ...line, id: targetLineId, box_code: targetBoxCode, location_id: targetLocation,
      previous_opening_line_id: openingLineId, correction_reason: reason,
      corrected_by: actorPayload(actor), corrected_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    transaction.delete(lineRef);
    // Recalcular pelas linhas também retira da caixa os SKUs que saíram.
    for (const [boxRef, boxCode] of [[sourceBoxRef, sourceBoxCode], [targetBoxRef, targetBoxCode]] as const) {
      const rows = activeLines.filter((row) => row.id !== openingLineId && text(row.data.box_code).toUpperCase() === boxCode).map((row) => row.data);
      if (boxCode === targetBoxCode) rows.push(line);
      transaction.update(boxRef, {
        line_count: rows.length,
        unit_count: rows.reduce((sum, row) => sum + number(row.counted_qty), 0),
        total_cost: rows.reduce((sum, row) => sum + number(row.counted_qty) * number(row.unit_cost), 0),
        sku_codes: [...new Set(rows.map((row) => normalizedIdentity(row.sku_code)).filter(Boolean))],
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    transaction.update(sessionRef, { updated_at: FieldValue.serverTimestamp() });
    const event = createEvent(transaction, db, operationEventId(operationId, "opening_inventory_line_moved"), {
      type: "inventory.opening_line_moved", title: "Caixa do inventário corrigida",
      description: `${quantity} unidade(s) de ${skuCode}: ${sourceBoxCode} → ${targetBoxCode}. ${reason}`,
      severity: "attention", entity_type: "opening_inventory_line", entity_id: targetLineId,
      customer_code: customerCode,
      payload: {
        sku_code: skuCode, quantity,
        source_line_id: openingLineId, target_line_id: targetLineId,
        source_box_code: sourceBoxCode, target_box_code: targetBoxCode,
        source_location_id: sourceLocation, target_location_id: targetLocation,
        reason,
      },
    }, actor);
    const result = {
      ok: true, opening_line_id: targetLineId, previous_opening_line_id: openingLineId,
      source_box_code: sourceBoxCode, target_box_code: targetBoxCode,
      source_location_id: sourceLocation, target_location_id: targetLocation,
      sku_code: skuCode, quantity_moved: quantity, events: [event],
    };
    createOperationReceipt(transaction, operationRef, inputHash, "inventory.opening_line.move", targetLineId, actor, result);
    return result;
  });
}

export async function removeOpeningInventoryLineTransaction(
  db: Firestore,
  input: RemoveOpeningInventoryLineInput,
  actor: OperationalActor,
) {
  const customerCode = text(input.customer_code);
  const sessionId = safeDocId(input.session_id);
  const openingLineId = safeDocId(input.opening_line_id);
  if (!customerCode || !sessionId || !openingLineId) {
    throw new HttpsError(
      "invalid-argument",
      "Cliente, sessão e linha do inventário são obrigatórios.",
    );
  }
  if (sessionId !== openingInventorySessionDocumentId(customerCode)) {
    throw new HttpsError(
      "permission-denied",
      "A sessão não pertence ao cliente informado.",
    );
  }

  const operationId = `op_opening_inventory_remove_${digest({
    customer: customerCode,
    session: sessionId,
    line: openingLineId,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const sessionRef = db
    .collection(collections.openingInventorySessions)
    .doc(sessionId);
  const lineRef = db
    .collection(collections.openingInventoryLines)
    .doc(openingLineId);

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const [operationSnapshot, sessionSnapshot, lineSnapshot] =
      await Promise.all([
        transaction.get(operationRef),
        transaction.get(sessionRef),
        transaction.get(lineRef),
      ]);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;
    await assertInventoryOperationsEnabled(transaction, db);

    if (!sessionSnapshot.exists || text(sessionSnapshot.data()?.status) !== "open") {
      throw new HttpsError(
        "failed-precondition",
        "A linha só pode ser corrigida enquanto o inventário de abertura estiver ativo.",
      );
    }
    if (!lineSnapshot.exists) {
      throw new HttpsError("not-found", "Linha do inventário não encontrada.");
    }

    const line = lineSnapshot.data() ?? {};
    assertCatalogStock(DEFAULT_STOCK_ID, [line, sessionSnapshot.data()]);
    if (
      text(line.session_id) !== sessionId ||
      text(line.customer_code) !== customerCode
    ) {
      throw new HttpsError(
        "permission-denied",
        "A linha não pertence à sessão informada.",
      );
    }

    const skuCode = normalizedIdentity(line.sku_code);
    const clientItemCode = normalizedIdentity(line.client_item_code || skuCode);
    const locationId = text(line.location_id);
    const countedQty = number(line.counted_qty);
    const unitCost = number(line.unit_cost);
    const cycleCountId = safeDocId(text(line.cycle_count_id));
    const originalMovementId = safeDocId(text(line.movement_id));
    const boxCode = text(line.box_code).toUpperCase();
    const boxRef = boxCode ? db.collection("warehouse_boxes").doc(boxCode) : undefined;
    if (!skuCode || !clientItemCode || !locationId || !cycleCountId) {
      throw new HttpsError(
        "failed-precondition",
        "A linha não possui identidade operacional suficiente para ser corrigida.",
      );
    }

    const catalogKey = stockClientCodeKey(customerCode, DEFAULT_STOCK_ID, clientItemCode);
    const productRef = db
      .collection(collections.products)
      .doc(stockProductId(customerCode, DEFAULT_STOCK_ID, clientItemCode));
    const skuRef = db.collection(collections.skus).doc(safeDocId(skuCode));
    const projectionRef = db
      .collection(collections.clientInventory)
      .doc(clientScopedInventoryId(customerCode, skuCode));
    const cycleCountRef = db
      .collection(collections.cycleCounts)
      .doc(cycleCountId);
    const allOpeningLinesQuery = db
      .collection(collections.openingInventoryLines)
      .where("session_id", "==", sessionId);
    const [balanceRows, productSnapshot, skuSnapshot, projectionSnapshot, cycleSnapshot, openingLines, productsByCode, skusByCode] =
      await Promise.all([
        readRows(transaction, skuBalancesQuery(db, customerCode, skuCode)),
        transaction.get(productRef),
        transaction.get(skuRef),
        transaction.get(projectionRef),
        transaction.get(cycleCountRef),
        readRows(transaction, allOpeningLinesQuery),
        readRows(
          transaction,
          db.collection(collections.products).where("cod_cliente_key", "==", catalogKey).limit(10),
        ),
        readRows(
          transaction,
          db.collection(collections.skus).where("cod_cliente_key", "==", catalogKey).limit(10),
        ),
      ]);
    const boxSnapshot = boxRef ? await transaction.get(boxRef) : undefined;
    assertRowsInStock(balanceRows, DEFAULT_STOCK_ID);
    assertCatalogStock(DEFAULT_STOCK_ID, [boxSnapshot?.data(), productSnapshot.data(), skuSnapshot.data(), projectionSnapshot.data(), cycleSnapshot.data(), ...productsByCode.map(row => row.data), ...skusByCode.map(row => row.data)]);
    if (boxSnapshot?.get("status") === "committing") {
      throw new HttpsError("failed-precondition", "Retome e finalize a guarda da caixa antes de remover um lançamento confirmado.");
    }
    // Cartão solto (outro id, mesmo código do cliente) só sai se for deste
    // cliente (sem customer_code é do legado) e não tiver saldo no cadastro
    // nem no ledger. O saldo do SKU desta linha é o que a remoção zera.
    const strayCatalogRows = [...productsByCode, ...skusByCode].filter(
      (row) =>
        row.ref.path !== productRef.path &&
        row.ref.path !== skuRef.path &&
        recordOwner(row.data) === customerCode,
    );
    // Cartão de produto não guarda SKU: o saldo dele no ledger é o do código
    // do cliente, em qualquer outro SKU.
    const codeBalances = strayCatalogRows.length
      ? await readRows(
          transaction,
          db
            .collection(collections.stockBalances)
            .where("customer_code", "==", customerCode)
            .where("client_item_code", "==", clientItemCode),
        )
      : [];
    const codeHasOtherStock = codeBalances.some(
      (row) =>
        normalizedIdentity(row.data.sku_code) !== skuCode &&
        catalogRecordHasQuantity(row.data),
    );
    const strayHasStock = await Promise.all(
      strayCatalogRows.map(async (row) => {
        if (catalogRecordHasQuantity(row.data)) return true;
        const code = catalogSkuCode(row.data);
        if ((row.ref.parent.id === collections.products || !code) && codeHasOtherStock) {
          return true;
        }
        if (!code || normalizedIdentity(code) === skuCode) return false;
        const balances = await readRows(transaction, skuBalancesQuery(db, customerCode, code));
        return balances.some((balance) => catalogRecordHasQuantity(balance.data));
      }),
    );

    const targetBalances = balanceRows.filter(
      (row) => text(row.data.location_id) === locationId,
    );
    const balance = assertSingleBalance(targetBalances, skuCode, locationId);
    const balanceOnHand = number(balance.data.qty_on_hand);
    const balanceReserved = number(balance.data.qty_reserved);
    // Linha de caixa soma ao saldo da posição (várias caixas do mesmo SKU):
    // a correção subtrai a quantidade da linha em vez de zerar o saldo.
    const consistent = boxCode
      ? balanceReserved === 0 && balanceOnHand >= countedQty
      : balanceOnHand === countedQty &&
        balanceReserved === 0 &&
        text(balance.data.last_cycle_count_id) === cycleCountId;
    if (!consistent) {
      throw new HttpsError(
        "failed-precondition",
        "Este saldo já recebeu outra movimentação ou reserva. Faça um inventário cíclico em vez de remover a linha de abertura.",
      );
    }

    const otherActiveLines = openingLines.filter(
      (row) =>
        row.id !== openingLineId &&
        normalizedIdentity(row.data.sku_code) === skuCode &&
        text(row.data.status || "counted") === "counted",
    );
    const aggregateOnHand = balanceRows.reduce(
      (total, row) => total + number(row.data.qty_on_hand),
      0,
    );
    const aggregateReserved = balanceRows.reduce(
      (total, row) => total + number(row.data.qty_reserved),
      0,
    );
    const nextOnHand = aggregateOnHand - countedQty;
    if (nextOnHand < 0 || aggregateReserved > nextOnHand) {
      throw new HttpsError(
        "failed-precondition",
        "A correção deixaria o saldo inconsistente. Revise as movimentações antes de continuar.",
      );
    }

    const remainingAtLocation = balanceOnHand - countedQty;
    const balanceWrite: BalanceWrite = {
      ref: balance.ref,
      data: remainingAtLocation > 0 ? { qty_on_hand: remainingAtLocation } : null,
    };
    if (remainingAtLocation > 0) {
      transaction.update(balance.ref, {
        qty_on_hand: remainingAtLocation,
        qty_available: remainingAtLocation - balanceReserved,
        status: "available",
        updated_at: FieldValue.serverTimestamp(),
      });
    } else {
      transaction.delete(balance.ref);
    }
    if (boxRef && boxSnapshot?.exists) {
      transaction.update(boxRef, {
        line_count: FieldValue.increment(-1),
        unit_count: FieldValue.increment(-countedQty),
        total_cost: FieldValue.increment(-(countedQty * unitCost)),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    transaction.delete(lineRef);
    if (cycleSnapshot.exists) {
      transaction.update(cycleCountRef, {
        status: "reversed",
        reversed_by: actorPayload(actor),
        reversed_at: FieldValue.serverTimestamp(),
        reversal_operation_id: operationId,
      });
    }

    if (countedQty > 0) {
      createMovement(
        transaction,
        db,
        movementId(operationId, "opening_inventory_reversal"),
        {
          type: "SAIDA",
          quantity: countedQty,
          customerCode,
          skuCode,
          clientItemCode,
          productName: text(line.product_name) || skuCode,
          locationId,
          beforeQty: balanceOnHand,
          afterQty: remainingAtLocation,
          source: "functions_opening_inventory_reversal",
          occurredAt: new Date().toISOString(),
          entity: {
            reason: "Correção de linha do inventário de abertura",
            opening_inventory_session_id: sessionId,
            opening_inventory_line_id: openingLineId,
            reversed_cycle_count_id: cycleCountId,
            reversed_movement_id: originalMovementId || undefined,
            operational_operation_id: operationId,
          },
        },
        actor,
      );
    }

    const product = productSnapshot.data() ?? {};
    const sku = skuSnapshot.data() ?? {};
    const removeOpeningCatalog =
      nextOnHand === 0 &&
      otherActiveLines.length === 0 &&
      (text(product.opening_inventory_session_id) === sessionId ||
        text(sku.opening_inventory_session_id) === sessionId);
    // Cartões apagados vão no evento: os soltos têm id fora do código.
    const deletedCatalogRefs: DocumentReference<DocumentData>[] = [];
    if (removeOpeningCatalog) {
      // O id canônico é o código. Um cartão gravado com outro id e o mesmo
      // cod_cliente_key ficava para trás: o Estoque (que lista SKU) escondia,
      // e a Contagem travava em "sem SKU".
      if (productSnapshot.exists && recordOwner(product) === customerCode) deletedCatalogRefs.push(productRef);
      if (skuSnapshot.exists && recordOwner(sku) === customerCode) deletedCatalogRefs.push(skuRef);
      strayCatalogRows.forEach((row, index) => {
        if (!strayHasStock[index]) deletedCatalogRefs.push(row.ref);
      });
      for (const ref of deletedCatalogRefs) transaction.delete(ref);
    } else {
      if (productSnapshot.exists) {
        transaction.update(productRef, {
          estoque_btg: Math.max(0, number(product.estoque_btg) - countedQty),
          ...publishedMoneyDeletes(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      if (skuSnapshot.exists) {
        transaction.update(skuRef, {
          estoque_atual: nextOnHand,
          estoque_reservado: aggregateReserved,
          estoque_disponivel: nextOnHand - aggregateReserved,
          ...publishedMoneyDeletes(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
    }

    if (nextOnHand === 0 && aggregateReserved === 0) {
      if (projectionSnapshot.exists) transaction.delete(projectionRef);
    } else {
      setClientInventorySnapshot(transaction, db, {
        customerCode,
        skuCode,
        clientItemCode,
        productName: text(line.product_name) || skuCode,
        category: text(line.category) || undefined,
        barcode: text(line.barcode) || undefined,
        brand: text(line.brand) || undefined,
        size: text(line.size) || undefined,
        color: text(line.color) || undefined,
        photoUrls: stringList(line.photo_urls),
        unitCost,
        qtyOnHand: nextOnHand,
        qtyReserved: aggregateReserved,
        split: clientSplit(balancesAfter(balanceRows, [balanceWrite])),
      });
    }

    transaction.update(sessionRef, {
      line_count: FieldValue.increment(-1),
      unit_count: FieldValue.increment(-countedQty),
      total_cost: FieldValue.increment(-(countedQty * unitCost)),
      updated_at: FieldValue.serverTimestamp(),
    });
    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "opening_inventory_line_removed"),
      {
        type: "inventory.opening_line_removed",
        title: "Linha removida do inventário de abertura",
        description: `${text(line.product_name) || skuCode}: ${countedQty} unidade(s) retiradas para correção e novo lançamento.`,
        severity: "attention",
        entity_type: "opening_inventory_line",
        entity_id: openingLineId,
        customer_code: customerCode,
        payload: {
          sku_code: skuCode,
          client_item_code: clientItemCode,
          location_id: locationId,
          box_code: boxCode || undefined,
          counted_qty: countedQty,
          reversed_cycle_count_id: cycleCountId,
          reversed_movement_id: originalMovementId || undefined,
          deleted_catalog_docs: deletedCatalogRefs.length
            ? deletedCatalogRefs.map((ref) => ref.path)
            : undefined,
        },
      },
      actor,
    );
    const result = {
      ok: true,
      id: openingLineId,
      opening_line_id: openingLineId,
      status: "removed",
      sku_code: skuCode,
      client_item_code: clientItemCode,
      quantity_removed: countedQty,
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "inventory.opening_line.remove",
      openingLineId,
      actor,
      result,
    );
    return result;
  });
}

export async function createReturnReceiptTransaction(
  db: Firestore,
  input: CreateReturnReceiptInput,
  actor: OperationalActor,
) {
  const customerCode = text(input.customer_code);
  if (!customerCode) {
    throw new HttpsError("invalid-argument", "Cliente é obrigatório.");
  }
  if (!input.items.length) {
    throw new HttpsError(
      "invalid-argument",
      "Devolução precisa de ao menos uma linha.",
    );
  }

  const normalizedItems = input.items.map((item, index) => {
    const clientItemCode = normalizedIdentity(
      item.client_item_code || item.sku_code,
    );
    const skuCode = normalizedIdentity(item.sku_code || item.client_item_code);
    const productName = text(item.product_name || clientItemCode || skuCode);
    const quantity = requiredPositive(
      item.quantity,
      `Quantidade da linha ${index + 1}`,
    );
    if (!skuCode || !clientItemCode || !productName) {
      throw new HttpsError(
        "invalid-argument",
        `Linha ${index + 1} precisa de Cod. cliente, SKU e descrição do produto.`,
      );
    }
    return {
      ...item,
      line_number: number(item.line_number) || index + 1,
      sku_code: skuCode,
      client_item_code: clientItemCode,
      product_name: productName,
      condition: text(item.condition) || "return_received",
      unit_cost: number(item.unit_cost),
      quantity,
      notes: text(item.notes) || undefined,
    };
  });

  const clientCodeSeen = new Map<string, number>();
  for (const item of normalizedItems) {
    const key = normalizedIdentity(item.client_item_code);
    const previousLine = clientCodeSeen.get(key);
    if (previousLine) {
      throw new HttpsError(
        "invalid-argument",
        `Cod. cliente ${item.client_item_code} repetido nas linhas ${previousLine} e ${item.line_number}. Some a quantidade em uma única linha.`,
      );
    }
    clientCodeSeen.set(key, item.line_number);
  }

  const occurredAt = input.received_at ?? new Date().toISOString();
  const operationId = `op_return_create_${digest({
    customer: customerCode,
    nonce: input.idempotency_key,
  })}`;
  const returnId = `ret_${digest({ customer: customerCode, nonce: input.idempotency_key })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const returnRef = db.collection(collections.returns).doc(returnId);
  const quantityTotal = normalizedItems.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const stock = await readCustomerStock(transaction, db, customerCode, input.stock_id);
    const stockFields = { stock_id: stock.stock_id, stock_name: stock.name };
    if (normalizedItems.some(item => item.stock_id !== undefined && item.stock_id !== stock.stock_id)) {
      throw new HttpsError("invalid-argument", "Os itens da devolução devem pertencer ao estoque escolhido.");
    }
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);

    for (const item of normalizedItems) {
      const clientCode = text(item.client_item_code);
      const declaredSku = text(item.sku_code);
      const [byExternalSku, byExternalProduct, skuCodeSnapshot] = await Promise.all([
        readRows(
          transaction,
          db.collection(collections.skus).where("cod_cliente", "==", clientCode),
        ),
        readRows(
          transaction,
          db
            .collection(collections.products)
            .where("cod_cliente", "==", clientCode),
        ),
        transaction.get(db.collection(collections.skus).doc(safeDocId(declaredSku))),
      ]);
      const skuRows = byExternalSku.filter(row => stockIdOf(row.data) === stock.stock_id);
      const productRows = byExternalProduct.filter(row => stockIdOf(row.data) === stock.stock_id);
      if (skuCodeSnapshot.exists) assertCatalogStock(stock.stock_id, [skuCodeSnapshot.data()]);
      assertCatalogOwnedBy(
        customerCode,
        [...productRows.map((row) => row.data), ...skuRows.map((row) => row.data)],
        `O código ${clientCode}`,
      );
      assertCatalogOwnedBy(
        customerCode,
        [skuCodeSnapshot.exists ? skuCodeSnapshot.data() : undefined],
        `O SKU ${declaredSku}`,
      );
      const existingSkuCodes = new Set(
        skuRows
          .map((row) => text(row.data.cod_btg || row.data.sku_code || row.data.cod_sku))
          .filter(Boolean),
      );
      if (!skuRows.length && !productRows.length && !skuCodeSnapshot.exists) {
        throw new HttpsError(
          "failed-precondition",
          `Cod. cliente ${clientCode} não existe no cadastro. Cadastre o produto pelo Recebimento antes de registrar devolução.`,
        );
      }
      if (existingSkuCodes.size > 0 && !existingSkuCodes.has(declaredSku)) {
        throw new HttpsError(
          "failed-precondition",
          `Cod. cliente ${clientCode} já existe com SKU ${[...existingSkuCodes].join(", ")}. Use o SKU cadastrado para evitar duplicidade.`,
        );
      }
      if (skuCodeSnapshot.exists) {
        const skuData = skuCodeSnapshot.data() ?? {};
        const skuClientCode = text(skuData.cod_cliente || skuData.client_item_code);
        if (skuClientCode && skuClientCode !== clientCode) {
          throw new HttpsError(
            "failed-precondition",
            `SKU ${declaredSku} pertence ao Cod. cliente ${skuClientCode}. Revise antes de registrar a devolução.`,
          );
        }
      }
    }

    transaction.create(
      returnRef,
      compact({
        id: returnId,
        customer_code: customerCode,
        ...stockFields,
        source: text(input.source) || "cliente",
        reference: text(input.reference) || undefined,
        notes: text(input.notes) || undefined,
        status: "received",
        item_count: normalizedItems.length,
        qty_total: quantityTotal,
        qty_pending_disposition: quantityTotal,
        received_at: occurredAt,
        created_by: actorPayload(actor),
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );

    const returnItemIds = normalizedItems.map((item, index) => {
      const lineNumber = index + 1;
      const itemId = `reti_${safeDocId(returnId)}_${String(lineNumber).padStart(2, "0")}`;
      transaction.create(
        db.collection(collections.returnItems).doc(itemId),
        compact({
          id: itemId,
          return_id: returnId,
          customer_code: customerCode,
          ...stockFields,
          line_number: lineNumber,
          sku_code: item.sku_code,
          client_item_code: item.client_item_code,
          product_name: item.product_name,
          quantity: item.quantity,
          unit_cost: item.unit_cost || undefined,
          condition: item.condition,
          notes: item.notes,
          status: "pending_disposition",
          disposition: "pending",
          source: "wms_return",
          received_at: occurredAt,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
      return itemId;
    });

    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "return_received"),
      {
        type: "return.received",
        title: "Devolução recebida para triagem",
        description:
          text(input.notes) ||
          `${normalizedItems.length} linha(s), ${quantityTotal} unidade(s) aguardando disposição física.`,
        severity: "attention",
        entity_type: "return",
        entity_id: returnId,
        customer_code: customerCode,
        ...stockFields,
        payload: {
          return_id: returnId,
          reference: text(input.reference) || undefined,
          source: text(input.source) || "cliente",
          item_count: normalizedItems.length,
          qty_total: quantityTotal,
          items: normalizedItems.map((item) => ({
            sku_code: item.sku_code,
            client_item_code: item.client_item_code,
            product_name: item.product_name,
            quantity: item.quantity,
          })),
        },
      },
      actor,
    );

    const result = {
      ok: true,
      id: returnId,
      return_id: returnId,
      return_item_ids: returnItemIds,
      status: "received",
      item_count: normalizedItems.length,
      qty_total: quantityTotal,
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "return.create",
      returnId,
      actor,
      result,
    );
    return result;
  });
}

export async function setReturnDispositionTransaction(
  db: Firestore,
  input: SetReturnDispositionInput,
  actor: OperationalActor,
) {
  const returnItemId = text(input.return_item_id);
  const disposition = text(input.disposition) as SetReturnDispositionInput["disposition"];
  if (
    !returnItemId ||
    !["available", "damaged", "quarantine", "discard"].includes(disposition)
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Item de devolução e disposição válida são obrigatórios.",
    );
  }
  const locationId = text(input.location_id);
  if (disposition === "available" && !locationId) {
    throw new HttpsError(
      "invalid-argument",
      "Informe o endereço físico para devolver o item ao estoque disponível.",
    );
  }
  if (disposition !== "available" && !text(input.notes)) {
    throw new HttpsError(
      "invalid-argument",
      "Informe a nota da triagem para avaria, quarentena ou descarte.",
    );
  }

  const occurredAt = input.occurred_at ?? new Date().toISOString();
  const operationId = `op_return_disposition_${digest({
    returnItemId,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const returnItemRef = db.collection(collections.returnItems).doc(returnItemId);

  return db.runTransaction(async (transaction) => {
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);

    const returnItemSnapshot = await transaction.get(returnItemRef);
    if (!returnItemSnapshot.exists) {
      throw new HttpsError("not-found", "Item de devolução não encontrado.");
    }
    const item = returnItemSnapshot.data() ?? {};
    const status = text(item.status);
    if (status === "disposition_set" || text(item.disposition) !== "pending") {
      throw new HttpsError(
        "failed-precondition",
        "Este item de devolução já possui disposição registrada.",
      );
    }
    if (input.expected_status && status !== input.expected_status) {
      throw new HttpsError(
        "failed-precondition",
        `Item está em ${status || "status aberto"}, esperado ${input.expected_status}. Atualize a tela antes de continuar.`,
      );
    }

    const returnId = text(item.return_id);
    const returnRef = db.collection(collections.returns).doc(returnId);
    const returnSnapshot = await transaction.get(returnRef);
    if (!returnSnapshot.exists) {
      throw new HttpsError("failed-precondition", "Cabeçalho da devolução não encontrado.");
    }
    const rawPendingDisposition = number(
      returnSnapshot.data()?.qty_pending_disposition,
    );

    const customerCode = text(item.customer_code);
    await assertLegacyStockWritable(transaction, db, customerCode);
    const stockId = stockIdOf(item);
    const skuCode = text(item.sku_code);
    if (stockIdOf(returnSnapshot.data()) !== stockId) throw new HttpsError("failed-precondition", "O item pertence a outro estoque.");
    const clientItemCode = text(item.client_item_code) || undefined;
    const productName = text(item.product_name) || skuCode;
    const quantity = requiredPositive(item.quantity, "Quantidade devolvida");
    const currentPendingDisposition =
      rawPendingDisposition > 0 ? rawPendingDisposition : quantity;
    const unitCost = number(input.unit_cost || item.unit_cost);
    let movementIdValue: string | undefined;
    let stockBalanceId: string | undefined;
    let beforeOnHand = 0;
    let afterOnHand = 0;

    const periodRequestId = stockId === DEFAULT_STOCK_ID && eventPeriodsEnabled() ? text(item.event_period_request_id) : "";
    const commitment = periodRequestId
      ? await transaction.get(eventReservationRef(db, periodRequestId, skuCode))
      : null;
    if (commitment && (!commitment.exists || stockIdOf(commitment.data()) !== DEFAULT_STOCK_ID || commitment.get("customer_code") !== customerCode ||
      number(commitment.get("pending_disposition_qty")) < quantity)) {
      throw new HttpsError("failed-precondition", `O retorno de ${skuCode} diverge da reserva do evento.`);
    }

    if (disposition === "available") {
      const balanceRows = await readRows(
        transaction,
        exactBalanceQuery(db, customerCode, skuCode, locationId),
      );
      if (balanceRows.length > 1) {
        throw new HttpsError(
          "failed-precondition",
          `Mais de um saldo existe para SKU ${skuCode} no local ${locationId}.`,
        );
      }
      const balanceRow = balanceRows[0];
      // Os outros locais do SKU: o portal conta o disponível de todos eles.
      const skuRows = await readRows(
        transaction,
        skuBalancesQuery(db, customerCode, skuCode),
      );
      assertRowsInStock(skuRows, stockId);
      const returnCatalogTargets = await resolveCatalogAggregateTargets(
        transaction,
        db,
        skuCode,
        clientItemCode,
        { customerCode, stockId },
      );
      beforeOnHand = number(balanceRow?.data.qty_on_hand);
      const beforeReserved = number(balanceRow?.data.qty_reserved);
      afterOnHand = beforeOnHand + quantity;
      stockBalanceId =
        balanceRow?.id ?? safeDocId(`bal_${customerCode}__${skuCode}__${locationId}`);
      const balancePayload = compact({
        id: stockBalanceId,
        customer_code: customerCode,
        stock_id: stockId,
        sku_code: skuCode,
        client_item_code: clientItemCode,
        product_name: productName,
        location_id: locationId,
        qty_on_hand: afterOnHand,
        qty_reserved: beforeReserved,
        qty_available: afterOnHand - beforeReserved,
        status: "available",
        source: "functions_return_disposition",
        updated_at: FieldValue.serverTimestamp(),
      });
      const balanceRef =
        balanceRow?.ref ??
        db.collection(collections.stockBalances).doc(stockBalanceId);
      if (balanceRow) {
        transaction.update(balanceRow.ref, {
          ...balancePayload,
          ...publishedMoneyDeletes(),
        });
      } else {
        transaction.create(balanceRef, {
          ...balancePayload,
          created_at: FieldValue.serverTimestamp(),
        });
      }

      movementIdValue = movementId(operationId, "return_available");
      createMovement(
        transaction,
        db,
        movementIdValue,
        {
          type: "ENTRADA",
          stockId,
          quantity,
          customerCode,
          skuCode,
          clientItemCode,
          productName,
          locationId,
          beforeQty: beforeOnHand,
          afterQty: afterOnHand,
          source: "functions_return_disposition",
          occurredAt,
          entity: {
            return_id: returnId,
            return_item_id: returnItemId,
            disposition,
            operational_operation_id: operationId,
          },
        },
        actor,
      );
      updateClientInventory(transaction, db, {
        stockId,
        customerCode,
        skuCode,
        clientItemCode,
        productName,
        unitCost,
        onHandDelta: quantity,
        split: clientSplit(
          balancesAfter(skuRows, [{ ref: balanceRef, data: balancePayload }]),
        ),
      });
      applyCatalogStockAggregates(transaction, returnCatalogTargets, {
        onHand: quantity,
        cost: quantity * unitCost,
      });
    }

    if (commitment) {
      const date = eventToday(new Date(text(item.received_at)));
      transaction.update(commitment.ref, {
        pending_disposition_qty: FieldValue.increment(-quantity),
        ...(disposition === "available"
          ? { returns: [...(commitment.get("returns") ?? []), { date, quantity }] }
          : { written_off_qty: FieldValue.increment(quantity) }),
      });
      touchEventCalendar(transaction, db, customerCode, skuCode);
    }
    transaction.update(returnItemRef, compact({
      disposition,
      status: "disposition_set",
      location_id: disposition === "available" ? locationId : undefined,
      unit_cost: unitCost || undefined,
      movement_id: movementIdValue,
      stock_balance_id: stockBalanceId,
      disposition_notes: text(input.notes) || undefined,
      disposition_by: actorPayload(actor),
      disposition_at: occurredAt,
      updated_at: FieldValue.serverTimestamp(),
    }));
    const nextPendingDisposition = Math.max(
      0,
      currentPendingDisposition - quantity,
    );
    transaction.update(returnRef, compact({
      status: nextPendingDisposition === 0 ? "completed" : "in_disposition",
      last_disposition: disposition,
      last_disposition_at: occurredAt,
      qty_pending_disposition: nextPendingDisposition,
      completed_at:
        nextPendingDisposition === 0 ? FieldValue.serverTimestamp() : undefined,
      updated_at: FieldValue.serverTimestamp(),
    }));

    const dispositionLabel =
      disposition === "available"
        ? "voltou para disponível"
        : disposition === "damaged"
          ? "avaria"
          : disposition === "quarantine"
            ? "quarentena"
            : "descarte";
    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "return_disposition"),
      {
        type: "return.disposition_set",
        title: "Disposição de devolução registrada",
        description: `${productName} (${quantity} un.) ${dispositionLabel}.`,
        severity: disposition === "available" ? "info" : "attention",
        entity_type: "return_item",
        entity_id: returnItemId,
        customer_code: customerCode,
        stock_id: stockId,
        payload: {
          return_id: returnId,
          return_item_id: returnItemId,
          return_status:
            nextPendingDisposition === 0 ? "completed" : "in_disposition",
          disposition,
          sku_code: skuCode,
          client_item_code: clientItemCode,
          product_name: productName,
          quantity,
          location_id: locationId || undefined,
          movement_id: movementIdValue,
          stock_balance_id: stockBalanceId,
          qty_before: disposition === "available" ? beforeOnHand : undefined,
          qty_after: disposition === "available" ? afterOnHand : undefined,
          qty_pending_disposition: nextPendingDisposition,
          notes: text(input.notes) || undefined,
        },
      },
      actor,
    );

    const result = {
      ok: true,
      id: returnItemId,
      return_item_id: returnItemId,
      return_id: returnId,
      disposition,
      movement_id: movementIdValue,
      stock_balance_id: stockBalanceId,
      qty_before: disposition === "available" ? beforeOnHand : undefined,
      qty_after: disposition === "available" ? afterOnHand : undefined,
      return_status:
        nextPendingDisposition === 0 ? "completed" : "in_disposition",
      qty_pending_disposition: nextPendingDisposition,
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "return.disposition",
      returnItemId,
      actor,
      result,
    );
    return result;
  });
}

export async function emitImmutableEvent(
  db: Firestore,
  input: OperationalEventInput,
  actor: OperationalActor,
) {
  const id = input.dedupe_key
    ? safeDocId(input.dedupe_key)
    : `evt_${digest({ nonce: randomUUID() })}`;
  const ref = db.collection(collections.events).doc(id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists) {
      const data = snapshot.data() ?? {};
      if (
        input.dedupe_key &&
        data.dedupe_hash &&
        data.dedupe_hash !== digest(input, 64)
      ) {
        throw new HttpsError(
          "already-exists",
          "A chave de deduplicação do evento já foi usada com outro conteúdo.",
        );
      }
      return eventSummaryFromData(id, data);
    }
    return createEvent(transaction, db, id, input, actor);
  });
}

type ReservedBalances = Map<string, { row: Row; quantity: number; qtyOnHand: number; qtyReserved: number }>;

function itemsBySku(items: OperationalRequestItem[]) {
  const reservedBySku = new Map<
    string,
    OperationalRequestItem & { quantity: number }
  >();
  for (const item of items) {
    const skuCode = text(item.sku_code);
    const current = reservedBySku.get(skuCode);
    reservedBySku.set(skuCode, {
      ...(current ?? item),
      quantity: number(current?.quantity) + number(item.quantity),
    });
  }
  return reservedBySku;
}

async function readOrderBalances(transaction: Transaction, db: Firestore, customerCode: string, skuCode: string, stockId: string) {
  const rows = await readRows(
    transaction,
    skuBalancesQuery(db, customerCode, skuCode),
  );
  assertRowsInStock(rows, stockId);
  const locationIds = rows.map((row) => text(row.data.location_id));
  if (locationIds.some((locationId) => !locationId)) {
    throw new HttpsError(
      "failed-precondition",
      `Há saldo interno do SKU ${skuCode} sem localização física.`,
    );
  }
  if (new Set(locationIds).size !== locationIds.length) {
    throw new HttpsError(
      "failed-precondition",
      `Há saldos físicos duplicados para o SKU ${skuCode}.`,
    );
  }
  return rows.sort((a, b) => text(a.data.location_id).localeCompare(text(b.data.location_id)));
}

async function checkPermanentAvailability(
  transaction: Transaction, db: Firestore, customerCode: string, skuCode: string, quantity: number, rows: Row[],
  expeditionWithdrawal = 0, showSourceBalance = true,
) {
  const availability = await readEventAvailability(transaction, db, {
    customerCode, skuCode, quantity, freeStock: clientSplit(rows).qty_available, freeInExpedition: expeditionFree(rows), expeditionWithdrawal,
    period: { separation_date: eventToday(), return_date: "9999-12-31" }, returnBufferDays: 0,
  });
  // A falta física sem evento conserva a explicação do alocador (inclusive o local solicitado).
  if (availability.conflicts.length) {
    if (!showSourceBalance && quantity > availability.available) throw unavailableForReplenishment(skuCode);
    assertEventAvailable(skuCode, quantity, availability);
  }
}

function unavailableForReplenishment(sku: string) {
  return new HttpsError("failed-precondition", `A origem não pode atender a quantidade solicitada para ${sku}.`);
}

async function allocatePhysicalStock(
  transaction: Transaction, db: Firestore, customerCode: string, items: OperationalRequestItem[],
  balanceRowsBySku: Map<string, Row[]>, reservedBalances: ReservedBalances, allocations: StockAllocation[],
  showSourceBalance = true,
) {
  const ledgerEntries = await ledgerEntriesForOrder(
    transaction,
    db,
    customerCode,
    balanceRowsBySku,
    items,
  );

  items.forEach((item, itemIndex) => {
    const skuCode = text(item.sku_code);
    const requestedLocation = text(item.location_id);
    const candidateRows = byOldestFreeDate(
      orderableBalanceRows(
        balanceRowsBySku.get(skuCode) ?? [],
        requestedLocation,
      ),
      ledgerEntries.get(skuCode),
      (locationId) =>
        reservedBalances.get(
          balanceKey(customerCode, skuCode, locationId),
        )?.quantity ?? 0,
    );
    let remaining = number(item.quantity);
    let availableTotal = 0;

    for (const row of candidateRows) {
      const locationId = text(row.data.location_id);
      const key = balanceKey(customerCode, skuCode, locationId);
      const existing = reservedBalances.get(key);
      const qtyOnHand = existing?.qtyOnHand ?? number(row.data.qty_on_hand);
      const qtyReserved =
        existing?.qtyReserved ?? number(row.data.qty_reserved);
      const alreadyAllocated = existing?.quantity ?? 0;
      const available = qtyOnHand - qtyReserved - alreadyAllocated;
      if (qtyOnHand < 0 || qtyReserved < 0 || qtyReserved > qtyOnHand) {
        throw new HttpsError(
          "failed-precondition",
          `Saldo interno inconsistente para o SKU ${skuCode}.`,
        );
      }
      availableTotal += Math.max(0, available);
      if (remaining <= 0 || available <= 0) continue;
      const allocated = Math.min(remaining, available);
      reservedBalances.set(key, {
        row,
        quantity: alreadyAllocated + allocated,
        qtyOnHand,
        qtyReserved,
      });
      allocations.push({
        item,
        clientLineNumber: number(item.line_number) || itemIndex + 1,
        row,
        locationId,
        quantity: allocated,
      });
      remaining -= allocated;
    }

    if (remaining > 0) {
      if (!showSourceBalance) throw unavailableForReplenishment(skuCode);
      throw new HttpsError(
        "failed-precondition",
        `Saldo insuficiente para o SKU ${skuCode}. Disponível: ${availableTotal}; solicitado: ${item.quantity}.`,
      );
    }
  });
}

function commitPhysicalStock(
  transaction: Transaction, db: Firestore, customerCode: string, items: OperationalRequestItem[],
  balanceRowsBySku: Map<string, Row[]>, reservedBalances: ReservedBalances, catalogTargets: Map<string, CatalogAggregateTarget>, stockId: string,
) {
  for (const balance of reservedBalances.values()) {
    const nextReserved = balance.qtyReserved + balance.quantity;
    transaction.update(balance.row.ref, {
      qty_reserved: nextReserved,
      qty_available: balance.qtyOnHand - nextReserved,
      updated_at: FieldValue.serverTimestamp(),
    });
  }
  const reservedAfter = [...reservedBalances.values()].map((balance) => ({
    row: balance.row,
    reservedAfter: balance.qtyReserved + balance.quantity,
  }));

  for (const [skuCode, item] of itemsBySku(items)) {
    const skuRows = balanceRowsBySku.get(skuCode) ?? [];
    const after = balancesAfter(skuRows, reservationWrites(skuRows, reservedAfter));
    const qtyOnHand = skuRows.reduce((sum, row) => sum + number(row.data.qty_on_hand), 0);
    const qtyReserved = after.reduce((sum, row) => sum + number(row.data.qty_reserved), 0);
    const source = skuRows[0]?.data ?? {};
    setClientInventorySnapshot(transaction, db, {
      customerCode,
      skuCode,
      stockId,
      clientItemCode:
        item.client_item_code ?? text(source.client_item_code) ?? undefined,
      productName:
        item.product_name ?? text(source.product_name) ?? undefined,
      category: text(source.category) || undefined,
      unitCost: number(item.unit_cost) || number(source.unit_cost),
      qtyOnHand,
      qtyReserved,
      split: clientSplit(after),
    });
    // A aprovação que reaproveita reservas físicas do envio não soma as peças outra vez.
    if (reservedBalances.size) applyCatalogStockAggregates(transaction, catalogTargets.get(skuCode) ?? {}, { reserved: item.quantity });
  }
}

function createPickLines(
  transaction: Transaction, db: Firestore,
  { customerCode, orderId, orderNumber, pickTaskId, requestId, stockFields }: {
    customerCode: string; orderId: string; orderNumber: string; pickTaskId: string; requestId: string; stockFields: { stock_id: string; stock_name?: string };
  },
  allocations: StockAllocation[],
) {
  allocations.forEach((allocation, index) => {
    const item = allocation.item;
    const lineNumber = index + 1;
    const lineId = `${safeDocId(orderId)}_${String(lineNumber).padStart(2, "0")}`;
    const common = compact({
      customer_code: customerCode,
      ...stockFields,
      order_id: orderId,
      order_number: orderNumber,
      line_number: lineNumber,
      sku_code: item.sku_code,
      client_item_code: item.client_item_code,
      product_name: item.product_name ?? item.sku_code,
      unit_cost: item.unit_cost,
      location_id: allocation.locationId,
      client_line_number: allocation.clientLineNumber,
      requested_qty: allocation.quantity,
      allocated_qty: allocation.quantity,
      picked_qty: 0,
      status: "open",
      source: "customer_request",
      customer_request_id: requestId,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    transaction.create(
      db.collection(collections.orderItems).doc(`oit_${lineId}`),
      { id: `oit_${lineId}`, ...common },
    );
    if (allocation.reservationRow) {
      transaction.update(allocation.reservationRow.ref, {
        ...common,
        reserved_qty: allocation.quantity,
        status: "reserved",
        updated_at: FieldValue.serverTimestamp(),
      });
    } else {
      transaction.create(
        db.collection(collections.stockReservations).doc(`res_${lineId}`),
        {
          id: `res_${lineId}`,
          ...common,
          reserved_qty: allocation.quantity,
          status: "reserved",
        },
      );
    }
    transaction.create(
      db.collection(collections.pickLines).doc(`pli_${lineId}`),
      compact({
        id: `pli_${lineId}`,
        customer_code: customerCode,
        ...stockFields,
        pick_task_id: pickTaskId,
        order_id: orderId,
        order_number: orderNumber,
        line_number: lineNumber,
        sku_code: item.sku_code,
        client_item_code: item.client_item_code,
        product_name: item.product_name ?? item.sku_code,
        location_id: allocation.locationId,
        client_line_number: allocation.clientLineNumber,
        qty_to_pick: allocation.quantity,
        qty_picked: 0,
        status: "open",
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
  });
}

/** Endereçar na transição planned → in_progress: as prateleiras podem mudar até este instante. */
async function startScheduledPick(
  transaction: Transaction, db: Firestore, request: Row,
  ids: { customerCode: string; orderId: string; orderNumber: string; pickTaskId: string; requestId: string },
) {
  // A preferência de local de um pedido antigo adotado não fixa a peça na prateleira.
  const items = normalizeStoredItems(request.data).map(({ location_id: _previousLocation, ...item }) => item);
  const grouped = itemsBySku(items);
  const balances = new Map<string, Row[]>();
  const targets = new Map<string, CatalogAggregateTarget>();
  const calendar = [];
  const today = eventToday();
  for (const [skuCode, item] of grouped) {
    const ref = eventReservationRef(db, request.id, skuCode);
    const stored = (await transaction.get(ref)).data();
    if (!stored || stockIdOf(request.data) !== DEFAULT_STOCK_ID || stockIdOf(stored) !== DEFAULT_STOCK_ID || stored.status !== "scheduled" || stored.quantity !== item.quantity || stored.customer_code !== ids.customerCode) {
      throw new HttpsError("failed-precondition", `A reserva do evento para ${skuCode} não confere com o pedido.`);
    }
    // Antecipar o início também antecipa o compromisso. Nunca ocupe uma data de outro evento.
    const separationDate = today < stored.separation_date ? today : stored.separation_date;
    const rows = await readOrderBalances(transaction, db, ids.customerCode, skuCode, DEFAULT_STOCK_ID);
    const availability = await readEventAvailability(transaction, db, {
      customerCode: ids.customerCode, skuCode, quantity: item.quantity, freeStock: clientSplit(rows).qty_available,
      freeInExpedition: expeditionFree(rows),
      period: { separation_date: separationDate, return_date: today > stored.return_date ? today : stored.return_date },
      returnBufferDays: stored.return_buffer_days, excludeRequestId: request.id, today,
    });
    assertEventAvailable(skuCode, item.quantity, availability);
    balances.set(skuCode, rows);
    targets.set(skuCode, await resolveCatalogAggregateTargets(transaction, db, skuCode, item.client_item_code));
    calendar.push({ ref, skuCode, quantity: item.quantity, separationDate });
  }
  const reserved: ReservedBalances = new Map();
  const allocations: StockAllocation[] = [];
  await allocatePhysicalStock(transaction, db, ids.customerCode, items, balances, reserved, allocations);
  commitPhysicalStock(transaction, db, ids.customerCode, items, balances, reserved, targets, DEFAULT_STOCK_ID);
  createPickLines(transaction, db, { ...ids, stockFields: { stock_id: DEFAULT_STOCK_ID, stock_name: text(request.data.stock_name) || undefined } }, allocations);
  for (const entry of calendar) {
    transaction.update(entry.ref, {
      separation_date: entry.separationDate, physical_qty: entry.quantity, status: "picking", updated_at: FieldValue.serverTimestamp(),
    });
    touchEventCalendar(transaction, db, ids.customerCode, entry.skuCode);
  }
  transaction.update(request.ref, { stock_reservation_status: "picking", updated_at: FieldValue.serverTimestamp() });
  transaction.set(db.collection(collections.clientRequestStatus).doc(request.id), { stock_reservation_status: "picking" }, { merge: true });
  return allocations.length;
}

export async function createCustomerRequestTransaction(
  db: Firestore,
  pedido: CreateOperationalRequestInput,
  actor: OperationalActor,
) {
  return db.runTransaction((transaction) =>
    createCustomerRequestInTransaction(transaction, db, pedido, actor),
  );
}

/**
 * A solicitação dentro da transação de quem chama: a de
 * createCustomerRequestTransaction ou a do envio da edição do evento
 * (domain/eventos/envio.ts, eventos parte 6), que cria a solicitação junto
 * com o envio. O recibo op_request_…, a abertura, a reserva, a numeração, a
 * solicitação, a projeção do portal e o evento. Todas as leituras vêm antes
 * da primeira escrita, e quem chama não lê depois dela.
 */
export async function createCustomerRequestInTransaction(
  transaction: Transaction,
  db: Firestore,
  pedido: CreateOperationalRequestInput,
  actor: OperationalActor,
  replenishment?: { destinationStockId: string },
) {
  const localReplenishment = replenishment !== undefined;
  const kind = requestType(pedido.type);
  const freightInput = requestFreightFields.safeParse(pedido);
  if (!freightInput.success) {
    throw new HttpsError("invalid-argument", requestFreightIssue(freightInput.error.issues[0]?.path[0]) ?? "Confira os dados de entrega.");
  }
  const freight = freightInput.data;
  if ((freight.order_purpose || freight.destination_state || freight.destination_postal_code) && (!kind.outbound || pedido.event_edition_id)) {
    throw new HttpsError("invalid-argument", "A finalidade, a UF e o CEP de entrega são dados do pedido de saída do estoque.");
  }
  // Pedidos antigos conservam os campos ausentes. Nos novos, só aproveite UF/CEP inequívocos do endereço.
  const address = freight.order_purpose && !localReplenishment ? explicitDestination(pedido.destination) : null;
  const deliveryFields = {
    order_purpose: localReplenishment ? "store_replenishment" : freight.order_purpose,
    destination_state: freight.destination_state ?? address?.state ?? undefined,
    destination_postal_code: freight.destination_postal_code ?? address?.postal ?? undefined,
  };
  // O pedido de saída não leva custo: o preço do SKU é a base do ad valorem
  // do faturamento, e quem pede, o cliente inclusive, não o muda. O custo
  // entra pelo recebimento, pela contagem e pelo movimento manual.
  const input: CreateOperationalRequestInput = kind.outbound
    ? { ...pedido, items: pedido.items.map(({ unit_cost: _custo, ...item }) => item) }
    : pedido;
  // A edição enviada fica em revisão. O compromisso nasce na confirmação.
  const awaitsEventConfirmation = kind.outbound && !!input.event_edition_id && eventPeriodsEnabled();
  const reserveNow = kind.outbound && !awaitsEventConfirmation;
  const nonce = input.idempotency_key;
  const key = { customer: input.customer_code, nonce, ...(localReplenishment ? { local_depot: true } : {}) };
  const requestId = `creq_${digest(key)}`;
  const operationId = `op_request_${digest(key)}`;
  const inputHash = digest({ ...pedido, ...freight }, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const requestRef = db.collection(collections.customerRequests).doc(requestId);
  const total = input.items.reduce(
    (sum, item) => sum + number(item.quantity),
    0,
  );
  const description = input.description ?? "";
  const eventId = operationEventId(operationId, "request_created");

  await assertLegacyStockWritable(transaction, db, input.customer_code);
  // A chamada pública exige acesso à origem. Para abastecer um depósito, a transação
  // autoriza o operador no destino e aceita somente a origem daquela relação.
  if (replenishment) {
    const grant = await assertLocalDepot(transaction, db, actor, input.customer_code, replenishment.destinationStockId, "operate");
    if (grant.source_stock_id !== input.stock_id)
      throw new HttpsError("permission-denied", "Este estoque não abastece o depósito solicitado.");
  }
  const stock = actor.role === "cliente" && !replenishment
    ? await assertStockAccess(transaction, db, { ...actor, uid: actor.stockAccessUid ?? actor.uid }, input.customer_code, input.stock_id)
    : await readCustomerStock(transaction, db, input.customer_code, input.stock_id);
  const showSourceBalance = !replenishment || await canReadDepotSource(
    transaction, db, actor, input.customer_code, replenishment.destinationStockId, stock.stock_id,
  );
  const stockFields = { stock_id: stock.stock_id, stock_name: stock.name };
  if (input.items.some((item) => item.stock_id !== undefined && item.stock_id !== stock.stock_id)) {
    throw new HttpsError("invalid-argument", "Todos os itens do pedido devem pertencer ao mesmo estoque.");
  }

  if (input.event_edition_id && stock.stock_id !== DEFAULT_STOCK_ID) throw new HttpsError("failed-precondition", "O pedido de um evento usa o estoque original.");
  const operationSnapshot = await transaction.get(operationRef);
  const previous = operationResult<Record<string, unknown>>(
    operationSnapshot,
    inputHash,
  );
  if (previous) return previous;

  if (kind.inbound && actor.role === "cliente") {
    if (input.items.some((item) => !quantidadeDeEnvioValida(item.quantity))) {
      throw new HttpsError("invalid-argument", erroQuantidadeDeEnvio);
    }
    const erroChegada = problemaDaChegadaDoAviso(input.due_at, hojeNoPortal());
    if (erroChegada) throw new HttpsError("invalid-argument", erroChegada);
  }

  const numberPrefix = requestNumberPrefix(input.type);
  const requestNumber = await reserveRequestNumber(transaction, db, input.customer_code, numberPrefix);

  const reservedBalances: ReservedBalances = new Map();
  const allocations: StockAllocation[] = [];
  const balanceRowsBySku = new Map<string, Row[]>();
  const requestCatalogTargets = new Map<string, CatalogAggregateTarget>();

  if (kind.outbound) {
    const inventoryControl = await assertInventoryOperationsEnabled(
      transaction,
      db,
    );
    // Cada cliente segue a própria abertura (domain/customer-scope.ts).
    const requestCustomer = text(input.customer_code);
    const openingSession = stock.stock_id !== DEFAULT_STOCK_ID || openingUsesGlobalControl(requestCustomer)
      ? undefined
      : (
          await transaction.get(
            db
              .collection(collections.openingInventorySessions)
              .doc(openingInventorySessionDocumentId(requestCustomer)),
          )
        ).data();
    if (
      stock.stock_id === DEFAULT_STOCK_ID && openingInventoryBlocksOutbound({
        customerCode: requestCustomer,
        control: inventoryControl,
        session: openingSession,
      })
    ) {
      throw new HttpsError(
        "failed-precondition",
        "O estoque ainda está em inventário de abertura. Pedidos serão liberados após a conferência final da Dutelog.",
        { code: "OPENING_INVENTORY_REQUIRED" },
      );
    }

    if (!input.items.length) {
      throw new HttpsError(
        "invalid-argument",
        "Pedido do estoque precisa de ao menos um item.",
      );
    }

    const uniqueSkus = [
      ...new Set(input.items.map((item) => text(item.sku_code))),
    ];
    if (uniqueSkus.some((skuCode) => !skuCode)) {
      throw new HttpsError(
        "invalid-argument",
        "Cada item do pedido deve informar sku_code.",
      );
    }
    for (const skuCode of uniqueSkus) {
      balanceRowsBySku.set(skuCode, await readOrderBalances(transaction, db, input.customer_code, skuCode, stock.stock_id));
    }

    for (const item of input.items) {
      const code = normalizedIdentity(item.client_item_code);
      const rows = balanceRowsBySku.get(text(item.sku_code)) ?? [];
      const known = rows.map(row => normalizedIdentity(row.data.client_item_code)).filter(Boolean);
      if (code && known.length && !known.includes(code)) throw new HttpsError("failed-precondition", "O código do item não corresponde ao SKU deste estoque.");
    }

    for (const [skuCode, item] of itemsBySku(input.items)) {
      const rows = balanceRowsBySku.get(skuCode) ?? [];
      const sourceRow = rows[0];
      if (reserveNow && stock.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled()) {
        await checkPermanentAvailability(transaction, db, input.customer_code, skuCode, item.quantity, rows, 0, showSourceBalance);
      }
      requestCatalogTargets.set(
        skuCode,
        await resolveCatalogAggregateTargets(
          transaction,
          db,
          skuCode,
          text(sourceRow?.data.client_item_code) || undefined,
          { customerCode: input.customer_code, stockId: stock.stock_id },
        ),
      );
    }
    if (reserveNow) await allocatePhysicalStock(transaction, db, input.customer_code, input.items, balanceRowsBySku, reservedBalances, allocations, showSourceBalance);
  }

  const event = eventSummary(eventId, {
    type: "portal.request_created",
    title: reserveNow
      ? "Pedido criado no portal com estoque reservado"
      : "Solicitação criada no portal",
    description:
      description || itemSummary(input.items, input.title ?? input.type),
    severity: kind.outbound
      ? "attention"
      :
      input.priority === "alta" || input.priority === "urgente"
        ? "attention"
        : "info",
    entity_type: "solicitacao_cliente",
    entity_id: requestId,
    customer_code: input.customer_code,
    ...stockFields,
  });
  const result = {
    id: requestId,
    ...stockFields,
    request_number: requestNumber.number,
    status: "open",
    item_count: input.items.length,
    quantity_total: total,
    reserved_quantity: reserveNow ? total : 0,
    events: [event],
  };

  if (reserveNow) {
    commitPhysicalStock(transaction, db, input.customer_code, input.items, balanceRowsBySku, reservedBalances, requestCatalogTargets, stock.stock_id);

    allocations.forEach((allocation, index) => {
      const item = allocation.item;
      const reservationId = `res_${safeDocId(requestId)}_${String(index + 1).padStart(2, "0")}`;
      transaction.create(
        db.collection(collections.stockReservations).doc(reservationId),
        compact({
          id: reservationId,
          customer_code: input.customer_code,
          ...stockFields,
          customer_request_id: requestId,
          line_number: index + 1,
          client_line_number: allocation.clientLineNumber,
          sku_code: item.sku_code,
          client_item_code: item.client_item_code,
          product_name: item.product_name ?? item.sku_code,
          unit_cost: item.unit_cost,
          location_id: allocation.locationId,
          requested_qty: allocation.quantity,
          allocated_qty: allocation.quantity,
          reserved_qty: allocation.quantity,
          status: "reserved",
          source: "customer_request",
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
    });
  }

  commitRequestNumber(transaction, requestNumber, input.customer_code, numberPrefix);
  transaction.create(
    requestRef,
    compact({
      id: requestId,
      request_number: requestNumber.number,
      local_replenishment: localReplenishment || undefined,
      ...deliveryFields,
      customer_code: input.customer_code,
      ...stockFields,
      type: input.type,
      priority: input.priority,
      title: input.title ?? input.type,
      description,
      destination: input.destination,
      due_at: input.due_at,
      supplier: input.supplier,
      invoice_number: input.invoice_number,
      event_edition_id: input.event_edition_id ?? undefined,
      attachments: input.attachments,
      attachment_count: input.attachments?.length,
      items: input.items.map((item, index) =>
        compact({ ...item, line_number: item.line_number ?? index + 1 }),
      ),
      item_count: input.items.length,
      quantity_total: total,
      status: "open",
      stock_reservation_status: awaitsEventConfirmation ? "awaiting_confirmation" : reserveNow ? "reserved" : undefined,
      reserved_quantity_total: awaitsEventConfirmation ? 0 : reserveNow ? total : undefined,
      requested_by: actorPayload(actor),
      source: "firebase_functions",
      idempotency_hash: digest(input.idempotency_key),
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    }),
  );
  transaction.create(
    db.collection(collections.clientRequestStatus).doc(requestId),
    compact({
      id: requestId,
      request_number: requestNumber.number,
      local_replenishment: localReplenishment || undefined,
      ...deliveryFields,
      customer_code: input.customer_code,
      ...stockFields,
      type: input.type,
      priority: input.priority,
      title: input.title ?? input.type,
      description,
      destination: input.destination,
      due_at: input.due_at,
      supplier: input.supplier,
      invoice_number: input.invoice_number,
      event_edition_id: input.event_edition_id ?? undefined,
      attachments: input.attachments,
      attachment_count: input.attachments?.length,
      items: portalRequestItems(input.items),
      item_count: input.items.length,
      quantity_total: total,
      status: "open",
      operational_status: reserveNow
        ? "reserved_awaiting_review"
        : "awaiting_review",
      reserved_quantity_total: awaitsEventConfirmation ? 0 : reserveNow ? total : undefined,
      requested_by_name: actor.name ?? actor.email,
      published_at: FieldValue.serverTimestamp(),
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    }),
  );
  createEvent(
    transaction,
    db,
    eventId,
    {
      type: event.type,
      title: "Solicitação criada no portal",
      description:
        description || itemSummary(input.items, input.title ?? input.type),
      severity: event.severity,
      entity_type: event.entity_type,
      entity_id: requestId,
      customer_code: input.customer_code,
      ...stockFields,
      payload: {
        item_count: input.items.length,
        quantity_total: total,
        reserved_quantity_total: awaitsEventConfirmation ? 0 : reserveNow ? total : undefined,
        request_type: input.type,
        supplier: input.supplier,
        invoice_number: input.invoice_number,
        attachment_count: input.attachments?.length ?? 0,
      },
    },
    actor,
  );
  createOperationReceipt(
    transaction,
    operationRef,
    inputHash,
    "customer_request.create",
    requestId,
    actor,
    result,
  );
  return result;
}

export async function createInboundReceiptTransaction(
  db: Firestore,
  input: CreateInboundReceiptInput,
  actor: OperationalActor,
  options: CreateInboundReceiptOptions = {},
) {
  if (!input.items.length) {
    throw new HttpsError(
      "invalid-argument",
      "Recebimento precisa de ao menos uma linha.",
    );
  }

  const normalizedItems = input.items.map((item, index) => {
    // Linha de produto novo: o SKU é gerado na sigla do cliente dentro da
    // transação (domain/catalog-codes.ts); o que vier digitado é ignorado.
    const isNew = text(item.product_registration) === "new";
    const clientItemCode = normalizedIdentity(
      item.client_item_code || (isNew ? "" : item.sku_code),
    );
    const skuCode = isNew
      ? ""
      : normalizedIdentity(item.sku_code || item.client_item_code);
    // Produto novo com o nome no padrão de 06/11/2026 e o tamanho do código
    // (domain/nome-para-gravar.ts); o que contradiz o código para aqui.
    const nomeNovo =
      isNew && text(item.product_name)
        ? nomeParaGravar({ nome: item.product_name, codigo: clientItemCode, tamanho: item.size })
        : null;
    const productName = text(nomeNovo?.nome || item.product_name || clientItemCode || skuCode);
    const quantity = requiredPositive(
      item.quantity,
      `Quantidade da linha ${index + 1}`,
    );
    if ((!skuCode && !isNew) || !productName) {
      throw new HttpsError(
        "invalid-argument",
        `Linha ${index + 1} precisa de código do cliente ou SKU e descrição do produto.`,
      );
    }
    return {
      ...item,
      line_number: number(item.line_number) || index + 1,
      sku_code: skuCode,
      client_item_code: clientItemCode || skuCode,
      product_name: productName,
      product_registration: text(item.product_registration),
      category: text(item.category) || undefined,
      barcode: text(item.barcode) || undefined,
      brand: text(item.brand) || undefined,
      size: nomeNovo?.tamanho ?? (text(item.size) || undefined),
      color: text(item.color) || undefined,
      photo_urls: stringList(item.photo_urls),
      photo_storage_paths: stringList(item.photo_storage_paths),
      location_id: text(item.location_id) || "RECEBIMENTO",
      unit_cost: number(item.unit_cost),
      quantity,
      notes: text(item.notes) || undefined,
    };
  });

  const clientCodeSeen = new Map<string, number>();
  const skuCodeSeen = new Map<string, number>();
  for (const item of normalizedItems) {
    const key = normalizedIdentity(item.client_item_code);
    if (!key) continue;
    const previousLine = clientCodeSeen.get(key);
    if (previousLine) {
      throw new HttpsError(
        "invalid-argument",
        `Cod. cliente ${item.client_item_code} repetido nas linhas ${previousLine} e ${item.line_number}. Use uma única linha para o mesmo produto.`,
      );
    }
    clientCodeSeen.set(key, item.line_number);

    const skuKey = normalizedIdentity(item.sku_code);
    if (!skuKey) continue;
    const previousSkuLine = skuCodeSeen.get(skuKey);
    if (previousSkuLine) {
      throw new HttpsError(
        "invalid-argument",
        `SKU ${item.sku_code} repetido nas linhas ${previousSkuLine} e ${item.line_number}. Use uma única linha para o mesmo produto.`,
      );
    }
    skuCodeSeen.set(skuKey, item.line_number);
  }

  // Dois produtos novos com o mesmo código de barras na mesma chegada são um só.
  const barcodeSeen = new Map<string, number>();
  for (const item of normalizedItems) {
    if (item.product_registration !== "new") continue;
    const barcodeKey = normalizeBarcode(item.barcode);
    if (!barcodeKey) continue;
    const previousLine = barcodeSeen.get(barcodeKey);
    if (previousLine) {
      throw new HttpsError(
        "invalid-argument",
        `Código de barras ${barcodeKey} repetido nas linhas ${previousLine} e ${item.line_number}. Use uma única linha para o mesmo produto.`,
      );
    }
    barcodeSeen.set(barcodeKey, item.line_number);
  }

  // Por linha sem o campo; por caixa só com a liberação e o modelo do
  // cliente, conferidos na transação depois da repetição da mesma chave
  // (domain/inbound-mode.ts). O hash é o do input como veio.
  const conferenceMode = requestedConferenceMode(input.conference_mode);

  const nonce = input.idempotency_key;
  const receiptId = `inb_avulso_${digest({
    customer: input.customer_code,
    nonce,
  })}`;
  const operationId = `op_inbound_create_${digest({
    customer: input.customer_code,
    nonce,
  })}`;
  const inputHash = digest(input, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const receiptRef = db.collection(collections.inboundReceipts).doc(receiptId);
  const receiptNumber = `AVL-${receiptId.slice(-8).toUpperCase()}`;
  const quantityTotal = normalizedItems.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );
  const occurredAt = input.received_at || new Date().toISOString();

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, input.customer_code);
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);
    await assertNewReceiptMode(transaction, db, {
      customerCode: text(input.customer_code),
      mode: conferenceMode,
      boxReceivingEnabled: options.boxReceivingEnabled === true,
    });
    // Por caixa, toda linha passa pelo RECEBIMENTO, gravado sempre assim (parte 4a).
    for (const item of normalizedItems) {
      item.location_id = boxReceiptLineLocation(
        conferenceMode,
        item.line_number,
        item.location_id,
      );
    }

    // SKU gerado para cada linha nova, na ordem das linhas, e duplicidade por
    // código de barras dentro do cliente. Tudo leitura, antes das escritas.
    // Código cujo cadastro inteiro está arquivado (e é do cliente) reativa o
    // SKU arquivado, sem gastar número; o contador só abre se alguma linha
    // precisar de SKU novo.
    const customerCode = text(input.customer_code);
    const stock = await readCustomerStock(transaction, db, customerCode, input.stock_id);
    const stockFields = { stock_id: stock.stock_id, stock_name: stock.name };
    let skuAllocator: SkuAllocator | undefined;
    const reactivatedSkuByLine = new Map<number, string>();
    const items: typeof normalizedItems = [];
    for (const item of normalizedItems) {
      if (item.product_registration !== "new") {
        items.push(item);
        continue;
      }
      const clientCode = normalizedIdentity(item.client_item_code);
      const reactivated = clientCode
        ? await archivedOwnSkuFor(transaction, db, customerCode, clientCode, stock.stock_id)
        : "";
      // O código que um aviso aprovado já ligou a um SKU usa o mesmo SKU.
      let generated =
        reactivated ||
        (clientCode && (await pendingNewSkuFor(transaction, db, customerCode, clientCode, new Map(), stock.stock_id))) ||
        "";
      if (!generated) {
        skuAllocator ??= await openSkuAllocator(transaction, db, customerCode);
        generated = await skuAllocator.next();
      }
      if (reactivated) reactivatedSkuByLine.set(items.length, reactivated);
      items.push({
        ...item,
        sku_code: generated,
        client_item_code: item.client_item_code || generated,
        product_name: item.product_name || generated,
      });
    }

    const catalogChecks = await Promise.all(
      items.map(async (item, index) => {
        const clientCode = normalizedIdentity(item.client_item_code);
        const declaredSku = normalizedIdentity(item.sku_code);
        const reactivatedSku = reactivatedSkuByLine.get(index) ?? "";
        const productRef = db
          .collection(collections.products)
          .doc(stockProductId(customerCode, stock.stock_id, clientCode));
        const skuRef = db
          .collection(collections.skus)
          .doc(safeDocId(declaredSku));
        const [skuRows, productRows, productCodeSnapshot, skuCodeSnapshot] =
          await Promise.all([
            readRows(
              transaction,
            db
              .collection(collections.skus)
                .where("cod_cliente_key", "==", stockClientCodeKey(customerCode, stock.stock_id, clientCode)),
            ),
            readRows(
              transaction,
            db
              .collection(collections.products)
                .where("cod_cliente_key", "==", stockClientCodeKey(customerCode, stock.stock_id, clientCode)),
            ),
            transaction.get(productRef),
            transaction.get(skuRef),
          ]);
        return {
          item,
          clientCode,
          declaredSku,
          productRef,
          skuRef,
          skuRows,
          productRows,
          productCodeSnapshot,
          skuCodeSnapshot,
          wantsNewProduct: text(item.product_registration) === "new",
          reactivatedSku,
        };
      }),
    );

    for (const check of catalogChecks) {
      const {
        item,
        clientCode,
        declaredSku,
        skuRows,
        productRows,
        productCodeSnapshot,
        skuCodeSnapshot,
        wantsNewProduct,
      } = check;
      assertCatalogStock(stock.stock_id, [skuCodeSnapshot.data(), productCodeSnapshot.data(), ...skuRows.map(r => r.data), ...productRows.map(r => r.data)]);
      // Um código de catálogo tem dono: o recebimento de um cliente não
      // reaproveita o cadastro de outro (domain/customer-scope.ts).
      assertCatalogOwnedBy(
        text(input.customer_code),
        [
          ...productRows.map((row) => row.data),
          ...skuRows.map((row) => row.data),
          productCodeSnapshot.exists ? productCodeSnapshot.data() : undefined,
        ],
        `O código ${clientCode}`,
      );
      assertCatalogOwnedBy(
        text(input.customer_code),
        [skuCodeSnapshot.exists ? skuCodeSnapshot.data() : undefined],
        `O SKU ${declaredSku}`,
      );
      // Cadastro arquivado não conta como duplicidade (o "Excluir" do
      // Estoque › Itens só arquiva, e a busca da tela esconde arquivados):
      // produto novo sobre um código todo arquivado é reativação.
      const catalogExists =
        productRows.length > 0 ||
        skuRows.length > 0 ||
        productCodeSnapshot.exists ||
        skuCodeSnapshot.exists;
      const catalogActiveExists =
        productRows.some((row) => !isArchivedCatalogRecord(row.data)) ||
        skuRows.some((row) => !isArchivedCatalogRecord(row.data)) ||
        (productCodeSnapshot.exists &&
          !isArchivedCatalogRecord(productCodeSnapshot.data())) ||
        (skuCodeSnapshot.exists &&
          !isArchivedCatalogRecord(skuCodeSnapshot.data()));
      const reactivatesArchived =
        wantsNewProduct && catalogExists && !catalogActiveExists;
      const existingSkuCodes = new Set(
        [
          ...skuRows.map((row) =>
            normalizedIdentity(
              row.data.cod_btg || row.data.sku_code || row.data.cod_sku,
            ),
          ),
          normalizedIdentity(
            skuCodeSnapshot.data()?.cod_btg ||
              skuCodeSnapshot.data()?.sku_code ||
              skuCodeSnapshot.data()?.cod_sku,
          ),
        ].filter(Boolean),
      );

      if (wantsNewProduct) {
        if (!text(item.category)) {
          throw new HttpsError(
            "invalid-argument",
            `Linha ${item.line_number}: produto novo exige categoria.`,
          );
        }
        if (number(item.unit_cost) <= 0) {
          throw new HttpsError(
            "invalid-argument",
            `Linha ${item.line_number}: produto novo exige custo unitário maior que zero.`,
          );
        }
        if (!stringList(item.photo_urls).length) {
          throw new HttpsError(
            "invalid-argument",
            `Linha ${item.line_number}: produto novo exige ao menos uma foto.`,
          );
        }
      }

      if (existingSkuCodes.size > 0 && !existingSkuCodes.has(declaredSku)) {
        throw new HttpsError(
          "failed-precondition",
          `Cod. cliente ${clientCode} já existe no cadastro com SKU ${[
            ...existingSkuCodes,
          ].join(", ")}. Use o cadastro existente para evitar SKU duplicado.`,
        );
      }

      if (skuCodeSnapshot.exists) {
        const skuData = skuCodeSnapshot.data() ?? {};
        const skuClientCode = text(skuData.cod_cliente || skuData.client_item_code);
        if (skuClientCode && skuClientCode !== clientCode) {
          throw new HttpsError(
            "failed-precondition",
            `SKU ${declaredSku} já está vinculado ao Cod. cliente ${skuClientCode}. Revise o cadastro antes de receber este item.`,
          );
        }
      }

      if (wantsNewProduct && catalogActiveExists) {
        throw new HttpsError(
          "failed-precondition",
          `Cod. cliente ${clientCode} já existe no cadastro. Use o produto existente para evitar SKU duplicado.`,
        );
      }

      if (
        !wantsNewProduct &&
        productRows.length === 0 &&
        skuRows.length === 0 &&
        !productCodeSnapshot.exists &&
        !skuCodeSnapshot.exists
      ) {
        throw new HttpsError(
          "failed-precondition",
          `Cod. cliente ${clientCode} não existe no cadastro. Marque a linha como novo produto antes de criar a conferência.`,
        );
      }

      if (
        !reactivatesArchived &&
        (productRows.length > 0 || productCodeSnapshot.exists) &&
        existingSkuCodes.size === 0
      ) {
        const productName = text(
          productRows[0]?.data.produto ||
            productRows[0]?.data.product_name ||
            productRows[0]?.data.name ||
            productCodeSnapshot.data()?.produto ||
            productCodeSnapshot.data()?.product_name ||
            productCodeSnapshot.data()?.name,
        );
        const sameName =
          !productName ||
          normalizedIdentity(productName) === normalizedIdentity(item.product_name);
        if (!sameName) {
          throw new HttpsError(
            "failed-precondition",
            `Cod. cliente ${clientCode} já existe no cadastro de produto como ${productName}. Revise antes de criar novo SKU.`,
          );
        }
      }

    }

    // Depois das checagens de código: código de barras de outro produto ativo
    // do mesmo cliente é o mesmo produto (domain/catalog-codes.ts).
    for (const item of items) {
      if (item.product_registration !== "new") continue;
      await assertBarcodeAvailable(transaction, db, customerCode, item.barcode, LEGACY_CUSTOMER_CODE, stock.stock_id);
    }

    // Primeira escrita: o contador dos SKUs gerados.
    skuAllocator?.commit();

    for (const check of catalogChecks) {
      const {
        item,
        clientCode,
        declaredSku,
        productRef,
        skuRef,
        productRows,
        skuRows,
        productCodeSnapshot,
        skuCodeSnapshot,
        wantsNewProduct,
        reactivatedSku,
      } = check;
      if (!wantsNewProduct) continue;
      const catalogExists =
        productRows.length > 0 ||
        skuRows.length > 0 ||
        productCodeSnapshot.exists ||
        skuCodeSnapshot.exists;
      const catalogFields = compact({
        ...stockFields,
        customer_code: input.customer_code,
        cod_cliente: clientCode,
        cod_cliente_key: stockClientCodeKey(customerCode, stock.stock_id, clientCode),
        produto: item.product_name,
        category: item.category,
        categoria: item.category,
        barcode: item.barcode,
        barcode_key: normalizeBarcode(item.barcode) || undefined,
        brand: item.brand,
        marca: item.brand,
        size: item.size,
        tamanho: item.size,
        color: item.color,
        cor: item.color,
        photo_urls: item.photo_urls?.length ? item.photo_urls : undefined,
        primary_photo_url: item.photo_urls?.[0],
        photo_storage_paths: item.photo_storage_paths?.length
          ? item.photo_storage_paths
          : undefined,
        status: "active",
        archived: false,
        updated_at: FieldValue.serverTimestamp(),
      });
      const skuFields = {
        cod_btg: declaredSku,
        sku_code: declaredSku,
        sku_code_key: normalizedIdentity(declaredSku),
      };
      rememberCatalogPrice(transaction, db, {
        stockId: stockFields.stock_id,
        customerCode: input.customer_code,
        skuCode: declaredSku,
        itemCode: clientCode,
        unitCost: number(item.unit_cost),
      });
      if (!catalogExists) {
        const baseCatalogPayload = {
          ...catalogFields,
          source: "wms_unplanned_receipt",
          source_receipt_id: receiptId,
          created_by: actorPayload(actor),
          created_at: FieldValue.serverTimestamp(),
        };
        transaction.create(productRef, {
          id: productRef.id,
          ...baseCatalogPayload,
          estoque_btg: 0,
          num_skus: 1,
        });
        transaction.create(skuRef, {
          id: declaredSku,
          ...baseCatalogPayload,
          ...skuFields,
          estoque_atual: 0,
          estoque_reservado: 0,
          estoque_disponivel: 0,
        });
        continue;
      }
      // Todo o cadastro do código está arquivado (a checagem acima só deixa
      // chegar aqui assim): reativa os cartões achados com os dados da linha,
      // sem mexer em saldo nem na criação original; sem cartão de produto,
      // cria um; o SKU arquivado volta com o mesmo código.
      const reactivation = {
        ...catalogFields,
        active: true,
        reactivated_by: actorPayload(actor),
        reactivated_at: FieldValue.serverTimestamp(),
        reactivated_receipt_id: receiptId,
      };
      const productRefs = productRows.map((row) => row.ref);
      if (
        productCodeSnapshot.exists &&
        !productRefs.some((ref) => ref.path === productRef.path)
      ) {
        productRefs.push(productRef);
      }
      if (productRefs.length === 0) {
        transaction.create(productRef, {
          id: productRef.id,
          ...reactivation,
          estoque_btg: 0,
          num_skus: 1,
        });
      }
      for (const ref of productRefs) {
        transaction.set(ref, reactivation, { merge: true });
      }
      const archivedSkuRow = reactivatedSku
        ? skuRows.find(
            (row) => normalizedIdentity(catalogSkuCode(row.data)) === reactivatedSku,
          )
        : undefined;
      if (archivedSkuRow) {
        transaction.set(
          archivedSkuRow.ref,
          { ...reactivation, ...skuFields },
          { merge: true },
        );
      } else if (skuCodeSnapshot.exists) {
        transaction.set(skuRef, { ...reactivation, ...skuFields }, { merge: true });
      } else {
        transaction.create(skuRef, {
          id: declaredSku,
          ...reactivation,
          ...skuFields,
          estoque_atual: 0,
          estoque_reservado: 0,
          estoque_disponivel: 0,
        });
      }
    }

    transaction.create(
      receiptRef,
      compact({
        id: receiptId,
        ...stockFields,
        customer_code: input.customer_code,
        receipt_number: receiptNumber,
        status: "created",
        priority: input.priority || "normal",
        supplier: input.supplier,
        invoice_number: input.invoice_number,
        reference: input.reference || input.invoice_number,
        notes: input.notes,
        item_count: items.length,
        qty_expected: quantityTotal,
        qty_received: 0,
        conference_mode: conferenceMode,
        source: "wms_unplanned_receipt",
        received_at: occurredAt,
        created_by: actorPayload(actor),
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );

    items.forEach((item, index) => {
      const lineNumber = index + 1;
      const itemId = `inbi_${safeDocId(receiptId)}_${String(lineNumber).padStart(2, "0")}`;
      transaction.create(
        db.collection(collections.inboundItems).doc(itemId),
        compact({
          id: itemId,
          ...stockFields,
          customer_code: input.customer_code,
          receipt_id: receiptId,
          receipt_number: receiptNumber,
          line_number: lineNumber,
          sku_code: item.sku_code,
          client_item_code: item.client_item_code,
          product_name: item.product_name,
          category: item.category,
          barcode: item.barcode,
          brand: item.brand,
          size: item.size,
          color: item.color,
          photo_urls: item.photo_urls?.length ? item.photo_urls : undefined,
          photo_storage_paths: item.photo_storage_paths?.length
            ? item.photo_storage_paths
            : undefined,
          location_id: item.location_id,
          unit_cost: item.unit_cost,
          product_registration: item.product_registration,
          catalog_reactivated: reactivatedSkuByLine.has(index) || undefined,
          expected_qty: item.quantity,
          received_qty: 0,
          status: "expected",
          notes: item.notes,
          source: "wms_unplanned_receipt",
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
    });

    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "inbound_created"),
      {
        type: "inbound.created",
        title: "Recebimento avulso registrado no WMS",
        description:
          input.notes ||
          `${items.length} linha(s), ${quantityTotal} unidade(s) aguardando conferência.`,
        severity: "attention",
        entity_type: "recebimento",
        entity_id: receiptId,
        ...stockFields,
        customer_code: input.customer_code,
        payload: {
          receipt_number: receiptNumber,
          supplier: input.supplier,
          invoice_number: input.invoice_number,
          quantity_total: quantityTotal,
          source: "wms_unplanned_receipt",
          conference_mode: conferenceMode,
          reactivated_skus: reactivatedSkuByLine.size
            ? [...reactivatedSkuByLine.values()]
            : undefined,
        },
      },
      actor,
    );

    const result = {
      ok: true,
      id: receiptId,
      receipt_id: receiptId,
      receipt_number: receiptNumber,
      status: "created",
      conference_mode: conferenceMode,
      item_count: items.length,
      quantity_total: quantityTotal,
      // Códigos de cada linha, com o SKU gerado (ou reativado) das linhas novas.
      items: items.map((item, index) => ({
        line_number: item.line_number,
        sku_code: item.sku_code,
        client_item_code: item.client_item_code,
        product_registration: item.product_registration || undefined,
        // Só quando houve: o recibo guardado não tem chave com undefined, e
        // a repetição da mesma chave devolve exatamente o recibo.
        ...(reactivatedSkuByLine.has(index) ? { catalog_reactivated: true } : {}),
      })),
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "inbound_receipt.create",
      receiptId,
      actor,
      result,
    );
    return result;
  });
}

export async function updateInboundReceiptConferenceTransaction(
  db: Firestore,
  input: UpdateInboundReceiptConferenceInput,
  actor: OperationalActor,
  readPhoto?: (storagePath: string) => Promise<string>,
) {
  const receiptId = safeDocId(input.receipt_id);
  if (!input.lines.length) {
    throw new HttpsError(
      "invalid-argument",
      "Informe ao menos uma linha conferida.",
    );
  }
  const boxes = input.confirmed_box_count;
  if (boxes != null && (!Number.isSafeInteger(boxes) || boxes < 0)) {
    throw new HttpsError("invalid-argument", "Informe um número inteiro de caixas maior ou igual a zero.");
  }
  const operationId = `op_inbound_conference_${digest({
    receiptId,
    nonce: input.idempotency_key,
  })}`;
  const inputHash = digest({ ...input, receipt_id: receiptId }, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const receiptRef = db.collection(collections.inboundReceipts).doc(receiptId);

  return db.runTransaction(async (transaction) => {
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);

    const receiptSnapshot = await transaction.get(receiptRef);
    if (!receiptSnapshot.exists) {
      throw new HttpsError("not-found", "Recebimento não encontrado.");
    }
    const receipt = asRecord(receiptSnapshot.data());
    await assertLegacyStockWritable(transaction, db, receipt.customer_code);
    const currentStatus = text(receipt.status || "created").toLowerCase();
    if (input.expected_status && currentStatus !== input.expected_status) {
      throw new HttpsError(
        "failed-precondition",
        `Status divergente: esperado ${input.expected_status}, encontrado ${currentStatus}.`,
      );
    }
    if (!["created", "checking"].includes(currentStatus)) {
      throw new HttpsError(
        "failed-precondition",
        `Recebimento em ${currentStatus} não aceita nova conferência.`,
      );
    }
    assertLineConference(receipt, "conferir");

    const rows = await readRows(
      transaction,
      db.collection(collections.inboundItems).where("receipt_id", "==", receiptId),
    );
    if (!rows.length) {
      throw new HttpsError(
        "failed-precondition",
        "Recebimento não possui linhas para conferir.",
      );
    }
    const rowsById = new Map(rows.map((row) => [row.id, row]));

    // Linha avisada pelo cliente sem código: o conferente informa o código
    // da etiqueta. Existente no cadastro liga ao SKU; senão vira produto novo.
    // Todas as leituras antes de qualquer escrita da transação.
    const codeAssignments = new Map<
      string,
      {
        sku_code: string;
        client_item_code: string;
        product_name: string;
        photo_urls?: string[];
        primary_photo_url?: string;
        photo_storage_paths?: string[];
        product_registration: "existing" | "new";
      }
    >();
    // Produto novo achado na conferência: SKU gerado na sigla do cliente
    // (domain/catalog-codes.ts), aberto só quando a primeira linha nova aparece.
    const receiptCustomer = text(receipt.customer_code) || LEGACY_CUSTOMER_CODE;
    const stockId = stockIdOf(receipt);
    let skuAllocator: SkuAllocator | undefined;
    const newSkusHere = new Map<string, string>();
    for (const line of input.lines) {
      const row = rowsById.get(safeDocId(line.inbound_item_id));
      if (!row || text(row.data.sku_code)) continue;
      const lineLabel = number(row.data.line_number) || row.id;
      const clientCode = normalizedIdentity(line.client_item_code);
      if (!clientCode) {
        throw new HttpsError(
          "invalid-argument",
          `Linha ${lineLabel} está com código a definir. Informe o código da etiqueta.`,
        );
      }
      const [skuRows, productSnapshot] = await Promise.all([
        readRows(
          transaction,
          db.collection(collections.skus).where("cod_cliente_key", "==", stockClientCodeKey(receiptCustomer, stockId, clientCode)),
        ),
        transaction.get(db.collection(collections.products).doc(stockProductId(receiptCustomer, stockId, clientCode))),
      ]);
      const skuCodes = [
        ...new Set(
          skuRows
            .map((sku) => normalizedIdentity(sku.data.cod_btg || sku.data.sku_code || sku.data.cod_sku))
            .filter(Boolean),
        ),
      ];
      if (skuCodes.length > 1) {
        throw new HttpsError(
          "failed-precondition",
          `Código ${clientCode} está ligado a mais de um SKU (${skuCodes.join(", ")}). Revise o cadastro antes de conferir.`,
        );
      }
      // Um código de catálogo tem dono: o envio de um cliente não liga a
      // linha ao cadastro de outro (domain/customer-scope.ts).
      assertCatalogOwnedBy(
        receiptCustomer,
        [
          ...skuRows.map((sku) => sku.data),
          productSnapshot.exists ? productSnapshot.data() : undefined,
        ],
        `O código ${clientCode}`,
      );
      const product = productSnapshot.data() ?? {};
      const catalogRows = [...skuRows.map(sku => sku.data), productSnapshot.data()];
      assertCatalogStock(stockId, catalogRows);
      const urls = catalogPhotos(...catalogRows);
      const catalogName = text(
        skuRows[0]?.data.produto ||
          skuRows[0]?.data.product_name ||
          product.produto ||
          product.product_name,
      );
      const exists = skuCodes.length > 0 || productSnapshot.exists;
      let skuCode = skuCodes[0] || clientCode;
      if (!exists) {
        const pendingSku = await pendingNewSkuFor(transaction, db, receiptCustomer, clientCode, newSkusHere, stockId);
        if (pendingSku) {
          skuCode = pendingSku;
        } else {
          skuAllocator ??= await openSkuAllocator(transaction, db, receiptCustomer);
          skuCode = await skuAllocator.next();
          newSkusHere.set(clientCode, skuCode);
        }
      }
      // Produto novo: o nome do aviso no padrão de 06/11/2026, sem recusar o
      // que o cliente digitou (domain/nome-para-gravar.ts).
      const nomeDoAviso = text(row.data.product_name);
      const nomeNovo = !exists && nomeDoAviso
        ? nomeParaGravar({ nome: nomeDoAviso, codigo: clientCode, tamanho: row.data.size }, "corrige").nome
        : "";
      codeAssignments.set(row.id, {
        sku_code: skuCode,
        client_item_code: clientCode,
        product_name: catalogName || nomeNovo || nomeDoAviso || clientCode,
        ...(urls.length ? {
          photo_urls: urls,
          primary_photo_url: urls[0],
          photo_storage_paths: [...new Set(catalogRows.flatMap(row => stringList(row?.photo_storage_paths)))],
        } : {}),
        product_registration: exists ? "existing" : "new",
      });
    }

    const conferencePhotos = new Map<string, { photo_urls: string[]; photo_storage_paths: string[]; primary_photo_url: string }>();
    const lineIds = new Set<string>();
    for (const line of input.lines) {
      const row = rowsById.get(line.inbound_item_id);
      if (!row) throw new HttpsError("not-found", "A linha não pertence a este recebimento.");
      if (lineIds.has(row.id)) throw new HttpsError("invalid-argument", "Linha repetida na conferência.");
      lineIds.add(row.id);
      if (!line.photo_storage_path) continue;
      assertRowsInStock([row], stockId);
      if (text(row.data.customer_code) !== receiptCustomer || text(receipt.source) !== "customer_request") {
        throw new HttpsError("permission-denied", "Foto fora do recebimento avisado pelo cliente.");
      }
      const registration = codeAssignments.get(row.id)?.product_registration ?? text(row.data.product_registration);
      if (registration !== "new" && registration !== "existing") {
        throw new HttpsError("failed-precondition", "Defina o código do produto antes de salvar a foto.");
      }
      const prefix = `product-photos/${safeDocId(receiptCustomer)}/${safeDocId(row.id)}/`;
      const path = line.photo_storage_path;
      if (!readPhoto || !path.startsWith(prefix) || !/^\d{4}-(?:0[1-9]|1[0-2])\/\d+-[\w.-]+$/.test(path.slice(prefix.length))) {
        throw new HttpsError("permission-denied", "Escolha uma foto enviada para esta linha do recebimento.");
      }
      const url = await readPhoto(path);
      const previous = codeAssignments.get(row.id) ?? row.data;
      const urls = [...new Set([...catalogPhotos(previous), url])];
      const paths = [...new Set([...stringList(previous.photo_storage_paths), path])];
      if (urls.length > 8) throw new HttpsError("invalid-argument", "O produto já possui oito fotos.");
      conferencePhotos.set(row.id, { photo_urls: urls, photo_storage_paths: paths, primary_photo_url: urls[0] });
    }

    // Primeira escrita: o contador dos SKUs gerados.
    skuAllocator?.commit();

    let receivedTotal = 0;
    let expectedTotal = 0;
    let differenceTotal = 0;
    let divergenceCount = 0;

    for (const line of input.lines) {
      const row = rowsById.get(line.inbound_item_id)!;
      const receivedQty = number(line.received_qty);
      if (receivedQty < 0) {
        throw new HttpsError(
          "invalid-argument",
          "Quantidade conferida não pode ser negativa.",
        );
      }
      const expectedQty = number(row.data.expected_qty);
      const differenceQty = receivedQty - expectedQty;
      const conferenceStatus =
        differenceQty === 0 ? "ok" : differenceQty < 0 ? "short" : "over";
      expectedTotal += expectedQty;
      receivedTotal += receivedQty;
      differenceTotal += differenceQty;
      if (differenceQty !== 0) divergenceCount += 1;
      transaction.update(
        row.ref,
        compact({
          expected_qty: expectedQty,
          received_qty: receivedQty,
          difference_qty: differenceQty,
          conference_status: conferenceStatus,
          location_id: text(line.location_id) || row.data.location_id,
          unit_cost:
            line.unit_cost === undefined
              ? row.data.unit_cost
              : number(line.unit_cost),
          status:
            differenceQty === 0
              ? "checked"
              : "divergence",
          conference_notes: text(line.notes) || undefined,
          ...(codeAssignments.get(row.id) ?? {}),
          ...conferencePhotos.get(row.id),
          ...(codeAssignments.has(row.id)
            ? { code_assigned_by: actorPayload(actor), code_assigned_at: FieldValue.serverTimestamp() }
            : {}),
          checked_by: actorPayload(actor),
          checked_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
    }

    transaction.update(receiptRef, {
      status: "checking",
      ...(boxes !== undefined && { confirmed_box_count: boxes ?? FieldValue.delete() }),
      qty_expected: expectedTotal || number(receipt.qty_expected),
      qty_received: receivedTotal,
      qty_difference: differenceTotal,
      divergence_count: divergenceCount,
      conference_status: divergenceCount ? "divergent" : "ok",
      checked_by: actorPayload(actor),
      checked_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });

    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "conference_saved"),
      {
        type: "inbound.conference_saved",
        title: "Conferência de recebimento salva",
        description: `${input.lines.length} linha(s) conferida(s), ${receivedTotal} unidade(s) contada(s), ${divergenceCount} divergência(s).`,
        severity: "attention",
        entity_type: "recebimento",
        entity_id: receiptId,
        customer_code: text(receipt.customer_code) || undefined,
        payload: {
          receipt_number: receipt.receipt_number,
          line_count: input.lines.length,
          ...(boxes !== undefined && { confirmed_box_count: boxes }),
          expected_qty: expectedTotal || number(receipt.qty_expected),
          received_qty: receivedTotal,
          difference_qty: differenceTotal,
          divergence_count: divergenceCount,
        },
      },
      actor,
    );

    const events = [event];
    if (codeAssignments.size) {
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "item_codes_assigned"),
          {
            type: "inbound.item_codes_assigned",
            title: "Código definido na conferência",
            description: `${codeAssignments.size} linha(s) avisada(s) sem código receberam o código da etiqueta.`,
            severity: "attention",
            entity_type: "recebimento",
            entity_id: receiptId,
            customer_code: text(receipt.customer_code) || undefined,
            payload: {
              receipt_number: receipt.receipt_number,
              lines: [...codeAssignments].map(([inboundItemId, assigned]) => ({
                inbound_item_id: inboundItemId,
                ...assigned,
              })),
            },
          },
          actor,
        ),
      );
    }

    const result = {
      ok: true,
      id: receiptId,
      receipt_id: receiptId,
      status: "checking",
      checked_lines: input.lines.length,
      ...(boxes !== undefined && { confirmed_box_count: boxes }),
      expected_quantity: expectedTotal || number(receipt.qty_expected),
      received_quantity: receivedTotal,
      difference_quantity: differenceTotal,
      divergence_count: divergenceCount,
      codes_assigned: codeAssignments.size,
      events,
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      "inbound_receipt.conference",
      receiptId,
      actor,
      result,
    );
    return result;
  });
}

function normalizeStoredItems(request: Record<string, unknown>) {
  const raw = Array.isArray(request.items) ? request.items : [];
  return raw.map((value, index): OperationalRequestItem => {
    const item = asRecord(value);
    return {
      line_number: number(item.line_number) || index + 1,
      sku_code: text(item.sku_code) || undefined,
      client_item_code: text(item.client_item_code) || undefined,
      product_name: text(item.product_name) || undefined,
      product_registration: text(item.product_registration) || undefined,
      location_id: text(item.location_id) || undefined,
      condition: text(item.condition) || undefined,
      category: text(item.category) || undefined,
      barcode: text(item.barcode) || undefined,
      brand: text(item.brand) || undefined,
      size: text(item.size) || undefined,
      color: text(item.color) || undefined,
      photo_urls: stringList(item.photo_urls),
      photo_storage_paths: stringList(item.photo_storage_paths),
      unit_cost: number(item.unit_cost),
      quantity: requiredPositive(
        item.quantity,
        `Quantidade da linha ${index + 1}`,
      ),
      notes: text(item.notes) || undefined,
    };
  });
}

/**
 * Eventos gravados por uma decisão da triagem. Continuam no ledger de
 * auditoria, mas não viram aviso na caixa do agente: quem decidiu já agiu, e
 * o que a decisão cria (pedido, reserva, picking) aparece nas filas do WMS.
 */
function createDecisionEvent(
  transaction: Transaction,
  db: Firestore,
  id: string,
  input: OperationalEventInput,
  actor: OperationalActor,
) {
  return createEvent(transaction, db, id, { ...input, inbox: false }, actor);
}

export async function decideCustomerRequestTransaction(
  db: Firestore,
  input: DecideOperationalRequestInput,
  actor: OperationalActor,
  options: DecideCustomerRequestOptions = {},
) {
  const requestId = safeDocId(input.request_id);
  const expectedStatus = text(input.expected_status).toLowerCase();
  if (!expectedStatus) {
    throw new HttpsError(
      "invalid-argument",
      "expected_status é obrigatório para decidir a solicitação.",
    );
  }
  const operationNonce =
    input.idempotency_key ?? `${input.action}:${expectedStatus}`;
  const operationId = `op_decision_${digest({ requestId, operationNonce })}`;
  const eventEdition = options.eventEdition;
  const inputHash = digest(
    {
      ...input,
      request_id: requestId,
      expected_status: expectedStatus,
      // A confirmação da edição (eventos, parte 7): a mesma chave com outro
      // "separar até" ou outro preço (o conteudo, parte 10) é outra
      // operação. O aoConfirmar não entra; sem a opção, o hash é o de sempre.
      ...(eventEdition
        ? {
            event_edition: {
              edition_id: eventEdition.edition_id,
              expected_edicao: eventEdition.expected_edicao ?? null,
              separar_ate: eventEdition.separar_ate ?? null,
              ...(eventEdition.return_buffer_days === undefined ? {} : { return_buffer_days: eventEdition.return_buffer_days }),
              ...(eventEdition.conteudo ? { conteudo: eventEdition.conteudo } : {}),
            },
          }
        : {}),
    },
    64,
  );
  const operationRef = db.collection(collections.operations).doc(operationId);
  const requestRef = db.collection(collections.customerRequests).doc(requestId);
  const occurredAt = new Date().toISOString();
  const nextStatus =
    input.action === "approve"
      ? "approved"
      : input.action === "reject"
        ? "rejected"
        : input.action === "cancel"
          ? "cancelled"
          : "closed";
  // Recusar (Dutelog) e cancelar (o próprio cliente) desfazem a reserva igual.
  const releasesRequest = input.action === "reject" || input.action === "cancel";

  return db.runTransaction(async (transaction) => {
    const requestSnapshot = await transaction.get(requestRef);
    if (!requestSnapshot.exists) throw new HttpsError("not-found", "Solicitação não encontrada.");
    const request = asRecord(requestSnapshot.data());
    const customerCode = text(request.customer_code) || LEGACY_CUSTOMER_CODE;
    await assertLegacyStockWritable(transaction, db, customerCode);
    const stock = actor.role === "cliente"
      ? await assertStockAccess(transaction, db, actor, customerCode, stockIdOf(request))
      : await readCustomerStock(transaction, db, customerCode, stockIdOf(request));
    const stockFields = { stock_id: stock.stock_id, stock_name: text(request.stock_name) || stock.name };
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);

    if ((request.event_edition_id || eventEdition) && stock.stock_id !== DEFAULT_STOCK_ID) throw new HttpsError("failed-precondition", "O pedido de um evento usa o estoque original.");
    // O pedido de um evento (eventos, parte 7): a edição, lida antes de
    // qualquer escrita. A aprovação a confirma no gancho, mais abaixo.
    const edicaoDoEvento = await lerEdicaoDoPedido(
      transaction,
      db,
      request.event_edition_id,
      customerCode,
    );
    const currentStatus = text(request.status || "open").toLowerCase();
    if (input.action === "approve") {
      // Antes do "Status divergente": a edição fora de enviado e a
      // solicitação já recusada ou cancelada dizem o estado e o caminho.
      const problema = problemaDaAprovacao(
        edicaoDoEvento,
        currentStatus,
        eventEdition,
      );
      if (problema) throw new HttpsError("failed-precondition", problema);
    }
    if (currentStatus !== expectedStatus) {
      throw new HttpsError(
        "failed-precondition",
        `Status divergente: esperado ${expectedStatus}, encontrado ${currentStatus}.`,
      );
    }
    const decisionableStatuses = new Set(["open", "submitted", "pending"]);
    if (
      (input.action === "approve" || releasesRequest) &&
      !decisionableStatuses.has(currentStatus)
    ) {
      throw new HttpsError(
        "failed-precondition",
        input.action === "cancel"
          ? "A Dutelog já confirmou esta solicitação. Para mudar, fale com a equipe."
          : `Solicitação em ${currentStatus} não pode ser ${input.action === "approve" ? "aprovada" : "rejeitada"}.`,
      );
    }
    if (input.action === "cancel") {
      // Só o cliente dono cancela, e só antes da confirmação da Dutelog.
      if (actor.role !== "cliente" || text(actor.customer_code) !== text(request.customer_code)) {
        throw new HttpsError("permission-denied", "Só o cliente que fez a solicitação pode cancelá-la.");
      }
    }
    if (input.action === "close" && currentStatus !== "approved") {
      throw new HttpsError(
        "failed-precondition",
        `Solicitação em ${currentStatus} não pode ser encerrada.`,
      );
    }

    const items = normalizeStoredItems(request);
    const total = items.reduce((sum, item) => sum + item.quantity, 0);
    const kind = requestType(request.type);
    if (input.action === "close" && kind.outbound) {
      const closeProblem = problemaDoEncerramento(request);
      if (closeProblem) throw new HttpsError("failed-precondition", closeProblem);
    }
    const description = text(request.description || request.title || requestId);
    const created: Record<string, unknown> = {};
    const reservedBalances: ReservedBalances = new Map();
    const allocations: StockAllocation[] = [];
    const balanceRowsBySku = new Map<string, Row[]>();
    const decisionCatalogTargets = new Map<string, CatalogAggregateTarget>();
    let preReservedRows: Row[] = [];
    let legacyConversion: { releasedBySku: Map<string, number>; commit(): void } | undefined;
    let releaseReservationRows: Row[] = [];
    const releaseBalancesBySku = new Map<string, Row[]>();
    let inboundSkuAllocator: SkuAllocator | undefined;
    let linkedReceipt: Row | undefined;

    const scheduledEvent = eventPeriodsEnabled() && edicaoDoEvento && input.action === "approve" && kind.outbound
      ? {
          ...editionEventPeriod(edicaoDoEvento.view, eventEdition?.separar_ate),
          event_name: descricaoDaEdicao(edicaoDoEvento.view.event_name, edicaoDoEvento.view.label),
          return_buffer_days: eventEdition?.return_buffer_days ?? DEFAULT_RETURN_BUFFER_DAYS,
        }
      : null;

    if (input.action === "approve" && kind.outbound) {
      preReservedRows = await readRows(
        transaction,
        db
          .collection(collections.stockReservations)
          .where("customer_request_id", "==", requestId)
          .where("status", "==", "reserved"),
      );

      assertRowsInStock(preReservedRows, stock.stock_id);
      if (scheduledEvent && edicaoDoEvento && preReservedRows.length) {
        const plan = await prepareLegacyEventConversion(
          transaction, db, edicaoDoEvento.view, edicaoDoEvento.data.return_buffer_days, "vinculada",
        );
        if (plan.status !== "pronta_para_liberar") {
          throw new HttpsError("failed-precondition", "Confira a reserva anterior e o início da separação antes de confirmar esta edição.");
        }
        legacyConversion = plan;
        preReservedRows = [];
      }

      if (!items.length) {
        throw new HttpsError(
          "invalid-argument",
          "Solicitação de retirada precisa de ao menos um item.",
        );
      }
      const uniqueSkus = [...new Set(items.map((item) => text(item.sku_code)))];
      if (uniqueSkus.some((skuCode) => !skuCode)) {
        throw new HttpsError(
          "invalid-argument",
          "Cada item de retirada deve informar sku_code.",
        );
      }

      const skusToLoad = preReservedRows.length
        ? [
            ...new Set(
              preReservedRows
                .map((row) => text(row.data.sku_code))
                .filter(Boolean),
            ),
          ]
        : uniqueSkus;
      for (const skuCode of skusToLoad) {
        balanceRowsBySku.set(skuCode, await readOrderBalances(transaction, db, customerCode, skuCode, stock.stock_id));
      }

      if (scheduledEvent) {
        for (const [skuCode, item] of itemsBySku(items)) {
          const rows = balanceRowsBySku.get(skuCode) ?? [];
          const availability = await readEventAvailability(transaction, db, {
            customerCode, skuCode, quantity: item.quantity, period: scheduledEvent, returnBufferDays: scheduledEvent.return_buffer_days,
            freeStock: clientSplit(rows).qty_available + (legacyConversion?.releasedBySku.get(skuCode) ?? 0),
            freeInExpedition: expeditionFree(rows), excludeRequestId: requestId,
          });
          assertEventAvailable(skuCode, item.quantity, availability);
        }
      } else if (!preReservedRows.length) {
        for (const skuCode of skusToLoad) {
          const sourceRow = balanceRowsBySku.get(skuCode)?.[0];
          decisionCatalogTargets.set(
            skuCode,
            await resolveCatalogAggregateTargets(
              transaction,
              db,
              skuCode,
              text(sourceRow?.data.client_item_code) || undefined,
              { customerCode, stockId: stock.stock_id },
            ),
          );
        }
      }

      if (preReservedRows.length) {
        let reservedTotal = 0;
        preReservedRows.forEach((reservation, index) => {
          const skuCode = text(reservation.data.sku_code);
          const locationId = text(reservation.data.location_id);
          const quantity = number(
            reservation.data.reserved_qty ??
              reservation.data.allocated_qty ??
              reservation.data.requested_qty,
          );
          if (!skuCode || !locationId || quantity <= 0) {
            throw new HttpsError(
              "failed-precondition",
              `Reserva ${reservation.id} não possui SKU, localização e quantidade válidos.`,
            );
          }
          const balanceRow = (balanceRowsBySku.get(skuCode) ?? []).find(
            (row) => text(row.data.location_id) === locationId,
          );
          if (!balanceRow) {
            throw new HttpsError(
              "failed-precondition",
              `Saldo físico da reserva ${reservation.id} não foi encontrado.`,
            );
          }
          reservedTotal += quantity;
          allocations.push({
            item: {
              line_number:
                number(reservation.data.client_line_number) || index + 1,
              sku_code: skuCode,
              client_item_code:
                text(reservation.data.client_item_code) || undefined,
              product_name: text(reservation.data.product_name) || skuCode,
              location_id: locationId,
              unit_cost: number(reservation.data.unit_cost),
              quantity,
              notes: text(reservation.data.notes) || undefined,
            },
            clientLineNumber:
              number(reservation.data.client_line_number) || index + 1,
            row: balanceRow,
            reservationRow: reservation,
            locationId,
            quantity,
          });
        });

        if (reservedTotal < total) {
          throw new HttpsError(
            "failed-precondition",
            `Reserva insuficiente para a solicitação. Reservado: ${reservedTotal}; solicitado: ${total}.`,
          );
        }
      } else if (!scheduledEvent) {
        if (stock.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled()) {
          for (const [skuCode, item] of itemsBySku(items)) {
            await checkPermanentAvailability(transaction, db, customerCode, skuCode, item.quantity, balanceRowsBySku.get(skuCode) ?? []);
          }
        }
        await allocatePhysicalStock(transaction, db, customerCode, items, balanceRowsBySku, reservedBalances, allocations);
      }
    }

    if (input.action === "approve" && kind.inbound) {
      const inboundStockId = stockIdOf(request);
      // Sem código só vale como "código a definir" (o conferente informa o
      // código da etiqueta), e mesmo assim com o nome do produto.
      const invalid = items.some((item) =>
        text(item.sku_code)
          ? false
          : text(item.product_registration) !== "unknown" || !text(item.product_name),
      );
      if (!items.length || invalid) {
        throw new HttpsError(
          "invalid-argument",
          "Solicitação de recebimento precisa de itens com código ou, sem código, com o nome do produto.",
        );
      }
      // Aviso já vinculado a uma chegada avulsa no Receber
      // (domain/inbound-notice.ts): a mercadoria já tem recebimento. A
      // aprovação aponta para ele e não abre um segundo.
      const linkedReceipts = (
        await readRows(
          transaction,
          db
            .collection(collections.inboundReceipts)
            .where("customer_request_id", "==", requestId),
        )
      ).filter(
        (row) =>
          text(row.data.customer_code) === customerCode &&
          text(row.data.status).toLowerCase() !== "cancelled",
      );
      if (linkedReceipts.length > 1) {
        throw new HttpsError(
          "failed-precondition",
          `Este aviso está vinculado a mais de uma chegada (${linkedReceipts.map((row) => text(row.data.receipt_number) || row.id).join(", ")}). Desvincule no Receber antes de aprovar.`,
        );
      }
      linkedReceipt = linkedReceipts[0];
      if (linkedReceipt) assertCatalogStock(inboundStockId, [linkedReceipt.data]);
      // Produto novo avisado no portal: o código digitado é o do cliente, não
      // o SKU. Código já cadastrado para o cliente liga ao SKU dele; senão o
      // SKU é gerado na sigla do cliente (domain/catalog-codes.ts). Com a
      // chegada vinculada, as linhas do aviso não viram recebimento e nenhum
      // SKU é gasto. Um código novo, um SKU: em duas linhas ou em dois avisos.
      const newSkusHere = new Map<string, string>();
      for (const item of items) {
        if (linkedReceipt) continue;
        // Anexo da nota e foto de catálogo têm origens diferentes. Na aprovação,
        // só o catálogo deste estoque fornece a imagem; a nova vem da conferência.
        item.photo_urls = [];
        item.photo_storage_paths = [];
        if (text(item.product_registration) !== "new") {
          // O SKU da linha existente vem do portal: só entra o do cadastro
          // deste cliente (domain/customer-scope.ts). O de outro cliente
          // criaria saldo com o código dele e subiria o estoque do cadastro
          // dele na conclusão.
          const existingSku = normalizedIdentity(item.sku_code);
          if (!existingSku) continue;
          const targets = await resolveCatalogAggregateTargets(
            transaction,
            db,
            existingSku,
            normalizedIdentity(item.client_item_code),
            {customerCode, stockId: inboundStockId},
          );
          const [skuSnapshot, productSnapshot] = await Promise.all([
            targets.skuRef ? transaction.get(targets.skuRef) : undefined,
            targets.productRef ? transaction.get(targets.productRef) : undefined,
          ]);
          assertCatalogStock(inboundStockId, [skuSnapshot?.data(), productSnapshot?.data()]);
          if (inboundStockId !== DEFAULT_STOCK_ID && !skuSnapshot?.exists) throw new HttpsError("failed-precondition", "SKU não encontrado neste estoque.");
          assertCatalogOwnedBy(
            customerCode,
            [skuSnapshot?.data(), productSnapshot?.data()],
            `O SKU ${existingSku}`,
          );
          item.photo_urls = targets.photoUrls ?? [];
          item.photo_storage_paths = targets.photoPaths ?? [];
          continue;
        }
        const clientCode = normalizedIdentity(item.client_item_code || item.sku_code);
        const [skuRows, productSnapshot] = await Promise.all([
          readRows(
            transaction,
            db.collection(collections.skus).where("cod_cliente_key", "==", stockClientCodeKey(customerCode, inboundStockId, clientCode)),
          ),
          transaction.get(db.collection(collections.products).doc(stockProductId(customerCode, inboundStockId, clientCode))),
        ]);
        const catalogRows = [...skuRows.map(row => row.data), productSnapshot.data()];
        assertCatalogOwnedBy(customerCode, catalogRows, `O código ${clientCode}`);
        assertCatalogStock(inboundStockId, catalogRows);
        const skuCodes = [
          ...new Set(
            skuRows
              .map((row) => normalizedIdentity(row.data.cod_btg || row.data.sku_code || row.data.cod_sku))
              .filter(Boolean),
          ),
        ];
        if (skuCodes.length > 1) {
          throw new HttpsError(
            "failed-precondition",
            `Código ${clientCode} está ligado a mais de um SKU (${skuCodes.join(", ")}). Revise o cadastro antes de confirmar o envio.`,
          );
        }
        item.client_item_code = clientCode;
        if (skuCodes.length || productSnapshot.exists) {
          item.sku_code = skuCodes[0] || clientCode;
          item.product_registration = "existing";
          const sku = skuRows[0]?.data ?? {};
          const product = productSnapshot.data() ?? {};
          item.photo_urls = catalogPhotos(sku, product);
          item.photo_storage_paths = stringList(sku.photo_storage_paths ?? product.photo_storage_paths);
          continue;
        }
        const pendingSku = await pendingNewSkuFor(transaction, db, customerCode, clientCode, newSkusHere, inboundStockId);
        if (pendingSku) {
          item.sku_code = pendingSku;
          continue;
        }
        inboundSkuAllocator ??= await openSkuAllocator(transaction, db, customerCode);
        item.sku_code = await inboundSkuAllocator.next();
        newSkusHere.set(clientCode, item.sku_code);
      }
    }

    if (releasesRequest && kind.outbound) {
      releaseReservationRows = await readRows(
        transaction,
        db
          .collection(collections.stockReservations)
          .where("customer_request_id", "==", requestId)
          .where("status", "==", "reserved"),
      );
      assertRowsInStock(releaseReservationRows, stock.stock_id);
      const releaseSkus = [
        ...new Set(
          releaseReservationRows
            .map((row) => text(row.data.sku_code))
            .filter(Boolean),
        ),
      ];
      for (const skuCode of releaseSkus) {
        const rows = await readRows(
          transaction,
          skuBalancesQuery(db, customerCode, skuCode),
        );
        assertRowsInStock(rows, stock.stock_id);
        releaseBalancesBySku.set(skuCode, rows);
        const sourceRow = releaseReservationRows.find(
          (row) => text(row.data.sku_code) === skuCode,
        );
        decisionCatalogTargets.set(
          skuCode,
          await resolveCatalogAggregateTargets(
            transaction,
            db,
            skuCode,
            text(sourceRow?.data.client_item_code) || undefined,
            { customerCode, stockId: stock.stock_id },
          ),
        );
      }
    }

    // Avisos da caixa do agente abertos por esta solicitação (ex.: a criação
    // no portal). A decisão humana responde a eles; ficam resolvidos junto.
    const openInboxRows = await readRows(
      transaction,
      db
        .collection(collections.agentInbox)
        .where("entity_id", "==", requestId)
        .where("status", "==", "open"),
    );

    // As liberações de reservas antigas e os contadores só são escritos depois de validar a decisão inteira.
    legacyConversion?.commit();
    inboundSkuAllocator?.commit();

    const events: OperationalEventSummary[] = [];
    // A edição do evento confirmada na aprovação: vai ao resultado, fora do
    // `created` (que vai ao evento da decisão e à solicitação).
    let edicaoConfirmada:
      | { id: string; status: "confirmado"; separar_ate: string | null }
      | undefined;
    if (input.action === "approve" && kind.outbound) {
      const orderId = `ord_${requestId}`;
      const orderNumber = text(request.request_number) || `SOL-${requestId.slice(-8).toUpperCase()}`;
      const pickTaskId = `pick_${safeDocId(orderId)}`;
      const summary = itemSummary(items, description);
      // O pedido de um evento (eventos, parte 6) leva o id da edição; o comum
      // fica sem o campo, nem null.
      const eventEditionId = text(request.event_edition_id) || undefined;

      if (scheduledEvent) {
        for (const [skuCode, item] of itemsBySku(items)) {
          transaction.create(eventReservationRef(db, requestId, skuCode), {
            ...stockFields,
            ...scheduledEvent,
            event_id: requestId,
            event_edition_id: eventEditionId,
            customer_code: customerCode,
            sku_code: skuCode,
            order_id: orderId,
            quantity: item.quantity,
            physical_qty: 0,
            status: "scheduled",
            updated_at: FieldValue.serverTimestamp(),
          });
          touchEventCalendar(transaction, db, customerCode, skuCode);
        }
      } else {
        commitPhysicalStock(transaction, db, customerCode, items, balanceRowsBySku, reservedBalances, decisionCatalogTargets, stock.stock_id);
      }

      transaction.create(db.collection(collections.orders).doc(orderId), {
        id: orderId,
        customer_code: customerCode,
        ...stockFields,
        cod_cliente: customerCode,
        num_pedido: orderNumber,
        order_number: orderNumber,
        canal: "Portal do cliente",
        produto: summary,
        qtd_solic: total,
        qtd_sep: 0,
        status: "PENDENTE",
        item_count: items.length,
        customer_request_id: requestId,
        ...(eventEditionId ? { event_edition_id: eventEditionId } : {}),
        ...(request.local_replenishment === true ? { order_purpose: "store_replenishment" }
          : isOrderPurpose(request.order_purpose) ? { order_purpose: request.order_purpose } : {}),
        ...scheduledEvent,
        destination: request.destination ?? null,
        ...(request.destination_state ? { destination_state: request.destination_state } : {}),
        ...(request.destination_postal_code ? { destination_postal_code: request.destination_postal_code } : {}),
        source: "customer_request",
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
      transaction.create(db.collection(collections.pickTasks).doc(pickTaskId), {
        id: pickTaskId,
        customer_code: customerCode,
        ...stockFields,
        order_id: orderId,
        order_number: orderNumber,
        status: "planned",
        priority: request.priority ?? "normal",
        total_lines: scheduledEvent ? items.length : allocations.length,
        ...(scheduledEvent ? { stock_reservation_status: "scheduled" } : {}),
        total_units: total,
        picked_units: 0,
        source: "customer_request",
        customer_request_id: requestId,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });

      createPickLines(transaction, db, { customerCode, orderId, orderNumber, pickTaskId, requestId, stockFields }, allocations);
      Object.assign(created, {
        order_id: orderId,
        order_number: orderNumber,
        pick_task_id: pickTaskId,
        item_count: items.length,
        quantity_total: total,
        allocation_count: allocations.length,
      });
      // A aprovação do pedido de um evento confirma a edição na mesma
      // transação (eventos, parte 7): a da agenda com o "separar até" e a
      // versão lida; a de Pedidos, sem a opção, com o padrão.
      if (edicaoDoEvento) {
        const confirmada = confirmarEdicaoNaAprovacao(
          transaction,
          db,
          edicaoDoEvento,
          { request_id: requestId, order_id: orderId, order_number: orderNumber },
          eventEdition ?? {},
          actor,
          occurredAt,
        );
        events.push(...confirmada.eventos);
        edicaoConfirmada = {
          id: edicaoDoEvento.id,
          status: "confirmado",
          separar_ate: confirmada.separar_ate,
        };
      }
      updateClientTracking(transaction, db, orderId, {
        customer_code: customerCode,
        ...stockFields,
        order_number: orderNumber,
        status: "pending",
        status_label: "Pedido recebido",
        destination: request.destination ?? null,
        item_count: items.length,
        quantity_total: total,
        requested_at: occurredAt,
        customer_request_id: requestId,
        event_edition_id: eventEditionId,
        timeline: [
          clientTimelineEntry("pending", "Pedido recebido", actor, occurredAt),
        ],
        created_at: FieldValue.serverTimestamp(),
      });

      const eventInputs: Array<[string, OperationalEventInput]> = [
        [
          "order_created",
          {
            type: "order.created",
            title: "Pedido criado a partir do portal",
            description,
            severity: "attention",
            entity_type: "pedido",
            entity_id: orderId,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              customer_request_id: requestId,
              pick_task_id: pickTaskId,
            },
          },
        ],
        [
          "stock_reserved",
          {
            type: "stock.reserved",
            title: "Estoque reservado para pedido",
            description: summary,
            severity: "attention",
            entity_type: "reserva_estoque",
            entity_id: orderId,
            customer_code: customerCode,
            ...stockFields,
            payload: { customer_request_id: requestId, quantity_total: total },
          },
        ],
        [
          "picking_created",
          {
            type: "picking.created",
            title: "Picking criado a partir do portal",
            description: summary,
            severity: "attention",
            entity_type: "tarefa_picking",
            entity_id: pickTaskId,
            customer_code: customerCode,
            ...stockFields,
            payload: { customer_request_id: requestId, order_id: orderId },
          },
        ],
      ];
      for (const [suffix, eventInput] of eventInputs) {
        events.push(
          createDecisionEvent(
            transaction,
            db,
            operationEventId(operationId, suffix),
            eventInput,
            actor,
          ),
        );
      }
    }

    if (input.action === "approve" && kind.inbound && linkedReceipt) {
      const receiptNumber = text(linkedReceipt.data.receipt_number) || linkedReceipt.id;
      Object.assign(created, {
        inbound_id: linkedReceipt.id,
        receipt_number: receiptNumber,
        item_count: items.length,
        quantity_total: total,
      });
      events.push(
        createDecisionEvent(
          transaction,
          db,
          operationEventId(operationId, "inbound_linked"),
          {
            type: "inbound.notice_approved",
            title: "Aviso aprovado na chegada já vinculada",
            description: `${description} · chegada ${receiptNumber}`,
            severity: "info",
            entity_type: "recebimento",
            entity_id: linkedReceipt.id,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              customer_request_id: requestId,
              linked_receipt: true,
              receipt_status: text(linkedReceipt.data.status) || null,
              quantity_total: total,
              supplier: request.supplier,
              invoice_number: request.invoice_number,
              attachment_count: number(request.attachment_count),
            },
          },
          actor,
        ),
      );
    }

    if (input.action === "approve" && kind.inbound && !linkedReceipt) {
      const inboundId = `inb_${requestId}`;
      const receiptNumber = text(request.request_number) || `SOL-${requestId.slice(-8).toUpperCase()}`;
      transaction.create(
        db.collection(collections.inboundReceipts).doc(inboundId),
        compact({
          id: inboundId,
          customer_code: customerCode,
          ...stockFields,
          receipt_number: receiptNumber,
          status: "created",
          priority: request.priority ?? "normal",
          supplier: request.supplier,
          invoice_number: request.invoice_number,
          reference: request.invoice_number ?? request.title,
          notes: request.description,
          expected_at: request.due_at,
          attachments: request.attachments,
          attachment_count: request.attachment_count,
          item_count: items.length,
          qty_expected: total,
          qty_received: 0,
          conference_mode: "per_line",
          customer_request_id: requestId,
          source: "customer_request",
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
      items.forEach((item, index) => {
        const lineNumber = index + 1;
        const itemId = `inbi_${safeDocId(inboundId)}_${String(lineNumber).padStart(2, "0")}`;
        // Produto novo do aviso: o nome no padrão de 06/11/2026, sem recusar o
        // que o cliente digitou (vale o código; domain/nome-para-gravar.ts).
        const nomeNovo =
          text(item.product_registration) === "new" && text(item.product_name)
            ? nomeParaGravar({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size }, "corrige")
            : null;
        transaction.create(
          db.collection(collections.inboundItems).doc(itemId),
          compact({
            id: itemId,
            customer_code: customerCode,
            ...stockFields,
            receipt_id: inboundId,
            receipt_number: receiptNumber,
            line_number: lineNumber,
            sku_code: item.sku_code,
            client_item_code: item.client_item_code,
            product_name: nomeNovo?.nome || (item.product_name ?? item.sku_code),
            product_registration: item.product_registration,
            category: item.category,
            barcode: item.barcode,
            brand: item.brand,
            size: nomeNovo?.tamanho ?? item.size,
            color: item.color,
            primary_photo_url: item.photo_urls?.[0],
            photo_urls: item.photo_urls?.length ? item.photo_urls : undefined,
            photo_storage_paths: item.photo_storage_paths?.length
              ? item.photo_storage_paths
              : undefined,
            location_id: item.location_id,
            unit_cost: item.unit_cost,
            notes: item.notes,
            expected_qty: item.quantity,
            received_qty: 0,
            status: "expected",
            source: "customer_request",
            customer_request_id: requestId,
            created_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
      });
      Object.assign(created, {
        inbound_id: inboundId,
        receipt_number: receiptNumber,
        item_count: items.length,
        quantity_total: total,
      });
      events.push(
        createDecisionEvent(
          transaction,
          db,
          operationEventId(operationId, "inbound_created"),
          {
            type: "inbound.created",
            title: "Recebimento criado a partir do portal",
            description,
            severity: "attention",
            entity_type: "recebimento",
            entity_id: inboundId,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              customer_request_id: requestId,
              quantity_total: total,
              supplier: request.supplier,
              invoice_number: request.invoice_number,
              attachment_count: number(request.attachment_count),
              conference_mode: "per_line",
            },
          },
          actor,
        ),
      );
    }

    let releasedQtyTotal = 0;
    if (
      releasesRequest &&
      kind.outbound &&
      releaseReservationRows.length
    ) {
      const releaseByBalance = new Map<string, { row: Row; quantity: number }>();
      const releasedBySku = new Map<
        string,
        {
          quantity: number;
          clientItemCode?: string;
          productName?: string;
          unitCost?: number;
        }
      >();
      for (const reservation of releaseReservationRows) {
        const skuCode = text(reservation.data.sku_code);
        const locationId = text(reservation.data.location_id);
        const quantity = number(
          reservation.data.reserved_qty ??
            reservation.data.allocated_qty ??
            reservation.data.requested_qty,
        );
        if (!skuCode || !locationId || quantity <= 0) {
          throw new HttpsError(
            "failed-precondition",
            `Reserva ${reservation.id} não possui SKU, localização e quantidade válidos para liberação.`,
          );
        }
        const balanceRow = (releaseBalancesBySku.get(skuCode) ?? []).find(
          (row) => text(row.data.location_id) === locationId,
        );
        if (!balanceRow) {
          throw new HttpsError(
            "failed-precondition",
            `Saldo físico da reserva ${reservation.id} não foi encontrado para liberação.`,
          );
        }
        const key = balanceKey(customerCode, skuCode, locationId);
        const entry = releaseByBalance.get(key) ?? {
          row: balanceRow,
          quantity: 0,
        };
        entry.quantity += quantity;
        releaseByBalance.set(key, entry);
        const skuEntry = releasedBySku.get(skuCode) ?? {
          quantity: 0,
          clientItemCode: text(reservation.data.client_item_code) || undefined,
          productName: text(reservation.data.product_name) || undefined,
          unitCost: number(reservation.data.unit_cost) || undefined,
        };
        skuEntry.quantity += quantity;
        releasedBySku.set(skuCode, skuEntry);
        releasedQtyTotal += quantity;
        transaction.update(reservation.ref, {
          status: "released",
          released_qty: quantity,
          release_reason: input.action === "cancel" ? "customer_request_cancelled" : "customer_request_rejected",
          released_by: actorPayload(actor),
          released_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      for (const entry of releaseByBalance.values()) {
        const qtyOnHand = number(entry.row.data.qty_on_hand);
        const qtyReserved = number(entry.row.data.qty_reserved);
        const nextReserved = qtyReserved - entry.quantity;
        if (nextReserved < 0) {
          throw new HttpsError(
            "failed-precondition",
            `Reserva registrada (${qtyReserved}) é menor que a liberação (${entry.quantity}) no saldo ${entry.row.id}. Faça uma reconciliação antes de rejeitar.`,
          );
        }
        transaction.update(entry.row.ref, {
          qty_reserved: nextReserved,
          qty_available: qtyOnHand - nextReserved,
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      const releasedAfter = [...releaseByBalance.values()].map((entry) => ({
        row: entry.row,
        reservedAfter: number(entry.row.data.qty_reserved) - entry.quantity,
      }));
      for (const [skuCode, released] of releasedBySku) {
        const skuRows = releaseBalancesBySku.get(skuCode) ?? [];
        const qtyOnHand = skuRows.reduce(
          (sum, row) => sum + number(row.data.qty_on_hand),
          0,
        );
        const qtyReservedAfter = Math.max(
          0,
          skuRows.reduce(
            (sum, row) => sum + number(row.data.qty_reserved),
            0,
          ) - released.quantity,
        );
        const source = skuRows[0]?.data ?? {};
        setClientInventorySnapshot(transaction, db, {
          stockId: stockFields.stock_id,
          customerCode,
          skuCode,
          clientItemCode:
            released.clientItemCode ??
            (text(source.client_item_code) || undefined),
          productName:
            released.productName ?? (text(source.product_name) || undefined),
          category: text(source.category) || undefined,
          unitCost: released.unitCost || number(source.unit_cost),
          qtyOnHand,
          qtyReserved: qtyReservedAfter,
          split: clientSplit(
            balancesAfter(
              releaseBalancesBySku.get(skuCode) ?? [],
              reservationWrites(releaseBalancesBySku.get(skuCode) ?? [], releasedAfter),
            ),
          ),
        });
        applyCatalogStockAggregates(
          transaction,
          decisionCatalogTargets.get(skuCode) ?? {},
          { reserved: -released.quantity },
        );
      }
      events.push(
        createDecisionEvent(
          transaction,
          db,
          operationEventId(operationId, "stock_released"),
          {
            type: "stock.reservation_released",
            title: "Reserva de estoque liberada",
            description: `${releasedQtyTotal} unidade(s) liberada(s) após rejeição da solicitação.`,
            severity: "info",
            entity_type: "reserva_estoque",
            entity_id: requestId,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              customer_request_id: requestId,
              released_qty_total: releasedQtyTotal,
              reservation_count: releaseReservationRows.length,
            },
          },
          actor,
        ),
      );
    }

    const decisionEventInput: OperationalEventInput = {
      type: `customer_request.${nextStatus}`,
      title:
        input.action === "approve"
          ? "Solicitação aprovada"
          : input.action === "reject"
            ? "Solicitação rejeitada"
            : input.action === "cancel"
              ? "Solicitação cancelada pelo cliente"
              : "Solicitação encerrada",
      description,
      severity: input.action === "approve" ? "attention" : "info",
      entity_type: "solicitacao_cliente",
      entity_id: requestId,
      customer_code: customerCode,
      ...stockFields,
      payload: { action: input.action, reason: input.reason, ...created },
    };
    events.unshift(
      // Cancelamento pelo cliente vai para a caixa da equipe: quem estava
      // para separar precisa saber. Decisão da própria Dutelog, não.
      input.action === "cancel"
        ? createEvent(transaction, db, operationEventId(operationId, "request_decision"), decisionEventInput, actor)
        : createDecisionEvent(
            transaction,
            db,
            operationEventId(operationId, "request_decision"),
            decisionEventInput,
            actor,
          ),
    );

    // Chegada vinculada que já foi conferida: o portal continua em "recebido",
    // como fica quando a conferência vem depois da aprovação. A chegada por
    // caixa só conta como recebida depois da última guarda (decisão 20): até
    // lá, as peças estão no RECEBIMENTO, e a última guarda fecha o aviso.
    const linkedReceived =
      ["received", "completed"].includes(
        text(linkedReceipt?.data.status).toLowerCase(),
      ) &&
      (conferenceModeOf(linkedReceipt?.data) !== "per_box" ||
        text(linkedReceipt?.data.putaway_status) === "completed");
    const inboundStatus = linkedReceived ? "received" : "receiving_created";
    // A recusa e o cancelamento da solicitação de um evento cancelam a edição
    // na mesma transação, com o motivo (eventos, parte 7).
    if (releasesRequest && edicaoDoEvento) {
      const cancelada = cancelarEdicaoPeloPedido(
        transaction,
        db,
        edicaoDoEvento,
        input.reason ?? null,
        actor,
        occurredAt,
      );
      if (cancelada) events.push(cancelada);
    }
    if (request.local_replenishment === true && nextStatus !== "closed") {
      transaction.update(replenishmentRef(db, customerCode, stock.stock_id, requestId), compact({
        status: nextStatus, order_id: created.order_id, order_number: created.order_number,
        pick_task_id: created.pick_task_id, updated_at: FieldValue.serverTimestamp(),
      }));
    }
    const cancelledBeforeConfirmation = releasesRequest && request.stock_reservation_status === "awaiting_confirmation";
    transaction.update(
      requestRef,
      compact({
        status: nextStatus,
        decision_reason: input.reason,
        decided_by: actorPayload(actor),
        decided_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
        created_entities: Object.keys(created).length ? created : undefined,
        stock_reservation_status:
          scheduledEvent ? "scheduled" : releasedQtyTotal > 0 || cancelledBeforeConfirmation ? "released" : undefined,
        ...(scheduledEvent ? { ...scheduledEvent, reserved_quantity_total: total } : {}),
        released_quantity_total: releasedQtyTotal || undefined,
        operational_status: created.pick_task_id
          ? "picking_planned"
          : created.inbound_id
            ? inboundStatus
            : undefined,
      }),
    );
    transaction.set(
      db.collection(collections.clientRequestStatus).doc(requestId),
      compact({
        customer_code: customerCode,
        ...(scheduledEvent ? { ...scheduledEvent, stock_reservation_status: "scheduled", reserved_quantity_total: total } : {}),
        ...(cancelledBeforeConfirmation ? { stock_reservation_status: "released", reserved_quantity_total: 0 } : {}),
        ...stockFields,
        status: linkedReceived ? "closed" : nextStatus,
        operational_status: created.pick_task_id
          ? "picking_planned"
          : created.inbound_id
            ? inboundStatus
            : nextStatus,
        decision_reason: input.reason,
        published_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
      { merge: true },
    );
    for (const row of openInboxRows) {
      transaction.update(row.ref, {
        status: "resolved",
        resolution: `customer_request.${nextStatus}`,
        resolved_by: actorPayload(actor),
        resolved_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    const result = {
      ok: true,
      id: requestId,
      status: nextStatus,
      ...created,
      // No recibo também: a repetição com a mesma chave devolve a edição confirmada.
      ...(edicaoConfirmada ? { event_edition: edicaoConfirmada } : {}),
      events,
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      `customer_request.${input.action}`,
      requestId,
      actor,
      result,
    );
    return result;
  });
}

/**
 * Cancelar pedido (pergunta 59; as regras sem banco em domain/order-cancel.ts).
 * A coordenação cancela, com o motivo, o pedido de saída que ainda não saiu
 * do armazém:
 * - a reserva do pedido sai inteira;
 * - o que já foi separado passa, no razão, da posição para a EXPEDICAO, onde
 *   o item está de fato, e ganha a guarda de volta à posição (a origem do
 *   movimento é interna: não conta na cobrança nem no relógio do estoque);
 * - as tarefas abertas, os volumes e a remessa ficam cancelados.
 * O motivo fica no pedido, na solicitação e no evento, que são da equipe; o
 * portal mostra "Cancelado pela Dutelog" e a data. O pedido de um evento
 * cancela a edição na mesma transação, com o motivo (eventos, parte 7); o
 * pedido já cancelado devolve o recibo sem ler nem tocar a edição.
 */
export async function cancelWarehouseOrderTransaction(
  db: Firestore,
  input: PedidoDeCancelamento,
  actor: OperationalActor,
): Promise<Record<string, unknown>> {
  const orderId = safeDocId(input.order_id);
  const operationId = `op_order_cancel_${digest({ orderId, nonce: input.idempotency_key })}`;
  const inputHash = digest({ ...input, order_id: orderId }, 64);
  const operationRef = db.collection(collections.operations).doc(operationId);
  const orderRef = db.collection(collections.orders).doc(orderId);
  const pickTaskId = `pick_${orderId}`;
  const packTaskId = `pack_${orderId}`;
  const shipmentId = `ship_${orderId}`;
  const occurredAt = new Date().toISOString();

  return db.runTransaction(async (transaction) => {
    const previous = operationResult<Record<string, unknown>>(
      await transaction.get(operationRef),
      inputHash,
    );
    if (previous) return previous;
    await assertInventoryOperationsEnabled(transaction, db);

    const orderSnapshot = await transaction.get(orderRef);
    if (!orderSnapshot.exists) {
      throw new HttpsError("not-found", "Pedido não encontrado.");
    }
    const order = asRecord(orderSnapshot.data());
    const customerCode = text(order.customer_code) || LEGACY_CUSTOMER_CODE;
    await assertLegacyStockWritable(transaction, db, customerCode);
    const statusBefore = text(order.status).toUpperCase();
    const orderNumber = text(order.order_number || order.num_pedido) || orderId;
    if (pedidoJaCancelado(statusBefore)) {
      const result = { ok: true, order_id: orderId, order_number: orderNumber, status: "CANCELADO", already_cancelled: true };
      createOperationReceipt(transaction, operationRef, inputHash, "order.cancel", orderId, actor, result);
      return result;
    }
    const problem = problemaDoCancelamento(statusBefore);
    if (problem) throw new HttpsError("failed-precondition", problem);
    await assertFreightCancellationOpen(transaction, db, orderId, order);

    if (order.event_edition_id && stockIdOf(order) !== DEFAULT_STOCK_ID) throw new HttpsError("failed-precondition", "O pedido de um evento usa o estoque original.");
    // O pedido de um evento (eventos, parte 7): a edição, lida antes de
    // qualquer escrita; o gancho a cancela mais abaixo.
    const edicaoDoEvento = await lerEdicaoDoPedido(
      transaction,
      db,
      order.event_edition_id,
      customerCode,
    );
    const stockFields = { stock_id: stockIdOf(order), ...(text(order.stock_name) && { stock_name: text(order.stock_name) }) };
    const requestId = text(order.customer_request_id);
    const requestRef = requestId
      ? db.collection(collections.customerRequests).doc(requestId)
      : undefined;
    const [requestSnapshot, pickTaskSnapshot, packTaskSnapshot, shipmentSnapshot] = await Promise.all([
      requestRef ? transaction.get(requestRef) : Promise.resolve(undefined),
      transaction.get(db.collection(collections.pickTasks).doc(pickTaskId)),
      transaction.get(db.collection(collections.packTasks).doc(packTaskId)),
      transaction.get(db.collection(collections.shipments).doc(shipmentId)),
    ]);
    if (shipmentSnapshot.exists && !tarefaAberta("shipping", shipmentSnapshot.get("status"))) {
      throw new HttpsError("failed-precondition", "O pedido já saiu do armazém: não se cancela mais.");
    }
    const [pickLines, orderItems, reservations, packages, packageItems, shipmentItems] = await Promise.all([
      readRows(transaction, db.collection(collections.pickLines).where("pick_task_id", "==", pickTaskId)),
      readRows(transaction, db.collection(collections.orderItems).where("order_id", "==", orderId)),
      readRows(transaction, db.collection(collections.stockReservations).where("order_id", "==", orderId)),
      readRows(transaction, db.collection(collections.packages).where("order_id", "==", orderId)),
      readRows(transaction, db.collection(collections.packageItems).where("shipment_id", "==", shipmentId)),
      readRows(transaction, db.collection(collections.shipmentItems).where("shipment_id", "==", shipmentId)),
    ]);

    assertRowsInStock(reservations, stockFields.stock_id);
    // A reserva ainda presa ao pedido: a separada volta à posição pela guarda.
    const releaseRows = reservations.filter((row) =>
      ["reserved", "picked"].includes(text(row.data.status)),
    );
    // O que saiu da prateleira em cada reserva: a separada inteira e, na
    // separação em andamento, o que a linha dela já separou (parte 2).
    const pickLinesById = new Map(pickLines.map((row) => [row.id, row]));
    const outOf = (reservation: Row): number => {
      const quantity = number(reservation.data.reserved_qty || reservation.data.requested_qty);
      if (text(reservation.data.status) === "picked") return quantity;
      return separatedOutOf(pickLinesById.get(pickLineIdOf(reservation.data) ?? ""), quantity);
    };
    // As prateleiras: o separado volta à dele, se ela ainda recebe guarda.
    const positions = releaseRows.some((row) => outOf(row) > 0)
      ? (await transaction.get(db.collection(WAREHOUSE_POSITIONS_COLLECTION))).docs.map((document) => document.data())
      : [];
    const balancesBySku = new Map<string, Row[]>();
    const catalogTargets = new Map<string, CatalogAggregateTarget>();
    for (const skuCode of [...new Set(releaseRows.map((row) => text(row.data.sku_code)).filter(Boolean))]) {
      balancesBySku.set(skuCode, await readRows(transaction, skuBalancesQuery(db, customerCode, skuCode)));
      assertRowsInStock(balancesBySku.get(skuCode)!, stockFields.stock_id);
      const sourceRow = releaseRows.find((row) => text(row.data.sku_code) === skuCode);
      catalogTargets.set(
        skuCode,
        await resolveCatalogAggregateTargets(
          transaction,
          db,
          skuCode,
          text(sourceRow?.data.client_item_code) || undefined,
          { customerCode, stockId: stockFields.stock_id },
        ),
      );
    }

    type Item = { skuCode: string; locationId: string; clientItemCode?: string; productName?: string; unitCost?: number };
    // Cada saldo mexido, com o antes e o que muda: um saldo pode soltar
    // reserva e receber o separado na mesma transação, e grava uma vez só.
    type Ledger = Item & {
      ref: DocumentReference<DocumentData>;
      id: string;
      exists: boolean;
      qtyOnHand: number;
      qtyReserved: number;
      onHandDelta: number;
      reservedDelta: number;
    };
    const ledger = new Map<string, Ledger>();
    const ledgerFor = (row: Row | undefined, item: Item, newId?: string): Ledger => {
      const key = row ? row.ref.path : `${collections.stockBalances}/${newId}`;
      const existing = ledger.get(key);
      if (existing) return existing;
      const entry: Ledger = {
        ...item,
        ref: row?.ref ?? db.collection(collections.stockBalances).doc(newId!),
        id: row?.id ?? newId!,
        exists: Boolean(row),
        qtyOnHand: number(row?.data.qty_on_hand),
        qtyReserved: number(row?.data.qty_reserved),
        onHandDelta: 0,
        reservedDelta: 0,
      };
      ledger.set(key, entry);
      return entry;
    };
    const bySku = new Map<string, Item & { released: number }>();
    // O separado de cada posição: volta à prateleira pela guarda.
    const toGuard = new Map<string, Item & { quantity: number; moves: boolean; source?: Ledger; staging?: Ledger }>();
    let releasedTotal = 0;
    let returnedTotal = 0;
    for (const reservation of releaseRows) {
      const skuCode = text(reservation.data.sku_code);
      const locationId = text(reservation.data.location_id);
      const quantity = number(reservation.data.reserved_qty || reservation.data.requested_qty);
      if (!skuCode || !locationId || quantity <= 0) {
        throw new HttpsError(
          "failed-precondition",
          `Reserva ${reservation.id} não possui SKU, localização e quantidade válidos para liberação.`,
        );
      }
      const balanceRow = (balancesBySku.get(skuCode) ?? []).find(
        (row) => text(row.data.location_id) === locationId,
      );
      if (!balanceRow) {
        throw new HttpsError(
          "failed-precondition",
          `Saldo físico da reserva ${reservation.id} não foi encontrado para liberação.`,
        );
      }
      // O que saiu da prateleira volta pela guarda; o resto da reserva só se solta.
      const out = outOf(reservation);
      // O separado que já está na EXPEDICAO (de um cancelamento de antes) não se move no razão.
      const moves = out > 0 && locationId.toUpperCase() !== LOCAL_DO_CANCELADO;
      const item: Item = {
        skuCode,
        locationId,
        clientItemCode: text(reservation.data.client_item_code) || undefined,
        productName: text(reservation.data.product_name) || undefined,
        unitCost: number(reservation.data.unit_cost) || undefined,
      };
      const source = ledgerFor(balanceRow, item);
      source.reservedDelta -= quantity;
      let staging: Ledger | undefined;
      if (moves) {
        source.onHandDelta -= out;
        const stagingRow = (balancesBySku.get(skuCode) ?? []).find(
          (row) => text(row.data.location_id).toUpperCase() === LOCAL_DO_CANCELADO,
        );
        staging = ledgerFor(
          stagingRow,
          { ...item, locationId: LOCAL_DO_CANCELADO },
          `bal_${digest({ customerCode, skuCode, locationId: LOCAL_DO_CANCELADO })}`,
        );
        staging.onHandDelta += out;
      }
      const skuEntry = bySku.get(skuCode) ?? { ...item, released: 0 };
      skuEntry.released += quantity;
      bySku.set(skuCode, skuEntry);
      releasedTotal += quantity;
      if (out > 0) {
        returnedTotal += out;
        const guardKey = balanceKey(customerCode, skuCode, locationId);
        const guard = toGuard.get(guardKey) ?? { ...item, quantity: 0, moves, source: moves ? source : undefined, staging };
        guard.quantity += out;
        toGuard.set(guardKey, guard);
      }
      transaction.update(
        reservation.ref,
        compact({
          status: "released",
          released_qty: quantity,
          release_reason: "order_cancelled",
          returned_to_location_id: out > 0 ? LOCAL_DO_CANCELADO : undefined,
          // O que saiu da prateleira e volta pela guarda: na separação em andamento, só o já separado.
          returned_qty: out > 0 ? out : undefined,
          released_by: actorPayload(actor),
          released_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
    }

    // O razão: a posição perde a reserva e, do separado, o saldo; a EXPEDICAO o recebe.
    for (const entry of ledger.values()) {
      const nextOnHand = entry.qtyOnHand + entry.onHandDelta;
      const nextReserved = entry.qtyReserved + entry.reservedDelta;
      if (nextReserved < 0 || nextOnHand < nextReserved) {
        throw new HttpsError(
          "failed-precondition",
          `O saldo ${entry.id} não comporta o cancelamento (${entry.qtyOnHand} un., ${entry.qtyReserved} reservadas). Faça uma reconciliação antes de cancelar.`,
        );
      }
      const payload = compact({
        qty_on_hand: nextOnHand,
        qty_reserved: nextReserved,
        qty_available: nextOnHand - nextReserved,
        status: entry.onHandDelta !== 0 ? (nextOnHand > 0 ? "available" : "empty") : undefined,
        updated_at: FieldValue.serverTimestamp(),
      });
      if (entry.exists) {
        transaction.update(entry.ref, payload);
      } else {
        transaction.create(
          entry.ref,
          compact({
            id: entry.id,
            customer_code: customerCode,
            ...stockFields,
            sku_code: entry.skuCode,
            client_item_code: entry.clientItemCode,
            product_name: entry.productName,
            location_id: LOCAL_DO_CANCELADO,
            ...payload,
            source: "wms_order_cancel",
            created_at: FieldValue.serverTimestamp(),
          }),
        );
      }
    }

    // A volta de cada posição: o movimento interno e a guarda, que abre sozinha.
    const running = new Map<string, number>();
    const onHandBefore = (entry: Ledger) => running.get(entry.ref.path) ?? entry.qtyOnHand;
    const returns: Array<Item & { quantity: number; putawayTaskId: string; destination?: string }> = [];
    [...toGuard.values()].forEach((guard, index) => {
      const putawayTaskId = `put_${digest({ orderId, skuCode: guard.skuCode, locationId: guard.locationId, motivo: "order_cancel" })}`;
      // O destino é a prateleira de onde o item saiu. O que saiu de uma área
      // (RECEBIMENTO, EXPEDICAO) ou de uma prateleira que não recebe mais
      // guarda fica sem destino: quem guarda escolhe a posição.
      const back = resolveGuardDestination(guard.locationId, positions, customerCode);
      const destination = "code" in back ? back.code : undefined;
      returns.push({ ...guard, putawayTaskId, destination });
      if (guard.moves && guard.source && guard.staging) {
        const entity = {
          order_id: orderId,
          order_number: orderNumber,
          putaway_task_id: putawayTaskId,
          origem: guard.locationId,
          destino: LOCAL_DO_CANCELADO,
        };
        for (const [entry, type, sign, suffix, kind] of [
          [guard.source, "SAIDA", -1, "out", "order_cancel_out"],
          [guard.staging, "ENTRADA", 1, "in", "order_cancel_in"],
        ] as const) {
          const before = onHandBefore(entry);
          const after = before + sign * guard.quantity;
          running.set(entry.ref.path, after);
          createMovement(
            transaction,
            db,
            movementId(operationId, `return_${suffix}_${index}`),
            {
              type,
              quantity: guard.quantity,
              customerCode,
              skuCode: guard.skuCode,
              clientItemCode: guard.clientItemCode,
              productName: guard.productName,
              locationId: entry.locationId,
              beforeQty: before,
              afterQty: after,
              source: "wms_order_cancel",
              occurredAt,
              entity: { ...entity, ...stockFields, movement_kind: kind },
            },
            actor,
          );
        }
      }
      transaction.create(
        db.collection(collections.putawayTasks).doc(putawayTaskId),
        compact({
          id: putawayTaskId,
          customer_code: customerCode,
          ...stockFields,
          order_id: orderId,
          order_number: orderNumber,
          customer_request_id: requestId || undefined,
          sku_code: guard.skuCode,
          client_item_code: guard.clientItemCode,
          product_name: guard.productName,
          source_location_id: LOCAL_DO_CANCELADO,
          location_id: destination,
          destination_location_id: destination,
          quantity: guard.quantity,
          total_units: guard.quantity,
          status: "planned",
          priority: "normal",
          title: `Guardar ${guard.productName ? nomeComTamanho({ nome: guard.productName, codigo: guard.clientItemCode }) : guard.skuCode}`,
          next_action: "Devolver à posição o item do pedido cancelado.",
          source: "wms_order_cancel",
          created_from_operation_id: operationId,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
    });

    // O portal e o catálogo: o SKU fica com o mesmo saldo e sem a reserva do
    // pedido; o separado que foi para a EXPEDICAO sai do disponível.
    for (const [skuCode, released] of bySku) {
      const skuRows = balancesBySku.get(skuCode) ?? [];
      const source = skuRows[0]?.data ?? {};
      // Cada saldo mexido como fica: o novo (a EXPEDICAO que ainda não
      // existia) com o local com que é criado.
      const ledgerWrites: BalanceWrite[] = [...ledger.values()]
        .filter((entry) => entry.skuCode === skuCode)
        .map((entry) => ({
          ref: entry.ref,
          data: compact({
            location_id: entry.exists ? undefined : entry.locationId,
            qty_on_hand: entry.qtyOnHand + entry.onHandDelta,
            qty_reserved: entry.qtyReserved + entry.reservedDelta,
          }),
        }));
      setClientInventorySnapshot(transaction, db, {
        stockId: stockFields.stock_id,
        customerCode,
        skuCode,
        clientItemCode: released.clientItemCode ?? (text(source.client_item_code) || undefined),
        productName: released.productName ?? (text(source.product_name) || undefined),
        category: text(source.category) || undefined,
        unitCost: released.unitCost || number(source.unit_cost),
        qtyOnHand: skuRows.reduce((sum, row) => sum + number(row.data.qty_on_hand), 0),
        qtyReserved: Math.max(
          0,
          skuRows.reduce((sum, row) => sum + number(row.data.qty_reserved), 0) - released.released,
        ),
        split: clientSplit(
          balancesAfter(balancesBySku.get(skuCode) ?? [], ledgerWrites),
        ),
      });
      applyCatalogStockAggregates(transaction, catalogTargets.get(skuCode) ?? {}, {
        reserved: -released.released,
      });
    }

    // As tarefas, linhas, volumes e a remessa que não terminaram ficam canceladas.
    const cancelled = {
      status: "cancelled",
      cancelled_at: occurredAt,
      cancelled_by: actorPayload(actor),
      updated_at: FieldValue.serverTimestamp(),
    };
    const cancelledTasks: string[] = [];
    if (pickTaskSnapshot.exists && tarefaAberta("picking", pickTaskSnapshot.get("status"))) {
      transaction.update(pickTaskSnapshot.ref, cancelled);
      cancelledTasks.push(`picking:${pickTaskId}`);
    }
    if (packTaskSnapshot.exists && tarefaAberta("packing", packTaskSnapshot.get("status"))) {
      transaction.update(packTaskSnapshot.ref, cancelled);
      cancelledTasks.push(`packing:${packTaskId}`);
    }
    if (shipmentSnapshot.exists) {
      transaction.update(shipmentSnapshot.ref, cancelled);
      cancelledTasks.push(`shipping:${shipmentId}`);
    }
    // A linha já separada fica como histórico; o item do pedido, o volume e a remessa não saem mais.
    for (const row of pickLines) {
      if (!["completed", "cancelled"].includes(text(row.data.status))) transaction.update(row.ref, cancelled);
    }
    for (const row of [...orderItems, ...packages, ...packageItems, ...shipmentItems]) {
      if (text(row.data.status) !== "cancelled") transaction.update(row.ref, cancelled);
    }

    const reservationStatus = requestSnapshot?.get("stock_reservation_status");
    const cancelsEvent = stockFields.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled() && (reservationStatus === "scheduled" || reservationStatus === "picking");
    if (cancelsEvent) {
      const items = normalizeStoredItems(requestSnapshot!.data()!);
      for (const skuCode of itemsBySku(items).keys()) {
        transaction.update(eventReservationRef(db, requestId, skuCode), {
          status: "cancelled", physical_qty: 0, updated_at: FieldValue.serverTimestamp(),
        });
        touchEventCalendar(transaction, db, customerCode, skuCode);
      }
    }
    transaction.update(orderRef, {
      status: "CANCELADO",
      status_before_cancel: statusBefore,
      cancel_reason: input.reason,
      cancel_origin: "dutelog",
      cancelled_at: occurredAt,
      cancelled_by: actorPayload(actor),
      updated_at: FieldValue.serverTimestamp(),
    });
    if (requestSnapshot?.get("local_replenishment") === true) {
      transaction.update(replenishmentRef(db, customerCode, stockFields.stock_id, requestId), {
        status: "cancelled", updated_at: FieldValue.serverTimestamp(),
      });
    }
    if (requestRef && requestSnapshot?.exists) {
      transaction.update(
        requestRef,
        compact({
          status: "cancelled",
          operational_status: "cancelled",
          cancel_origin: "dutelog",
          cancel_reason: input.reason,
          cancelled_at: occurredAt,
          cancelled_by: actorPayload(actor),
          stock_reservation_status: cancelsEvent || releasedTotal > 0 ? "released" : undefined,
          ...(cancelsEvent ? { reserved_quantity_total: 0 } : {}),
          released_quantity_total: reservationStatus === "scheduled" ? number(requestSnapshot.get("reserved_quantity_total")) : releasedTotal || undefined,
          updated_at: FieldValue.serverTimestamp(),
        }),
      );
      // O portal: cancelado pela Dutelog e a data, sem o motivo.
      transaction.set(
        db.collection(collections.clientRequestStatus).doc(requestId),
        {
          customer_code: customerCode,
          ...stockFields,
          status: "cancelled",
          operational_status: "cancelled",
          ...(cancelsEvent ? { stock_reservation_status: "released", reserved_quantity_total: 0 } : {}),
          cancel_origin: "dutelog",
          cancelled_at: occurredAt,
          published_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    updateClientTracking(transaction, db, orderId, {
      customer_code: customerCode,
      ...stockFields,
      order_number: orderNumber,
      status: "cancelled",
      status_label: ROTULO_DO_CANCELADO,
      cancel_origin: "dutelog",
      cancelled_at: occurredAt,
      timeline: FieldValue.arrayUnion(
        clientTimelineEntry("cancelled", ROTULO_DO_CANCELADO, actor, occurredAt),
      ),
    });

    const events: OperationalEventSummary[] = [];
    // A edição do evento cancelada com o pedido, com o mesmo motivo; a já
    // cancelada não grava de novo.
    if (edicaoDoEvento) {
      const cancelada = cancelarEdicaoPeloPedido(
        transaction,
        db,
        edicaoDoEvento,
        input.reason,
        actor,
        occurredAt,
      );
      if (cancelada) events.push(cancelada);
    }
    // A descrição vai ao rascunho de aviso ao cliente: só o número do pedido.
    events.push(
      createEvent(
        transaction,
        db,
        operationEventId(operationId, "order_cancelled"),
        {
          type: "order.cancelled",
          title: "Pedido cancelado pela Dutelog",
          description: orderNumber,
          severity: "info",
          entity_type: "pedido",
          entity_id: orderId,
          customer_code: customerCode,
          ...stockFields,
          payload: {
            order_id: orderId,
            order_number: orderNumber,
            customer_request_id: requestId || undefined,
            status_before: statusBefore,
            reason: input.reason,
            released_qty_total: releasedTotal,
            returned_qty_total: returnedTotal,
            putaway_task_ids: returns.map((item) => item.putawayTaskId),
            cancelled_tasks: cancelledTasks,
          },
          occurred_at: occurredAt,
        },
        actor,
      ),
    );
    if (releasedTotal > 0) {
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "stock_released"),
          {
            type: "stock.reservation_released",
            title: "Reserva de estoque liberada",
            description: `${releasedTotal} unidade(s) liberada(s) com o cancelamento do pedido.`,
            severity: "info",
            entity_type: "reserva_estoque",
            entity_id: orderId,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              order_id: orderId,
              customer_request_id: requestId || undefined,
              release_reason: "order_cancelled",
              released_qty_total: releasedTotal,
              returned_qty_total: returnedTotal,
              reservation_count: releaseRows.length,
            },
            occurred_at: occurredAt,
          },
          actor,
        ),
      );
    }
    // A entrega pela Dutelog que já virou demanda continua na Operação: quem cancela lá é a coordenação.
    const demanda = text(asRecord(order.entrega).demanda);
    if (demanda) {
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "delivery_demand"),
          {
            type: "expedicao.demand_left_open",
            title: "A entrega do pedido cancelado continua na Operação",
            description: `${orderNumber}: cancele a demanda ${demanda} na Operação.`,
            severity: "attention",
            entity_type: "pedido",
            entity_id: orderId,
            customer_code: customerCode,
            ...stockFields,
            payload: { order_id: orderId, order_number: orderNumber, demanda },
            occurred_at: occurredAt,
          },
          actor,
        ),
      );
    }

    // Sem os campos vazios: a repetição devolve o recibo, que os perde.
    const result = compactValue({
      ok: true,
      order_id: orderId,
      order_number: orderNumber,
      status: "CANCELADO",
      status_before: statusBefore,
      released_qty: releasedTotal,
      returned_qty: returnedTotal,
      returns: returns.map((item) => ({
        sku_code: item.skuCode,
        client_item_code: item.clientItemCode,
        product_name: item.productName,
        quantity: item.quantity,
        location_id: item.locationId,
        destination_location_id: item.destination,
        putaway_task_id: item.putawayTaskId,
      })),
      cancelled_tasks: cancelledTasks,
      demanda: demanda || undefined,
      events,
    }) as Record<string, unknown>;
    createOperationReceipt(transaction, operationRef, inputHash, "order.cancel", orderId, actor, result);
    return result;
  });
}

const taskCollections: Record<string, string> = {
  receiving: collections.inboundReceipts,
  putaway: collections.putawayTasks,
  picking: collections.pickTasks,
  packing: collections.packTasks,
  shipping: collections.shipments,
};

const taskFlows: Record<string, string[]> = {
  receiving: ["created", "checking", "received"],
  putaway: ["planned", "in_progress", "completed"],
  picking: ["planned", "in_progress", "completed"],
  packing: ["ready", "in_progress", "completed"],
  shipping: ["ready_to_dispatch", "dispatched", "delivered"],
};

function nextStatus(type: string, currentStatus: string) {
  if (currentStatus === "cancelled") {
    throw new HttpsError("failed-precondition", "Tarefa cancelada com o pedido.");
  }
  const flow = taskFlows[type];
  const index = flow?.indexOf(currentStatus);
  if (!flow || index == null || index < 0) {
    throw new HttpsError(
      "failed-precondition",
      `Status ${currentStatus || "vazio"} não pertence ao fluxo ${type}.`,
    );
  }
  if (index === flow.length - 1) {
    throw new HttpsError("already-exists", "Tarefa operacional já finalizada.");
  }
  return flow[index + 1];
}

function taskParts(taskUid: string) {
  const [type, ...idParts] = taskUid.split(":");
  const id = idParts.join(":");
  if (!type || !id || !taskCollections[type]) {
    throw new HttpsError("invalid-argument", "Tarefa operacional inválida.");
  }
  return { type, id: safeDocId(id), collection: taskCollections[type] };
}

function completionEvent(type: string, status: string) {
  const mapping: Record<string, Record<string, string>> = {
    receiving: { checking: "inbound.checking", received: "inbound.checked" },
    putaway: { in_progress: "putaway.started", completed: "putaway.completed" },
    picking: { in_progress: "picking.started", completed: "picking.completed" },
    packing: { in_progress: "packing.started", completed: "packing.completed" },
    shipping: {
      dispatched: "shipment.dispatched",
      delivered: "shipment.delivered",
    },
  };
  return mapping[type]?.[status] ?? `${type}.advanced`;
}

/**
 * A porta da conclusão da chegada por caixa (inbound-boxes.ts,
 * completeInboundBoxReceipt) passa `boxEntry`; sem ela, a chegada por caixa
 * segue recusada aqui (a porta genérica e a API REST v1).
 */
export type AdvanceWarehouseTaskOptions = {
  boxEntry?: { selectedCustomer?: string };
};

export async function advanceWarehouseTaskTransaction(
  db: Firestore,
  input: AdvanceOperationalTaskInput,
  actor: OperationalActor,
  options: AdvanceWarehouseTaskOptions = {},
) {
  const { type, id, collection } = taskParts(input.task_uid);
  const expectedStatus = text(input.expected_status).toLowerCase() || undefined;
  if (!input.idempotency_key && !expectedStatus) {
    throw new HttpsError(
      "invalid-argument",
      "Informe idempotency_key ou expected_status para avançar a tarefa.",
    );
  }
  const operationNonce = input.idempotency_key ?? expectedStatus;
  const operationId = `op_advance_${digest({ task: input.task_uid, operationNonce })}`;
  const inputHash = digest(
    { ...input, task_uid: input.task_uid, expected_status: expectedStatus },
    64,
  );
  const operationRef = db.collection(collections.operations).doc(operationId);
  const taskRef = db.collection(collection).doc(id);
  const occurredAt = new Date().toISOString();

  return db.runTransaction(async (transaction) => {
    const operationSnapshot = await transaction.get(operationRef);
    const previous = operationResult<Record<string, unknown>>(
      operationSnapshot,
      inputHash,
    );
    if (previous) return previous;

    await assertInventoryOperationsEnabled(transaction, db);

    const taskSnapshot = await transaction.get(taskRef);
    if (!taskSnapshot.exists) {
      throw new HttpsError("not-found", "Tarefa operacional não encontrada.");
    }
    const task = asRecord(taskSnapshot.data());
    const currentStatus = text(task.status).toLowerCase();
    if (expectedStatus && currentStatus !== expectedStatus) {
      throw new HttpsError(
        "failed-precondition",
        `Status divergente: esperado ${expectedStatus}, encontrado ${currentStatus}.`,
      );
    }
    let targetStatus = nextStatus(type, currentStatus);
    // A chegada por caixa vai direto a received pela porta dela (parte 4d).
    const boxEntry = type === "receiving" ? options.boxEntry : undefined;
    if (boxEntry) targetStatus = boxEntryTarget(task, boxEntry.selectedCustomer);
    let boxEntryPlan: EntradaPorCaixa | undefined;
    /** O local da linha na entrada: na chegada por caixa, sempre o RECEBIMENTO. */
    const receivingLocationOf = (row: Row) =>
      boxEntry
        ? AREA_DE_RECEBIMENTO
        : text(row.data.location_id || task.location_id || task.receiving_location) ||
          "RECEBIMENTO";
    const customerCode = text(task.customer_code) || LEGACY_CUSTOMER_CODE;
    await assertLegacyStockWritable(transaction, db, customerCode);
    const stockFields = { stock_id: stockIdOf(task), ...(text(task.stock_name) && { stock_name: text(task.stock_name) }) };
    const orderId = text(task.order_id);
    const requestId = text(task.customer_request_id);
    const operation = input.operation ?? {};
    if (type === "putaway") {
      // A guarda da caixa tem porta própria (parte 4b).
      assertLinePutaway(task);
      targetStatus = putawayAdvanceStatus(
        currentStatus,
        text(operation.destination_location_id || operation.location_id),
      );
    }

    let inboundItems: Row[] = [];
    // Foto e atributos do SKU, lidos antes da escrita, para a linha da chegada que nasceu vazia.
    let cadastrosDoAvisoDaChegada = new Map<string, CadastroDoAviso>();
    let pickLines: Row[] = [];
    let pickingConfirmationsById = new Map<
      string,
      {
        qty_picked?: number;
        status?: string;
        notes?: string;
        shortage_reason?: string;
        shortage_detail?: string;
        separated_at?: string;
      }
    >();
    // Separar a menos (pergunta 59): cada linha conferida e, na que veio a
    // menos, o item, a reserva e o saldo de onde a diferença se solta.
    let separatedLines: LinhaSeparada[] = [];
    const shortLines: Array<{
      line: LinhaSeparada;
      lineNumber: number;
      orderItem: Row;
      reservation: Row;
      skuCode: string;
      locationId: string;
      clientItemCode?: string;
      productName?: string;
    }> = [];
    const shortBalances = new Map<string, BalanceState & { released: number }>();
    let openPickExceptions: Row[] = [];
    let packingConfirmationsById = new Map<
      string,
      { qty_packed?: number; status?: string; notes?: string }
    >();
    let orderItems: Row[] = [];
    let reservations: Row[] = [];
    let shipmentItems: Row[] = [];
    let packages: Row[] = [];
    let localPackedContents: Row[] = [];
    let orderRow: Row | undefined;
    let requestRow: Row | undefined;
    const balanceStates = new Map<string, BalanceState>();
    const taskCatalogTargets = new Map<string, CatalogAggregateTarget>();
    // Os saldos de todos os locais de cada SKU que a tarefa mexe, lidos antes
    // da primeira escrita: o portal conta o disponível e o em recebimento deles.
    const skuBalanceRows = new Map<string, Row[]>();
    const loadSkuBalances = async (skuCode: string) => {
      if (!skuBalanceRows.has(skuCode)) {
        skuBalanceRows.set(
          skuCode,
          await readRows(transaction, skuBalancesQuery(db, customerCode, skuCode)),
        );
      }
      const rows = skuBalanceRows.get(skuCode)!;
      assertRowsInStock(rows, stockFields.stock_id);
      return rows;
    };
    /** O saldo de BalanceState como a tarefa grava. */
    const stateWrite = (state: BalanceState): BalanceWrite => ({
      ref: state.row.ref,
      data: {
        location_id: text(state.row.data.location_id) || state.locationId,
        qty_on_hand: state.qtyOnHand,
        qty_reserved: state.qtyReserved,
      },
    });

    if (requestId) {
      const snapshot = await transaction.get(
        db.collection(collections.customerRequests).doc(requestId),
      );
      if (snapshot.exists) {
        requestRow = {
          id: snapshot.id,
          ref: snapshot.ref,
          data: snapshot.data() ?? {},
        };
      }
    }
    if (orderId) {
      const snapshot = await transaction.get(
        db.collection(collections.orders).doc(orderId),
      );
      if (snapshot.exists) {
        orderRow = {
          id: snapshot.id,
          ref: snapshot.ref,
          data: snapshot.data() ?? {},
        };
      }
    }
    if ((orderRow?.data.event_edition_id || task.event_period_request_id) && stockFields.stock_id !== DEFAULT_STOCK_ID) throw new HttpsError("failed-precondition", "O pedido de um evento usa o estoque original.");
    // O pedido de um evento (eventos, parte 7): a edição, lida antes da
    // primeira escrita. As tarefas não levam o campo; o pedido leva. O
    // packing concluído a separa e a entrega a leva ao evento, mais abaixo.
    const edicaoDoEvento = await lerEdicaoDoPedido(
      transaction,
      db,
      orderRow?.data.event_edition_id,
      customerCode,
    );

    assertRowsInStock([...(orderRow ? [orderRow] : []), ...(requestRow ? [requestRow] : [])], stockFields.stock_id);
    if (type === "receiving" && targetStatus === "received") {
      if (!boxEntry) assertLineConference(task, "concluir");
      inboundItems = await readRows(
        transaction,
        db.collection(collections.inboundItems).where("receipt_id", "==", id),
      );
      assertRowsInStock(inboundItems, stockFields.stock_id);
      if (!inboundItems.length) {
        throw new HttpsError(
          "failed-precondition",
          "Recebimento não possui linhas para confirmar.",
        );
      }
      if (boxEntry) {
        // As caixas da chegada, e o contador CX que o "Iniciar caixa" grava:
        // a caixa iniciada no mesmo instante derruba uma das duas transações.
        const [boxRows] = await Promise.all([
          readRows(
            transaction,
            db.collection(WAREHOUSE_BOXES_COLLECTION).where("receipt_id", "==", id),
          ),
          transaction.get(
            db.collection(WAREHOUSE_COUNTERS_COLLECTION).doc(BOX_COUNTER_DOC),
          ),
        ]);
        assertRowsInStock(boxRows, stockFields.stock_id);
        boxEntryPlan = entradaPorCaixa({
          receiptId: id,
          receiptNumber: text(task.receipt_number) || id,
          owner: customerCode,
          linhas: inboundItems.map((row) => ({ ...row.data, id: row.id })),
          caixas: boxRows.map((row) => ({ ...row.data, code: row.id })),
          nota: input.note,
        });
      }
      const keys = new Map<string, { skuCode: string; locationId: string }>();
      for (const row of inboundItems) {
        const skuCode = text(row.data.sku_code);
        const locationId = receivingLocationOf(row);
        if (!skuCode) {
          throw new HttpsError(
            "failed-precondition",
            `Linha ${number(row.data.line_number) || row.id} está com código a definir. Informe o código da etiqueta na conferência antes de concluir.`,
          );
        }
        keys.set(balanceKey(customerCode, skuCode, locationId), {
          skuCode,
          locationId,
        });
      }
      // Na chegada por caixa, a conferência e a divergência são das caixas (entradaPorCaixa).
      const uncheckedRows = boxEntry ? [] : inboundItems.filter((row) => {
        const status = text(row.data.status);
        return (
          status !== "checked" &&
          status !== "divergence" &&
          !row.data.checked_at
        );
      });
      if (uncheckedRows.length > 0) {
        throw new HttpsError(
          "failed-precondition",
          `Salve a conferência física de ${uncheckedRows.length} linha(s) antes de concluir a entrada.`,
        );
      }
      const divergentRows = boxEntry ? [] : inboundItems.filter((row) => {
        const differenceQty =
          row.data.difference_qty === undefined
            ? number(row.data.received_qty) - number(row.data.expected_qty)
            : number(row.data.difference_qty);
        return (
          differenceQty !== 0 ||
          text(row.data.status) === "divergence" ||
          text(row.data.conference_status) === "short" ||
          text(row.data.conference_status) === "over"
        );
      });
      if (divergentRows.length > 0 && !text(input.note)) {
        throw new HttpsError(
          "failed-precondition",
          `Recebimento possui ${divergentRows.length} linha(s) com divergência. Informe a justificativa operacional antes de concluir.`,
        );
      }
      for (const [key, value] of keys) {
        const rows = await readRows(
          transaction,
          exactBalanceQuery(db, customerCode, value.skuCode, value.locationId),
        );
        if (rows.length > 1)
          assertSingleBalance(rows, value.skuCode, value.locationId);
        const row = rows[0] ?? {
          id: `bal_${digest({ customerCode, ...value })}`,
          ref: db
            .collection(collections.stockBalances)
            .doc(`bal_${digest({ customerCode, ...value })}`),
          data: {},
        };
        const qtyOnHand = number(row.data.qty_on_hand);
        const qtyReserved = number(row.data.qty_reserved);
        if (qtyOnHand < 0 || qtyReserved < 0 || qtyReserved > qtyOnHand) {
          throw new HttpsError(
            "failed-precondition",
            `Saldo inconsistente para SKU ${value.skuCode} no local ${value.locationId}.`,
          );
        }
        balanceStates.set(key, {
          row,
          skuCode: value.skuCode,
          locationId: value.locationId,
          qtyOnHand,
          qtyReserved,
        });
        await loadSkuBalances(value.skuCode);
      }
      const receivingCatalogSkus = new Map<string, string | undefined>();
      for (const row of inboundItems) {
        const skuCode = text(row.data.sku_code);
        if (!receivingCatalogSkus.has(skuCode)) {
          receivingCatalogSkus.set(
            skuCode,
            text(row.data.client_item_code) || undefined,
          );
        }
      }
      for (const [skuCode, clientItemCode] of receivingCatalogSkus) {
        taskCatalogTargets.set(
          skuCode,
          await resolveCatalogAggregateTargets(
            transaction,
            db,
            skuCode,
            clientItemCode,
            { customerCode, stockId: stockFields.stock_id },
          ),
        );
      }
      cadastrosDoAvisoDaChegada = await lerCadastrosDoAviso(
        transaction,
        db,
        customerCode,
        [...receivingCatalogSkus.keys()],
      );
    }

    if (type === "picking" && targetStatus === "completed") {
      if (!orderId || !orderRow) {
        throw new HttpsError(
          "failed-precondition",
          "Picking sem pedido válido.",
        );
      }
      pickLines = await readRows(
        transaction,
        db.collection(collections.pickLines).where("pick_task_id", "==", id),
      );
      orderItems = await readRows(
        transaction,
        db.collection(collections.orderItems).where("order_id", "==", orderId),
      );
      reservations = await readRows(
        transaction,
        db
          .collection(collections.stockReservations)
          .where("order_id", "==", orderId),
      );
      assertRowsInStock([...pickLines, ...orderItems, ...reservations], stockFields.stock_id);
      if (!pickLines.length || !orderItems.length || !reservations.length) {
        throw new HttpsError(
          "failed-precondition",
          "Picking não possui linhas e reservas consistentes.",
        );
      }
      const pickingConfirmations = Array.isArray(operation.picking_lines)
        ? operation.picking_lines
        : [];
      if (!pickingConfirmations.length) {
        throw new HttpsError(
          "failed-precondition",
          "Informe a conferência física das linhas antes de concluir o picking.",
        );
      }
      pickingConfirmationsById = new Map(
        pickingConfirmations.map((line) => [text(line.pick_line_id), line]),
      );
      // A bancada conclui com o progresso que leu das linhas: a linha desfeita
      // ou separada de novo depois dessa leitura não entra na conclusão.
      for (const row of pickLines) {
        const lido = pickingConfirmationsById.get(row.id)?.separated_at;
        if (lido !== undefined && text(row.data.separated_at) !== text(lido)) {
          throw new HttpsError(
            "failed-precondition",
            "A separação mudou enquanto o pedido era concluído. Atualize e tente de novo.",
            { code: "SEPARATION_CHANGED", pick_line_id: row.id },
          );
        }
      }
      separatedLines = conferirSeparacao(
        pickLines.map((row) => ({
          id: row.id,
          produto: text(row.data.product_name) || text(row.data.sku_code) || row.id,
          pedido: requiredPositive(row.data.qty_to_pick, `Quantidade de ${row.id}`),
        })),
        pickingConfirmationsById,
        actor.role,
      );
      if (separatedLines.some((line) => line.diferenca > 0)) {
        // A linha, o item do pedido e a reserva andam pelo número da linha
        // (a aprovação cria os três juntos).
        const byLineNumber = (rows: Row[]) =>
          new Map(rows.map((row) => [number(row.data.line_number), row]));
        const pickLinesById = new Map(pickLines.map((row) => [row.id, row]));
        const itemsByLine = byLineNumber(orderItems);
        const reservationsByLine = byLineNumber(reservations);
        for (const line of separatedLines) {
          if (line.diferenca === 0) continue;
          const pickLine = pickLinesById.get(line.id)!;
          const lineNumber = number(pickLine.data.line_number);
          const orderItem = itemsByLine.get(lineNumber);
          const reservation = reservationsByLine.get(lineNumber);
          const skuCode = text(pickLine.data.sku_code);
          const locationId = text(pickLine.data.location_id);
          if (
            !lineNumber ||
            !orderItem ||
            !reservation ||
            !skuCode ||
            !locationId ||
            text(reservation.data.sku_code) !== skuCode ||
            text(reservation.data.location_id) !== locationId ||
            number(reservation.data.reserved_qty || reservation.data.requested_qty) !== line.pedido
          ) {
            throw new HttpsError(
              "failed-precondition",
              `A linha ${line.id} não confere com o item e a reserva do pedido. Separe completo ou cancele o pedido.`,
            );
          }
          shortLines.push({
            line,
            lineNumber,
            orderItem,
            reservation,
            skuCode,
            locationId,
            clientItemCode: text(reservation.data.client_item_code) || undefined,
            productName: text(reservation.data.product_name || pickLine.data.product_name) || undefined,
          });
        }
        // A diferença sai da reserva do saldo da posição.
        for (const short of shortLines) {
          const key = balanceKey(customerCode, short.skuCode, short.locationId);
          const known = shortBalances.get(key);
          if (known) {
            known.released += short.line.diferenca;
            continue;
          }
          const row = assertSingleBalance(
            await readRows(
              transaction,
              exactBalanceQuery(db, customerCode, short.skuCode, short.locationId),
            ),
            short.skuCode,
            short.locationId,
          );
          shortBalances.set(key, {
            row,
            skuCode: short.skuCode,
            locationId: short.locationId,
            qtyOnHand: number(row.data.qty_on_hand),
            qtyReserved: number(row.data.qty_reserved),
            released: short.line.diferenca,
          });
          await loadSkuBalances(short.skuCode);
        }
        for (const balance of shortBalances.values()) {
          if (balance.qtyReserved < balance.released) {
            throw new HttpsError(
              "failed-precondition",
              `O saldo de ${balance.skuCode} no local ${balance.locationId} não tem a reserva do pedido. Faça uma reconciliação antes de separar.`,
            );
          }
        }
        for (const short of shortLines) {
          if (!taskCatalogTargets.has(short.skuCode)) {
            taskCatalogTargets.set(
              short.skuCode,
              await resolveCatalogAggregateTargets(transaction, db, short.skuCode, short.clientItemCode, { customerCode, stockId: stockFields.stock_id }),
            );
          }
        }
        // A falta que quem opera registrou pelo Tratar fica resolvida com a decisão.
        openPickExceptions = (
          await readRows(
            transaction,
            db.collection(collections.qualityExceptions).where("task_id", "==", id),
          )
        ).filter(
          (row) =>
            text(row.data.task_type) === "picking" &&
            ["open", "in_review"].includes(text(row.data.status) || "open"),
        );
      }
    }

    if (type === "packing" && targetStatus === "completed") {
      if (!orderId || !orderRow) {
        throw new HttpsError(
          "failed-precondition",
          "Packing sem pedido válido.",
        );
      }
      // O item que a separação a menos zerou não se embala (pergunta 59).
      orderItems = (
        await readRows(
          transaction,
          db.collection(collections.orderItems).where("order_id", "==", orderId),
        )
      ).filter((row) => text(row.data.status) !== "short");
      assertRowsInStock(orderItems, stockFields.stock_id);
      if (!orderItems.length) {
        throw new HttpsError(
          "failed-precondition",
          "Packing não possui itens separados.",
        );
      }
      const notPicked = orderItems.filter(
        (row) =>
          text(row.data.status) !== "picked" &&
          number(row.data.picked_qty) <= 0,
      );
      if (notPicked.length > 0) {
        throw new HttpsError(
          "failed-precondition",
          `Packing possui ${notPicked.length} item(ns) ainda não separados fisicamente.`,
        );
      }
      if (!text(operation.seal_code || task.seal_code)) {
        throw new HttpsError(
          "failed-precondition",
          "Informe o lacre do volume antes de fechar o packing.",
        );
      }
      const packingConfirmations = Array.isArray(operation.packing_lines)
        ? operation.packing_lines
        : [];
      if (!packingConfirmations.length) {
        throw new HttpsError(
          "failed-precondition",
          "Informe a conferência física das linhas antes de fechar o packing.",
        );
      }
      packingConfirmationsById = new Map(
        packingConfirmations.map((line) => [text(line.order_item_id), line]),
      );
      for (const row of orderItems) {
        const confirmation = packingConfirmationsById.get(row.id);
        if (!confirmation) {
          throw new HttpsError(
            "failed-precondition",
            `Item ${row.id} não foi conferido fisicamente no packing.`,
          );
        }
        const expectedQty = requiredPositive(
          row.data.picked_qty || row.data.allocated_qty,
          `Quantidade separada de ${row.id}`,
        );
        const packedQty = requiredPositive(
          confirmation.qty_packed,
          `Quantidade embalada de ${row.id}`,
        );
        const confirmationStatus = text(confirmation.status || "confirmed");
        if (!["confirmed", "ok", "packed", "completed"].includes(confirmationStatus)) {
          throw new HttpsError(
            "failed-precondition",
            `Item ${row.id} não está OK para concluir o packing.`,
          );
        }
        if (packedQty !== expectedQty) {
          throw new HttpsError(
            "failed-precondition",
            `Item ${row.id} tem ${packedQty} unidade(s) embaladas, mas esperava ${expectedQty}. Registre exceção antes de concluir.`,
          );
        }
      }
      // Os volumes da bancada (parte 4a): numerados de 1 a N, nenhum vazio, e
      // cada item do pedido inteiro dentro deles, nem mais nem menos.
      const volumes = Array.isArray(operation.volumes) ? operation.volumes : [];
      if (volumes.length) {
        const numbers = volumes.map((volume) => number(volume.number)).sort((left, right) => left - right);
        if (numbers.some((value, index) => value !== index + 1)) {
          throw new HttpsError(
            "failed-precondition",
            "Os volumes do pedido não estão numerados de 1 em diante. Atualize e tente de novo.",
          );
        }
        const inVolumes = new Map<string, number>();
        for (const volume of volumes) {
          const items = Array.isArray(volume.items) ? volume.items : [];
          if (!items.length) {
            throw new HttpsError("failed-precondition", `O volume ${number(volume.number)} está vazio.`);
          }
          for (const item of items) {
            const itemId = text(item.order_item_id);
            const quantity = requiredPositive(item.qty, `Quantidade no volume ${number(volume.number)}`);
            inVolumes.set(itemId, (inVolumes.get(itemId) ?? 0) + quantity);
          }
        }
        const known = new Set(orderItems.map((row) => row.id));
        const unknown = [...inVolumes.keys()].find((itemId) => !known.has(itemId));
        if (unknown !== undefined) {
          throw new HttpsError("failed-precondition", `O item ${unknown || "sem código"} dos volumes não é deste pedido.`);
        }
        for (const row of orderItems) {
          const expectedQty = number(row.data.picked_qty || row.data.allocated_qty);
          const inside = inVolumes.get(row.id) ?? 0;
          if (inside !== expectedQty) {
            throw new HttpsError(
              "failed-precondition",
              `Item ${row.id} tem ${inside} unidade(s) nos volumes, mas ${expectedQty} separada(s). Atualize e tente de novo.`,
            );
          }
        }
      }
    }

    if (
      type === "shipping" &&
      (targetStatus === "dispatched" || targetStatus === "delivered")
    ) {
      if (!orderId || !orderRow) {
        throw new HttpsError(
          "failed-precondition",
          "Expedição sem pedido válido.",
        );
      }
      shipmentItems = await readRows(
        transaction,
        db.collection(collections.shipmentItems).where("shipment_id", "==", id),
      );
      packages = await readRows(
        transaction,
        db.collection(collections.packages).where("order_id", "==", orderId),
      );
      assertRowsInStock([...shipmentItems, ...packages], stockFields.stock_id);
      if (!shipmentItems.length || !packages.length) {
        throw new HttpsError(
          "failed-precondition",
          "Expedição precisa de itens e volumes gerados pelo packing.",
        );
      }
      const shippedUnits = shipmentItems.reduce(
        (sum, row) =>
          sum + number(row.data.qty_shipped || row.data.qty_packed),
        0,
      );
      const packageUnits = packages.reduce(
        (sum, row) => sum + number(row.data.packed_units),
        0,
      );
      const expectedUnits = number(task.total_units);
      if (expectedUnits > 0 && shippedUnits !== expectedUnits) {
        throw new HttpsError(
          "failed-precondition",
          `Expedição possui ${shippedUnits} unidade(s), mas esperava ${expectedUnits}.`,
        );
      }
      if (expectedUnits > 0 && packageUnits !== expectedUnits) {
        throw new HttpsError(
          "failed-precondition",
          `Volumes possuem ${packageUnits} unidade(s), mas a expedição esperava ${expectedUnits}.`,
        );
      }
      if (targetStatus === "dispatched" && !text(operation.carrier || task.carrier)) {
        throw new HttpsError(
          "failed-precondition",
          "Informe o responsável pela coleta antes de confirmar a saída.",
        );
      }
      if (
        targetStatus === "dispatched" &&
        !text(operation.driver_name || task.driver_name)
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Informe o motorista antes de confirmar a saída.",
        );
      }
      if (
        targetStatus === "dispatched" &&
        !text(operation.vehicle_plate || task.vehicle_plate)
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Informe a placa ou identificação do veículo antes de confirmar a saída.",
        );
      }
      if (
        targetStatus === "delivered" &&
        !text(operation.proof_reference || task.proof_reference)
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Informe o comprovante de entrega antes de encerrar o pedido.",
        );
      }
      if (
        targetStatus === "delivered" &&
        !text(operation.delivery_notes || task.delivery_notes)
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Informe a observação de entrega antes de encerrar o pedido.",
        );
      }
    }

    const localReplenishment = requestRow?.data.local_replenishment === true;
    const debitShipment = type === "shipping" && targetStatus === (localReplenishment ? "dispatched" : "delivered");
    if (localReplenishment && type === "shipping" && targetStatus === "dispatched") {
      localPackedContents = await readRows(transaction, db.collection(collections.packageItems).where("shipment_id", "==", id));
    }
    if (debitShipment) {
      // A reserva que a separação a menos soltou inteira não se consome (pergunta 59).
      reservations = (
        await readRows(
          transaction,
          db
            .collection(collections.stockReservations)
            .where("order_id", "==", orderId),
        )
      ).filter((row) => text(row.data.status) !== "released");
      assertRowsInStock(reservations, stockFields.stock_id);
      if (!reservations.length) {
        throw new HttpsError(
          "failed-precondition",
          "Expedição não possui reservas para consumir.",
        );
      }
      const keys = new Map<string, { skuCode: string; locationId: string }>();
      for (const reservation of reservations) {
        if (text(reservation.data.status) === "consumed") {
          throw new HttpsError(
            "failed-precondition",
            `Reserva ${reservation.id} já foi consumida fora desta operação.`,
          );
        }
        const skuCode = text(reservation.data.sku_code);
        const locationId = text(reservation.data.location_id);
        if (!skuCode || !locationId) {
          throw new HttpsError(
            "failed-precondition",
            `Reserva ${reservation.id} não possui SKU e localização.`,
          );
        }
        keys.set(balanceKey(customerCode, skuCode, locationId), {
          skuCode,
          locationId,
        });
      }
      for (const [key, value] of keys) {
        const row = assertSingleBalance(
          await readRows(
            transaction,
            exactBalanceQuery(
              db,
              customerCode,
              value.skuCode,
              value.locationId,
            ),
          ),
          value.skuCode,
          value.locationId,
        );
        balanceStates.set(key, {
          row,
          skuCode: value.skuCode,
          locationId: value.locationId,
          qtyOnHand: number(row.data.qty_on_hand),
          qtyReserved: number(row.data.qty_reserved),
        });
        await loadSkuBalances(value.skuCode);
      }
      const consumedCatalogSkus = new Map<string, string | undefined>();
      for (const reservation of reservations) {
        const skuCode = text(reservation.data.sku_code);
        const locationId = text(reservation.data.location_id);
        const balanceState = balanceStates.get(
          balanceKey(customerCode, skuCode, locationId),
        );
        const clientItemCode =
          text(reservation.data.client_item_code) ||
          text(balanceState?.row.data.client_item_code) ||
          undefined;
        if (!consumedCatalogSkus.get(skuCode)) {
          consumedCatalogSkus.set(skuCode, clientItemCode);
        }
      }
      for (const [skuCode, clientItemCode] of consumedCatalogSkus) {
        taskCatalogTargets.set(
          skuCode,
          await resolveCatalogAggregateTargets(
            transaction,
            db,
            skuCode,
            clientItemCode,
            { customerCode, stockId: stockFields.stock_id },
          ),
        );
      }
    }

    const taskUpdate: Record<string, unknown> = {
      status: targetStatus,
      operation_note: input.note,
      advanced_by: actorPayload(actor),
      advanced_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
      last_operation_id: operationId,
    };
    const created: Record<string, unknown> = {};
    const effects: Record<string, unknown> = {};
    const events: OperationalEventSummary[] = [];
    let storedArrival: { ref: DocumentReference<DocumentData>; payload: StoredArrivalPayload } | undefined;

    if (type === "picking" && targetStatus === "in_progress" && stockFields.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled() && requestRow?.data.stock_reservation_status === "scheduled") {
      if (!orderRow || !edicaoDoEvento) throw new HttpsError("failed-precondition", "A tarefa não está vinculada ao pedido da edição.");
      taskUpdate.total_lines = await startScheduledPick(transaction, db, requestRow, {
        customerCode, orderId, orderNumber: text(orderRow.data.order_number), pickTaskId: id, requestId,
      });
      taskUpdate.stock_reservation_status = "picking";
    }

    if (type === "putaway" && targetStatus === "completed") {
      const skuCode = text(task.sku_code || task.sku);
      const sourceLocationId =
        text(operation.source_location_id || task.source_location_id) ||
        "RECEBIMENTO";
      let destinationLocationId = text(
        operation.destination_location_id ||
          operation.location_id ||
          task.destination_location_id ||
          task.location_id,
      );
      const quantity = requiredPositive(
        operation.quantity || task.quantity || task.total_units,
        "Quantidade da guarda",
      );
      putawayQuantityWithinTask(task, quantity);
      if (!skuCode) {
        throw new HttpsError(
          "failed-precondition",
          "Putaway sem SKU definido para movimentar.",
        );
      }
      if (!destinationLocationId) {
        throw new HttpsError(
          "failed-precondition",
          "Informe o endereço final antes de concluir o putaway.",
        );
      }
      const positionSnapshot = await transaction.get(db.collection(WAREHOUSE_POSITIONS_COLLECTION));
      const resolvedDestination = resolveGuardDestination(
        destinationLocationId,
        positionSnapshot.docs.map((document) => document.data()),
        customerCode,
      );
      if ("problem" in resolvedDestination) {
        throw new HttpsError("failed-precondition", resolvedDestination.problem);
      }
      destinationLocationId = resolvedDestination.code;
      // Compara já com o código da etiqueta: "a-01" e "A-01" são o mesmo saldo.
      if (sourceLocationId.toUpperCase() === destinationLocationId) {
        throw new HttpsError(
          "failed-precondition",
          "Endereço de origem e destino não podem ser iguais.",
        );
      }

      const sourceBalance = assertSingleBalance(
        await readRows(
          transaction,
          exactBalanceQuery(db, customerCode, skuCode, sourceLocationId),
        ),
        skuCode,
        sourceLocationId,
      );
      const destinationRows = await readRows(
        transaction,
        exactBalanceQuery(db, customerCode, skuCode, destinationLocationId),
      );
      if (destinationRows.length > 1) {
        assertSingleBalance(destinationRows, skuCode, destinationLocationId);
      }
      const destinationBalance =
        destinationRows[0] ?? {
          id: `bal_${digest({
            customerCode,
            skuCode,
            locationId: destinationLocationId,
          })}`,
          ref: db
            .collection(collections.stockBalances)
            .doc(
              `bal_${digest({
                customerCode,
                skuCode,
                locationId: destinationLocationId,
              })}`,
            ),
          data: {},
        };
      const sourceOnHand = number(sourceBalance.data.qty_on_hand);
      const sourceReserved = number(sourceBalance.data.qty_reserved);
      const sourceAvailable = sourceOnHand - sourceReserved;
      if (sourceAvailable < quantity) {
        throw new HttpsError(
          "failed-precondition",
          `Origem ${sourceLocationId} possui ${sourceAvailable} unidade(s) disponíveis para putaway, mas a tarefa exige ${quantity}.`,
        );
      }
      const destinationOnHand = number(destinationBalance.data.qty_on_hand);
      const destinationReserved = number(destinationBalance.data.qty_reserved);
      const sourceAfter = sourceOnHand - quantity;
      const destinationAfter = destinationOnHand + quantity;
      const clientItemCode =
        text(task.client_item_code || sourceBalance.data.client_item_code) ||
        undefined;
      const productName =
        text(task.product_name || sourceBalance.data.product_name) || skuCode;
      const unitCost = number(task.unit_cost || sourceBalance.data.unit_cost);
      // A guarda tira do RECEBIMENTO (ou da EXPEDICAO) e põe na prateleira:
      // o total do portal fica, e o disponível e o em recebimento mudam.
      const [putawaySkuRows, projectionSnapshot] = await Promise.all([
        loadSkuBalances(skuCode),
        transaction.get(
          db
            .collection(collections.clientInventory)
            .doc(clientScopedInventoryId(customerCode, skuCode)),
        ),
      ]);

      // Todas as guardas vinculadas entram na leitura transacional. Duas
      // últimas guardas concorrentes se veem na repetição da transação e só
      // uma publica a chegada. Guarda avulsa não encerra chegada por inferência.
      const receiptId = text(task.receipt_id);
      if (receiptId && task.source === "wms_receiving") {
        const receiptRef = db.collection(collections.inboundReceipts).doc(receiptId);
        const receiptSnapshot = await transaction.get(receiptRef);
        const receipt = receiptSnapshot.data();
        if (receipt && text(receipt.customer_code) === customerCode && !receipt.arrival_stored_event_id && conferenceModeOf(receipt) === "per_line") {
          const [lines, putaways] = await Promise.all([
            readRows(transaction, db.collection(collections.inboundItems).where("receipt_id", "==", receiptId)),
            readRows(transaction, db.collection(collections.putawayTasks).where("receipt_id", "==", receiptId)),
          ]);
          const linhasDaChegada = lines.map((line) => ({ ...line.data, id: line.id }));
          // Ainda na leitura: a primeira escrita desta guarda é o saldo, logo abaixo.
          const cadastros = await lerCadastrosDoAviso(
            transaction,
            db,
            customerCode,
            lines.map((line) => text(line.data.sku_code)),
          );
          const payload = lineArrivalStored(
            receiptId,
            receipt,
            linhasDaChegada,
            putaways.map((row) => row.id === id ? {
              ...row.data, status: "completed", quantity,
              source_location_id: sourceLocationId, destination_location_id: destinationLocationId,
            } : row.data),
            cadastros,
          );
          if (payload) storedArrival = { ref: receiptRef, payload };
        }
      }

      transaction.update(sourceBalance.ref, {
        qty_on_hand: sourceAfter,
        qty_available: sourceAfter - sourceReserved,
        status: sourceAfter > 0 ? "available" : "empty",
        ...publishedMoneyDeletes(),
        updated_at: FieldValue.serverTimestamp(),
      });
      if (stockFields.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled() && task.event_period_request_id) {
        // Ao encerrar a guarda, só o que realmente chegou à prateleira repõe o saldo livre.
        transaction.update(eventReservationRef(db, text(task.event_period_request_id), skuCode), {
          pending_putaway_qty: 0,
        });
        touchEventCalendar(transaction, db, customerCode, skuCode);
      }
      rememberCatalogPrice(transaction, db, {
        stockId: stockFields.stock_id,
        customerCode,
        skuCode,
        itemCode: clientItemCode,
        unitCost,
      });
      const destinationPayload = compact({
        customer_code: customerCode,
        ...stockFields,
        sku_code: skuCode,
        client_item_code: clientItemCode,
        product_name: productName,
        location_id: destinationLocationId,
        qty_on_hand: destinationAfter,
        qty_reserved: destinationReserved,
        qty_available: destinationAfter - destinationReserved,
        status: "available",
        source: "wms_putaway",
        updated_at: FieldValue.serverTimestamp(),
      });
      if (Object.keys(destinationBalance.data).length) {
        transaction.update(destinationBalance.ref, {
          ...destinationPayload,
          ...publishedMoneyDeletes(),
        });
      } else {
        transaction.create(
          destinationBalance.ref,
          compact({
            id: destinationBalance.id,
            ...destinationPayload,
            created_at: FieldValue.serverTimestamp(),
          }),
        );
      }
      setClientInventorySplit(
        transaction,
        projectionSnapshot,
        clientSplit(
          balancesAfter(putawaySkuRows, [
            { ref: sourceBalance.ref, data: { qty_on_hand: sourceAfter } },
            { ref: destinationBalance.ref, data: destinationPayload },
          ]),
        ),
      );
      createMovement(
        transaction,
        db,
        movementId(operationId, "putaway_out"),
        {
          type: "SAIDA",
          quantity,
          customerCode,
          skuCode,
          clientItemCode,
          productName,
          locationId: sourceLocationId,
          beforeQty: sourceOnHand,
          afterQty: sourceAfter,
          source: "wms_putaway",
          occurredAt,
          entity: {
            ...stockFields,
            putaway_task_id: id,
            origem: sourceLocationId,
            destino: destinationLocationId,
            movement_kind: "putaway_transfer_out",
          },
        },
        actor,
      );
      createMovement(
        transaction,
        db,
        movementId(operationId, "putaway_in"),
        {
          type: "ENTRADA",
          quantity,
          customerCode,
          skuCode,
          clientItemCode,
          productName,
          locationId: destinationLocationId,
          beforeQty: destinationOnHand,
          afterQty: destinationAfter,
          source: "wms_putaway",
          occurredAt,
          entity: {
            ...stockFields,
            putaway_task_id: id,
            origem: sourceLocationId,
            destino: destinationLocationId,
            movement_kind: "putaway_transfer_in",
          },
        },
        actor,
      );
      Object.assign(taskUpdate, {
        source_location_id: sourceLocationId,
        destination_location_id: destinationLocationId,
        location_id: destinationLocationId,
        quantity,
        total_units: quantity,
        putaway_completed_at: FieldValue.serverTimestamp(),
      });
      effects.putaway_qty = quantity;
      effects.source_location_id = sourceLocationId;
      effects.destination_location_id = destinationLocationId;
    }

    if (type === "receiving" && targetStatus === "received") {
      let receivedQty = 0;
      let putawayTasksCreated = 0;
      const receivedBySku = new Map<
        string,
        {
          quantity: number;
          clientItemCode?: string;
          productName?: string;
          category?: string;
          barcode?: string;
          brand?: string;
          size?: string;
          color?: string;
          photoUrls: string[];
          photoPaths: string[];
          productRegistration?: string;
          unitCost?: number;
        }
      >();
      for (const row of inboundItems) {
        // Na chegada por caixa, a quantidade é a soma das caixas (entradaPorCaixa).
        const boxLine = boxEntryPlan?.linhas.get(row.id);
        let quantity: number;
        if (boxEntryPlan) {
          quantity = boxLine?.received_qty ?? 0;
        } else {
          const expectedQty = requiredPositive(
            row.data.expected_qty,
            `Quantidade de ${row.id}`,
          );
          const rowStatus = text(row.data.status);
          const wasConferenced =
            rowStatus === "checked" ||
            rowStatus === "divergence" ||
            Boolean(row.data.checked_at);
          quantity = wasConferenced ? number(row.data.received_qty) : expectedQty;
        }
        const skuCode = text(row.data.sku_code);
        const locationId = receivingLocationOf(row);
        const state = balanceStates.get(
          balanceKey(customerCode, skuCode, locationId),
        );
        if (!state) {
          throw new HttpsError(
            "internal",
            "Estado de saldo ausente no recebimento.",
          );
        }
        const beforeQty = state.qtyOnHand;
        state.qtyOnHand += quantity;
        receivedQty += quantity;
        const projected = receivedBySku.get(skuCode) ?? {
          quantity: 0,
          clientItemCode: text(row.data.client_item_code) || undefined,
          productName: text(row.data.product_name) || undefined,
          category: text(row.data.category) || undefined,
          barcode: text(row.data.barcode) || undefined,
          brand: text(row.data.brand) || undefined,
          size: text(row.data.size) || undefined,
          color: text(row.data.color) || undefined,
          photoUrls: [...(taskCatalogTargets.get(skuCode)?.photoUrls ?? [])],
          photoPaths: [...(taskCatalogTargets.get(skuCode)?.photoPaths ?? [])],
          productRegistration: text(row.data.product_registration) || undefined,
          unitCost: number(row.data.unit_cost),
        };
        projected.photoUrls = [...new Set([...projected.photoUrls, ...stringList(row.data.photo_urls)])].slice(0, 8);
        projected.photoPaths = [...new Set([...projected.photoPaths, ...stringList(row.data.photo_storage_paths)])].slice(0, 8);
        projected.quantity += quantity;
        receivedBySku.set(skuCode, projected);
        transaction.update(row.ref, {
          received_qty: quantity,
          location_id: locationId,
          status: "received",
          received_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
          ...(boxLine
            ? {
                difference_qty: boxLine.difference_qty,
                conference_status: boxLine.conference_status,
                ...(boxLine.clear_shortage ? { shortage: FieldValue.delete() } : {}),
              }
            : {}),
        });
        if (quantity <= 0) {
          continue;
        }
        // A chegada por caixa guarda por caixa, não por linha (abaixo).
        if (!boxEntryPlan && locationId.toUpperCase() === "RECEBIMENTO") {
          const putawayTaskId = `put_${digest({
            receiptId: id,
            inboundItemId: row.id,
            skuCode,
            locationId,
          })}`;
          transaction.set(
            db.collection(collections.putawayTasks).doc(putawayTaskId),
            compact({
              id: putawayTaskId,
              customer_code: customerCode,
              ...stockFields,
              receipt_id: id,
              receipt_number: task.receipt_number,
              inbound_item_id: row.id,
              sku_code: skuCode,
              client_item_code: text(row.data.client_item_code) || undefined,
              product_name: text(row.data.product_name) || undefined,
              source_location_id: locationId,
              location_id: text(row.data.destination_location_id) || undefined,
              destination_location_id:
                text(row.data.destination_location_id) || undefined,
              quantity,
              total_units: quantity,
              status: "planned",
              priority: "normal",
              title: `Guardar ${text(row.data.product_name) ? nomeComTamanho({ nome: row.data.product_name, codigo: row.data.client_item_code, tamanho: row.data.size }) : skuCode}`,
              next_action: "Informar endereco final e concluir guarda.",
              source: "wms_receiving",
              created_from_operation_id: operationId,
              created_at: FieldValue.serverTimestamp(),
              updated_at: FieldValue.serverTimestamp(),
            }),
            { merge: true },
          );
          putawayTasksCreated += 1;
        }
        createMovement(
          transaction,
          db,
          movementId(operationId, row.id),
          {
            type: "ENTRADA",
            quantity,
            customerCode,
            skuCode,
            clientItemCode: text(row.data.client_item_code) || undefined,
            productName: text(row.data.product_name) || undefined,
            locationId,
            beforeQty,
            afterQty: state.qtyOnHand,
            source: "wms_receiving",
            occurredAt,
            entity: {
              ...stockFields,
              receipt_id: id,
              receipt_number: task.receipt_number,
              inbound_item_id: row.id,
              destino: locationId,
            },
          },
          actor,
        );
      }
      // Uma guarda por caixa, com o destino da caixa reservada; a caixa
      // fechada sem prateleira ganha o destino na guarda (decisão 14).
      for (const guarda of boxEntryPlan?.caixas ?? []) {
        const putawayTaskId = boxPutawayTaskId(id, guarda.code);
        transaction.create(
          db.collection(collections.putawayTasks).doc(putawayTaskId),
          compact({
            id: putawayTaskId,
            customer_code: customerCode,
            ...stockFields,
            receipt_id: id,
            receipt_number: task.receipt_number,
            invoice_number: text(task.invoice_number) || undefined,
            box_code: guarda.code,
            source_location_id: AREA_DE_RECEBIMENTO,
            location_id: guarda.destination ?? undefined,
            destination_location_id: guarda.destination ?? undefined,
            lines: guarda.lines,
            sku_codes: guarda.sku_codes,
            quantity: guarda.unit_count,
            total_units: guarda.unit_count,
            status: "planned",
            priority: "normal",
            title: `Guardar caixa ${guarda.code}`,
            next_action: guarda.destination
              ? `Levar a caixa ${guarda.code} para ${guarda.destination} e confirmar a guarda.`
              : `Escolher a prateleira da caixa ${guarda.code} e guardar.`,
            source: "wms_receiving",
            created_from_operation_id: operationId,
            created_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
        putawayTasksCreated += 1;
      }
      const receivingWrites: Array<BalanceWrite & { skuCode: string }> = [];
      for (const state of balanceStates.values()) {
        const sourceItem = inboundItems.find(
          (row) =>
            text(row.data.sku_code) === state.skuCode &&
            receivingLocationOf(row) === state.locationId,
        );
        const itemPhotos = receivedBySku.get(state.skuCode);
        const balancePayload = compact({
          customer_code: customerCode,
          ...stockFields,
          sku_code: state.skuCode,
          client_item_code:
            state.row.data.client_item_code ??
            sourceItem?.data.client_item_code,
          product_name:
            state.row.data.product_name ?? sourceItem?.data.product_name,
          category: state.row.data.category ?? sourceItem?.data.category,
          barcode: state.row.data.barcode ?? sourceItem?.data.barcode,
          brand: state.row.data.brand ?? sourceItem?.data.brand,
          size: state.row.data.size ?? sourceItem?.data.size,
          color: state.row.data.color ?? sourceItem?.data.color,
          photo_urls: itemPhotos?.photoUrls.length ? itemPhotos.photoUrls : state.row.data.photo_urls,
          primary_photo_url: itemPhotos?.photoUrls[0] || state.row.data.primary_photo_url,
          photo_storage_paths: itemPhotos?.photoPaths.length ? itemPhotos.photoPaths : state.row.data.photo_storage_paths,
          location_id: state.locationId,
          qty_on_hand: state.qtyOnHand,
          qty_reserved: state.qtyReserved,
          qty_available: state.qtyOnHand - state.qtyReserved,
          status: state.qtyOnHand > 0 ? "available" : "empty",
          source: "wms_receiving",
          updated_at: FieldValue.serverTimestamp(),
        });
        receivingWrites.push({
          skuCode: state.skuCode,
          ref: state.row.ref,
          data: balancePayload,
        });
        if (Object.keys(state.row.data).length) {
          transaction.update(state.row.ref, {
            ...balancePayload,
            ...publishedMoneyDeletes(),
          });
        } else {
          transaction.create(
            state.row.ref,
            compact({
              id: state.row.id,
              ...balancePayload,
              created_at: FieldValue.serverTimestamp(),
            }),
          );
        }
      }
      for (const [skuCode, projected] of receivedBySku) {
        const writes = receivingWrites
          .filter((write) => write.skuCode === skuCode)
          .map(({ ref, data }) => ({ ref, data }));
        updateClientInventory(transaction, db, {
          stockId: stockFields.stock_id,
          customerCode,
          skuCode,
          clientItemCode: projected.clientItemCode,
          productName: projected.productName,
          category: projected.category,
          barcode: projected.barcode,
          brand: projected.brand,
          size: projected.size,
          color: projected.color,
          photoUrls: projected.photoUrls,
          unitCost: projected.unitCost,
          onHandDelta: projected.quantity,
          split: clientSplit(
            balancesAfter(skuBalanceRows.get(skuCode) ?? [], writes),
          ),
        });
        const photoFields = projected.photoUrls.length ? {
          photo_urls: projected.photoUrls, primary_photo_url: projected.photoUrls[0],
          ...(projected.photoPaths.length ? {photo_storage_paths: projected.photoPaths} : {}),
        } : {};
        if (
          projected.productRegistration === "new" &&
          projected.clientItemCode
        ) {
          // Ids e identidades normalizados: precisam bater com os docs
          // criados por createInboundReceiptTransaction e ser encontráveis
          // por resolveCatalogAggregateTargets nas baixas futuras.
          const normalizedClientCode = normalizedIdentity(
            projected.clientItemCode,
          );
          const normalizedSkuCode = normalizedIdentity(skuCode);
          transaction.set(
            db
              .collection(collections.products)
              .doc(stockProductId(customerCode, stockFields.stock_id, normalizedClientCode)),
            {
              id: stockProductId(customerCode, stockFields.stock_id, normalizedClientCode),
              customer_code: customerCode,
              ...stockFields,
              cod_cliente: normalizedClientCode,
              cod_cliente_key: stockClientCodeKey(customerCode, stockFields.stock_id, normalizedClientCode),
              ...(!taskCatalogTargets.get(skuCode)?.productRef ? { produto: projected.productName || normalizedClientCode } : {}),
              ...photoFields,
              estoque_btg: FieldValue.increment(projected.quantity),
              ...publishedMoneyDeletes(),
              updated_at: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
          transaction.set(
            db.collection(collections.skus).doc(safeDocId(normalizedSkuCode)),
            {
              id: normalizedSkuCode,
              customer_code: customerCode,
              ...stockFields,
              cod_btg: normalizedSkuCode,
              sku_code: normalizedSkuCode,
              sku_code_key: normalizedSkuCode,
              cod_cliente: normalizedClientCode,
              cod_cliente_key: stockClientCodeKey(customerCode, stockFields.stock_id, normalizedClientCode),
              ...(!taskCatalogTargets.get(skuCode)?.skuRef ? { produto: projected.productName || normalizedClientCode } : {}),
              ...photoFields,
              estoque_atual: FieldValue.increment(projected.quantity),
              estoque_disponivel: FieldValue.increment(projected.quantity),
              ...publishedMoneyDeletes(),
              updated_at: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        } else {
          const target = taskCatalogTargets.get(skuCode);
          if (projected.photoUrls.length > (target?.photoUrls?.length ?? 0)) {
            if (target?.skuRef) transaction.set(target.skuRef, photoFields, {merge:true});
            if (target?.productRef) transaction.set(target.productRef, photoFields, {merge:true});
          }
          applyCatalogStockAggregates(
            transaction,
            taskCatalogTargets.get(skuCode) ?? {},
            {
              onHand: projected.quantity,
              cost: projected.quantity * number(projected.unitCost),
            },
          );
        }
      }
      Object.assign(taskUpdate, {
        qty_received: receivedQty,
        // A entrada física e os movimentos das peças pertencem ao mesmo
        // instante, inclusive se a transação concluir na virada do mês.
        received_at: Timestamp.fromDate(new Date(occurredAt)),
      });
      if (boxEntryPlan) {
        // A chegada fica received e em aberto até a última guarda (decisão 5).
        Object.assign(taskUpdate, {
          qty_difference: boxEntryPlan.qty_difference,
          divergence_count: boxEntryPlan.divergence_count,
          conference_status: boxEntryPlan.conference_status,
          box_count: boxEntryPlan.caixas.length,
          box_codes: boxEntryPlan.caixas.map((guarda) => guarda.code),
          boxes_stored: 0,
          putaway_status: "pending",
        });
        effects.box_count = boxEntryPlan.caixas.length;
      }
      effects.received_lines = inboundItems.length;
      effects.received_qty = receivedQty;
      effects.putaway_tasks_created = putawayTasksCreated || undefined;
      if (!boxEntryPlan && !task.arrival_stored_event_id) {
        const payload = lineArrivalStored(
          id,
          // A nota ainda não foi gravada no recebimento: esta transação a aplica depois.
          { ...task, status: "received", operation_note: text(input.note) || text(task.operation_note) },
          inboundItems.map((row) => ({ ...row.data, id: row.id, location_id: receivingLocationOf(row) })),
          [],
          cadastrosDoAvisoDaChegada,
        );
        if (payload) storedArrival = { ref: taskRef, payload };
        else if (receivedQty > 0) taskUpdate.putaway_status = "pending";
      }
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "inventory_received"),
          {
            type: "inventory.received",
            title: "Estoque recebido e contabilizado",
            description: `${receivedQty} unidade(s) recebida(s) em ${id}.`,
            severity: "info",
            entity_type: "recebimento",
            entity_id: id,
            customer_code: customerCode,
            ...stockFields,
            payload: compact({
              received_qty: receivedQty,
              movement_count: inboundItems.length,
              // A chegada por caixa avisa na última guarda (decisão 20).
              client_notice: boxEntryPlan ? CLIENT_NOTICE_AFTER_PUTAWAY : undefined,
            }),
          },
          actor,
        ),
      );
      const boxesWithoutShelf = (boxEntryPlan?.caixas ?? []).filter((guarda) => !guarda.destination);
      if (boxesWithoutShelf.length) {
        const receiptNumber = text(task.receipt_number) || id;
        events.push(
          createEvent(
            transaction,
            db,
            operationEventId(operationId, "boxes_without_shelf"),
            {
              type: "warehouse.boxes_without_shelf",
              title: `${boxesWithoutShelf.length} caixa(s) da chegada ${receiptNumber} sem prateleira`,
              description: `${boxesWithoutShelf.map((guarda) => guarda.code).join(", ")}: escolha a prateleira na guarda.`,
              severity: "attention",
              entity_type: "recebimento",
              entity_id: id,
              customer_code: customerCode,
              ...stockFields,
              payload: {
                receipt_id: id,
                receipt_number: receiptNumber,
                box_codes: boxesWithoutShelf.map((guarda) => guarda.code),
              },
            },
            actor,
          ),
        );
      }
      // Aviso recusado pela coordenação ou cancelado pelo cliente com a
      // chegada avulsa ainda vinculada (domain/inbound-notice.ts): a entrada
      // conta no estoque, mas o portal continua mostrando a decisão. Na
      // chegada por caixa, o aviso vinculado vira recebido na última guarda
      // (decisão 20).
      const requestDecided = ["rejected", "cancelled"].includes(
        text(requestRow?.data.status).toLowerCase(),
      );
      if (requestRow && !requestDecided && !boxEntryPlan) {
        transaction.update(requestRow.ref, {
          operational_status: "received",
          fulfillment_updated_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
        // O portal mostra quanto chegou de verdade ("118 de 120 peças").
        const summary = receivedSummary(inboundItems.map((row) => row.data));
        transaction.set(
          db.collection(collections.clientRequestStatus).doc(requestRow.id),
          {
            customer_code: customerCode,
            ...stockFields,
            operational_status: "received",
            status: "closed",
            ...summary,
            received_at: new Date().toISOString(),
            published_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    }

    if (type === "picking" && targetStatus === "completed") {
      const expectedUnits = pickLines.reduce(
        (sum, row) =>
          sum +
          requiredPositive(row.data.qty_to_pick, `Quantidade de ${row.id}`),
        0,
      );
      const reservedUnits = reservations.reduce(
        (sum, row) =>
          sum +
          requiredPositive(
            row.data.reserved_qty || row.data.requested_qty,
            `Quantidade da reserva ${row.id}`,
          ),
        0,
      );
      if (expectedUnits !== reservedUnits) {
        throw new HttpsError(
          "failed-precondition",
          `Picking (${expectedUnits}) diverge das reservas (${reservedUnits}).`,
        );
      }
      // O separado de verdade: na linha a menos, o que a coordenação informou.
      const separatedById = new Map(separatedLines.map((line) => [line.id, line]));
      const pickedUnits = separatedLines.reduce((sum, line) => sum + line.separado, 0);
      const shortUnits = expectedUnits - pickedUnits;
      for (const row of pickLines) {
        const confirmation = pickingConfirmationsById.get(row.id);
        const line = separatedById.get(row.id);
        transaction.update(
          row.ref,
          compact({
            qty_picked: line ? line.separado : number(row.data.qty_to_pick),
            status: "completed",
            physical_status: line?.diferenca ? "short" : "confirmed",
            physical_notes: text(confirmation?.notes) || undefined,
            short_qty: line?.diferenca || undefined,
            shortage_reason: line?.motivo,
            shortage_detail: line?.detalhe,
            picked_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
      }
      const shortByItem = new Map(shortLines.map((short) => [short.orderItem.id, short]));
      for (const row of orderItems) {
        const short = shortByItem.get(row.id);
        if (!short) {
          transaction.update(row.ref, {
            picked_qty: number(row.data.allocated_qty || row.data.requested_qty),
            status: "picked",
            updated_at: FieldValue.serverTimestamp(),
          });
          continue;
        }
        // O item que não se separou fica "short": a embalagem passa por ele.
        transaction.update(
          row.ref,
          compact({
            picked_qty: short.line.separado,
            status: short.line.separado > 0 ? "picked" : "short",
            short_qty: short.line.diferenca,
            shortage_reason: short.line.motivo,
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
      }
      const shortByReservation = new Map(shortLines.map((short) => [short.reservation.id, short]));
      for (const row of reservations) {
        if (text(row.data.status) !== "reserved") {
          throw new HttpsError(
            "failed-precondition",
            `Reserva ${row.id} não está disponível para picking.`,
          );
        }
        const short = shortByReservation.get(row.id);
        if (!short) {
          transaction.update(row.ref, {
            status: "picked",
            picked_qty: number(row.data.reserved_qty || row.data.requested_qty),
            picked_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          });
          continue;
        }
        // A reserva fica com o separado; a diferença volta a ficar disponível.
        transaction.update(
          row.ref,
          compact({
            status: short.line.separado > 0 ? "picked" : "released",
            reserved_qty: short.line.separado,
            picked_qty: short.line.separado,
            released_qty: short.line.diferenca,
            release_reason: "short_pick",
            shortage_reason: short.line.motivo,
            released_by: actorPayload(actor),
            picked_at: short.line.separado > 0 ? FieldValue.serverTimestamp() : undefined,
            released_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
      }
      for (const balance of shortBalances.values()) {
        const nextReserved = balance.qtyReserved - balance.released;
        transaction.update(balance.row.ref, {
          qty_reserved: nextReserved,
          qty_available: balance.qtyOnHand - nextReserved,
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      const releasedBySku = new Map<string, { released: number; clientItemCode?: string; productName?: string }>();
      for (const short of shortLines) {
        const key = `${short.skuCode}\u0000${short.clientItemCode ?? ""}`;
        const entry = releasedBySku.get(key) ?? {
          released: 0,
          clientItemCode: short.clientItemCode,
          productName: short.productName,
        };
        entry.released += short.line.diferenca;
        releasedBySku.set(key, entry);
      }
      for (const [key, entry] of releasedBySku) {
        const skuCode = key.split("\u0000")[0]!;
        if (stockFields.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled() && requestRow?.data.stock_reservation_status === "picking") {
          transaction.update(eventReservationRef(db, requestId, skuCode), {
            physical_qty: FieldValue.increment(-entry.released), quantity: FieldValue.increment(-entry.released),
            updated_at: FieldValue.serverTimestamp(),
          });
          touchEventCalendar(transaction, db, customerCode, skuCode);
        }
        const writes = [...shortBalances.values()]
          .filter((balance) => balance.skuCode === skuCode)
          .map((balance) => ({
            ref: balance.row.ref,
            data: { qty_reserved: balance.qtyReserved - balance.released },
          }));
        updateClientInventory(transaction, db, {
          stockId: stockFields.stock_id,
          customerCode,
          skuCode,
          clientItemCode: entry.clientItemCode,
          productName: entry.productName,
          reservedDelta: -entry.released,
          split: clientSplit(
            balancesAfter(skuBalanceRows.get(skuCode) ?? [], writes),
          ),
        });
        applyCatalogStockAggregates(transaction, taskCatalogTargets.get(skuCode) ?? {}, {
          reserved: -entry.released,
        });
      }
      for (const row of openPickExceptions) {
        transaction.update(row.ref, {
          status: "resolved",
          resolution: `Separado a menos pela coordenação: ${pickedUnits} de ${expectedUnits} un.`,
          resolved_by: actorPayload(actor),
          resolved_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      const packTaskId = `pack_${safeDocId(orderId)}`;
      transaction.create(db.collection(collections.packTasks).doc(packTaskId), {
        id: packTaskId,
        customer_code: customerCode,
        ...stockFields,
        order_id: orderId,
        order_number: task.order_number ?? orderRow?.data.order_number ?? null,
        status: "ready",
        picked_units: pickedUnits,
        packed_units: 0,
        package_count: 0,
        source: "picking_completed",
        customer_request_id: requestId || null,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
      if (orderRow) {
        transaction.update(
          orderRow.ref,
          compact({
            status: "SEPARACAO",
            qtd_sep: pickedUnits,
            qtd_falta: shortUnits || undefined,
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
      }
      if (requestRow) {
        transaction.update(requestRow.ref, {
          operational_status: "packing_ready",
          fulfillment_updated_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      taskUpdate.picked_units = pickedUnits;
      taskUpdate.physical_line_count = pickLines.length;
      taskUpdate.picking_confirmed_at = FieldValue.serverTimestamp();
      created.pack_task_id = packTaskId;
      effects.picked_lines = pickLines.length;
      effects.physical_lines_confirmed = pickLines.length;
      effects.picked_units = pickedUnits;
      if (shortUnits > 0) {
        taskUpdate.short_units = shortUnits;
        effects.short_units = shortUnits;
        if (openPickExceptions.length) {
          taskUpdate.exception_count = 0;
          taskUpdate.blocked_reason = null;
        }
        const orderNumber = text(task.order_number || orderRow?.data.order_number) || orderId;
        // A descrição vai ao rascunho de aviso ao cliente: o motivo e a posição ficam no payload.
        events.push(
          createEvent(
            transaction,
            db,
            operationEventId(operationId, "short_picked"),
            {
              type: "picking.short_picked",
              title: "Separado a menos",
              description: `${orderNumber} seguiu com ${pickedUnits} de ${expectedUnits} un.`,
              severity: "attention",
              entity_type: "pedido",
              entity_id: orderId,
              customer_code: customerCode,
              ...stockFields,
              payload: {
                order_id: orderId,
                order_number: orderNumber,
                pick_task_id: id,
                customer_request_id: requestId || undefined,
                expected_units: expectedUnits,
                picked_units: pickedUnits,
                short_units: shortUnits,
                lines: shortLines.map((short) =>
                  compact({
                    line_number: short.lineNumber,
                    sku_code: short.skuCode,
                    client_item_code: short.clientItemCode,
                    product_name: short.productName,
                    location_id: short.locationId,
                    expected_qty: short.line.pedido,
                    picked_qty: short.line.separado,
                    short_qty: short.line.diferenca,
                    reason: short.line.motivo,
                    detail: short.line.detalhe,
                  }),
                ),
                resolved_exception_ids: openPickExceptions.map((row) => row.id),
              },
              occurred_at: occurredAt,
            },
            actor,
          ),
        );
        events.push(
          createEvent(
            transaction,
            db,
            operationEventId(operationId, "short_released"),
            {
              type: "stock.reservation_released",
              title: "Reserva de estoque liberada",
              description: `${shortUnits} unidade(s) liberada(s) na separação a menos.`,
              severity: "info",
              entity_type: "reserva_estoque",
              entity_id: orderId,
              customer_code: customerCode,
              ...stockFields,
              payload: {
                order_id: orderId,
                customer_request_id: requestId || undefined,
                release_reason: "short_pick",
                released_qty_total: shortUnits,
                reservation_count: shortLines.length,
              },
              occurred_at: occurredAt,
            },
            actor,
          ),
        );
      }
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "packing_created"),
          {
            type: "packing.created",
            title: "Packing criado após picking",
            description: `${text(task.order_number || orderId)} pronto para conferência.`,
            severity: "attention",
            entity_type: "tarefa_packing",
            entity_id: packTaskId,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              pick_task_id: id,
              order_id: orderId,
              picked_units: pickedUnits,
            },
          },
          actor,
        ),
      );
    }

    if (type === "packing" && targetStatus === "completed") {
      const packedUnits = orderItems.reduce(
        (sum, row) =>
          sum + number(row.data.picked_qty || row.data.allocated_qty),
        0,
      );
      if (packedUnits <= 0) {
        throw new HttpsError(
          "failed-precondition",
          "Packing não possui quantidade separada.",
        );
      }
      const shipmentId = `ship_${safeDocId(orderId)}`;
      const orderNumber =
        task.order_number ?? orderRow?.data.order_number ?? null;
      const destination =
        task.destination ?? orderRow?.data.destination ?? "Destino a confirmar";
      const sealCode = text(operation.seal_code || task.seal_code);
      const packageNotes = text(operation.package_notes);
      // Os volumes da bancada viram um `packages` cada (parte 4a). Sem eles,
      // o pedido fecha no volume único de sempre, `_001`, com tudo dentro.
      const bench = Array.isArray(operation.volumes) ? operation.volumes : [];
      if (localReplenishment && !bench.length && number(operation.package_count) > 1) {
        throw new HttpsError("failed-precondition", "Distribua as peças nos volumes da bancada para que cada caixa da reposição tenha sua etiqueta.");
      }
      const volumes = bench.length
        ? [...bench]
            .sort((left, right) => number(left.number) - number(right.number))
            .map((volume) => {
              const items = new Map<string, number>();
              for (const item of volume.items) {
                items.set(text(item.order_item_id), (items.get(text(item.order_item_id)) ?? 0) + number(item.qty));
              }
              return {
                id: `pkg_${safeDocId(id)}_${String(number(volume.number)).padStart(3, "0")}`,
                number: number(volume.number),
                label: `Volume ${number(volume.number)}`,
                units: [...items.values()].reduce((sum, value) => sum + value, 0),
                items,
                weightKg: number(volume.weight_kg) > 0 ? number(volume.weight_kg) : undefined,
                boxCode: text(volume.box_code) || undefined,
                closedAt: text(volume.closed_at) || undefined,
                closedBy: volume.closed_by ?? actorPayload(actor),
              };
            })
        : [
            {
              id: `pkg_${safeDocId(id)}_001`,
              number: 1,
              label: text(operation.volume_label) || "Volume 1",
              units: packedUnits,
              items: undefined as Map<string, number> | undefined,
              weightKg: undefined as number | undefined,
              boxCode: undefined as string | undefined,
              closedAt: undefined as string | undefined,
              closedBy: actorPayload(actor),
            },
          ];
      const packageId = volumes[0]!.id;
      const packageCount = bench.length
        ? volumes.length
        : Math.max(1, number(operation.package_count) || 1);
      const volumeLabel = bench.length
        ? volumes.length === 1
          ? volumes[0]!.label
          : `${volumes.length} volumes`
        : volumes[0]!.label;
      // Os volumes e os itens como se gravam: a edição do evento os copia
      // (eventos, parte 7, volumesDaEdicao).
      const volumesGravados: PacoteDoPacking[] = [];
      const itensGravados: ItemDoPacote[] = [];
      for (const volume of volumes) {
        volumesGravados.push({
          id: volume.id,
          volume_number: volume.number,
          packed_units: volume.units,
          weight_kg: volume.weightKg ?? null,
        });
        transaction.create(
          db.collection(collections.packages).doc(volume.id),
          compact({
            id: volume.id,
            customer_code: customerCode,
            ...stockFields,
            pack_task_id: id,
            order_id: orderId,
            order_number: orderNumber,
            status: "packed",
            volume_number: volume.number,
            volume_label: volume.label,
            seal_code: sealCode,
            package_notes: packageNotes || null,
            packed_units: volume.units,
            package_count: packageCount,
            weight_kg: volume.weightKg,
            box_code: volume.boxCode,
            closed_at: volume.closedAt,
            closed_by: volume.closedBy,
            created_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          }),
        );
      }
      transaction.create(db.collection(collections.shipments).doc(shipmentId), {
        id: shipmentId,
        customer_code: customerCode,
        ...stockFields,
        order_id: orderId,
        order_number: orderNumber,
        status: "ready_to_dispatch",
        destination,
        total_units: packedUnits,
        package_count: packageCount,
        volume_label: volumeLabel,
        seal_code: sealCode,
        source: "packing_completed",
        customer_request_id: requestId || null,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
      orderItems.forEach((row, index) => {
        const quantity = number(row.data.picked_qty || row.data.allocated_qty);
        if (quantity <= 0) return;
        const confirmation = packingConfirmationsById.get(row.id);
        const packedQty = number(confirmation?.qty_packed || quantity);
        const line = String(number(row.data.line_number) || index + 1).padStart(
          2,
          "0",
        );
        const common = compact({
          customer_code: customerCode,
          ...stockFields,
          order_id: orderId,
          order_number: orderNumber,
          line_number: number(row.data.line_number) || index + 1,
          sku_code: row.data.sku_code,
          client_item_code: row.data.client_item_code,
          product_name: row.data.product_name,
          location_id: row.data.location_id,
          qty_packed: packedQty,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
        const shipmentItemId = `shi_${safeDocId(shipmentId)}_${line}`;
        transaction.update(row.ref, compact({
          status: "packed",
          packed_qty: packedQty,
          packing_physical_status: "confirmed",
          packing_physical_notes: text(confirmation?.notes) || undefined,
          packed_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }));
        // O item em cada volume em que ele foi: no volume único, o item inteiro.
        const inside = volumes
          .map((volume) => ({ volume, qty: volume.items ? (volume.items.get(row.id) ?? 0) : packedQty }))
          .filter((entry) => entry.qty > 0);
        for (const { volume, qty } of inside) {
          const packageItemId = `pki_${safeDocId(volume.id)}_${line}`;
          itensGravados.push({
            package_id: volume.id,
            sku_code: text(row.data.sku_code),
            line_number: number(row.data.line_number) || index + 1,
            client_item_code: text(row.data.client_item_code) || null,
            product_name: text(row.data.product_name),
            qty_packed: qty,
          });
          transaction.create(
            db.collection(collections.packageItems).doc(packageItemId),
            {
              id: packageItemId,
              package_id: volume.id,
              shipment_id: shipmentId,
              status: "packed",
              ...common,
              qty_packed: qty,
            },
          );
        }
        // A linha da remessa continua uma por item do pedido, com os volumes em que ele foi.
        transaction.create(
          db.collection(collections.shipmentItems).doc(shipmentItemId),
          compact({
            id: shipmentItemId,
            package_id: inside[0]?.volume.id ?? packageId,
            package_ids: inside.length > 1 ? inside.map((entry) => entry.volume.id) : undefined,
            shipment_id: shipmentId,
            status: "ready_to_dispatch",
            qty_shipped: packedQty,
            ...common,
          }),
        );
      });
      Object.assign(taskUpdate, {
        packed_units: packedUnits,
        package_count: packageCount,
        volume_label: volumeLabel,
        seal_code: sealCode,
        package_notes: packageNotes || undefined,
        physical_line_count: orderItems.length,
        packing_confirmed_at: FieldValue.serverTimestamp(),
        completed_at: FieldValue.serverTimestamp(),
      });
      if (orderRow) {
        transaction.update(orderRow.ref, {
          status: "EM_EXPEDICAO",
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      if (requestRow) {
        transaction.update(requestRow.ref, {
          operational_status: "ready_to_dispatch",
          fulfillment_updated_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      Object.assign(created, compact({
        package_id: packageId,
        package_ids: bench.length ? volumes.map((volume) => volume.id) : undefined,
        shipment_id: shipmentId,
      }));
      effects.packed_units = packedUnits;
      effects.physical_lines_confirmed = orderItems.length;
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "shipment_created"),
          {
            type: "shipment.created",
            title: "Expedição criada após packing",
            description: `${text(orderNumber || orderId)} pronto para despacho.`,
            severity: "attention",
            entity_type: "expedicao",
            entity_id: shipmentId,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              pack_task_id: id,
              package_id: packageId,
              packed_units: packedUnits,
              package_count: packageCount,
              seal_code: sealCode,
            },
          },
          actor,
        ),
      );
      // A edição do evento fica separada, com o lacre, o número de volumes da
      // remessa, os volumes e o que foi de cada item (eventos, parte 7).
      if (edicaoDoEvento) {
        events.push(
          separarEdicaoNoPacking(
            transaction,
            db,
            edicaoDoEvento,
            {
              order_id: orderId,
              lacre: sealCode || null,
              volumes_total: packageCount,
              ...volumesDaEdicao(edicaoDoEvento.view, volumesGravados, itensGravados),
            },
            actor,
            occurredAt,
          ),
        );
      }
    }

    if (type === "shipping" && targetStatus === "dispatched") {
      if (localReplenishment) {
        createLocalShipment(transaction, db, { customerCode, stockId: stockFields.stock_id, orderId, requestId,
          orderNumber: text(task.order_number || orderRow?.data.order_number) || orderId }, packages, localPackedContents);
      }
      const carrier = text(operation.carrier || task.carrier);
      const driverName = text(operation.driver_name || task.driver_name);
      const vehiclePlate = text(operation.vehicle_plate || task.vehicle_plate);
      Object.assign(taskUpdate, {
        carrier,
        driver_name: driverName || undefined,
        vehicle_plate: vehiclePlate || undefined,
        dispatched_at: FieldValue.serverTimestamp(),
      });
      for (const row of shipmentItems) {
        transaction.update(row.ref, {
          status: "dispatched",
          carrier,
          driver_name: driverName || undefined,
          vehicle_plate: vehiclePlate || undefined,
          dispatched_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      for (const row of packages) {
        transaction.update(row.ref, {
          status: "dispatched",
          carrier,
          driver_name: driverName || undefined,
          vehicle_plate: vehiclePlate || undefined,
          dispatched_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      if (orderRow) {
        transaction.update(orderRow.ref, {
          status: "EXPEDIDO",
          data_exped: occurredAt,
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      if (requestRow) {
        transaction.update(requestRow.ref, {
          operational_status: "dispatched",
          fulfillment_updated_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
    }

    const hasEventCommitment = type === "shipping" && stockFields.stock_id === DEFAULT_STOCK_ID && eventPeriodsEnabled() && edicaoDoEvento !== null && requestRow?.data.stock_reservation_status === "picking";
    if (debitShipment) {
      const reservationTotal = reservations.reduce(
        (sum, row) =>
          sum +
          requiredPositive(
            row.data.reserved_qty || row.data.requested_qty,
            `Quantidade da reserva ${row.id}`,
          ),
        0,
      );
      const shipmentTotal = number(task.total_units);
      if (shipmentTotal > 0 && reservationTotal !== shipmentTotal) {
        throw new HttpsError(
          "failed-precondition",
          `Expedição (${shipmentTotal}) diverge das reservas (${reservationTotal}).`,
        );
      }
      let consumedQty = 0;
      const consumedBySku = new Map<
        string,
        {
          quantity: number;
          clientItemCode?: string;
          productName?: string;
          unitCost?: number;
        }
      >();
      for (const row of reservations) {
        if (text(row.data.status) !== "picked") {
          throw new HttpsError(
            "failed-precondition",
            `Reserva ${row.id} não está pronta para consumo.`,
          );
        }
        const quantity = requiredPositive(
          row.data.reserved_qty || row.data.requested_qty,
          `Quantidade da reserva ${row.id}`,
        );
        const skuCode = text(row.data.sku_code);
        const locationId = text(row.data.location_id);
        const state = balanceStates.get(
          balanceKey(customerCode, skuCode, locationId),
        );
        if (!state)
          throw new HttpsError(
            "internal",
            "Estado de saldo ausente na expedição.",
          );
        if (state.qtyReserved < quantity || state.qtyOnHand < quantity) {
          throw new HttpsError(
            "failed-precondition",
            `Saldo ou reserva insuficiente para SKU ${skuCode} no local ${locationId}.`,
          );
        }
        const beforeQty = state.qtyOnHand;
        state.qtyOnHand -= quantity;
        state.qtyReserved -= quantity;
        consumedQty += quantity;
        const projected = consumedBySku.get(skuCode) ?? {
          quantity: 0,
          clientItemCode: text(row.data.client_item_code) || undefined,
          productName: text(row.data.product_name) || undefined,
          unitCost: number(row.data.unit_cost),
        };
        projected.quantity += quantity;
        consumedBySku.set(skuCode, projected);
        transaction.update(row.ref, {
          status: "consumed",
          consumed_qty: quantity,
          consumed_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
        createMovement(
          transaction,
          db,
          movementId(operationId, row.id),
          {
            type: "SAIDA",
            quantity,
            customerCode,
            skuCode,
            clientItemCode: text(row.data.client_item_code) || undefined,
            productName: text(row.data.product_name) || undefined,
            locationId,
            beforeQty,
            afterQty: state.qtyOnHand,
            source: "wms_shipping",
            occurredAt,
            entity: {
              ...stockFields,
              order_id: orderId,
              order_number: task.order_number ?? orderRow?.data.order_number,
              shipment_id: id,
              stock_reservation_id: row.id,
              origem: locationId,
              destino: task.destination,
            },
          },
          actor,
        );
      }
      for (const state of balanceStates.values()) {
        transaction.update(state.row.ref, {
          qty_on_hand: state.qtyOnHand,
          qty_reserved: state.qtyReserved,
          qty_available: state.qtyOnHand - state.qtyReserved,
          status: state.qtyOnHand > 0 ? "available" : "empty",
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      for (const [skuCode, projected] of consumedBySku) {
        if (hasEventCommitment) {
          transaction.update(eventReservationRef(db, requestId, skuCode), {
            status: "dispatched",
            physical_qty: 0,
            outstanding_qty: projected.quantity,
            returns: [],
            updated_at: FieldValue.serverTimestamp(),
          });
          touchEventCalendar(transaction, db, customerCode, skuCode);
        }
        updateClientInventory(transaction, db, {
          stockId: stockFields.stock_id,
          customerCode,
          skuCode,
          clientItemCode: projected.clientItemCode,
          productName: projected.productName,
          unitCost: projected.unitCost,
          onHandDelta: -projected.quantity,
          reservedDelta: -projected.quantity,
          split: clientSplit(
            balancesAfter(
              skuBalanceRows.get(skuCode) ?? [],
              [...balanceStates.values()]
                .filter((state) => state.skuCode === skuCode)
                .map(stateWrite),
            ),
          ),
        });
        applyCatalogStockAggregates(
          transaction,
          taskCatalogTargets.get(skuCode) ?? {},
          {
            onHand: -projected.quantity,
            reserved: -projected.quantity,
            cost: -projected.quantity * number(projected.unitCost),
          },
        );
      }
      effects.stock_consumed = consumedQty;
      effects.movement_count = reservations.length;
      events.push(
        createEvent(
          transaction,
          db,
          operationEventId(operationId, "inventory_shipped"),
          {
            type: "inventory.shipped",
            title: "Estoque expedido e contabilizado",
            description: `${consumedQty} unidade(s) baixada(s) na expedição ${id}.`,
            severity: "info",
            entity_type: "expedicao",
            entity_id: id,
            customer_code: customerCode,
            ...stockFields,
            payload: {
              stock_consumed: consumedQty,
              movement_count: reservations.length,
            },
          },
          actor,
        ),
      );
    }

    if (type === "shipping" && targetStatus === "delivered") {
      const proofReference = text(operation.proof_reference || task.proof_reference);
      const deliveryNotes = text(operation.delivery_notes || task.delivery_notes);
      for (const row of shipmentItems) {
        transaction.update(row.ref, {
          status: "delivered",
          qty_delivered: number(row.data.qty_shipped || row.data.qty_packed),
          proof_reference: proofReference,
          delivery_notes: deliveryNotes || undefined,
          delivered_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      for (const row of packages) {
        transaction.update(row.ref, {
          status: "delivered",
          proof_reference: proofReference,
          delivered_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      if (orderRow) {
        transaction.update(orderRow.ref, {
          status: "ENTREGUE",
          ...(hasEventCommitment ? { event_period_dispatched: true } : {}),
          delivered_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      }
      // A edição do evento vai ao evento, com o instante, quem entregou e o
      // comprovante (eventos, parte 7).
      if (edicaoDoEvento) {
        events.push(
          entregarEdicaoNaExpedicao(
            transaction,
            db,
            edicaoDoEvento,
            { order_id: orderId, comprovante: proofReference || null },
            actor,
            occurredAt,
          ),
        );
      }
      if (requestRow) {
        transaction.update(requestRow.ref, {
          operational_status: "delivered",
          ...(hasEventCommitment ? { stock_reservation_status: "dispatched" } : {}),
          fulfillment_status: "completed",
          fulfillment_updated_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
        transaction.set(
          db.collection(collections.clientRequestStatus).doc(requestRow.id),
          {
            customer_code: customerCode,
            ...stockFields,
            operational_status: "delivered",
            ...(hasEventCommitment ? { stock_reservation_status: "dispatched" } : {}),
            status: "closed",
            published_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
      Object.assign(taskUpdate, { delivered_at: FieldValue.serverTimestamp() });
      Object.assign(taskUpdate, {
        proof_reference: proofReference,
        delivery_notes: deliveryNotes || undefined,
      });
      effects.proof_reference = proofReference;
    }

    if (orderId) {
      const trackingByStep: Record<string, { status: string; label: string }> =
        {
          "picking:in_progress": {
            status: "separating",
            label: "Em separação",
          },
          "picking:completed": {
            status: "separated",
            label: "Separação concluída",
          },
          "packing:in_progress": {
            status: "checking",
            label: "Em conferência",
          },
          "packing:completed": {
            status: "ready_to_dispatch",
            label: "Pronto para expedição",
          },
          "shipping:dispatched": {
            status: "dispatched",
            label: "Saiu para entrega",
          },
          "shipping:delivered": {
            status: "delivered",
            label: "Entregue",
          },
        };
      const tracking = trackingByStep[`${type}:${targetStatus}`];
      if (tracking) {
        const trackingPayload = compact({
          customer_code: customerCode,
          ...stockFields,
          order_number: task.order_number ?? orderRow?.data.order_number,
          status: tracking.status,
          status_label: tracking.label,
          destination: task.destination ?? orderRow?.data.destination,
          package_count:
            type === "packing" && targetStatus === "completed"
              ? taskUpdate.package_count
              : task.package_count,
          seal_code:
            type === "packing" && targetStatus === "completed"
              ? taskUpdate.seal_code
              : task.seal_code,
          carrier:
            type === "shipping" && targetStatus === "dispatched"
              ? taskUpdate.carrier
              : task.carrier,
          driver_name:
            type === "shipping" && targetStatus === "dispatched"
              ? taskUpdate.driver_name
              : task.driver_name,
          vehicle_plate:
            type === "shipping" && targetStatus === "dispatched"
              ? taskUpdate.vehicle_plate
              : task.vehicle_plate,
          proof_reference:
            type === "shipping" && targetStatus === "delivered"
              ? taskUpdate.proof_reference
              : task.proof_reference,
          delivery_notes:
            type === "shipping" && targetStatus === "delivered"
              ? taskUpdate.delivery_notes
              : task.delivery_notes,
          timeline: FieldValue.arrayUnion(
            clientTimelineEntry(
              tracking.status,
              tracking.label,
              actor,
              occurredAt,
            ),
          ),
          dispatched_at:
            tracking.status === "dispatched" ? occurredAt : undefined,
          delivered_at:
            tracking.status === "delivered" ? occurredAt : undefined,
        });
        updateClientTracking(transaction, db, orderId, {
          ...trackingPayload,
        });
        if (requestRow) {
          transaction.set(
            db.collection(collections.clientRequestStatus).doc(requestRow.id),
            {
              customer_code: customerCode,
              ...stockFields,
              operational_status: tracking.status,
              published_at: FieldValue.serverTimestamp(),
              updated_at: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        }
      }
    }

    if (storedArrival) {
      const { ref, payload } = storedArrival;
      const eventId = `evt_arrival_stored_${digest({ receiptId: payload.receipt_id })}`;
      events.push(createEvent(transaction, db, eventId, {
        type: "inventory.arrival_stored",
        title: `Chegada ${payload.receipt_number} guardada`,
        description: `${payload.items.reduce((sum, item) => sum + item.quantity, 0)} un. de ${payload.items.filter((item) => item.quantity > 0).length} produto(s) disponíveis para pedido.`,
        severity: "info",
        inbox: false,
        entity_type: "recebimento",
        entity_id: payload.receipt_id,
        customer_code: customerCode,
        ...stockFields,
        payload,
      }, actor));
      const completion = {
        putaway_status: "completed",
        putaway_completed_at: FieldValue.serverTimestamp(),
        arrival_stored_event_id: eventId,
        updated_at: FieldValue.serverTimestamp(),
      };
      if (ref.path === taskRef.path) Object.assign(taskUpdate, completion);
      else transaction.update(ref, completion);
    }
    transaction.update(taskRef, compact(taskUpdate));
    events.unshift(
      createEvent(
        transaction,
        db,
        operationEventId(operationId, "task_advanced"),
        {
          type: completionEvent(type, targetStatus),
          title: "Tarefa operacional avançada",
          description: `${type} ${id} avançou de ${currentStatus} para ${targetStatus}.`,
          severity:
            targetStatus === "completed" ||
            targetStatus === "received" ||
            targetStatus === "delivered"
              ? "info"
              : "attention",
          entity_type: collection,
          entity_id: id,
          customer_code: customerCode,
          ...stockFields,
          payload: {
            task_uid: input.task_uid,
            before_status: currentStatus,
            after_status: targetStatus,
            ...effects,
            ...created,
            ...(boxEntryPlan ? { client_notice: CLIENT_NOTICE_AFTER_PUTAWAY } : {}),
          },
        },
        actor,
      ),
    );
    const result = {
      ok: true,
      task_uid: input.task_uid,
      status: targetStatus,
      ...created,
      effects,
      events,
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      `${type}.advance`,
      id,
      actor,
      result,
    );
    return result;
  });
}

export type AddCatalogPhotosInput = {
  sku_code: string;
  client_item_code?: string;
  customer_code?: string;
  photo_urls: string[];
  photo_storage_paths?: string[];
  primary_photo_url?: string;
  remove_photo_urls?: string[];
  idempotency_key: string;
};

/**
 * Gerencia fotos de um item já cadastrado. É a única edição de cadastro
 * aberta ao armazém: não toca nome, custo nem saldo, só a foto, e grava o
 * mesmo conjunto em sku, produto, saldos e na projeção do portal para que
 * todos vejam a mesma imagem.
 */
export async function addCatalogPhotosTransaction(
  db: Firestore,
  input: AddCatalogPhotosInput,
  actor: OperationalActor,
) {
  const skuCode = text(input.sku_code);
  const clientItemCode = text(input.client_item_code) || undefined;
  const customerCode = text(input.customer_code) || LEGACY_CUSTOMER_CODE;
  const newPhotos = stringList(input.photo_urls);
  const newPaths = stringList(input.photo_storage_paths);
  const removedPhotos = stringList(input.remove_photo_urls);
  if (!skuCode) {
    throw new HttpsError("invalid-argument", "Informe o SKU do item.");
  }
  if (!newPhotos.length && !removedPhotos.length && !input.primary_photo_url) {
    throw new HttpsError("invalid-argument", "Envie ao menos uma foto.");
  }
  if (newPhotos.some((url) => !/^https:\/\//.test(url))) {
    throw new HttpsError("invalid-argument", "Foto com endereço inválido.");
  }
  const inputHash = digest(
    { skuCode, clientItemCode, customerCode, newPhotos, newPaths, primaryPhoto: input.primary_photo_url, removedPhotos: removedPhotos.length ? removedPhotos : undefined },
    64,
  );
  const operationId = `op_photos_${digest({
    skuCode,
    nonce: input.idempotency_key,
  })}`;
  const operationRef = db.collection(collections.operations).doc(operationId);
  const clientInventoryRef = db
    .collection(collections.clientInventory)
    .doc(clientScopedInventoryId(customerCode, skuCode));

  return db.runTransaction(async (transaction) => {
    await assertLegacyStockWritable(transaction, db, customerCode);
    const previous = operationResult<Record<string, unknown>>(
      await transaction.get(operationRef),
      inputHash,
    );
    if (previous) return previous;

    const targets = await resolveCatalogAggregateTargets(
      transaction,
      db,
      skuCode,
      clientItemCode,
    );
    if (!targets.skuRef && !targets.productRef) {
      throw new HttpsError("not-found", `Item ${skuCode} não encontrado.`);
    }
    const [skuSnapshot, productSnapshot, balanceRows, clientSnapshot] =
      await Promise.all([
        targets.skuRef ? transaction.get(targets.skuRef) : undefined,
        targets.productRef ? transaction.get(targets.productRef) : undefined,
        readRows(transaction, skuBalancesQuery(db, customerCode, skuCode)),
        transaction.get(clientInventoryRef),
      ]);

    const current = asRecord(skuSnapshot?.data() ?? productSnapshot?.data());
    assertCatalogOwnedBy(customerCode, [skuSnapshot?.data(), productSnapshot?.data()], skuCode);
    const existingPhotos = [...new Set([
      ...stringList(current.photo_urls),
      ...stringList(asRecord(productSnapshot?.data()).photo_urls),
      ...balanceRows.flatMap((row) => [...stringList(row.data.photo_urls), text(row.data.primary_photo_url)].filter(Boolean)),
      ...stringList(clientSnapshot.data()?.photo_urls),
      ...[text(current.primary_photo_url), text(asRecord(productSnapshot?.data()).primary_photo_url)].filter(Boolean),
    ])];
    if (removedPhotos.some((url) => !existingPhotos.includes(url))) throw new HttpsError("failed-precondition", "A foto já mudou. Atualize a ficha do produto.");
    const photoUrls = [...new Set([...existingPhotos, ...newPhotos])].filter((url) => !removedPhotos.includes(url));
    if (photoUrls.length > 8) throw new HttpsError("failed-precondition", "O produto já atingiu o limite de 8 fotos.");
    if (input.primary_photo_url && !photoUrls.includes(input.primary_photo_url)) {
      throw new HttpsError("invalid-argument", "A foto principal precisa estar entre as fotos do produto.");
    }
    const previousPrimary = text(current.primary_photo_url);
    const primaryPhoto = input.primary_photo_url || (photoUrls.includes(previousPrimary) ? previousPrimary : photoUrls[0]) || "";
    if (primaryPhoto) {
      if (photoUrls.includes(primaryPhoto)) photoUrls.splice(photoUrls.indexOf(primaryPhoto), 1);
      photoUrls.unshift(primaryPhoto);
    }
    const pathsByUrl = new Map<string, string>();
    for (const record of [...balanceRows.map((row) => row.data), asRecord(clientSnapshot.data()), asRecord(productSnapshot?.data()), current, { photo_urls: newPhotos, photo_storage_paths: newPaths }]) {
      const urls = stringList(record.photo_urls);
      const paths = stringList(record.photo_storage_paths);
      urls.forEach((url, index) => { if (paths[index]) pathsByUrl.set(url, paths[index]!); });
    }
    const photoPaths = photoUrls.map((url) => pathsByUrl.get(url)).filter((path): path is string => Boolean(path));
    const added = newPhotos.filter((url) => !existingPhotos.includes(url) && photoUrls.includes(url)).length;
    if (removedPhotos.length) transaction.create(db.collection("catalog_photo_archive").doc(operationId), {
      customer_code: customerCode, sku_code: skuCode, client_item_code: clientItemCode ?? null,
      photos: removedPhotos.map((url) => ({ url, storage_path: pathsByUrl.get(url) ?? null })),
      previous_primary_photo_url: previousPrimary || null, actor: actorPayload(actor),
      created_at: FieldValue.serverTimestamp(), operation_id: operationId,
    });
    const photoFields = compact({
      photo_urls: photoUrls,
      primary_photo_url: primaryPhoto,
      photo_storage_paths: photoPaths,
      updated_at: FieldValue.serverTimestamp(),
    });

    const priced = asRecord(skuSnapshot?.data() ?? productSnapshot?.data());
    const pricedTotal = Number(
      asRecord(productSnapshot?.data()).custo_total ??
        asRecord(skuSnapshot?.data()).custo_total,
    );
    rememberCatalogPrice(transaction, db, {
      stockId: stockIdOf(priced),
      customerCode,
      skuCode,
      itemCode: clientItemCode,
      unitCost: unitPriceOf(priced),
      totalCost: Number.isFinite(pricedTotal) && pricedTotal > 0 ? pricedTotal : undefined,
    });
    const withoutMoney = { ...photoFields, ...publishedMoneyDeletes() };
    if (targets.skuRef) transaction.update(targets.skuRef, withoutMoney);
    if (targets.productRef) transaction.update(targets.productRef, withoutMoney);
    for (const row of balanceRows) {
      transaction.update(row.ref, {
        ...photoFields,
        ...publishedMoneyDeletes(),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    if (clientSnapshot.exists) {
      transaction.update(clientInventoryRef, {
        ...photoFields,
        ...publishedMoneyDeletes(),
        updated_at: FieldValue.serverTimestamp(),
      });
    }

    const eventType = removedPhotos.length || !added ? "catalog.photos_updated" : "catalog.photos_added";
    const event = createEvent(
      transaction,
      db,
      operationEventId(operationId, "photos_added"),
      {
        type: eventType,
        title: removedPhotos.length ? "Foto removida do produto" : !added ? "Foto principal atualizada" : added === 1 ? "Foto adicionada ao item" : "Fotos adicionadas ao item",
        description: removedPhotos.length ? `${removedPhotos.length} foto(s) removida(s) de ${skuCode}; arquivo preservado no histórico.` : !added ? `Foto principal de ${skuCode} atualizada.` : `${added} foto(s) em ${skuCode}.`,
        severity: "info",
        entity_type: "sku",
        entity_id: skuCode,
        customer_code: customerCode,
        payload: { added, removed: removedPhotos.length, total: photoUrls.length, client_item_code: clientItemCode, primary_photo_changed: primaryPhoto !== previousPrimary, photo_storage_paths: newPaths, archive_id: removedPhotos.length ? operationId : undefined },
      },
      actor,
    );
    const result = {
      ok: true,
      sku_code: skuCode,
      photo_urls: photoUrls,
      added,
      removed: removedPhotos.length,
      events: [event],
    };
    createOperationReceipt(
      transaction,
      operationRef,
      inputHash,
      eventType,
      skuCode,
      actor,
      result,
    );
    return result;
  });
}
