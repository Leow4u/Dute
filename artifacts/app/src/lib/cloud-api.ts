import {
  Timestamp,
  collection,
  disableNetwork,
  doc,
  documentId,
  enableNetwork,
  getCountFromServer,
  getDoc as lerDocDoFirestore,
  getDocs as lerDocsDoFirestore,
  limit as fsLimit,
  onSnapshot,
  or,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Query,
  type QueryConstraint,
  type QuerySnapshot,
} from "firebase/firestore";

import { PAPEIS_DO_WMS, estagioDoCadastro, isLegacyFurniturePieceLine, isPapel, livreParaOCliente, modulosContratados, supportsFurniturePalletDetail } from "@workspace/dominio";
import { escopoDasFaturasPublicadas } from "./portal/faturas-publicadas";
import { ORIGINAL_STOCK_ID, recordStockId } from "./wms/stock-scope";
import { belongsToCustomer, clienteDaChamada, LEGACY_CUSTOMER_CODE } from "./active-customer";
import { periodBelongsToCustomer } from "./billing-scope";
import { firestoreRespondeu, firestoreSoNoCache, ouvirRespostasDoFirestore } from "./carregando/respostas-do-firestore";
import { aparelhoSemRede, corpoDaFalta, faltaDeAgora, firestoreSemConexao } from "./conexao";
import { leiturasDoPortal } from "./operations";
import { canListUsers, canSeeCatalogPrice, canSeeMerchandiseValue } from "./permissions";
import { firebaseAuth, firestore } from "./firebase";
import { callFunctionsApi } from "./functions-api";
import { itemDaLinhaDeSeparacao } from "./warehouse-ops/separacao";
import {
  type CursorOrderValue,
  decodeOrderValue,
  encodeOrderValue,
  fromBase64,
  pageWindow,
  prefixRangeEnd,
  toBase64,
} from "./list-pagination";
import {
  DEFAULT_CUSTOMER,
  buildDerivedInboundReceipts,
  buildDerivedLocations,
  buildDerivedPackTasks,
  buildDerivedPickTasks,
  buildDerivedStockBalances,
  buildOperationalFoundationSnapshot,
} from "./operational-foundation";

type AnyRecord = Record<string, any>;
type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

class RouteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const collectionNames = {
  products: "products",
  skus: "skus",
  movements: "movements",
  orders: "orders",
  customers: "customers",
  customerAccounts: "customer_accounts",
  customerRequests: "customer_requests",
  locations: "locations",
  warehousePositions: "warehouse_positions",
  warehouseBoxes: "warehouse_boxes",
  stockBalances: "stock_balances",
  clientInventory: "client_inventory",
  clientOrderTracking: "client_order_tracking",
  clientRequestStatus: "client_request_status",
  clientInvoices: "client_invoices",
  clientDocuments: "client_documents",
  clientProfiles: "client_profiles",
  clientPortalStatus: "client_portal_status",
  inboundReceipts: "inbound_receipts",
  inboundItems: "inbound_items",
  returns: "returns",
  returnItems: "return_items",
  putawayTasks: "putaway_tasks",
  qualityExceptions: "quality_exceptions",
  orderItems: "order_items",
  stockReservations: "stock_reservations",
  pickTasks: "pick_tasks",
  pickLines: "pick_lines",
  packTasks: "pack_tasks",
  packages: "packages",
  packageItems: "package_items",
  shipments: "shipments",
  shipmentItems: "shipment_items",
  deliveryProofs: "delivery_proofs",
  documents: "documents",
  documentLinks: "document_links",
  priceList: "billing_price_list",
  periods: "billing_periods",
  users: "users",
  events: "events",
  agentInbox: "ai_agent_inbox",
  operationalNotifications: "operational_notifications",
  agentMemory: "ai_agent_memory",
  agentKnowledge: "ai_agent_knowledge",
  agentKnowledgeChunks: "ai_agent_knowledge_chunks",
  agentKnowledgeFiles: "ai_agent_knowledge_files",
  agentKnowledgeFileChunks: "ai_agent_knowledge_file_chunks",
  agentConversations: "agent_conversations",
  agentMessages: "agent_messages",
  opsAggregates: "ops_aggregates",
  catalogPrices: "catalog_prices",
};

const PUBLISHED_MONEY_FIELDS = [
  "preco_unit",
  "unit_cost",
  "custo_unit",
  "custo_total",
  "total_cost",
  "total_value",
] as const;

function stripPublishedMoney(row: AnyRecord): AnyRecord {
  const next = { ...row };
  for (const field of PUBLISHED_MONEY_FIELDS) delete next[field];
  return next;
}

type CatalogPricePoint = { unit?: number; total?: number };

function scopedPriceKey(customer: unknown, stock: unknown, kind: "sku" | "item", code: string) {
  return JSON.stringify([customer ?? LEGACY_CUSTOMER_CODE, stock ?? "store", kind, code]);
}

async function readCatalogPriceIndex(customerCode?: string, stockId?: string) {
  const index = new Map<string, CatalogPricePoint>();
  if (!firestore) return index;
  const constraints: QueryConstraint[] = [];
  if (customerCode) constraints.push(where("customer_code", "==", customerCode));
  if (stockId) constraints.push(where("stock_id", "==", stockId));
  constraints.push(fsLimit(CATALOG_READ_CAP));
  try {
    const snapshot = await getDocs(
      query(collection(firestore, collectionNames.catalogPrices), ...constraints),
    );
    for (const priceDoc of snapshot.docs) {
      const data = priceDoc.data();
      const unit = Number(data.preco_unit);
      const total = Number(data.total_cost);
      const point: CatalogPricePoint = {};
      if (Number.isFinite(unit)) point.unit = unit;
      if (Number.isFinite(total)) point.total = total;
      if (point.unit === undefined && point.total === undefined) continue;
      if (typeof data.sku_code === "string" && data.sku_code) index.set(scopedPriceKey(data.customer_code, data.stock_id, "sku", data.sku_code), point);
      if (typeof data.item_code === "string" && data.item_code) index.set(scopedPriceKey(data.customer_code, data.stock_id, "item", data.item_code), point);
    }
  } catch (error) {
    // Sem conexão, o índice vazio tiraria os valores da tela sem aviso.
    if (firestoreSemConexao(error)) throw error;
    return index;
  }
  return index;
}

function pricePoint(
  index: Map<string, CatalogPricePoint>,
  skuCode: unknown,
  itemCode: unknown,
  customer: unknown,
  stock: unknown,
) {
  if (typeof skuCode === "string") {
    const sku = index.get(scopedPriceKey(customer, stock, "sku", skuCode));
    if (sku) return sku;
  }
  return typeof itemCode === "string" ? index.get(scopedPriceKey(customer, stock, "item", itemCode)) : undefined;
}

function unitFromPriceIndex(
  index: Map<string, CatalogPricePoint>,
  skuCode: unknown,
  itemCode: unknown,
  customer: unknown,
  stock: unknown,
) {
  return pricePoint(index, skuCode, itemCode, customer, stock)?.unit;
}

const DEFAULT_LIST_LIMIT = 50;
const HARD_LIST_CAP = 200;
// Lista de clientes sem prospects: leituras extras quando a página vem cheia
// de prospects. 20 leituras e 5.000 documentos cobrem 10x o hardCap de 500
// (milhares de prospects de carga em lote) sem deixar uma tela abrir
// varredura ilimitada no Firestore.
const CUSTOMER_SCAN_MAX_READS = 20;
const CUSTOMER_SCAN_MAX_DOCS = 5000;
const CUSTOMER_SCAN_MIN_PAGE = 100;
const CATALOG_READ_CAP = 2000;
const OPS_TASK_READ_CAP = 500;
/** As encerradas de cada fila do armazém; as abertas entram todas. */
const OPS_CLOSED_TASKS_IN_QUEUE = 12;
const OPS_CLOSED_TASK_STATUSES = new Set(["completed", "delivered", "received", "closed", "cancelled", "canceled"]);
/** A situação da tarefa que não traz a sua, em cada fila do armazém. */
const OPS_LANE_DEFAULT_STATUS = {
  receiving: "received",
  putaway: "planned",
  picking: "planned",
  packing: "ready",
  shipping: "ready_to_dispatch",
} as const;
type OpsLaneId = keyof typeof OPS_LANE_DEFAULT_STATUS;
const RECENT_MOVEMENTS_CAP = 300;
const RECENT_EVENTS_CAP = 80;
const EXPORT_HARD_CAP = 5000;
/** Teto por consulta escopada em um cliente (portal). */
const PORTAL_READ_CAP = 500;
/** Teto do histórico de chat carregado de uma vez. */
const CHAT_HISTORY_CAP = 100;

const OPEN_ORDER_STATUSES = new Set([
  "PENDENTE",
  "SEPARACAO",
  "ABERTO",
  "PENDING",
  "SEPARATING",
  "SEPARATED",
  "CHECKING",
  "READY_TO_DISPATCH",
  "DISPATCHED",
]);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/*
 * Sem rede, o Firestore não falha: devolve com sucesso o que estiver no cache
 * da memória, vazio ou pela metade, e a tela afirmava "Nenhum…"
 * (docs/plataforma/diagnostico-carregamento.md, seção 9, item 1). Toda
 * leitura daqui passa por estas duas, e a que não veio do servidor é falta de
 * conexão. Qual das duas, diz o aparelho: o SDK também responde do cache com
 * o aparelho conectado, quando o servidor demora mais de 10 s a voltar, e
 * isso é o servidor sem resposta, não "Sem conexão" (parte 7a).
 */
async function getDocs<A, D extends DocumentData>(consulta: Query<A, D>): Promise<QuerySnapshot<A, D>> {
  const snapshot = await lerDocsDoFirestore(consulta);
  return doServidor(snapshot);
}

async function getDoc<A, D extends DocumentData>(referencia: DocumentReference<A, D>): Promise<DocumentSnapshot<A, D>> {
  const snapshot = await lerDocDoFirestore(referencia);
  return doServidor(snapshot);
}

/** A regra única (lib/carregando/respostas-do-firestore.ts): a resposta só do cache é a falta; a do servidor, a volta. */
function doServidor<S extends { metadata?: { fromCache?: boolean } }>(snapshot: S): S {
  const soDoCache = snapshot.metadata?.fromCache === true;
  firestoreRespondeu(!soDoCache);
  if (soDoCache) throw faltaDeAgora();
  return snapshot;
}

/**
 * A mesma leitura para quem vai ao Firestore sem passar pelas rotas daqui (o
 * Conhecimento e as conversas do agente do núcleo; carregamento v2, parte
 * 12): a que só achou o cache é falta de conexão, e não a lista velha ou
 * vazia, e o SDK que se deu por offline fica marcado, para a releitura
 * sozinha acordá-lo (parte 7a).
 */
export const lerDocsDoServidor = getDocs;

/** O mesmo, para um documento (o Início do Comercial; parte 13i). */
export const lerDocDoServidor = getDoc;

let acordandoOFirestore: Promise<void> | null = null;
const quemEsperaAVolta = new Set<() => void>();
let deixarDeEsperarAVolta: (() => void) | null = null;

// O SDK que se deu por offline, por uma leitura daqui ou por uma escuta ao vivo (parte 13j): espera a volta dele.
ouvirRespostasDoFirestore(() => {
  if (firestoreSoNoCache()) esperarAVoltaDoFirestore();
});

function pararDeEsperarAVolta() {
  deixarDeEsperarAVolta?.();
  deixarDeEsperarAVolta = null;
}

/**
 * Com o SDK offline, escuta o próprio perfil (que o login já escuta, então
 * não custa outra leitura) até ele chegar do servidor: é o SDK que voltou, e
 * quem espera relê na hora, sem esperar a próxima releitura sozinha.
 */
function esperarAVoltaDoFirestore() {
  const uid = firebaseAuth?.currentUser?.uid;
  if (deixarDeEsperarAVolta || !firestore || !uid || !quemEsperaAVolta.size) return;
  deixarDeEsperarAVolta = onSnapshot(
    doc(firestore, "users", uid),
    { includeMetadataChanges: true },
    (perfil) => {
      if (perfil.metadata.fromCache) return;
      pararDeEsperarAVolta();
      firestoreRespondeu(true);
      for (const ouvinte of [...quemEsperaAVolta]) ouvinte();
    },
    () => pararDeEsperarAVolta(),
  );
}

/** Avisa quando o SDK do Firestore, que se deu por offline, voltou a ouvir o servidor. Devolve quem desliga. */
export function aoVoltarOFirestore(ouvinte: () => void): () => void {
  quemEsperaAVolta.add(ouvinte);
  if (firestoreSoNoCache()) esperarAVoltaDoFirestore();
  return () => {
    quemEsperaAVolta.delete(ouvinte);
    if (!quemEsperaAVolta.size) pararDeEsperarAVolta();
  };
}

/**
 * Acorda o SDK do Firestore que se deu por offline (carregamento v2, parte
 * 7a). Depois de uma falha, ele só tenta o servidor de novo no relógio dele,
 * que cresce até 60 s, e até lá toda leitura responde do cache: a releitura
 * sozinha e o "Tentar de novo" não alcançariam o servidor. Desligar e religar
 * a rede do SDK é o que ele mesmo faz quando o aparelho volta à rede: tenta o
 * servidor na hora, e as escutas continuam. Só com o SDK offline e o aparelho
 * com rede; nulo quando não há o que acordar. Uma vez por vez.
 */
export function acordarFirestore(): Promise<void> | null {
  if (!firestore || !firestoreSoNoCache() || aparelhoSemRede()) return null;
  const sdk = firestore;
  acordandoOFirestore ??= (async () => {
    try {
      await disableNetwork(sdk);
      await enableNetwork(sdk);
    } finally {
      acordandoOFirestore = null;
    }
  })();
  return acordandoOFirestore;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (
    value &&
    typeof value === "object" &&
    "seconds" in value &&
    typeof (value as { seconds: number }).seconds === "number"
  ) {
    return new Date(
      (value as { seconds: number }).seconds * 1000,
    ).toISOString();
  }
  return "";
}

function normalizeDoc(snapshot: any): AnyRecord {
  const data = snapshot.data() as AnyRecord;
  const numericId = Number(snapshot.id);
  return {
    ...data,
    id: data.id ?? (Number.isFinite(numericId) ? numericId : snapshot.id),
    _docId: snapshot.id,
  };
}

function safeDocId(value: string) {
  return value.replace(/[^\w.-]/g, "_").slice(0, 900);
}

function compactPayload(payload: AnyRecord = {}) {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined),
  );
}

function groupByField(rows: AnyRecord[], field: string) {
  const groups = new Map<string, AnyRecord[]>();
  for (const row of rows) {
    const key = String(row[field] ?? "");
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}


/** Capped collection read — never downloads unbounded history. */
async function readLimited(
  name: string,
  maxDocs: number,
  orderField?: string,
  direction: "asc" | "desc" = "desc",
): Promise<AnyRecord[]> {
  if (!firestore) return [];
  const constraints: QueryConstraint[] = [];
  if (orderField) constraints.push(orderBy(orderField, direction));
  constraints.push(fsLimit(Math.max(1, Math.min(maxDocs, 5000))));
  const snapshot = await getDocs(query(collection(firestore, name), ...constraints));
  return snapshot.docs.map(normalizeDoc);
}

/** Quantos valores o Firestore aceita num filtro `in`. */
const FIRESTORE_IN_MAX = 30;

/**
 * Os registros cujo `field` é um dos valores, lidos em lotes de `in`. Sem
 * teto nem ordem: vem tudo o que pertence a esses valores e só a eles, para
 * as linhas de tarefas já escolhidas chegarem inteiras.
 */
async function readWhereIn(
  name: string,
  field: string,
  values: Iterable<string>,
): Promise<AnyRecord[]> {
  const db = firestore;
  const unique = [...new Set(values)].filter(Boolean);
  if (!db || !unique.length) return [];
  const batches: string[][] = [];
  for (let start = 0; start < unique.length; start += FIRESTORE_IN_MAX) {
    batches.push(unique.slice(start, start + FIRESTORE_IN_MAX));
  }
  const snapshots = await Promise.all(
    batches.map((batch) => getDocs(query(collection(db, name), where(field, "in", batch)))),
  );
  return snapshots.flatMap((snapshot) => snapshot.docs.map(normalizeDoc));
}

/** Uma posição por documento, inclusive quando ela corresponde ao SKU e ao código do cliente. */
async function readApprovalBalances(params: URLSearchParams) {
  const customer = params.get("customer_code");
  const stock = params.get("stock_id");
  if (!customer || !stock) throw new RouteError("Informe o cliente e o estoque do pedido.", 400);

  const comparisons = [];
  for (const [param, fields] of [["sku", ["sku_code", "cod_sku"]], ["item", ["client_item_code", "cod_cliente"]]] as const) {
    for (const code of new Set(params.getAll(param).filter(Boolean))) {
      const numeric = Number(code);
      // O validador compara códigos como texto, inclusive códigos numéricos de cadastros antigos.
      const values = Number.isFinite(numeric) && String(numeric) === code ? [code, numeric] : [code];
      for (const field of fields) {
        for (const value of values) comparisons.push(where(field, "==", value));
      }
    }
  }
  if (!comparisons.length || !firestore) return [];
  // Uma disjunção em índices simples inclui aliases e todas as prateleiras do item. Os campos
  // de cliente/estoque podem estar ausentes no STORE legado e são conferidos antes da resposta.
  const ref = collection(firestore, collectionNames.stockBalances);
  const batches = [];
  for (let i = 0; i < comparisons.length; i += FIRESTORE_IN_MAX) {
    batches.push(getDocs(query(ref, or(...comparisons.slice(i, i + FIRESTORE_IN_MAX)))));
  }
  const byDocument = new Map<string, AnyRecord>();
  const fields = [
    "id", "_docId", "customer_code", "stock_id", "sku_code", "cod_sku", "client_item_code", "cod_cliente",
    "location_id", "location", "qty_available", "available_pieces", "qty_on_hand", "qty_reserved",
  ];
  for (const page of await Promise.all(batches)) {
    for (const snap of page.docs) {
      const row = normalizeDoc(snap);
      if (row.archived === true || row.status === "archived" || !belongsToCustomer(row, customer) || recordStockId(row) !== stock) continue;
      byDocument.set(snap.id, Object.fromEntries(fields.map(field => [field, row[field]])));
    }
  }
  return [...byDocument.values()];
}

async function readCollectionCount(name: string): Promise<number> {
  if (!firestore) return 0;
  try {
    const snapshot = await getCountFromServer(collection(firestore, name));
    return snapshot.data().count;
  } catch (error) {
    // Sem conexão, o 0 seria um zero falso no Início.
    if (firestoreSemConexao(error)) throw error;
    return 0;
  }
}

async function readOpsAggregate(id: string): Promise<AnyRecord | null> {
  if (!firestore) return null;
  try {
    const snapshot = await getDoc(doc(firestore, collectionNames.opsAggregates, id));
    if (!snapshot.exists()) return null;
    return normalizeDoc(snapshot);
  } catch (error) {
    if (firestoreSemConexao(error)) throw error;
    return null;
  }
}

type ReadPagedOptions = {
  orderByField: string;
  direction?: "asc" | "desc";
  equalityFilters?: Array<{ field: string; value: string }>;
  /** Soft search fields applied in memory after the Firestore page (narrow pages only). */
  searchFields?: string[];
  /** Campo com busca por prefixo no servidor (faixa >= termo, < termo+sentinela). */
  prefixSearchField?: string;
  /** Campos filtrados em memória depois da página — invalidam o total exato. */
  inMemoryFilterFields?: string[];
  params: URLSearchParams;
  /** Max page size when client omits limit. */
  defaultLimit?: number;
  hardCap?: number;
  /** Listas que percorrem o cursor até o fim já obtêm a contagem junto com os itens. */
  skipTotalCount?: boolean;
  /** Ocupação exige consulta paginável completa; não aceita scan limitado. */
  requireIndexedRead?: boolean;
};

/**
 * O shim roda no mesmo contexto JS das páginas, então o snapshot da última
 * linha da página pode ser reaproveitado — startAfter(snapshot) é a forma
 * canônica e resolve tipos e empates sozinha. O envelope serializado fica
 * como fallback para quando o cache não tem o token (reload, aba nova).
 */
const cursorSnapshotCache = new Map<string, DocumentSnapshot>();
const CURSOR_CACHE_LIMIT = 64;

function rememberCursorSnapshot(token: string, snapshot: DocumentSnapshot) {
  if (cursorSnapshotCache.size >= CURSOR_CACHE_LIMIT) {
    const oldest = cursorSnapshotCache.keys().next().value;
    if (oldest) cursorSnapshotCache.delete(oldest);
  }
  cursorSnapshotCache.set(token, snapshot);
}

function encodeCursor(snapshot: DocumentSnapshot, orderByField: string): string {
  const data = snapshot.data() as AnyRecord | undefined;
  const token = toBase64(
    JSON.stringify({
      id: snapshot.id,
      o: encodeOrderValue(data?.[orderByField]),
    }),
  );
  rememberCursorSnapshot(token, snapshot);
  return token;
}

function decodeCursor(
  cursor: string,
): { snapshot?: DocumentSnapshot; id: string; orderValue: unknown } | null {
  const cached = cursorSnapshotCache.get(cursor);
  if (cached) {
    return { snapshot: cached, id: cached.id, orderValue: undefined };
  }
  try {
    const parsed = JSON.parse(fromBase64(cursor)) as {
      id?: string;
      o?: CursorOrderValue;
    };
    if (!parsed?.id) return null;
    return { id: parsed.id, orderValue: decodeOrderValue(parsed.o) };
  } catch {
    return null;
  }
}

/**
 * Pushes limit/orderBy/equality filters into Firestore. Text search and
 * date range still apply in memory on the fetched page only (not the whole
 * collection). Returns has_more / next_cursor for cursor pagination.
 */
async function readPaged(
  name: string,
  options: ReadPagedOptions,
): Promise<{
  items: AnyRecord[];
  total: number;
  has_more: boolean;
  next_cursor?: string;
}> {
  if (!firestore) {
    if (options.requireIndexedRead) throw new Error("Firestore não configurado.");
    return { items: [], total: 0, has_more: false };
  }

  const hardCap = options.hardCap ?? HARD_LIST_CAP;
  const requestedLimit = Number(
    options.params.get("limit") ?? options.defaultLimit ?? DEFAULT_LIST_LIMIT,
  );
  const pageSize = Math.max(
    1,
    Math.min(
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? requestedLimit
        : DEFAULT_LIST_LIMIT,
      hardCap,
    ),
  );
  const offset = Math.max(0, Number(options.params.get("offset") ?? 0) || 0);
  const cursorParam = options.params.get("cursor");
  const direction = options.direction ?? "desc";

  const activeFilters = (options.equalityFilters ?? []).filter(
    (filter) => filter.value,
  );
  // Firestore rejeita orderBy no mesmo campo de um filtro de igualdade — e a
  // ordenação seria irrelevante, já que todos os resultados têm o mesmo valor.
  const orderByIsFiltered = activeFilters.some(
    (filter) => filter.field === options.orderByField,
  );

  const searchTerm = (options.params.get("search") ?? "").trim();
  // Busca por prefixo no servidor: sem isso, `search` só encontra o que já
  // está na página baixada — digitar um código antigo devolvia zero linhas.
  // A faixa exige que a primeira ordenação seja o próprio campo do range.
  const prefixField =
    searchTerm && options.prefixSearchField && !orderByIsFiltered
      ? options.prefixSearchField
      : undefined;
  const effectiveOrderField = prefixField ?? options.orderByField;
  const effectiveDirection: "asc" | "desc" = prefixField ? "asc" : direction;

  const constraints: QueryConstraint[] = [];
  for (const filter of activeFilters) {
    constraints.push(where(filter.field, "==", filter.value));
  }
  if (prefixField) {
    constraints.push(where(prefixField, ">=", searchTerm));
    constraints.push(where(prefixField, "<", prefixRangeEnd(searchTerm)));
    constraints.push(orderBy(prefixField, "asc"));
  } else if (!orderByIsFiltered) {
    constraints.push(orderBy(options.orderByField, direction));
  }
  // Desempate estável: sem ele, startAfter pula todas as linhas que
  // compartilham o valor de ordenação na fronteira da página.
  constraints.push(orderBy(documentId(), effectiveDirection));

  // Offset best-effort for shallow pages only (avoids full-collection scan).
  const fetchCount =
    !cursorParam && offset > 0
      ? Math.min(offset + pageSize + 1, hardCap + 1)
      : pageSize + 1;

  if (cursorParam) {
    const decoded = decodeCursor(cursorParam);
    if (decoded?.snapshot) {
      constraints.push(startAfter(decoded.snapshot));
    } else if (decoded) {
      constraints.push(
        orderByIsFiltered
          ? startAfter(decoded.id)
          : startAfter(decoded.orderValue ?? null, decoded.id),
      );
    }
  }

  constraints.push(fsLimit(fetchCount));

  let snapshot;
  try {
    snapshot = await getDocs(
      query(collection(firestore, name), ...constraints),
    );
  } catch (error) {
    // Uma lista parcial de caixas faria o espaço livre parecer maior.
    if (options.requireIndexedRead || firestoreSemConexao(error)) throw error;
    console.warn(
      `[readPaged] query failed for ${name}, falling back to capped scan.`,
      error,
    );
    const rows = await readLimited(name, hardCap, options.orderByField, direction);
    // O fallback precisa reaplicar os filtros que a query teria feito no
    // servidor; sem isso a lista volta sem filtro nenhum e parece dado errado.
    return filterAndPageExtended(rows, options.params, pageSize, offset, {
      equalityFilters: activeFilters,
      searchFields: options.searchFields,
    });
  }

  let docs = snapshot.docs;
  if (!cursorParam && offset > 0) {
    docs = docs.slice(offset);
  }

  const hasMore = docs.length > pageSize;
  const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
  let items = pageDocs.map(normalizeDoc);

  // Com prefixo no servidor a página já vem filtrada; reaplicar em memória
  // sobre os demais campos só descartaria linhas válidas.
  if (searchTerm && !prefixField && options.searchFields?.length) {
    items = items.filter((row) =>
      options.searchFields!.some((field) => includes(row[field], searchTerm)),
    );
  }

  const from = options.params.get("date_from");
  const to = options.params.get("date_to");
  if (from) {
    items = items.filter((row) => toIso(row.data ?? row.data_solic) >= from);
  }
  if (to) {
    items = items.filter((row) => toIso(row.data ?? row.data_solic) <= to);
  }

  const lastDoc = pageDocs[pageDocs.length - 1];
  const nextCursor =
    hasMore && lastDoc ? encodeCursor(lastDoc, effectiveOrderField) : undefined;

  // Total real na primeira página (getCountFromServer é agregação indexada,
  // não baixa documentos). Só vale quando nada é filtrado em memória depois:
  // senão o contador reportaria a coleção inteira sob uma lista já reduzida.
  const narrowedInMemory =
    Boolean(from) ||
    Boolean(to) ||
    (Boolean(searchTerm) && !prefixField) ||
    (options.inMemoryFilterFields ?? []).some((field) =>
      Boolean(options.params.get(field)),
    );
  let total = offset + items.length + (hasMore ? 1 : 0);
  try {
    if (!options.skipTotalCount && offset === 0 && !cursorParam && !narrowedInMemory) {
      const countConstraints: QueryConstraint[] = activeFilters.map((filter) =>
        where(filter.field, "==", filter.value),
      );
      if (prefixField) {
        countConstraints.push(where(prefixField, ">=", searchTerm));
        countConstraints.push(where(prefixField, "<", prefixRangeEnd(searchTerm)));
      }
      const countSnap = await getCountFromServer(
        query(collection(firestore, name), ...countConstraints),
      );
      total = countSnap.data().count;
    }
  } catch {
    // keep estimate
  }

  return {
    items,
    total,
    has_more: hasMore,
    next_cursor: nextCursor,
  };
}

function filterAndPageExtended(
  rows: AnyRecord[],
  params: URLSearchParams,
  pageSize: number,
  offset: number,
  applied?: {
    equalityFilters?: Array<{ field: string; value: string }>;
    searchFields?: string[];
  },
): {
  items: AnyRecord[];
  total: number;
  has_more: boolean;
  next_cursor?: string;
} {
  // Igualdade exata para os campos que a query faria no servidor.
  let source = rows;
  for (const filter of applied?.equalityFilters ?? []) {
    source = source.filter(
      (row) => String(row[filter.field] ?? "") === filter.value,
    );
  }
  // filterAndPage já aplica offset/limit vindos de params — cortar de novo
  // aqui pularia offset duas vezes e devolveria página vazia.
  const paged = filterAndPage(source, params, [], applied?.searchFields ?? []);
  const sliced = pageWindow(paged.items, 0, pageSize);
  return {
    items: sliced,
    total: paged.total,
    has_more: offset + sliced.length < paged.total,
  };
}

type WhereEqualOptions = {
  maxDocs?: number;
  orderByField?: string;
  direction?: "asc" | "desc";
  /**
   * Igualdades extras que a REGRA do Firestore exige. Não é filtro cosmético:
   * uma consulta de lista só é aceita se conseguir provar que todo resultado
   * satisfaz a regra de leitura — sem repetir a condição aqui, o Firestore
   * nega a consulta inteira com permission-denied.
   */
  extraEquals?: Array<{ field: string; value: string | number | boolean }>;
};

async function readWhereEqual(
  name: string,
  field: string,
  value: string | number | boolean,
  options: WhereEqualOptions = {},
): Promise<AnyRecord[]> {
  if (!firestore) return [];
  const constraints: QueryConstraint[] = [where(field, "==", value)];
  for (const extra of options.extraEquals ?? []) {
    constraints.push(where(extra.field, "==", extra.value));
  }
  if (options.orderByField) {
    constraints.push(orderBy(options.orderByField, options.direction ?? "desc"));
  }
  constraints.push(
    fsLimit(
      Math.max(1, Math.min(options.maxDocs ?? PORTAL_READ_CAP, CATALOG_READ_CAP)),
    ),
  );
  const snapshot = await getDocs(
    query(collection(firestore, name), ...constraints),
  );
  return snapshot.docs.map(normalizeDoc);
}

async function readOptionalWhereEqual(
  name: string,
  field: string,
  value: string | number | boolean,
  options: WhereEqualOptions = {},
): Promise<AnyRecord[]> {
  try {
    return await readWhereEqual(name, field, value, options);
  } catch (error) {
    console.warn(`[portal] ${name} não pôde ser carregado.`, error);
    // orderBy exige índice composto; sem ele, cai para a leitura só com
    // igualdade e limite (ainda limitada, nunca coleção inteira).
    // extraEquals é preservado: sem ele a regra nega a consulta de novo.
    if (options.orderByField) {
      try {
        return await readWhereEqual(name, field, value, {
          maxDocs: options.maxDocs,
          extraEquals: options.extraEquals,
        });
      } catch {
        return [];
      }
    }
    return [];
  }
}

function includes(value: unknown, needle: string): boolean {
  return String(value ?? "")
    .toLowerCase()
    .includes(needle.toLowerCase());
}

function filterAndPage(
  rows: AnyRecord[],
  params: URLSearchParams,
  filters: string[],
  searchFields: string[],
): { items: AnyRecord[]; total: number } {
  let result = [...rows];

  for (const field of filters) {
    const value = params.get(field);
    if (value) result = result.filter((row) => includes(row[field], value));
  }

  const search = params.get("search");
  if (search) {
    result = result.filter((row) =>
      searchFields.some((field) => includes(row[field], search)),
    );
  }

  const from = params.get("date_from");
  const to = params.get("date_to");
  if (from)
    result = result.filter((row) => toIso(row.data ?? row.data_solic) >= from);
  if (to)
    result = result.filter((row) => toIso(row.data ?? row.data_solic) <= to);

  const total = result.length;
  const offset = Number(params.get("offset") ?? 0);
  const limit = Number(params.get("limit") ?? total);
  return { items: result.slice(offset, offset + limit), total };
}

async function readItem(name: string, id: string) {
  if (!firestore) throw new Error("Firestore não configurado.");
  const snapshot = await getDoc(doc(firestore, name, id));
  if (!snapshot.exists()) throw new RouteError("Registro não encontrado.", 404);
  return normalizeDoc(snapshot);
}



function categoryStats(products: AnyRecord[]) {
  const byCategory = new Map<
    string,
    { categoria: string; total_pecas: number; custo_total: number }
  >();
  for (const product of products) {
    const categoria = product.categoria || "Sem categoria";
    const current = byCategory.get(categoria) ?? {
      categoria,
      total_pecas: 0,
      custo_total: 0,
    };
    current.total_pecas += Number(product.estoque_btg ?? 0);
    current.custo_total += Number(product.custo_total ?? 0);
    byCategory.set(categoria, current);
  }
  return [...byCategory.values()];
}

async function getDashboard() {
  const [aggregate, productCount, skuCount, orderCount, recentMovements] =
    await Promise.all([
      readOpsAggregate("dashboard"),
      readCollectionCount(collectionNames.products),
      readCollectionCount(collectionNames.skus),
      readCollectionCount(collectionNames.orders),
      readLimited(collectionNames.movements, 10, "data", "desc"),
    ]);

  const totalPecas = Number(
    aggregate?.total_pecas ?? aggregate?.totalPecas ?? 0,
  );
  const custoTotal = Number(
    aggregate?.custo_total ?? aggregate?.custoTotal ?? 0,
  );
  const byCategory = Array.isArray(aggregate?.by_category)
    ? aggregate.by_category
    : [];
  const orderStatusCounts = Array.isArray(aggregate?.order_status_counts)
    ? aggregate.order_status_counts
    : [];

  return {
    total_produtos: Number(aggregate?.total_produtos ?? productCount),
    total_skus: Number(aggregate?.total_skus ?? skuCount),
    total_pecas: totalPecas,
    custo_total: custoTotal,
    ad_valorem: custoTotal * 0.005,
    recent_movements: recentMovements,
    by_category: byCategory,
    order_status_counts: orderStatusCounts.length
      ? orderStatusCounts
      : [{ status: "TOTAL", count: orderCount }],
  };
}

/**
 * Os dias parado do cliente (docs/plataforma/fase-5-memoria.md, parte 5.4c):
 * o item que a rotina do núcleo grava em `ai_stock_age`. Só o filtro do
 * cliente, sem ordenação: a tela junta pelo SKU.
 */
async function getStockAge(customerCode: string) {
  if (!firestore || !customerCode) return { items: [] };
  const snapshot = await getDocs(query(collection(firestore, "ai_stock_age"), where("customer_code", "==", customerCode)));
  return { items: snapshot.docs.map(normalizeDoc) };
}

/**
 * O alerta do item parado para aprovar (parte 5.4e): as propostas abertas de
 * todos os clientes em `ai_stock_alerts`. As regras só abrem à coordenação.
 */
async function getStockAlerts() {
  if (!firestore) return { items: [] };
  const snapshot = await getDocs(query(collection(firestore, "ai_stock_alerts"), where("status", "==", "proposta")));
  return { items: snapshot.docs.map(normalizeDoc) };
}

async function getWarehouseMap() {
  const skus = await readLimited(collectionNames.skus, CATALOG_READ_CAP);
  const ruas = new Map<string, AnyRecord>();

  for (const sku of skus) {
    const rua = sku.rua || "Sem rua";
    const prateleira = sku.prateleira || "Sem prateleira";
    const caixa = sku.caixa || "Sem caixa";

    if (!ruas.has(rua)) {
      ruas.set(rua, {
        rua,
        total_pecas: 0,
        total_skus: 0,
        total_caixas: 0,
        prateleiras: [],
      });
    }

    const ruaData = ruas.get(rua)!;
    ruaData.total_pecas += Number(sku.estoque_atual ?? 0);
    ruaData.total_skus += 1;

    let shelf = ruaData.prateleiras.find(
      (item: AnyRecord) => item.prateleira === prateleira,
    );
    if (!shelf) {
      shelf = { prateleira, caixas: [] };
      ruaData.prateleiras.push(shelf);
    }

    let box = shelf.caixas.find((item: AnyRecord) => item.caixa === caixa);
    if (!box) {
      box = { caixa, skus: [] };
      shelf.caixas.push(box);
      ruaData.total_caixas += 1;
    }
    box.skus.push(sku);
  }

  return [...ruas.values()];
}

async function getCurrentProfile() {
  const user = firebaseAuth?.currentUser;
  if (!user || !firestore) {
    throw new RouteError("Faça login para continuar.", 401);
  }

  const snapshot = await getDoc(
    doc(firestore, collectionNames.users, user.uid),
  );
  if (!snapshot.exists()) {
    throw new RouteError("Usuário sem perfil ativo.", 403);
  }

  const profile = snapshot.data() as AnyRecord;
  const role = String(profile.role ?? "");
  if (!isPapel(role)) {
    throw new RouteError("Perfil sem papel válido.", 403);
  }
  // Como nas Functions (wmsAccessProblem): estas rotas são do WMS e o papel
  // da plataforma que o WMS não atende fica de fora.
  if (!(PAPEIS_DO_WMS as readonly string[]).includes(role)) {
    throw new RouteError("Seu perfil ainda não tem acesso a esta ação.", 403);
  }

  return {
    uid: user.uid,
    email: user.email,
    name: profile.nome ?? user.displayName ?? user.email ?? "Usuário",
    role,
    customer_code:
      profile.customer_code ??
      (profile.role === "cliente" ? DEFAULT_CUSTOMER.code : "Dutelog"),
  };
}

function matchesCustomer(row: AnyRecord, customerCode: string) {
  const rowCustomer = String(row.customer_code ?? "").trim();
  if (!rowCustomer) return customerCode === DEFAULT_CUSTOMER.code;
  return rowCustomer === customerCode;
}

function progressForOrder(order: AnyRecord) {
  const requested = Number(order.qtd_solic ?? order.requested_qty ?? 0);
  const picked = Number(order.qtd_sep ?? order.picked_qty ?? 0);
  return requested > 0
    ? Math.min(100, Math.round((picked / requested) * 100))
    : 0;
}

/**
 * Perfil de operação do cliente logado: a projeção `client_profiles` que as
 * Functions gravam junto com o cadastro. Sem registro (cadastro anterior ao
 * campo), `profile` vem null e o app usa o modelo padrão (lib/operations).
 */
async function getClientProfile() {
  const profile = await getCurrentProfile();
  const customerCode = String(profile.customer_code || DEFAULT_CUSTOMER.code);
  const rows = await readOptionalWhereEqual(
    collectionNames.clientProfiles,
    "customer_code",
    customerCode,
    { maxDocs: 1 },
  );
  return { customer_code: customerCode, profile: rows[0] ?? null };
}

/**
 * As quantidades do item do Estoque do portal (partes 7 e 7d). O cliente lê
 * a projeção (client_inventory), que já traz o disponível só da prateleira e
 * o em recebimento. A prévia interna lê os saldos por local (stock_balances):
 * a área de passagem vai à parte, pela mesma regra da projeção.
 */
export function quantidadesDoPortal(item: AnyRecord, options: { saldoPorLocal: boolean }) {
  const onHand = Number(item.qty_on_hand ?? 0);
  const reserved = Number(item.qty_reserved ?? 0);
  const livre = options.saldoPorLocal
    ? livreParaOCliente([{ location_id: item.location_id, qty_on_hand: onHand, qty_reserved: reserved }])
    : null;
  return {
    pieces: onHand,
    qty_on_hand: onHand,
    qty_available: livre ? livre.qty_available : Number(item.qty_available ?? item.qty_on_hand ?? 0),
    qty_reserved: reserved,
    qty_receiving: livre ? livre.qty_receiving : Number(item.qty_receiving ?? 0),
  };
}

async function readPortalStockData(stockId?: string): Promise<{
  inventory: AnyRecord[]; orders: AnyRecord[]; requests: AnyRecord[]; documents: AnyRecord[];
}> {
  const response = await callFunctionsApi("/api/client/stock-data", "POST", {
    body: JSON.stringify(stockId ? { stock_id: stockId } : {}),
  });
  if (!response) throw new RouteError("Consulta de estoque indisponível.", 503);
  const data = await response.json();
  if (!response.ok) throw new RouteError(data.message || "Não foi possível consultar os estoques liberados.", response.status);
  return data;
}

async function getClientOverview(stockId?: string) {
  const profile = await getCurrentProfile();
  const customerCode = String(profile.customer_code || DEFAULT_CUSTOMER.code);
  const isClient = profile.role === "cliente";
  // O cliente lê só as projeções dos módulos contratados (parte 2.7): os
  // módulos vêm da mesma projeção client_profiles que monta o menu dele.
  const leituras = isClient
    ? leiturasDoPortal(
        modulosContratados(
          (await readOptionalWhereEqual(collectionNames.clientProfiles, "customer_code", customerCode, { maxDocs: 1 }))[0]?.modules,
        ),
      )
    : null;
  const stockData = leituras?.estoque ? readPortalStockData(stockId) : null;
  const nada = () => Promise.resolve([] as AnyRecord[]);
  const [
    products,
    skus,
    savedBalances,
    ordersByCustomer,
    legacyOrders,
    requests,
    periods,
    inbox,
    documents,
  ] = (await Promise.all(
    isClient
      ? [
          Promise.resolve([]),
          Promise.resolve([]),
          stockData?.then(data => data.inventory) ?? nada(),
          stockData?.then(data => data.orders) ?? nada(),
          nada(),
          stockData?.then(data => data.requests) ?? nada(),
          leituras?.faturas && firestore
            ? getDocs(query(
                collection(firestore, collectionNames.clientInvoices),
                escopoDasFaturasPublicadas(customerCode),
                orderBy("competencia", "desc"),
                fsLimit(PORTAL_READ_CAP),
              )).then((snapshot) => snapshot.docs.map(normalizeDoc))
            : nada(),
          Promise.resolve([]),
          stockData?.then(data => data.documents) ?? nada(),
        ]
      : [
          readLimited(collectionNames.products, CATALOG_READ_CAP),
          readLimited(collectionNames.skus, CATALOG_READ_CAP),
          readLimited(collectionNames.stockBalances, CATALOG_READ_CAP),
          readLimited(collectionNames.orders, OPS_TASK_READ_CAP, "data_solic", "desc"),
          Promise.resolve([]),
          readLimited(collectionNames.customerRequests, OPS_TASK_READ_CAP, "created_at", "desc"),
          // Tolerante: papéis internos sem canReadBilling (coordenador) não
          // derrubam a prévia do portal por causa do sinal de faturamento.
          readLimited(collectionNames.periods, 120, "competencia", "desc").catch(
            () => [] as AnyRecord[],
          ),
          readLimited(collectionNames.agentInbox, 100, "created_at", "desc"),
          readLimited(collectionNames.documents, OPS_TASK_READ_CAP, "created_at", "desc"),
        ],
  )) as AnyRecord[][];
  const orders = [
    ...ordersByCustomer,
    ...legacyOrders.filter(
      (legacyOrder) =>
        !ordersByCustomer.some(
          (order) => String(order.id) === String(legacyOrder.id),
        ),
    ),
  ];

  const balancesSource: AnyRecord[] = savedBalances.length
    ? savedBalances
    : buildDerivedStockBalances(skus);
  const inStock = (row: AnyRecord) => !stockId || (row.stock_id || "store") === stockId;
  const balances: AnyRecord[] = balancesSource.filter(item => matchesCustomer(item, customerCode) && inStock(item));
  const customerOrders = orders.filter((order) => {
    if (!inStock(order)) return false;
    if (order.customer_code) return matchesCustomer(order, customerCode);
    return String(order.cod_cliente ?? DEFAULT_CUSTOMER.code) === customerCode;
  });
  const customerRequests = requests.filter((request) =>
    matchesCustomer(request, customerCode) && inStock(request),
  );
  const customerAlerts = inbox.filter((item) =>
    matchesCustomer(item, customerCode),
  );
  // Defesa em profundidade: a regra já barra a leitura de arquivados, mas a
  // tela não deve renderizar projeção obsoleta se algo escapar.
  const customerDocuments = documents.filter(
    (item) =>
      matchesCustomer(item, customerCode) && item.customer_visible !== false,
  );

  const totalPieces = balances.reduce<number>(
    (sum, item) => sum + Number(item.qty_on_hand ?? item.estoque_atual ?? 0),
    0,
  );
  const showMerchandise = canSeeMerchandiseValue(String(profile.role));
  // O valor da mercadoria é do estoque: sem armazenagem no contrato, nada a ler.
  const priceIndex = !isClient && showMerchandise
    ? await readCatalogPriceIndex(customerCode)
    : new Map<string, CatalogPricePoint>();
  const lineValue = (item: AnyRecord) => {
    const qty = Number(item.qty_on_hand ?? item.estoque_atual ?? 0);
    if (!showMerchandise) return 0;
    const point = pricePoint(
      priceIndex,
      item.sku_code,
      item.client_item_code ?? item.cod_cliente,
      customerCode, item.stock_id,
    );
    // A conta da fatura (merchandiseValue, nas Functions): o saldo vezes o
    // preço unitário; o total gravado só para o SKU sem preço unitário.
    if (point?.unit !== undefined && point.unit > 0) return qty * point.unit;
    if (point?.total !== undefined) return point.total;
    return Number(item.total_cost ?? Number(item.unit_cost ?? 0) * qty);
  };
  const inventoryValueFromBalances = balances.reduce<number>(
    (sum, item) => sum + lineValue(item),
    0,
  );
  const inventoryValue =
    inventoryValueFromBalances ||
    (isClient || stockId ? 0 : products.reduce<number>(
      (sum, product) => sum + Number(product.custo_total ?? 0),
      0,
    ));
  const byCategory = new Map<string, AnyRecord>();
  for (const balance of balances) {
    const category = String(balance.category ?? "Sem categoria");
    const current = byCategory.get(category) ?? {
      category,
      qty_on_hand: 0,
      total_cost: 0,
      sku_count: 0,
    };
    current.qty_on_hand += Number(balance.qty_on_hand ?? 0);
    current.total_cost += lineValue(balance);
    current.sku_count += 1;
    byCategory.set(category, current);
  }
  const stockByCategory = [...byCategory.values()].sort(
    (a, b) => Number(b.qty_on_hand) - Number(a.qty_on_hand),
  );
  const stockItems = [...balances]
    .sort((a, b) => Number(b.total_cost ?? 0) - Number(a.total_cost ?? 0))
    .map((item) => ({
      id: item.id,
      stock_id: item.stock_id ?? "store",
      sku: item.sku_code,
      sku_code: item.sku_code,
      cod_sku: item.sku_code,
      client_item_code: item.client_item_code,
      name: item.product_name,
      product_name: item.product_name,
      produto: item.product_name,
      category: item.category,
      categoria: item.category,
      ...quantidadesDoPortal(item, { saldoPorLocal: !isClient }),
      total_value: showMerchandise ? lineValue(item) : undefined,
      total_cost: showMerchandise ? lineValue(item) : undefined,
      unit_cost: showMerchandise
        ? (unitFromPriceIndex(
            priceIndex,
            item.sku_code,
            item.client_item_code ?? item.cod_cliente,
            customerCode, item.stock_id,
          ) ?? Number(item.unit_cost ?? 0))
        : undefined,
      // Fotos tiradas pelo operador na entrada/contagem — a projeção já as
      // carrega; sem repassá-las o portal só conseguia mostrar placeholder.
      primary_photo_url: item.primary_photo_url ?? item.photo_urls?.[0] ?? null,
      photo_urls: Array.isArray(item.photo_urls) ? item.photo_urls : [],
      // Mínimo da ficha e arquivamento pela BTG (domain/client-inventory.ts).
      estoque_minimo:
        typeof item.estoque_minimo === "number" ? item.estoque_minimo : undefined,
      client_archived: item.client_archived === true,
    }));
  const topItems = stockItems.slice(0, 8);

  const openOrders = customerOrders.filter((order) =>
    OPEN_ORDER_STATUSES.has(String(order.status ?? "").toUpperCase()),
  );
  const currentPeriod = new Date().toISOString().slice(0, 7);
  const currentInvoice = periods.find(
    (period) => period.competencia === currentPeriod,
  );
  const openInvoices = periods.filter((period) =>
    ["aberto", "emitido"].includes(String(period.status ?? "").toLowerCase()),
  );
  const recentOrders = sortByDateDesc(customerOrders, "data_solic")
    .slice(0, 8)
    .map((order) => ({
      id: order.id,
      order_number: order.num_pedido ?? order.order_number ?? order.id,
      num_pedido: order.num_pedido ?? order.order_number ?? order.id,
      status: order.status ?? "PENDENTE",
      product_name: order.produto ?? order.product_name ?? "",
      produto: order.produto ?? order.product_name ?? "",
      requested_qty: Number(
        order.qtd_solic ?? order.requested_qty ?? order.quantity_total ?? 0,
      ),
      qtd_solic: Number(
        order.qtd_solic ?? order.requested_qty ?? order.quantity_total ?? 0,
      ),
      picked_qty: Number(order.qtd_sep ?? order.picked_qty ?? 0),
      qtd_sep: Number(order.qtd_sep ?? order.picked_qty ?? 0),
      progress: progressForOrder(order),
      canal: order.canal ?? order.channel ?? "",
      requested_at: toIso(
        order.requested_at ?? order.data_solic ?? order.created_at,
      ),
      data_solic: toIso(
        order.requested_at ?? order.data_solic ?? order.created_at,
      ),
      status_label: order.status_label,
      destination: order.destination,
      timeline: Array.isArray(order.timeline) ? order.timeline : [],
    }));
  // O Início do portal separa pedidos de avisos de chegada; com só 8, uma
  // semana de avisos escondia os pedidos em andamento.
  const recentRequests = sortByDateDesc(customerRequests, "created_at").slice(
    0,
    30,
  );
  const invoiceItems = sortByDateDesc(periods, "competencia").slice(0, 6);
  const alertItems = sortByDateDesc(customerAlerts, "created_at").slice(0, 6);

  let outboundBlocked = false;
  if (firestore && (!stockId || stockId === "store")) {
    try {
      const portalStatus = await getDoc(doc(firestore, collectionNames.clientPortalStatus, customerCode));
      outboundBlocked = portalStatus.exists() && portalStatus.data()?.outbound_blocked === true;
    } catch (error) {
      if (firestoreSemConexao(error)) throw error;
      outboundBlocked = false;
    }
  }

  return {
    updated_at: new Date().toISOString(),
    customer: {
      code: customerCode,
      name: customerCode,
      role: profile.role,
    },
    inventory: {
      outbound_blocked: outboundBlocked,
      total_skus: balances.length || skus.length,
      total_pieces: totalPieces,
      available_pieces: balances.reduce<number>(
        (sum, item) =>
          sum + Number(item.qty_available ?? item.qty_on_hand ?? 0),
        0,
      ),
      reserved_pieces: balances.reduce<number>(
        (sum, item) => sum + Number(item.qty_reserved ?? 0),
        0,
      ),
      low_stock_count: balances.filter(
        (item) => Number(item.qty_available ?? item.qty_on_hand ?? 0) <= 0,
      ).length,
      inventory_value: inventoryValue,
      total_value: inventoryValue,
      by_category: stockByCategory.map((item) => ({
        category: item.category,
        total_pieces: item.qty_on_hand,
        total_value: item.total_cost,
        sku_count: item.sku_count,
      })),
      items: stockItems,
      top_items: topItems,
    },
    billing: {
      current_total: Number(currentInvoice?.total ?? 0),
      open_total: openInvoices.reduce(
        (sum, period) => sum + Number(period.total ?? 0),
        0,
      ),
      overdue_total: 0,
      open_count: openInvoices.length,
      due_soon_count: 0,
      recent: invoiceItems,
    },
    orders: {
      open: openOrders.length,
      pending: customerOrders.filter(
        (order) => String(order.status ?? "").toUpperCase() === "PENDENTE",
      ).length,
      in_progress: customerOrders.filter(
        (order) => String(order.status ?? "").toUpperCase() === "SEPARACAO",
      ).length,
      shipped: customerOrders.filter((order) =>
        ["FATURADO", "ENTREGUE"].includes(
          String(order.status ?? "").toUpperCase(),
        ),
      ).length,
      recent: recentOrders,
    },
    requests: {
      open: customerRequests.filter((request) => request.status !== "closed")
        .length,
      pending: customerRequests.filter((request) =>
        ["open", "pending", "submitted"].includes(
          String(request.status ?? "").toLowerCase(),
        ),
      ).length,
      recent: recentRequests,
    },
    metrics: {
      total_products:
        products.length ||
        new Set(balances.map((item) => item.client_item_code).filter(Boolean))
          .size,
      total_skus: balances.length || skus.length,
      total_pieces: totalPieces,
      inventory_value: inventoryValue,
      open_orders: openOrders.length,
      open_requests: customerRequests.filter(
        (request) => request.status !== "closed",
      ).length,
      open_alerts: customerAlerts.filter((item) => item.status !== "resolved")
        .length,
      documents: customerDocuments.length,
      current_invoice_total: Number(currentInvoice?.total ?? 0),
    },
    stock_by_category: stockByCategory,
    recent_orders: recentOrders,
    recent_requests: recentRequests,
    // Pedidos precisa do acompanhamento completo (etapas, transportadora) e
    // do histórico inteiro; recent_* acima é o recorte do Início.
    order_tracking: customerOrders,
    invoice_history: periods,
    request_history: sortByDateDesc(customerRequests, "created_at"),
    // Documentos publicados para a BTG (client_documents); antes só a
    // contagem chegava ao portal e a tela ficava sempre vazia.
    document_history: sortByDateDesc(customerDocuments, "created_at"),
    invoices: invoiceItems,
    agent_alerts: alertItems,
    alerts: alertItems,
  };
}

function defaultAgentConversationId(
  profile: Awaited<ReturnType<typeof getCurrentProfile>>,
) {
  return safeDocId(`chat_${profile.customer_code}_${profile.uid}`);
}

async function getAgentDuteChat(conversationId?: string) {
  const profile = await getCurrentProfile();
  const customerCode = String(profile.customer_code || DEFAULT_CUSTOMER.code);
  const id = conversationId
    ? safeDocId(conversationId)
    : defaultAgentConversationId(profile);
  if (!firestore)
    return {
      conversation: { id, customer_code: customerCode, status: "active" },
      messages: [],
    };
  // Histórico limitado às mensagens mais recentes: uma conversa cresce sem
  // limite e a tela só mostra o fim dela.
  const messagesRef = collection(firestore, collectionNames.agentMessages);
  const scopeConstraints: QueryConstraint[] = [
    where("conversation_id", "==", id),
    where("customer_code", "==", customerCode),
    where("user_id", "==", profile.uid),
  ];
  let messageSnapshot;
  try {
    messageSnapshot = await getDocs(
      query(
        messagesRef,
        ...scopeConstraints,
        orderBy("created_at_iso", "desc"),
        fsLimit(CHAT_HISTORY_CAP),
      ),
    );
  } catch (error) {
    if (firestoreSemConexao(error)) throw error;
    console.warn(
      "[agent-dute] histórico sem índice composto; reduzindo o escopo mas mantendo a ordem.",
      error,
    );
    // Manter o orderBy é essencial: sem ele o Firestore devolve os 100
    // menores por __name__, e como os ids têm prefixo por papel
    // (msg_agent_* < msg_user_*) o usuário perderia as próprias mensagens.
    // customer_code é redundante aqui — user_id já isola o dono.
    messageSnapshot = await getDocs(
      query(
        messagesRef,
        where("conversation_id", "==", id),
        where("user_id", "==", profile.uid),
        orderBy("created_at_iso", "desc"),
        fsLimit(CHAT_HISTORY_CAP),
      ),
    );
  }
  const messages = messageSnapshot.docs
    .map(normalizeDoc)
    .sort((left, right) =>
      String(left.created_at_iso ?? "").localeCompare(
        String(right.created_at_iso ?? ""),
      ),
    )
    .map((message) => ({
      id: String(message.id ?? message._docId),
      role: message.role === "assistant" ? "assistant" : "user",
      content: String(message.content ?? ""),
      created_at: String(message.created_at_iso ?? toIso(message.created_at)),
      source: String(message.source ?? ""),
      tools_used: Array.isArray(message.tools_used)
        ? message.tools_used.map(String)
        : [],
      draft: message.draft,
      draft_sent: message.draft_sent,
      attachments: Array.isArray(message.attachments)
        ? (message.attachments as Array<Record<string, unknown>>).map((file) => ({
            file_name: String(file.file_name ?? "anexo"),
            storage_path: String(file.storage_path ?? ""),
          }))
        : undefined,
    }));

  return {
    conversation: {
      id,
      customer_code: customerCode,
      status: "active",
    },
    messages,
  };
}

const CONVERSATION_LIST_CAP = 60;

/** Conversas da pessoa com o Agent Dute, da mais recente para a mais antiga. */
async function getAgentDuteConversations() {
  const profile = await getCurrentProfile();
  const customerCode = String(profile.customer_code || DEFAULT_CUSTOMER.code);
  if (!firestore) return { conversations: [] };
  const conversationsRef = collection(firestore, collectionNames.agentConversations);
  const scope = [
    where("user_id", "==", profile.uid),
    where("customer_code", "==", customerCode),
  ];
  let snapshot;
  try {
    snapshot = await getDocs(
      query(conversationsRef, ...scope, orderBy("last_message_at", "desc"), fsLimit(CONVERSATION_LIST_CAP)),
    );
  } catch (error) {
    if (firestoreSemConexao(error)) throw error;
    // Sem o índice composto (ainda não publicado), lê sem ordem e ordena aqui.
    console.warn("[agent-dute] lista de conversas sem índice composto.", error);
    snapshot = await getDocs(query(conversationsRef, ...scope, fsLimit(200)));
  }
  const conversations = snapshot.docs
    .map(normalizeDoc)
    .map((conversation) => ({
      id: String(conversation.id ?? conversation._docId),
      title: String(conversation.title ?? "").trim() || "Conversa",
      last_message_at: String(conversation.last_message_at ?? ""),
      ...(conversation.routine_id ? { routine_id: String(conversation.routine_id) } : {}),
    }))
    .filter((conversation) => conversation.last_message_at)
    .sort((left, right) => right.last_message_at.localeCompare(left.last_message_at))
    .slice(0, CONVERSATION_LIST_CAP);
  return { conversations };
}

/** A situação da tarefa na fila: a dela ou, sem ela, a padrão da fila. */
function laneStatus(laneId: OpsLaneId, task: AnyRecord): string {
  return String(task.status ?? OPS_LANE_DEFAULT_STATUS[laneId]);
}

/** Sugestão da declaração de volumes da NF. A contagem física é registrada na conferência. */
function caixasDeclaradasNaNota(notes: unknown): number | undefined {
  if (typeof notes !== "string") return undefined;
  const volumes = /^Volumes:\s*(\d+)\s+(?:caixas?|cxs?\.?)(?: · Transporte: [^·\n]+)?(?: · NF emitida em \d{2}\/\d{2}\/\d{4})?$/i.exec(notes.trim());
  if (!volumes) return undefined;
  const quantidade = Number(volumes[1]);
  return Number.isSafeInteger(quantidade) && quantidade > 0 ? quantidade : undefined;
}

function laneTask(input: {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  status: string;
  customer_code?: string;
  stock_id?: string;
  stock_name?: string;
  units?: number;
  priority?: string;
  source?: string;
  updated_at?: unknown;
  due_at?: unknown;
  location?: string;
  items?: AnyRecord[];
  timeline?: AnyRecord[];
  blocked_reason?: string;
  exception_count?: number;
  customer_request_id?: string;
  order_id?: string;
  inbound_id?: string;
  receipt_customer_code?: string;
  created_at?: unknown;
  /** A chegada por caixa (recebimento com caixas, parte 5): o modo e as caixas. */
  conference_mode?: string;
  receipt_number?: string;
  invoice_number?: string;
  supplier?: string;
  cancellation_reason?: string;
  cancellation_note?: string;
  cancellation_previous_status?: string;
  cancelled_at?: unknown;
  cancelled_by?: AnyRecord;
  duplicate_of_receipt_id?: string;
  duplicate_of_receipt_number?: string;
  box_count?: number;
  confirmed_box_count?: number;
  declared_box_count?: number;
  boxes_stored?: number;
  putaway_status?: string;
  boxes?: AnyRecord[];
  received_at?: unknown;
  /** A guarda da caixa: a caixa, a chegada e o conteúdo. */
  box_code?: string;
  box?: AnyRecord;
  receipt_id?: string;
  box_lines?: AnyRecord[];
  /** Quando a primeira linha do pedido foi separada (separação com caixas, parte 2). */
  separation_started_at?: unknown;
  stock_reservation_status?: string;
  /** O lacre do pedido e quantos volumes ele tem (separação com caixas, parte 4d). */
  seal_code?: unknown;
  package_count?: unknown;
}) {
  return {
    task_uid: `${input.type}:${input.id}`,
    id: input.id,
    type: input.type,
    title: input.title,
    subtitle: input.subtitle ?? "",
    status: input.status,
    customer_code: input.customer_code ?? DEFAULT_CUSTOMER.code,
    stock_id: input.stock_id,
    stock_name: input.stock_name,
    units: Number(input.units ?? 0),
    priority: input.priority ?? "normal",
    source: input.source ?? "firestore",
    updated_at: toIso(input.updated_at),
    due_at: toIso(input.due_at),
    location: input.location,
    items: input.items ?? [],
    timeline: input.timeline ?? [],
    blocked_reason: input.blocked_reason,
    exception_count: Number(input.exception_count ?? 0),
    customer_request_id: input.customer_request_id,
    order_id: input.order_id,
    inbound_id: input.inbound_id,
    receipt_customer_code: input.receipt_customer_code,
    created_at: input.created_at === undefined ? undefined : toIso(input.created_at) || undefined,
    conference_mode: input.conference_mode,
    receipt_number: input.receipt_number,
    invoice_number: input.invoice_number,
    supplier: input.supplier,
    cancellation_reason: input.cancellation_reason,
    cancellation_note: input.cancellation_note,
    cancellation_previous_status: input.cancellation_previous_status,
    cancelled_at: input.cancelled_at === undefined ? undefined : toIso(input.cancelled_at) || undefined,
    cancelled_by: input.cancelled_by,
    duplicate_of_receipt_id: input.duplicate_of_receipt_id,
    duplicate_of_receipt_number: input.duplicate_of_receipt_number,
    box_count: input.box_count,
    confirmed_box_count: input.confirmed_box_count,
    declared_box_count: input.declared_box_count,
    boxes_stored: input.boxes_stored,
    putaway_status: input.putaway_status,
    boxes: input.boxes,
    received_at: input.received_at === undefined ? undefined : toIso(input.received_at) || undefined,
    box_code: input.box_code,
    box: input.box,
    receipt_id: input.receipt_id,
    box_lines: input.box_lines,
    stock_reservation_status: input.stock_reservation_status,
    separation_started_at: input.separation_started_at === undefined ? undefined : toIso(input.separation_started_at) || undefined,
    seal_code: String(input.seal_code ?? "").trim() || undefined,
    package_count: Number(input.package_count ?? 0) || undefined,
  };
}

const OPEN_QUALITY_EXCEPTION_STATUSES = new Set(["open", "in_review"]);

/** Exceção em aberto, como o servidor lê na resolução: sem status é "open". */
export function isOpenQualityException(exception: { status?: unknown }): boolean {
  return OPEN_QUALITY_EXCEPTION_STATUSES.has(String(exception.status ?? "open"));
}

async function getWarehouseOps(view: "full" | "orders" | "receber" = "full") {
  const ordersOnly = view === "orders";
  const receivingOnly = view === "receber";
  const full = view === "full";
  const [
    skus, movements, orders, savedLocations, savedBalances, inboundReceipts, putawayTasks,
    qualityExceptions, pickTasks, packTasks, shipments, inbox,
  ] = await Promise.all([
    full ? readLimited(collectionNames.skus, CATALOG_READ_CAP) : [],
    full ? readLimited(collectionNames.movements, RECENT_MOVEMENTS_CAP, "data", "desc") : [],
    receivingOnly ? [] : readLimited(collectionNames.orders, OPS_TASK_READ_CAP, "data_solic", "desc"),
    full ? readLimited(collectionNames.locations, CATALOG_READ_CAP) : [],
    full ? readLimited(collectionNames.stockBalances, CATALOG_READ_CAP) : [],
    ordersOnly ? [] : readLimited(collectionNames.inboundReceipts, OPS_TASK_READ_CAP, "created_at", "desc"),
    ordersOnly ? [] : readLimited(collectionNames.putawayTasks, OPS_TASK_READ_CAP, "updated_at", "desc"),
    readLimited(collectionNames.qualityExceptions, OPS_TASK_READ_CAP, "created_at", "desc"),
    receivingOnly ? [] : readLimited(collectionNames.pickTasks, OPS_TASK_READ_CAP, "updated_at", "desc"),
    receivingOnly ? [] : readLimited(collectionNames.packTasks, OPS_TASK_READ_CAP, "updated_at", "desc"),
    receivingOnly ? [] : readLimited(collectionNames.shipments, OPS_TASK_READ_CAP, "updated_at", "desc"),
    // A ficha da chegada mostra o aviso desta caixa (alerts da resposta).
    readLimited(collectionNames.agentInbox, 100, "created_at", "desc"),
  ]);

  const locations: AnyRecord[] = savedLocations.length
    ? savedLocations
    : buildDerivedLocations(skus);
  const balances: AnyRecord[] = savedBalances.length
    ? savedBalances
    : buildDerivedStockBalances(skus);
  const derivedReceipts: AnyRecord[] = inboundReceipts.length
    ? inboundReceipts
    : buildDerivedInboundReceipts(movements);
  const legacyOrders = orders.filter((order) => order.source !== "furniture_shipment");
  const derivedPickTasks: AnyRecord[] = pickTasks.length
    ? pickTasks
    : buildDerivedPickTasks(legacyOrders);
  const derivedPackTasks: AnyRecord[] = packTasks.length
    ? packTasks
    : buildDerivedPackTasks(legacyOrders);
  const derivedShipments: AnyRecord[] = shipments.length
    ? shipments
    : legacyOrders
        .filter((order) =>
          ["FATURADO", "ENTREGUE"].includes(
            String(order.status ?? "").toUpperCase(),
          ),
        )
        .map((order) => ({
          id: `ship_${safeDocId(String(order.id ?? order.num_pedido))}`,
          customer_code: order.customer_code || DEFAULT_CUSTOMER.code,
          stock_id: order.stock_id,
          stock_name: order.stock_name,
          order_id: String(order.id),
          order_number: String(order.num_pedido ?? order.id),
          status:
            String(order.status ?? "").toUpperCase() === "ENTREGUE"
              ? "delivered"
              : "ready_to_dispatch",
          destination: order.destino ?? order.canal ?? "Destino a confirmar",
          total_units: Number(order.qtd_sep ?? order.qtd_solic ?? 0),
          source: "derived_from_orders",
        }));
  const derivedPutawayTasks: AnyRecord[] = putawayTasks;

  const isHistoricalMovementReceipt = (receipt: AnyRecord) =>
    String(receipt.source ?? "").toLowerCase() === "derived_from_movements";
  const isHistoricalLocationPutaway = (task: AnyRecord) =>
    String(task.source ?? "").toLowerCase() === "derived_from_locations";
  const laneRecords: Record<OpsLaneId, AnyRecord[]> = {
    receiving: derivedReceipts.filter((receipt) => !isHistoricalMovementReceipt(receipt)),
    putaway: derivedPutawayTasks.filter((task) => !isHistoricalLocationPutaway(task)),
    picking: derivedPickTasks,
    packing: derivedPackTasks,
    shipping: derivedShipments,
  };

  // Pedidos, Receber e o Início leem estas filas: toda tarefa aberta entra,
  // por mais antiga que seja. O pedido entra com todas as etapas ou não
  // entra (o que ainda não saiu e os encerrados mais recentes, pela última
  // etapa), para a linha do pedido entregue não ficar só com a separação e
  // aparecer em "Para separar". Das outras filas, as encerradas mais recentes.
  // A escolha sai das tarefas, antes das linhas: só as delas se leem.
  const isClosedTask = (laneId: OpsLaneId, task: AnyRecord) =>
    OPS_CLOSED_TASK_STATUSES.has(laneStatus(laneId, task));
  const orderLanes = new Set<OpsLaneId>(["picking", "packing", "shipping"]);
  const orderTasks = [...orderLanes].flatMap((laneId) =>
    laneRecords[laneId]
      .filter((task) => task.order_id)
      .map((task) => ({ laneId, task })),
  );
  const openOrderIds = new Set(
    orderTasks
      .filter(({ laneId, task }) => !isClosedTask(laneId, task))
      .map(({ task }) => String(task.order_id)),
  );
  const closedOrderUpdates = new Map<string, string>();
  for (const { task } of orderTasks) {
    const orderId = String(task.order_id);
    if (openOrderIds.has(orderId)) continue;
    const updatedAt = toIso(task.updated_at);
    const latest = closedOrderUpdates.get(orderId);
    if (latest === undefined || updatedAt > latest) closedOrderUpdates.set(orderId, updatedAt);
  }
  const queuedOrderIds = new Set([
    ...openOrderIds,
    ...[...closedOrderUpdates]
      .sort(([, left], [, right]) => right.localeCompare(left))
      .slice(0, OPS_CLOSED_TASKS_IN_QUEUE)
      .map(([orderId]) => orderId),
  ]);
  const queuedTasks = (laneId: OpsLaneId) => {
    let closed = 0;
    let cancelled = 0;
    const candidates = laneId === "receiving"
      ? [...laneRecords[laneId]].sort((left, right) =>
          toIso(right.cancelled_at ?? right.updated_at ?? right.created_at)
            .localeCompare(toIso(left.cancelled_at ?? left.updated_at ?? left.created_at)))
      : laneRecords[laneId];
    return candidates.filter((task) => {
      if (orderLanes.has(laneId) && task.order_id) return queuedOrderIds.has(String(task.order_id));
      if (!isClosedTask(laneId, task)) return true;
      // Cancelados têm histórico próprio: não disputam as 12 recebidas recentes.
      if (laneId === "receiving" && ["cancelled", "canceled"].includes(laneStatus(laneId, task))) {
        cancelled += 1;
        return cancelled <= OPS_CLOSED_TASKS_IN_QUEUE;
      }
      closed += 1;
      return closed <= OPS_CLOSED_TASKS_IN_QUEUE;
    });
  };
  const queued: Record<OpsLaneId, AnyRecord[]> = {
    receiving: queuedTasks("receiving"),
    putaway: queuedTasks("putaway"),
    picking: queuedTasks("picking"),
    packing: queuedTasks("packing"),
    shipping: queuedTasks("shipping"),
  };
  const queuedTaskUids = new Set(
    Object.entries(queued).flatMap(([laneId, tasks]) =>
      tasks.map((task) => `${laneId}:${String(task.id)}`),
    ),
  );

  // As linhas, os itens do pedido e as reservas das tarefas das filas, por
  // tarefa, pedido e chegada, inteiros. Lidos sem filtro, eram os 500
  // primeiros pelo id (de hash), não os dos pedidos em aberto, e a separação
  // do pedido novo chegava sem itens.
  const idsOf = (tasks: AnyRecord[]) => tasks.map((task) => String(task.id));
  const orderIdsOf = (tasks: AnyRecord[]) => tasks.map((task) => String(task.order_id ?? ""));
  // A chegada por caixa (parte 5): as caixas dela, pelo receipt_id que a caixa grava no topo; e a
  // caixa de cada guarda de caixa (parte 5f), pela chegada da guarda, que pode já ter saído da fila.
  const porCaixa = queued.receiving.filter((receipt) => String(receipt.conference_mode ?? "") === "per_box");
  const chegadasComCaixas = [
    ...new Set([
      ...idsOf(porCaixa),
      ...queued.putaway.filter((task) => task.box_code && task.receipt_id).map((task) => String(task.receipt_id)),
    ]),
  ];
  const [inboundItems, pickLines, orderItems, stockReservations, receiptBoxes] = await Promise.all([
    readWhereIn(collectionNames.inboundItems, "receipt_id", idsOf(queued.receiving)),
    receivingOnly ? [] : readWhereIn(collectionNames.pickLines, "pick_task_id", idsOf(queued.picking)),
    receivingOnly ? [] : readWhereIn(collectionNames.orderItems, "order_id", orderIdsOf([...queued.picking, ...queued.packing])),
    receivingOnly ? [] : readWhereIn(collectionNames.stockReservations, "order_id", orderIdsOf(queued.picking)),
    readWhereIn(collectionNames.warehouseBoxes, "receipt_id", chegadasComCaixas),
  ]);
  const inboundItemsByReceipt = groupByField(inboundItems, "receipt_id");
  const boxesByReceipt = groupByField(receiptBoxes, "receipt_id");
  const pickLinesByTask = groupByField(pickLines, "pick_task_id");
  const orderItemsByOrder = groupByField(orderItems, "order_id");
  const reservationsByOrder = groupByField(stockReservations, "order_id");

  // Só a exceção em aberto conta: resolver ou cancelar em Qualidade tira a
  // tarefa e o pedido de "com exceção", como o servidor baixa a contagem.
  const openExceptions = qualityExceptions.filter(isOpenQualityException);
  const exceptionCountFor = (...ids: Array<string | undefined>) => {
    const idSet = new Set(ids.filter(Boolean).map(String));
    if (!idSet.size) return 0;
    return openExceptions.filter((exception) =>
      [
        exception.id,
        exception.entity_id,
        exception.receipt_id,
        exception.pick_task_id,
        exception.order_id,
        exception.customer_request_id,
      ].some((value) => value != null && idSet.has(String(value))),
    ).length;
  };

  const timelineForTask = (
    task: AnyRecord,
    createdTitle: string,
  ): AnyRecord[] =>
    [
      task.created_at || task.received_at
        ? {
            id: `${task.id}_created`,
            title: createdTitle,
            status: "created",
            occurred_at: toIso(task.created_at ?? task.received_at),
          }
        : null,
      task.updated_at
        ? {
            id: `${task.id}_updated`,
            title: "Atualização operacional",
            status: task.status ?? "updated",
            occurred_at: toIso(task.updated_at),
          }
        : null,
    ].filter(Boolean) as AnyRecord[];

  const receivingItemsFor = (receipt: AnyRecord) =>
    (inboundItemsByReceipt.get(String(receipt.id)) ?? []).map((item) => ({
      id: item.id,
      sku: item.sku_code,
      sku_code: item.sku_code,
      client_item_code: item.client_item_code,
      size: item.size,
      color: item.color,
      name: item.product_name,
      product_name: item.product_name,
      quantity: Number(item.expected_qty ?? item.quantity ?? 0),
      expected_quantity: Number(item.expected_qty ?? item.quantity ?? 0),
      picked_quantity: Number(item.received_qty ?? 0),
      received_qty: Number(item.received_qty ?? 0),
      difference_qty: Number(item.difference_qty ?? 0),
      conference_status: item.conference_status,
      unit_cost: Number(item.unit_cost ?? 0),
      notes: item.notes,
      status: item.status,
      location: item.location_id,
      // A chegada por caixa (parte 5): o que está nas caixas e a falta marcada.
      line_number: item.line_number === undefined ? undefined : Number(item.line_number),
      photo_url: item.primary_photo_url || (Array.isArray(item.photo_urls) && item.photo_urls[0]) || item.photo_url || item.image_url || undefined,
      barcode: item.barcode ? String(item.barcode) : undefined,
      boxed_qty: item.boxed_qty === undefined ? undefined : Number(item.boxed_qty),
      box_codes: Array.isArray(item.box_codes) ? item.box_codes.map(String) : undefined,
      shortage: item.shortage && typeof item.shortage === "object" ? item.shortage : undefined,
    }));

  /** A caixa da chegada como a ficha a mostra (lib/wms/caixas-do-recebimento.ts). */
  const receiptBoxesFor = (receipt: AnyRecord) =>
    (boxesByReceipt.get(String(receipt.id)) ?? [])
      .map((box) => ({
        code: String(box.code ?? box.id),
        status: String(box.status ?? ""),
        location_id: String(box.location_id ?? ""),
        supplier_box_code: box.supplier_box_code == null ? undefined : String(box.supplier_box_code),
        arrival_expected_boxes: box.arrival_expected_boxes == null ? undefined : Number(box.arrival_expected_boxes),
        arrived_at: box.arrived_at ? toIso(box.arrived_at) : undefined,
        lines: Array.isArray(box.lines)
          ? (box.lines as AnyRecord[]).map((line) => ({
              inbound_item_id: String(line.inbound_item_id ?? ""),
              line_number: Number(line.line_number ?? 0),
              sku_code: String(line.sku_code ?? ""),
              client_item_code: String(line.client_item_code ?? ""),
              product_name: String(line.product_name ?? ""),
              size: line.size == null ? null : String(line.size),
              counted_qty: Number(line.counted_qty ?? 0),
            }))
          : [],
        unit_count: Number(box.status === "stored" ? box.unit_count ?? 0 : box.draft_unit_count ?? 0),
        length_m: box.length_m == null ? null : Number(box.length_m),
        width_m: box.width_m == null ? null : Number(box.width_m),
        height_m: box.height_m == null ? null : Number(box.height_m),
        gross_weight_kg: box.gross_weight_kg == null ? null : Number(box.gross_weight_kg),
        allow_tilt: box.allow_tilt === true,
        allow_stacking: box.allow_stacking === true,
        conference_revision: Number(box.conference_revision ?? 0),
        refused_positions: Array.isArray(box.refusals)
          ? (box.refusals as AnyRecord[]).map((refusal) => String(refusal.position ?? "").toUpperCase()).filter(Boolean)
          : [],
        // A etiqueta impressa, os carimbos e as recusas com o detalhe (parte 6).
        label_printed_at: box.label_printed_at ? String(box.label_printed_at) : null,
        label_printed_location: box.label_printed_location ? String(box.label_printed_location).toUpperCase() : null,
        label_print_count: Number(box.label_print_count ?? 0),
        closed_at: box.closed_at ? String(box.closed_at) : null,
        destination_confirmed_at: box.destination_confirmed_at ? String(box.destination_confirmed_at) : null,
        stored_at: box.stored_at ? String(box.stored_at) : null,
        refusals: Array.isArray(box.refusals)
          ? (box.refusals as AnyRecord[])
              .filter((refusal) => String(refusal.position ?? "").trim())
              .map((refusal) => ({
                position: String(refusal.position ?? "").toUpperCase(),
                reason: String(refusal.reason ?? ""),
                refused_at: refusal.refused_at ? String(refusal.refused_at) : null,
                phase: refusal.phase ? String(refusal.phase) : null,
              }))
          : [],
      }))
      .sort((left, right) => left.code.localeCompare(right.code));

  const pickingItemsFor = (task: AnyRecord) => {
    const lines =
      pickLinesByTask.get(String(task.id)) ??
      orderItemsByOrder.get(String(task.order_id ?? "")) ??
      [];
    // A linha com o número (a lista de separação ordena por ele, e não pelo id: a 100 vinha
    // depois da 10) e o progresso da separação (o que já foi separado, quando e por quem).
    return lines.map((line) => itemDaLinhaDeSeparacao(String(line.id), line));
  };

  const tasksToProject = ordersOnly ? queued : laneRecords;
  const lanes = [
    {
      id: "receiving",
      title: "Receiving",
      description: "Entradas por NF/remessa",
      items: tasksToProject.receiving.map((receipt) => {
        const receiptItems = receivingItemsFor(receipt);
        const expectedUnits = receiptItems.length
          ? receiptItems.reduce(
              (sum, item) => sum + Number(item.expected_quantity ?? 0),
              0,
            )
          : Number(receipt.qty_expected ?? receipt.qty_received ?? 0);
        const receivedUnits = receiptItems.length
          ? receiptItems.reduce(
              (sum, item) => sum + Number(item.picked_quantity ?? 0),
              0,
            )
          : Number(receipt.qty_received ?? 0);
        const exceptions = exceptionCountFor(
          String(receipt.id),
          String(receipt.customer_request_id ?? ""),
        );
        return laneTask({
          id: String(receipt.id),
          type: "receiving",
          title: String(receipt.receipt_number ?? receipt.id),
          subtitle: `${receiptItems.length || Number(receipt.item_count ?? 0)} linha(s) · ${expectedUnits} un. esperadas`,
          status: laneStatus("receiving", receipt),
          customer_code: receipt.customer_code,
          stock_id: receipt.stock_id,
          stock_name: receipt.stock_name,
          units: expectedUnits || receivedUnits,
          source: receipt.source,
          updated_at: receipt.updated_at ?? receipt.received_at,
          due_at: receipt.due_at,
          items: receiptItems,
          timeline: timelineForTask(receipt, "Recebimento criado"),
          exception_count: exceptions,
          blocked_reason: exceptions
            ? "Há divergência de recebimento para tratar."
            : undefined,
          customer_request_id: receipt.customer_request_id,
          inbound_id: String(receipt.id),
          receipt_customer_code: String(receipt.customer_code ?? ""),
          created_at: receipt.created_at,
          conference_mode: receipt.conference_mode === "per_box" ? "per_box" : undefined,
          receipt_number: receipt.receipt_number == null ? undefined : String(receipt.receipt_number),
          invoice_number: receipt.invoice_number == null ? undefined : String(receipt.invoice_number),
          supplier: receipt.supplier,
          cancellation_reason: receipt.cancellation_reason,
          cancellation_note: receipt.cancellation_note,
          cancellation_previous_status: receipt.cancellation_previous_status,
          cancelled_at: receipt.cancelled_at,
          cancelled_by: receipt.cancelled_by,
          duplicate_of_receipt_id: receipt.duplicate_of_receipt_id,
          duplicate_of_receipt_number: receipt.duplicate_of_receipt_number,
          box_count: receipt.box_count == null ? undefined : Number(receipt.box_count),
          confirmed_box_count: Number.isSafeInteger(receipt.confirmed_box_count) && receipt.confirmed_box_count >= 0
            ? receipt.confirmed_box_count : undefined,
          declared_box_count: receipt.conference_mode === "per_box" ? undefined : caixasDeclaradasNaNota(receipt.notes),
          boxes_stored: receipt.boxes_stored == null ? undefined : Number(receipt.boxes_stored),
          putaway_status: receipt.putaway_status == null ? undefined : String(receipt.putaway_status),
          boxes: receipt.conference_mode === "per_box" ? receiptBoxesFor(receipt) : undefined,
          // "Entrada concluída" na fila das recebidas, por guardar (parte 5e).
          received_at: receipt.conference_mode === "per_box" && receipt.received_at ? receipt.received_at : undefined,
        });
      }),
    },
    {
      id: "putaway",
      title: "Guarda",
      description: "Guarda e endereçamento",
      items: tasksToProject.putaway.map((task) => {
        const quantity = Number(task.quantity ?? task.total_units ?? 0);
        const destinationLocation = String(
          task.destination_location_id ?? task.location_id ?? "",
        );
        const sourceLocation = String(task.source_location_id ?? "RECEBIMENTO");
        return laneTask({
          id: String(task.id),
          type: "putaway",
          title: String(
            task.title ?? task.product_name ?? task.location_id ?? task.id,
          ),
          subtitle: String(
            destinationLocation || sourceLocation || "Endereço físico",
          ),
          status: laneStatus("putaway", task),
          customer_code: task.customer_code,
          stock_id: task.stock_id,
          stock_name: task.stock_name,
          units: quantity,
          source: task.source,
          updated_at: task.updated_at,
          location: destinationLocation,
          items: [
            {
              id: `${task.id}:putaway`,
              sku: task.sku_code ?? task.sku,
              sku_code: task.sku_code ?? task.sku,
              client_item_code: task.client_item_code,
              name: task.product_name ?? task.title,
              product_name: task.product_name ?? task.title,
              quantity,
              expected_quantity: quantity,
              status: task.status,
              location: destinationLocation,
              source_location_id: sourceLocation,
              destination_location_id: destinationLocation,
            },
          ],
          timeline: timelineForTask(task, "Putaway criado"),
          exception_count: exceptionCountFor(String(task.id)),
          box_code: task.box_code ? String(task.box_code) : undefined,
          receipt_id: task.receipt_id ? String(task.receipt_id) : undefined,
          receipt_number: task.receipt_number ? String(task.receipt_number) : undefined,
          invoice_number: task.box_code && task.invoice_number ? String(task.invoice_number) : undefined,
          box_lines: task.box_code && Array.isArray(task.lines) ? (task.lines as AnyRecord[]) : undefined,
          // A caixa da guarda (parte 5f): a revisão que a guarda manda, as medidas e as recusas.
          box: task.box_code && task.receipt_id
            ? receiptBoxesFor({ id: task.receipt_id }).find((box) => box.code === String(task.box_code).toUpperCase())
            : undefined,
        });
      }),
    },
    {
      id: "picking",
      title: "Picking",
      description: "Separação por pedido",
      items: tasksToProject.picking.map((task) => {
        const taskItems = pickingItemsFor(task);
        const reserved =
          reservationsByOrder.get(String(task.order_id ?? "")) ?? [];
        const totalUnits = taskItems.length
          ? taskItems.reduce(
              (sum, item) => sum + Number(item.expected_quantity ?? 0),
              0,
            )
          : Number(task.total_units ?? 0);
        const pickedUnits = taskItems.length
          ? taskItems.reduce(
              (sum, item) => sum + Number(item.picked_quantity ?? 0),
              0,
            )
          : Number(task.picked_units ?? 0);
        const exceptions = exceptionCountFor(
          String(task.id),
          String(task.order_id ?? ""),
          String(task.customer_request_id ?? ""),
        );
        return laneTask({
          id: String(task.id),
          type: "picking",
          title: String(task.order_number ?? task.id),
          subtitle: `${pickedUnits} / ${totalUnits} un. · ${taskItems.length || Number(task.total_lines ?? 0)} linha(s)`,
          status: laneStatus("picking", task),
          customer_code: task.customer_code,
          stock_id: task.stock_id,
          stock_name: task.stock_name,
          units: totalUnits,
          priority: task.priority,
          source: task.source,
          updated_at: task.updated_at,
          items: taskItems,
          timeline: timelineForTask(task, "Picking criado"),
          exception_count: exceptions,
          customer_request_id: task.customer_request_id,
          order_id: task.order_id,
          location: taskItems[0]?.location ?? undefined,
          due_at: task.due_at,
          separation_started_at: task.separation_started_at,
          stock_reservation_status: task.stock_reservation_status,
          blocked_reason: exceptions
            ? "Há exceção aberta para este picking."
            : task.stock_reservation_status !== "scheduled" && reserved.length && !taskItems.length
              ? "Reserva existe, mas nenhuma linha de picking foi criada."
              : undefined,
        });
      }),
    },
    {
      id: "packing",
      title: "Packing",
      description: "Conferência e volumes",
      items: tasksToProject.packing.map((task) =>
        laneTask({
          id: String(task.id),
          type: "packing",
          title: String(task.order_number ?? task.id),
          subtitle: `${Number(task.packed_units ?? 0)} un. separadas`,
          status: laneStatus("packing", task),
          customer_code: task.customer_code,
          stock_id: task.stock_id,
          stock_name: task.stock_name,
          units: Number(task.packed_units ?? 0),
          source: task.source,
          updated_at: task.updated_at,
          // A conclusão do packing exige packing_lines com o id de cada
          // order_item; a bancada simplificada monta o payload daqui.
          items: (orderItemsByOrder.get(String(task.order_id ?? "")) ?? []).map(
            (line) => ({
              id: line.id,
              sku: line.sku_code,
              sku_code: line.sku_code,
              name: line.product_name,
              product_name: line.product_name,
              quantity: Number(line.requested_qty ?? 0),
              picked_quantity: Number(line.picked_qty ?? 0),
            }),
          ),
          timeline: timelineForTask(task, "Packing criado"),
          exception_count: exceptionCountFor(
            String(task.id),
            String(task.order_id ?? ""),
          ),
          order_id: task.order_id,
          seal_code: task.seal_code,
          package_count: task.package_count,
        }),
      ),
    },
    {
      id: "shipping",
      title: "Expedição",
      description: "Despacho e entrega",
      items: tasksToProject.shipping.map((task) =>
        laneTask({
          id: String(task.id),
          type: "shipping",
          title: String(task.order_number ?? task.id),
          subtitle: String(task.destination ?? "Destino a confirmar"),
          status: laneStatus("shipping", task),
          customer_code: task.customer_code,
          stock_id: task.stock_id,
          stock_name: task.stock_name,
          units: Number(task.total_units ?? 0),
          source: task.source,
          updated_at: task.updated_at,
          location: String(task.destination ?? ""),
          timeline: timelineForTask(task, "Expedição criada"),
          exception_count: exceptionCountFor(
            String(task.id),
            String(task.order_id ?? ""),
          ),
          order_id: task.order_id,
          seal_code: task.seal_code,
          package_count: task.package_count,
        }),
      ),
    },
  ];

  const allTasks = lanes.flatMap((lane) => lane.items);
  const activeTasks = allTasks.filter(
    (task) => !["completed", "delivered", "received"].includes(task.status),
  );
  const totalUnits = balances.reduce<number>(
    (sum, item) => sum + Number(item.qty_on_hand ?? 0),
    0,
  );

  const result = {
    generated_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    metrics: {
      pending_total: activeTasks.length,
      due_soon: 0,
      critical: inbox.filter((item) => item.priority === "critical").length,
      throughput_today: allTasks.filter((task) =>
        ["completed", "delivered", "received"].includes(String(task.status)),
      ).length,
      avg_sla_minutes: 180,
      lanes: lanes.length,
      active_tasks: activeTasks.length,
      total_tasks: allTasks.length,
      locations: locations.length,
      stock_balances: balances.length,
      total_units: totalUnits,
      agent_alerts: inbox.filter((item) => item.status !== "resolved").length,
    },
    lanes,
    queues: Object.fromEntries(
      lanes.map((lane) => {
        const queueKey = lane.id === "shipping" ? "expedition" : lane.id;
        const tasks = lane.items.filter((task) => queuedTaskUids.has(task.task_uid)).map((task) => ({
          id: task.task_uid,
          title: task.title,
          reference: task.id,
          sku: task.items[0]?.sku ?? task.subtitle,
          customer: task.customer_code,
          stock_id: task.stock_id,
          stock_name: task.stock_name,
          customer_code: task.type === "receiving" ? task.receipt_customer_code : task.customer_code,
          created_at: task.created_at,
          location:
            task.location ||
            task.items[0]?.location ||
            (task.type === "putaway" ? task.subtitle : undefined),
          quantity: task.units,
          priority: task.priority,
          status: task.status,
          due_at: task.due_at || task.updated_at || undefined,
          next_action:
            task.status === "completed" ||
            task.status === "delivered" ||
            task.status === "received"
              ? "Fluxo registrado. Acompanhar documentação e billing."
              : "Avançar para a próxima etapa operacional.",
          notes: task.blocked_reason
            ? task.blocked_reason
            : task.source === "derived_from_orders" ||
                task.source === "derived_from_skus"
              ? "Tarefa derivada dos dados atuais até virar operação nativa."
              : task.items.length
                ? `${task.items.length} linha(s) operacionais vinculadas.`
                : undefined,
          blocked_reason: task.blocked_reason,
          exception_count: task.exception_count,
          items: task.items,
          timeline: task.timeline,
          customer_request_id: task.customer_request_id,
          // O pedido da tarefa: é por ele que Pedidos abre a entrega, o cancelamento e os volumes.
          order_id: task.order_id,
          // "em separação desde 12/11" (separação com caixas, parte 2).
          separation_started_at: task.separation_started_at,
          stock_reservation_status: task.stock_reservation_status,
          // "42 volumes · lacre 88231" em Para entregar (separação com caixas, parte 4d).
          seal_code: task.seal_code,
          package_count: task.package_count,
          // A chegada por caixa e a guarda da caixa (recebimento com caixas, parte 5).
          conference_mode: task.conference_mode,
          receipt_number: task.receipt_number,
          invoice_number: task.invoice_number,
          supplier: task.supplier,
          cancellation_reason: task.cancellation_reason,
          cancellation_note: task.cancellation_note,
          cancellation_previous_status: task.cancellation_previous_status,
          cancelled_at: task.cancelled_at,
          cancelled_by: task.cancelled_by,
          duplicate_of_receipt_id: task.duplicate_of_receipt_id,
          duplicate_of_receipt_number: task.duplicate_of_receipt_number,
          box_count: task.box_count,
          confirmed_box_count: task.confirmed_box_count,
          declared_box_count: task.declared_box_count,
          boxes_stored: task.boxes_stored,
          putaway_status: task.putaway_status,
          boxes: task.boxes,
          received_at: task.received_at,
          box_code: task.box_code,
          box: task.box,
          receipt_id: task.receipt_id,
          box_lines: task.box_lines,
          source: task.source,
          // A tarefa cancelada com o pedido (pergunta 59) também não avança.
          can_advance:
            !String(task.source ?? "").startsWith("derived_from_") &&
            !["completed", "delivered", "received", "cancelled", "canceled"].includes(
              String(task.status),
            ),
          progress:
            task.status === "completed" ||
            task.status === "delivered" ||
            task.status === "received"
              ? 100
              : task.status === "in_progress" || task.status === "dispatched"
                ? 55
                : 15,
        }));
        return [
          queueKey,
          {
            key: queueKey,
            name: lane.title,
            pending: tasks.filter(
              (task) =>
                !["completed", "delivered", "received", "cancelled", "canceled"].includes(
                  String(task.status),
                ),
            ).length,
            in_progress: tasks.filter((task) =>
              ["in_progress", "checking", "dispatched"].includes(
                String(task.status),
              ),
            ).length,
            completed_today: tasks.filter((task) =>
              ["completed", "delivered", "received"].includes(
                String(task.status),
              ),
            ).length,
            sla_minutes: 180,
            utilization: tasks.length
              ? (tasks.filter((task) =>
                  ["completed", "delivered", "received"].includes(
                    String(task.status),
                  ),
                ).length /
                  tasks.length) *
                100
              : 0,
            next_action: laneRecords[lane.id as OpsLaneId].length
              ? "Executar a primeira tarefa pendente da fila."
              : "Fila limpa no momento.",
            tasks,
          },
        ];
      }),
    ),
    alerts: sortByDateDesc(
      inbox.filter((item) => item.status !== "resolved").map(insightView),
      "created_at",
    ).slice(0, 8),
    agent_summary: activeTasks.length
      ? `${activeTasks.length} tarefa(s) ainda precisam de avanço operacional.`
      : "Filas sem pendências críticas neste momento.",
  };
  if (ordersOnly) {
    const { picking, packing, expedition } = result.queues;
    return { queues: { picking, packing, expedition }, alerts: result.alerts, updated_at: result.updated_at };
  }
  return result;
}

async function readOperationalFoundationInput() {
  const viewer = await getCurrentProfile();
  const [
    customers,
    customerAccounts,
    locations,
    stockBalances,
    inboundReceipts,
    orderItems,
    pickTasks,
    packTasks,
    shipments,
    documents,
    skus,
    movements,
    orders,
    users,
  ] = await Promise.all([
    readLimited(collectionNames.customers, 500),
    readLimited(collectionNames.customerAccounts, 500),
    readLimited(collectionNames.locations, CATALOG_READ_CAP),
    readLimited(collectionNames.stockBalances, CATALOG_READ_CAP),
    readLimited(collectionNames.inboundReceipts, OPS_TASK_READ_CAP, "created_at", "desc"),
    readLimited(collectionNames.orderItems, OPS_TASK_READ_CAP),
    readLimited(collectionNames.pickTasks, OPS_TASK_READ_CAP, "updated_at", "desc"),
    readLimited(collectionNames.packTasks, OPS_TASK_READ_CAP, "updated_at", "desc"),
    readLimited(collectionNames.shipments, OPS_TASK_READ_CAP, "updated_at", "desc"),
    readLimited(collectionNames.documents, OPS_TASK_READ_CAP, "created_at", "desc"),
    readLimited(collectionNames.skus, CATALOG_READ_CAP),
    readLimited(collectionNames.movements, RECENT_MOVEMENTS_CAP, "data", "desc"),
    readLimited(collectionNames.orders, OPS_TASK_READ_CAP, "data_solic", "desc"),
    // A lista de usuários é de quem administra o acesso (canManageAccess nas
    // regras). Para o interno e o suporte, a consulta seria negada e levaria a
    // base inteira: segue sem as contas de cliente derivadas dos logins.
    canListUsers(viewer.role) ? readLimited(collectionNames.users, 200) : Promise.resolve([] as AnyRecord[]),
  ]);

  return {
    customers,
    customerAccounts,
    locations,
    stockBalances,
    inboundReceipts,
    orderItems,
    pickTasks,
    packTasks,
    shipments,
    documents,
    skus,
    movements,
    orders,
    users,
  };
}

async function getOperationalFoundation() {
  return buildOperationalFoundationSnapshot(
    await readOperationalFoundationInput(),
  );
}

async function getBillingConfig(customer: string) {
  if (!firestore) throw new Error("Firestore não configurado.");
  const settings = collection(firestore, "billing_config");
  const scoped = await getDoc(doc(settings, "customer_" + encodeURIComponent(customer)));
  const current = scoped.data();
  if (current && current.customer_code !== customer) throw new RouteError("A configuração financeira pertence a outro cliente.", 409);
  const legacy = current?.ad_valorem_rate == null || customer === LEGACY_CUSTOMER_CODE
    ? (await getDoc(doc(settings, "default"))).data() : undefined;
  return {
    id: 1, cliente_nome: customer, cliente_email: "",
    ...(customer === LEGACY_CUSTOMER_CODE ? legacy : {}), ...current,
    ad_valorem_rate: current?.ad_valorem_rate ?? legacy?.ad_valorem_rate ?? 0.005,
  };
}

function sortByDateDesc(items: AnyRecord[], field: string) {
  return [...items].sort((a, b) =>
    toIso(b[field]).localeCompare(toIso(a[field])),
  );
}

function eventView(event: AnyRecord) {
  return {
    ...event,
    occurred_at: toIso(event.occurred_at) || event.occurred_at || "",
    created_at: toIso(event.created_at) || event.created_at || "",
  };
}

function insightView(insight: AnyRecord) {
  return {
    ...insight,
    created_at: toIso(insight.created_at) || insight.created_at || "",
    updated_at: toIso(insight.updated_at) || insight.updated_at || "",
  };
}

function memoryView(memory: AnyRecord) {
  return {
    ...memory,
    updated_at: toIso(memory.updated_at) || memory.updated_at || "",
  };
}

function knowledgeMemoryView(item: AnyRecord) {
  return {
    id: `knowledge_${item.id ?? item._docId}`,
    scope_type: "knowledge",
    scope_id: item.document_type ?? item.id ?? "documento",
    title: item.title ?? item.file_name ?? "Documento de conhecimento",
    event_count: Number(item.chunk_count ?? item.pages ?? 1),
    last_event_title:
      item.summary ??
      item.source_file_name ??
      "Documento real na base de conhecimento do Agent Dute",
    last_event_at: toIso(item.ingested_at) || item.ingested_at || "",
    summary:
      item.summary ??
      `Documento real vinculado ao cliente ${item.customer_code ?? LEGACY_CUSTOMER_CODE}.`,
  };
}

function derivedEventFromMovement(movement: AnyRecord) {
  const positive = Number(movement.sinal ?? 0) > 0;
  return {
    id: `derived_movement_${movement.id}`,
    type: positive ? "inventory.received" : "inventory.shipped",
    title: positive ? "Produto recebido no estoque" : "Produto saiu do estoque",
    description: `${Number(movement.qtde ?? 0).toLocaleString("pt-BR")} un. de ${movement.produto || movement.cod_sku}`,
    severity: "info",
    source: "derived_from_existing_data",
    entity_type: "movimentacao",
    entity_id: String(movement.id),
    customer_code: movement.cod_cliente ?? null,
    payload: compactPayload({
      cod_sku: movement.cod_sku,
      tipo_mov: movement.tipo_mov,
      doc_nf: movement.doc_nf,
      responsavel: movement.responsavel,
    }),
    occurred_at: toIso(movement.data),
  };
}

function deriveAgentInsights({
  products,
  skus,
  orders,
  periods,
  movements,
}: {
  products: AnyRecord[];
  skus: AnyRecord[];
  orders: AnyRecord[];
  periods: AnyRecord[];
  movements: AnyRecord[];
}) {
  const missingCostProducts = products.filter(
    (product) =>
      Number(product.estoque_btg ?? 0) > 0 &&
      (Number(product.preco_unit ?? 0) <= 0 ||
        Number(product.custo_total ?? 0) <= 0),
  );
  const openOrders = orders.filter((order) =>
    OPEN_ORDER_STATUSES.has(String(order.status ?? "").toUpperCase()),
  );
  const zeroStockSkus = skus.filter(
    (sku) => Number(sku.estoque_atual ?? 0) <= 0,
  );
  const currentPeriod = new Date().toISOString().slice(0, 7);
  const currentBilling = periods.find(
    (period) => period.competencia === currentPeriod,
  );
  const latestMovement = sortByDateDesc(movements, "data")[0];

  return [
    missingCostProducts.length
      ? {
          id: "derived_missing_costs",
          title: "Produtos com custo pendente",
          message: `${missingCostProducts.length} produto(s) com estoque ainda sem custo válido. Isso afeta Ad Valorem e relatórios financeiros.`,
          priority: "high",
          status: "open",
          entity_type: "produto",
          entity_id: null,
          customer_code: LEGACY_CUSTOMER_CODE,
          created_at: new Date().toISOString(),
        }
      : null,
    openOrders.length
      ? {
          id: "derived_open_orders",
          title: "Pedidos em andamento",
          message: `${openOrders.length} pedido(s) ainda em status operacional. O agente deve acompanhar separação, expedição e faturamento.`,
          priority: "normal",
          status: "open",
          entity_type: "pedido",
          entity_id: null,
          customer_code: LEGACY_CUSTOMER_CODE,
          created_at: new Date().toISOString(),
        }
      : null,
    zeroStockSkus.length
      ? {
          id: "derived_zero_stock",
          title: "SKUs zerados",
          message: `${zeroStockSkus.length} SKU(s) estão com saldo zerado ou negativo e merecem revisão operacional.`,
          priority: "normal",
          status: "open",
          entity_type: "sku",
          entity_id: null,
          customer_code: LEGACY_CUSTOMER_CODE,
          created_at: new Date().toISOString(),
        }
      : null,
    currentBilling?.status === "aberto"
      ? {
          id: "derived_open_billing",
          title: "Competência aberta",
          message: `A fatura de ${currentPeriod} está aberta. O agente deve monitorar movimentos do mês antes da emissão.`,
          priority: "normal",
          status: "open",
          entity_type: "fatura",
          entity_id: currentPeriod,
          customer_code: LEGACY_CUSTOMER_CODE,
          created_at: new Date().toISOString(),
        }
      : null,
    !latestMovement
      ? {
          id: "derived_no_movements",
          title: "Sem movimentações registradas",
          message:
            "Ainda não encontrei movimentações para montar histórico operacional.",
          priority: "normal",
          status: "open",
          entity_type: "movimentacao",
          entity_id: null,
          customer_code: LEGACY_CUSTOMER_CODE,
          created_at: new Date().toISOString(),
        }
      : null,
  ].filter(Boolean);
}

async function getAiOverview() {
  const viewer = await getCurrentProfile();
  const showMoney = canSeeCatalogPrice(viewer.role);
  const [
    aggregate,
    products,
    skus,
    movements,
    orders,
    periods,
    events,
    inbox,
    memory,
    knowledge,
  ] = await Promise.all([
    readOpsAggregate("dashboard"),
    readLimited(collectionNames.products, CATALOG_READ_CAP),
    readLimited(collectionNames.skus, CATALOG_READ_CAP),
    readLimited(collectionNames.movements, RECENT_MOVEMENTS_CAP, "data", "desc"),
    readLimited(collectionNames.orders, OPS_TASK_READ_CAP, "data_solic", "desc"),
    // Papéis sem canReadBilling (ex.: coordenador, por decisão de produto)
    // recebem permission-denied aqui; a visão geral segue de pé sem o sinal
    // de faturamento em vez de morrer no Promise.all.
    readLimited(collectionNames.periods, 120, "competencia", "desc").catch(
      () => [] as AnyRecord[],
    ),
    readLimited(collectionNames.events, RECENT_EVENTS_CAP, "occurred_at", "desc"),
    readLimited(collectionNames.agentInbox, 100, "created_at", "desc"),
    readLimited(collectionNames.agentMemory, 50, "updated_at", "desc"),
    readLimited(collectionNames.agentKnowledge, 50, "updated_at", "desc"),
  ]);

  const inventoryValue = Number(
    aggregate?.custo_total ??
      products.reduce((sum, product) => sum + Number(product.custo_total ?? 0), 0),
  );
  const totalPieces = Number(
    aggregate?.total_pecas ??
      skus.reduce((sum, sku) => sum + Number(sku.estoque_atual ?? 0), 0),
  );
  const productCount = Number(aggregate?.total_produtos ?? products.length);
  const skuCount = Number(aggregate?.total_skus ?? skus.length);
  const missingCostCount = products.filter(
    (product) =>
      Number(product.estoque_btg ?? 0) > 0 &&
      (Number(product.preco_unit ?? 0) <= 0 ||
        Number(product.custo_total ?? 0) <= 0),
  ).length;
  const openOrderCount = orders.filter((order) =>
    OPEN_ORDER_STATUSES.has(String(order.status ?? "").toUpperCase()),
  ).length;
  const actualEvents = sortByDateDesc(events.map(eventView), "occurred_at");
  const derivedTimeline = sortByDateDesc(movements, "data")
    .slice(0, 12)
    .map(derivedEventFromMovement);
  const timeline = actualEvents.length
    ? actualEvents.slice(0, 80)
    : derivedTimeline;
  const persistentInsights = sortByDateDesc(
    inbox.filter((item) => item.status !== "resolved").map(insightView),
    "created_at",
  );
  const derivedInsights = deriveAgentInsights({
    products,
    skus,
    orders,
    periods,
    movements,
  });
  const latestMovement = sortByDateDesc(movements, "data")[0];
  const latestEvent = timeline[0];
  const memoryItems = [
    {
      id: "derived_btg",
      scope_type: "cliente",
      scope_id: LEGACY_CUSTOMER_CODE,
      title: LEGACY_CUSTOMER_CODE,
      event_count:
        movements.length + orders.length + periods.length + events.length,
      last_event_title: latestEvent?.title ?? "Base importada",
      last_event_at: latestEvent?.occurred_at ?? toIso(latestMovement?.data),
      summary: `${productCount.toLocaleString("pt-BR")} produto(s), ${skuCount.toLocaleString("pt-BR")} SKU(s), ${totalPieces.toLocaleString("pt-BR")} peça(s) em acompanhamento.`,
    },
    {
      id: "derived_inventory",
      scope_type: "estoque",
      scope_id: LEGACY_CUSTOMER_CODE,
      title: `Estoque ${LEGACY_CUSTOMER_CODE}`,
      event_count:
        movements.length +
        events.filter((event) => String(event.type).startsWith("inventory."))
          .length,
      last_event_title: latestMovement
        ? `${latestMovement.tipo_mov} - ${latestMovement.cod_sku}`
        : "Sem movimentação",
      last_event_at: toIso(latestMovement?.data),
      summary: showMoney
        ? `Valor monitorado de ${inventoryValue.toLocaleString("pt-BR", {
            style: "currency",
            currency: "BRL",
          })}.`
        : `${totalPieces.toLocaleString("pt-BR")} peça(s) em acompanhamento.`,
    },
    ...sortByDateDesc(
      knowledge.map(knowledgeMemoryView),
      "last_event_at",
    ).slice(0, 12),
    ...sortByDateDesc(memory.map(memoryView), "updated_at").slice(0, 18),
  ];

  return {
    snapshot: {
      total_events: events.length,
      derived_events: actualEvents.length ? 0 : derivedTimeline.length,
      open_insights: persistentInsights.length + derivedInsights.length,
      inventory_value: showMoney ? inventoryValue : null,
      total_pieces: totalPieces,
      missing_costs: missingCostCount,
      open_orders: openOrderCount,
      last_event_at: latestEvent?.occurred_at ?? null,
    },
    inbox: [...derivedInsights, ...persistentInsights].slice(0, 30),
    events: timeline,
    memory: memoryItems,
    sources: [
      "products",
      "skus",
      "movements",
      "orders",
      "billing_periods",
      "events",
      "ai_agent_knowledge",
      "ai_agent_knowledge_chunks",
      "ai_agent_knowledge_files",
    ],
  };
}

async function route(
  pathname: string,
  method: HttpMethod,
  searchParams: URLSearchParams,
  init?: RequestInit,
) {
  if (!firestore) return json({ message: "Firebase não configurado." }, 503);

  if (pathname === "/api/healthz") return json({ ok: true });
  if (pathname === "/api/dashboard") return json(await getDashboard());
  if (pathname === "/api/ai/overview" && method === "GET") {
    return json(await getAiOverview());
  }
  if (pathname === "/api/operational/foundation" && method === "GET") {
    return json(await getOperationalFoundation());
  }
  if (pathname === "/api/client/overview" && method === "GET") {
    return json(await getClientOverview(searchParams.get("stock_id") || undefined));
  }
  if (pathname === "/api/client/profile" && method === "GET") {
    return json(await getClientProfile());
  }
  if (pathname === "/api/agent-dute/conversations" && method === "GET") {
    return json(await getAgentDuteConversations());
  }
  if (pathname === "/api/agent-dute/chat" && method === "GET") {
    return json(
      await getAgentDuteChat(searchParams.get("conversation_id") ?? undefined),
    );
  }
  if (pathname === "/api/warehouse/ops" && method === "GET") {
    return json(await getWarehouseOps(searchParams.get("view") === "orders" ? "orders" : "full"));
  }
  if (pathname === "/api/stock-balances" && method === "GET" && searchParams.get("view") === "approval") {
    return json({ items: await readApprovalBalances(searchParams), has_more: false });
  }
  // A primeira pintura do Receber: chegadas, guardas, a divergência e o
  // aviso da caixa do agente. Os avisos de envio continuam em
  // /api/customer-requests. Pedidos usa sua própria projeção.
  if (pathname === "/api/warehouse/receber" && method === "GET") {
    return json(await getWarehouseOps("receber"));
  }


  if (pathname === "/api/products/stats") {
    const aggregate = await readOpsAggregate("dashboard");
    if (Array.isArray(aggregate?.by_category) && aggregate.by_category.length) {
      return json(aggregate.by_category);
    }
    return json(
      categoryStats(
        await readLimited(collectionNames.products, CATALOG_READ_CAP),
      ),
    );
  }

  type ListRouteConfig = {
    regex: RegExp;
    name: string;
    filters: string[];
    searchFields: string[];
    orderByField: string;
    direction?: "asc" | "desc";
    equalityFilterFields?: string[];
    stockItems?: boolean;
    hardCap?: number;
    requireIndexedRead?: boolean;
    /** Campo com índice que suporta busca por prefixo no servidor. */
    prefixSearchField?: string;
  };

  const listRoutes: ListRouteConfig[] = [
    // Perfis de operação publicados (cliente ativo da área interna).
    {
      regex: /^\/api\/client-profiles$/,
      name: collectionNames.clientProfiles,
      filters: [],
      searchFields: ["customer_code", "name"],
      orderByField: "name",
      direction: "asc",
      hardCap: 500,
    },
    {
      regex: /^\/api\/customers$/,
      name: collectionNames.customers,
      filters: ["status"],
      searchFields: ["code", "name"],
      orderByField: "name",
      direction: "asc",
      equalityFilterFields: ["status"],
      hardCap: 500,
    },
    {
      regex: /^\/api\/customer-accounts$/,
      name: collectionNames.customerAccounts,
      filters: ["customer_code", "status"],
      searchFields: ["email", "name", "user_id"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/customer-requests$/,
      name: collectionNames.customerRequests,
      filters: ["customer_code", "status", "priority"],
      searchFields: ["title", "description", "type"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/agent-dute\/notifications$/,
      name: collectionNames.operationalNotifications,
      filters: ["customer_code", "status", "audience", "topic"],
      searchFields: ["title", "subject", "body", "trigger_event_type"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/products$/,
      name: collectionNames.products,
      stockItems: true,
      filters: ["categoria", "grupo", "genero"],
      searchFields: ["cod_cliente", "produto", "categoria", "grupo"],
      orderByField: "produto",
      equalityFilterFields: ["categoria"],
      hardCap: CATALOG_READ_CAP,
    },
    {
      regex: /^\/api\/skus$/,
      name: collectionNames.skus,
      stockItems: true,
      filters: ["cod_cliente", "rua", "prateleira", "estoque_tipo"],
      searchFields: ["cod_btg", "cod_cliente", "produto"],
      orderByField: "cod_btg",
      equalityFilterFields: ["cod_cliente"],
      hardCap: CATALOG_READ_CAP,
    },
    {
      // Mapa do galpão: as prateleiras cadastradas, em ordem de caminhada.
      regex: /^\/api\/warehouse\/positions$/,
      name: collectionNames.warehousePositions,
      filters: ["aisle", "customer_code", "status"],
      searchFields: ["code", "aisle"],
      orderByField: "sequence",
      direction: "asc",
      equalityFilterFields: ["aisle", "customer_code", "status"],
      hardCap: 2000,
      requireIndexedRead: true,
    },
    {
      // Caixas guardadas: a mais recente primeiro (o código é sequencial).
      regex: /^\/api\/warehouse\/boxes$/,
      name: collectionNames.warehouseBoxes,
      filters: ["customer_code", "location_id", "status"],
      searchFields: ["code", "location_id"],
      orderByField: "code",
      direction: "desc",
      equalityFilterFields: ["customer_code", "location_id", "status"],
      hardCap: 5000,
      requireIndexedRead: true,
    },
    {
      regex: /^\/api\/locations$/,
      name: collectionNames.locations,
      filters: ["warehouse_code", "aisle", "shelf", "status"],
      searchFields: ["label", "aisle", "shelf", "bin"],
      orderByField: "label",
      equalityFilterFields: ["status", "warehouse_code"],
      hardCap: CATALOG_READ_CAP,
    },
    {
      regex: /^\/api\/stock-balances$/,
      name: collectionNames.stockBalances,
      stockItems: true,
      filters: ["customer_code", "sku_code", "location_id", "status"],
      searchFields: ["sku_code", "client_item_code", "product_name", "location_id"],
      orderByField: "sku_code",
      equalityFilterFields: ["customer_code", "status", "sku_code"],
      hardCap: CATALOG_READ_CAP,
    },
    {
      regex: /^\/api\/movements$/,
      name: collectionNames.movements,
      filters: ["cod_sku", "tipo_mov", "responsavel", "customer_code", "stock_id"],
      searchFields: ["cod_sku", "produto", "doc_nf"],
      orderByField: "data",
      equalityFilterFields: ["cod_sku", "tipo_mov"],
      prefixSearchField: "cod_sku",
      hardCap: 500,
    },
    {
      regex: /^\/api\/inbound$/,
      name: collectionNames.inboundReceipts,
      filters: ["customer_code", "status"],
      searchFields: ["receipt_number"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/returns$/,
      name: collectionNames.returns,
      filters: ["customer_code", "status"],
      searchFields: ["reference", "source"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/return-items$/,
      name: collectionNames.returnItems,
      filters: ["customer_code", "status", "return_id"],
      searchFields: ["sku_code", "client_item_code", "product_name"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status", "return_id"],
    },
    {
      regex: /^\/api\/quality-exceptions$/,
      name: collectionNames.qualityExceptions,
      filters: ["customer_code", "status", "severity", "task_type"],
      searchFields: ["note", "reference", "task_uid"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/putaway\/tasks$/,
      name: collectionNames.putawayTasks,
      filters: ["customer_code", "status", "location_id"],
      searchFields: ["location_id", "title"],
      orderByField: "updated_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/orders$/,
      name: collectionNames.orders,
      filters: ["status", "num_pedido", "solicitante"],
      searchFields: ["num_pedido", "produto", "solicitante"],
      orderByField: "data_solic",
      equalityFilterFields: ["status"],
    },
    {
      regex: /^\/api\/order-items$/,
      name: collectionNames.orderItems,
      filters: ["customer_code", "status", "order_number"],
      searchFields: ["order_number", "sku_code", "product_name"],
      orderByField: "order_number",
      equalityFilterFields: ["customer_code", "status", "order_number"],
    },
    {
      regex: /^\/api\/picking\/tasks$/,
      name: collectionNames.pickTasks,
      filters: ["customer_code", "status", "order_number"],
      searchFields: ["order_number", "assigned_to"],
      orderByField: "updated_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/packing\/tasks$/,
      name: collectionNames.packTasks,
      filters: ["customer_code", "status", "order_number"],
      searchFields: ["order_number"],
      orderByField: "updated_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/shipments$/,
      name: collectionNames.shipments,
      filters: ["customer_code", "status"],
      searchFields: ["order_number", "destination"],
      orderByField: "updated_at",
      equalityFilterFields: ["customer_code", "status"],
    },
    {
      regex: /^\/api\/documents$/,
      name: collectionNames.documents,
      filters: ["customer_code", "entity_type"],
      searchFields: ["file_name", "entity_id"],
      orderByField: "created_at",
      equalityFilterFields: ["customer_code", "entity_type"],
    },
    {
      regex: /^\/api\/billing\/users$/,
      name: collectionNames.users,
      filters: [],
      searchFields: ["nome", "email"],
      orderByField: "email",
      hardCap: 500,
    },
  ];

  for (const routeConfig of listRoutes) {
    if (routeConfig.regex.test(pathname) && method === "GET") {
      const equalityFilters = (routeConfig.equalityFilterFields ?? [])
        .map((field) => {
          const value = searchParams.get(field);
          return value ? { field, value } : null;
        })
        .filter(Boolean) as Array<{ field: string; value: string }>;

      // Prefer a single equality filter that matches declared composite indexes.
      const preferredFilters =
        equalityFilters.length <= 1
          ? equalityFilters
          : equalityFilters.slice(0, 1);

      const customerCode = searchParams.get("customer_code") || "";
      const stockId = searchParams.get("stock_id") || "";
      const stockItems = routeConfig.stockItems && searchParams.get("view") === "stock-items" && Boolean(customerCode && stockId);
      // O STORE aceita registros sem stock_id e o cliente legado aceita registros sem customer_code.
      // Firestore não consulta campos ausentes com igualdade: somente essas dimensões são resolvidas na página lida.
      const sourceFilters = stockItems ? [
        ...(customerCode === LEGACY_CUSTOMER_CODE ? [] : [{ field: "customer_code", value: customerCode }]),
        ...(stockId === ORIGINAL_STOCK_ID ? [] : [{ field: "stock_id", value: stockId }]),
      ] : preferredFilters;
      const readRoute = (params: URLSearchParams) =>
        readPaged(routeConfig.name, {
          orderByField: routeConfig.orderByField,
          direction: routeConfig.direction,
          equalityFilters: sourceFilters,
          searchFields: routeConfig.searchFields,
          prefixSearchField: routeConfig.prefixSearchField,
          // Filtros da rota que sobram para a memória invalidam o total exato.
          inMemoryFilterFields: routeConfig.filters.filter(
            (field) => !sourceFilters.some((filter) => filter.field === field),
          ),
          params,
          hardCap: routeConfig.hardCap,
          requireIndexedRead: stockItems || routeConfig.requireIndexedRead,
          skipTotalCount: stockItems || (routeConfig.name === collectionNames.customerRequests && searchParams.get("view") === "orders"),
        });

      // O prospect do Comercial mora em `customers` mas não é cliente do WMS:
      // some de Configurações › Clientes, do convite e de Posições. Filtro em
      // memória de propósito: cadastro sem `stage` é cliente, e um where()
      // em `stage` excluiria os legados (a BTG).
      const hideProspects =
        routeConfig.name === collectionNames.customers &&
        searchParams.get("include_prospects") !== "true";

      // Filtros que rodam em memória sobre as linhas já lidas.
      const applyMemoryFilters = (rows: AnyRecord[]): AnyRecord[] => {
        let kept = stockItems
          ? rows.filter((row) => belongsToCustomer(row, customerCode) && recordStockId(row) === stockId)
          : rows;
        for (const field of routeConfig.filters) {
          if (stockItems && field === "customer_code") continue;
          if (sourceFilters.some((f) => f.field === field)) continue;
          const value = searchParams.get(field);
          if (!value) continue;
          if (routeConfig.name === collectionNames.movements && field === "stock_id") {
            kept = kept.filter(row => recordStockId(row) === value);
          } else if (routeConfig.name === collectionNames.movements && field === "customer_code") {
            kept = kept.filter(row => (row.customer_code || row.cod_cliente || LEGACY_CUSTOMER_CODE) === value);
          } else {
            kept = kept.filter((row) => includes(row[field], value));
          }
        }
        // "Excluir" arquiva o registro (mutateManagedEntity action=archive);
        // sem esconder aqui, o item continua aparecendo na lista para sempre.
        // Também em memória: um where() excluiria os documentos legados que
        // não têm o campo.
        if (searchParams.get("include_archived") !== "true") {
          kept = kept.filter(
            (row) => row.archived !== true && row.status !== "archived",
          );
        }
        if (hideProspects) {
          kept = kept.filter((row) => estagioDoCadastro(row.stage) !== "prospect");
        }
        return kept;
      };

      let result = await readRoute(searchParams);
      let items = applyMemoryFilters(result.items);

      if (routeConfig.name === collectionNames.movements && searchParams.has("stock_id")) {
        const wanted = Math.max(1, Math.min(
          Number(searchParams.get("limit")) || DEFAULT_LIST_LIMIT,
          routeConfig.hardCap ?? HARD_LIST_CAP,
        ));
        const next = new URLSearchParams(searchParams);
        next.delete("offset");
        while (items.length < wanted && result.has_more && result.next_cursor) {
          next.set("limit", String(wanted - items.length));
          next.set("cursor", result.next_cursor);
          result = await readRoute(next);
          items.push(...applyMemoryFilters(result.items));
        }
        result.total = (Number(searchParams.get("offset")) || 0) + items.length + (result.has_more ? 1 : 0);
      }

      if (hideProspects) {
        // Os filtros acima rodam depois do limite da página: com centenas de
        // prospects no começo da ordem alfabética, a página inteira podia ser
        // só prospect e os clientes reais sumiam. Continua lendo as páginas
        // seguintes (cursor) até completar o limite pedido ou acabar a
        // coleção. Teto: CUSTOMER_SCAN_MAX_READS leituras e
        // CUSTOMER_SCAN_MAX_DOCS documentos no total.
        const requested = Number(searchParams.get("limit"));
        const wanted = Math.max(
          1,
          Math.min(
            requested > 0 ? requested : DEFAULT_LIST_LIMIT,
            routeConfig.hardCap ?? HARD_LIST_CAP,
          ),
        );
        const startedAtBeginning =
          !searchParams.get("cursor") && !Number(searchParams.get("offset") ?? 0);
        let reads = 1;
        let scanned = result.items.length;
        while (
          items.length < wanted &&
          result.has_more &&
          result.next_cursor &&
          reads < CUSTOMER_SCAN_MAX_READS &&
          scanned < CUSTOMER_SCAN_MAX_DOCS
        ) {
          // Páginas de pelo menos CUSTOMER_SCAN_MIN_PAGE linhas: pedir só o
          // que falta gastaria o teto de leituras em limites pequenos.
          const next = new URLSearchParams(searchParams);
          next.set(
            "limit",
            String(Math.max(wanted - items.length, CUSTOMER_SCAN_MIN_PAGE)),
          );
          next.set("cursor", result.next_cursor);
          next.delete("offset");
          result = await readRoute(next);
          reads += 1;
          scanned += result.items.length;
          items = items.concat(applyMemoryFilters(result.items));
        }
        // A última página pode trazer mais que o faltante: corta no limite.
        // Sobrou linha, então o cursor (que apontaria para depois dela)
        // deixa de valer; nenhuma tela pagina esta lista.
        if (items.length > wanted) {
          items = items.slice(0, wanted);
          result = { ...result, has_more: true, next_cursor: undefined };
        }
        // Coleção esgotada a partir do começo: o total exato é o que sobrou.
        if (startedAtBeginning && !result.has_more) {
          result = { ...result, total: items.length };
        }
      }

      const moneyCollections = new Set<string>([
        collectionNames.products,
        collectionNames.skus,
        collectionNames.stockBalances,
        collectionNames.clientInventory,
      ]);
      if (moneyCollections.has(routeConfig.name)) {
        let showPrice = false;
        try {
          const profile = await getCurrentProfile();
          showPrice = canSeeCatalogPrice(profile.role);
        } catch {
          showPrice = false;
        }
        if (!showPrice) {
          items = items.map(stripPublishedMoney);
        } else if (routeConfig.name === collectionNames.skus) {
          // O custo unitário do SKU vem de catalog_prices (a edição do cadastro mestre o mostra).
          const prices = await readCatalogPriceIndex();
          items = items.map((sku) => {
            const unit = unitFromPriceIndex(
              prices,
              sku.cod_btg ?? sku.sku_code,
              sku.cod_cliente,
              sku.customer_code,
              sku.stock_id,
            );
            return unit !== undefined && Number.isFinite(unit)
              ? { ...sku, preco_unit: unit }
              : sku;
          });
        } else if (routeConfig.name === collectionNames.products) {
          const prices = await readCatalogPriceIndex(
            stockItems && customerCode !== LEGACY_CUSTOMER_CODE ? customerCode : undefined,
            stockItems && stockId !== ORIGINAL_STOCK_ID ? stockId : undefined,
          );
          items = items.map((product) => {
            const code = String(product.cod_cliente ?? "");
            const unit =
              unitFromPriceIndex(prices, product.sku_code ?? product.cod_btg ?? code, code, product.customer_code, product.stock_id) ??
              (product.preco_unit as number | undefined);
            const numeric = Number(unit);
            const qty = Number(product.estoque_btg ?? 0);
            if (!Number.isFinite(numeric)) return product;
            return {
              ...product,
              preco_unit: numeric,
              custo_total: qty * numeric,
            };
          });
        }
      }

      return json({
        items,
        total: result.total,
        has_more: result.has_more,
        next_cursor: result.next_cursor,
      });
    }
  }

  if (pathname === "/api/warehouse/map") return json(await getWarehouseMap());
  if (pathname === "/api/stock-alerts" && method === "GET") return json(await getStockAlerts());
  if (pathname === "/api/stock-age" && method === "GET") return json(await getStockAge(searchParams.get("customer_code") ?? ""));

  // Relatórios (pages/reports.tsx): período filtrado na consulta, não na
  // tela. O ledger grava `data` em ISO; os pedidos, `created_at` Timestamp.
  if (pathname === "/api/reports/movements" && method === "GET") {
    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";
    if (!from || !to) return json({ message: "Informe from e to." }, 400);
    if (!firestore) return json({ items: [], capped: false });
    const snapshot = await getDocs(
      query(
        collection(firestore, collectionNames.movements),
        where("data", ">=", from),
        where("data", "<", to),
        orderBy("data", "desc"),
        fsLimit(EXPORT_HARD_CAP),
      ),
    );
    return json({
      items: snapshot.docs.map(normalizeDoc),
      capped: snapshot.size >= EXPORT_HARD_CAP,
    });
  }

  if (pathname === "/api/reports/requests" && method === "GET") {
    const from = searchParams.get("from") ?? "";
    const to = searchParams.get("to") ?? "";
    if (!from || !to) return json({ message: "Informe from e to." }, 400);
    if (!firestore) return json({ items: [], capped: false });
    const snapshot = await getDocs(
      query(
        collection(firestore, collectionNames.customerRequests),
        where("created_at", ">=", Timestamp.fromDate(new Date(from))),
        where("created_at", "<", Timestamp.fromDate(new Date(to))),
        orderBy("created_at", "desc"),
        fsLimit(EXPORT_HARD_CAP),
      ),
    );
    return json({
      items: snapshot.docs.map(normalizeDoc),
      capped: snapshot.size >= EXPORT_HARD_CAP,
    });
  }

  if (pathname === "/api/billing/price-list" && method === "GET") {
    const customer = clienteDaChamada(init) ?? LEGACY_CUSTOMER_CODE;
    if (!firestore) throw new Error("Firestore não configurado.");
    const ref = collection(firestore, collectionNames.priceList);
    // No cadastro legado os itens sem código pertencem ao primeiro cliente.
    const rows = await getDocs(customer === LEGACY_CUSTOMER_CODE ? ref : query(ref, where("customer_code", "==", customer)));
    const customerItems = rows.docs.map(normalizeDoc)
      .filter(item => item.archived !== true && (String(item.customer_code ?? "").trim() || LEGACY_CUSTOMER_CODE) === customer);
    const furnitureDetail = supportsFurniturePalletDetail(customer, LEGACY_CUSTOMER_CODE, customerItems);
    const items = customerItems
      .filter(item => !furnitureDetail || !isLegacyFurniturePieceLine(item))
      .sort((left, right) => String(left.item ?? "").localeCompare(String(right.item ?? ""), "pt-BR"));
    return json({ items, total: items.length, has_more: false });
  }

  if (pathname === "/api/billing/config" && method === "GET") {
    return json(await getBillingConfig(clienteDaChamada(init) ?? LEGACY_CUSTOMER_CODE));
  }

  if (pathname === "/api/billing/periods" && method === "GET") {
    const profile = await getCurrentProfile();
    // Os meses do cliente que a tela do Faturamento mostra (lib/active-customer.ts).
    const customer =
      profile.role === "cliente" ? String(profile.customer_code) : clienteDaChamada(init);
    if (!customer) throw new RouteError("A tela não disse o cliente do faturamento.", 400);
    const periods = await readLimited(
      collectionNames.periods,
      120,
      "competencia",
      "desc",
    );
    return json({
      items: periods.filter((period) => periodBelongsToCustomer(period, customer)),
    });
  }

  // Leitura de um registro operacional pelo id. Este roteador só lê: toda
  // gravação passa pelas Cloud Functions (functions-api.ts).
  const operationalEntityCollections: Record<string, string> = {
    "customer-requests": collectionNames.customerRequests,
    locations: collectionNames.locations,
    "stock-balances": collectionNames.stockBalances,
    inbound: collectionNames.inboundReceipts,
    "putaway/tasks": collectionNames.putawayTasks,
    "order-items": collectionNames.orderItems,
    "picking/tasks": collectionNames.pickTasks,
    "packing/tasks": collectionNames.packTasks,
    shipments: collectionNames.shipments,
  };
  const operationalEntityMatch = pathname.match(
    /^\/api\/(customer-requests|locations|stock-balances|inbound|putaway\/tasks|order-items|picking\/tasks|packing\/tasks|shipments)(?:\/([^/]+))?$/,
  );
  if (operationalEntityMatch) {
    const name = operationalEntityCollections[operationalEntityMatch[1]];
    const id = operationalEntityMatch[2];

    if (id && method === "GET") return json(await readItem(name, decodeURIComponent(id)));
  }

  return json({ message: "Rota Firebase não implementada", pathname }, 404);
}

export function installCloudApi() {
  if (window.__duteCloudApiInstalled) return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : input.toString(),
      window.location.origin,
    );

    if (!url.pathname.startsWith("/api/")) return originalFetch(input, init);

    try {
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase() as HttpMethod;
      // Rotas com backend em Cloud Functions são sempre atendidas por ele;
      // não existe fallback client-side para mutações do ledger.
      const functionsResponse = await callFunctionsApi(
        url.pathname,
        method,
        init,
        url.searchParams,
      );
      if (functionsResponse) return functionsResponse;

      return await route(url.pathname, method, url.searchParams, init);
    } catch (error) {
      if (firestoreSemConexao(error)) {
        // O `unavailable` do SDK que se acha offline também pede para acordá-lo.
        firestoreRespondeu(false);
        return json(corpoDaFalta(error), 503);
      }
      return json(
        {
          message:
            error instanceof Error
              ? error.message
              : "Erro ao acessar o Firebase.",
        },
        error instanceof RouteError ? error.status : 500,
      );
    }
  };

  window.__duteCloudApiInstalled = true;
}

declare global {
  interface Window {
    __duteCloudApiInstalled?: boolean;
  }
}
