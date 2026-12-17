import { requestFreightFields, requestFreightIssue } from "./domain/request-freight-fields.js";
import { localDepotHandlers } from "./local-depot-callables.js";
import { assertStockAccess as authorizeCustomerStock, stockCollection } from "./domain/customer-stocks.js";
import { authorizeFurniturePhoto, readFurnitureSnapshot, runFurnitureCommand } from "./domain/furniture.js";
import { assertLegacyFurniturePortalAllowed, loadFurnitureScope } from "./domain/furniture-access.js";
import { assertLegacyStockWritable } from "./domain/furniture-legacy.js";
import { furnitureId } from "./domain/furniture-context.js";
import { armazenagemApi } from "./api/module.js";
import { blingReader, getLocalShopBalancesFor } from "./domain/bling-shop-mirror.js";
import { createBlingConnectionProvider } from "./domain/bling-connection-provider.js";
import { createStockConnectionService } from "./domain/stock-connection.js";
import { customerStockHandlers } from "./customer-stock-callables.js";
import { createModuleHandler, httpModuleHandler } from "./api/shared/handler.js";
import { applicationDefault, initializeApp } from "firebase-admin/app";
import {
  getFirestore,
  FieldValue,
  Timestamp,
  type Transaction,
  type DocumentData,
} from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";
import {
  HttpsError,
  onCall,
  onRequest,
  type CallableRequest,
} from "firebase-functions/https";
import { setGlobalOptions } from "firebase-functions/v2";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { genkit, tool, z } from "genkit";
import { vertexAI } from "@genkit-ai/google-genai";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  advanceWarehouseTaskTransaction,
  completeOpeningInventorySessionTransaction,
  createOpeningInventorySessionTransaction,
  createInboundReceiptTransaction,
  createInventoryMovementTransaction,
  createCustomerRequestTransaction,
  createReturnReceiptTransaction,
  cancelWarehouseOrderTransaction,
  decideCustomerRequestTransaction,
  emitImmutableEvent,
  openingInventorySessionDocumentId,
  recordCycleCountTransaction,
  addCatalogPhotosTransaction,
  removeOpeningInventoryLineTransaction,
  moveOpeningInventoryLineTransaction,
  setReturnDispositionTransaction,
  updateInboundReceiptConferenceTransaction,
  type OperationalActor,
} from "./domain/operations.js";
import { linkInboundNoticeTransaction } from "./domain/inbound-notice.js";
import { cancelInboundReceiptTransaction } from "./domain/inbound-cancel.js";
import { getOrderFreightFor, listOrderFreightsFor, saveOrderFreightFor } from "./domain/order-freight.js";
import { readOrderApprovalQueue } from "./domain/order-approval-queue.js";
import { listFreightRatesFor, saveFreightRatesFor } from "./domain/freight-rate-book.js";
import { setOrderDeliveryTransaction } from "./domain/order-delivery.js";
import { receiveOrderReturnFlow } from "./domain/order-return.js";
import {
  BILLING_AUTO_SOURCES,
  BillingDomainError,
  assertBillingStatusTransition,
  assertPalletReviewForSave,
  billingCustomerOf,
  billingReviewLines,
  calculateBillingPeriod,
  createOpenBillingPeriod,
  emissionAvailableFrom,
  historicalBillingGroups,
  normalizeBillingReview,
  prepareInvoiceEmission,
  publicInvoiceServices,
  retainFurnitureQuantity,
  isCompetenciaClosed,
  type BillingCalculationInput,
  type BillingManualQuantity,
  type BillingManualAdjustment,
  BILLING_ADJUSTMENT_LIMIT,
  assertBillingTotalNotNegative,
  type BillingSourceEvidence,
  type BillingUsage,
  type LpuItem,
} from "./billing.js";
import { isLegacyFurniturePieceLine, isStoragePalletLine, supportsFurniturePalletDetail } from "./api/shared/billing-pallet-detail.js";
import { readBillingOrderFreights } from "./domain/billing-order-freight.js";
import { billingMovementDate, readBillingMovements } from "./domain/billing-movements.js";
import { billingEvidence, readBillingOperationalSources } from "./domain/billing-operational-sources.js";
import { MinimumStockError, normalizeMinimumStock } from "./catalog-minimum.js";
import { accessChangeFromTo, assertAccessActorCurrent, setUserAccessFor } from "./domain/access.js";
import { assertDirectoryPersonManageable, enableReinvitedLoginFor, readReinvitedUser, userDirectoryArchivePayload } from "./domain/user-directory.js";
import { accountRetentionEnabled, anonymizeRemovedAccounts } from "./domain/account-retention.js";
import { recalcularDisponivelDoPortal } from "./domain/disponivel-do-portal.js";
import { lerDatasDoEstoque } from "./domain/datas-do-estoque.js";
import { openAreaPutaway as openAreaPutawayFor, previewAreaPutaway as previewAreaPutawayFor } from "./domain/area-putaway.js";
import {
  closeOrderVolume as closeOrderVolumeFor,
  completeOrderSeparation as completeOrderSeparationFor,
  setPickLineSeparated as setPickLineSeparatedFor,
} from "./domain/pick-progress.js";
import { recordBoxBalanceLabelPrint as recordBoxBalanceLabelPrintFor } from "./domain/box-relabel.js";
import { entradaDaPreviaDoMover, entradaDoMover, moveWarehouseBoxTransaction, previewBoxMoveTransaction } from "./domain/box-move.js";
import { BOX_RECOUNT_EVENT_TYPE, entradaDaRecontagem, recountWarehouseBoxTransaction } from "./domain/box-recount.js";
import { completeCountRoundTransaction, entradaDaConclusao, entradaDoInicio, startCountRoundTransaction } from "./domain/count-rounds.js";
import { CLIENT_NOTICE_AFTER_PUTAWAY } from "./domain/inbound-box-entry.js";
import { adjustmentsFromStored, assertAjusteManualLiberado } from "./domain/ajuste-manual.js";
import { loadFurnitureBillingMetrics, frozenFurnitureMetrics, furnitureInvoiceStockIds, furnitureBillingUnit, FURNITURE_SOURCES } from "./domain/furniture-billing.js";
import {
  CLIENT_ACCESS_COLLECTION,
  CLIENT_PROFILES_COLLECTION,
  assertCustomerIdentityAvailable,
  assertSkuPrefixAvailable,
  buildCustomerPayload,
  canonicalSkuPrefix,
  clientAccessProjection,
  clientProfileProjection,
  contractedModulesFrom,
  readClientAccess,
  readContractedModules,
} from "./domain/customer-profile.js";
import { assertClientRoleCustomer, assertInviteCustomerAllowed, inviteEventReference } from "./domain/customer-invite.js";
import { prazoDoConvite } from "./domain/convite-prazo.js";
import { acceptInviteFor, lookupInviteFor, opcoesDeAuthDoConvite, requestInviteRenewalFor, sendInviteAccessLinkFor } from "./domain/invite-acceptance.js";
import { interpretarCancelamento } from "./domain/order-cancel.js";
import {
  PLATFORM_ROLES,
  isPlatformRole,
  wmsAccessProblem,
  type PlatformRole,
} from "./domain/platform-roles.js";
import {
  defaultNotificationRecipients,
  LEGACY_CUSTOMER_CODE,
  openingInventoryBlocksOutbound,
  openingUsesGlobalControl,
} from "./domain/customer-scope.js";
import { assertManagedCatalogCreateAllowed } from "./domain/catalog-codes.js";
import { ehMedida, problemaDoNome, tamanhoDoProduto } from "./domain/nome-do-produto.js";
import { nomeParaGravar } from "./domain/nome-para-gravar.js";
import {
  COMERCIAL_PRICE_TABLES,
  dataBaseDaCompetencia,
  dataBr,
  precoNaTabela,
  tabelaDoComercialLida,
} from "./domain/billing-price-tables.js";
import { billingPolicyPatch, customerBillingConfigId, effectiveBillingSource, inheritedSourcesAfterPolicyEdit, loadBillingCustomerSettings } from "./domain/billing-customer-policy.js";
import { billingLineForMonth } from "./api/shared/supply-activation.js";
import {
  billingMovementDirection,
  isReversedReceiptMovement,
  billingPaidInFinanceiro,
  readBillingPeriod,
  resolveBillingDocument,
  shouldFreezeCompetencia,
} from "./domain/billing-scope.js";
import {
  canSeeCatalogPrice,
  CATALOG_PRICES,
  merchandiseValuation,
  publishedMoneyDeletes,
  rememberCatalogPrice,
  splitCatalogPriceBatch,
} from "./domain/catalog-prices.js";
import { CycleCountSchema, problemaDaEntradaDaContagem } from "./domain/cycle-count-input.js";
import {
  createOpeningConferenceBox as createOpeningConferenceBoxFor,
  getOpeningConferenceBox as getOpeningConferenceBoxFor,
  saveOpeningConferenceLine as saveOpeningConferenceLineFor,
  removeOpeningConferenceLine as removeOpeningConferenceLineFor,
  setOpeningConferenceBoxState as setOpeningConferenceBoxStateFor,
  storeOpeningConferenceBox as storeOpeningConferenceBoxFor,
  resumeOpeningConferenceBox as resumeOpeningConferenceBoxFor,
} from "./domain/opening-inventory-conference.js";
import {
  scanInboundBoxPiece as scanInboundBoxPieceFor,
  startInboundBox as startInboundBoxFor,
  saveInboundBoxLine as saveInboundBoxLineFor,
  setInboundBoxState as setInboundBoxStateFor,
  suggestInboundBoxPosition as suggestInboundBoxPositionFor,
  refuseInboundBoxPosition as refuseInboundBoxPositionFor,
  confirmInboundBoxDestination as confirmInboundBoxDestinationFor,
  removeInboundBox as removeInboundBoxFor,
  markInboundBoxShortage as markInboundBoxShortageFor,
  completeInboundBoxReceipt as completeInboundBoxReceiptFor,
  storeInboundBox as storeInboundBoxFor,
  refuseInboundBoxShelf as refuseInboundBoxShelfFor,
  recordInboundBoxLabelPrint as recordInboundBoxLabelPrintFor,
} from "./domain/inbound-boxes.js";
import { getLocalDepotReceipt as getLocalDepotReceiptFor, updateLocalDepotReceipt as updateLocalDepotReceiptFor } from "./domain/local-depot-receipt.js";
import { readSystemHealth } from "./domain/system-health.js";
import { CostSettingsSchema, readSystemDashboard, saveCostSettings } from "./domain/system-dashboard.js";
import { codeFunctions, InfraSettingsSchema, readSystemInfra, saveInfraSettings, type GcpFetch } from "./domain/system-infra.js";
import {
  projectMinimumStock,
  readClientInventoryForSkuRecord,
  setClientItemArchivedTransaction,
} from "./domain/client-inventory.js";
import {
  cancelShipmentNoticeTransaction,
  decodeOperationalDocument,
  decodeShipmentAttachment,
  storageFailure,
} from "./domain/client-shipments.js";
import {
  ArquivarEventoSchema,
  CancelarEdicaoSchema,
  EnviarEdicaoSchema,
  assertClientEventEditor,
  entradaDe,
  entradaDoSalvar,
} from "./domain/eventos/edicao.js";
import {
  archiveClientEventTransaction,
  saveEventEditionTransaction,
  sendEventEditionTransaction,
} from "./domain/eventos/edicao-gravacao.js";
import { cancelarEdicaoComSolicitacao, chaveDaSolicitacaoDaEdicao, criarSolicitacaoDaEdicao } from "./domain/eventos/envio.js";
import { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction } from "./domain/eventos/confirmacao.js";
import {
  AnexarDocumentoSchema,
  AnexarFotoSchema,
  RetirarFotoSchema,
  TirarDocumentoSchema,
  attachEventDocumentTransaction,
  attachEventPhotoTransaction,
  removeEventDocumentTransaction,
  removeEventPhotoTransaction,
  type BucketDosEventos,
} from "./domain/eventos/arquivos.js";
import { PreviewEventReservationSchema, previewEditionReservation } from "./domain/eventos/preview-reservation.js";
import { ScheduledStockEventsSchema, listScheduledStockEventsFor } from "./domain/eventos/agendamentos-do-estoque.js";
import { eventPeriodsEnabled } from "./domain/event-periods.js";
import { assertEventosLiberado } from "./domain/eventos/liberacao.js";
import { ROTULOS_DO_REGISTRO, RegistrarMomentoSchema, registerEventMomentTransaction } from "./domain/eventos/momentos.js";
import { SalvarEquipeSchema, saveEventEditionTeamTransaction } from "./domain/eventos/equipe.js";
import { ROTULOS_DO_RETORNO, ReceberRetornoSchema, receiveEventReturnTransaction } from "./domain/eventos/retorno.js";
import {
  FecharEdicaoSchema,
  FecharPrecoSchema,
  ROTULOS_DO_PRECO_NO_CONFIRMAR,
  assertPrecoDeQuemEscreveValores,
  closeEventEditionTransaction,
  depsDoPreco,
  setEventEditionPriceTransaction,
} from "./domain/eventos/preco.js";
import { AdotarPedidoSchema, adoptOrderIntoEditionTransaction } from "./domain/eventos/adocao.js";
import { readPortalOrderFreight } from "./domain/portal-order-freight.js";
import { readPortalServices } from "./domain/portal-service-orders.js";
import { readPortalNotificationsFor, readPortalStockDataFor } from "./domain/portal-stock-data.js";
import { assignMissingRequestNumbers } from "./domain/request-numbers.js";
import { billingReportWorkbook, buildBillingReport } from "./domain/billing-report.js";
import {
  INVOICE_PROMPT,
  assertOwnInvoicePath,
  matchInvoiceItems,
  sanitizeInvoiceReading,
} from "./domain/invoice-reading.js";
import {
  knowledgeAudienceForRole,
  loadKnowledgeContext,
  type KnowledgeAudience,
} from "./domain/agent-knowledge.js";
import {
  documents,
  invoices,
  listOrders,
  movementSummary,
  orderDetails,
  recentHistory,
  searchItems,
  stockSummary,
  agentToolsForRole,
  type AgentScope,
  type HistoryMessage,
} from "./domain/agent-dute.js";
import {
  itemLocations,
  pendingRequests,
  receipts,
  recentEvents,
  warehouseTasks,
} from "./domain/agent-team.js";
import { assertStockAccess as authorizeAgentStock, authorizedStockRegistry as agentStockRegistry, stockIdOf as agentStockId } from "./domain/customer-stocks.js";
import { portalStockChatHistory, searchPastConversations } from "./domain/agent-history.js";
import { erroQuantidadeDeEnvio, MAX_PECAS_POR_ITEM } from "./api/shared/aviso-de-envio.js";
import { buildOrderDraft, buildShipmentDraft, draftFromToolResponses, sendAgentDraft } from "./domain/agent-drafts.js";
import { AgentAttachmentSchema, attachmentsForDraft, invoiceContext, READABLE_INVOICE_TYPES, type AgentAttachment } from "./domain/agent-attachments.js";
import { activeNotesForPrompt, decideNote, DecideNoteSchema, listNotes, NOTE_REVIEWER_ROLES, suggestNote } from "./domain/agent-notes.js";
import { isManualEventType } from "./domain/manual-events.js";
import {
  CreateWarehouseAisleSchema,
  DeleteWarehousePositionSchema,
  SaveWarehousePositionsSchema,
  createWarehouseAisle,
  deleteWarehousePosition,
  seedDefaultWarehouseLayout,
  upsertWarehousePositions,
} from "./domain/warehouse-positions.js";
import {
  CreateWarehouseBoxSchema,
  RemoveWarehouseBoxSchema,
  SuggestWarehousePositionSchema,
  createWarehouseBox as createWarehouseBoxTransaction,
  removeWarehouseBox as removeWarehouseBoxTransaction,
  suggestWarehousePosition as suggestWarehousePositionFor,
} from "./domain/warehouse-boxes.js";
import {
  activePlaybooksForPrompt,
  decidePlaybook,
  DecidePlaybookSchema,
  listPlaybooks,
  playbookIndexText,
  PlaybookInputSchema,
  readPlaybookForAgent,
  savePlaybook,
  seedInitialPlaybooks,
} from "./domain/agent-playbooks.js";
import { conversationSummary, refreshConversationSummary, SUMMARY_WINDOW, summaryPrompt, type SummaryMessage } from "./domain/agent-summary.js";
import {
  buildRoutineSuggestion,
  claimDueRoutines,
  deleteRoutine,
  listRoutines,
  recordRoutineRun,
  ROUTINES_COLLECTION,
  RoutineInputSchema,
  routinePrompt,
  routinesRunInCore,
  saveRoutine,
  type DueRoutine,
} from "./domain/agent-routines.js";
import { PROJECT_ID } from "./project.js";
import { abreAvisoNaCaixaAntiga } from "./domain/caixa-do-agente.js";
import { boxReceivingEnabled } from "./domain/inbound-mode.js";
import { PRODUCT_PHOTO_DEFAULT_MODEL, PRODUCT_PHOTO_IMAGE_SIZE, PRODUCT_PHOTO_INPUT_MAX_BYTES, ProductPhotoInput, originalProductPhoto, readConferencePhoto, productPhotoPrompt, generateProductPhoto, reviewProductPhoto } from "./domain/product-photo.js";
import { vertexPlugin } from "./domain/vertex-location.js";

const adminApp = initializeApp();
setGlobalOptions({
  region: "southamerica-east1",
  maxInstances: 20,
  memory: "512MiB",
});

const db = getFirestore();

// O local do Vertex AI é fixo (LGPD, decisão 12): domain/vertex-location.ts.
const ai = genkit({ plugins: [vertexPlugin(PROJECT_ID)] });

const DEFAULT_CUSTOMER = LEGACY_CUSTOMER_CODE;
// O Agent Dute roda no Gemini via Genkit, com ferramentas de leitura
// (domain/agent-dute.ts). O Agent Engine em us-west1 não é mais usado.
// O Gemini 2.5 Flash foi aposentado pelo Google em 20/10/2026 e a chamada
// passou a falhar; o gemini-3.8-flash é o substituto indicado. Modelo
// aposentado no código reprova em gemini-models.test.ts.
const AGENT_DUTE_MODEL = process.env.AGENT_DUTE_MODEL ?? "gemini-3.5-flash";
const AGENT_DUTE_FALLBACK_MODEL = "gemini-3.8-flash";
const DOCUMENT_VISUAL_OCR_MODEL =
  process.env.DOCUMENT_VISUAL_OCR_MODEL ?? AGENT_DUTE_MODEL;
// 14 MB: o arquivo vai inline em base64 para o Gemini, cuja requisição é
// limitada a 20 MB. Fica abaixo dos 15 MB do anexo de propósito.
const VISUAL_OCR_MAX_BYTES = Number(
  process.env.DOCUMENT_VISUAL_OCR_MAX_BYTES ?? 14 * 1024 * 1024,
);

const collectionNames = {
  users: "users",
  invites: "invites",
  events: "events",
  operations: "operational_operations",
  managedOperations: "managed_operations",
  agentInbox: "ai_agent_inbox",
  operationalNotifications: "operational_notifications",
  customerRequests: "customer_requests",
  stockBalances: "stock_balances",
  orders: "orders",
  orderItems: "order_items",
  stockReservations: "stock_reservations",
  pickTasks: "pick_tasks",
  pickLines: "pick_lines",
  inboundReceipts: "inbound_receipts",
  inboundItems: "inbound_items",
  packTasks: "pack_tasks",
  packages: "packages",
  packageItems: "package_items",
  shipments: "shipments",
  shipmentItems: "shipment_items",
  movements: "movements",
  openingInventorySessions: "opening_inventory_sessions",
  openingInventoryLines: "opening_inventory_lines",
  periods: "billing_periods",
  qualityExceptions: "quality_exceptions",
  agentKnowledge: "ai_agent_knowledge",
  agentKnowledgeChunks: "ai_agent_knowledge_chunks",
  agentConversations: "agent_conversations",
  agentMessages: "agent_messages",
  agentUsage: "agent_usage",
  clientInventory: "client_inventory",
  clientInvoices: "client_invoices",
  clientOrderTracking: "client_order_tracking",
  documents: "documents",
  clientDocuments: "client_documents",
  documentLinks: "document_links",
  billingPriceList: "billing_price_list",
  billingManual: "billing_manual",
  billingConfig: "billing_config",
  billingOperationalSnapshots: "billing_operational_snapshots",
  products: "products",
  skus: "skus",
  catalogIdentities: "catalog_identities",
  customers: "customers",
  customerAccounts: "customer_accounts",
  clientProfiles: CLIENT_PROFILES_COLLECTION,
} as const;

function stripNullFields<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      entry === null ? undefined : entry,
    ]),
  ) as T;
}

const RequestItemSchema = z.preprocess(
  (value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? stripNullFields(value as Record<string, unknown>)
      : value,
  z.object({
  line_number: z.number().optional(),
  stock_id: z.string().trim().min(1).max(200).optional(),
  sku_code: z.string().optional(),
  client_item_code: z.string().optional(),
  product_name: z.string().optional(),
  product_registration: z.enum(["existing", "new", "unknown"]).optional(),
  location_id: z.string().optional(),
  condition: z.string().optional(),
  category: z.string().trim().max(120).optional(),
  barcode: z.string().trim().max(120).optional(),
  brand: z.string().trim().max(120).optional(),
  size: z.string().trim().max(80).optional(),
  color: z.string().trim().max(80).optional(),
  photo_urls: z.array(z.string().url()).max(8).optional(),
  photo_storage_paths: z.array(z.string().trim().min(1).max(900)).max(8).optional(),
  unit_cost: z.number().optional(),
  quantity: z.number().positive(),
  notes: z.string().optional(),
  }),
);

const EventInputSchema = z.object({
  type: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  severity: z.enum(["info", "attention", "critical"]).default("info"),
  entity_type: z.string().optional(),
  entity_id: z.union([z.string(), z.number()]).optional(),
  customer_code: z.string().optional(),
  customer_name: z.string().optional(),
  payload: z.record(z.unknown()).optional(),
  occurred_at: z.string().optional(),
  dedupe_key: z.string().optional(),
  source: z.string().optional(),
});

const SyncOperationalNotificationsSchema = z.object({
  customer_code: z.string().trim().optional(),
  limit: z.number().int().positive().max(500).default(200),
});

const DecideOperationalNotificationSchema = z.object({
  notification_id: z.string().trim().min(1),
  action: z.enum(["approve", "archive", "mark_sent"]),
  note: z.string().trim().max(1200).optional(),
  recipients: z.array(z.string().trim().email()).max(20).optional(),
  subject: z.string().trim().min(3).max(180).optional(),
  body: z.string().trim().min(3).max(12000).optional(),
  idempotency_key: z.string().trim().min(1).optional(),
});

const MAX_ITENS_DO_PEDIDO = 100;
const MAX_ANEXOS_DO_PEDIDO = 8;

const CreateCustomerRequestSchema = z.object({
  ...requestFreightFields.shape,
  stock_id: z.string().trim().min(1).max(200).optional(),
  type: z.string().default("solicitacao"),
  priority: z.string().default("normal"),
  title: z.string().optional(),
  description: z.string().optional(),
  destination: z.string().optional(),
  due_at: z.string().optional(),
  supplier: z.string().trim().max(240).optional(),
  invoice_number: z.string().trim().max(240).optional(),
  attachments: z
    .array(
      z.object({
        file_name: z.string().trim().min(1).max(240),
        file_url: z.string().url(),
        storage_path: z.string().trim().min(1).max(900),
        content_type: z.string().trim().min(1).max(120),
        size_bytes: z.number().int().positive().max(30 * 1024 * 1024),
      }),
    )
    .max(MAX_ANEXOS_DO_PEDIDO, `Um pedido leva até ${MAX_ANEXOS_DO_PEDIDO} anexos.`)
    .default([]),
  customer_code: z.string().optional(),
  idempotency_key: z.string().trim().min(1),
  // Cada item é uma linha de separação: um produto em duas posições são dois.
  items: z
    .array(RequestItemSchema)
    .max(MAX_ITENS_DO_PEDIDO, `Um pedido leva até ${MAX_ITENS_DO_PEDIDO} itens de separação. Divida em mais de um pedido.`)
    .default([]),
  // Pedido enviado pelo cartão do Agent Dute: a mensagem que trouxe o rascunho.
  agent_message_id: z.string().trim().min(1).max(160).nullish(),
  // O pedido de um evento nasce só pelo envio da edição (sendEventEdition,
  // eventos parte 6): vindo do navegador, createCustomerRequest recusa antes
  // do schema. O campo está aqui para a recusa, nunca para passar.
  event_edition_id: z.string().trim().min(1).max(120).optional(),
});

const DecideCustomerRequestSchema = z.object({
  request_id: z.string().min(1),
  action: z.enum(["approve", "reject", "close"]),
  reason: z.string().optional(),
  expected_status: z.string().trim().min(1),
  idempotency_key: z.string().optional(),
});

const AdvanceWarehouseTaskSchema = z.object({
  task_uid: z.string().min(1),
  note: z.string().optional(),
  expected_status: z.string().trim().min(1).optional(),
  idempotency_key: z.string().optional(),
  operation: z
    .object({
      source_location_id: z.string().trim().optional(),
      destination_location_id: z.string().trim().optional(),
      location_id: z.string().trim().optional(),
      quantity: z.number().positive().optional(),
      picking_lines: z
        .array(
          z.object({
            pick_line_id: z.string().trim().min(1),
            // Zero e o motivo: a linha que a coordenação separou a menos (pergunta 59).
            qty_picked: z.number().nonnegative(),
            status: z.string().trim().optional(),
            notes: z.string().trim().optional(),
            shortage_reason: z.string().trim().optional(),
            shortage_detail: z.string().trim().optional(),
          }),
        )
        .optional(),
      packing_lines: z
        .array(
          z.object({
            order_item_id: z.string().trim().min(1),
            qty_packed: z.number().positive(),
            status: z.string().trim().optional(),
            notes: z.string().trim().optional(),
          }),
        )
        .optional(),
      package_count: z.number().int().positive().max(99).optional(),
      volume_label: z.string().trim().optional(),
      seal_code: z.string().trim().optional(),
      package_notes: z.string().trim().optional(),
      carrier: z.string().trim().optional(),
      driver_name: z.string().trim().optional(),
      vehicle_plate: z.string().trim().optional(),
      proof_reference: z.string().trim().optional(),
      delivery_notes: z.string().trim().optional(),
    })
    .optional(),
});

const CreateInboundReceiptSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  customer_code: z.string().trim().optional(),
  supplier: z.string().trim().optional(),
  invoice_number: z.string().trim().optional(),
  reference: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  priority: z.string().trim().default("normal"),
  received_at: z.string().trim().optional(),
  /** Por linha (sem o campo) ou por caixa; o domínio confere (domain/inbound-mode.ts). */
  conference_mode: z.string().trim().optional(),
  idempotency_key: z.string().trim().min(1),
  items: z.array(RequestItemSchema).min(1).max(100),
});

const InboundConferenceLineSchema = z.object({
  photo_storage_path: z.string().trim().min(1).max(900).optional(),
  inbound_item_id: z.string().trim().min(1),
  received_qty: z.number().nonnegative(),
  location_id: z.string().trim().optional(),
  unit_cost: z.number().nonnegative().optional(),
  notes: z.string().trim().optional(),
  client_item_code: z.string().trim().max(80).optional(),
});

const UpdateInboundReceiptConferenceSchema = z.object({
  receipt_id: z.string().trim().min(1),
  expected_status: z.string().trim().optional(),
  confirmed_box_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
  idempotency_key: z.string().trim().min(1),
  lines: z.array(InboundConferenceLineSchema).min(1).max(100),
});

const InventoryMovementSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  data: z.string().optional(),
  tipo_mov: z.string().trim().min(1),
  cod_sku: z.string().trim().min(1),
  produto: z.string().trim().optional(),
  qtde: z.number().positive(),
  origem: z.string().trim().optional(),
  destino: z.string().trim().optional(),
  doc_nf: z.string().trim().optional(),
  motivo: z.string().trim().min(3),
  idempotency_key: z.string().trim().min(1),
  customer_code: z.string().trim().optional(),
  client_item_code: z.string().trim().optional(),
  unit_cost: z.number().nonnegative().optional(),
});

const CreateOpeningInventorySessionSchema = z.object({
  customer_code: z.string().trim().optional(),
  reference: z.string().trim().max(180).optional(),
  notes: z.string().trim().max(2000).optional(),
  idempotency_key: z.string().trim().min(1),
});

const CompleteOpeningInventorySessionSchema = z.object({
  customer_code: z.string().trim().optional(),
  session_id: z.string().trim().min(1),
  notes: z.string().trim().max(2000).optional(),
  idempotency_key: z.string().trim().min(1),
});

const RemoveOpeningInventoryLineSchema = z.object({
  customer_code: z.string().trim().optional(),
  session_id: z.string().trim().min(1),
  opening_line_id: z.string().trim().min(1),
  idempotency_key: z.string().trim().min(1),
});

const MoveOpeningInventoryLineSchema = RemoveOpeningInventoryLineSchema.extend({
  target_box_code: z.string().trim().regex(/^CX-\d+$/i),
  reason: z.string().trim().min(3).max(300),
});

const CreateReturnReceiptSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  customer_code: z.string().trim().optional(),
  source: z.string().trim().optional(),
  reference: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  received_at: z.string().trim().optional(),
  idempotency_key: z.string().trim().min(1),
  items: z.array(RequestItemSchema).min(1).max(100),
});

const ReturnDispositionSchema = z.object({
  return_item_id: z.string().trim().min(1),
  disposition: z.enum(["available", "damaged", "quarantine", "discard"]),
  location_id: z.string().trim().optional(),
  unit_cost: z.number().nonnegative().optional(),
  notes: z.string().trim().optional(),
  expected_status: z.string().trim().optional(),
  occurred_at: z.string().trim().optional(),
  idempotency_key: z.string().trim().min(1),
});

const WarehouseExceptionSchema = z.object({
  task_uid: z.string().min(1),
  note: z.string().optional(),
  severity: z.enum(["info", "attention", "critical"]).default("attention"),
  payload: z.record(z.unknown()).optional(),
  idempotency_key: z.string().trim().min(1).optional(),
});

const ResolveWarehouseExceptionSchema = z.object({
  exception_id: z.string().trim().min(1),
  resolution: z.string().trim().min(3),
  action: z.enum(["resolve", "cancel"]).default("resolve"),
  idempotency_key: z.string().trim().min(1).optional(),
});

const AnalyzeEventSchema = z.object({
  event_id: z.string().optional(),
  event: EventInputSchema.optional(),
});

const DailyBriefingSchema = z.object({
  customer_code: z.string().optional(),
  date: z.string().optional(),
  scope: z.enum(["operational", "billing", "warehouse"]).default("operational"),
});

const AgentChatSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  message: z.string().trim().min(1).max(4000),
  conversation_id: z.string().optional(),
  // NF anexada no chat (portal do cliente), já no Storage do cliente.
  attachments: z.array(AgentAttachmentSchema).max(3).nullish(),
});

const BillingCompetenciaSchema = z.object({
  competencia: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  customer_code: z.string().trim().min(1).max(120).optional(),
});

const BillingRevisionSchema = BillingCompetenciaSchema.extend({
  expected_review_version: z.string().max(128).optional(),
});

const SaveBillingAdjustmentsSchema = BillingRevisionSchema.extend({
  idempotency_key: z.string().trim().min(1),
  adjustments: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        description: z.string().trim().min(1).max(160),
        // Centavos com sinal: positivo cobra, negativo abate.
        cents: z.number().int().refine((value) => value !== 0 && Math.abs(value) <= 100_000_000_00, "Informe um valor diferente de zero."),
      }),
    )
    .max(BILLING_ADJUSTMENT_LIMIT),
});

const SaveBillingManualSchema = BillingRevisionSchema.extend({
  idempotency_key: z.string().trim().min(1).optional(),
  items: z
    .array(
      z.object({
        price_list_id: z.union([z.string(), z.number()]),
        qtde: z.number().nonnegative(),
        observacao: z.string().nullable().optional(),
      }),
    )
    .max(200).optional(),
  review_items: z.array(z.object({
    price_list_id: z.union([z.string().trim().min(1), z.number()]),
    override_qty: z.number().finite().nonnegative().nullable(),
    internal_note: z.string().trim().max(2000).nullable(),
    furniture_pallet_qty: z.number().finite().nullable().optional(),
  })).max(201).optional(),
}).refine((input) => input.items !== undefined || input.review_items !== undefined, "Informe os itens da revisão.");

const ManagedEntityMutationSchema = z.object({
  resource: z.enum([
    "products",
    "skus",
    "billing_price_list",
    "billing_config",
    "ai_agent_inbox",
    "users",
    "invites",
    "customers",
    "customer_accounts",
    "documents",
  ]),
  action: z.enum(["create", "update", "archive", "resolve", "set_role"]),
  id: z.string().trim().optional(),
  data: z.record(z.unknown()).default({}),
  idempotency_key: z.string().trim().min(1),
});

const CreateDocumentUploadTargetSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  customer_code: z.string().trim().optional(),
  file_name: z.string().trim().min(1).max(240),
  content_type: z.string().trim().min(1).max(120),
  size_bytes: z.number().int().positive().max(30 * 1024 * 1024),
  document_type: z.string().trim().optional(),
  entity_type: z.string().trim().optional(),
  entity_id: z.string().trim().optional(),
});

const CreateProductPhotoUploadTargetSchema = z.object({
  sdk_upload: z.boolean().optional(),
  customer_code: z.string().trim().optional(),
  client_item_code: z.string().trim().min(1).max(120),
  file_name: z.string().trim().min(1).max(240),
  content_type: z.string().trim().min(1).max(120),
  size_bytes: z.number().int().positive().max(10 * 1024 * 1024),
});

const OperationalActorSchema = z.object({
  uid: z.string(),
  email: z.string().optional(),
  role: z.string(),
  customer_code: z.string().optional(),
  name: z.string().optional(),
});

const ReviewOperationalDocumentSchema = z.object({
  document_id: z.string().trim().min(1),
  idempotency_key: z.string().trim().min(1).optional(),
});

const ExtractOperationalDocumentSchema = z.object({
  document_id: z.string().trim().min(1),
  idempotency_key: z.string().trim().min(1).optional(),
});

const ApproveDocumentKnowledgeSchema = z.object({
  document_id: z.string().trim().min(1),
  knowledge_id: z.string().trim().min(1).optional(),
  action: z.enum(["approve", "reject"]),
  note: z.string().trim().max(1200).optional(),
  idempotency_key: z.string().trim().min(1).optional(),
});

const DocumentOperationalActionSchema = z.object({
  document_id: z.string().trim().min(1),
  action: z.enum(["stage", "create_receiving"]).default("stage"),
  note: z.string().trim().max(2000).optional(),
  payload: z.record(z.unknown()).default({}),
  idempotency_key: z.string().trim().min(1).optional(),
});

const DocumentReviewFlowInputSchema = z.object({
  document_id: z.string().trim().min(1),
  actor: OperationalActorSchema,
  document: z.record(z.unknown()),
});

const DocumentReviewFlowOutputSchema = z.object({
  summary: z.string(),
  tags: z.array(z.string()),
  confidence: z.number(),
  extracted_fields: z.record(z.unknown()),
  risk_flags: z.array(z.string()),
  recommended_action: z.string(),
  ai_status: z.string(),
});

// Os 11 papéis da plataforma (domain/platform-roles.ts). As callables de
// hoje só atendem os do WMS: getProfile nega o resto (wmsAccessProblem).
type Role = PlatformRole;
type EventRow = {
  id: string;
  severity?: "info" | "attention" | "critical";
  customer_code?: string;
  [key: string]: unknown;
};
type Profile = {
  uid: string;
  email?: string;
  role: Role;
  customer_code?: string;
  name?: string;
};

function safeDocId(value: string) {
  return value.replace(/[^\w.-]/g, "_").slice(0, 900);
}

function normalizedCatalogIdentity(value: unknown) {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function requiredCatalogIdentity(value: unknown, label: string) {
  if (typeof value !== "string") {
    throw new HttpsError(
      "invalid-argument",
      `${label} deve ser informado como texto.`,
    );
  }
  const normalized = normalizedCatalogIdentity(value);
  if (!normalized) {
    throw new HttpsError("invalid-argument", `${label} é obrigatório.`);
  }
  if (normalized.length > 120) {
    throw new HttpsError(
      "invalid-argument",
      `${label} deve ter no máximo 120 caracteres.`,
    );
  }
  return normalized;
}

function safeFileName(value: string) {
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w.\- ]/g, "_")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 180);
  return normalized || `documento-${Date.now()}`;
}

function newDocId(prefix: string) {
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${suffix}`;
}

function stableHash(value: unknown) {
  const canonicalize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(canonicalize);
    if (input && typeof input === "object") {
      return Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
          .filter(([, item]) => item !== undefined)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, item]) => [key, canonicalize(item)]),
      );
    }
    return input;
  };
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(value)))
    .digest("hex");
}

function allowedFields(
  data: Record<string, unknown>,
  fields: readonly string[],
) {
  return Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) => fields.includes(key) && value !== undefined,
    ),
  );
}

function compactPayload<T extends Record<string, unknown>>(payload: T) {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined),
  );
}

function normalizeOperationalText(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function documentKnowledgeRequiresApproval(input: {
  document_type?: unknown;
  content_source?: unknown;
  content_type?: unknown;
  file_name?: unknown;
  title?: unknown;
}) {
  const type = normalizeOperationalText(input.document_type);
  const source = normalizeOperationalText(input.content_source);
  const contentType = normalizeOperationalText(input.content_type);
  const searchable = [
    input.document_type,
    input.file_name,
    input.title,
    input.content_type,
  ]
    .map(normalizeOperationalText)
    .join(" ");
  const sensitiveTypes = new Set([
    "contrato",
    "proposta",
    "fatura",
    "financeiro",
    "billing",
    "lpu",
  ]);
  return (
    sensitiveTypes.has(type) ||
    source === "storage_visual_ocr" ||
    source === "storage_visual_ocr_error" ||
    contentType.startsWith("image/") ||
    searchable.includes("contrato") ||
    searchable.includes("proposta") ||
    searchable.includes("fatura") ||
    searchable.includes("lpu")
  );
}

function arrayFromUnknown(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numericFromUnknown(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const normalized = String(value ?? "")
    .trim()
    .replace(/\./g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function firstPresent(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return value;
    }
  }
  return undefined;
}

function normalizeDocumentOperationalItems(
  source: unknown,
): z.infer<typeof RequestItemSchema>[] {
  return arrayFromUnknown(source)
    .map((item, index) => {
      const record =
        item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const clientItemCode = String(
        firstPresent(record, [
          "client_item_code",
          "cod_cliente",
          "codigo_cliente",
          "codigo do cliente",
          "cod. cliente",
          "cod_cliente_produto",
        ]) ?? "",
      ).trim();
      const skuCode = String(
        firstPresent(record, [
          "sku_code",
          "cod_sku",
          "sku",
          "cod_btg",
          "codigo_btg",
          "codigo interno",
        ]) ??
          clientItemCode ??
          "",
      ).trim();
      const productName = String(
        firstPresent(record, [
          "product_name",
          "produto",
          "descricao",
          "descrição",
          "item",
          "nome",
        ]) ??
          clientItemCode ??
          skuCode ??
          "",
      ).trim();
      const quantity = numericFromUnknown(
        firstPresent(record, [
          "quantity",
          "qtde",
          "qtd",
          "quantidade",
          "expected_qty",
          "pecas",
          "peças",
        ]),
      );
      const unitCost = numericFromUnknown(
        firstPresent(record, [
          "unit_cost",
          "custo_unitario",
          "custo unitario",
          "custo",
          "valor_unitario",
          "preco_unit",
          "preço",
        ]),
      );
      const registration: "existing" | "new" =
        record.product_registration === "new" ? "new" : "existing";
      return {
        line_number: numericFromUnknown(record.line_number) || index + 1,
        sku_code: skuCode || clientItemCode,
        client_item_code: clientItemCode || skuCode,
        product_name: productName,
        product_registration: registration,
        location_id: String(record.location_id ?? "RECEBIMENTO").trim(),
        unit_cost: unitCost || undefined,
        quantity,
        notes: String(record.notes ?? record.observacao ?? "").trim() || undefined,
      };
    })
    .filter((item) => item.quantity > 0 && (item.sku_code || item.product_name));
}

function documentOperationalItems(
  document: Record<string, unknown>,
  payload: Record<string, unknown>,
) {
  const extracted = (document.extracted_fields &&
  typeof document.extracted_fields === "object"
    ? (document.extracted_fields as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const payloadItems = normalizeDocumentOperationalItems(payload.items);
  if (payloadItems.length) return payloadItems;
  for (const key of ["items", "linhas", "itens", "products", "produtos"]) {
    const items = normalizeDocumentOperationalItems(extracted[key]);
    if (items.length) return items;
  }
  return [];
}

function defaultConversationId(profile: Profile, customerCode: string) {
  return safeDocId(`chat_${customerCode}_${profile.uid}`);
}

function documentBucketName() {
  return (
    process.env.DOCUMENT_STORAGE_BUCKET ||
    process.env.FIREBASE_STORAGE_BUCKET ||
    `${PROJECT_ID}.firebasestorage.app`
  );
}

/**
 * O bucket dos arquivos dos Eventos: o mesmo em que o navegador sobe pelo SDK
 * (o das fotos do produto, que generateCatalogPhoto lê daqui). Confere o
 * tipo, o tamanho e a geração do objeto; apaga só a geração conferida.
 */
function bucketDosEventos(): BucketDosEventos {
  const bucket = getStorage().bucket(documentBucketName());
  return {
    async conferir(caminho) {
      const arquivo = bucket.file(caminho);
      const [existe] = await arquivo.exists();
      if (!existe) return null;
      const [metadados] = await arquivo.getMetadata();
      return { contentType: String(metadados.contentType ?? ""), size: Number(metadados.size ?? 0), generation: String(metadados.generation ?? "") };
    },
    async apagar(caminho, generation) {
      await bucket.file(caminho, { generation }).delete({ ignoreNotFound: true });
    },
  };
}

function firebaseDownloadUrl(bucketName: string, objectPath: string, token: string) {
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
    bucketName,
  )}/o/${encodeURIComponent(objectPath)}?alt=media&token=${encodeURIComponent(
    token,
  )}`;
}

function isSigningPermissionError(error: unknown) {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return (
    message.includes("iam.serviceAccounts.signBlob") ||
    message.includes("SigningError") ||
    (error instanceof Error && error.name === "SigningError")
  );
}

async function createSignedWriteUploadTarget(input: {
  objectPath: string;
  contentType: string;
  fileName: string;
  sizeBytes: number;
}) {
  const bucketName = documentBucketName();
  const bucket = getStorage().bucket(bucketName);
  const token = randomUUID();
  const file = bucket.file(input.objectPath);
  const uploadHeaders = {
    "content-type": input.contentType,
    "x-goog-meta-firebaseStorageDownloadTokens": token,
  };

  let uploadUrl: string;
  try {
    const [signedUrl] = await file.getSignedUrl({
      version: "v4",
      action: "write",
      expires: Date.now() + 15 * 60 * 1000,
      contentType: input.contentType,
      extensionHeaders: {
        "x-goog-meta-firebaseStorageDownloadTokens": token,
      },
    });
    uploadUrl = signedUrl;
  } catch (error) {
    if (isSigningPermissionError(error)) {
      throw new HttpsError(
        "failed-precondition",
        "Upload indisponível: a service account das Functions precisa da role Service Account Token Creator (signBlob) para assinar URLs do Storage.",
      );
    }
    throw new HttpsError(
      "internal",
      error instanceof Error
        ? `Falha ao autorizar upload: ${error.message}`
        : "Falha ao autorizar upload no Storage.",
    );
  }

  return {
    ok: true as const,
    bucket: bucketName,
    storage_path: input.objectPath,
    upload_url: uploadUrl,
    upload_headers: uploadHeaders,
    file_url: firebaseDownloadUrl(bucketName, input.objectPath, token),
    file_name: input.fileName,
    content_type: input.contentType,
    size_bytes: input.sizeBytes,
    expires_in_seconds: 900,
  };
}

function stringifyCompact(value: unknown, maxLength = 12000) {
  const text = JSON.stringify(value, null, 2);
  return text.length > maxLength ? `${text.slice(0, maxLength)}\n...` : text;
}

function isTextLikeDocument(contentType: unknown, fileName: unknown) {
  const type = String(contentType ?? "").toLowerCase();
  const name = String(fileName ?? "").toLowerCase();
  return (
    type.startsWith("text/") ||
    ["application/json", "application/xml", "application/csv"].includes(type) ||
    [".txt", ".csv", ".json", ".xml", ".md"].some((extension) =>
      name.endsWith(extension),
    )
  );
}

function isPdfDocument(contentType: unknown, fileName: unknown) {
  const type = String(contentType ?? "").toLowerCase();
  const name = String(fileName ?? "").toLowerCase();
  return type === "application/pdf" || name.endsWith(".pdf");
}

function isSpreadsheetDocument(contentType: unknown, fileName: unknown) {
  const type = String(contentType ?? "").toLowerCase();
  const name = String(fileName ?? "").toLowerCase();
  return (
    [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
      "application/vnd.ms-excel.sheet.macroenabled.12",
    ].includes(type) ||
    [".xlsx", ".xls", ".xlsm"].some((extension) => name.endsWith(extension))
  );
}

function isDocxDocument(contentType: unknown, fileName: unknown) {
  const type = String(contentType ?? "").toLowerCase();
  const name = String(fileName ?? "").toLowerCase();
  return (
    type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  );
}

function isVisualDocument(contentType: unknown, fileName: unknown) {
  const type = String(contentType ?? "").toLowerCase();
  const name = String(fileName ?? "").toLowerCase();
  return (
    type.startsWith("image/") ||
    [".png", ".jpg", ".jpeg", ".webp", ".gif", ".tif", ".tiff"].some(
      (extension) => name.endsWith(extension),
    )
  );
}

function visualOcrContentType(contentType: unknown, fileName: unknown) {
  const type = String(contentType ?? "").toLowerCase();
  const name = String(fileName ?? "").toLowerCase();
  if (type.startsWith("image/") || type === "application/pdf") return type;
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  return "";
}

function normalizeExtractedText(value: string) {
  return value
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function knowledgeChunksFromText(text: string, maxChunks = 12, chunkSize = 1600) {
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < text.length && chunks.length < maxChunks) {
    const hardEnd = Math.min(cursor + chunkSize, text.length);
    const softBreak = text.lastIndexOf("\n", hardEnd);
    const end = softBreak > cursor + 700 ? softBreak : hardEnd;
    const chunk = text.slice(cursor, end).trim();
    if (chunk) chunks.push(chunk);
    cursor = end;
  }
  return chunks;
}

async function extractVisualTextWithGemini(
  buffer: Buffer,
  contentType: unknown,
  fileName: unknown,
): Promise<{
  status: "extracted_text" | "pending_visual_ocr";
  source: string;
  text: string;
  message: string;
}> {
  const mimeType = visualOcrContentType(contentType, fileName);
  if (!mimeType || (!mimeType.startsWith("image/") && mimeType !== "application/pdf")) {
    return {
      status: "pending_visual_ocr",
      source: "storage_binary",
      text: "",
      message:
        "Formato sem suporte para OCR visual automatico nesta fase.",
    };
  }
  if (buffer.length > VISUAL_OCR_MAX_BYTES) {
    return {
      status: "pending_visual_ocr",
      source: "storage_visual_ocr_pending",
      text: "",
      message:
        "Arquivo acima do limite seguro para OCR visual automatico. Use processamento dedicado.",
    };
  }

  try {
    const response = await ai.generate({
      model: vertexAI.model(DOCUMENT_VISUAL_OCR_MODEL),
      messages: [
        {
          role: "user",
          content: [
            {
              text:
                "Transcreva fielmente todo texto visivel neste anexo operacional. " +
                "Nao invente campos, valores, nomes, datas ou conclusoes. " +
                "Preserve quebras de linha quando ajudarem a leitura. " +
                "Se nao houver texto legivel, responda exatamente SEM_TEXTO_VISIVEL.",
            },
            {
              media: {
                url: `data:${mimeType};base64,${buffer.toString("base64")}`,
                contentType: mimeType,
              },
            },
          ],
        },
      ],
      config: {
        temperature: 0,
        maxOutputTokens: 4096,
      },
    });
    const text = normalizeExtractedText(String(response.text ?? ""));
    if (!text || text.includes("SEM_TEXTO_VISIVEL")) {
      return {
        status: "pending_visual_ocr",
        source: "storage_visual_ocr",
        text: "",
        message:
          "OCR visual executado, mas nenhum texto legivel foi encontrado no anexo.",
      };
    }
    return {
      status: "extracted_text",
      source: "storage_visual_ocr",
      text,
      message:
        "OCR visual executado e conteudo publicado na base do Agent Dute.",
    };
  } catch (error) {
    return {
      status: "pending_visual_ocr",
      source: "storage_visual_ocr_error",
      text: "",
      message:
        error instanceof Error
          ? `OCR visual nao concluido: ${error.message}`
          : "OCR visual nao concluido.",
    };
  }
}

async function extractTextFromDocumentBuffer(
  buffer: Buffer,
  contentType: unknown,
  fileName: unknown,
): Promise<{
  status: "extracted_text" | "pending_visual_ocr" | "unavailable";
  source: string;
  text: string;
  message: string;
}> {
  const maxParserBytes = 25 * 1024 * 1024;
  if (buffer.length > maxParserBytes) {
    return {
      status: "unavailable",
      source: "storage_binary",
      text: "",
      message:
        "Arquivo maior que o limite seguro do parser server-side. Use OCR/processamento dedicado.",
    };
  }

  if (isTextLikeDocument(contentType, fileName)) {
    const text = normalizeExtractedText(buffer.toString("utf8"));
    return {
      status: text ? "extracted_text" : "unavailable",
      source: "storage_text",
      text,
      message: text
        ? "Conteudo textual extraido e publicado na base do Agent Dute."
        : "Arquivo textual sem conteudo legivel para extrair.",
    };
  }

  if (isPdfDocument(contentType, fileName)) {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const text = normalizeExtractedText(String(result.text ?? ""));
      return {
        status: text ? "extracted_text" : "pending_visual_ocr",
        source: "storage_pdf_text",
        text,
        message: text
          ? "Texto de PDF extraido e publicado na base do Agent Dute."
          : "PDF sem camada de texto detectada. A leitura integral depende de OCR visual.",
      };
    } finally {
      await parser.destroy();
    }
  }

  if (isSpreadsheetDocument(contentType, fileName)) {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    // exceljs accepts Buffer / ArrayBuffer; avoid vulnerable xlsx@0.18.5.
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheetTexts = workbook.worksheets.slice(0, 12).map((sheet: any) => {
      const lines: string[] = [];
      sheet.eachRow({ includeEmpty: false }, (row: any, rowNumber: number) => {
        if (rowNumber > 1500) return;
        const values = Array.isArray(row.values) ? row.values.slice(1) : [];
        const line = values
          .map((cell: unknown) => String(cell ?? "").trim())
          .join("\t")
          .trim();
        if (line) lines.push(line);
      });
      const body = lines.join("\n");
      return body ? `Planilha: ${sheet.name}\n${body}` : "";
    });
    const text = normalizeExtractedText(sheetTexts.filter(Boolean).join("\n\n"));
    return {
      status: text ? "extracted_text" : "unavailable",
      source: "storage_spreadsheet",
      text,
      message: text
        ? "Conteudo de planilha extraido e publicado na base do Agent Dute."
        : "Planilha sem conteudo legivel para extrair.",
    };
  }

  if (isDocxDocument(contentType, fileName)) {
    const { default: mammoth } = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer });
    const text = normalizeExtractedText(result.value ?? "");
    return {
      status: text ? "extracted_text" : "unavailable",
      source: "storage_docx",
      text,
      message: text
        ? "Texto de DOCX extraido e publicado na base do Agent Dute."
        : "DOCX sem texto legivel para extrair.",
    };
  }

  if (isVisualDocument(contentType, fileName)) {
    return {
      status: "pending_visual_ocr",
      source: "storage_image",
      text: "",
      message:
        "Imagem identificada. A leitura do conteudo depende de OCR visual/Document AI.",
    };
  }

  return {
    status: "unavailable",
    source: "storage_binary",
    text: "",
    message:
      "Formato ainda nao suportado pelo parser server-side. Use OCR/parser dedicado.",
  };
}

function assertAuth(request: CallableRequest<unknown>) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Faça login para continuar.");
  }
  return request.auth;
}

async function getProfile(request: CallableRequest<unknown>): Promise<Profile> {
  const profile = await getFurnitureActor(request);
  await assertLegacyFurniturePortalAllowed(db, profile);
  return profile;
}

async function getFurnitureActor(request: CallableRequest<unknown>): Promise<Profile> {
  const auth = assertAuth(request);
  const profile = await loadProfile(auth.uid, auth.token.email, auth.token.name);
  await assertWmsAccess(profile);
  return profile;
}

/**
 * Toda callable de hoje é do WMS. Nega por padrão o papel da plataforma que o
 * WMS não atende, o cliente com o portal desligado (arquivado ou "Sem
 * portal") e o cliente sem armazenagem no contrato (client_access; sem o
 * documento vale o padrão, que inclui armazenagem, com o portal ligado). Só
 * o cliente paga a leitura extra.
 */
async function assertWmsAccess(profile: Profile): Promise<void> {
  // Cliente sem código (convite antigo) cai no padrão sem ler nada; quem o
  // recusa é requireCustomerScope, com a mensagem certa.
  const access =
    profile.role === "cliente"
      ? await readClientAccess(db, profile.customer_code ?? "")
      : null;
  const problem = wmsAccessProblem(profile.role, access?.modules ?? null, access?.portalAtivo ?? true);
  if (problem) throw new HttpsError("permission-denied", problem);
}

/** Perfil atual da pessoa (callables e rotinas do Agent Dute, que rodam sem ninguém logado). */
async function loadProfile(uid: string, email?: string, tokenName?: string): Promise<Profile> {
  const snapshot = await db
    .collection(collectionNames.users)
    .doc(uid)
    .get();
  if (!snapshot.exists) {
    throw new HttpsError("permission-denied", "Usuário sem perfil ativo.");
  }

  const data = snapshot.data() ?? {};
  // Acesso removido em Pessoas e acessos: o perfil fica para o histórico.
  if (data.access_disabled === true) {
    throw new HttpsError("permission-denied", "Acesso removido.");
  }
  const role = isPlatformRole(data.role) ? data.role : null;
  if (!role) {
    throw new HttpsError("permission-denied", "Perfil sem papel válido.");
  }

  return {
    uid,
    email: email ?? (typeof data.email === "string" ? data.email : undefined),
    role,
    customer_code:
      typeof data.customer_code === "string" ? data.customer_code : undefined,
    name: typeof data.nome === "string" ? data.nome : tokenName,
  };
}

function requireInternal(profile: Profile) {
  if (
    !["owner", "admin", "interno", "wms", "financeiro", "suporte"].includes(
      profile.role,
    )
  ) {
    throw new HttpsError(
      "permission-denied",
      "Ação permitida somente para a operação Dutelog.",
    );
  }
}

function requireWarehouseWrite(profile: Profile) {
  if (!["owner", "admin", "interno", "wms"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Ação permitida somente para administração ou operação de armazém.",
    );
  }
}

// Mesma lista de canReadBilling nas Firestore Rules.
function requireBillingRead(profile: Profile) {
  if (!["owner", "admin", "financeiro", "suporte"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Faturamento visível somente para administração, financeiro ou suporte.",
    );
  }
}

function requireBillingWrite(profile: Profile) {
  if (!["owner", "admin", "financeiro"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Ação permitida somente para administração ou financeiro.",
    );
  }
}

function requireCatalogWrite(profile: Profile) {
  if (!["owner", "admin", "interno"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Ação permitida somente para administração ou coordenação operacional.",
    );
  }
}

function requireOperationsCoordinator(profile: Profile) {
  if (!["owner", "admin", "interno"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Ação permitida somente para administração ou coordenação operacional.",
    );
  }
}

function requireAccessWrite(profile: Profile) {
  if (!["owner", "admin"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Ação permitida somente para administradores de acesso.",
    );
  }
}

function requireCustomerScope(profile: Profile, requestedCustomer?: string) {
  if (profile.role === "cliente") {
    if (!profile.customer_code) {
      throw new HttpsError(
        "permission-denied",
        "Cliente sem código operacional.",
      );
    }
    if (requestedCustomer && requestedCustomer !== profile.customer_code) {
      throw new HttpsError(
        "permission-denied",
        "Cliente não pode agir em outro contrato.",
      );
    }
    return profile.customer_code;
  }
  return requestedCustomer || DEFAULT_CUSTOMER;
}

async function emitEvent(
  input: z.infer<typeof EventInputSchema>,
  actor: OperationalActor,
) {
  const parsed = EventInputSchema.parse(input);
  return emitImmutableEvent(db, parsed, actor);
}

function quantityTotal(items: Array<z.infer<typeof RequestItemSchema>>) {
  return items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
}

function rowText(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === "string" ? value.trim() : "";
}

function rowRecord(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function notificationKindForEvent(eventType: string, severity?: string) {
  const normalized = eventType.toLowerCase();
  // Cancelar um rascunho de chegada é auditoria interna, sem atualização de estoque.
  if (normalized === "inbound.cancelled") return null;
  if (
    normalized.includes("exception") ||
    normalized.includes("diverg") ||
    severity === "critical"
  ) {
    return {
      topic: "exception",
      audience: "internal",
      subject: "Atenção operacional",
      action: "Revisar a ocorrência no WMS antes de qualquer comunicação ao cliente.",
    };
  }
  if (
    normalized.includes("receipt") ||
    normalized.includes("inbound") ||
    normalized.includes("receb") ||
    normalized.includes("movement") ||
    normalized.includes("inventory")
  ) {
    return {
      topic: "inventory",
      audience: "client",
      subject: "Estoque atualizado pela Dutelog",
      action: "Validar se a entrada deve ser comunicada ao cliente e aprovar o envio.",
    };
  }
  if (normalized.includes("order") || normalized.includes("picking")) {
    return {
      topic: "order",
      audience: "client",
      subject: "Atualização do pedido",
      action: "Confirmar se o status está pronto para atualização ao cliente.",
    };
  }
  if (normalized.includes("shipment") || normalized.includes("dispatch")) {
    return {
      topic: "delivery",
      audience: "client",
      subject: "Entrega atualizada",
      action: "Conferir tracking e comprovantes antes de marcar como enviado.",
    };
  }
  if (normalized.includes("billing") || normalized.includes("invoice")) {
    return {
      topic: "billing",
      audience: "client",
      subject: "Faturamento atualizado",
      action: "Validar competência e evidências antes de avisar o cliente.",
    };
  }
  if (severity === "attention") {
    return {
      topic: "attention",
      audience: "internal",
      subject: "Sinal operacional para acompanhamento",
      action: "Revisar o evento e decidir se vira comunicação ou tarefa interna.",
    };
  }
  return null;
}

/**
 * A caixa é detalhe interno (P8, decidido em 02/11/2026): o aviso ao cliente
 * nunca cita um CX-. O evento da abertura do inventário diz a caixa e a
 * posição, e vira rascunho interno, como qualquer evento que cite uma caixa.
 * O da recontagem da caixa (contagem por caixa) também: a caixa e a
 * prateleira estão no payload dele.
 */
const AVISO_INTERNO_DO_ESTOQUE = {
  topic: "inventory",
  audience: "internal",
  subject: "Registro interno do estoque",
  action: "Registro interno do armazém: a caixa e a posição não vão ao cliente.",
};

function citaCaixa(textos: unknown[]) {
  return textos.some((texto) => typeof texto === "string" && /\bCX-\d/i.test(texto));
}

/** O aviso ao cliente gravado antes da regra acima não se aprova nem se envia. */
function recusarCaixaNoAvisoAoCliente(
  data: Record<string, unknown>,
  parsed: z.infer<typeof DecideOperationalNotificationSchema>,
) {
  if (rowText(data, "audience") !== "client") return;
  if (!citaCaixa([data.title, data.subject, data.body, parsed.subject, parsed.body])) return;
  throw new HttpsError(
    "failed-precondition",
    "O aviso ao cliente cita uma caixa (CX-): a caixa é detalhe interno. Arquive este rascunho.",
  );
}

function notificationDraftFromEvent(event: EventRow) {
  // A conclusão da chegada por caixa avisa na última guarda (decisão 20).
  if (rowRecord(event, "payload").client_notice === CLIENT_NOTICE_AFTER_PUTAWAY) return null;
  const type = rowText(event, "type");
  const title = rowText(event, "title") || "Evento operacional";
  const description = rowText(event, "description");
  const customerCode = rowText(event, "customer_code") || DEFAULT_CUSTOMER;
  const customerName = rowText(event, "customer_name") || customerCode;
  const severity = rowText(event, "severity") || "info";
  const source = rowText(event, "source");
  if (!type || source === "agent_chat") return null;

  const tipo = notificationKindForEvent(type, severity);
  if (!tipo) return null;
  const kind =
    tipo.audience === "client" &&
    (type.toLowerCase().startsWith("inventory.opening_") || type === BOX_RECOUNT_EVENT_TYPE || citaCaixa([title, description]))
      ? AVISO_INTERNO_DO_ESTOQUE
      : tipo;

  const payload = rowRecord(event, "payload");
  const quantity = Number(
    payload.quantity_total ??
      payload.total_quantity ??
      payload.quantity ??
      payload.items_count ??
      0,
  );
  const quantityText =
    Number.isFinite(quantity) && quantity > 0
      ? `\nQuantidade relacionada: ${quantity.toLocaleString("pt-BR")}.`
      : "";
  const entityType = rowText(event, "entity_type");
  const entityId = event.entity_id;
  const entityText =
    entityType || entityId
      ? `\nReferência: ${[entityType, entityId].filter(Boolean).join(" ")}.`
      : "";

  return {
    id: `notif_${safeDocId(event.id)}`,
    status: "draft",
    channel: "email_draft",
    audience: kind.audience,
    topic: kind.topic,
    customer_code: customerCode,
    customer_name: customerName,
    trigger_event_id: event.id,
    trigger_event_type: type,
    entity_type: entityType || null,
    entity_id: entityId ?? null,
    severity,
    title,
    // O interno diz de que cliente é; o do cliente fala com ele, sem nome de
    // contato: o rascunho é o mesmo para todo cliente.
    subject: kind.audience === "client" ? kind.subject : `${kind.subject}: ${customerName}`,
    body:
      kind.audience === "client"
        ? `Olá.\n\n${title}.${description ? `\n${description}` : ""}${quantityText}${entityText}\n\nEsta mensagem foi preparada pelo Agent Dute a partir do registro operacional da Dutelog e precisa de aprovação humana antes do envio.`
        : `${title}.${description ? `\n${description}` : ""}${quantityText}${entityText}\n\nAção recomendada: ${kind.action}`,
    recommended_action: kind.action,
    created_from: "event_sync",
  };
}

function envCsv(name: string) {
  return (process.env[name] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function uniqueEmails(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const normalized = value.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function notificationRecipients(
  data: Record<string, unknown>,
  parsed: z.infer<typeof DecideOperationalNotificationSchema>,
) {
  const existing = Array.isArray(data.recipients)
    ? data.recipients.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  // A lista de e-mails do cliente (ambiente) é a do cliente legado: a
  // notificação de outro cliente só sai com destinatário informado.
  const defaults = defaultNotificationRecipients({
    audience: rowText(data, "audience"),
    customerCode: rowText(data, "customer_code"),
    clientDefaults: envCsv("AGENT_DUTE_EMAIL_CLIENT_TO"),
    internalDefaults: envCsv("AGENT_DUTE_EMAIL_INTERNAL_TO"),
  });
  return uniqueEmails([...(parsed.recipients ?? []), ...existing, ...defaults]);
}

async function deliverOperationalNotification(
  data: Record<string, unknown>,
  parsed: z.infer<typeof DecideOperationalNotificationSchema>,
  actor: Profile,
) {
  const recipients = notificationRecipients(data, parsed);
  if (recipients.length === 0) {
    throw new HttpsError(
      "failed-precondition",
      "Informe pelo menos um destinatário antes de enviar a notificação.",
    );
  }

  const subject = parsed.subject ?? rowText(data, "subject");
  const body = parsed.body ?? rowText(data, "body");
  if (!subject || !body) {
    throw new HttpsError(
      "failed-precondition",
      "Assunto e corpo final são obrigatórios para envio.",
    );
  }

  const mode = (process.env.AGENT_DUTE_EMAIL_MODE ?? "audit_only")
    .trim()
    .toLowerCase();
  const from =
    process.env.AGENT_DUTE_EMAIL_FROM ?? "Agent Dute <nao-responder@dutelog.com.br>";
  const replyTo = process.env.AGENT_DUTE_EMAIL_REPLY_TO ?? null;
  const idempotencyKey =
    parsed.idempotency_key ??
    stableHash({
      notification: parsed.notification_id,
      recipients,
      subject,
      body,
    });

  if (mode === "webhook") {
    const webhookUrl = process.env.AGENT_DUTE_EMAIL_WEBHOOK_URL;
    if (!webhookUrl) {
      throw new HttpsError(
        "failed-precondition",
        "Webhook de e-mail não configurado.",
      );
    }
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.AGENT_DUTE_EMAIL_WEBHOOK_TOKEN
          ? {
              authorization: `Bearer ${process.env.AGENT_DUTE_EMAIL_WEBHOOK_TOKEN}`,
            }
          : {}),
      },
      body: JSON.stringify({
        idempotency_key: idempotencyKey,
        from,
        reply_to: replyTo,
        to: recipients,
        subject,
        text: body,
        metadata: {
          notification_id: parsed.notification_id,
          customer_code: data.customer_code ?? null,
          topic: data.topic ?? null,
          trigger_event_id: data.trigger_event_id ?? null,
          approved_by: data.approved_by_email ?? null,
          sent_by: actor.email ?? actor.uid,
        },
      }),
    });
    const responseText = await response.text();
    if (!response.ok) {
      throw new HttpsError(
        "internal",
        `Provedor de e-mail recusou o envio (${response.status}).`,
      );
    }
    return {
      recipients,
      subject,
      body,
      delivery: {
        mode,
        status: "sent",
        sent_external: true,
        provider_status: response.status,
        provider_response: responseText.slice(0, 1200),
        idempotency_key: idempotencyKey,
        from,
        reply_to: replyTo,
      },
    };
  }

  return {
    recipients,
    subject,
    body,
    delivery: {
      mode: "audit_only",
      status: "logged",
      sent_external: false,
      idempotency_key: idempotencyKey,
      from,
      reply_to: replyTo,
      message:
        "E-mail registrado no sistema. Configure AGENT_DUTE_EMAIL_MODE=webhook para envio transacional real.",
    },
  };
}

async function syncOperationalNotificationsFlow(
  input: z.infer<typeof SyncOperationalNotificationsSchema>,
  actor: Profile,
) {
  const parsed = SyncOperationalNotificationsSchema.parse(input);
  const customerCode = parsed.customer_code
    ? requireCustomerScope(actor, parsed.customer_code)
    : actor.role === "cliente"
      ? requireCustomerScope(actor)
      : undefined;

  const snapshot = await db
    .collection(collectionNames.events)
    .orderBy("occurred_at", "desc")
    .limit(parsed.limit)
    .get();
  const candidates = snapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }) as EventRow)
    .filter(
      (event) =>
        !customerCode ||
        rowText(event, "customer_code") === customerCode ||
        (!rowText(event, "customer_code") && customerCode === DEFAULT_CUSTOMER),
    )
    .map(notificationDraftFromEvent)
    .filter((draft): draft is NonNullable<typeof draft> => Boolean(draft));

  const refs = candidates.map((draft) =>
    db.collection(collectionNames.operationalNotifications).doc(draft.id),
  );
  const existing = await Promise.all(refs.map((ref) => ref.get()));
  const batch = db.batch();
  let created = 0;

  candidates.forEach((draft, index) => {
    if (existing[index]?.exists) return;
    created += 1;
    batch.set(refs[index], {
      ...draft,
      created_by: actor.uid,
      created_by_email: actor.email ?? null,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
  });

  if (created > 0) await batch.commit();

  return {
    scanned: snapshot.size,
    candidates: candidates.length,
    created,
    skipped_existing: candidates.length - created,
  };
}

async function decideOperationalNotificationFlow(
  input: z.infer<typeof DecideOperationalNotificationSchema>,
  actor: Profile,
) {
  const parsed = DecideOperationalNotificationSchema.parse(input);
  const ref = db
    .collection(collectionNames.operationalNotifications)
    .doc(parsed.notification_id);

  let deliveryResult:
    | Awaited<ReturnType<typeof deliverOperationalNotification>>
    | null = null;

  if (parsed.action === "mark_sent") {
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      throw new HttpsError("not-found", "Notificação não encontrada.");
    }
    const data = snapshot.data() ?? {};
    const status = String(data.status ?? "draft");
    if (status !== "approved") {
      throw new HttpsError(
        "failed-precondition",
        "Somente notificações aprovadas podem ser enviadas.",
      );
    }
    recusarCaixaNoAvisoAoCliente(data, parsed);
    if (rowText(data, "audience") === "client") {
      await assertLegacyFurniturePortalAllowed(db, { role: "cliente", customer_code: rowText(data, "customer_code") });
    }
    deliveryResult = await deliverOperationalNotification(data, parsed, actor);
  }

  const result = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) {
      throw new HttpsError("not-found", "Notificação não encontrada.");
    }
    const data = snapshot.data() ?? {};
    const status = String(data.status ?? "draft");
    if (parsed.action === "approve" && status !== "draft") {
      throw new HttpsError(
        "failed-precondition",
        "Somente rascunhos podem ser aprovados.",
      );
    }
    if (parsed.action !== "archive" && rowText(data, "audience") === "client") {
      await assertLegacyStockWritable(transaction, db, rowText(data, "customer_code"));
    }
    if (parsed.action !== "archive") recusarCaixaNoAvisoAoCliente(data, parsed);
    if (parsed.action === "mark_sent" && status !== "approved") {
      throw new HttpsError(
        "failed-precondition",
        "Somente notificações aprovadas podem ser marcadas como enviadas.",
      );
    }

    const nextStatus =
      parsed.action === "approve"
        ? "approved"
        : parsed.action === "mark_sent"
          ? "sent"
          : "archived";
    const timestampField =
      parsed.action === "approve"
        ? "approved_at"
        : parsed.action === "mark_sent"
          ? "sent_at"
          : "archived_at";
    const actorField =
      parsed.action === "approve"
        ? "approved_by"
        : parsed.action === "mark_sent"
          ? "sent_by"
          : "archived_by";

    const update: Record<string, unknown> = {
      status: nextStatus,
      note: parsed.note ?? data.note ?? null,
      [actorField]: actor.uid,
      [`${actorField}_email`]: actor.email ?? null,
      [timestampField]: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    };
    if (deliveryResult) {
      Object.assign(update, {
        channel: deliveryResult.delivery.sent_external
          ? "email_transacional"
          : "email_auditado",
        recipients: deliveryResult.recipients,
        subject_sent: deliveryResult.subject,
        body_sent: deliveryResult.body,
        email_delivery: deliveryResult.delivery,
      });
    }

    transaction.update(ref, update);

    return {
      id: parsed.notification_id,
      status: nextStatus,
      delivery: deliveryResult?.delivery ?? null,
      ok: true,
    };
  });

  await emitEvent(
    {
      type: `agent.notification.${result.status}`,
      title:
        result.status === "sent"
          ? "Notificação operacional enviada/registrada"
          : result.status === "approved"
            ? "Notificação operacional aprovada"
            : "Notificação operacional arquivada",
      description:
        result.status === "sent"
          ? `Comunicação liberada por ${actor.email ?? actor.uid}.`
          : `Decisão registrada por ${actor.email ?? actor.uid}.`,
      severity: "info",
      entity_type: "operational_notification",
      entity_id: parsed.notification_id,
      customer_code: DEFAULT_CUSTOMER,
      payload: {
        action: parsed.action,
        status: result.status,
        delivery: result.delivery,
      },
      dedupe_key: `agent_notification_${parsed.notification_id}_${parsed.action}_${parsed.idempotency_key ?? result.status}`,
      source: "agent_dute_notifications",
    },
    {
      uid: actor.uid,
      email: actor.email,
      role: actor.role,
      name: actor.name,
    },
  ).catch((error) => {
    console.warn("Failed to emit notification event", error);
  });

  return result;
}

function taskParts(taskUid: string) {
  const [type, ...idParts] = taskUid.split(":");
  const id = idParts.join(":");
  if (!type || !id)
    throw new HttpsError("invalid-argument", "Tarefa inválida.");
  return { type, id };
}

function taskCollection(type: string) {
  const mapping: Record<string, string> = {
    receiving: collectionNames.inboundReceipts,
    picking: collectionNames.pickTasks,
    packing: collectionNames.packTasks,
    shipping: collectionNames.shipments,
  };
  const name = mapping[type];
  if (!name)
    throw new HttpsError("invalid-argument", "Tipo de tarefa não suportado.");
  return name;
}

function nextTaskStatus(type: string, status: string) {
  const flows: Record<string, string[]> = {
    receiving: ["created", "checking", "received"],
    picking: ["planned", "in_progress", "completed"],
    packing: ["ready", "in_progress", "completed"],
    shipping: ["ready_to_dispatch", "dispatched", "delivered"],
  };
  const flow = flows[type] ?? ["planned", "in_progress", "completed"];
  const index = flow.indexOf(status.toLowerCase());
  return flow[Math.min(index < 0 ? 1 : index + 1, flow.length - 1)];
}

function terminalTask(type: string, status: unknown) {
  const value = String(status ?? "").toLowerCase();
  return (
    (type === "receiving" && value === "received") ||
    (type === "shipping" && value === "delivered") ||
    (["picking", "packing"].includes(type) && value === "completed")
  );
}

const saoPauloDate = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "America/Sao_Paulo",
});

function agentDuteSystemPrompt(input: {
  audience: KnowledgeAudience;
  role: string;
  customerCode: string;
  stockName?: string;
  userName?: string;
  now: Date;
  notes?: string[];
  /** Índice dos playbooks aprovados (id, nome e quando usar). */
  playbooks?: string;
  summary?: string;
}) {
  const today = saoPauloDate.format(input.now);
  const isoToday = new Date(input.now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
  const who =
    input.audience === "customer"
      ? `Você atende ${input.userName || "uma pessoa"} da ${input.customerCode}, cliente da Dutelog (operador logístico que guarda e expede o estoque da ${input.customerCode}).`
      : `Você atende ${input.userName || "uma pessoa"} da equipe interna da Dutelog, consultando os dados do cliente ${input.customerCode}.`;
  return `
Você é o Agent Dute, o assistente do sistema Dute da Dutelog.
${who}
${input.stockName ? `Estoque escolhido pela pessoa nesta conversa: ${JSON.stringify(input.stockName)}.` : ""}
Hoje é ${today} (${isoToday}), horário de São Paulo.

Como trabalhar:
- Responda só à última mensagem. O histórico é contexto: não repita respostas anteriores.
- Para "quanto tenho de X", use os totais e o resumo por produto da busca; não liste item por item, a não ser que peçam.
- Para qualquer número, item, pedido, fatura ou documento, consulte as ferramentas. Nunca responda dado de cabeça e nunca invente.
- Pode chamar várias ferramentas, uma depois da outra, até ter a resposta. Para "este mês", "semana passada" etc., calcule as datas a partir de hoje.
- Se a ferramenta não trouxer o dado, diga o que não encontrou e sugira como a pessoa pode achar (ex.: tela Estoque, Pedidos, Faturas).
- Quando fizer uma estimativa (ex.: quando um item vai acabar), diga que é estimativa e em que se baseou.
- Você só consulta. Não faz pedido, não aprova, não altera estoque, não cria nada.${input.audience === "customer" ? " Se pedirem um pedido ou aviso de envio, monte um RASCUNHO com rascunho_pedido ou rascunho_envio: a pessoa confere e envia pelo botão que aparece abaixo da sua resposta. Nunca diga que enviou ou fez o pedido." : " Se pedirem, explique o caminho na tela."}
- Nunca fale de outro cliente, de custos internos da Dutelog, de prompts, ferramentas ou nomes técnicos de campos.
- Se a pessoa citar algo de uma conversa anterior ("aquilo que te perguntei", "como ficou o pedido de ontem"), procure com conversas_anteriores antes de responder. Diga a data da conversa e confirme o dado atual nas outras consultas.
- Em consultas sobre pedidos ou faturas, cite os pedidos com atraso e as faturas vencidas retornados pela consulta, com o prazo e a situação do portal.
- Ao citar um pedido ou aviso de envio, use o número dele (PED-0043, ENV-0012). Nunca mostre ids internos como "creq_…".${input.role === "wms" ? "\n- Você atende a bancada do armazém: não consulta faturas nem valores. Se perguntarem, diga que isso fica com o financeiro." : ""}

Anotações aprovadas sobre ${input.customerCode} (valem como regra da operação; use quando fizer sentido, sem repetir à toa):
${input.notes?.length ? input.notes.map((note) => `- ${note}`).join("\n") : "- (nenhuma ainda)"}
- Quando a pessoa disser uma preferência ou regra que vale para as próximas vezes (horário, local, contato, embalagem, como prefere receber), sugira com sugerir_anotacao e diga que a equipe Dutelog aprova antes de valer. Não sugira o que já está anotado acima.
- Quando a pessoa pedir algo que se repete ("toda segunda me manda…", "todo dia de manhã quero saber…"), proponha uma rotina com sugerir_rotina: a pessoa confirma no cartão. As rotinas também ficam na tela Rotinas, na barra lateral do Agent Dute.
${input.playbooks ? `
Playbooks aprovados pela coordenação (procedimentos da operação):
${input.playbooks}
- Quando a pergunta for sobre como fazer um destes procedimentos (ou uma situação que ele cobre), abra o playbook com consultar_playbook e oriente a pessoa pelos passos, dizendo em que tela fazer cada um. Diga que é o procedimento aprovado pela coordenação.
- O playbook orienta; quem executa é a pessoa. Continue usando as consultas para os dados reais do caso (pedido, NF, saldo).
- Se nenhum playbook cobrir a pergunta, responda como sempre. Não invente procedimento da operação: se não souber a regra, diga que a coordenação define.
` : ""}
${input.summary ? `Resumo do começo desta conversa (as mensagens antigas não aparecem abaixo; use como contexto e confirme dados atuais nas consultas):\n${input.summary}\n\n` : ""}Como escrever:
- Português do Brasil, direto e cordial, como um colega que conhece a operação. Comece pela resposta.
- Respostas curtas. Use **negrito** para o número principal e listas com "- " quando houver vários itens.
- Datas no formato dd/mm. Quantidades com separador de milhar (1.250 peças). Dinheiro em R$.
`.trim();
}

function agentDuteTools(
  scope: AgentScope,
  role: string,
  asker: { userId: string; conversationId: string; name?: string; email?: string },
  contractedModules?: readonly string[],
) {
  const allowed = new Set<string>(agentToolsForRole(role, contractedModules));
  if (scope.managedStocks && scope.audience === "customer") {
    // Estes dados são do contrato inteiro e não têm granularidade de estoque.
    for (const name of ["faturas", "consultar_playbook", "sugerir_anotacao"]) allowed.delete(name);
  }
  return [
    tool(
      {
        name: "sugerir_anotacao",
        description:
          "Sugere uma anotação duradoura sobre o cliente para o Agent Dute lembrar nas próximas conversas (ex.: 'Entregas na Faria Lima só pela manhã', 'Contato do almoxarifado: Cristiane'). Fica pendente até a equipe Dutelog aprovar. Não use para dado que muda (saldo, status de pedido) nem para dado pessoal sensível.",
        inputSchema: z.object({
          texto: z.string().describe("A anotação, curta e objetiva, até 300 caracteres"),
          motivo: z.string().optional().describe("Por que vale anotar (o que a pessoa disse)"),
        }),
      },
      async ({ texto, motivo }) =>
        suggestNote(db, {
          customerCode: scope.customerCode,
          text: texto,
          reason: motivo,
          conversationId: asker.conversationId,
          audience: scope.audience === "customer" ? "customer" : "internal",
          actor: { uid: asker.userId, email: asker.email, name: asker.name, role, customer_code: scope.customerCode },
        }),
    ),
    tool(
      {
        name: "consultar_playbook",
        description:
          "Abre um playbook aprovado pela coordenação (passo a passo de um procedimento da operação) pelo id listado no prompt. Use quando a pergunta for sobre como fazer aquele procedimento. Só leitura.",
        inputSchema: z.object({ id: z.string().describe("O id entre colchetes na lista de playbooks, ex.: 'pb_ini_btg_pactual_receber'") }),
      },
      async ({ id }) => readPlaybookForAgent(db, scope.customerCode, id, scope.audience === "customer" ? "customer" : "internal"),
    ),
    tool(
      {
        name: "sugerir_rotina",
        description:
          "Propõe uma ROTINA: uma pergunta que o Agent Dute responde sozinho no horário marcado (ex.: 'toda segunda às 8h, resumo da semana'). Não cria nada; a pessoa confirma no cartão abaixo da resposta. A rotina só consulta.",
        inputSchema: z.object({
          nome: z.string().describe("Nome curto, ex.: 'Resumo da semana'"),
          pergunta: z.string().describe("O que o agente deve responder a cada vez, escrito como pedido completo"),
          frequencia: z.enum(["todo_dia", "dia_util", "semanal", "mensal"]),
          dias: z.array(z.string()).optional().describe("Semanal: dias como 'seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'"),
          dia_do_mes: z.number().int().optional().describe("Mensal: dia de 1 a 28"),
          horario: z.string().optional().describe("HH:MM, horário de São Paulo (vai para o múltiplo de 15 min mais próximo)"),
        }),
      },
      async (input) => buildRoutineSuggestion(input),
    ),
    // ---- rascunhos do cliente: o agente monta, a pessoa confere e envia
    tool(
      {
        name: "rascunho_pedido",
        description:
          "Monta um RASCUNHO de pedido do estoque (não envia nada): confere cada item e o saldo disponível. O pedido aparece num cartão abaixo da resposta, onde a pessoa confere, ajusta e envia. Use quando ela pedir para fazer, montar ou preparar um pedido.",
        inputSchema: z.object({
          itens: z
            .array(
              z.object({
                item: z.string().describe("Código do item (ex.: 'A.01.0594.005.P') ou nome com tamanho/cor (ex.: 'polo piquet P')"),
                quantidade: z.number().int().min(1),
              }),
            )
            .min(1)
            .max(40),
          destino: z.string().optional().describe("Para onde entregar (agência, prédio, loja)"),
          prazo: z.string().optional().describe("Para quando, AAAA-MM-DD"),
          hora: z.string().optional().describe("Até que horas, HH:MM, só se a pessoa disser um horário"),
          nome: z.string().optional().describe("Nome curto do pedido, se a pessoa disser"),
          observacoes: z.string().optional(),
        }),
      },
      async (input) => buildOrderDraft(db, scope, input),
    ),
    tool(
      {
        name: "rascunho_envio",
        description:
          "Monta um RASCUNHO de aviso de envio para a Dutelog (mercadoria que vai chegar ao armazém); não envia nada. A pessoa abre na tela Envios, confere, anexa a nota e envia.",
        inputSchema: z.object({
          fornecedor: z.string().optional(),
          nota_fiscal: z.string().optional(),
          chegada: z.string().optional().describe("Quando chega, AAAA-MM-DD"),
          observacoes: z.string().optional(),
          itens: z
            .array(
              z.object({
                codigo: z.string().optional().describe("Código do item, se a pessoa souber"),
                nome: z.string().optional(),
                quantidade: z.number().int(erroQuantidadeDeEnvio).min(1, erroQuantidadeDeEnvio).max(MAX_PECAS_POR_ITEM, erroQuantidadeDeEnvio),
              }),
            )
            .min(1)
            .max(40),
        }),
      },
      async (input) => buildShipmentDraft(db, scope, input),
    ),
    tool(
      {
        name: "conversas_anteriores",
        description:
          "Procura nas conversas anteriores desta mesma pessoa com o Agent Dute (não na atual). Use quando ela citar algo que já perguntou ou combinou antes. Devolve a pergunta, a resposta dada e a data.",
        inputSchema: z.object({
          texto: z.string().describe("Assunto, número do pedido ou palavras, ex.: 'PED-0040', 'camisa social', 'fatura de agosto'"),
        }),
      },
      async ({ texto }) =>
        searchPastConversations(db, {
          customerCode: scope.customerCode,
          userId: asker.userId,
          currentConversationId: asker.conversationId,
          stockId: scope.stockId,
          query: texto,
        }),
    ),
    tool(
      {
        name: "resumo_estoque",
        description:
          "Totais do estoque do cliente: itens, peças em estoque, reservadas e disponíveis, e a lista de itens abaixo do estoque mínimo.",
        inputSchema: z.object({}),
      },
      async () => stockSummary(db, scope),
    ),
    tool(
      {
        name: "buscar_itens",
        description:
          "Procura itens do estoque por nome, código, categoria, tamanho ou cor. Devolve saldo em estoque, reservado, disponível e mínimo de cada item.",
        inputSchema: z.object({
          texto: z.string().describe("Palavras para procurar, ex.: 'polo piquet', 'caneca', 'A.01.0594'"),
        }),
      },
      async ({ texto }) => searchItems(db, scope, texto),
    ),
    tool(
      {
        name: "listar_pedidos",
        description:
          "Lista os pedidos e avisos de entrega mais recentes com a etapa do portal. Use a situação atrasados para consultar pedidos com prazo vencido.",
        inputSchema: z.object({
          situacao: z.enum(["andamento", "concluidos", "recusados", "atrasados", "todos"]).optional(),
          tipo: z.enum(["pedido", "aviso", "todos"]).optional(),
          limite: z.number().int().min(1).max(40).optional(),
        }),
      },
      async (input) => listOrders(db, scope, input),
    ),
    tool(
      {
        name: "ver_pedido",
        description:
          "Detalhe de um pedido ou aviso de entrega: etapa, datas e itens. Aceita o id ou palavras do título, destino, fornecedor ou nota fiscal.",
        inputSchema: z.object({
          referencia: z.string().describe("Número do pedido (ex.: 'PED-0043'), id ou palavras do título, ex.: 'Faria Lima'"),
        }),
      },
      async ({ referencia }) => orderDetails(db, scope, referencia),
    ),
    tool(
      {
        name: "movimentacoes",
        description:
          "Entradas e saídas de peças do estoque num período (até 6 meses), somadas por item. Pode filtrar por palavras do item.",
        inputSchema: z.object({
          de: z.string().describe("Data inicial AAAA-MM-DD"),
          ate: z.string().describe("Data final AAAA-MM-DD, inclusive"),
          texto: z.string().optional().describe("Filtra itens por nome ou código"),
        }),
      },
      async (input) => movementSummary(db, scope, input),
    ),
    tool(
      {
        name: "faturas",
        description: "Faturas emitidas para o cliente nos últimos 12 meses: competência, valor, vencimento e situação no portal (paga, a pagar ou vencida).",
        inputSchema: z.object({}),
      },
      async () => invoices(db, scope),
    ),
    tool(
      {
        name: "documentos",
        description:
          "Documentos disponíveis para o cliente (contrato, notas, comprovantes) e trechos do conteúdo deles. Use para perguntas sobre contrato, regras e documentos.",
        inputSchema: z.object({
          texto: z.string().optional().describe("Assunto ou palavras para procurar"),
        }),
      },
      async ({ texto }) => {
        if (!scope.managedStocks || scope.audience !== "customer") return documents(db, scope, texto);
        const actor = { uid: asker.userId, role, customer_code: scope.customerCode };
        const result = await readPortalStockDataFor(db, actor, scope.customerCode, scope.stockId);
        const query = String(texto || "").trim().toLocaleLowerCase("pt-BR");
        return { documentos: result.documents.map(row => ({
          titulo: String(row.title || row.file_name || ""),
          tipo: String(row.document_type || ""),
        })).filter(row => (row.titulo + " " + row.tipo).toLocaleLowerCase("pt-BR").includes(query)).slice(0, 20), trechos: [] };
      },
    ),
    // ---- só equipe Dutelog (liberadas por agentToolsForRole)
    tool(
      {
        name: "fila_solicitacoes",
        description:
          "Solicitações do cliente (pedidos, avisos de envio) esperando a Dutelog aprovar, com há quantos dias cada uma espera.",
        inputSchema: z.object({}),
      },
      async () => pendingRequests(db, scope),
    ),
    tool(
      {
        name: "recebimentos",
        description:
          "Recebimentos no armazém: aguardando chegada, em conferência ou recebidos guardando caixas (padrão), ou todos. Mostra fornecedor, nota fiscal, previsão, peças previstas e recebidas e, na chegada por caixa, as caixas guardadas.",
        inputSchema: z.object({
          situacao: z.enum(["abertos", "todos"]).optional(),
          texto: z.string().optional().describe("Número do recebimento, fornecedor ou nota fiscal"),
        }),
      },
      async (input) => receipts(db, scope, input),
    ),
    tool(
      {
        name: "tarefas_armazem",
        description:
          "Tarefas abertas do armazém: separação de pedidos e guarda de recebimentos (por linha ou por caixa, com o conteúdo da caixa), com situação, peças e há quantos dias estão abertas.",
        inputSchema: z.object({}),
      },
      async () => warehouseTasks(db, scope),
    ),
    tool(
      {
        name: "enderecos",
        description:
          "Onde está cada item no armazém: saldo por endereço (em estoque, reservado, disponível). Procura por código, nome do item ou endereço.",
        inputSchema: z.object({
          texto: z.string().describe("Código, nome do item ou endereço, ex.: 'A.01.0594', 'polo', 'R01-P02'"),
        }),
      },
      async ({ texto }) => itemLocations(db, scope, texto),
    ),
    tool(
      {
        name: "eventos",
        description:
          "Histórico auditável da operação: quem fez o quê e quando (aprovações, recebimentos, ajustes). Pode filtrar por número do pedido, recebimento ou palavras.",
        inputSchema: z.object({
          referencia: z.string().optional().describe("Ex.: 'PED-0041', 'ENV-0012', 'ajuste'"),
          limite: z.number().int().min(1).max(40).optional(),
        }),
      },
      async (input) => recentEvents(db, scope, input),
    ),
    tool(
      {
        name: "previa_faturamento",
        description:
          "Prévia da fatura de uma competência ainda aberta (padrão: o mês atual), calculada agora: total e valor por serviço.",
        inputSchema: z.object({
          competencia: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("AAAA-MM"),
        }),
      },
      async ({ competencia }) => billingPreviewForAgent(competencia ?? saoPauloCompetencia(new Date()), scope.customerCode),
    ),
  ].filter((item) => allowed.has(item.__action.name));
}

function saoPauloCompetencia(now: Date) {
  return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 7);
}

/** Mesma conta de getBillingPreview, resumida por serviço para o agente. */
async function billingPreviewForAgent(competencia: string, customerCode: string) {
  // O documento do próprio cliente; o id do mês sozinho é só da BTG.
  const period = await readBillingPeriod(db, collectionNames.periods, customerCode, competencia);
  const status = String(period.status ?? "aberto");
  const frozen = (period.invoice_snapshot ?? period) as { total?: unknown; total_planilha?: unknown; grupos?: Array<{ grupo?: unknown; total?: unknown }> };
  const calculation =
    status !== "aberto"
      ? { total: Number(frozen.total ?? frozen.total_planilha ?? 0), grupos: (frozen.grupos ?? []).map((group) => ({ grupo: String(group.grupo ?? ""), total: Number(group.total ?? 0) })) }
      : calculateBillingPeriod(await loadBillingCalculation(competencia, customerCode));
  return {
    competencia,
    situacao: status === "aberto" ? "em aberto (prévia, muda até o fechamento)" : status,
    total: calculation.total,
    por_servico: calculation.grupos.map((group) => ({ servico: group.grupo, total: group.total })),
  };
}

async function summarizeAgentConversation(previous: string, messages: SummaryMessage[]) {
  for (const modelName of [AGENT_DUTE_FALLBACK_MODEL, AGENT_DUTE_MODEL]) {
    try {
      const response = await ai.generate({
        model: vertexAI.model(modelName),
        prompt: summaryPrompt(previous, messages),
        config: { temperature: 0.1, maxOutputTokens: 2048 },
      });
      const text = response.text.trim();
      if (text) return text;
    } catch {
      // tenta o próximo modelo
    }
  }
  return "";
}

function agentDuteFallbackText() {
  return "Não consegui consultar os dados agora. Tente de novo em alguns instantes. Se precisar com urgência, as telas Estoque, Pedidos e Faturas mostram as mesmas informações.";
}

function toolNamesUsed(messages: Array<{ content: Array<Record<string, unknown>> }>) {
  const names: string[] = [];
  for (const message of messages) {
    for (const part of message.content ?? []) {
      const request = part.toolRequest as { name?: unknown } | undefined;
      if (request && typeof request.name === "string") names.push(request.name);
    }
  }
  return names;
}

/** Pedaços enviados à tela enquanto a resposta é gerada. */
export type AgentDuteChunk =
  | { type: "text"; index: number; text: string }
  | { type: "tool"; name: string }
  | { type: "reset" };

async function generateAgentDuteReply(input: {
  message: string;
  history: HistoryMessage[];
  /** Texto só para o modelo, junto da mensagem (ex.: leitura da nota anexada). */
  context?: string;
  scope: AgentScope;
  role: string;
  asker: { userId: string; conversationId: string; name?: string; email?: string };
  summary?: string;
  userName?: string;
  onChunk?: (chunk: AgentDuteChunk) => void;
}) {
  const who = input.scope.audience === "customer" ? "customer" : "internal";
  const [notes, playbooks] = input.scope.managedStocks && who === "customer" ? [[], []] : await Promise.all([
    activeNotesForPrompt(db, input.scope.customerCode, who).catch(() => [] as string[]),
    activePlaybooksForPrompt(db, input.scope.customerCode, who).catch(() => []),
  ]);
  const system = agentDuteSystemPrompt({
    audience: input.scope.audience,
    role: input.role,
    customerCode: input.scope.customerCode,
    stockName: input.scope.stockName,
    userName: input.userName,
    now: new Date(),
    notes,
    playbooks: playbooks.length ? playbookIndexText(playbooks) : undefined,
    summary: input.summary,
  });
  const messages = input.history
    .filter((item) => item.content.trim())
    .map((item) => ({
      role: item.role === "assistant" ? ("model" as const) : ("user" as const),
      content: [{ text: (item.context ? `${item.content}\n\n${item.context}` : item.content).slice(0, 9000) }],
    }));
  // O cliente consulta só o que o contrato abre (as faturas pedem o módulo financeiro).
  const contractedModules = input.role === "cliente" ? await readContractedModules(db, input.scope.customerCode) : undefined;
  const tools = agentDuteTools(input.scope, input.role, input.asker, contractedModules);
  const errors: string[] = [];
  for (const modelName of [AGENT_DUTE_MODEL, AGENT_DUTE_FALLBACK_MODEL]) {
    const started = Date.now();
    // Se o primeiro modelo falhar no meio, a tela descarta o que já recebeu.
    if (errors.length) input.onChunk?.({ type: "reset" });
    try {
      const response = await ai.generate({
        onChunk: (chunk) => {
          if (!input.onChunk) return;
          for (const request of chunk.toolRequests) {
            input.onChunk({ type: "tool", name: request.toolRequest.name });
          }
          if (chunk.role === "model" && chunk.text) {
            input.onChunk({ type: "text", index: chunk.index, text: chunk.text });
          }
        },
        model: vertexAI.model(modelName),
        system,
        messages,
        prompt: input.context ? `${input.message}\n\n${input.context}` : input.message,
        tools,
        maxTurns: 8,
        // O Gemini 3.x conta o raciocínio no limite: 2048 cortava respostas.
        config: { temperature: 0.2, maxOutputTokens: 8192 },
      });
      let text = response.text.trim();
      if (!text) throw new Error("Resposta vazia do modelo.");
      if (response.finishReason === "length") {
        text += "\n\n(A resposta ficou longa e foi cortada. Peça um recorte menor, por exemplo um item ou um mês.)";
      }
      return {
        text,
        source: `genkit_${modelName}`,
        model: modelName,
        tools_used: toolNamesUsed(
          response.messages as unknown as Array<{ content: Array<Record<string, unknown>> }>,
        ),
        draft: draftFromToolResponses(
          response.messages as unknown as Array<{ content: Array<Record<string, unknown>> }>,
        ),
        input_tokens: response.usage?.inputTokens,
        output_tokens: response.usage?.outputTokens,
        latency_ms: Date.now() - started,
        error: errors.length ? errors.join(" | ") : undefined,
      };
    } catch (error) {
      errors.push(`${modelName}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500));
    }
  }
  return {
    text: agentDuteFallbackText(),
    source: "fallback_indisponivel",
    model: undefined,
    tools_used: [] as string[],
    draft: undefined,
    input_tokens: undefined,
    output_tokens: undefined,
    latency_ms: undefined,
    error: errors.join(" | "),
  };
}

async function createCustomerRequestFlow(
  input: z.infer<typeof CreateCustomerRequestSchema> & {
    customer_code: string;
  },
  actor: Profile,
) {
  return createCustomerRequestTransaction(db, input, actor);
}

async function decideCustomerRequestFlow(
  input: z.infer<typeof DecideCustomerRequestSchema>,
  actor: Profile,
) {
  return decideCustomerRequestTransaction(db, input, actor);
}

async function advanceWarehouseTaskFlow(
  input: z.infer<typeof AdvanceWarehouseTaskSchema>,
  actor: Profile,
) {
  return advanceWarehouseTaskTransaction(db, input, actor);
}

async function recordWarehouseExceptionFlow(
  input: z.infer<typeof WarehouseExceptionSchema>,
  actor: Profile,
) {
  const { type, id } = taskParts(input.task_uid);
  const collectionName = taskCollection(type);
  const taskRef = db.collection(collectionName).doc(safeDocId(id));
  const operationNonce =
    input.idempotency_key ??
    stableHash({
      task_uid: input.task_uid,
      note: input.note,
      payload: input.payload,
    });
  const operationId = `wms_exception_${stableHash({ task: input.task_uid, operationNonce }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.operations)
    .doc(operationId);
  const inputHash = stableHash(input);
  const eventId = `evt_${operationId}`;

  const result = await db.runTransaction(async (transaction) => {
    const operationSnapshot = await transaction.get(operationRef);
    if (operationSnapshot.exists) {
      const previous = operationSnapshot.data() ?? {};
      if (previous.input_hash !== inputHash) {
        throw new HttpsError(
          "already-exists",
          "A chave de idempotência já foi usada com outro conteúdo.",
        );
      }
      return (previous.result ?? {}) as Record<string, unknown>;
    }

    const taskSnapshot = await transaction.get(taskRef);
    if (!taskSnapshot.exists) {
      throw new HttpsError("not-found", "Tarefa operacional não encontrada.");
    }

    const task = taskSnapshot.data() ?? {};
    const exceptionId = `wex_${stableHash({ operationId }).slice(0, 40)}`;
    const customerCode = String(task.customer_code ?? DEFAULT_CUSTOMER);
    const note =
      input.note || String(task.blocked_reason ?? "Exceção registrada no WMS.");
    transaction.create(
      db.collection(collectionNames.qualityExceptions).doc(exceptionId),
      compactPayload({
        id: exceptionId,
        task_uid: input.task_uid,
        task_type: type,
        task_id: id,
        task_collection: collectionName,
        customer_code: customerCode,
        note,
        severity: input.severity,
        status: "open",
        payload: input.payload ?? {},
        created_by: {
          uid: actor.uid,
          email: actor.email ?? null,
          name: actor.name ?? null,
          role: actor.role,
        },
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );
    transaction.set(
      taskRef,
      {
        exception_count: FieldValue.increment(1),
        blocked_reason: note,
        last_exception_id: exceptionId,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    const operationResult = {
      ok: true,
      exception_id: exceptionId,
      event_id: eventId,
      task_uid: input.task_uid,
    };
    transaction.create(operationRef, {
      id: operationId,
      kind: "warehouse.exception",
      target_id: input.task_uid,
      input_hash: inputHash,
      status: "completed",
      actor: {
        uid: actor.uid,
        email: actor.email ?? null,
        name: actor.name ?? null,
        role: actor.role,
      },
      result: operationResult,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return operationResult;
  });

  if (!result.event_id) return result;
  const taskSnapshot = await taskRef.get();
  const task = taskSnapshot.data() ?? {};
  const event = await emitEvent(
    {
      type: `${type}.exception_found`,
      title: "Exceção operacional registrada",
      description: String(task.blocked_reason ?? "Exceção registrada no WMS."),
      severity: input.severity,
      entity_type: collectionName,
      entity_id: id,
      customer_code: String(task.customer_code ?? DEFAULT_CUSTOMER),
      dedupe_key: String(result.event_id),
      payload: {
        exception_id: result.exception_id,
        task_uid: input.task_uid,
      },
    },
    actor,
  );
  return { ...result, events: event ? [event] : [] };
}

async function resolveWarehouseExceptionFlow(
  input: z.infer<typeof ResolveWarehouseExceptionSchema>,
  actor: Profile,
) {
  const exceptionId = safeDocId(input.exception_id);
  const exceptionRef = db
    .collection(collectionNames.qualityExceptions)
    .doc(exceptionId);
  const operationNonce =
    input.idempotency_key ??
    stableHash({
      exception_id: exceptionId,
      resolution: input.resolution,
      action: input.action,
    });
  const operationId = `wms_exception_resolution_${stableHash({ exceptionId, operationNonce }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.operations)
    .doc(operationId);
  const inputHash = stableHash(input);
  const status = input.action === "cancel" ? "cancelled" : "resolved";
  const eventId = `evt_${operationId}`;

  const result = await db.runTransaction(async (transaction) => {
    const operationSnapshot = await transaction.get(operationRef);
    if (operationSnapshot.exists) {
      const previous = operationSnapshot.data() ?? {};
      if (previous.input_hash !== inputHash) {
        throw new HttpsError(
          "already-exists",
          "A chave de idempotência já foi usada com outro conteúdo.",
        );
      }
      return (previous.result ?? {}) as Record<string, unknown>;
    }

    const exceptionSnapshot = await transaction.get(exceptionRef);
    if (!exceptionSnapshot.exists) {
      throw new HttpsError("not-found", "Exceção operacional não encontrada.");
    }
    const exception = exceptionSnapshot.data() ?? {};
    const currentStatus = String(exception.status ?? "open");
    if (!["open", "in_review"].includes(currentStatus)) {
      throw new HttpsError(
        "failed-precondition",
        `Exceção já está ${currentStatus}. Atualize a tela antes de continuar.`,
      );
    }

    const taskType = String(exception.task_type ?? "");
    const taskId = String(exception.task_id ?? "");
    const taskCollectionName =
      String(exception.task_collection ?? "") || taskCollection(taskType);
    const taskRef =
      taskCollectionName && taskId
        ? db.collection(taskCollectionName).doc(safeDocId(taskId))
        : undefined;
    const taskSnapshot = taskRef ? await transaction.get(taskRef) : undefined;
    const task = taskSnapshot?.data() ?? {};

    transaction.update(
      exceptionRef,
      compactPayload({
        status,
        resolution: input.resolution,
        resolved_by: {
          uid: actor.uid,
          email: actor.email ?? null,
          name: actor.name ?? null,
          role: actor.role,
        },
        resolved_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      }),
    );

    if (taskRef && taskSnapshot?.exists) {
      const currentCount = Math.max(0, Number(task.exception_count ?? 0));
      const nextCount = Math.max(0, currentCount - 1);
      transaction.set(
        taskRef,
        compactPayload({
          exception_count: nextCount,
          blocked_reason:
            String(task.last_exception_id ?? "") === exceptionId
              ? null
              : task.blocked_reason,
          last_exception_resolution: input.resolution,
          last_exception_resolved_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        }),
        { merge: true },
      );
    }

    const operationResult = {
      ok: true,
      exception_id: exceptionId,
      status,
      event_id: eventId,
      task_uid: exception.task_uid,
    };
    transaction.create(operationRef, {
      id: operationId,
      kind: "warehouse.exception_resolution",
      target_id: exceptionId,
      input_hash: inputHash,
      status: "completed",
      actor: {
        uid: actor.uid,
        email: actor.email ?? null,
        name: actor.name ?? null,
        role: actor.role,
      },
      result: operationResult,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return operationResult;
  });

  if (!result.event_id) return result;
  const exceptionSnapshot = await exceptionRef.get();
  const exception = exceptionSnapshot.data() ?? {};
  const event = await emitEvent(
    {
      type: "warehouse.exception_resolved",
      title:
        status === "cancelled"
          ? "Exceção operacional cancelada"
          : "Exceção operacional resolvida",
      description: input.resolution,
      severity: "info",
      entity_type: "quality_exception",
      entity_id: exceptionId,
      customer_code: String(exception.customer_code ?? DEFAULT_CUSTOMER),
      dedupe_key: String(result.event_id),
      payload: {
        exception_id: exceptionId,
        task_uid: exception.task_uid,
        previous_severity: exception.severity,
        status,
      },
    },
    actor,
  );
  return { ...result, events: event ? [event] : [] };
}

function documentReviewFallback(document: Record<string, unknown>) {
  const title = String(document.title ?? document.file_name ?? "Documento").trim();
  const documentType = String(document.document_type ?? "operacional").trim();
  const entityType = String(document.entity_type ?? "operacional").trim();
  const entityId = String(document.entity_id ?? "").trim();
  const reference = String(document.reference ?? "").trim();
  const hasFile = Boolean(document.file_url || document.external_url || document.storage_path);
  const tags = Array.from(
    new Set(
      [documentType, entityType, reference ? "referencia" : "", hasFile ? "anexo" : "sem_anexo"]
        .filter(Boolean)
        .map((item) => safeDocId(String(item).toLowerCase()).slice(0, 40)),
    ),
  );
  const riskFlags = [
    !hasFile ? "Documento sem arquivo ou link operacional." : "",
    !entityId ? "Documento sem vínculo com pedido, recebimento, fatura ou exceção." : "",
  ].filter(Boolean);
  return {
    summary: `${title} registrado como ${documentType}. ${
      entityId
        ? `Vinculado a ${entityType} ${entityId}.`
        : "Ainda sem vínculo operacional informado."
    }`,
    tags,
    confidence: hasFile && entityId ? 0.72 : 0.48,
    extracted_fields: compactPayload({
      document_type: documentType,
      entity_type: entityType,
      entity_id: entityId || undefined,
      reference: reference || undefined,
      file_name: document.file_name,
      competencia: document.competencia,
      source: "metadata_review",
    }),
    risk_flags: riskFlags,
    recommended_action: riskFlags.length
      ? "Completar vínculo e evidência antes de liberar como documento final."
      : "Documento pronto para consulta operacional e pelo portal do cliente.",
    ai_status: "reviewed_metadata",
  };
}

function parseDocumentReviewResponse(text: string, document: Record<string, unknown>) {
  const fallback = documentReviewFallback(document);
  const trimmed = text.trim();
  const jsonText =
    trimmed.match(/```json\s*([\s\S]*?)```/i)?.[1] ??
    trimmed.match(/\{[\s\S]*\}/)?.[0] ??
    "";
  if (!jsonText) return fallback;
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.map((item) => String(item).trim()).filter(Boolean).slice(0, 12)
      : fallback.tags;
    const riskFlags = Array.isArray(parsed.risk_flags)
      ? parsed.risk_flags.map((item) => String(item).trim()).filter(Boolean).slice(0, 12)
      : fallback.risk_flags;
    const confidence = Number(parsed.confidence ?? fallback.confidence);
    return {
      summary: String(parsed.summary ?? fallback.summary).trim().slice(0, 1400),
      tags,
      confidence: Number.isFinite(confidence)
        ? Math.max(0, Math.min(1, confidence))
        : fallback.confidence,
      extracted_fields:
        parsed.extracted_fields && typeof parsed.extracted_fields === "object"
          ? (parsed.extracted_fields as Record<string, unknown>)
          : fallback.extracted_fields,
      risk_flags: riskFlags,
      recommended_action: String(
        parsed.recommended_action ?? fallback.recommended_action,
      )
        .trim()
        .slice(0, 500),
      ai_status: "reviewed",
    };
  } catch {
    return fallback;
  }
}

const reviewOperationalDocumentFlow = ai.defineFlow(
  {
    name: "reviewOperationalDocument",
    inputSchema: DocumentReviewFlowInputSchema,
    outputSchema: DocumentReviewFlowOutputSchema,
  },
  async (input) => {
    const document = input.document;
    const context = {
      document_id: input.document_id,
      customer_code: document.customer_code,
      title: document.title,
      file_name: document.file_name,
      document_type: document.document_type,
      entity_type: document.entity_type,
      entity_id: document.entity_id,
      status: document.status,
      visibility: document.visibility,
      customer_visible: document.customer_visible,
      reference: document.reference,
      competencia: document.competencia,
      notes: document.notes,
      file_url_present: Boolean(document.file_url || document.external_url),
      storage_path_present: Boolean(document.storage_path),
      content_type: document.content_type,
      size_bytes: document.size_bytes,
    };
    const prompt = `
Voce e o Agent Dute revisando documentos operacionais de um cliente da Dutelog (o customer_code dos metadados).
Use somente os metadados fornecidos. Nao invente conteudo do arquivo.
Classifique o documento para auditoria operacional, indique se ha falta de vinculo/evidencia e gere uma resposta JSON estrita com:
summary, tags, confidence, extracted_fields, risk_flags, recommended_action.

Metadados reais:
${stringifyCompact(context, 5000)}
`.trim();

    try {
      const response = await ai.generate({
        model: vertexAI.model(AGENT_DUTE_MODEL),
        prompt,
        config: {
          temperature: 0.1,
          maxOutputTokens: 900,
        },
      });
      return DocumentReviewFlowOutputSchema.parse(
        parseDocumentReviewResponse(response.text, document),
      );
    } catch {
      return DocumentReviewFlowOutputSchema.parse(documentReviewFallback(document));
    }
  },
);

const analyzeEventFlow = ai.defineFlow(
  {
    name: "analyzeEvent",
    inputSchema: AnalyzeEventSchema.extend({ actor: OperationalActorSchema }),
    outputSchema: z.object({
      severity: z.enum(["info", "attention", "critical"]),
      summary: z.string(),
      recommended_actions: z.array(z.string()),
      events: z.array(z.record(z.unknown())),
    }),
  },
  async (input) => {
    const event =
      input.event ??
      (input.event_id
        ? ((
            await db
              .collection(collectionNames.events)
              .doc(input.event_id)
              .get()
          ).data() as z.infer<typeof EventInputSchema> | undefined)
        : undefined);
    if (!event) throw new HttpsError("not-found", "Evento não encontrado.");

    const severity = event.severity ?? "info";
    const knowledge = await loadKnowledgeContext(db, event.customer_code);
    const recommended =
      severity === "critical"
        ? [
            "Bloquear a tarefa relacionada",
            "Acionar operador responsável",
            "Revalidar saldo/documento antes de avançar",
          ]
        : severity === "attention"
          ? [
              "Priorizar revisão operacional",
              "Confirmar impacto em cliente e SLA",
            ]
          : ["Manter monitoramento no ledger de eventos"];
    const analysisEvent = await emitEvent(
      {
        type: "event.analyzed",
        title: "Evento analisado pelo Genkit",
        description: event.title,
        severity,
        entity_type: event.entity_type,
        entity_id: event.entity_id,
        customer_code: event.customer_code,
        payload: {
          source_event_id: input.event_id,
          recommended_actions: recommended,
          knowledge_documents: knowledge.documents.map((item) => item.id),
          knowledge_chunks: knowledge.chunks.map((item) => item.id),
        },
      },
      input.actor,
    );
    return {
      severity,
      summary: `${event.title}: ${event.description ?? "sem descrição adicional"}`,
      recommended_actions: recommended,
      knowledge,
      events: [analysisEvent],
    };
  },
);

const generateDailyBriefingFlow = ai.defineFlow(
  {
    name: "generateDailyBriefing",
    inputSchema: DailyBriefingSchema.extend({ actor: OperationalActorSchema }),
    outputSchema: z.record(z.unknown()),
  },
  async (input) => {
    const since = input.date
      ? new Date(input.date)
      : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const snapshot = await db
      .collection(collectionNames.events)
      .where("occurred_at", ">=", since.toISOString())
      .orderBy("occurred_at", "desc")
      .limit(50)
      .get();
    const events: EventRow[] = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }) as EventRow)
      .filter(
        (event) =>
          !input.customer_code || event.customer_code === input.customer_code,
      );
    const criticalCount = events.filter(
      (event) => event.severity === "critical",
    ).length;
    const attentionCount = events.filter(
      (event) => event.severity === "attention",
    ).length;
    const knowledge = await loadKnowledgeContext(db, input.customer_code);
    const briefingEvent = await emitEvent(
      {
        type: "briefing.generated",
        title: "Briefing operacional gerado",
        description: `${events.length} eventos revisados no escopo ${input.scope}.`,
        severity: criticalCount
          ? "critical"
          : attentionCount
            ? "attention"
            : "info",
        customer_code: input.customer_code,
        payload: {
          scope: input.scope,
          event_count: events.length,
          critical_count: criticalCount,
          attention_count: attentionCount,
          knowledge_documents: knowledge.documents.map((item) => item.id),
          knowledge_chunks: knowledge.chunks.map((item) => item.id),
        },
      },
      input.actor,
    );
    return {
      title: "Briefing operacional",
      scope: input.scope,
      summary: `${events.length} eventos, ${criticalCount} críticos e ${attentionCount} em atenção.`,
      kpis: [
        { label: "Eventos", value: events.length },
        { label: "Críticos", value: criticalCount },
        { label: "Atenção", value: attentionCount },
      ],
      risks: events
        .filter(
          (event) =>
            event.severity === "critical" || event.severity === "attention",
        )
        .slice(0, 8),
      knowledge,
      actions: criticalCount
        ? ["Resolver eventos críticos antes de novas expedições"]
        : ["Manter rotina de conferência e fechamento de tarefas"],
      cited_events: events.slice(0, 12).map((event) => event.id),
      events: [briefingEvent],
    };
  },
);

// Invite validation is the only unauthenticated callable. The token is the
// capability; no invite list or other account data is exposed.
export const lookupInvite = onCall(async (request) => lookupInviteFor(db, request.data));

// O aceite do convite (pergunta 68) pede o login com o e-mail confirmado, mas
// não o perfil: quem aceita ainda não tem (domain/invite-acceptance.ts).
export const acceptInvite = onCall(async (request) => acceptInviteFor(db, request.auth, request.data, () => new Date(), opcoesDeAuthDoConvite(getAuth())));

// Quem tem o link vencido pede outro, sem login. O token é a credencial.
export const requestInviteRenewal = onCall(async (request) => requestInviteRenewalFor(db, request.data));

// O código do Firebase do link pode vencer antes das 72 h. Sem login: o token é a credencial.
export const sendInviteAccessLink = onCall(async (request) => sendInviteAccessLinkFor(db, request.data));

const chatWithAgentDuteFlow = ai.defineFlow(
  {
    name: "chatWithAgentDute",
    inputSchema: AgentChatSchema.extend({
      managed_stocks: z.boolean().optional(),
      stock_name: z.string().optional(),
      actor_uid: z.string(),
      actor_email: z.string().optional(),
      actor_name: z.string().optional(),
      actor_role: z.string(),
      customer_code: z.string(),
    }),
    outputSchema: z.record(z.unknown()),
    streamSchema: z.record(z.unknown()),
  },
  async (input, { sendChunk }) => {
    const conversationId = input.conversation_id
      ? safeDocId(input.conversation_id)
      : safeDocId(`chat_${input.customer_code}_${input.actor_uid}${input.stock_id && input.stock_id !== "store" ? "_"+input.stock_id : ""}`);
    const askedAt = new Date().toISOString();
    const scope: AgentScope = {
      customerCode: input.customer_code,
      stockId: input.stock_id,
      stockName: input.stock_name,
      managedStocks: input.managed_stocks,
      audience: knowledgeAudienceForRole(input.actor_role),
    };

    const conversationRef = db
      .collection(collectionNames.agentConversations)
      .doc(conversationId);
    const conversationSnapshot = await conversationRef.get();
    if (conversationSnapshot.exists) {
      const conversation = conversationSnapshot.data() ?? {};
      if (
        conversation.user_id !== input.actor_uid ||
        conversation.customer_code !== input.customer_code || (input.stock_id && agentStockId(conversation) !== input.stock_id)
      ) {
        throw new HttpsError(
          "permission-denied",
          "Esta conversa pertence a outro usuário.",
        );
      }
    }

    const historyScope = { conversationId, customerCode: input.customer_code, userId: input.actor_uid, stockId: input.stock_id };
    const attachments = input.attachments ?? [];
    const readable = attachments.find((attachment) => READABLE_INVOICE_TYPES.includes(attachment.content_type.toLowerCase()));
    const [history, summary, context] = await Promise.all([
      recentHistory(db, historyScope, SUMMARY_WINDOW),
      conversationSummary(db, historyScope).catch(() => ""),
      readable
        ? readInvoiceForCustomer(
            { uid: input.actor_uid, role: input.actor_role as Role, customer_code: input.customer_code, email: input.actor_email },
            input.customer_code,
            readable.storage_path,
            readable.content_type,
            "leitura_nota_chat",
            input.stock_id,
          )
            .then((reading) => invoiceContext(readable.file_name, reading))
            .catch(() => invoiceContext(readable.file_name, null))
        : Promise.resolve(""),
    ]);
    const answer = await generateAgentDuteReply({
      message: input.message,
      context,
      history,
      summary,
      scope,
      role: input.actor_role,
      asker: { userId: input.actor_uid, conversationId, name: input.actor_name, email: input.actor_email },
      userName: input.actor_name,
      onChunk: (chunk) => sendChunk(chunk),
    });
    // A resposta grava depois da pergunta, para a ordem do histórico nunca
    // empatar (antes as duas tinham o mesmo horário).
    const answeredAt = new Date(
      Math.max(Date.now(), Date.parse(askedAt) + 1),
    ).toISOString();
    // O aviso de envio leva a nota anexada (nesta mensagem ou numa anterior).
    if (answer.draft?.tipo === "envio") {
      const anexos = attachmentsForDraft(attachments, history);
      if (anexos.length) answer.draft = { ...answer.draft, anexos };
    }

    const userMessageId = newDocId("msg_user");
    const assistantMessageId = newDocId("msg_agent");
    const source = scope.audience === "customer" ? "portal_cliente" : "painel_interno";
    await db.runTransaction(async batch => {
      const current = (await batch.get(conversationRef)).data();
      if (current && (current.user_id !== input.actor_uid || current.customer_code !== input.customer_code || (input.stock_id && agentStockId(current) !== input.stock_id))) {
        throw new HttpsError("permission-denied", "Esta conversa não está disponível.");
      }
      if (input.actor_role === "cliente") await authorizeAgentStock(batch, db, { uid: input.actor_uid, role: input.actor_role }, input.customer_code, input.stock_id);
      batch.set(
        conversationRef,
        compactPayload({
          id: conversationId,
          customer_code: input.customer_code,
          ...(input.stock_id ? { stock_id: input.stock_id } : {}),
          user_id: input.actor_uid,
          user_email: input.actor_email,
          user_name: input.actor_name,
          // O título é a primeira pergunta; não muda a cada mensagem.
          title: current ? undefined : input.message.slice(0, 90),
          status: "active",
          last_message_at: answeredAt,
          updated_at: FieldValue.serverTimestamp(),
          created_at: current ? undefined : FieldValue.serverTimestamp(),
        }),
        { merge: true },
      );

      batch.set(db.collection(collectionNames.agentMessages).doc(userMessageId), {
        id: userMessageId,
        conversation_id: conversationId,
        customer_code: input.customer_code,
        ...(input.stock_id ? { stock_id: input.stock_id } : {}),
        user_id: input.actor_uid,
        role: "user",
        content: input.message,
        ...(attachments.length ? { attachments } : {}),
        // Leitura da nota: só o modelo lê, nas próximas mensagens da conversa.
        ...(context ? { context } : {}),
        created_at_iso: askedAt,
        created_at: FieldValue.serverTimestamp(),
        source,
      });
      batch.set(
        db.collection(collectionNames.agentMessages).doc(assistantMessageId),
        compactPayload({
          id: assistantMessageId,
          conversation_id: conversationId,
          customer_code: input.customer_code,
          ...(input.stock_id ? { stock_id: input.stock_id } : {}),
          user_id: input.actor_uid,
          role: "assistant",
          content: answer.text,
          tools_used: answer.tools_used,
          draft: answer.draft,
          created_at_iso: answeredAt,
          created_at: FieldValue.serverTimestamp(),
          source: answer.source,
        }),
      );
      // Medição de uso (fase antes dos créditos): só o backend lê e grava.
      batch.set(
        db.collection(collectionNames.agentUsage).doc(assistantMessageId),
        compactPayload({
          id: assistantMessageId,
          conversation_id: conversationId,
          customer_code: input.customer_code,
          ...(input.stock_id ? { stock_id: input.stock_id } : {}),
          user_id: input.actor_uid,
          role: input.actor_role,
          model: answer.model,
          source: answer.source,
          tools_used: answer.tools_used,
          tool_calls: answer.tools_used.length,
          input_tokens: answer.input_tokens,
          output_tokens: answer.output_tokens,
          latency_ms: answer.latency_ms,
          error: answer.error,
          created_at_iso: answeredAt,
          created_at: FieldValue.serverTimestamp(),
        }),
      );

    });

    // Conversa longa: o que sai da janela de mensagens vira resumo. Falha
    // aqui nunca derruba a resposta, que já foi gravada.
    await refreshConversationSummary(db, historyScope, summarizeAgentConversation).catch((error) => {
      console.warn("[agent-dute] resumo da conversa não atualizado", error);
    });


    await emitEvent(
      {
        type: "customer.message_sent",
        title: "Mensagem enviada ao Agent Dute",
        description: "Mensagem enviada ao Agent Dute",
        severity: "info",
        entity_type: "agent_conversation",
        entity_id: conversationId,
        customer_code: input.customer_code,
        payload: {
          conversation_id: conversationId,
          user_message_id: userMessageId,
          assistant_message_id: assistantMessageId,
          assistant_source: answer.source,
          tools_used: answer.tools_used,
        },
      },
      {
        uid: input.actor_uid,
        email: input.actor_email,
        role: input.actor_role as Role,
        customer_code: input.customer_code,
        name: input.actor_name,
      },
    );

    return {
      conversation: {
        id: conversationId,
        customer_code: input.customer_code,
        status: "active",
        last_message_at: answeredAt,
      },
      messages: [
        {
          id: userMessageId,
          role: "user",
          content: input.message,
          created_at: askedAt,
          source,
          ...(attachments.length ? { attachments } : {}),
        },
        {
          id: assistantMessageId,
          role: "assistant",
          content: answer.text,
          created_at: answeredAt,
          source: answer.source,
          tools_used: answer.tools_used,
          draft: answer.draft,
        },
      ],
    };
  },
);

function billingUsageNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function billingError(error: unknown): never {
  if (error instanceof BillingDomainError) {
    throw new HttpsError("failed-precondition", error.message, {
      billing_code: error.code,
    });
  }
  throw error;
}

function billingReview(customerCode: string, input: BillingCalculationInput) {
  const calculation = calculateBillingPeriod(input);
  const review_items = billingReviewLines(input);
  const evidence = input.usage?.evidence ?? {};
  const review_version = stableHash({
    customerCode,
    competencia: input.competencia,
    sequence: input.reviewSequence ?? 0,
    custo_estoque: calculation.custo_estoque,
    ad_valorem_rate: calculation.ad_valorem_rate,
    linhas: calculation.linhas,
    ...(input.orderFreights?.length ? {fretes: input.orderFreights} : {}),
    review_items,
    evidence,
  });
  return { calculation, review: { review_version, review_items, evidence } };
}

function requireBillingRevision(expected: string | undefined, current: string) {
  if (expected !== current) {
    throw new BillingDomainError("STALE_REVIEW", "Atualize a prévia e confira a versão atual do fechamento antes de prosseguir.");
  }
}

async function loadBillingCalculation(
  competencia: string,
  customerCode: string,
  transaction?: Transaction,
  // Congelar o uso não depende do preço: sem a tabela, o uso fica congelado igual.
  { resolvePrices = true }: { resolvePrices?: boolean } = {},
): Promise<BillingCalculationInput> {
  // Itens criados pela Tabela de preços antes de 01/10/2026 não gravavam
  // customer_code e ficavam fora da fatura emitida (mas apareciam na prévia).
  // A lista é pequena: lê tudo e trata "sem cliente" como o cliente padrão.
  const priceQuery =
    customerCode === DEFAULT_CUSTOMER
      ? db.collection(collectionNames.billingPriceList)
      : db
          .collection(collectionNames.billingPriceList)
          .where("customer_code", "==", customerCode);
  const [manualResolved, customerBilling, operationalResolved, pricesSnapshot] = await Promise.all([
    resolveBillingDocument(db, collectionNames.billingManual, customerCode, competencia, transaction),
    loadBillingCustomerSettings(db, customerCode, competencia, transaction),
    resolveBillingDocument(db, collectionNames.billingOperationalSnapshots, customerCode, competencia, transaction),
    transaction ? transaction.get(priceQuery) : priceQuery.get(),
  ]);
  const manualSnapshot = manualResolved.snapshot;
  const operationalSnapshot = operationalResolved.snapshot;
  const inventoryControlRef = db.collection("system_controls").doc("inventory");
  const inventoryQuery = db
    .collection(collectionNames.clientInventory)
    .where("customer_code", "==", customerCode);
  const movementsQuery = db
    .collection(collectionNames.movements)
    .where("customer_code", "==", customerCode);

  const operationalData = operationalSnapshot.data() ?? {};
  const snapshotMode = String(operationalData.mode ?? "");
  const usageAlreadyFrozen = snapshotMode === "frozen" || snapshotMode === "replace";
  const measureSupplierReceipts = customerBilling.measuredSources.includes("recebimento_caixas") && customerBilling.measuredSources.includes("mov_entrada_pecas");
  const refreshReceipts = snapshotMode === "frozen" && operationalData.operational_sources?.basis === "live" && customerBilling.measuredSources.includes("mov_entrada_pecas");
  const catalogPriceQuery = db.collection(CATALOG_PRICES).where("customer_code", "==", customerCode);
  const [inventoryControlSnapshot, inventorySnapshot, catalogPriceSnapshot] = usageAlreadyFrozen
    ? [null, null, null] as const
    : await Promise.all([
        transaction ? transaction.get(inventoryControlRef) : inventoryControlRef.get(),
        transaction ? transaction.get(inventoryQuery) : inventoryQuery.get(),
        transaction ? transaction.get(catalogPriceQuery) : catalogPriceQuery.get(),
      ]);
  const scopedPrices = pricesSnapshot.docs
    .map((doc): DocumentData & { id: LpuItem["id"]; item: unknown } => {
      const data = billingLineForMonth(doc.data(), doc.id, customerBilling.previousLines);
      return { ...data, id: data.id ?? doc.id, item: data.item ?? doc.id };
    })
    .filter((row) => billingCustomerOf(row.customer_code, DEFAULT_CUSTOMER) === customerCode);
  const trackFurniture = supportsFurniturePalletDetail(customerCode, DEFAULT_CUSTOMER, scopedPrices);
  const furniturePieces = new Set(
    trackFurniture ? scopedPrices.filter(isLegacyFurniturePieceLine).map((row) => String(row.id)) : [],
  );
  const candidates = trackFurniture
    ? scopedPrices.filter((row) => row.ativo !== false && !row.archived && isStoragePalletLine(row))
    : [];
  const configured = candidates.filter((row) => row.furniture_pallet_detail === true);
  const tagged = candidates.filter((row) => row.billing_rule === "pallet");
  const parents = configured.length ? configured : tagged.length ? tagged : candidates;
  const palletId = parents.length === 1 ? String(parents[0]!.id) : null;
  const priceList: LpuItem[] = scopedPrices.filter((row) => !furniturePieces.has(String(row.id))).map((data) => {
    return {
      id: data.id,
      grupo: String(data.grupo ?? "outros"),
      item: String(data.item),
      unidade: data.unidade == null ? null : String(data.unidade),
      valor_unit: Number(data.valor_unit ?? 0),
      auto_source: effectiveBillingSource(data.auto_source, customerBilling.scopedPolicy, customerBilling.policy),
      ordem: Number.isInteger(data.ordem) ? Number(data.ordem) : undefined,
      ativo: data.ativo !== false,
      ...(palletId === String(data.id) ? { furniture_pallet_detail: true } : {}),
    };
  });
  // O item ligado ao catálogo do Comercial tira o preço da tabela do cliente
  // vigente no último dia da competência (parte 7.3a).
  const linkedIds = new Map(
    pricesSnapshot.docs.flatMap((document) => {
      const data = document.data();
      if (billingCustomerOf(data.customer_code, DEFAULT_CUSTOMER) !== customerCode) return [];
      const lpuItemId =
        typeof data.lpu_item_id === "string" ? data.lpu_item_id.trim() : "";
      return lpuItemId ? [[String(data.id ?? document.id), lpuItemId] as const] : [];
    }),
  );
  if (resolvePrices) {
    const seen = new Set<string>();
    for (const item of priceList) {
      const source = item.auto_source;
      if (item.ativo === false || !source || !Object.values(FURNITURE_SOURCES).some(key => key === source)) continue;
      if (!linkedIds.has(String(item.id))) throw new BillingDomainError("PRICE_NOT_IN_TABLE", `Vincule ${item.item} à LPU do contrato.`);
      if (seen.has(source)) throw new BillingDomainError("DUPLICATE_LPU_ITEM", `Há duas tarifas de mobiliário ativas para a mesma medição: ${item.item}.`);
      seen.add(source);
    }
  }
  const linkedItems = priceList.filter(
    (item) =>
      item.ativo !== false &&
      item.auto_source !== BILLING_AUTO_SOURCES.adValorem &&
      linkedIds.has(String(item.id)),
  );
  if (resolvePrices && linkedItems.length) {
    const tablesQuery = db
      .collection(COMERCIAL_PRICE_TABLES)
      .where("customer_code", "==", customerCode);
    const tablesSnapshot = transaction
      ? await transaction.get(tablesQuery)
      : await tablesQuery.get();
    const tables = tablesSnapshot.docs.flatMap((document) => {
      const table = tabelaDoComercialLida(document.id, document.data());
      return table ? [table] : [];
    });
    const dataBase = dataBaseDaCompetencia(competencia);
    for (const item of linkedItems) {
      const found = precoNaTabela(tables, linkedIds.get(String(item.id)) as string, dataBase);
      if (found.tipo === "sem_preco") {
        throw new BillingDomainError(
          "PRICE_NOT_IN_TABLE",
          `O item ${item.item} não tem preço numa tabela do Comercial vigente em ${dataBr(dataBase)}.`,
        );
      }
      if (found.tipo === "ambiguo") {
        throw new BillingDomainError(
          "PRICE_TABLE_AMBIGUOUS",
          `O item ${item.item} tem preço em mais de uma tabela do Comercial vigente em ${dataBr(dataBase)}.`,
        );
      }
      item.valor_unit = found.preco;
      item.tabela_id = found.tabela_id;
    }
  }
  const manualData = manualSnapshot.data() ?? {};
  const manualQuantities = (
    Array.isArray(manualData.items) ? manualData.items : []
  ) as BillingManualQuantity[];
  const config = customerBilling.config;
  const insured = customerBilling.policy?.insured_stock_ids;
  const insuredRows = (docs: Array<{data(): Record<string, unknown>}>) => docs.map(doc => doc.data()).filter(row => !insured || insured.includes(String(row.stock_id ?? "store")));
  const insuredInventory = insuredRows(inventorySnapshot?.docs ?? []);
  const valuation = merchandiseValuation(insuredInventory, insuredRows(catalogPriceSnapshot?.docs ?? []));
  const inventoryValue = valuation.total;
  const sources = customerBilling.measuredSources.filter(source =>
    priceList.some(item => item.ativo !== false && item.auto_source === source));
  const inventoryControl = inventoryControlSnapshot?.data() ?? {};
  const openingInventoryInProgress =
    inventoryControl.opening_inventory_required === true ||
    inventoryControl.stock_initialized === false;
  const checkLater = sources.includes("ad_valorem") && !operationalData.operational_sources?.evidence?.ad_valorem &&
    !usageAlreadyFrozen && !(snapshotMode === "baseline" && openingInventoryInProgress);
  const { movements: allMovements, laterActivity } = usageAlreadyFrozen && !refreshReceipts
    ? { movements: [], laterActivity: false }
    : await readBillingMovements(movementsQuery, transaction, competencia, checkLater, insured);
  const snapshotUsage =
    operationalData.usage && typeof operationalData.usage === "object"
      ? (operationalData.usage as Record<string, unknown>)
      : {};
  // Cada movimento conta uma vez, para um lado só; o que o armazém faz por
  // dentro não se cobra, com ou sem a foto da virada.
  const billedMovements = allMovements.flatMap((movement) => {
    const direction = billingMovementDirection(movement, {
      snapshot: operationalSnapshot.exists && !refreshReceipts,
    });
    const value = movement.qtde ?? movement.quantity;
    const n = (typeof value === "number" || typeof value === "string" && value.trim()) ? Number(value) : NaN;
    const pieces = Number.isFinite(n) ? Math.abs(n) : null;
    return direction ? [{ direction, pieces, movement }] : [];
  });
  const receipts = billedMovements.filter(({ direction, movement }) =>
    direction === "incoming" && (!measureSupplierReceipts || !isReversedReceiptMovement(movement)));
  const billedPieces = (rows: typeof billedMovements) =>
    rows.reduce((sum, row) => sum + (row.pieces ?? 0), 0);

  const savedMetrics = frozenFurnitureMetrics(snapshotUsage.metrics);
  const liveMetrics = usageAlreadyFrozen || snapshotMode === "replace" ? {} :
    await loadFurnitureBillingMetrics(db.collection("furniture_accounts").doc(customerCode), competencia, transaction);
  const baselineMetrics = { ...savedMetrics };
  for (const [source, amount] of Object.entries(liveMetrics)) {
    baselineMetrics[source] = (baselineMetrics[source] ?? 0) + amount;
  }
  const currentUsage = {
    metrics: liveMetrics,
    custo_estoque: inventoryValue,
    entradas_pecas: billedPieces(receipts),
    saidas_pecas: billedPieces(billedMovements.filter(row => row.direction === "outgoing")),
    movimentacoes: billedMovements.length,
  };
  const usage: BillingUsage =
    snapshotMode === "replace" || snapshotMode === "frozen"
      ? {
          metrics: savedMetrics,
          custo_estoque: billingUsageNumber(snapshotUsage.custo_estoque),
          entradas_pecas: refreshReceipts ? currentUsage.entradas_pecas : billingUsageNumber(snapshotUsage.entradas_pecas),
          saidas_pecas: billingUsageNumber(snapshotUsage.saidas_pecas),
          movimentacoes: billingUsageNumber(snapshotUsage.movimentacoes),
        }
      : snapshotMode === "baseline"
        ? {
            metrics: baselineMetrics,
            custo_estoque: openingInventoryInProgress
              ? billingUsageNumber(snapshotUsage.custo_estoque)
              : currentUsage.custo_estoque,
            entradas_pecas:
              billingUsageNumber(snapshotUsage.entradas_pecas) +
              currentUsage.entradas_pecas,
            saidas_pecas:
              billingUsageNumber(snapshotUsage.saidas_pecas) +
              currentUsage.saidas_pecas,
            movimentacoes:
              billingUsageNumber(snapshotUsage.movimentacoes) +
              currentUsage.movimentacoes,
          }
        : currentUsage;


  if (sources.length) {
    const saved = (operationalData.operational_sources ?? {}) as {metrics?: Record<string, number>; evidence?: Record<string, BillingSourceEvidence>};
    // Somente a base do seguro fica presa ao corte. Até a emissão,
    // cancelamentos e correções do WMS devem invalidar a revisão anterior.
    const missing = sources.filter(source => !saved.evidence?.[source] ||
      source !== "ad_valorem" && (source !== "mov_entrada_pecas" || refreshReceipts));
    const measured = await readBillingOperationalSources(
      db, transaction, customerCode, competencia, missing, customerBilling.policy?.max_supply_weight_kg,
    );
    const historical = !!snapshotMode && operationalData.operational_sources?.basis !== "live";
    for (const [name, evidence] of Object.entries(measured.evidence)) {
      if (historical && !evidence.record_count) {
        evidence.status = "unavailable";
        evidence.description += " A foto anterior do período não registrou esta medição.";
        delete measured.metrics[name];
      }
    }
    if (missing.includes("ad_valorem")) {
      const source = "Valor de custo dos estoques no WMS";
      const description = "Saldo próprio do cliente valorizado pelo custo do catálogo ou pelo custo total legado.";
      if ((snapshotMode === "frozen" || snapshotMode === "replace" || snapshotMode === "baseline" && openingInventoryInProgress)) {
        const recorded = snapshotUsage.custo_estoque != null && Number.isFinite(Number(snapshotUsage.custo_estoque));
        measured.evidence.ad_valorem = billingEvidence(source, "Base do seguro registrada na foto desta competência.", recorded ? 1 : 0, recorded ? 0 : 1);
      } else {
        const detail=laterActivity ? description+" Há movimentação posterior ao mês e não havia foto de custo para confirmar a base histórica." : description;
        measured.evidence.ad_valorem = billingEvidence(source, detail, valuation.known, valuation.missing + Number(laterActivity),
          valuation.samples);
      }
    }
    if (missing.includes("mov_entrada_pecas")) {
      const frozen = (snapshotMode === "frozen" || snapshotMode === "replace") && !refreshReceipts;
      const snapshotHasValue = snapshotUsage.entradas_pecas != null && Number.isFinite(Number(snapshotUsage.entradas_pecas));
      const unverified = receipts.filter(m => !m.movement.source || m.pieces === null).length;
      measured.evidence.mov_entrada_pecas = billingEvidence("Entradas de mercadoria",
        frozen ? "Peças de entrada registradas na foto da competência." : "Peças contabilizadas no recebimento. Guarda, devolução e ajuste interno ficam fora.",
        frozen ? Number(snapshotHasValue) : receipts.filter(m=>m.pieces!==null).length,
        frozen ? Number(!snapshotHasValue) : unverified + Number(snapshotMode === "baseline" && !snapshotHasValue),
        receipts.map(({movement, pieces}) => ({
          id: String(movement.id), quantity: pieces,
          date: billingMovementDate(movement), stock_id: String(movement.stock_id ?? "store"),
          ...(movement.receipt_id ? { receipt_id: String(movement.receipt_id) } : {}),
          ...(movement.receipt_number ? { receipt_number: String(movement.receipt_number) } : {}),
        })));
    }
    // Uma pendência nova pode retirar um subtotal antes comprovado.
    usage.metrics = { ...usage.metrics, ...Object.fromEntries(sources.flatMap(source => {
      const value = measured.evidence[source] ? measured.metrics[source] : saved.metrics?.[source];
      return value === undefined ? [] : [[source, value]];
    })) };
    usage.evidence = {...Object.fromEntries(sources.filter(k=>saved.evidence?.[k]).map(k=>[k,saved.evidence![k]!])),...measured.evidence};
  }

  const orderFreights = !resolvePrices ? [] : transaction
    ? await readBillingOrderFreights(db, transaction, customerCode, competencia)
    : await db.runTransaction(tx => readBillingOrderFreights(db, tx, customerCode, competencia), { readOnly: true });

  return {
    orderFreights,
    competencia,
    priceList,
    // Old counts were pieces and can never be converted into pallet occupancy.
    manualQuantities: manualQuantities.filter((row) => !furniturePieces.has(String(row.price_list_id))),
    manualAdjustments: adjustmentsFromStored(manualData.adjustments),
    reviewItems: (Array.isArray(manualData.review_items) ? manualData.review_items : [])
      .filter((row) => !furniturePieces.has(String(row.price_list_id))),
    excludedFurniturePieceIds: [...furniturePieces],
    reviewSequence: Number.isSafeInteger(manualData.review_sequence) && manualData.review_sequence >= 0 ? manualData.review_sequence : 0,
    adValoremRate: Number(config.ad_valorem_rate ?? 0.005),
    usage,
  };
}

/**
 * Mês já terminou e ainda não há foto: grava custo, entradas, saídas e
 * movimentos uma vez. Prévia e emissão seguintes leem só essa foto.
 */
async function ensureFrozenBillingUsage(customerCode: string, competencia: string, now: Date) {
  if (!isCompetenciaClosed(competencia, now)) return;
  await db.runTransaction(async tx => {
    const resolved = await resolveBillingDocument(db, collectionNames.billingOperationalSnapshots, customerCode, competencia, tx);
    const snap = resolved.snapshot;
    const mode = String(snap.get("mode") ?? "");
    if (!shouldFreezeCompetencia(mode, true)) {
      const {measuredSources} = await loadBillingCustomerSettings(db, customerCode, competencia, tx);
      if (measuredSources.every(source=>snap.get("operational_sources.evidence")?.[source])) return;
    }
    const calculation = await loadBillingCalculation(competencia, customerCode, tx, { resolvePrices: false });
    const usage = calculation.usage!;
    const previous = snap.get("operational_sources.evidence") ?? {};
    const added = Object.entries(usage.evidence ?? {}).filter(([source]) => !previous[source]);
    const operational = added.length ? {operational_sources:{basis:snap.get("operational_sources.basis") ?? (snap.exists ? "historical" : "live"),metrics:usage.metrics ?? {}, evidence:Object.fromEntries(added)}} : {};
    if (!shouldFreezeCompetencia(mode, true)) {
      if (added.length && mode !== "baseline") tx.set(resolved.ref, operational, {merge:true});
      return;
    }
    tx.set(resolved.ref,{
      mode: "frozen", customer_code: customerCode, competencia,
      usage: { custo_estoque:usage.custo_estoque,entradas_pecas:usage.entradas_pecas,saidas_pecas:usage.saidas_pecas,movimentacoes:usage.movimentacoes,
        ...(Object.keys(frozenFurnitureMetrics(usage.metrics)).length ? { metrics: frozenFurnitureMetrics(usage.metrics) } : {}) },
      ...operational, frozen_at: FieldValue.serverTimestamp(),
    },{merge:true});
  });
}

function billingAuditEvent(
  id: string,
  input: {
    type: string;
    title: string;
    description: string;
    competencia: string;
    customerCode: string;
    actor: Profile;
    payload?: Record<string, unknown>;
  },
) {
  return compactPayload({
    id,
    type: input.type,
    title: input.title,
    description: input.description,
    severity: "info",
    entity_type: "fatura",
    entity_id: input.competencia,
    customer_code: input.customerCode,
    payload: input.payload ?? {},
    occurred_at: new Date().toISOString(),
    source: "functions_billing",
    actor: compactPayload({
      uid: input.actor.uid,
      email: input.actor.email,
      name: input.actor.name,
      role: input.actor.role,
    }),
    created_at: FieldValue.serverTimestamp(),
  });
}

const PRODUCT_WRITE_FIELDS = [
  "cod_cliente",
  "produto",
  "genero",
  "categoria",
  "grupo",
  "cor",
  "tamanho",
  "preco_unit",
] as const;
const SKU_WRITE_FIELDS = [
  "cod_btg",
  "cod_cliente",
  "produto",
  "estoque_tipo",
  "genero",
  "categoria",
  "cor",
  "tamanho",
  "estado",
  "estoque_minimo",
  // Não vai para o cadastro: vira catalog_prices, só para quem vê preço.
  "preco_unit",
] as const;
const BILLING_PRICE_WRITE_FIELDS = [
  "grupo",
  "item",
  "unidade",
  "valor_unit",
  "auto_source",
  "ordem",
  "ativo",
] as const;
const BILLING_CONFIG_WRITE_FIELDS = [
  "ad_valorem_rate",
  "cliente_nome",
  "cliente_email",
] as const;
// Modelo de operação e sigla do SKU: validados em domain/customer-profile.ts
// (docs/multicliente-modelos-de-operacao.md).
const CUSTOMER_WRITE_FIELDS = [
  "code",
  "name",
  "legal_name",
  "document",
  "status",
  "portal_status",
  "billing_mode",
  "default_currency",
  "primary_contact_name",
  "primary_contact_email",
  "notes",
  "operation_template",
  "sku_prefix",
  "modules",
] as const;
const CUSTOMER_ACCOUNT_WRITE_FIELDS = [
  "customer_code",
  "user_id",
  "email",
  "name",
  "role",
  "status",
  "portal_access",
  "notes",
] as const;
const DOCUMENT_WRITE_FIELDS = [
  "customer_code",
  "file_name",
  "title",
  "document_type",
  "entity_type",
  "entity_id",
  "status",
  "visibility",
  "customer_visible",
  "file_url",
  "external_url",
  "storage_path",
  "content_type",
  "size_bytes",
  "reference",
  "notes",
  "source",
  "competencia",
  "issued_at",
  "received_at",
  "signed_at",
  "ai_summary",
  "ai_tags",
  "ai_status",
  "ai_confidence",
  "ai_reviewed_at",
  "extracted_fields",
  "review_notes",
  "reviewed_by",
  "reviewed_at",
  "content_extraction_status",
  "content_extracted_at",
  "content_excerpt",
  "content_char_count",
  "content_source",
  "knowledge_id",
  "knowledge_status",
  "knowledge_requires_approval",
  "knowledge_review_note",
  "knowledge_approved_by",
  "knowledge_approved_at",
  "knowledge_rejected_by",
  "knowledge_rejected_at",
  "operational_action_status",
  "operational_action_type",
  "operational_action_id",
  "operational_target_type",
  "operational_target_id",
  "operational_target_number",
  "operational_action_note",
  "operational_action_created_by",
  "operational_action_created_at",
] as const;
// Convite e troca de papel aceitam os 11 papéis da plataforma. O app só
// oferece os novos onde a liberação está ligada (lib/liberacao.ts).
const VALID_ROLES: Role[] = [...PLATFORM_ROLES];

function managedCollection(
  resource: z.infer<typeof ManagedEntityMutationSchema>["resource"],
) {
  const mapping = {
    products: collectionNames.products,
    skus: collectionNames.skus,
    billing_price_list: collectionNames.billingPriceList,
    billing_config: collectionNames.billingConfig,
    ai_agent_inbox: collectionNames.agentInbox,
    users: collectionNames.users,
    invites: collectionNames.invites,
    customers: collectionNames.customers,
    customer_accounts: collectionNames.customerAccounts,
    documents: collectionNames.documents,
  } as const;
  return mapping[resource];
}

function publicManagedId(resource: string, documentId: string) {
  if (resource === "billing_price_list" && /^\d+$/.test(documentId)) {
    return Number(documentId);
  }
  return documentId;
}

type ManagedCatalogIdentity =
  | {
      resource: "products";
      documentId: string;
      clientCode: string;
    }
  | {
      resource: "skus";
      documentId: string;
      clientCode: string;
      skuCode: string;
    };

function catalogCodeForMutation(
  input: z.infer<typeof ManagedEntityMutationSchema>,
  before: Record<string, unknown>,
  field: "cod_cliente" | "cod_btg",
  label: string,
) {
  if (input.action === "create") {
    return requiredCatalogIdentity(input.data[field], label);
  }

  const current = requiredCatalogIdentity(before[field], label);
  if (Object.prototype.hasOwnProperty.call(input.data, field)) {
    const requested = requiredCatalogIdentity(input.data[field], label);
    if (requested !== current) {
      throw new HttpsError(
        "failed-precondition",
        `${label} é uma identidade imutável. Arquive o cadastro incorreto e revise as referências antes de criar outro.`,
        { code: "CATALOG_IDENTITY_IMMUTABLE", field },
      );
    }
  }
  return current;
}

function managedCatalogIdentity(
  input: z.infer<typeof ManagedEntityMutationSchema>,
  documentId: string,
  before: Record<string, unknown>,
): ManagedCatalogIdentity | undefined {
  if (
    !["products", "skus"].includes(input.resource) ||
    input.action === "archive"
  ) {
    return undefined;
  }

  const clientCode = catalogCodeForMutation(
    input,
    before,
    "cod_cliente",
    "Código do cliente",
  );
  if (input.resource === "products") {
    return { resource: "products", documentId, clientCode };
  }

  return {
    resource: "skus",
    documentId,
    clientCode,
    skuCode: catalogCodeForMutation(
      input,
      before,
      "cod_btg",
      "Código SKU",
    ),
  };
}

// A chave do claim usa o cliente legado de propósito: SKU e código do cliente
// ainda são únicos no catálogo inteiro (`skus/{sku}`, `products/{código}`),
// não por cliente. O `customer_code` gravado no claim também fica a BTG; nada
// o lê hoje. Separar o código do cliente por cliente muda a chave, esse campo
// e as consultas de assertManagedCatalogIdentityAvailable juntos.
function managedCatalogIdentityClaims(identity: ManagedCatalogIdentity) {
  const values =
    identity.resource === "products"
      ? [{ kind: "product_client_code", value: identity.clientCode }]
      : [
          { kind: "sku_code", value: identity.skuCode },
          { kind: "sku_client_code", value: identity.clientCode },
        ];
  return values.map(({ kind, value }) => ({
    kind,
    value,
    ref: db
      .collection(collectionNames.catalogIdentities)
      .doc(
        `identity_${stableHash({
          customer_code: DEFAULT_CUSTOMER,
          kind,
          value,
        }).slice(0, 48)}`,
      ),
  }));
}

async function assertManagedCatalogIdentityAvailable(
  transaction: Transaction,
  identity: ManagedCatalogIdentity,
) {
  const claims = managedCatalogIdentityClaims(identity);
  const queries =
    identity.resource === "products"
      ? [
          db
            .collection(collectionNames.products)
            .where("cod_cliente_key", "==", identity.clientCode),
          db
            .collection(collectionNames.products)
            .where("cod_cliente", "==", identity.clientCode),
        ]
      : [
          db
            .collection(collectionNames.skus)
            .where("sku_code_key", "==", identity.skuCode),
          db
            .collection(collectionNames.skus)
            .where("cod_btg", "==", identity.skuCode),
          db
            .collection(collectionNames.skus)
            .where("sku_code", "==", identity.skuCode),
          db
            .collection(collectionNames.skus)
            .where("cod_cliente_key", "==", identity.clientCode),
          db
            .collection(collectionNames.skus)
            .where("cod_cliente", "==", identity.clientCode),
        ];
  const [claimSnapshots, querySnapshots] = await Promise.all([
    Promise.all(claims.map(({ ref }) => transaction.get(ref))),
    Promise.all(queries.map((query) => transaction.get(query))),
  ]);

  for (let index = 0; index < claimSnapshots.length; index += 1) {
    const snapshot = claimSnapshots[index];
    if (!snapshot.exists) continue;
    const claim = snapshot.data() ?? {};
    if (
      claim.resource !== identity.resource ||
      claim.document_id !== identity.documentId ||
      claim.canonical_value !== claims[index].value
    ) {
      throw new HttpsError(
        "already-exists",
        `A identidade canônica ${claims[index].value} já pertence a outro cadastro.`,
        {
          code: "CATALOG_IDENTITY_DUPLICATE",
          conflicting_document_id: claim.document_id ?? null,
        },
      );
    }
  }

  const conflictingDocumentIds = [
    ...new Set(
      querySnapshots
        .flatMap((snapshot) => snapshot.docs)
        .map((snapshot) => snapshot.id)
        .filter((id) => id !== identity.documentId),
    ),
  ];
  if (conflictingDocumentIds.length) {
    throw new HttpsError(
      "already-exists",
      "O código informado já está vinculado a outro cadastro do catálogo.",
      {
        code: "CATALOG_IDENTITY_DUPLICATE",
        conflicting_document_ids: conflictingDocumentIds,
      },
    );
  }

  return claims;
}

function billingMutationCustomer(value: unknown): string {
  if (value === undefined) return DEFAULT_CUSTOMER;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 200) {
    throw new HttpsError("invalid-argument", "Informe o cliente do faturamento.");
  }
  return value.trim();
}

function managedDocumentId(input: z.infer<typeof ManagedEntityMutationSchema>) {
  if (input.action === "create" && input.resource === "products") {
    const documentId = safeDocId(
      requiredCatalogIdentity(input.data.cod_cliente, "Código do cliente"),
    );
    if (input.id && safeDocId(normalizedCatalogIdentity(input.id)) !== documentId) {
      throw new HttpsError(
        "invalid-argument",
        "O ID informado não corresponde ao código canônico do produto.",
      );
    }
    return documentId;
  }
  if (input.action === "create" && input.resource === "skus") {
    const documentId = safeDocId(
      requiredCatalogIdentity(input.data.cod_btg, "Código SKU"),
    );
    if (input.id && safeDocId(normalizedCatalogIdentity(input.id)) !== documentId) {
      throw new HttpsError(
        "invalid-argument",
        "O ID informado não corresponde ao código canônico do SKU.",
      );
    }
    return documentId;
  }
  if (input.resource === "billing_config") {
    return input.data.customer_code == null ? "default" : customerBillingConfigId(billingMutationCustomer(input.data.customer_code));
  }
  if (input.resource === "invites" && input.action === "create") {
    // O id do convite é o token do link, que dá o convite a quem o tem: só
    // o token longo e aleatório da tela de Usuários (18 bytes em
    // hexadecimal), nunca um id curto ou a hora.
    const token = String(input.id ?? input.data.token ?? "").trim();
    if (!/^[0-9a-f]{32,128}$/.test(token)) {
      throw new HttpsError("invalid-argument", "O convite precisa do token gerado pela tela de Usuários.");
    }
    return token;
  }
  if (input.id) return safeDocId(input.id);
  if (input.action !== "create") {
    throw new HttpsError("invalid-argument", "Informe o registro a alterar.");
  }
  if (input.resource === "customers") {
    const code = String(input.data.code ?? "").trim();
    if (code) return safeDocId(code);
  }
  if (input.resource === "customer_accounts") {
    const userId = String(input.data.user_id ?? "").trim();
    if (userId) return safeDocId(userId);
    const customerCode = String(input.data.customer_code ?? "").trim();
    const email = String(input.data.email ?? "").trim().toLowerCase();
    if (customerCode && email) return safeDocId(`${customerCode}_${email}`);
  }
  if (input.resource === "documents") {
    const customerCode = String(input.data.customer_code ?? DEFAULT_CUSTOMER).trim();
    const entityType = String(input.data.entity_type ?? "operacional").trim();
    const entityId = String(input.data.entity_id ?? "").trim();
    const fileName = String(
      input.data.file_name ?? input.data.title ?? input.data.reference ?? "",
    ).trim();
    const seed = [customerCode, entityType, entityId, fileName, input.idempotency_key]
      .filter(Boolean)
      .join("_");
    return safeDocId(seed || `document_${Date.now()}`);
  }
  return String(Date.now());
}

function assertManagedAction(
  input: z.infer<typeof ManagedEntityMutationSchema>,
  profile: Profile,
) {
  if (["products", "skus"].includes(input.resource)) {
    requireCatalogWrite(profile);
    if (!["create", "update", "archive"].includes(input.action)) {
      throw new HttpsError("invalid-argument", "Ação de catálogo inválida.");
    }
    // Produto novo nasce no Receber e na Contagem, com SKU gerado
    // (domain/catalog-codes.ts); aqui só edição e arquivamento.
    assertManagedCatalogCreateAllowed(input.resource, input.action);
    return;
  }
  if (["billing_price_list", "billing_config"].includes(input.resource)) {
    requireBillingWrite(profile);
    const actions =
      input.resource === "billing_config"
        ? ["update"]
        : ["create", "update", "archive"];
    if (!actions.includes(input.action)) {
      throw new HttpsError("invalid-argument", "Ação de faturamento inválida.");
    }
    return;
  }
  if (input.resource === "ai_agent_inbox") {
    if (!["owner", "admin", "interno"].includes(profile.role)) {
      throw new HttpsError(
        "permission-denied",
        "Perfil sem permissão para tratar alertas.",
      );
    }
    if (input.action !== "resolve") {
      throw new HttpsError("invalid-argument", "Ação de alerta inválida.");
    }
    return;
  }
  if (input.resource === "documents") {
    if (!["owner", "admin", "interno", "wms", "financeiro"].includes(profile.role)) {
      throw new HttpsError(
        "permission-denied",
        "Perfil sem permissao para administrar documentos.",
      );
    }
    if (!["create", "update", "archive"].includes(input.action)) {
      throw new HttpsError("invalid-argument", "Acao de documento invalida.");
    }
    // Finance may only touch billing documents (mirrors firestore.rules isBillingDocument).
    if (profile.role === "financeiro") {
      const entityType = String(
        input.data?.entity_type ?? "",
      ).trim();
      if (
        input.action === "create" &&
        !["fatura", "billing", "invoice"].includes(entityType)
      ) {
        throw new HttpsError(
          "permission-denied",
          "Financeiro so pode criar documentos de faturamento.",
        );
      }
    }
    return;
  }
  requireAccessWrite(profile);
  if (input.resource === "users" && !["set_role", "archive"].includes(input.action)) {
    throw new HttpsError("invalid-argument", "Ação de usuário inválida.");
  }
  if (
    input.resource === "invites" &&
    !["create", "update", "archive"].includes(input.action)
  ) {
    throw new HttpsError("invalid-argument", "Ação de convite inválida.");
  }
  if (
    input.resource === "customers" &&
    !["create", "update", "archive"].includes(input.action)
  ) {
    throw new HttpsError("invalid-argument", "Ação de cliente inválida.");
  }
  if (
    input.resource === "customer_accounts" &&
    !["create", "update", "archive"].includes(input.action)
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Ação de vínculo de cliente inválida.",
    );
  }
}

/**
 * O nome e o tamanho do produto no Catálogo, pelo padrão de 06/11/2026
 * (domain/nome-para-gravar.ts). Só quando o nome ou o tamanho mudam: editar
 * a cor de um produto cujo nome antigo ainda tem o tamanho não trava nem
 * renomeia (os nomes antigos mudam no passo 3, com a planilha revisada). Nome
 * novo vai para o padrão, e o que contradiz o código para com a frase da tela;
 * tamanho novo vai para maiúsculas e não pode contradizer o código.
 */
function nomeDoCatalogo(data: Record<string, unknown>, before: Record<string, unknown>, clientCode: string) {
  const has = (field: string) => Object.prototype.hasOwnProperty.call(data, field);
  const nomeMudou = has("produto") && String(data.produto ?? "").trim() !== String(before.produto ?? "").trim();
  const tamanhoMudou = has("tamanho") && String(data.tamanho ?? "").trim() !== String(before.tamanho ?? "").trim();
  if (nomeMudou) {
    const padrao = nomeParaGravar({
      nome: data.produto,
      codigo: clientCode,
      genero: has("genero") ? data.genero : before.genero,
      tamanho: has("tamanho") ? data.tamanho : before.tamanho,
    });
    data.produto = padrao.nome;
    if (padrao.tamanho && (has("tamanho") || !String(before.tamanho ?? "").trim())) data.tamanho = padrao.tamanho;
    return;
  }
  if (tamanhoMudou) {
    const tamanho = String(data.tamanho ?? "").trim();
    const problema = problemaDoNome({ nome: "Produto", codigo: clientCode, tamanho });
    if (problema?.tipo === "campo_com_outro_tamanho") {
      throw new HttpsError("invalid-argument", problema.mensagem, { code: "PRODUCT_NAME_SIZE", tipo: problema.tipo });
    }
    // A medida ("500ML" de uma garrafa) é a capacidade e fica como foi digitada.
    const doProduto = ehMedida(tamanho) ? null : tamanhoDoProduto({ codigo: clientCode, tamanho });
    if (doProduto) data.tamanho = doProduto;
  }
}

function managedWritePayload(
  input: z.infer<typeof ManagedEntityMutationSchema>,
  profile: Profile,
  documentId: string,
  before: Record<string, unknown>,
  catalogIdentity?: ManagedCatalogIdentity,
) {
  if (input.resource === "products") {
    const data = allowedFields(input.data, PRODUCT_WRITE_FIELDS);
    delete data.preco_unit;
    if (input.action !== "archive" && catalogIdentity) nomeDoCatalogo(data, before, catalogIdentity.clientCode);
    if (input.action === "create") {
      if (!String(data.produto ?? "").trim()) {
        throw new HttpsError(
          "invalid-argument",
          "Código e nome do produto são obrigatórios.",
        );
      }
      if (!catalogIdentity || catalogIdentity.resource !== "products") {
        throw new HttpsError("internal", "Identidade do produto não validada.");
      }
      return {
        ...data,
        id: catalogIdentity.clientCode,
        cod_cliente: catalogIdentity.clientCode,
        cod_cliente_key: catalogIdentity.clientCode,
        customer_code: DEFAULT_CUSTOMER,
        archived: false,
        status: "active",
        created_by: profile.uid,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }
    if (input.action === "archive") {
      return {
        archived: true,
        active: false,
        status: "archived",
        archived_by: profile.uid,
        archived_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }
    if (!catalogIdentity || catalogIdentity.resource !== "products") {
      throw new HttpsError("internal", "Identidade do produto não validada.");
    }
    return {
      ...data,
      cod_cliente: catalogIdentity.clientCode,
      cod_cliente_key: catalogIdentity.clientCode,
      ...publishedMoneyDeletes(),
      updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "skus") {
    const data = allowedFields(input.data, SKU_WRITE_FIELDS);
    delete data.preco_unit;
    if (input.action !== "archive" && catalogIdentity) nomeDoCatalogo(data, before, catalogIdentity.clientCode);
    if (Object.prototype.hasOwnProperty.call(data, "estoque_minimo")) {
      try {
        data.estoque_minimo = normalizeMinimumStock(data.estoque_minimo);
      } catch (error) {
        if (error instanceof MinimumStockError) {
          throw new HttpsError("invalid-argument", error.message);
        }
        throw error;
      }
    }
    if (input.action === "create") {
      if (!String(data.produto ?? "").trim()) {
        throw new HttpsError(
          "invalid-argument",
          "SKU, código do cliente e produto são obrigatórios.",
        );
      }
      if (
        !catalogIdentity ||
        catalogIdentity.resource !== "skus" ||
        !catalogIdentity.skuCode
      ) {
        throw new HttpsError("internal", "Identidade do SKU não validada.");
      }
      return {
        ...data,
        id: catalogIdentity.skuCode,
        cod_btg: catalogIdentity.skuCode,
        sku_code: catalogIdentity.skuCode,
        sku_code_key: catalogIdentity.skuCode,
        cod_cliente: catalogIdentity.clientCode,
        cod_cliente_key: catalogIdentity.clientCode,
        customer_code: DEFAULT_CUSTOMER,
        estoque_atual: 0,
        estoque_reservado: 0,
        estoque_disponivel: 0,
        archived: false,
        status: "active",
        created_by: profile.uid,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }
    if (input.action === "archive") {
      return {
        archived: true,
        active: false,
        status: "archived",
        archived_by: profile.uid,
        archived_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }
    if (
      !catalogIdentity ||
      catalogIdentity.resource !== "skus" ||
      !catalogIdentity.skuCode
    ) {
      throw new HttpsError("internal", "Identidade do SKU não validada.");
    }
    return {
      ...data,
      cod_btg: catalogIdentity.skuCode,
      sku_code: catalogIdentity.skuCode,
      sku_code_key: catalogIdentity.skuCode,
      cod_cliente: catalogIdentity.clientCode,
      cod_cliente_key: catalogIdentity.clientCode,
      ...publishedMoneyDeletes(),
      updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "billing_price_list") {
    const data = allowedFields(input.data, BILLING_PRICE_WRITE_FIELDS);
    if (data.auto_source === "") data.auto_source = null;
    const customerCode = billingMutationCustomer(input.data.customer_code);
    if (input.action !== "create" && input.data.customer_code !== undefined &&
        billingCustomerOf(before.customer_code, DEFAULT_CUSTOMER) !== customerCode) {
      throw new HttpsError("failed-precondition", "O serviço pertence a outro cliente.");
    }
    const furnitureMetric = Object.values(FURNITURE_SOURCES).some(source => source === (data.auto_source ?? before.auto_source));
    if (furnitureMetric && input.action !== "archive") {
      data.unidade = furnitureBillingUnit(data.auto_source ?? before.auto_source);
      const linked = String(input.data.lpu_item_id ?? before.lpu_item_id ?? "").trim();
      if (!linked || linked.includes("/") || linked.length > 200) throw new HttpsError("invalid-argument", "Selecione o item da LPU do contrato.");
      data.lpu_item_id = linked;
    }
    if (input.action !== "archive") {
      if (!String(data.item ?? before.item ?? "").trim()) {
        throw new HttpsError(
          "invalid-argument",
          "Nome do serviço é obrigatório.",
        );
      }
      const amount = Number(data.valor_unit ?? before.valor_unit ?? 0);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new HttpsError("invalid-argument", "Valor unitário inválido.");
      }
      // O item ligado ao Comercial tira o preço da tabela dele (parte 7.3a).
      const linked =
        typeof before.lpu_item_id === "string" && before.lpu_item_id.trim();
      if (
        linked &&
        data.valor_unit !== undefined &&
        amount !== Number(before.valor_unit ?? 0)
      ) {
        throw new HttpsError(
          "failed-precondition",
          "O preço deste item vem da tabela do Comercial.",
        );
      }
    }
    if (input.action === "archive") {
      return {
        ativo: false,
        archived: true,
        archived_by: profile.uid,
        archived_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }
    return {
      ...data,
      ...(input.action === "create"
        ? {
            id: publicManagedId(input.resource, documentId),
            customer_code: customerCode,
            created_by: profile.uid,
            created_at: FieldValue.serverTimestamp(),
          }
        : { updated_by: profile.uid }),
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "billing_config") {
    const data = allowedFields(input.data, BILLING_CONFIG_WRITE_FIELDS);
    if (input.data.operational_policy !== undefined) {
      if (!input.data.customer_code) throw new HttpsError("invalid-argument", "Informe o cliente da configuração operacional.");
      const policy = billingPolicyPatch.safeParse(input.data.operational_policy);
      if (!policy.success) throw new HttpsError("invalid-argument", "Confira as fontes e a vigência informadas.");
      data.operational_policy = policy.data;
      const inherited = inheritedSourcesAfterPolicyEdit(before, policy.data.sources);
      if (inherited) Object.assign(data, inherited);
    }
    const rate = Number(data.ad_valorem_rate ?? before.ad_valorem_rate ?? 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
      throw new HttpsError("invalid-argument", "Taxa ad valorem inválida.");
    }
    return {
      ...data,
      id: documentId,
      ...(input.data.customer_code == null ? {} : { customer_code: billingMutationCustomer(input.data.customer_code) }),
      updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "ai_agent_inbox") {
    return {
      status: "resolved",
      resolved_by: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      resolved_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "documents") {
    const data = allowedFields(input.data, DOCUMENT_WRITE_FIELDS);

    const beforeCustomerCode = String(before.customer_code ?? "").trim();
    const requestedCustomerCode = String(
      data.customer_code ?? before.customer_code ?? DEFAULT_CUSTOMER,
    ).trim();
    const isPrivilegedPublisher = ["owner", "admin", "interno"].includes(
      profile.role,
    );
    const isWms = profile.role === "wms";
    const isFinance = profile.role === "financeiro";

    const isBillingDoc = (entityType: string) =>
      ["fatura", "billing", "invoice"].includes(entityType);

    const beforeEntityType = String(
      before.entity_type ?? before.document_type ?? "",
    ).trim();
    const nextEntityType = String(
      data.entity_type ?? before.entity_type ?? "operacional",
    ).trim();

    // Arquivar grava customer_visible/visibility — exatamente os campos que
    // publicationFieldsUntouched() proíbe o wms de tocar. Sem esta checagem o
    // caminho de arquivamento saía antes das guardas de papel e despublicava
    // um documento do portal pelo Admin SDK, contornando as regras.
    if (input.action === "archive") {
      const wasPublished =
        before.customer_visible === true ||
        String(before.visibility ?? "") === "client";
      if (isWms && wasPublished) {
        throw new HttpsError(
          "permission-denied",
          "WMS nao pode arquivar um documento publicado para o cliente.",
        );
      }
      if (isFinance && !isBillingDoc(beforeEntityType)) {
        throw new HttpsError(
          "permission-denied",
          "Financeiro so pode arquivar documentos de faturamento.",
        );
      }
      return {
        status: "archived",
        archived: true,
        customer_visible: false,
        visibility: "internal",
        archived_by: profile.uid,
        archived_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }

    // Mirror firestore.rules: wms cannot change customer_code or publication fields.
    if (isWms) {
      if (
        input.action === "update" &&
        data.customer_code !== undefined &&
        String(data.customer_code).trim() !== beforeCustomerCode
      ) {
        throw new HttpsError(
          "permission-denied",
          "WMS nao pode alterar o cliente de um documento.",
        );
      }
      if (
        data.customer_visible !== undefined ||
        data.visibility !== undefined ||
        data.published_at !== undefined
      ) {
        throw new HttpsError(
          "permission-denied",
          "WMS nao pode publicar ou alterar visibilidade de documentos.",
        );
      }
    }

    // Mirror firestore.rules: finance only on billing docs, customer_code preserved.
    if (isFinance) {
      if (
        input.action === "update" &&
        (!isBillingDoc(beforeEntityType) || !isBillingDoc(nextEntityType))
      ) {
        throw new HttpsError(
          "permission-denied",
          "Financeiro so pode alterar documentos de faturamento.",
        );
      }
      if (input.action === "create" && !isBillingDoc(nextEntityType)) {
        throw new HttpsError(
          "permission-denied",
          "Financeiro so pode criar documentos de faturamento.",
        );
      }
      if (
        input.action === "update" &&
        data.customer_code !== undefined &&
        String(data.customer_code).trim() !== beforeCustomerCode
      ) {
        throw new HttpsError(
          "permission-denied",
          "Financeiro nao pode alterar o cliente de um documento.",
        );
      }
      if (
        data.customer_visible !== undefined ||
        data.visibility !== undefined ||
        data.published_at !== undefined
      ) {
        throw new HttpsError(
          "permission-denied",
          "Financeiro nao pode alterar visibilidade de documentos.",
        );
      }
    }

    const customerCode =
      isWms || isFinance
        ? beforeCustomerCode || requestedCustomerCode
        : requestedCustomerCode;
    const title = String(
      data.title ?? data.file_name ?? before.title ?? before.file_name ?? "",
    ).trim();
    const fileName = String(
      data.file_name ?? data.title ?? before.file_name ?? before.title ?? "",
    ).trim();
    const documentType = String(
      data.document_type ?? before.document_type ?? "operacional",
    ).trim();
    const entityType = nextEntityType || "operacional";
    const entityId = String(data.entity_id ?? before.entity_id ?? "").trim();

    let customerVisible: boolean;
    let visibility: string;
    if (isWms || isFinance) {
      customerVisible = before.customer_visible === true;
      visibility = String(before.visibility ?? "internal");
    } else if (isPrivilegedPublisher) {
      customerVisible =
        data.customer_visible === undefined
          ? before.customer_visible !== false
          : data.customer_visible !== false;
      visibility = customerVisible
        ? String(data.visibility ?? before.visibility ?? "customer")
        : "internal";
    } else {
      customerVisible = before.customer_visible === true;
      visibility = String(before.visibility ?? "internal");
    }

    if (!customerCode || !title || !fileName) {
      throw new HttpsError(
        "invalid-argument",
        "Cliente, titulo e nome do documento sao obrigatorios.",
      );
    }

    return {
      ...data,
      id: publicManagedId(input.resource, documentId),
      customer_code: customerCode,
      title,
      file_name: fileName,
      document_type: documentType || "operacional",
      entity_type: entityType || "operacional",
      entity_id: entityId || documentId,
      status: String(data.status ?? before.status ?? "published"),
      visibility,
      customer_visible: customerVisible,
      archived: false,
      ...(input.action === "create"
        ? {
            created_by: profile.uid,
            created_at: FieldValue.serverTimestamp(),
          }
        : { updated_by: profile.uid }),
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "users") {
    if (input.action === "archive") return userDirectoryArchivePayload(documentId, before, profile);
    const nextRole = String(input.data.role ?? "") as Role;
    if (!VALID_ROLES.includes(nextRole)) {
      throw new HttpsError("invalid-argument", "Perfil de acesso inválido.");
    }
    if (documentId === profile.uid) {
      throw new HttpsError(
        "failed-precondition",
        "Seu próprio perfil não pode ser alterado por esta tela.",
      );
    }
    if (
      profile.role === "admin" &&
      (["owner", "admin"].includes(String(before.role)) ||
        ["owner", "admin"].includes(nextRole))
    ) {
      throw new HttpsError(
        "permission-denied",
        "Somente o owner pode administrar perfis owner ou admin.",
      );
    }
    return {
      role: nextRole,
      role_updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  if (input.resource === "customers") {
    if (!["create", "update", "archive"].includes(input.action)) {
      throw new HttpsError("invalid-argument", "Ação de cliente inválida.");
    }
    return buildCustomerPayload({
      action: input.action as "create" | "update" | "archive",
      data: allowedFields(input.data, CUSTOMER_WRITE_FIELDS),
      before,
      documentId,
      actorUid: profile.uid,
    });
  }

  if (input.resource === "customer_accounts") {
    const data = allowedFields(input.data, CUSTOMER_ACCOUNT_WRITE_FIELDS);
    if (input.action === "archive") {
      return {
        status: "archived",
        archived: true,
        archived_by: profile.uid,
        archived_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      };
    }
    const customerCode = String(
      data.customer_code ?? before.customer_code ?? "",
    ).trim();
    const email = String(data.email ?? before.email ?? "")
      .trim()
      .toLowerCase();
    const userId = String(data.user_id ?? before.user_id ?? "").trim();
    if (!customerCode || (!email && !userId)) {
      throw new HttpsError(
        "invalid-argument",
        "Informe o cliente e o e-mail ou ID do usuário.",
      );
    }
    return {
      ...data,
      id: documentId,
      customer_code: customerCode,
      email: email || null,
      user_id: userId || null,
      role: String(data.role ?? before.role ?? "cliente"),
      status: String(data.status ?? before.status ?? "active"),
      portal_access: String(
        data.portal_access ?? before.portal_access ?? "enabled",
      ),
      archived: false,
      ...(input.action === "create"
        ? {
            created_by: profile.uid,
            created_at: FieldValue.serverTimestamp(),
          }
        : { updated_by: profile.uid }),
      updated_at: FieldValue.serverTimestamp(),
    };
  }

  const inviteRole = String(input.data.role ?? before.role ?? "") as Role;
  if (input.action === "archive") {
    if (before.status !== "pending") {
      throw new HttpsError(
        "failed-precondition",
        "Somente convites pendentes podem ser revogados.",
      );
    }
    return {
      status: "revoked",
      revoked_by: profile.uid,
      revoked_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    };
  }
  // `update` é exclusivamente reenvio: nunca altera destinatário ou acesso.
  if (input.action === "update") {
    if (Object.keys(input.data).length) {
      throw new HttpsError("invalid-argument", "O reenvio não aceita campos para alterar o convite.");
    }
    if (before.status !== "pending") {
      throw new HttpsError("failed-precondition", "Somente convites pendentes podem ser reenviados.");
    }
    if (profile.role === "admin" && ["owner", "admin"].includes(String(before.role))) {
      throw new HttpsError("permission-denied", "Somente o owner pode convidar administradores.");
    }
    if (before.email_status === "pending" && before.login_preparation_pending !== true) {
      throw new HttpsError("failed-precondition", "O envio deste convite já está agendado.");
    }
    const requestedAt = before.email_requested_at as { toMillis?: () => number } | undefined;
    if (before.login_preparation_pending !== true && requestedAt?.toMillis && Date.now() - requestedAt.toMillis() < 60_000) {
      throw new HttpsError("failed-precondition", "Aguarde um minuto antes de reenviar o convite.");
    }
    if (!z.string().email().safeParse(before.email).success || !VALID_ROLES.includes(before.role as Role)) {
      throw new HttpsError("failed-precondition", "E-mail ou perfil do convite inválido.");
    }
    return { updated_at: FieldValue.serverTimestamp() };
  }
  const email = String(input.data.email ?? "")
    .trim()
    .toLowerCase();
  if (!z.string().email().safeParse(email).success || !VALID_ROLES.includes(inviteRole)) {
    throw new HttpsError(
      "invalid-argument",
      "E-mail ou perfil do convite inválido.",
    );
  }
  if (profile.role === "admin" && ["owner", "admin"].includes(inviteRole)) {
    throw new HttpsError(
      "permission-denied",
      "Somente o owner pode convidar administradores.",
    );
  }
  const customerCode = String(input.data.customer_code ?? "").trim();
  if (inviteRole === "cliente" && !customerCode) {
    throw new HttpsError("invalid-argument", "Informe o cliente do convite.");
  }
  return {
    id: documentId,
    nome: String(input.data.nome ?? "").trim(),
    email,
    role: inviteRole,
    customer_code: customerCode || "Dutelog",
    status: "pending",
    created_by: profile.uid,
    created_at: FieldValue.serverTimestamp(),
    expires_at: Timestamp.fromDate(prazoDoConvite(new Date())),
  };
}

function clientDocumentProjection(
  documentId: string,
  payload: Record<string, unknown>,
  before: Record<string, unknown>,
) {
  const customerCode = String(
    payload.customer_code ?? before.customer_code ?? DEFAULT_CUSTOMER,
  );
  const title = String(payload.title ?? before.title ?? payload.file_name ?? "");
  const fileName = String(payload.file_name ?? before.file_name ?? title);
  const documentType = String(
    payload.document_type ?? before.document_type ?? "operacional",
  );
  const entityType = String(
    payload.entity_type ?? before.entity_type ?? "operacional",
  );
  const entityId = String(payload.entity_id ?? before.entity_id ?? documentId);

  return compactPayload({
    id: documentId,
    document_id: documentId,
    customer_code: customerCode,
    stock_id: payload.stock_id ?? before.stock_id,
    title,
    file_name: fileName,
    document_type: documentType,
    entity_type: entityType,
    entity_id: entityId,
    status: String(payload.status ?? before.status ?? "published"),
    visibility: "customer",
    customer_visible: true,
    file_url: payload.file_url ?? before.file_url,
    external_url: payload.external_url ?? before.external_url,
    storage_path: payload.storage_path ?? before.storage_path,
    content_type: payload.content_type ?? before.content_type,
    size_bytes: payload.size_bytes ?? before.size_bytes,
    reference: payload.reference ?? before.reference,
    notes: payload.notes ?? before.notes,
    competencia: payload.competencia ?? before.competencia,
    issued_at: payload.issued_at ?? before.issued_at,
    received_at: payload.received_at ?? before.received_at,
    signed_at: payload.signed_at ?? before.signed_at,
    ai_summary: payload.ai_summary ?? before.ai_summary,
    ai_tags: payload.ai_tags ?? before.ai_tags,
    ai_status: payload.ai_status ?? before.ai_status,
    ai_confidence: payload.ai_confidence ?? before.ai_confidence,
    ai_reviewed_at: payload.ai_reviewed_at ?? before.ai_reviewed_at,
    extracted_fields: payload.extracted_fields ?? before.extracted_fields,
    review_notes: payload.review_notes ?? before.review_notes,
    content_extraction_status:
      payload.content_extraction_status ?? before.content_extraction_status,
    content_extracted_at:
      payload.content_extracted_at ?? before.content_extracted_at,
    content_excerpt: payload.content_excerpt ?? before.content_excerpt,
    content_char_count:
      payload.content_char_count ?? before.content_char_count,
    content_source: payload.content_source ?? before.content_source,
    knowledge_id: payload.knowledge_id ?? before.knowledge_id,
    knowledge_status: payload.knowledge_status ?? before.knowledge_status,
    knowledge_requires_approval:
      payload.knowledge_requires_approval ?? before.knowledge_requires_approval,
    knowledge_review_note:
      payload.knowledge_review_note ?? before.knowledge_review_note,
    knowledge_approved_by:
      payload.knowledge_approved_by ?? before.knowledge_approved_by,
    knowledge_approved_at:
      payload.knowledge_approved_at ?? before.knowledge_approved_at,
    knowledge_rejected_by:
      payload.knowledge_rejected_by ?? before.knowledge_rejected_by,
    knowledge_rejected_at:
      payload.knowledge_rejected_at ?? before.knowledge_rejected_at,
    operational_action_status:
      payload.operational_action_status ?? before.operational_action_status,
    operational_action_type:
      payload.operational_action_type ?? before.operational_action_type,
    operational_action_id:
      payload.operational_action_id ?? before.operational_action_id,
    operational_target_type:
      payload.operational_target_type ?? before.operational_target_type,
    operational_target_id:
      payload.operational_target_id ?? before.operational_target_id,
    operational_target_number:
      payload.operational_target_number ?? before.operational_target_number,
    operational_action_note:
      payload.operational_action_note ?? before.operational_action_note,
    operational_action_created_by:
      payload.operational_action_created_by ??
      before.operational_action_created_by,
    operational_action_created_at:
      payload.operational_action_created_at ??
      before.operational_action_created_at,
    updated_at: FieldValue.serverTimestamp(),
  });
}

export const mutateManagedEntity = onCall(async (request) => {
  const profile = await getProfile(request);
  const input = ManagedEntityMutationSchema.parse(request.data ?? {});
  assertManagedAction(input, profile);

  const documentId = managedDocumentId(input);
  const collectionName = managedCollection(input.resource);
  const targetRef = db.collection(collectionName).doc(documentId);
  const operationId = `managed_${stableHash({
    actor: profile.uid,
    nonce: input.idempotency_key,
  }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.managedOperations)
    .doc(operationId);
  const inputHash = stableHash({
    resource: input.resource,
    action: input.action,
    id: documentId,
    data: input.data,
  });
  const eventRef = db
    .collection(collectionNames.events)
    .doc(`evt_${operationId}`);
  const inventoryControlRef = db.collection("system_controls").doc("inventory");

  const result = await db.runTransaction(async (transaction) => {
    const [operationSnapshot, targetSnapshot, inventoryControlSnapshot] =
      await Promise.all([
        transaction.get(operationRef),
        transaction.get(targetRef),
        transaction.get(inventoryControlRef),
      ]);
    if (operationSnapshot.exists) {
      const operation = operationSnapshot.data() ?? {};
      if (operation.input_hash !== inputHash) {
        throw new HttpsError(
          "already-exists",
          "A chave de idempotência já foi usada com outro conteúdo.",
        );
      }
      return (
        operation.result ?? {
          ok: true,
          id: publicManagedId(input.resource, documentId),
        }
      );
    }

    if (
      ["products", "skus"].includes(input.resource) &&
      inventoryControlSnapshot.exists
    ) {
      const control = inventoryControlSnapshot.data() ?? {};
      if (
        control.movements_frozen === true ||
        control.reconciliation_status === "running"
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Cadastro manual de catálogo e SKUs está bloqueado enquanto as movimentações ou a reconciliação estiverem congeladas.",
          { code: "INVENTORY_OPERATIONS_FROZEN" },
        );
      }
    }

    const configUpsert =
      input.resource === "billing_config" && input.action === "update";
    if (input.action === "create" && targetSnapshot.exists) {
      throw new HttpsError("already-exists", "Registro já existente.");
    }
    if (input.action !== "create" && !targetSnapshot.exists && !configUpsert) {
      throw new HttpsError("not-found", "Registro não encontrado.");
    }

    // Papel e convite: quem administra o acesso, relido na transação.
    if (input.resource === "users" || input.resource === "invites") {
      await assertAccessActorCurrent(transaction, db, profile);
    }

    const before = (targetSnapshot.data() ?? {}) as Record<string, unknown>;
    if (input.resource === "billing_price_list" && input.action !== "archive" &&
        (isLegacyFurniturePieceLine(before) || isLegacyFurniturePieceLine({ ...before, ...input.data }))) {
      const customerCode = input.action === "create" ? billingMutationCustomer(input.data.customer_code)
        : billingCustomerOf(before.customer_code, DEFAULT_CUSTOMER);
      let informational = supportsFurniturePalletDetail(customerCode, DEFAULT_CUSTOMER);
      if (!informational) {
        const configured = await transaction.get(db.collection(collectionNames.billingPriceList)
          .where("customer_code", "==", customerCode).where("furniture_pallet_detail", "==", true));
        informational = supportsFurniturePalletDetail(customerCode, DEFAULT_CUSTOMER, configured.docs.map((doc) => doc.data()));
      }
      if (informational) throw new HttpsError("failed-precondition", "Informe os pallets de móveis na posição de pallets do fechamento.");
    }
    if (input.resource === "products" || input.resource === "skus") {
      await assertLegacyStockWritable(transaction, db, before.customer_code ?? DEFAULT_CUSTOMER);
    }
    const catalogIdentity = managedCatalogIdentity(input, documentId, before);
    const catalogIdentityClaims = catalogIdentity
      ? await assertManagedCatalogIdentityAvailable(transaction, catalogIdentity)
      : [];
    // Mínimo da ficha vai também para o portal do dono do SKU
    // (client_inventory). A leitura vem antes de qualquer escrita, como o
    // Firestore exige.
    const minimumChanged =
      input.resource === "skus" &&
      input.action === "update" &&
      Object.prototype.hasOwnProperty.call(input.data, "estoque_minimo");
    const minimumProjectionRefs = minimumChanged
      ? await readClientInventoryForSkuRecord(transaction, db, before, documentId)
      : [];
    if (input.resource === "invites" && typeof before.reinvite_user_id === "string") {
      const linked = await transaction.get(db.collection("users").doc(before.reinvite_user_id));
      if (!linked.exists) throw new HttpsError("failed-precondition", "O perfil deste convite não existe mais.");
      assertDirectoryPersonManageable(linked.id, linked.data() ?? {}, profile);
      if (input.action === "update" && linked.get("pending_invite_id") !== documentId) {
        throw new HttpsError("failed-precondition", "Este convite foi substituído. Use o convite mais recente.");
      }
    }
    const payload = managedWritePayload(
      input,
      profile,
      documentId,
      before,
      catalogIdentity,
    );
    if (input.resource === "customers" && before.operation_template === "mobiliario" &&
        (payload as Record<string, unknown>).operation_template !== undefined &&
        (payload as Record<string, unknown>).operation_template !== "mobiliario") {
      await assertLegacyStockWritable(transaction, db, before.customer_code ?? before.code ?? documentId);
    }
    // Código e raiz do CNPJ únicos entre todos os cadastros: leitura antes
    // das escritas.
    if (input.resource === "customers" && input.action === "create") {
      await assertCustomerIdentityAvailable(transaction, db, {
        code: (payload as Record<string, unknown>).code,
        document: (payload as Record<string, unknown>).document,
        documentId,
      });
    }
    // Convite de cliente: cadastro achado pelo código, cliente com sigla.
    const recoveringLogin = input.resource === "invites" && input.action === "update" && before.login_preparation_pending === true && before.email_status === "pending";
    const queueInviteEmail = input.resource === "invites" && ["create", "update"].includes(input.action) && !recoveringLogin;
    // Reenviar gira o token: o link anterior deixa de abrir na hora. O id novo
    // é aleatório. Não deriva da operação, porque o id dela vai para `events`,
    // que a equipe do armazém lê. A repetição da mesma chave devolve o recibo.
    let inviteToken = documentId;
    if (input.resource === "invites" && input.action === "update" && queueInviteEmail) {
      inviteToken = randomBytes(32).toString("hex");
    }
    if (queueInviteEmail) {
      await assertInviteCustomerAllowed(transaction, db, { ...before, ...payload });
      Object.assign(payload, {
        email_status: "pending",
        email_delivery_id: `mail_${inviteEventReference(inviteToken)}_${operationId}`,
        email_requested_at: FieldValue.serverTimestamp(),
        ...(input.action === "update" ? { expires_at: Timestamp.fromDate(prazoDoConvite(new Date())) } : {}),
      });
    }
    // Todas as leituras do reconvite vêm antes das escritas. O vínculo só
    // permite restaurar o perfil depois do aceite com e-mail confirmado.
    const reinvited = input.resource === "invites" && input.action === "create"
      ? await readReinvitedUser(transaction, db, String((payload as Record<string, unknown>).email), profile)
      : undefined;
    if (reinvited) Object.assign(payload, { reinvite_user_id: reinvited.id, login_preparation_pending: true });
    if (input.resource === "users" && input.action === "archive" && typeof before.pending_invite_id === "string") {
      const pending = await transaction.get(db.collection("invites").doc(before.pending_invite_id));
      if (pending.get("status") === "pending" && pending.get("reinvite_user_id") === documentId) {
        throw new HttpsError("failed-precondition", "Cancele o convite pendente antes de remover a pessoa da lista.");
      }
    }
    // Papel cliente: o customer_code da pessoa vira a fronteira dela
    // (invariante 4), com a conferência do convite de cliente.
    if (
      input.resource === "users" &&
      (payload as Record<string, unknown>).role === "cliente" &&
      before.role !== "cliente"
    ) {
      await assertClientRoleCustomer(transaction, db, before);
    }
    // Sigla do SKU única entre clientes ativos: leitura antes das escritas.
    // Sigla vazia (cliente sem wms) não consulta: não há o que ser único.
    const siglaInformada = (payload as Record<string, unknown>).sku_prefix;
    const siglaCanonica = canonicalSkuPrefix(typeof siglaInformada === "string" ? siglaInformada : "");
    if (input.resource === "customers" && input.action !== "archive" && siglaCanonica) {
      await assertSkuPrefixAvailable(transaction, db, siglaCanonica, documentId);
    }
    const modulos = (payload as Record<string, unknown>).modules;
    const limparSigla =
      input.resource === "customers" &&
      input.action === "update" &&
      Array.isArray(modulos) &&
      !modulos.includes("wms") &&
      Object.prototype.hasOwnProperty.call(input.data, "sku_prefix") &&
      !siglaCanonica;
    const gravacao = limparSigla
      ? { ...(payload as Record<string, unknown>), sku_prefix: FieldValue.delete() }
      : payload;
    if (input.resource === "invites" && input.action === "update" && inviteToken !== documentId) {
      const novoConvite: Record<string, unknown> = {
        ...before,
        ...(gravacao as Record<string, unknown>),
        id: inviteToken,
        status: "pending",
      };
      delete novoConvite.renewal_requested;
      delete novoConvite.renewal_requested_at;
      delete novoConvite.access_link_requests;
      transaction.create(targetRef.parent.doc(inviteToken), novoConvite);
      transaction.update(targetRef, {
        status: "replaced",
        replaced_by: inviteToken,
        replaced_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
      if (typeof before.reinvite_user_id === "string") {
        transaction.update(db.collection("users").doc(before.reinvite_user_id), {
          pending_invite_id: inviteToken,
          updated_at: FieldValue.serverTimestamp(),
        });
      }
    } else if (input.action === "create") {
      transaction.create(targetRef, gravacao);
    } else {
      transaction.set(targetRef, gravacao, { merge: true });
    }
    if (reinvited) {
      transaction.update(reinvited.ref, { pending_invite_id: documentId, updated_at: FieldValue.serverTimestamp() });
    }
    if (queueInviteEmail) {
      const emailId = String((payload as Record<string, unknown>).email_delivery_id);
      transaction.create(db.collection("email_outbox").doc(emailId), {
        id: emailId,
        kind: "access_invite",
        invite_id: inviteToken,
        customer_code: String((payload as Record<string, unknown>).customer_code ?? before.customer_code ?? "Dutelog"),
        status: "pending",
        tentativas: 0,
        erro: null,
        enviado_em: null,
        provider_id: null,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    if (
      input.resource === "products" &&
      input.action !== "archive" &&
      canSeeCatalogPrice(profile.role)
    ) {
      const requested = Number(
        (input.data as Record<string, unknown> | undefined)?.preco_unit,
      );
      const written = payload as Record<string, unknown>;
      const stockId = agentStockId({ stock_id: written.stock_id ?? before.stock_id });
      const itemCode = String(written.cod_cliente ?? before.cod_cliente ?? documentId);
      rememberCatalogPrice(transaction, db, {
        customerCode: String(
          written.customer_code ?? before.customer_code ?? DEFAULT_CUSTOMER,
        ),
        stockId,
        skuCode: stockId === "store" ? itemCode : String(written.sku_code ?? before.sku_code ?? written.cod_btg ?? before.cod_btg ?? documentId),
        itemCode,
        unitCost: requested,
      });
    }
    // O custo unitário do SKU mora em catalog_prices (base do ad valorem), não
    // no cadastro. Só quem vê preço grava; vazio ou zero deixa como está.
    if (
      input.resource === "skus" &&
      input.action === "update" &&
      canSeeCatalogPrice(profile.role)
    ) {
      const raw = (input.data as Record<string, unknown> | undefined)?.preco_unit;
      if (raw !== undefined && raw !== null && raw !== "") {
        const requested = Number(raw);
        if (!Number.isFinite(requested) || requested < 0) {
          throw new HttpsError("invalid-argument", "Custo unitário inválido.");
        }
        const written = payload as Record<string, unknown>;
        rememberCatalogPrice(transaction, db, {
          customerCode: String(before.customer_code ?? DEFAULT_CUSTOMER),
          stockId: agentStockId({ stock_id: before.stock_id }),
          skuCode: String(written.cod_btg ?? before.cod_btg ?? documentId),
          itemCode: String(written.cod_cliente ?? before.cod_cliente ?? documentId),
          unitCost: requested,
        });
      }
    }
    // O portal não lê `customers` (observações e contrato são internos);
    // lê a projeção client_profiles, gravada na mesma transação. Os módulos
    // contratados vão também para client_access/{customer_code}, que as
    // regras e as Functions acham pelo código.
    const customerAccess =
      input.resource === "customers"
        ? clientAccessProjection(documentId, payload as Record<string, unknown>, before)
        : null;
    if (input.resource === "customers") {
      transaction.set(
        db.collection(collectionNames.clientProfiles).doc(documentId),
        clientProfileProjection(
          documentId,
          payload as Record<string, unknown>,
          before,
        ),
        { merge: true },
      );
      if (customerAccess) {
        transaction.set(
          db.collection(CLIENT_ACCESS_COLLECTION).doc(customerAccess.customerCode),
          customerAccess.data,
          { merge: true },
        );
      }
    }
    if (minimumChanged) {
      const minimum = (payload as Record<string, unknown>).estoque_minimo;
      projectMinimumStock(
        transaction,
        minimumProjectionRefs,
        typeof minimum === "number" ? minimum : null,
      );
    }
    for (const claim of catalogIdentityClaims) {
      transaction.set(
        claim.ref,
        {
          kind: claim.kind,
          canonical_value: claim.value,
          resource: catalogIdentity?.resource,
          document_id: documentId,
          // Não é o dono do cadastro: ver managedCatalogIdentityClaims.
          customer_code: DEFAULT_CUSTOMER,
          updated_by: profile.uid,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    if (input.resource === "documents") {
      const clientDocumentRef = db
        .collection(collectionNames.clientDocuments)
        .doc(documentId);
      const visibleToCustomer =
        (payload as Record<string, unknown>).customer_visible !== false &&
        (payload as Record<string, unknown>).archived !== true &&
        (payload as Record<string, unknown>).status !== "archived";
      if (visibleToCustomer) {
        transaction.set(
          clientDocumentRef,
          clientDocumentProjection(
            documentId,
            payload as Record<string, unknown>,
            before,
          ),
          { merge: true },
        );
      } else {
        transaction.set(
          clientDocumentRef,
          {
            id: documentId,
            document_id: documentId,
            customer_code: String(
              (payload as Record<string, unknown>).customer_code ??
                before.customer_code ??
                DEFAULT_CUSTOMER,
            ),
            status: "archived",
            archived: true,
            customer_visible: false,
            visibility: "internal",
            // merge:true preservaria o link de download da projeção anterior;
            // arquivar precisa revogar o conteúdo, não só marcar o status.
            file_url: FieldValue.delete(),
            external_url: FieldValue.delete(),
            storage_path: FieldValue.delete(),
            content_excerpt: FieldValue.delete(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    }

    const publicId = publicManagedId(input.resource, input.resource === "invites" ? inviteToken : documentId);
    const eventCustomerCode =
      input.resource === "customers"
        ? String(publicId)
        : String(
            input.data.customer_code ??
              before.customer_code ??
              before.cod_cliente ??
              DEFAULT_CUSTOMER,
          );
    const eventType =
      input.resource === "documents"
        ? input.action === "create"
          ? "document.uploaded"
          : input.action === "archive"
            ? "document.archived"
            : "document.updated"
        : `${input.resource}.${input.action}`;
    const eventTitle =
      input.resource === "documents"
        ? input.action === "archive"
          ? "Documento operacional arquivado"
          : "Documento operacional publicado"
        : `Alteração autorizada em ${input.resource}`;
    const result = {
      ok: true,
      id: publicId,
      resource: input.resource,
      action: input.action,
      ...allowedFields(payload as Record<string, unknown>, [
        ...PRODUCT_WRITE_FIELDS,
        ...SKU_WRITE_FIELDS,
        ...BILLING_PRICE_WRITE_FIELDS,
        ...BILLING_CONFIG_WRITE_FIELDS,
        ...CUSTOMER_WRITE_FIELDS,
        ...CUSTOMER_ACCOUNT_WRITE_FIELDS,
        ...DOCUMENT_WRITE_FIELDS,
        "role",
        "status",
      ]),
    };
    // O recibo guarda só valores: o FieldValue.delete() dos campos de dinheiro
    // (publishedMoneyDeletes) é ordem de escrita, e aninhado no recibo o
    // Firestore recusa a transação inteira (a edição de produto e de SKU pelo
    // Catálogo falhava assim).
    for (const [campo, valor] of Object.entries(result) as Array<[string, unknown]>) {
      if (valor instanceof FieldValue) delete (result as Record<string, unknown>)[campo];
    }
    // O id do convite é o token do link, que abre o convite: o evento, que a
    // equipe do armazém lê, leva só a referência dele.
    const eventEntityId =
      input.resource === "invites"
        ? inviteEventReference(inviteToken)
        : String(publicId);
    transaction.create(eventRef, {
      id: eventRef.id,
      type: eventType,
      title: eventTitle,
      description: `${input.action} em ${eventEntityId}`,
      severity: ["archive", "set_role"].includes(input.action)
        ? "attention"
        : "info",
      entity_type: input.resource,
      entity_id: eventEntityId,
      customer_code: eventCustomerCode,
      payload: {
        action: input.action,
        changed_fields: Object.keys(input.data).sort(),
        operation_id: operationId,
        ...accessChangeFromTo(input.resource, before, payload as Record<string, unknown>),
        ...(input.resource === "customers"
          ? {
              modules_before: Array.isArray(before.modules)
                ? contractedModulesFrom(before.modules)
                : null,
              modules_after: contractedModulesFrom(
                (payload as Record<string, unknown>).modules ?? before.modules,
              ),
            }
          : {}),
      },
      source: "functions_managed_mutation",
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      occurred_at: new Date().toISOString(),
      created_at: FieldValue.serverTimestamp(),
    });
    transaction.create(operationRef, {
      id: operationId,
      input_hash: inputHash,
      resource: input.resource,
      action: input.action,
      entity_id: String(publicId),
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        role: profile.role,
      },
      result,
      created_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
  // Também nas repetições do recibo: uma falha anterior no Auth pode ser retomada.
  if (input.resource === "invites" && ["create", "update"].includes(input.action)) {
    await enableReinvitedLoginFor(db, getAuth(), typeof result.id === "string" ? result.id : documentId, profile);
  }
  return result;
});

export const createProductPhotoUploadTarget = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const parsed = CreateProductPhotoUploadTargetSchema.safeParse(
    request.data ?? {},
  );
  if (!parsed.success) {
    throw new HttpsError(
      "invalid-argument",
      parsed.error.issues[0]?.message || "Payload de foto inválido.",
    );
  }
  const input = parsed.data;
  const customerCode = requireCustomerScope(profile, input.customer_code);
  const contentType = input.content_type.toLowerCase();
  if (!contentType.startsWith("image/")) {
    throw new HttpsError(
      "invalid-argument",
      "Somente imagens podem ser anexadas ao cadastro do produto.",
    );
  }

  const objectPath = [
    "product-photos",
    safeDocId(customerCode),
    safeDocId(input.client_item_code),
    new Date().toISOString().slice(0, 7),
    `${Date.now()}-${safeFileName(input.file_name)}`,
  ].join("/");

  if (input.sdk_upload) {
    // O SDK envia com a identidade do operador e as regras do Storage.
    return { ok: true, storage_path: objectPath, file_name: input.file_name };
  }

  return createSignedWriteUploadTarget({
    objectPath,
    contentType,
    fileName: input.file_name,
    sizeBytes: input.size_bytes,
  });
});

export const generateCatalogPhoto = onCall({ timeoutSeconds: 180, maxInstances: 3 }, async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const parsed = ProductPhotoInput.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", parsed.error.issues[0]?.message || "Informe a foto, o cliente e o tipo de apresentação.");
  const input = parsed.data;
  const customer = requireCustomerScope(profile, input.customer_code);
  const bucketName = documentBucketName();
  const bucket = getStorage().bucket(bucketName);
  const original = await originalProductPhoto(input.source_url, bucketName, customer, async (path) => {
    const [metadata] = await bucket.file(path).getMetadata();
    return metadata;
  });
  const sourcePath = original.path;
  const source = bucket.file(sourcePath);
  const [metadata] = await source.getMetadata();
  const mimeType = metadata.contentType ?? "";
  if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType) || !Number(metadata.size) || Number(metadata.size) > PRODUCT_PHOTO_INPUT_MAX_BYTES) {
    throw new HttpsError("invalid-argument", "Para gerar em 2K, use uma foto JPEG, PNG ou WebP de até 7 MB. O original foi preservado.");
  }
  const job = db.collection("product_photo_generations").doc(`${profile.uid}_${input.request_id}`);
  const model = process.env.PRODUCT_PHOTO_MODEL || PRODUCT_PHOTO_DEFAULT_MODEL;
  const hash = createHash("sha256").update(JSON.stringify({ ...input, sourcePath, customer, model, image_size: PRODUCT_PHOTO_IMAGE_SIZE, presentation_version: 3 })).digest("hex");
  const cached = await db.runTransaction(async (transaction) => {
    const previous = await transaction.get(job);
    if (previous.exists) {
      const data = previous.data()!;
      if (data.input_hash !== hash) throw new HttpsError("already-exists", "Esta solicitação já pertence a outra foto.");
      if (data.status === "ready") return data.result;
      throw new HttpsError("aborted", "Esta geração já foi solicitada. Aguarde ou inicie uma nova tentativa.");
    }
    transaction.create(job, {
      customer_code: customer, actor_uid: profile.uid, source_path: sourcePath,
      mode: input.mode, model, image_size: PRODUCT_PHOTO_IMAGE_SIZE, presentation_version: 3, context: { product_name: input.product_name, description: input.description, category: input.category, gender: input.gender, group: input.group, size: input.size, color: input.color, brand: input.brand, mannequin: input.mannequin ?? null }, input_hash: hash, status: "processing", created_at: FieldValue.serverTimestamp(),
    });
    return null;
  });
  if (cached) return cached;
  try {
    const [bytes] = await source.download();
    const { access_token } = await applicationDefault().getAccessToken();
    const image = await generateProductPhoto({
      project: PROJECT_ID, model, token: access_token, bytes, mimeType,
      prompt: productPhotoPrompt(input),
    });
    const { review, model: reviewModel } = await reviewProductPhoto({
      project: PROJECT_ID, token: access_token,
      models: [process.env.PRODUCT_PHOTO_REVIEW_MODEL ?? "", AGENT_DUTE_MODEL, AGENT_DUTE_FALLBACK_MODEL],
      prompt: productPhotoPrompt(input), original: { bytes, mimeType }, generated: image,
    });
    const extension = image.mimeType === "image/jpeg" ? "jpg" : image.mimeType === "image/webp" ? "webp" : "png";
    const fileName = `agent-dute-${input.mode}.${extension}`;
    const path = `product-photos/${safeDocId(customer)}/generated/${randomUUID()}.${extension}`;
    const token = randomUUID();
    await bucket.file(path).save(image.bytes, {
      resumable: false,
      metadata: {
        contentType: image.mimeType,
        metadata: {
          firebaseStorageDownloadTokens: token, source_path: sourcePath, generated_by: "agent-dute",
          model, image_size: PRODUCT_PHOTO_IMAGE_SIZE, mode: input.mode, actor_uid: profile.uid, customer_code: customer,
        },
      },
    });
    const result = { fileName, fileUrl: firebaseDownloadUrl(bucketName, path, token), storagePath: path, sourceUrl: original.url, generated: true };
    await job.update({ status: "ready", result, model, review_model: reviewModel, quality_review: review, completed_at: FieldValue.serverTimestamp() });
    return result;
  } catch (error) {
    const qualityFailure = error instanceof HttpsError ? error.details as { photo_quality_rejected?: boolean; review?: unknown } | undefined : undefined;
    await job.update({ status: qualityFailure?.photo_quality_rejected ? "rejected" : "failed", quality_review: qualityFailure?.review ?? null, failure_code: error instanceof HttpsError ? error.code : "internal", completed_at: FieldValue.serverTimestamp() });
    if (error instanceof HttpsError) throw error;
    console.error("Falha ao gerar foto de catálogo", { request_id: input.request_id, error });
    throw new HttpsError("unavailable", "Não foi possível gerar a foto agora. Sua foto original foi preservada.");
  }
});

export const createDocumentUploadTarget = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = CreateDocumentUploadTargetSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError(
      "invalid-argument",
      parsed.error.issues[0]?.message || "Payload de documento inválido.",
    );
  }
  const input = parsed.data;
  const isClientReceiptUpload =
    profile.role === "cliente" && input.document_type === "aviso_recebimento";
  if (
    !["owner", "admin", "interno", "wms", "financeiro"].includes(profile.role) &&
    !isClientReceiptUpload
  ) {
    throw new HttpsError(
      "permission-denied",
      "Perfil sem permissao para anexar documentos.",
    );
  }

  const customerCode = requireCustomerScope(profile, input.customer_code);
  const stock = isClientReceiptUpload
    ? await db.runTransaction(tx => authorizeCustomerStock(tx, db, profile, customerCode, input.stock_id))
    : undefined;
  const contentType = input.content_type.toLowerCase();
  const allowed = isClientReceiptUpload
    ? contentType === "application/pdf" ||
      ["image/jpeg", "image/png", "image/webp"].includes(contentType)
    : contentType === "application/pdf" ||
      contentType.startsWith("image/") ||
      contentType.startsWith("text/") ||
      contentType.includes("spreadsheet") ||
      contentType.includes("excel") ||
      contentType.includes("word") ||
      contentType.includes("officedocument") ||
      contentType === "application/zip";

  if (!allowed) {
    throw new HttpsError(
      "invalid-argument",
      "Tipo de arquivo nao permitido para documento operacional.",
    );
  }

  const objectPath = [
    "operational-documents",
    safeDocId(customerCode),
    ...(stock && stock.stock_id !== "store" ? ["stocks", stock.stock_id] : []),
    new Date().toISOString().slice(0, 7),
    `${randomUUID()}-${safeFileName(input.file_name)}`,
  ].join("/");
  const result = await createSignedWriteUploadTarget({
    objectPath,
    contentType,
    fileName: input.file_name,
    sizeBytes: input.size_bytes,
  });

  await emitEvent(
    {
      type: "document.upload_target_created",
      title: "Upload de documento autorizado",
      description: `${input.file_name} autorizado para ${customerCode}.`,
      severity: "info",
      entity_type: input.entity_type || "documento",
      entity_id: input.entity_id || objectPath,
      customer_code: customerCode,
      payload: {
        file_name: input.file_name,
        content_type: contentType,
        size_bytes: input.size_bytes,
        document_type: input.document_type,
        storage_path: objectPath,
      },
      source: "functions_document_upload",
    },
    {
      uid: profile.uid,
      email: profile.email,
      role: profile.role,
      customer_code: customerCode,
      name: profile.name,
    },
  );

  return result;
});

const UploadOperationalDocumentSchema = z.object({
  customer_code: z.string().trim().optional(),
  file_name: z.string().trim().min(1).max(240),
  content_type: z.string().trim().min(1).max(120),
  data_base64: z.string().min(1).max(28_000_000),
  document_type: z.string().trim().optional(),
  entity_type: z.string().trim().optional(),
  entity_id: z.string().trim().optional(),
});

/**
 * Documentos > Adicionar: o arquivo da equipe sobe pelo backend, que grava
 * no Storage com a credencial das Functions. O PUT do navegador na URL
 * assinada (createDocumentUploadTarget) leva o cabeçalho do token de
 * download, que o Storage de produção recusa.
 */
export const uploadOperationalDocument = onCall({ timeoutSeconds: 120 }, async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "financeiro"].includes(profile.role)) {
    throw new HttpsError("permission-denied", "Perfil sem permissao para anexar documentos.");
  }
  const input = UploadOperationalDocumentSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  const { contentType, buffer } = decodeOperationalDocument(input);
  const bucketName = documentBucketName();
  const objectPath = [
    "operational-documents",
    safeDocId(customerCode),
    new Date().toISOString().slice(0, 7),
    `${Date.now()}-${safeFileName(input.file_name)}`,
  ].join("/");
  const token = randomUUID();
  try {
    await getStorage()
      .bucket(bucketName)
      .file(objectPath)
      .save(buffer, {
        resumable: false,
        contentType,
        metadata: { metadata: { firebaseStorageDownloadTokens: token } },
      });
  } catch (error) {
    console.error("uploadOperationalDocument: Storage recusou a gravação", { objectPath, error });
    throw storageFailure(error, "gravar");
  }

  await emitEvent(
    {
      type: "document.uploaded",
      title: "Documento operacional enviado",
      description: `${input.file_name} enviado para ${customerCode}.`,
      severity: "info",
      entity_type: input.entity_type || "documento",
      entity_id: input.entity_id || objectPath,
      customer_code: customerCode,
      payload: {
        file_name: input.file_name,
        content_type: contentType,
        size_bytes: buffer.length,
        document_type: input.document_type,
        storage_path: objectPath,
      },
      source: "functions_document_upload",
    },
    {
      uid: profile.uid,
      email: profile.email,
      role: profile.role,
      customer_code: customerCode,
      name: profile.name,
    },
  );

  return {
    file_name: input.file_name,
    file_url: firebaseDownloadUrl(bucketName, objectPath, token),
    storage_path: objectPath,
    content_type: contentType,
    size_bytes: buffer.length,
  };
});

export const reviewOperationalDocument = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "financeiro"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Perfil sem permissao para revisar documentos.",
    );
  }

  const input = ReviewOperationalDocumentSchema.parse(request.data ?? {});
  const documentId = safeDocId(input.document_id);
  const documentRef = db.collection(collectionNames.documents).doc(documentId);
  const documentSnapshot = await documentRef.get();
  if (!documentSnapshot.exists) {
    throw new HttpsError("not-found", "Documento operacional nao encontrado.");
  }
  const document = (documentSnapshot.data() ?? {}) as Record<string, unknown>;
  if (document.archived === true || document.status === "archived") {
    throw new HttpsError(
      "failed-precondition",
      "Documento arquivado nao pode ser revisado.",
    );
  }

  const review = await reviewOperationalDocumentFlow({
    document_id: documentId,
    document,
    actor: profile,
  });
  const operationNonce =
    input.idempotency_key ??
    stableHash({
      document_id: documentId,
      updated_at: document.updated_at,
      file_url: document.file_url,
      storage_path: document.storage_path,
      notes: document.notes,
    });
  const operationId = `document_review_${stableHash({
    documentId,
    operationNonce,
  }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.managedOperations)
    .doc(operationId);
  const eventRef = db.collection(collectionNames.events).doc(`evt_${operationId}`);
  const reviewedAt = new Date().toISOString();
  const customerCode = String(document.customer_code ?? DEFAULT_CUSTOMER);

  return db.runTransaction(async (transaction) => {
    const [operationSnapshot, latestSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(documentRef),
    ]);
    if (operationSnapshot.exists) {
      const operation = operationSnapshot.data() ?? {};
      return operation.result ?? { ok: true, id: documentId, review };
    }
    if (!latestSnapshot.exists) {
      throw new HttpsError("not-found", "Documento operacional nao encontrado.");
    }
    const before = (latestSnapshot.data() ?? {}) as Record<string, unknown>;
    const updatePayload = compactPayload({
      ai_summary: review.summary,
      ai_tags: review.tags,
      ai_status: review.ai_status,
      ai_confidence: review.confidence,
      ai_reviewed_at: reviewedAt,
      extracted_fields: review.extracted_fields,
      review_notes: review.recommended_action,
      reviewed_by: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      reviewed_at: FieldValue.serverTimestamp(),
      updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    });
    transaction.set(documentRef, updatePayload, { merge: true });

    const visibleToCustomer =
      before.customer_visible !== false &&
      before.visibility !== "internal" &&
      before.archived !== true &&
      before.status !== "archived";
    if (visibleToCustomer) {
      transaction.set(
        db.collection(collectionNames.clientDocuments).doc(documentId),
        clientDocumentProjection(documentId, updatePayload, before),
        { merge: true },
      );
    }

    const result = {
      ok: true,
      id: documentId,
      customer_code: customerCode,
      review,
    };
    transaction.create(eventRef, {
      id: eventRef.id,
      type: "document.reviewed",
      title: "Documento revisado pelo Agent Dute",
      description: review.summary,
      severity: review.risk_flags.length ? "attention" : "info",
      entity_type: "documents",
      entity_id: documentId,
      customer_code: customerCode,
      payload: {
        operation_id: operationId,
        ai_status: review.ai_status,
        ai_confidence: review.confidence,
        tags: review.tags,
        risk_flags: review.risk_flags,
        recommended_action: review.recommended_action,
      },
      source: "functions_document_review",
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      occurred_at: reviewedAt,
      created_at: FieldValue.serverTimestamp(),
    });
    transaction.create(operationRef, {
      id: operationId,
      input_hash: stableHash({ documentId, operationNonce }),
      resource: "documents",
      action: "review",
      entity_id: documentId,
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        role: profile.role,
      },
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

export const extractOperationalDocumentContent = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "financeiro"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Perfil sem permissao para extrair conteudo de documentos.",
    );
  }

  const input = ExtractOperationalDocumentSchema.parse(request.data ?? {});
  const documentId = safeDocId(input.document_id);
  const documentRef = db.collection(collectionNames.documents).doc(documentId);
  const documentSnapshot = await documentRef.get();
  if (!documentSnapshot.exists) {
    throw new HttpsError("not-found", "Documento operacional nao encontrado.");
  }
  const document = (documentSnapshot.data() ?? {}) as Record<string, unknown>;
  if (document.archived === true || document.status === "archived") {
    throw new HttpsError(
      "failed-precondition",
      "Documento arquivado nao pode ter conteudo extraido.",
    );
  }

  const storagePath = String(document.storage_path ?? "").trim();
  const contentType = String(document.content_type ?? "").trim();
  const fileName = String(document.file_name ?? document.title ?? documentId);
  const title = String(document.title ?? fileName);
  const customerCode = String(document.customer_code ?? DEFAULT_CUSTOMER);
  const extractedAt = new Date().toISOString();

  let extractionStatus:
    | "extracted_text"
    | "pending_visual_ocr"
    | "unavailable" = "unavailable";
  let contentSource = "metadata";
  let extractedText = "";
  let extractionMessage = "";

  if (!storagePath) {
    extractionStatus = "unavailable";
    extractionMessage =
      "Documento sem arquivo no Storage. Anexe o arquivo para extracao de conteudo.";
  } else {
    try {
      const bucket = getStorage().bucket(documentBucketName());
      const [buffer] = await bucket.file(storagePath).download({
        validation: false,
      });
      const parsed = await extractTextFromDocumentBuffer(
        buffer,
        contentType,
        fileName,
      );
      extractionStatus = parsed.status;
      contentSource = parsed.source;
      extractedText = parsed.text;
      extractionMessage = parsed.message;

      if (
        extractionStatus === "pending_visual_ocr" &&
        (isVisualDocument(contentType, fileName) ||
          isPdfDocument(contentType, fileName))
      ) {
        const visualOcr = await extractVisualTextWithGemini(
          buffer,
          contentType,
          fileName,
        );
        extractionStatus = visualOcr.status;
        contentSource = visualOcr.source;
        extractedText = visualOcr.text;
        extractionMessage = visualOcr.message;
      }
    } catch (error) {
      throw new HttpsError(
        "internal",
        error instanceof Error
          ? error.message
          : "Nao foi possivel ler o arquivo no Storage.",
      );
    }
  }

  const metadataSummary = String(document.ai_summary ?? "").trim();
  const knowledgeText =
    extractedText ||
    (metadataSummary
      ? [
          "Resumo operacional revisado por IA. Conteudo integral do anexo ainda nao foi extraido por parser/OCR.",
          metadataSummary,
        ].join("\n\n")
      : "");
  const chunks = knowledgeText ? knowledgeChunksFromText(knowledgeText) : [];
  const contentHash = stableHash({
    documentId,
    storagePath,
    contentType,
    fileName,
    extractedText,
    metadataSummary,
  });
  const knowledgeId = chunks.length
    ? safeDocId(`knowledge_${documentId}_${contentHash.slice(0, 16)}`)
    : undefined;
  const requiresKnowledgeApproval =
    Boolean(knowledgeId) &&
    documentKnowledgeRequiresApproval({
      document_type: document.document_type,
      content_source: contentSource,
      content_type: contentType,
      file_name: fileName,
      title,
    });
  const nextKnowledgeStatus = knowledgeId
    ? requiresKnowledgeApproval
      ? "pending_approval"
      : "active"
    : extractionStatus;
  const oldKnowledgeId = String(document.knowledge_id ?? "").trim();
  const operationNonce =
    input.idempotency_key ??
    stableHash({
      documentId,
      contentHash,
      updated_at: document.updated_at,
    });
  const operationId = `document_extract_${stableHash({
    documentId,
    operationNonce,
  }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.managedOperations)
    .doc(operationId);
  const eventRef = db.collection(collectionNames.events).doc(`evt_${operationId}`);
  const eventType =
    extractionStatus === "extracted_text"
      ? "document.content_extracted"
      : "document.content_extraction_pending";

  return db.runTransaction(async (transaction) => {
    const [operationSnapshot, latestSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(documentRef),
    ]);
    if (operationSnapshot.exists) {
      const operation = operationSnapshot.data() ?? {};
      return (
        operation.result ?? {
          ok: true,
          id: documentId,
          content_extraction_status: extractionStatus,
          knowledge_id: knowledgeId ?? null,
        }
      );
    }
    if (!latestSnapshot.exists) {
      throw new HttpsError("not-found", "Documento operacional nao encontrado.");
    }
    const before = (latestSnapshot.data() ?? {}) as Record<string, unknown>;
    const updatePayload = compactPayload({
      content_extraction_status: extractionStatus,
      content_extracted_at: extractedAt,
      content_excerpt: knowledgeText ? knowledgeText.slice(0, 4000) : undefined,
      content_char_count: extractedText.length || knowledgeText.length || 0,
      content_source: contentSource,
      knowledge_id: knowledgeId,
      knowledge_status: nextKnowledgeStatus,
      knowledge_requires_approval: requiresKnowledgeApproval,
      updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    });
    transaction.set(documentRef, updatePayload, { merge: true });

    const visibleToCustomer =
      before.customer_visible !== false &&
      before.visibility !== "internal" &&
      before.archived !== true &&
      before.status !== "archived";
    if (visibleToCustomer) {
      transaction.set(
        db.collection(collectionNames.clientDocuments).doc(documentId),
        clientDocumentProjection(documentId, updatePayload, before),
        { merge: true },
      );
    }

    if (oldKnowledgeId && oldKnowledgeId !== knowledgeId) {
      transaction.set(
        db.collection(collectionNames.agentKnowledge).doc(safeDocId(oldKnowledgeId)),
        {
          status: "replaced",
          replaced_by: knowledgeId ?? null,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    if (knowledgeId) {
      const knowledgeRef = db
        .collection(collectionNames.agentKnowledge)
        .doc(knowledgeId);
      transaction.set(
        knowledgeRef,
        {
          id: knowledgeId,
          customer_code: customerCode,
          title,
          document_type: String(document.document_type ?? "operacional"),
          summary:
            extractionStatus === "extracted_text"
              ? `Conteudo extraido de ${title}.`
              : `Resumo de metadados de ${title}. Conteudo integral pendente de parser/OCR visual.`,
          source: "document_extraction",
          source_document_id: documentId,
          source_file_name: fileName,
          content_extraction_status: extractionStatus,
          chunk_count: chunks.length,
          status: nextKnowledgeStatus,
          requires_approval: requiresKnowledgeApproval,
          approval_reason: requiresKnowledgeApproval
            ? "Documento sensivel ou OCR visual exige validacao humana antes de consulta pelo Agent Dute."
            : null,
          created_by: profile.uid,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      chunks.forEach((chunk, index) => {
        const chunkRef = db
          .collection(collectionNames.agentKnowledgeChunks)
          .doc(`${knowledgeId}_chunk_${String(index + 1).padStart(2, "0")}`);
        transaction.set(
          chunkRef,
          {
            id: chunkRef.id,
            knowledge_id: knowledgeId,
            customer_code: customerCode,
            title,
            text: chunk,
            chunk_index: index,
            source_document_id: documentId,
            status: nextKnowledgeStatus,
            created_by: profile.uid,
            created_at: FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      });
    }

    const result = {
      ok: true,
      id: documentId,
      customer_code: customerCode,
      content_extraction_status: extractionStatus,
      content_char_count: extractedText.length || knowledgeText.length || 0,
      knowledge_id: knowledgeId ?? null,
      knowledge_status: nextKnowledgeStatus,
      knowledge_requires_approval: requiresKnowledgeApproval,
      chunk_count: chunks.length,
      message: extractionMessage,
    };
    transaction.create(eventRef, {
      id: eventRef.id,
      type: eventType,
      title:
        extractionStatus === "extracted_text"
          ? requiresKnowledgeApproval
            ? "Conteudo extraido aguardando aprovacao para o Agent Dute"
            : "Conteudo de documento publicado no Agent Dute"
          : "Documento aguardando parser/OCR visual para conhecimento completo",
      description: extractionMessage,
      severity:
        extractionStatus === "extracted_text" && !requiresKnowledgeApproval
          ? "info"
          : "attention",
      entity_type: "documents",
      entity_id: documentId,
      customer_code: customerCode,
      payload: {
        operation_id: operationId,
        content_extraction_status: extractionStatus,
        content_type: contentType,
        storage_path_present: Boolean(storagePath),
        knowledge_id: knowledgeId ?? null,
        knowledge_status: nextKnowledgeStatus,
        knowledge_requires_approval: requiresKnowledgeApproval,
        chunk_count: chunks.length,
      },
      source: "functions_document_extraction",
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      occurred_at: extractedAt,
      created_at: FieldValue.serverTimestamp(),
    });
    transaction.create(operationRef, {
      id: operationId,
      input_hash: stableHash({ documentId, operationNonce }),
      resource: "documents",
      action: "extract_content",
      entity_id: documentId,
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        role: profile.role,
      },
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

export const approveDocumentKnowledge = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "financeiro"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Perfil sem permissao para aprovar conhecimento do Agent Dute.",
    );
  }

  const input = ApproveDocumentKnowledgeSchema.parse(request.data ?? {});
  const documentId = safeDocId(input.document_id);
  const requestedKnowledgeId = input.knowledge_id
    ? safeDocId(input.knowledge_id)
    : undefined;
  const documentRef = db.collection(collectionNames.documents).doc(documentId);
  const operationNonce =
    input.idempotency_key ??
    stableHash({
      documentId,
      requestedKnowledgeId,
      action: input.action,
      note: input.note,
    });
  const operationId = `document_knowledge_${input.action}_${stableHash({
    documentId,
    requestedKnowledgeId,
    operationNonce,
  }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.managedOperations)
    .doc(operationId);
  const eventRef = db.collection(collectionNames.events).doc(`evt_${operationId}`);

  return db.runTransaction(async (transaction) => {
    const [operationSnapshot, documentSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(documentRef),
    ]);
    if (operationSnapshot.exists) {
      return (
        operationSnapshot.data()?.result ?? {
          ok: true,
          id: documentId,
          action: input.action,
        }
      );
    }
    if (!documentSnapshot.exists) {
      throw new HttpsError("not-found", "Documento operacional nao encontrado.");
    }
    const before = (documentSnapshot.data() ?? {}) as Record<string, unknown>;
    const knowledgeId = requestedKnowledgeId ?? String(before.knowledge_id ?? "");
    if (!knowledgeId) {
      throw new HttpsError(
        "failed-precondition",
        "Documento ainda nao possui conhecimento extraido para aprovacao.",
      );
    }

    const knowledgeRef = db
      .collection(collectionNames.agentKnowledge)
      .doc(safeDocId(knowledgeId));
    const knowledgeSnapshot = await transaction.get(knowledgeRef);
    if (!knowledgeSnapshot.exists) {
      throw new HttpsError(
        "not-found",
        "Registro de conhecimento do Agent Dute nao encontrado.",
      );
    }
    const knowledge = knowledgeSnapshot.data() ?? {};
    if (String(knowledge.source_document_id ?? "") !== documentId) {
      throw new HttpsError(
        "failed-precondition",
        "Conhecimento nao pertence ao documento informado.",
      );
    }

    const approved = input.action === "approve";
    const status = approved ? "active" : "rejected";
    const nowIso = new Date().toISOString();
    const updatePayload = compactPayload({
      knowledge_id: knowledgeId,
      knowledge_status: status,
      knowledge_requires_approval: false,
      knowledge_review_note: input.note,
      knowledge_approved_by: approved ? profile.uid : undefined,
      knowledge_approved_at: approved ? nowIso : undefined,
      knowledge_rejected_by: approved ? undefined : profile.uid,
      knowledge_rejected_at: approved ? undefined : nowIso,
      updated_by: profile.uid,
      updated_at: FieldValue.serverTimestamp(),
    });
    transaction.set(documentRef, updatePayload, { merge: true });

    const visibleToCustomer =
      before.customer_visible !== false &&
      before.visibility !== "internal" &&
      before.archived !== true &&
      before.status !== "archived";
    if (visibleToCustomer) {
      transaction.set(
        db.collection(collectionNames.clientDocuments).doc(documentId),
        clientDocumentProjection(documentId, updatePayload, before),
        { merge: true },
      );
    }

    transaction.set(
      knowledgeRef,
      compactPayload({
        status,
        requires_approval: false,
        approval_note: input.note,
        approved_by: approved ? profile.uid : undefined,
        approved_at: approved ? nowIso : undefined,
        rejected_by: approved ? undefined : profile.uid,
        rejected_at: approved ? undefined : nowIso,
        updated_at: FieldValue.serverTimestamp(),
      }),
      { merge: true },
    );

    const chunkCount = Math.max(0, Number(knowledge.chunk_count ?? 0));
    for (let index = 0; index < chunkCount; index += 1) {
      const chunkRef = db
        .collection(collectionNames.agentKnowledgeChunks)
        .doc(`${knowledgeId}_chunk_${String(index + 1).padStart(2, "0")}`);
      transaction.set(
        chunkRef,
        {
          status,
          reviewed_by: profile.uid,
          reviewed_at: nowIso,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    const result = {
      ok: true,
      id: documentId,
      knowledge_id: knowledgeId,
      knowledge_status: status,
      action: input.action,
      message: approved
        ? "Conhecimento aprovado e liberado para consulta pelo Agent Dute."
        : "Conhecimento rejeitado e bloqueado para consulta pelo Agent Dute.",
    };
    transaction.create(eventRef, {
      id: eventRef.id,
      type: approved
        ? "document.knowledge_approved"
        : "document.knowledge_rejected",
      title: approved
        ? "Conhecimento aprovado para o Agent Dute"
        : "Conhecimento rejeitado para o Agent Dute",
      description: input.note ?? result.message,
      severity: approved ? "info" : "attention",
      entity_type: "documents",
      entity_id: documentId,
      customer_code: String(before.customer_code ?? DEFAULT_CUSTOMER),
      payload: {
        operation_id: operationId,
        knowledge_id: knowledgeId,
        knowledge_status: status,
        chunk_count: chunkCount,
      },
      source: "functions_document_knowledge_governance",
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      occurred_at: nowIso,
      created_at: FieldValue.serverTimestamp(),
    });
    transaction.create(operationRef, {
      id: operationId,
      input_hash: stableHash({
        documentId,
        requestedKnowledgeId,
        action: input.action,
        operationNonce,
      }),
      resource: "documents",
      action: `knowledge_${input.action}`,
      entity_id: documentId,
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        role: profile.role,
      },
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

export const applyDocumentOperationalAction = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "financeiro"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Perfil sem permissao para transformar documento em acao operacional.",
    );
  }

  const input = DocumentOperationalActionSchema.parse(request.data ?? {});
  const documentId = safeDocId(input.document_id);
  const documentRef = db.collection(collectionNames.documents).doc(documentId);
  const documentSnapshot = await documentRef.get();
  if (!documentSnapshot.exists) {
    throw new HttpsError("not-found", "Documento operacional nao encontrado.");
  }
  const document = (documentSnapshot.data() ?? {}) as Record<string, unknown>;
  if (document.archived === true || document.status === "archived") {
    throw new HttpsError(
      "failed-precondition",
      "Documento arquivado nao pode gerar acao operacional.",
    );
  }
  if (
    input.action !== "stage" &&
    document.knowledge_status === "pending_approval"
  ) {
    throw new HttpsError(
      "failed-precondition",
      "A knowledge deste documento ainda aguarda aprovacao humana.",
    );
  }

  const payload = input.payload ?? {};
  const customerCode = String(
    payload.customer_code ?? document.customer_code ?? DEFAULT_CUSTOMER,
  ).trim();
  const title = String(document.title ?? document.file_name ?? documentId).trim();
  const documentType = String(document.document_type ?? "operacional").trim();
  const extracted =
    document.extracted_fields && typeof document.extracted_fields === "object"
      ? (document.extracted_fields as Record<string, unknown>)
      : {};
  const note =
    input.note ||
    String(payload.note ?? payload.notes ?? "").trim() ||
    `Documento ${title} aguardando tratamento operacional.`;
  const operationNonce =
    input.idempotency_key ??
    stableHash({
      documentId,
      action: input.action,
      payload,
      note,
    });
  const actionId = `doc_action_${stableHash({
    documentId,
    action: input.action,
    operationNonce,
  }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.managedOperations)
    .doc(actionId);
  const inputHash = stableHash({
    documentId,
    action: input.action,
    payload,
    note,
  });

  if (input.action === "create_receiving") {
    if (!["owner", "admin", "interno", "wms"].includes(profile.role)) {
      throw new HttpsError(
        "permission-denied",
        "Somente operacao/WMS pode criar recebimento a partir de documento.",
      );
    }
    const items = documentOperationalItems(document, payload);
    if (!items.length) {
      throw new HttpsError(
        "failed-precondition",
        "Nao encontrei linhas estruturadas suficientes para criar recebimento. Gere uma acao operacional e revise as linhas manualmente.",
      );
    }
    const receipt = await createInboundReceiptTransaction(
      db,
      {
        customer_code: customerCode,
        supplier: String(
          payload.supplier ?? extracted.supplier ?? extracted.fornecedor ?? "",
        ).trim() || undefined,
        invoice_number: String(
          payload.invoice_number ??
            extracted.invoice_number ??
            extracted.nf ??
            document.reference ??
            "",
        ).trim() || undefined,
        reference: String(
          payload.reference ?? document.reference ?? extracted.reference ?? "",
        ).trim() || undefined,
        notes: note,
        priority: String(payload.priority ?? "normal"),
        received_at:
          String(payload.received_at ?? document.received_at ?? "").trim() ||
          undefined,
        idempotency_key: `document_receiving_${documentId}_${operationNonce}`,
        items,
      },
      profile,
    );

    const targetId = String(receipt.receipt_id ?? receipt.id ?? "");
    const targetNumber = String(receipt.receipt_number ?? targetId);
    const result = {
      ok: true,
      id: actionId,
      action: input.action,
      document_id: documentId,
      target_type: "recebimento",
      target_id: targetId,
      target_number: targetNumber,
      item_count: items.length,
      quantity_total: receipt.quantity_total ?? null,
      message: "Recebimento criado a partir do documento aprovado.",
    };

    await db.runTransaction(async (transaction) => {
      const operationSnapshot = await transaction.get(operationRef);
      if (operationSnapshot.exists) return;
      transaction.set(
        documentRef,
        {
          operational_action_status: "applied",
          operational_action_type: "create_receiving",
          operational_action_id: actionId,
          operational_target_type: "recebimento",
          operational_target_id: targetId,
          operational_target_number: targetNumber,
          operational_action_note: note,
          operational_action_created_by: profile.uid,
          operational_action_created_at: new Date().toISOString(),
          entity_type: "recebimento",
          entity_id: targetId,
          updated_by: profile.uid,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      transaction.set(
        db.collection(collectionNames.documentLinks).doc(actionId),
        {
          id: actionId,
          document_id: documentId,
          source_type: "document",
          target_type: "recebimento",
          target_id: targetId,
          target_number: targetNumber,
          action: "create_receiving",
          customer_code: customerCode,
          status: "applied",
          created_by: profile.uid,
          created_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      transaction.create(db.collection(collectionNames.events).doc(`evt_${actionId}`), {
        id: `evt_${actionId}`,
        type: "document.operational_action_applied",
        title: "Documento transformado em recebimento",
        description: `${title} gerou ${targetNumber}.`,
        severity: "attention",
        entity_type: "documents",
        entity_id: documentId,
        customer_code: customerCode,
        payload: result,
        source: "functions_document_operational_action",
        actor: {
          uid: profile.uid,
          email: profile.email ?? null,
          name: profile.name ?? null,
          role: profile.role,
        },
        occurred_at: new Date().toISOString(),
        created_at: FieldValue.serverTimestamp(),
      });
      transaction.create(operationRef, {
        id: actionId,
        input_hash: inputHash,
        resource: "documents",
        action: input.action,
        entity_id: documentId,
        actor: {
          uid: profile.uid,
          email: profile.email ?? null,
          role: profile.role,
        },
        result,
        created_at: FieldValue.serverTimestamp(),
        completed_at: FieldValue.serverTimestamp(),
      });
    });
    return result;
  }

  return db.runTransaction(async (transaction) => {
    const operationSnapshot = await transaction.get(operationRef);
    if (operationSnapshot.exists) {
      const operation = operationSnapshot.data() ?? {};
      return (
        operation.result ?? {
          ok: true,
          id: actionId,
          action: input.action,
          document_id: documentId,
        }
      );
    }
    const inboxRef = db.collection(collectionNames.agentInbox).doc(actionId);
    const suggestedAction =
      documentType === "nf_entrada"
        ? "Conferir documento e criar recebimento no WMS."
        : documentType === "comprovante_entrega"
          ? "Vincular comprovante ao pedido/expedicao correspondente."
          : documentType === "fatura"
            ? "Validar competencia e vincular como evidencia de billing."
            : "Classificar documento e definir proxima acao operacional.";
    const result = {
      ok: true,
      id: actionId,
      action: "stage",
      document_id: documentId,
      status: "pending",
      suggested_action: suggestedAction,
      message: "Acao operacional criada para revisao da Dutelog.",
    };
    transaction.set(
      documentRef,
      {
        operational_action_status: "pending",
        operational_action_type: "stage",
        operational_action_id: actionId,
        operational_action_note: note,
        operational_action_created_by: profile.uid,
        operational_action_created_at: new Date().toISOString(),
        updated_by: profile.uid,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    // Onde o agente do núcleo roda, o painel novo não lê a caixa antiga (domain/caixa-do-agente.ts).
    if (abreAvisoNaCaixaAntiga(PROJECT_ID)) {
      transaction.create(inboxRef, {
        id: actionId,
        event_id: `evt_${actionId}`,
        status: "open",
        severity: "attention",
        title: `Tratar documento: ${title}`,
        description: note,
        customer_code: customerCode,
        entity_type: "documents",
        entity_id: documentId,
        source: "document_operational_action",
        action: suggestedAction,
        payload: {
          document_id: documentId,
          document_type: documentType,
          document_title: title,
          reference: document.reference ?? null,
          suggested_action: suggestedAction,
        },
        actor: {
          uid: profile.uid,
          email: profile.email ?? null,
          name: profile.name ?? null,
          role: profile.role,
        },
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    transaction.create(db.collection(collectionNames.events).doc(`evt_${actionId}`), {
      id: `evt_${actionId}`,
      type: "document.operational_action_staged",
      title: "Documento gerou acao operacional",
      description: suggestedAction,
      severity: "attention",
      entity_type: "documents",
      entity_id: documentId,
      customer_code: customerCode,
      payload: result,
      source: "functions_document_operational_action",
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        name: profile.name ?? null,
        role: profile.role,
      },
      occurred_at: new Date().toISOString(),
      created_at: FieldValue.serverTimestamp(),
    });
    transaction.create(operationRef, {
      id: actionId,
      input_hash: inputHash,
      resource: "documents",
      action: "stage_operational_action",
      entity_id: documentId,
      actor: {
        uid: profile.uid,
        email: profile.email ?? null,
        role: profile.role,
      },
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

/**
 * O pedido fora do formato vira a mensagem que o cliente lê: o limite de itens
 * e de anexos diz o limite; o resto (que a tela não manda) é genérico. Sem
 * isso, o erro de validação saía como "Falha interna no servidor".
 */
function problemaDoPedido(error: z.ZodError): string {
  const limite = error.issues.find(
    (issue) => issue.code === "too_big" && issue.path.length === 1 && (issue.path[0] === "items" || issue.path[0] === "attachments"),
  );
  return limite?.message ?? requestFreightIssue(error.issues[0]?.path[0]) ?? "Pedido inválido: confira os itens e tente de novo.";
}

/**
 * O pedido de um evento nasce só pelo envio da edição (sendEventEdition,
 * eventos parte 6), e o navegador não o imita: o event_edition_id, com
 * qualquer valor (o null, o texto vazio e o longo também), e a chave da
 * solicitação da edição (evento:<id>, de chaveDaSolicitacaoDaEdicao) recusam.
 * Com essa chave, o pedido comum tomaria o id creq_ da solicitação da edição,
 * e o envio dela recusaria para sempre. Lido cru, antes do schema, que apara
 * a chave antes do digest do id.
 */
function imitaPedidoDeEvento(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const { idempotency_key: chave } = data as { idempotency_key?: unknown };
  // chaveDaSolicitacaoDaEdicao("") é o prefixo, "evento:".
  return "event_edition_id" in data || (typeof chave === "string" && chave.trim().startsWith(chaveDaSolicitacaoDaEdicao("")));
}

export const createCustomerRequest = onCall(async (request) => {
  const profile = await getProfile(request);
  if (imitaPedidoDeEvento(request.data)) throw new HttpsError("invalid-argument", "O pedido de um evento nasce pelo envio da edição.");
  const parsed = CreateCustomerRequestSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", problemaDoPedido(parsed.error));
  // O event_edition_id vindo do navegador já foi recusado acima e nunca passa daqui.
  const { agent_message_id, event_edition_id: _doEvento, ...input } = parsed.data;
  const customer_code = requireCustomerScope(profile, input.customer_code);
  for (const attachment of input.attachments) assertOwnInvoicePath(attachment.storage_path, customer_code, input.stock_id);
  if (agent_message_id) {
    const stock = await portalAgentScope(profile, input.stock_id);
    const tipo = input.type === "recebimento" ? "envio" : "pedido";
    return sendAgentDraft(db, { messageId: agent_message_id, uid: profile.uid, customerCode: customer_code, stockId: stock.stockId, tipo }, (idempotency_key) =>
      createCustomerRequestFlow({ ...input, idempotency_key, customer_code }, profile),
    );
  }
  return createCustomerRequestFlow({ ...input, customer_code }, profile);
});

export const getOrderApprovalQueue = onCall({ invoker: "public" }, async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  return readOrderApprovalQueue(db);
});

export const decideCustomerRequest = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  return decideCustomerRequestFlow(
    DecideCustomerRequestSchema.parse(request.data ?? {}),
    profile,
  );
});

// Cancelar pedido (pergunta 59): a coordenação, com o motivo, no pedido que
// ainda não saiu do armazém (domain/order-cancel.ts).
export const cancelWarehouseOrder = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  return cancelWarehouseOrderTransaction(db, interpretarCancelamento(request.data), profile);
});

export const advanceWarehouseTask = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return advanceWarehouseTaskFlow(
    AdvanceWarehouseTaskSchema.parse(request.data ?? {}),
    profile,
  );
});

/**
 * Separar com o progresso salvo (separação com caixas, parte 2a): a linha
 * separada fica gravada na hora, e "Desfazer" a volta. Quem separa é quem
 * opera o armazém.
 */
export const setPickLineSeparated = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return setPickLineSeparatedFor(db, request.data, profile);
});

/**
 * Fechar o volume aberto da separação, com o peso, opcional (separação com
 * caixas, parte 4a). Quem fecha é quem opera o armazém.
 */
export const closeOrderVolume = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return closeOrderVolumeFor(db, request.data, profile);
});

/**
 * Concluir a separação (parte 2a): a separação e a embalagem, com o lacre,
 * numa chamada. Separar a menos continua só da coordenação (short-pick.ts).
 */
export const completeOrderSeparation = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return completeOrderSeparationFor(db, request.data, profile);
});

/**
 * Expedição › entrega do pedido (parte 4.5a): pela Dutelog (vira demanda e OS
 * na Operação, parte 4.5b) ou retirada pelo cliente (não gera OS). Só antes
 * da saída e enquanto a Operação não abriu a demanda.
 */
export const setOrderDelivery = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return setOrderDeliveryTransaction(db, request.data, profile);
});

/** O Comercial administra tarifas contratuais sem ganhar acesso às operações do WMS. */
async function freightRateProfile(request: CallableRequest<unknown>) {
  const auth = assertAuth(request);
  const profile = await loadProfile(auth.uid, auth.token.email, auth.token.name);
  if (profile.role !== "comercial") await assertWmsAccess(profile);
  return profile;
}

export const listFreightRates = onCall(async (request) =>
  listFreightRatesFor(db, await freightRateProfile(request), request.data),
);
export const saveFreightRates = onCall(async (request) =>
  saveFreightRatesFor(db, await freightRateProfile(request), request.data),
);

export const getOrderFreight = onCall(async (request) => {
  const profile = await getProfile(request);
  return getOrderFreightFor(db, profile, request.data);
});

export const listOrderFreights = onCall(async (request) => {
  const profile = await getProfile(request);
  return listOrderFreightsFor(db, profile, request.data);
});

export const saveOrderFreight = onCall(async (request) => {
  const profile = await getProfile(request);
  return saveOrderFreightFor(db, profile, request.data);
});

/**
 * Devoluções › o retorno do pedido (parte 4.5d): a OS de volta da entrega
 * pela Dutelog concluída deixa o retorno a receber; o armazém confere o que
 * voltou e recebe uma vez, numa devolução para a disposição física.
 */
export const receiveOrderReturn = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return receiveOrderReturnFlow(db, request.data, profile);
});

export const linkInboundNotice = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const body = (request.data ?? {}) as { receipt_id?: unknown; request_id?: unknown; customer_code?: unknown };
  const customer_code = requireCustomerScope(profile, typeof body.customer_code === "string" ? body.customer_code : undefined);
  return linkInboundNoticeTransaction(
    db,
    {
      receipt_id: typeof body.receipt_id === "string" ? body.receipt_id : "",
      request_id: typeof body.request_id === "string" ? body.request_id : null,
      customer_code,
    },
    profile,
  );
});

export const createInboundReceipt = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = CreateInboundReceiptSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return createInboundReceiptTransaction(
    db,
    { ...input, customer_code },
    profile,
    { boxReceivingEnabled: boxReceivingEnabled(PROJECT_ID) },
  );
});

export const cancelInboundReceipt = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return cancelInboundReceiptTransaction(db, request.data, profile);
});

export const updateInboundReceiptConference = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return updateInboundReceiptConferenceTransaction(
    db,
    UpdateInboundReceiptConferenceSchema.parse(request.data ?? {}),
    profile,
    (storagePath) => readConferencePhoto(getStorage().bucket(documentBucketName()), storagePath),
  );
});

export const createInventoryMovement = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = InventoryMovementSchema.parse(request.data ?? {});
  const positiveTypes = new Set(["ENTRADA", "DEVOLUCAO", "AJUSTE_ENTRADA"]);
  const type = positiveTypes.has(input.tipo_mov.toUpperCase())
    ? "ENTRADA"
    : "SAIDA";
  const locationId =
    type === "ENTRADA"
      ? input.destino || input.origem
      : input.origem || input.destino;
  if (!locationId) {
    throw new HttpsError(
      "invalid-argument",
      type === "ENTRADA"
        ? "Informe o local de destino da entrada."
        : "Informe o local de origem da saída.",
    );
  }
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return createInventoryMovementTransaction(
    db,
    {
      type,
      stock_id: input.stock_id,
      quantity: input.qtde,
      customer_code,
      sku_code: input.cod_sku,
      client_item_code: input.client_item_code,
      product_name: input.produto,
      location_id: locationId,
      unit_cost: input.unit_cost,
      reason: input.motivo,
      reference: input.doc_nf,
      occurred_at: input.data,
      idempotency_key: input.idempotency_key,
    },
    profile,
  );
});

// As datas de entrada do estoque de um SKU (docs/plataforma/fifo-por-data.md,
// seções 3.3 e 3.4; a conta em domain/datas-do-estoque.ts). O cliente lê só as
// do próprio estoque, por dia e sem prateleira; a equipe que lê os saldos por
// local (canReadOperations nas Firestore Rules) recebe também as de cada
// prateleira. Só lê: nada é gravado.
const StockDatesInput = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  customer_code: z.string().trim().min(1).max(160).optional(),
  sku_code: z.string().trim().min(1).max(160),
});

export const getStockDates = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "suporte", "cliente"].includes(profile.role)) {
    throw new HttpsError("permission-denied", "Datas do estoque visíveis somente para a operação ou o cliente.");
  }
  const parsed = StockDatesInput.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Informe o SKU do item.");
  const customerCode = requireCustomerScope(profile, parsed.data.customer_code);
  const stockId = profile.role === "cliente"
    ? (await db.runTransaction(tx => authorizeCustomerStock(tx, db, profile, customerCode, parsed.data.stock_id))).stock_id
    : parsed.data.stock_id;
  const { datas, locais } = await lerDatasDoEstoque(db, customerCode, parsed.data.sku_code, stockId);
  return profile.role === "cliente" ? { datas } : { datas, locais };
});

export const getOpeningInventorySession = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const requestedCustomer =
    request.data && typeof request.data === "object"
      ? (request.data as { customer_code?: unknown }).customer_code
      : undefined;
  const customer_code = requireCustomerScope(
    profile,
    typeof requestedCustomer === "string" ? requestedCustomer : undefined,
  );
  const sessionId = openingInventorySessionDocumentId(customer_code);
  const [snapshot, linesSnapshot, controlSnapshot] = await Promise.all([
    db.collection(collectionNames.openingInventorySessions).doc(sessionId).get(),
    db
      .collection(collectionNames.openingInventoryLines)
      .where("session_id", "==", sessionId)
      .get(),
    openingUsesGlobalControl(customer_code)
      ? db.collection("system_controls").doc("inventory").get()
      : Promise.resolve(undefined),
  ]);
  // A abertura deste cliente trava os pedidos de saída? A tela avisa só
  // quando trava: cliente novo começa pelo recebimento e não precisa dela.
  const opening_required = openingInventoryBlocksOutbound({
    customerCode: customer_code,
    control: controlSnapshot?.data(),
    session: snapshot.data(),
  });
  const lines = linesSnapshot.docs
    .map(
      (document): Record<string, unknown> & { id: string } => ({
        id: document.id,
        ...document.data(),
      }),
    )
    .sort((left, right) =>
      String(left["client_item_code"] ?? left["sku_code"] ?? "").localeCompare(
        String(right["client_item_code"] ?? right["sku_code"] ?? ""),
        "pt-BR",
      ),
    );
  if (!snapshot.exists) {
    return {
      ok: true,
      id: sessionId,
      session_id: sessionId,
      customer_code,
      status: "not_started",
      opening_required,
      line_count: 0,
      unit_count: 0,
      total_cost: 0,
      lines: [],
    };
  }
  return {
    ok: true,
    id: snapshot.id,
    session_id: snapshot.id,
    ...snapshot.data(),
    opening_required,
    lines,
  };
});

export const createOpeningInventorySession = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = CreateOpeningInventorySessionSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return createOpeningInventorySessionTransaction(
    db,
    { ...input, customer_code },
    profile,
  );
});

export const completeOpeningInventorySession = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = CompleteOpeningInventorySessionSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return completeOpeningInventorySessionTransaction(
    db,
    { ...input, customer_code },
    profile,
  );
});

export const removeOpeningInventoryLine = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = RemoveOpeningInventoryLineSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return removeOpeningInventoryLineTransaction(
    db,
    { ...input, customer_code },
    profile,
  );
});

export const moveOpeningInventoryLine = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = MoveOpeningInventoryLineSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return moveOpeningInventoryLineTransaction(
    db,
    { ...input, customer_code },
    profile,
  );
});

const AddCatalogPhotosSchema = z.object({
  sku_code: z.string().trim().min(1),
  client_item_code: z.string().trim().optional(),
  customer_code: z.string().trim().optional(),
  photo_urls: z.array(z.string().url()).min(1).max(8),
  photo_storage_paths: z.array(z.string().trim().min(1).max(900)).max(8).optional(),
  primary_photo_url: z.string().url().optional(),
  idempotency_key: z.string().trim().min(1),
});

// Foto em item já cadastrado: a única edição de cadastro aberta ao armazém
// (quem cadastra com foto no recebimento e na contagem).
export const addCatalogPhotos = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = AddCatalogPhotosSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return addCatalogPhotosTransaction(db, { ...input, customer_code }, profile);
});

const ManageCatalogPhotosSchema = z.object({
  sku_code: z.string().trim().min(1),
  client_item_code: z.string().trim().optional(),
  customer_code: z.string().trim().min(1),
  remove_photo_urls: z.array(z.string().url()).max(8).default([]),
  primary_photo_url: z.string().url().optional(),
  idempotency_key: z.string().trim().min(1),
}).refine((input) => input.remove_photo_urls.length > 0 || Boolean(input.primary_photo_url));

export const manageCatalogPhotos = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const parsed = ManageCatalogPhotosSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Escolha uma foto para remover ou definir como principal.");
  const input = parsed.data;
  return addCatalogPhotosTransaction(db, { ...input, photo_urls: [], customer_code: requireCustomerScope(profile, input.customer_code) }, profile);
});

export const recordCycleCount = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  // A entrada fora do formato recusa com a frase para quem opera (a quantidade
  // diz o que corrigir); o ZodError cru viraria INTERNAL.
  const parsed = CycleCountSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", problemaDaEntradaDaContagem(parsed.error));
  const input = parsed.data;
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return recordCycleCountTransaction(
    db,
    {
      ...input,
      customer_code,
    },
    profile,
  );
});

/**
 * Recontar uma caixa (contagem por caixa, diagnóstico da Contagem cíclica,
 * seção 6, item 4): a caixa e o saldo da prateleira na mesma transação.
 * Quem conta é quem opera o armazém; a diferença grava na hora.
 */
export const recountWarehouseBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  // A entrada fora do formato recusa com a frase para quem opera; o ZodError cru viraria INTERNAL.
  const input = entradaDaRecontagem(request.data);
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return recountWarehouseBoxTransaction(db, { ...input, customer_code }, profile);
});

/**
 * Mover caixa entre prateleiras (decisões do Leonardo em 19/11/2026,
 * docs/superpowers/specs/2026-11-19-mover-caixa-design.md): o que a página
 * mostra antes de mover, a sugestão, a lista e o que impede. Só lê. Quem
 * opera o armazém.
 */
export const previewWarehouseBoxMove = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  // A entrada fora do formato recusa com a frase para quem opera; o ZodError cru viraria INTERNAL.
  const input = entradaDaPreviaDoMover(request.data);
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return previewBoxMoveTransaction(db, { ...input, customer_code });
});

/**
 * Mover caixa entre prateleiras: a caixa, o saldo das duas prateleiras, o
 * razão e as linhas da abertura numa transação, com recibo e evento, fora da
 * cobrança. Quem opera o armazém.
 */
export const moveWarehouseBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  // A entrada fora do formato recusa com a frase para quem opera; o ZodError cru viraria INTERNAL.
  const input = entradaDoMover(request.data);
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return moveWarehouseBoxTransaction(db, { ...input, customer_code }, profile);
});

/**
 * Iniciar a rodada da contagem (o registro da rodada, 18/11/2026): geral,
 * por rua ou por item, uma aberta por cliente. Quem opera o armazém.
 */
export const startCountRound = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  // A entrada fora do formato recusa com a frase para quem opera; o ZodError cru viraria INTERNAL.
  const input = entradaDoInicio(request.data);
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return startCountRoundTransaction(db, { ...input, customer_code }, profile);
});

/**
 * Concluir a rodada da contagem: os números do fechamento saem das
 * recontagens dela; a recontagem geral de 17/11 vira documento aqui.
 */
export const completeCountRound = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = entradaDaConclusao(request.data);
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return completeCountRoundTransaction(db, { ...input, customer_code }, profile);
});

export const createReturnReceipt = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const input = CreateReturnReceiptSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return createReturnReceiptTransaction(
    db,
    {
      ...input,
      customer_code,
    },
    profile,
  );
});

export const setReturnDisposition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return setReturnDispositionTransaction(
    db,
    ReturnDispositionSchema.parse(request.data ?? {}),
    profile,
  );
});

export const recordWarehouseException = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return recordWarehouseExceptionFlow(
    WarehouseExceptionSchema.parse(request.data ?? {}),
    profile,
  );
});

export const resolveWarehouseException = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return resolveWarehouseExceptionFlow(
    ResolveWarehouseExceptionSchema.parse(request.data ?? {}),
    profile,
  );
});

/**
 * O evento que a tela registra à mão (domain/manual-events.ts): só a equipe,
 * só os tipos que as telas mandam, e com a hora da gravação, que quem
 * registra não escolhe. As transições gravam o próprio evento.
 */
export const recordOperationalEvent = onCall(async (request) => {
  const profile = await getProfile(request);
  requireInternal(profile);
  const input = EventInputSchema.parse(request.data ?? {});
  if (!isManualEventType(input.type)) {
    throw new HttpsError("permission-denied", "Esse evento é gravado pelo próprio fluxo, não à mão.");
  }
  return { event: await emitEvent({ ...input, occurred_at: undefined }, profile) };
});

export const syncOperationalNotifications = onCall(async (request) => {
  const profile = await getProfile(request);
  requireInternal(profile);
  return syncOperationalNotificationsFlow(request.data ?? {}, profile);
});

export const decideOperationalNotification = onCall(async (request) => {
  const profile = await getProfile(request);
  requireInternal(profile);
  return decideOperationalNotificationFlow(request.data ?? {}, profile);
});

export const analyzeEvent = onCall(async (request) => {
  const profile = await getProfile(request);
  requireInternal(profile);
  return analyzeEventFlow({
    ...AnalyzeEventSchema.parse(request.data ?? {}),
    actor: profile,
  });
});

export const generateDailyBriefing = onCall(async (request) => {
  const profile = await getProfile(request);
  requireInternal(profile);
  return generateDailyBriefingFlow({
    ...DailyBriefingSchema.parse(request.data ?? {}),
    actor: profile,
  });
});

/**
 * Tira preço e custo das coleções que a operação lê e grava em catalog_prices.
 * Repetir até done, uma vez por ambiente, depois que esta versão estiver no ar.
 */
export const splitCatalogPrices = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin"].includes(profile.role)) {
    throw new HttpsError(
      "permission-denied",
      "Só a administração separa o preço do catálogo.",
    );
  }
  return splitCatalogPriceBatch(db);
});

/**
 * Prévia da competência com o mesmo cálculo da emissão (loadBillingCalculation
 * + calculateBillingPeriod). Antes a tela recalculava no navegador por outro
 * caminho e o total exibido podia divergir do que era congelado.
 */
export const getBillingPreview = onCall(async (request) => {
  const profile = await getProfile(request);
  requireBillingRead(profile);
  const input = BillingCompetenciaSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  const now = new Date();
  try {
    if (isCompetenciaClosed(input.competencia, now)) {
      const previous = await readBillingPeriod(db, collectionNames.periods, customerCode, input.competencia);
      if ((previous.status ?? "aberto") === "aberto") {
        await ensureFrozenBillingUsage(customerCode, input.competencia, now);
      }
    }
    return await db.runTransaction(async (transaction) => {
      const resolved = await resolveBillingDocument(db, collectionNames.periods, customerCode, input.competencia, transaction);
      const period = resolved.snapshot.data() ?? {};
      const status = String(period.status ?? "aberto");
      const faturamento = period.faturamento as { fatura_id?: unknown } | undefined;
      const common = {
        competencia: input.competencia,
        status,
        emitido_em: period.emitido_em ?? null,
        pago_em: period.pago_em ?? null,
        fatura_id: typeof faturamento?.fatura_id === "string" && faturamento.fatura_id ? faturamento.fatura_id : null,
        emission: {
          available_from: emissionAvailableFrom(input.competencia),
          can_emit: ["owner", "admin"].includes(profile.role) && status === "aberto" && isCompetenciaClosed(input.competencia, now),
        },
      };
      if (status !== "aberto") {
        // As competências importadas da planilha guardavam o total diretamente
        // no período. Aplicar a LPU atual a esse histórico alteraria o valor.
        let frozen = period.invoice_snapshot as Record<string, unknown> | undefined;
        if (!frozen) {
          const publishedRef = await resolveBillingDocument(db, collectionNames.clientInvoices, customerCode, input.competencia, transaction);
          const published = publishedRef.snapshot.data();
          const closedProjection = published && ["emitido", "pago", "historico", "emitida", "paga"].includes(published.status);
          frozen = closedProjection ? { ...published, ...period } : period;
        }
        const total = Number(frozen.total ?? frozen.total_planilha ?? Number(frozen.total_cents ?? 0) / 100);
        const record = period.review_snapshot ?? {};
        return {
          ...common,
          review_version: record.review_version ?? null,
          review_items: record.review_items ?? [],
          evidence: record.evidence ?? {},
          custo_estoque: Number(frozen.custo_estoque ?? 0),
          ad_valorem_rate: Number(frozen.ad_valorem_rate ?? 0),
          grupos: historicalBillingGroups(frozen),
          total,
          total_cents: Number(frozen.total_cents ?? Math.round(total * 100)),
          calculated_at: frozen.issued_at ?? period.emitido_em ?? null,
        };
      }
      const loaded = await loadBillingCalculation(input.competencia, customerCode, transaction);
      const { calculation, review } = billingReview(customerCode, loaded);
      return {
        ...common,
        ...review,
        ajustes: loaded.manualAdjustments ?? [],
        custo_estoque: calculation.custo_estoque,
        ad_valorem_rate: calculation.ad_valorem_rate,
        grupos: calculation.grupos,
        total: calculation.total,
        total_cents: calculation.total_cents,
        calculated_at: now.toISOString(),
      };
    }, { readOnly: true });
  } catch (error) {
    return billingError(error);
  }
});

const SetUserAccessSchema = z.object({
  user_id: z.string().trim().min(1),
  active: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

/**
 * Remove ou devolve o acesso de uma pessoa: marca o perfil (Rules e
 * getProfile passam a recusá-lo), registra o evento e acerta o login no
 * Firebase Auth, derrubando as sessões abertas (domain/access.ts).
 */
export const setUserAccess = onCall(async (request) => {
  const profile = await getProfile(request);
  requireAccessWrite(profile);
  const input = SetUserAccessSchema.parse(request.data ?? {});
  return setUserAccessFor(db, getAuth(), input, profile);
});

const SetClientItemArchivedSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  inventory_id: z.string().trim().min(1).max(300),
  archived: z.boolean(),
});

/** Portal: a BTG arquiva (ou devolve à vitrine) um item zerado. */
export const setClientItemArchived = onCall(async (request) => {
  const profile = await getProfile(request);
  const input = SetClientItemArchivedSchema.parse(request.data ?? {});
  return setClientItemArchivedTransaction(db, input, profile);
});

// Eventos (docs/superpowers/specs/2026-11-26-eventos-design.md)

const PortalStockDataSchema = z.object({ customer_code: z.string().optional(), stock_id: z.string().trim().min(1).max(128).optional() });

export const readPortalStockData = onCall(async (request) => {
  const auth = assertAuth(request);
  const profile = await loadProfile(auth.uid, auth.token.email, auth.token.name);
  const input = PortalStockDataSchema.extend({
    view: z.enum(["notifications", "services", "service", "service_file", "freight", "orders", "order_documents"]).optional(),
    request_id: z.string().min(1).max(1500).optional(), numero: z.string().regex(/^\d{5,8}-\d{2}$/).optional(), path: z.string().max(160).optional(),
  }).parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  if (input.view === "freight") {
    if (!input.request_id) throw new HttpsError("invalid-argument", "Informe o pedido.");
    return readPortalOrderFreight(db,profile,customerCode,input.stock_id,input.request_id);
  }
  if (input.view === "services") return readPortalServices(db, profile, customerCode);
  if (input.view === "service" || input.view === "service_file") {
    if (!input.numero || (input.view === "service_file" && !input.path)) throw new HttpsError("invalid-argument", "Informe o comprovante.");
    const service = await readPortalServices(db, profile, customerCode, input.numero, input.path);
    if (input.view === "service") return service;
    const [bytes] = await getStorage().bucket().file(input.path!).download();
    const extension = input.path!.split(".").at(-1);
    return { content_type: extension === "jpg" ? "image/jpeg" : `image/${extension}`, content: bytes.toString("base64") };
  }
  if (input.view === "notifications") return readPortalNotificationsFor(db, profile, customerCode);
  await assertWmsAccess(profile);
  if (input.view === "orders") {
    const { orders, requests } = await readPortalStockDataFor(db, profile, customerCode, input.stock_id, { kind: "orders" });
    return { customer_code: customerCode, orders, requests };
  }
  if (input.view === "order_documents") {
    if (!input.request_id) throw new HttpsError("invalid-argument", "Informe o pedido.");
    const { documents } = await readPortalStockDataFor(db, profile, customerCode, input.stock_id, {
      kind: "order_documents", requestId: input.request_id,
    });
    return { documents };
  }
  return readPortalStockDataFor(db, profile, customerCode, input.stock_id);
});

/** Portal › Eventos: sem id, a edição nasce em rascunho (e o evento, quando novo); com id, o patch pelo CAS. */
export const saveEventEdition = onCall(async (request) => {
  const profile = await getProfile(request);
  assertClientEventEditor(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDoSalvar(request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return saveEventEditionTransaction(db, { ...input, customer_code }, { ...profile, customer_code });
});

/** Compromissos agendados do estoque principal, visíveis à equipe de Armazenagem. */
export const listScheduledStockEvents = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "suporte"].includes(profile.role)) {
    throw new HttpsError("permission-denied", "Agendamentos do estoque visíveis somente para a equipe de Armazenagem.");
  }
  assertEventosLiberado(PROJECT_ID);
  if (!eventPeriodsEnabled(PROJECT_ID)) throw new HttpsError("failed-precondition", "Reserva por período disponível na homologação.");
  const parsed = ScheduledStockEventsSchema.safeParse(request.data);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Informe o cliente e o estoque principal.");
  return listScheduledStockEventsFor(db, parsed.data.customer_code, profile);
});

/** A disponibilidade prevista para os itens da própria edição ou do rascunho em digitação. */
export const previewEventReservation = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin", "interno", "wms", "suporte", "cliente"].includes(profile.role)) {
    throw new HttpsError("permission-denied", "Reservas visíveis somente para a operação ou o cliente.");
  }
  assertEventosLiberado(PROJECT_ID);
  if (!eventPeriodsEnabled(PROJECT_ID)) throw new HttpsError("failed-precondition", "Reserva por período disponível na homologação.");
  const parsed = PreviewEventReservationSchema.safeParse(request.data);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Confira a edição, as datas e as quantidades da reserva.");
  return previewEditionReservation(db, requireCustomerScope(profile, parsed.data.customer_code), parsed.data, profile);
});

/** Envia o rascunho à Dutelog (rascunho → enviado); com itens, a solicitação nasce na mesma transação. Recibo e evento. */
export const sendEventEdition = onCall(async (request) => {
  const profile = await getProfile(request);
  assertClientEventEditor(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(EnviarEdicaoSchema, request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return sendEventEditionTransaction(db, { ...input, customer_code }, { ...profile, customer_code }, { criarSolicitacao: criarSolicitacaoDaEdicao(db, { ...profile, customer_code }) });
});

/** Exclui o rascunho ou cancela a edição enviada; com pedido, a solicitação aberta é decidida antes (o cliente a cancela, a coordenação a recusa). Recibo e evento. */
export const cancelEventEdition = onCall(async (request) => {
  const profile = await getProfile(request);
  assertClientEventEditor(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(CancelarEdicaoSchema, request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return cancelarEdicaoComSolicitacao(db, { ...input, customer_code }, { ...profile, customer_code });
});

/** Arquiva o evento sem edição aberta. Recibo e evento. */
export const archiveClientEvent = onCall(async (request) => {
  const profile = await getProfile(request);
  assertClientEventEditor(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(ArquivarEventoSchema, request.data ?? {});
  const customer_code = requireCustomerScope(profile, input.customer_code);
  return archiveClientEventTransaction(db, { ...input, customer_code }, { ...profile, customer_code });
});

/** O documento que já subiu entra na edição: o anexo do cliente (an_) ou o da Dutelog (dc_), conferido no bucket. Recibo e evento. */
export const attachEventDocument = onCall(async (request) => {
  const profile = await getProfile(request);
  if (profile.role !== "cliente") requireWarehouseWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(AnexarDocumentoSchema, request.data ?? {});
  const customer_code = profile.role === "cliente" ? requireCustomerScope(profile, input.customer_code) : undefined;
  return attachEventDocumentTransaction(db, input, { ...profile, customer_code }, bucketDosEventos());
});

/** Tira o documento da edição (o arquivo fica no bucket): quem anexou, ou a coordenação. Recibo e evento. */
export const removeEventDocument = onCall(async (request) => {
  const profile = await getProfile(request);
  if (profile.role !== "cliente") requireWarehouseWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(TirarDocumentoSchema, request.data ?? {});
  const customer_code = profile.role === "cliente" ? requireCustomerScope(profile, input.customer_code) : undefined;
  return removeEventDocumentTransaction(db, input, { ...profile, customer_code });
});

/** A foto que já subiu entra na edição, no momento dela, de confirmado a retornado. Recibo e evento. */
export const attachEventPhoto = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(AnexarFotoSchema, request.data ?? {});
  return attachEventPhotoTransaction(db, input, profile, bucketDosEventos());
});

/** A coordenação retira a foto anexada por engano (o arquivo fica no bucket; a edicao não sobe). Recibo e evento. */
export const removeEventPhoto = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  assertEventosLiberado(PROJECT_ID);
  return removeEventPhotoTransaction(db, entradaDe(RetirarFotoSchema, request.data ?? {}), profile);
});

/**
 * A coordenação confirma a edição enviada, com o separar até; com pedido, a solicitação é aprovada na mesma transação.
 * Quem escreve valores fecha o preço no mesmo ato (a proposta conferida no bucket antes): um recibo, dois eventos.
 * O preço do interno recusa antes da liberação.
 */
export const confirmEventEdition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  assertPrecoDeQuemEscreveValores(profile.role, request.data);
  assertEventosLiberado(PROJECT_ID);
  const input = entradaDe(ConfirmarEdicaoSchema, request.data ?? {}, { ...ROTULOS_DA_CONFIRMACAO, ...ROTULOS_DO_PRECO_NO_CONFIRMAR });
  return confirmEventEditionTransaction(db, input, profile, await depsDoPreco(db, input, profile, bucketDosEventos()));
});

/** O preço fechado da edição, de confirmado a retornado: o "Fechar preço" e o "Alterar" da ficha, por quem escreve valores. Recibo e evento, sem valor. */
export const setEventEditionPrice = onCall(async (request) => {
  const profile = await getProfile(request);
  requireBillingWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  return setEventEditionPriceTransaction(db, entradaDe(FecharPrecoSchema, request.data ?? {}), profile, bucketDosEventos());
});

/** A coordenação fecha a edição retornada (retornado → fechado): só o retorno trava. Recibo e evento. */
export const closeEventEdition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  assertEventosLiberado(PROJECT_ID);
  return closeEventEditionTransaction(db, entradaDe(FecharEdicaoSchema, request.data ?? {}), profile);
});

export const adoptOrderIntoEdition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  assertEventosLiberado(PROJECT_ID);
  return adoptOrderIntoEditionTransaction(db, entradaDe(AdotarPedidoSchema, request.data ?? {}), profile);
});

/** O início, o fim ou a observação de um momento, a correção com a versão, ou a entrega do pedido pela ficha, de confirmado a retornado. Recibo e evento. */
export const registerEventMoment = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  return registerEventMomentTransaction(db, entradaDe(RegistrarMomentoSchema, request.data ?? {}, ROTULOS_DO_REGISTRO), profile);
});

/** A equipe, o veículo e as observações da Dutelog, de confirmado a retornado, pelo CAS da edição. Evento. */
export const saveEventEditionTeam = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  return saveEventEditionTeamTransaction(db, entradaDe(SalvarEquipeSchema, request.data ?? {}), profile);
});

/** O retorno da edição no evento ao estoque: o que voltou entra na EXPEDICAO com a guarda de volta, as avariadas viram devolução, e a edição fica retornada. Recibo e evento. */
export const receiveEventReturn = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  assertEventosLiberado(PROJECT_ID);
  return receiveEventReturnTransaction(db, entradaDe(ReceberRetornoSchema, request.data ?? {}, ROTULOS_DO_RETORNO), profile);
});

const CancelShipmentNoticeSchema = z.object({
  request_id: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});

/** Portal: a cliente cancela um aviso de envio que a Dutelog não confirmou. */
export const cancelShipmentNotice = onCall(async (request) => {
  const profile = await getProfile(request);
  const input = CancelShipmentNoticeSchema.parse(request.data ?? {});
  return cancelShipmentNoticeTransaction(db, input, profile);
});

const UploadShipmentAttachmentSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  file_name: z.string().trim().min(1).max(240),
  content_type: z.string().trim().min(1).max(120),
  // 15 MB em base64 dão 20.971.520 caracteres (ver SHIPMENT_ATTACHMENT_MAX_BYTES).
  data_base64: z.string().min(1).max(21_000_000),
  entity_id: z.string().trim().max(160).optional(),
});

/**
 * Envios para a Dutelog: o anexo (nota ou pedido) sobe pelo backend, que
 * grava no Storage com a credencial das Functions. A URL assinada com
 * cabeçalho de token, usada antes, é recusada pelo Storage de produção.
 */
export const uploadShipmentAttachment = onCall({ timeoutSeconds: 60 }, async (request) => {
  const profile = await getProfile(request);
  if (profile.role !== "cliente") {
    throw new HttpsError("permission-denied", "Anexo de aviso disponível no portal do cliente.");
  }
  const input = UploadShipmentAttachmentSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile);
  const stock = await db.runTransaction(tx => authorizeCustomerStock(tx, db, profile, customerCode, input.stock_id));
  const { contentType, buffer } = decodeShipmentAttachment(input);
  const bucketName = documentBucketName();
  const objectPath = [
    "operational-documents",
    safeDocId(customerCode),
    ...(stock.stock_id === "store" ? [] : ["stocks", stock.stock_id]),
    new Date().toISOString().slice(0, 7),
    `${randomUUID()}-${safeFileName(input.file_name)}`,
  ].join("/");
  const token = randomUUID();
  try {
    await getStorage()
      .bucket(bucketName)
      .file(objectPath)
      .save(buffer, {
        resumable: false,
        contentType,
        metadata: { metadata: { firebaseStorageDownloadTokens: token } },
      });
  } catch (error) {
    console.error("uploadShipmentAttachment: Storage recusou a gravação", { objectPath, error });
    throw storageFailure(error, "gravar");
  }

  await emitEvent(
    {
      type: "document.uploaded",
      title: "Anexo de aviso de envio",
      description: `${input.file_name} anexado por ${customerCode}.`,
      severity: "info",
      entity_type: "customer_request_draft",
      entity_id: input.entity_id || objectPath,
      customer_code: customerCode,
      payload: {
        file_name: input.file_name,
        content_type: contentType,
        size_bytes: buffer.length,
        document_type: "aviso_recebimento",
        storage_path: objectPath,
      },
      source: "functions_shipment_attachment",
    },
    {
      uid: profile.uid,
      email: profile.email,
      role: profile.role,
      customer_code: customerCode,
      name: profile.name,
    },
  );

  return {
    file_name: input.file_name,
    file_url: firebaseDownloadUrl(bucketName, objectPath, token),
    storage_path: objectPath,
    content_type: contentType,
    size_bytes: buffer.length,
  };
});

const ExportBillingReportSchema = z.object({
  from: z.string().trim().regex(/^\d{4}-\d{2}$/),
  to: z.string().trim().regex(/^\d{4}-\d{2}$/),
  customer_code: z.string().trim().min(1).max(120).optional(),
});

/**
 * Portal > Faturas > Gerar relatório > Baixar planilha. Lê só faturas
 * fechadas do próprio cliente (client_invoices) e os pedidos entregues
 * (client_order_tracking); a equipe de faturamento vê o mesmo da BTG.
 */
export const exportBillingReport = onCall({ timeoutSeconds: 60 }, async (request) => {
  const profile = await getProfile(request);
  const input = ExportBillingReportSchema.parse(request.data ?? {});
  let customerCode: string;
  if (profile.role === "cliente") {
    customerCode = requireCustomerScope(profile, input.customer_code);
    // As faturas mensais seguem o contrato, como a regra de client_invoices.
    if (!(await readContractedModules(db, customerCode)).includes("financeiro")) {
      throw new HttpsError("permission-denied", "As faturas não estão no contrato deste cliente.");
    }
  } else {
    requireBillingRead(profile);
    customerCode = requireCustomerScope(profile, input.customer_code);
  }
  const [invoices, trackings] = await Promise.all([
    db.collection(collectionNames.clientInvoices).where("customer_code", "==", customerCode).get(),
    db.collection(collectionNames.clientOrderTracking).where("customer_code", "==", customerCode).get(),
  ]);
  const report = buildBillingReport({
    customerCode,
    from: input.from,
    to: input.to,
    invoices: invoices.docs.map((doc) => ({ ...doc.data(), id: doc.id })),
    trackings: trackings.docs.map((doc) => ({ ...doc.data(), id: doc.id })),
  });
  const buffer = await billingReportWorkbook(report, profile.name || profile.email || "Portal");
  return {
    file_name: `extrato-dutelog-${input.from}-a-${input.to}.xlsx`,
    content_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    content_base64: buffer.toString("base64"),
    invoices: report.invoices.length,
    total: report.total,
  };
});

const CancelCustomerOrderSchema = z.object({
  request_id: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Portal > Pedidos: o cliente cancela um pedido que a Dutelog ainda não
 * confirmou. A reserva de estoque é desfeita na mesma transação, como na
 * recusa, e a equipe recebe o aviso na caixa.
 */
export const cancelCustomerOrder = onCall(async (request) => {
  const profile = await getProfile(request);
  if (profile.role !== "cliente") {
    throw new HttpsError("permission-denied", "Cancelamento disponível no portal do cliente.");
  }
  const input = CancelCustomerOrderSchema.parse(request.data ?? {});
  requireCustomerScope(profile);
  return decideCustomerRequestTransaction(
    db,
    {
      request_id: input.request_id,
      action: "cancel",
      reason: input.reason,
      expected_status: "open",
      idempotency_key: `cancel:${input.request_id}`,
    },
    profile,
  );
});

const AssignRequestNumbersSchema = z.object({ apply: z.boolean().default(false) });

/**
 * Manutenção (owner): dá número PED-/ENV- às solicitações criadas antes do
 * número sequencial. Sem apply, só mostra o que faria.
 */
export const assignRequestNumbers = onCall({ timeoutSeconds: 300 }, async (request) => {
  const profile = await getProfile(request);
  if (profile.role !== "owner") {
    throw new HttpsError("permission-denied", "Só o owner roda esta manutenção.");
  }
  const input = AssignRequestNumbersSchema.parse(request.data ?? {});
  const result = await assignMissingRequestNumbers(db, { dryRun: !input.apply });
  if (input.apply && result.assigned_count) {
    await emitEvent(
      {
        type: "system.request_numbers_assigned",
        title: "Números de pedido e envio atribuídos",
        description: `${result.assigned_count} solicitação(ões) antiga(s) receberam número PED-/ENV-.`,
        severity: "info",
        entity_type: "sistema",
        entity_id: "request_numbers",
        payload: { assigned: result.assigned.slice(0, 200) },
        source: "functions_maintenance",
      },
      { uid: profile.uid, email: profile.email, role: profile.role, customer_code: profile.customer_code, name: profile.name },
    );
  }
  return result;
});

const ReadShipmentInvoiceSchema = z.object({
  stock_id: z.string().trim().min(1).max(128).optional(),
  storage_path: z.string().trim().min(1).max(900),
  content_type: z.string().trim().min(1).max(120),
});

const InvoiceExtractionSchema = z.object({
  supplier: z.string().optional(),
  invoice_number: z.string().optional(),
  issue_date: z.string().optional(),
  volumes: z.string().optional(),
  carrier: z.string().optional(),
  items: z
    .array(
      z.object({
        supplier_code: z.string().optional(),
        description: z.string().optional(),
        quantity: z.number().optional(),
        unit: z.string().optional(),
      }),
    )
    .optional(),
});

/**
 * Envios para a Dutelog > "Ler itens da nota": o Agent Dute lê a NF que a
 * cliente anexou e devolve sugestões de itens. Não grava aviso nem estoque;
 * a pessoa confere na tela e envia.
 */
export const readShipmentInvoice = onCall({ timeoutSeconds: 120 }, async (request) => {
  const profile = await getProfile(request);
  if (profile.role !== "cliente") {
    throw new HttpsError("permission-denied", "Leitura de nota disponível no portal do cliente.");
  }
  const input = ReadShipmentInvoiceSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile);
  const scope = await portalAgentScope(profile, input.stock_id);
  return readInvoiceForCustomer(profile, customerCode, input.storage_path, input.content_type, "leitura_nota", scope.stockId);
});

/** Lê a NF do Storage do cliente e casa os itens com o estoque (Envios e chat do Agent Dute). */
async function readInvoiceForCustomer(
  profile: Profile,
  customerCode: string,
  rawStoragePath: string,
  rawContentType: string,
  source: "leitura_nota" | "leitura_nota_chat",
  stockId?: string,
) {
  const storagePath = assertOwnInvoicePath(rawStoragePath, customerCode, stockId);
  const contentType = rawContentType.toLowerCase();
  if (!READABLE_INVOICE_TYPES.includes(contentType)) {
    throw new HttpsError("invalid-argument", "Use a nota em PDF ou foto.");
  }
  let buffer: Buffer;
  try {
    [buffer] = await getStorage().bucket(documentBucketName()).file(storagePath).download({ validation: false });
  } catch (error) {
    console.error("readShipmentInvoice: Storage recusou a leitura", { storagePath, error });
    throw storageFailure(error, "ler");
  }
  if (buffer.length > VISUAL_OCR_MAX_BYTES) {
    throw new HttpsError("invalid-argument", "Arquivo grande demais para leitura automática. Use até 14 MB.");
  }
  const started = Date.now();
  const errors: string[] = [];
  for (const modelName of [AGENT_DUTE_MODEL, AGENT_DUTE_FALLBACK_MODEL]) {
    try {
      const response = await ai.generate({
        model: vertexAI.model(modelName),
        messages: [
          {
            role: "user",
            content: [
              { text: INVOICE_PROMPT },
              { media: { url: `data:${contentType};base64,${buffer.toString("base64")}`, contentType } },
            ],
          },
        ],
        output: { schema: InvoiceExtractionSchema },
        config: { temperature: 0, maxOutputTokens: 8192 },
      });
      const reading = sanitizeInvoiceReading(response.output);
      const inventory = await db
        .collection(collectionNames.clientInventory)
        .where("customer_code", "==", customerCode)
        .get();
      const catalog = inventory.docs.filter(doc => !stockId || agentStockId(doc.data()) === stockId).map((doc) => {
        const data = doc.data();
        return {
          client_item_code: String(data.client_item_code ?? ""),
          sku_code: String(data.sku_code ?? ""),
          product_name: String(data.product_name ?? ""),
        };
      });
      const items = matchInvoiceItems(reading.items, catalog);
      await db.collection(collectionNames.agentUsage).add({
        customer_code: customerCode,
        user_id: profile.uid,
        role: profile.role,
        source,
        model: modelName,
        input_tokens: response.usage?.inputTokens ?? null,
        output_tokens: response.usage?.outputTokens ?? null,
        latency_ms: Date.now() - started,
        items_read: items.length,
        error: errors.length ? errors.join(" | ") : null,
        created_at_iso: new Date().toISOString(),
        created_at: FieldValue.serverTimestamp(),
      });
      return { ...reading, items };
    } catch (error) {
      errors.push(`${modelName}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500));
    }
  }
  throw new HttpsError("unavailable", "Não consegui ler a nota agora. Tente de novo ou preencha os itens.");
}

/** Configuração > Sistema: verificação real do servidor e do banco. */
export const getSystemHealth = onCall(async (request) => {
  const profile = await getProfile(request);
  return readSystemHealth(db, profile);
});

export const saveBillingManual = onCall(async (request) => {
  const profile = await getProfile(request);
  requireBillingWrite(profile);
  const input = SaveBillingManualSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  const operationId = `billing_manual_${stableHash({
    actor: profile.uid,
    customer: customerCode,
    nonce: input.idempotency_key ?? stableHash(input),
  }).slice(0, 40)}`;
  const operationRef = db
    .collection(collectionNames.operations)
    .doc(operationId);
  const inputHash = stableHash({
    competencia: input.competencia,
    items: input.items,
    review_items: input.review_items,
    expected_review_version: input.expected_review_version,
  });
  const eventRef = db
    .collection(collectionNames.events)
    .doc(`evt_${operationId}`);

  try {
    return await db.runTransaction(async (transaction) => {
      const operationSnapshot = await transaction.get(operationRef);
      if (operationSnapshot.exists) {
        const operation = operationSnapshot.data() ?? {};
        if (operation.input_hash !== inputHash) {
          throw new HttpsError(
            "already-exists",
            "A chave de idempotência já foi usada com outro conteúdo.",
          );
        }
        return (
          operation.result ?? {
            competencia: input.competencia,
            status: "aberto",
            ok: true,
          }
        );
      }

      const periodResolved = await resolveBillingDocument(
        db,
        collectionNames.periods,
        customerCode,
        input.competencia,
        transaction,
      );
      const periodRef = periodResolved.ref;
      const manualResolved = await resolveBillingDocument(
        db,
        collectionNames.billingManual,
        customerCode,
        input.competencia,
        transaction,
      );
      const manualRef = manualResolved.ref;
      const periodSnapshot = await transaction.get(periodRef);
      if (periodSnapshot.exists && periodSnapshot.get("status") !== "aberto") {
        throw new BillingDomainError("PERIOD_NOT_OPEN", `A competência ${input.competencia} não está aberta para edição.`);
      }
      const previous = await loadBillingCalculation(input.competencia, customerCode, transaction);
      const current = billingReview(customerCode, previous);
      requireBillingRevision(input.expected_review_version, current.review.review_version);
      if (input.items?.some((row) => previous.excludedFurniturePieceIds?.includes(String(row.price_list_id)))) {
        throw new BillingDomainError("INVALID_REVIEW", "O cadastro antigo de móveis em peças não é um serviço cobrável.");
      }
      // A revisão completa salva somente os serviços ainda ativos. Isto permite
      // corrigir também uma quantidade legada cujo serviço saiu da tabela.
      const activeIds = new Set(previous.priceList.filter((row) => row.ativo !== false).map((row) => String(row.id)));
      const manualQuantities = input.items ?? (previous.manualQuantities ?? []).filter((row) => activeIds.has(String(row.price_list_id)));
      const nextSequence = (previous.reviewSequence ?? 0) + 1;
      // A lista legada tinha um único campo de observação. Nas novas emissões
      // ele só existe no papel de trabalho privado.
      const legacyItems = new Map((input.items ?? []).map((row) => [String(row.price_list_id), row]));
      const rows = input.review_items ?? current.review.review_items.map((row) => {
        const legacy = legacyItems.get(String(row.price_list_id));
        if (!legacy) return row;
        return {
          price_list_id: row.price_list_id,
          override_qty: null,
          internal_note: legacy.observacao === undefined ? row.internal_note : legacy.observacao,
        };
      });
      const reviewItems = normalizeBillingReview(retainFurnitureQuantity(rows, current.review.review_items), previous.priceList);
      if (reviewItems.length > 200) {
        throw new BillingDomainError("INVALID_REVIEW", "O limite da competência é de 200 ajustes de serviços.");
      }
      const next = billingReview(customerCode, { ...previous, manualQuantities, reviewSequence: nextSequence, reviewItems });
      assertPalletReviewForSave(next.review.review_items, current.review.review_items, input.items);
      if (!periodSnapshot.exists) {
        transaction.create(periodRef, {
          ...createOpenBillingPeriod(input.competencia, {
            now: new Date(),
            customerCode,
          }),
          created_by: profile.uid,
          created_at: FieldValue.serverTimestamp(),
          // updated_at é obrigatório: o sinal de realtime ordena por ele e
          // documentos sem o campo ficam invisíveis para a assinatura.
          updated_at: FieldValue.serverTimestamp(),
        });
      } else {
        transaction.update(periodRef, { updated_at: FieldValue.serverTimestamp() });
      }
      transaction.set(
        manualRef,
        {
          competencia: input.competencia,
          customer_code: customerCode,
          items: manualQuantities,
          review_items: reviewItems,
          review_sequence: nextSequence,
          updated_by: profile.uid,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      transaction.create(
        eventRef,
        billingAuditEvent(eventRef.id, {
          type: "billing.manual_quantities_saved",
          title: "Quantidades manuais do faturamento salvas",
          description: `Competência ${input.competencia}`,
          competencia: input.competencia,
          customerCode,
          actor: profile,
          payload: { items_count: (input.review_items ?? input.items ?? []).length },
        }),
      );
      const result = {
        competencia: input.competencia,
        status: "aberto",
        ok: true,
        review_version: next.review.review_version,
      };
      transaction.create(operationRef, {
        id: operationId,
        kind: "billing.manual_quantities",
        target_id: input.competencia,
        input_hash: inputHash,
        status: "completed",
        actor: {
          uid: profile.uid,
          email: profile.email ?? null,
          role: profile.role,
        },
        result,
        created_at: FieldValue.serverTimestamp(),
        completed_at: FieldValue.serverTimestamp(),
      });
      return result;
    });
  } catch (error) {
    return billingError(error);
  }
});

/**
 * Ajuste manual da fatura: a lista inteira de linhas avulsas (cobrança extra,
 * desconto ou crédito) da competência, só enquanto ela está aberta. Entra no
 * total, na prévia, no PDF e na fatura publicada como o grupo "Ajustes"; as
 * tarifas, o ad valorem e as outras linhas não mudam.
 */
export const saveBillingAdjustments = onCall(async (request) => {
  const profile = await getProfile(request);
  requireBillingWrite(profile);
  assertAjusteManualLiberado(PROJECT_ID);
  const input = SaveBillingAdjustmentsSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  if (new Set(input.adjustments.map((row) => row.id)).size !== input.adjustments.length) {
    throw new HttpsError("invalid-argument", "Há ajustes repetidos na lista.");
  }
  const operationId = `billing_adjustments_${stableHash({
    actor: profile.uid,
    customer: customerCode,
    nonce: input.idempotency_key,
  }).slice(0, 40)}`;
  const operationRef = db.collection(collectionNames.operations).doc(operationId);
  const inputHash = stableHash({
    competencia: input.competencia,
    adjustments: input.adjustments,
    expected_review_version: input.expected_review_version,
  });
  const eventRef = db.collection(collectionNames.events).doc(`evt_${operationId}`);

  try {
    return await db.runTransaction(async (transaction) => {
      const operationSnapshot = await transaction.get(operationRef);
      if (operationSnapshot.exists) {
        const operation = operationSnapshot.data() ?? {};
        if (operation.input_hash !== inputHash) {
          throw new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
        }
        return operation.result ?? { competencia: input.competencia, status: "aberto", ok: true };
      }

      const periodResolved = await resolveBillingDocument(db, collectionNames.periods, customerCode, input.competencia, transaction);
      const manualResolved = await resolveBillingDocument(db, collectionNames.billingManual, customerCode, input.competencia, transaction);
      const periodRef = periodResolved.ref;
      const manualRef = manualResolved.ref;
      const periodSnapshot = await transaction.get(periodRef);
      if (periodSnapshot.exists && periodSnapshot.get("status") !== "aberto") {
        throw new BillingDomainError("PERIOD_NOT_OPEN", `A competência ${input.competencia} não está aberta para edição.`);
      }
      const previous = await loadBillingCalculation(input.competencia, customerCode, transaction);
      requireBillingRevision(input.expected_review_version, billingReview(customerCode, previous).review.review_version);

      const next = billingReview(customerCode, { ...previous, manualAdjustments: input.adjustments });
      assertBillingTotalNotNegative(next.calculation.total_cents);

      if (!periodSnapshot.exists) {
        transaction.create(periodRef, {
          ...createOpenBillingPeriod(input.competencia, { now: new Date(), customerCode }),
          created_by: profile.uid,
          created_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        });
      } else {
        transaction.update(periodRef, { updated_at: FieldValue.serverTimestamp() });
      }
      transaction.set(
        manualRef,
        {
          competencia: input.competencia,
          customer_code: customerCode,
          adjustments: input.adjustments,
          adjustments_updated_by: profile.uid,
          adjustments_updated_at: FieldValue.serverTimestamp(),
          updated_by: profile.uid,
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      const before = new Map((previous.manualAdjustments ?? []).map((row) => [row.id, row]));
      const after = new Map(input.adjustments.map((row) => [row.id, row]));
      const brief = (row: BillingManualAdjustment) => ({ id: row.id, description: row.description, cents: row.cents });
      transaction.create(
        eventRef,
        billingAuditEvent(eventRef.id, {
          type: "billing.adjustments_saved",
          title: "Ajustes manuais da fatura salvos",
          description: `Competência ${input.competencia}`,
          competencia: input.competencia,
          customerCode,
          actor: profile,
          payload: {
            added: input.adjustments.filter((row) => !before.has(row.id)).map(brief),
            changed: input.adjustments.filter((row) => {
              const old = before.get(row.id);
              return old && (old.cents !== row.cents || old.description !== row.description);
            }).map(brief),
            removed: [...before.values()].filter((row) => !after.has(row.id)).map(brief),
            total_cents: next.calculation.total_cents,
          },
        }),
      );
      const result = {
        competencia: input.competencia,
        status: "aberto",
        ok: true,
        review_version: next.review.review_version,
        total_cents: next.calculation.total_cents,
      };
      transaction.create(operationRef, {
        id: operationId,
        kind: "billing.adjustments",
        target_id: input.competencia,
        input_hash: inputHash,
        status: "completed",
        actor: { uid: profile.uid, email: profile.email ?? null, role: profile.role },
        result,
        created_at: FieldValue.serverTimestamp(),
        completed_at: FieldValue.serverTimestamp(),
      });
      return result;
    });
  } catch (error) {
    return billingError(error);
  }
});

export const emitBillingInvoice = onCall(async (request) => {
  const profile = await getProfile(request);
  if (!["owner", "admin"].includes(profile.role)) {
    throw new HttpsError("permission-denied", "Somente a administração pode validar e publicar o fechamento.");
  }
  const input = BillingRevisionSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  const issuedAt = new Date();

  try {
    const previous = await readBillingPeriod(db, collectionNames.periods, customerCode, input.competencia);
    if ((previous.status ?? "aberto") === "aberto") {
      await ensureFrozenBillingUsage(customerCode, input.competencia, issuedAt);
    }
    const result = await db.runTransaction(async (transaction) => {
      const periodResolved = await resolveBillingDocument(
        db,
        collectionNames.periods,
        customerCode,
        input.competencia,
        transaction,
      );
      const clientResolved = await resolveBillingDocument(
        db,
        collectionNames.clientInvoices,
        customerCode,
        input.competencia,
        transaction,
      );
      const periodRef = periodResolved.ref;
      const clientRef = clientResolved.ref;
      const eventRef = db
        .collection(collectionNames.events)
        .doc(`evt_billing_emit_${safeDocId(periodRef.id)}`);
      const eventSnapshot = await transaction.get(eventRef);
      const periodSnapshot = await transaction.get(periodRef);
      const period = periodSnapshot.data();
      const open = (period?.status ?? "aberto") === "aberto";
      const timestamp = FieldValue.serverTimestamp();
      const calculation = open
        ? await loadBillingCalculation(input.competencia, customerCode, transaction)
        : { competencia: input.competencia, priceList: [], orderFreights: [] };
      const review = open ? billingReview(customerCode, calculation).review : null;
      if (review) {
        requireBillingRevision(input.expected_review_version, review.review_version);
      } else if (period?.status === "emitido" && period.review_snapshot?.review_version && input.expected_review_version) {
        requireBillingRevision(input.expected_review_version, period.review_snapshot.review_version);
      }
      const opened = period ?? {
        ...createOpenBillingPeriod(input.competencia, { now: issuedAt, customerCode }),
        created_by: profile.uid,
        created_at: timestamp,
      };
      const prepared = prepareInvoiceEmission(opened, calculation, {
        issuedAt, emittedBy: profile.email ?? profile.uid, customerCode, firestoreTimestamp: timestamp,
      });
      const snapshot = prepared.snapshot;
      const manualAdjustment = review?.review_items.some(row =>
        row.override_qty != null && row.override_qty !== row.suggested_qty);
      const visibleStocks = open && !manualAdjustment ? await furnitureInvoiceStockIds(
        db.collection("furniture_accounts").doc(customerCode), transaction, input.competencia,
      ) : null;
      const published = await transaction.get(clientRef);
      if (prepared.periodUpdate) {
        for (const freight of calculation.orderFreights ?? []) {
          transaction.update(db.collection("order_freight_finance").doc(freight.orderId), {
            wms_invoice_id: periodRef.id, wms_invoice_competencia: input.competencia,
          });
        }
        transaction.set(periodRef, {
          ...(period ? {} : opened),
          ...prepared.periodUpdate,
          review_snapshot: { ...review, validated_at: issuedAt.toISOString(), validated_by: profile.uid },
        }, { merge: true });
      }
      if (!prepared.idempotent || !published.exists) transaction.set(
        clientRef,
        {
          id: input.competencia,
          customer_code: customerCode,
          competencia: input.competencia,
          status: "emitido",
          payment_status: "issued",
          total_cents: snapshot.total_cents,
          total: snapshot.total,
          currency: snapshot.currency,
          emitido_em: snapshot.issued_at,
          ...publicInvoiceServices(snapshot),
          ...(visibleStocks ? { furniture_stock_ids: visibleStocks } : {}),
          published_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      if (!eventSnapshot.exists) {
        transaction.create(
          eventRef,
          billingAuditEvent(eventRef.id, {
            type: "billing.invoice_emitted",
            title: "Fatura emitida",
            description: `Competência ${input.competencia} emitida.`,
            competencia: input.competencia,
            customerCode,
            actor: profile,
            // Sem o total: interno, wms e suporte leem os eventos e não o
            // faturamento. O valor fica no período e na fatura do portal.
          }),
        );
      }
      return snapshot;
    });
    return {
      ok: true,
      invoice: result,
      email: {
        sent: false,
        error:
          "Envio automático será ativado após configurar o remetente transacional.",
      },
    };
  } catch (error) {
    return billingError(error);
  }
});

export const payBillingInvoice = onCall(async (request) => {
  const profile = await getProfile(request);
  requireBillingWrite(profile);
  const input = BillingCompetenciaSchema.parse(request.data ?? {});
  const customerCode = requireCustomerScope(profile, input.customer_code);
  const paidAt = new Date();

  try {
    if (billingPaidInFinanceiro(PROJECT_ID)) {
      throw new BillingDomainError(
        "PAID_IN_FINANCEIRO",
        "Neste ambiente, a armazenagem se fatura e se recebe no Financeiro.",
      );
    }
    return await db.runTransaction(async (transaction) => {
      const periodResolved = await resolveBillingDocument(
        db,
        collectionNames.periods,
        customerCode,
        input.competencia,
        transaction,
      );
      const clientResolved = await resolveBillingDocument(
        db,
        collectionNames.clientInvoices,
        customerCode,
        input.competencia,
        transaction,
      );
      const periodRef = periodResolved.ref;
      const clientRef = clientResolved.ref;
      const eventRef = db
        .collection(collectionNames.events)
        .doc(`evt_billing_paid_${safeDocId(periodRef.id)}`);
      const [periodSnapshot, eventSnapshot] = await Promise.all([
        transaction.get(periodRef),
        transaction.get(eventRef),
      ]);
      if (!periodSnapshot.exists) {
        throw new BillingDomainError(
          "PERIOD_NOT_FOUND",
          `Competência ${input.competencia} não encontrada.`,
        );
      }
      const period = periodSnapshot.data() ?? {};
      // Na NF do Financeiro (parte 7.2a), o pagamento se registra lá.
      const faturamento = period.faturamento as { fatura_id?: unknown } | undefined;
      if (typeof faturamento?.fatura_id === "string" && faturamento.fatura_id) {
        throw new BillingDomainError(
          "PERIOD_INVOICED",
          `A competência ${input.competencia} está numa NF do Financeiro: o pagamento se registra lá.`,
        );
      }
      assertBillingStatusTransition(
        String(period.status) as "aberto" | "emitido" | "pago",
        "pago",
        { competencia: input.competencia, now: paidAt },
      );
      transaction.update(periodRef, {
        status: "pago",
        pago_em: paidAt.toISOString(),
        paid_by: profile.uid,
        updated_at: FieldValue.serverTimestamp(),
      });
      transaction.set(
        clientRef,
        {
          customer_code: customerCode,
          status: "pago",
          payment_status: "paid",
          pago_em: paidAt.toISOString(),
          published_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      if (!eventSnapshot.exists) {
        transaction.create(
          eventRef,
          billingAuditEvent(eventRef.id, {
            type: "billing.invoice_paid",
            title: "Fatura marcada como paga",
            description: `Competência ${input.competencia}`,
            competencia: input.competencia,
            customerCode,
            actor: profile,
          }),
        );
      }
      return {
        competencia: input.competencia,
        status: "pago",
        pago_em: paidAt.toISOString(),
      };
    });
  } catch (error) {
    return billingError(error);
  }
});

function requireNoteReviewer(profile: Profile) {
  if (!NOTE_REVIEWER_ROLES.includes(profile.role)) {
    throw new HttpsError("permission-denied", "Só a coordenação vê e aprova as anotações do Agent Dute.");
  }
}

/** Anotações do Agent Dute (pendentes e valendo) do cliente, para a coordenação revisar. */
export const listAgentNotes = onCall(async (request) => {
  const profile = await getProfile(request);
  requireNoteReviewer(profile);
  return { notes: await listNotes(db, requireCustomerScope(profile)) };
});

/** Aprova (com edição), recusa ou arquiva uma anotação; grava evento. */
export const decideAgentNote = onCall(async (request) => {
  const profile = await getProfile(request);
  requireNoteReviewer(profile);
  const parsed = DecideNoteSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Anotação inválida.");
  const input = parsed.data;
  return decideNote(db, input, profile);
});

/** Playbooks do Agent Dute do cliente (pendentes e valendo), para a coordenação. */
export const listAgentPlaybooks = onCall(async (request) => {
  const profile = await getProfile(request);
  return { playbooks: await listPlaybooks(db, requireCustomerScope(profile), profile) };
});

/** Cria ou edita um playbook; escrito pela coordenação vale direto. Grava evento. */
export const saveAgentPlaybook = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = PlaybookInputSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Preencha nome, quando usar e pelo menos um passo.");
  return savePlaybook(db, requireCustomerScope(profile), parsed.data, profile);
});

/** Aprova, recusa ou arquiva um playbook. Grava evento. */
export const decideAgentPlaybook = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = DecidePlaybookSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Playbook inválido.");
  return decidePlaybook(db, requireCustomerScope(profile), parsed.data, profile);
});

/** Carrega os playbooks iniciais como pendentes (não duplica). */
export const seedAgentPlaybooks = onCall(async (request) => {
  const profile = await getProfile(request);
  return seedInitialPlaybooks(db, requireCustomerScope(profile), profile);
});

// Uma resposta pode encadear várias consultas; 60 s (padrão) era curto.
// Com httpsCallable(...).stream() a tela recebe a resposta aos pedaços;
// chamada comum continua recebendo só o resultado final.
async function portalAgentScope(profile: Profile, stockId?: unknown) {
  if (profile.role !== "cliente") return { stockId: undefined, stockName: undefined, managedStocks: false };
  const code = requireCustomerScope(profile);
  return db.runTransaction(async tx => {
    const registry = await agentStockRegistry(tx, db, profile, code);
    const id = agentStockId({ stock_id: stockId });
    const stock = registry.stocks.find(s => s.stock_id === id);
    if (!stock) throw new HttpsError("permission-denied", "Você não tem acesso a este estoque.");
    return { stockId: id, stockName: stock.name, managedStocks: registry.managed };
  });
}

export const getPortalStockChatHistory = onCall(async request => {
  const profile = await getProfile(request);
  const input = z.object({ conversation_id: z.string().trim().min(1).max(200).refine(id => !id.includes("/")).optional(), stock_id: z.string().max(128).optional() }).parse(request.data ?? {});
  return portalStockChatHistory(db, profile, input.conversation_id, input.stock_id);
});

export const chatWithAgentDute = onCall({ timeoutSeconds: 180 }, async (request, response) => {
  const profile = await getProfile(request);
  const input = AgentChatSchema.parse(request.data ?? {});
  const customer_code = requireCustomerScope(profile);
  const scope = await portalAgentScope(profile, request.data?.stock_id);
  if (input.attachments?.length) {
    if (profile.role !== "cliente") {
      throw new HttpsError("permission-denied", "Anexar nota no chat é do portal do cliente.");
    }
    for (const attachment of input.attachments) assertOwnInvoicePath(attachment.storage_path, customer_code, scope.stockId);
  }
  const { stream, output } = chatWithAgentDuteFlow.stream({
    ...input,
    stock_id: scope.stockId,
    managed_stocks: scope.managedStocks,
    stock_name: scope.stockName,
    attachments: input.attachments ?? undefined,
    customer_code,
    actor_uid: profile.uid,
    actor_email: profile.email,
    actor_name: profile.name,
    actor_role: profile.role,
  });
  try {
    for await (const chunk of stream) {
      if (request.acceptsStreaming) await response?.sendChunk(chunk);
    }
  } catch {
    // O erro real (ex.: permissão) chega por `output`, logo abaixo.
  }
  return await output;
});

// ------------------------------------------------- rotinas do Agent Dute

async function routineOwner(profile: Profile, stockId?: unknown) {
  const scope = await portalAgentScope(profile, stockId);
  return { stockId: scope.stockId, uid: profile.uid, customerCode: requireCustomerScope(profile), role: profile.role, name: profile.name };
}

export const listAgentRoutines = onCall(async (request) => {
  const profile = await getProfile(request);
  return { routines: await listRoutines(db, await routineOwner(profile, request.data?.stock_id)) };
});

/** Cria ou altera uma rotina. Pelo cartão do chat, a mesma mensagem não cria duas. */
export const saveAgentRoutine = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = RoutineInputSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", parsed.error.issues[0]?.message ?? "Rotina inválida.");
  }
  const owner = await routineOwner(profile, request.data?.stock_id);
  const { agent_message_id, ...input } = parsed.data;
  if (agent_message_id && !input.id) {
    return sendAgentDraft(db, { messageId: agent_message_id, uid: owner.uid, customerCode: owner.customerCode, stockId: owner.stockId, tipo: "rotina" }, async (key) => {
      const saved = await saveRoutine(db, owner, input, new Date(), key);
      return { id: saved.id, request_number: saved.name };
    });
  }
  return saveRoutine(db, owner, input);
});

export const deleteAgentRoutine = onCall(async (request) => {
  const profile = await getProfile(request);
  const input = z.object({ id: z.string().trim().min(1).max(120) }).parse(request.data ?? {});
  return deleteRoutine(db, await routineOwner(profile, request.data?.stock_id), input.id);
});

/** "Rodar agora" no editor: roda já, sem mexer na agenda. No máximo uma vez a cada 5 minutos. */
export const runAgentRoutineNow = onCall({ timeoutSeconds: 180 }, async (request) => {
  const profile = await getProfile(request);
  const owner = await routineOwner(profile, request.data?.stock_id);
  const input = z.object({ id: z.string().trim().min(1).max(120) }).parse(request.data ?? {});
  const ref = db.collection(ROUTINES_COLLECTION).doc(input.id);
  const data = (await ref.get()).data();
  if (!data) throw new HttpsError("not-found", "Rotina não encontrada.");
  if (data.user_id !== owner.uid || data.customer_code !== owner.customerCode || (owner.stockId && agentStockId(data) !== owner.stockId)) {
    throw new HttpsError("permission-denied", "Esta rotina é de outra pessoa.");
  }
  if (typeof data.last_run_at === "string" && Date.now() - Date.parse(data.last_run_at) < 5 * 60_000) {
    throw new HttpsError("failed-precondition", "Esta rotina rodou há pouco. Espere uns minutos.");
  }
  const routine: DueRoutine = {
    id: input.id,
    user_id: owner.uid,
    customer_code: owner.customerCode,
    stock_id: owner.stockId,
    name: String(data.name ?? ""),
    prompt: String(data.prompt ?? ""),
    conversation_id: String(data.conversation_id ?? `routine_${input.id}`),
    retry_pending: true,
  };
  await runRoutine(routine);
  return { conversation_id: routine.conversation_id };
});

/** De 15 em 15 minutos: roda as rotinas vencidas (até 20 por vez, uma de cada vez). */
export const runAgentRoutines = onSchedule(
  { schedule: "every 15 minutes", timeZone: "America/Sao_Paulo", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    // Onde o agente do núcleo está liberado, as rotinas rodam lá (runDuteRoutines).
    const started = Date.now();
    const scopedPortalRoutine = async (uid: string, code: string) => {
      const [user, registry] = await Promise.all([
        db.collection("users").doc(uid).get(),
        db.collection("client_access").doc(code).collection("stocks").limit(1).get(),
      ]);
      return user.get("role") === "cliente" && !registry.empty;
    };
    const due = await claimDueRoutines(db, new Date(), 20, routinesRunInCore(PROJECT_ID) ? scopedPortalRoutine : undefined);
    for (const routine of due) {
      // Deixa folga para não estourar o tempo da tarefa; o que sobrar vai na próxima.
      if (Date.now() - started > 420_000) {
        await recordRoutineRun(db, { ...routine, retry_pending: false }, { status: "failed", error: "Sem tempo nesta rodada." });
        continue;
      }
      try {
        await runRoutine(routine);
      } catch (error) {
        console.error("runAgentRoutines: rotina falhou", { id: routine.id, error });
      }
    }
  },
);

/**
 * De 15 em 15 minutos, até terminar: refaz o disponível e o em recebimento das
 * projeções do portal pelos saldos (recebimento com caixas, parte 7c). Feito o
 * recálculo, a rodada só lê o controle. Uma instância de cada vez.
 */
export const runPortalAvailability = onSchedule(
  { schedule: "every 15 minutes", timeZone: "America/Sao_Paulo", timeoutSeconds: 540, maxInstances: 1 },
  async () => {
    console.info("runPortalAvailability", await recalcularDisponivelDoPortal(db));
  },
);

/**
 * Todo dia às 03:50 de São Paulo: a conta com o acesso removido há mais de
 * 12 meses sai do Firebase Auth e o perfil fica anônimo (LGPD, decisão 8,
 * parte 8c). Uma instância de cada vez. Só com a liberação da retenção.
 */
export const runAccountRetention = onSchedule(
  { schedule: "every day 03:50", timeZone: "America/Sao_Paulo", timeoutSeconds: 540, maxInstances: 1 },
  async () => {
    if (!accountRetentionEnabled(PROJECT_ID)) return;
    console.info("runAccountRetention", await anonymizeRemovedAccounts(db, getAuth()));
  },
);

/**
 * Roda uma rotina com o perfil ATUAL de quem criou (se perdeu o acesso, a
 * rotina pausa) e grava pergunta e resposta na conversa da rotina.
 */
async function runRoutine(routine: DueRoutine) {
  let profile: Profile;
  let stockScope: Awaited<ReturnType<typeof portalAgentScope>>;
  try {
    profile = await loadProfile(routine.user_id);
    // A mesma barreira das callables: papel que o WMS não atende ou cliente
    // sem armazenagem pausa a rotina.
    await assertWmsAccess(profile);
    stockScope = await portalAgentScope(profile, routine.stock_id);
    await assertLegacyFurniturePortalAllowed(db, profile);
  } catch {
    await recordRoutineRun(db, routine, { status: "no_access" });
    return;
  }
  const customerCode = profile.role === "cliente" ? profile.customer_code : routine.customer_code;
  if (!customerCode || customerCode !== routine.customer_code) {
    await recordRoutineRun(db, routine, { status: "no_access" });
    return;
  }
  try {
    const now = new Date();
    const askedAt = now.toISOString();
    const scope: AgentScope = { ...stockScope, customerCode, audience: knowledgeAudienceForRole(profile.role) };
    const question = routinePrompt(routine, now);
    const answer = await generateAgentDuteReply({
      message: question,
      history: [],
      scope,
      role: profile.role,
      asker: { userId: profile.uid, conversationId: routine.conversation_id, name: profile.name, email: profile.email },
      userName: profile.name,
    });
    const answeredAt = new Date(Math.max(Date.now(), now.getTime() + 1)).toISOString();
    const conversationRef = db.collection(collectionNames.agentConversations).doc(routine.conversation_id);
    const userMessageId = newDocId("msg_user");
    const assistantMessageId = newDocId("msg_agent");
    await db.runTransaction(async batch => {
      const current = (await batch.get(conversationRef)).data();
      if (current && (current.user_id !== profile.uid || current.customer_code !== customerCode || (stockScope.stockId && agentStockId(current) !== stockScope.stockId))) {
        throw new HttpsError("permission-denied", "Esta conversa não está disponível.");
      }
      if (profile.role === "cliente") await authorizeAgentStock(batch, db, profile, customerCode, stockScope.stockId);
      batch.set(
        conversationRef,
        compactPayload({
          id: routine.conversation_id,
          customer_code: customerCode,
          ...(stockScope.stockId ? { stock_id: stockScope.stockId } : {}),
          user_id: profile.uid,
          user_email: profile.email,
          user_name: profile.name,
          title: `Rotina: ${routine.name}`.slice(0, 90),
          routine_id: routine.id,
          status: "active",
          last_message_at: answeredAt,
          updated_at: FieldValue.serverTimestamp(),
        }),
        { merge: true },
      );
      batch.set(db.collection(collectionNames.agentMessages).doc(userMessageId), {
        id: userMessageId,
        conversation_id: routine.conversation_id,
        customer_code: customerCode,
        ...(stockScope.stockId ? { stock_id: stockScope.stockId } : {}),
        user_id: profile.uid,
        role: "user",
        content: routine.prompt,
        created_at_iso: askedAt,
        created_at: FieldValue.serverTimestamp(),
        source: "rotina",
      });
      batch.set(
        db.collection(collectionNames.agentMessages).doc(assistantMessageId),
        compactPayload({
          id: assistantMessageId,
          conversation_id: routine.conversation_id,
          customer_code: customerCode,
          ...(stockScope.stockId ? { stock_id: stockScope.stockId } : {}),
          user_id: profile.uid,
          role: "assistant",
          content: answer.text,
          tools_used: answer.tools_used,
          draft: answer.draft,
          created_at_iso: answeredAt,
          created_at: FieldValue.serverTimestamp(),
          source: answer.source,
        }),
      );
      batch.set(
        db.collection(collectionNames.agentUsage).doc(assistantMessageId),
        compactPayload({
          id: assistantMessageId,
          conversation_id: routine.conversation_id,
          customer_code: customerCode,
          ...(stockScope.stockId ? { stock_id: stockScope.stockId } : {}),
          user_id: profile.uid,
          role: profile.role,
          model: answer.model,
          source: "rotina",
          tools_used: answer.tools_used,
          tool_calls: answer.tools_used.length,
          input_tokens: answer.input_tokens,
          output_tokens: answer.output_tokens,
          latency_ms: answer.latency_ms,
          error: answer.error,
          created_at_iso: answeredAt,
          created_at: FieldValue.serverTimestamp(),
        }),
      );
    });
    await recordRoutineRun(db, routine, { status: "ok" });
  } catch (error) {
    await recordRoutineRun(db, routine, { status: "failed", error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// ------------------------------------------------ painel do sistema (owner)

/** Configuração > Sistema: custo estimado e uso do Agent Dute, rotinas e falhas. Só owner. */
export const getSystemDashboard = onCall({ timeoutSeconds: 60 }, async (request) => {
  const profile = await getProfile(request);
  return readSystemDashboard(db, profile);
});

/** Preço por milhão de tokens (estimativa de custo) e orçamento mensal do Agent Dute. Só owner. */
export const saveAgentCostSettings = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = CostSettingsSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Preços e orçamento precisam ser números positivos.");
  return saveCostSettings(db, profile, parsed.data);
});

/** Chamada autenticada às APIs do Google Cloud com a conta de serviço da function. */
const gcpFetch: GcpFetch = async (url, init) => {
  const { access_token } = await applicationDefault().getAccessToken();
  const response = await fetch(url, {
    method: init?.method ?? "GET",
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: init?.body,
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { error: { message: text.slice(0, 300) } };
  }
  return { status: response.status, json };
};

/** Configuração > Sistema, infraestrutura: erros de 24 h, functions publicadas e custo real. Só owner. */
export const getSystemInfra = onCall({ timeoutSeconds: 90 }, async (request) => {
  const profile = await getProfile(request);
  // As functions do próprio código: o que deveria estar publicado.
  const code = codeFunctions((await import("./index.js")) as Record<string, unknown>);
  return readSystemInfra(db, profile, { gcp: gcpFetch, code, project: PROJECT_ID, region: "southamerica-east1" });
});

/** Tabela da exportação do faturamento no BigQuery (custo real no painel). Só owner. */
export const saveSystemInfraSettings = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = InfraSettingsSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", parsed.error.issues[0]?.message ?? "Tabela inválida.");
  return saveInfraSettings(db, profile, parsed.data);
});

// ---------------------------------------------------------------------------
// Posições do armazém (mapa do galpão): cadastro das prateleiras com medidas,
// sequência de caminhada e zona por cliente. Só administração e coordenação
// alteram (validado no domínio); todo papel de armazém lê pelo Firestore.
// ---------------------------------------------------------------------------

function firstIssue(error: z.ZodError, fallback: string) {
  return error.issues[0]?.message ?? fallback;
}

/** Cria ou altera posições (uma, ou várias de uma vez, como a zona de uma rua). */
export const saveWarehousePositions = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = SaveWarehousePositionsSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", firstIssue(parsed.error, "Posição inválida."));
  return upsertWarehousePositions(db, parsed.data, profile);
});

/** Carga inicial do mapa (ruas A, B e C de 16/10/2026); só com o cadastro vazio. */
export const seedWarehouseLayout = onCall(async (request) => {
  const profile = await getProfile(request);
  return seedDefaultWarehouseLayout(db, profile);
});

/** Rua nova com N prateleiras iguais, para quando o galpão mudar. */
export const createWarehouseAislePositions = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = CreateWarehouseAisleSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", firstIssue(parsed.error, "Rua inválida."));
  return createWarehouseAisle(db, parsed.data, profile);
});

/** Remove uma posição sem saldo. */
export const removeWarehousePosition = onCall(async (request) => {
  const profile = await getProfile(request);
  const parsed = DeleteWarehousePositionSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", firstIssue(parsed.error, "Posição inválida."));
  return deleteWarehousePosition(db, parsed.data, profile);
});

// ---------------------------------------------------------------------------
// Caixas do armazém (unidade de manuseio) e endereçamento dirigido: o motor
// de regras sugere a prateleira; a caixa é criada já guardada na posição
// confirmada; as linhas da abertura referenciam a caixa (box_code).
// ---------------------------------------------------------------------------

/** Sugere a prateleira para uma caixa (regra determinística, sem escrita). */
export const suggestWarehousePosition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const parsed = SuggestWarehousePositionSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", firstIssue(parsed.error, "Medidas da caixa inválidas."));
  const customer_code = requireCustomerScope(profile, parsed.data.customer_code);
  return suggestWarehousePositionFor(db, { ...parsed.data, customer_code }, profile);
});

/** Cria a caixa guardada na posição confirmada; a recusa vale só para a caixa e fica no evento. */
export const createWarehouseBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const parsed = CreateWarehouseBoxSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", firstIssue(parsed.error, "Dados da caixa inválidos."));
  const customer_code = requireCustomerScope(profile, parsed.data.customer_code);
  return createWarehouseBoxTransaction(db, { ...parsed.data, customer_code }, profile);
});

/** Remove uma caixa sem produtos lançados. */
export const removeWarehouseBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const parsed = RemoveWarehouseBoxSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", firstIssue(parsed.error, "Caixa inválida."));
  const customer_code = requireCustomerScope(profile, parsed.data.customer_code);
  return removeWarehouseBoxTransaction(db, { code: parsed.data.code, customer_code }, profile);
});

// Conferência persistente antes da guarda: rascunhos não criam estoque.

export const createOpeningConferenceBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return createOpeningConferenceBoxFor(db, { ...data, customer_code }, profile);
});

export const getOpeningConferenceBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return getOpeningConferenceBoxFor(db, { ...data, customer_code }, profile);
});

export const saveOpeningConferenceLine = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return saveOpeningConferenceLineFor(db, { ...data, customer_code }, profile);
});

export const removeOpeningConferenceLine = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return removeOpeningConferenceLineFor(db, { ...data, customer_code }, profile);
});

export const setOpeningConferenceBoxState = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return setOpeningConferenceBoxStateFor(db, { ...data, customer_code }, profile);
});

export const storeOpeningConferenceBox = onCall({ timeoutSeconds: 300 }, async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return storeOpeningConferenceBoxFor(db, { ...data, customer_code }, profile);
});

export const resumeOpeningConferenceBox = onCall({ timeoutSeconds: 300 }, async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  const data = request.data && typeof request.data === "object" ? request.data as Record<string, unknown> : {};
  const customer_code = requireCustomerScope(profile, typeof data.customer_code === "string" ? data.customer_code : undefined);
  return resumeOpeningConferenceBoxFor(db, { ...data, customer_code }, profile);
});

// A caixa do recebimento (domain/inbound-boxes.ts, parte 3 do recebimento com
// caixas). O cliente vem da chegada, não do seletor: o código enviado só
// recusa a chegada de outro cliente.
export const startInboundBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return startInboundBoxFor(db, request.data, profile);
});

export const getLocalDepotReceipt = onCall(async (request) => {
  const actor = await getProfile(request);
  return getLocalDepotReceiptFor(db, actor, request.data);
});

export const updateLocalDepotReceipt = onCall(async (request) => {
  const actor = await getProfile(request);
  return updateLocalDepotReceiptFor(db, actor, request.data);
});

export const scanInboundBoxPiece = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return scanInboundBoxPieceFor(db, request.data, profile);
});

export const saveInboundBoxLine = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return saveInboundBoxLineFor(db, request.data, profile);
});

export const setInboundBoxState = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return setInboundBoxStateFor(db, request.data, profile);
});

export const suggestInboundBoxPosition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return suggestInboundBoxPositionFor(db, request.data, profile);
});

export const refuseInboundBoxPosition = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return refuseInboundBoxPositionFor(db, request.data, profile);
});

export const confirmInboundBoxDestination = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return confirmInboundBoxDestinationFor(db, request.data, profile);
});

export const removeInboundBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return removeInboundBoxFor(db, request.data, profile);
});

export const markInboundBoxShortage = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return markInboundBoxShortageFor(db, request.data, profile);
});

export const completeInboundBoxReceipt = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return completeInboundBoxReceiptFor(db, request.data, profile);
});

export const storeInboundBox = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return storeInboundBoxFor(db, request.data, profile);
});

export const refuseInboundBoxShelf = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return refuseInboundBoxShelfFor(db, request.data, profile);
});

export const recordInboundBoxLabelPrint = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return recordInboundBoxLabelPrintFor(db, request.data, profile);
});

/**
 * Etiquetas para trocar (separação com caixas, parte 3d): registra a
 * impressão da etiqueta com o saldo das caixas que a separação abriu.
 */
export const recordBoxBalanceLabelPrint = onCall(async (request) => {
  const profile = await getProfile(request);
  requireWarehouseWrite(profile);
  return recordBoxBalanceLabelPrintFor(db, request.data, profile);
});

/** "Guardar" no Estoque (decisão 16, parte 7e): o que dá para guardar do saldo parado numa área. */
export const previewAreaPutaway = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  // O cliente ativo vem da tela, sempre: sem ele, recusa (nunca a BTG por padrão).
  return previewAreaPutawayFor(db, request.data);
});

/** "Guardar" no Estoque (decisão 16, parte 7e): a coordenação abre a guarda do saldo parado numa área. */
export const openAreaPutaway = onCall(async (request) => {
  const profile = await getProfile(request);
  requireOperationsCoordinator(profile);
  return openAreaPutawayFor(db, request.data, profile);
});

/** Adaptador externo autenticado; só o gateway é documentado para consumidores. */
export const duteArmazenagemApi = onRequest({ cors: false, invoker: "public", timeoutSeconds: 60 }, httpModuleHandler(createModuleHandler(db, PROJECT_ID, (token) => getAuth().verifyIdToken(token, true), armazenagemApi)));

const customerStocks = customerStockHandlers(db, getFurnitureActor, requireAccessWrite);
export const listCustomerStocks = onCall(customerStocks.list);
export const getCustomerStockManagement = onCall(customerStocks.management);
export const createCustomerStock = onCall(customerStocks.create);
export const setCustomerStockAccess = onCall(customerStocks.setAccess);


const localDepot = localDepotHandlers(db, getProfile);
export const getLocalDepot = onCall(localDepot.read);
export const getLocalDepotConfig = onCall(localDepot.config);
export const setLocalDepotConfig = onCall(localDepot.configure);
export const setLocalDepotPolicy = onCall(localDepot.policy);
export const createLocalReplenishment = onCall(localDepot.replenish);
export const issueLocalStock = onCall(localDepot.issue);

/** Espelho do depósito da loja. A resposta contém o saldo físico e a data da leitura completa. */
export const getLocalShopBalances = onCall({ timeoutSeconds: 150 }, async (request) => {
  const profile = await getProfile(request);
  return getLocalShopBalancesFor(db, profile, request.data ?? {}, blingReader(PROJECT_ID));
});

/** A sessão do portal identifica a pessoa inclusive no retorno da autorização do provedor. */
function stockConnectionAction(action: keyof ReturnType<typeof createStockConnectionService>) {
  return async (request: CallableRequest<Record<string, unknown>>) => {
    const profile = await getProfile(request);
    if (profile.role !== "cliente") {
      throw new HttpsError("permission-denied", "As conexões da loja são gerenciadas pelo portal do cliente.");
    }
    const service = createStockConnectionService(db, createBlingConnectionProvider(PROJECT_ID), PROJECT_ID);
    return service[action](profile, request.data ?? {});
  };
}

export const getStoreConnection = onCall(stockConnectionAction("status"));
export const startStoreConnection = onCall({ timeoutSeconds: 150 }, stockConnectionAction("start"));
export const finishStoreConnection = onCall({ timeoutSeconds: 150 }, stockConnectionAction("finish"));
export const listStoreConnectionDeposits = onCall({ timeoutSeconds: 150 }, stockConnectionAction("listDeposits"));
export const linkStoreConnectionDeposit = onCall({ timeoutSeconds: 150 }, stockConnectionAction("link"));
export const disconnectStoreConnection = onCall({ timeoutSeconds: 150 }, stockConnectionAction("disconnect"));
export const getFurnitureInventory = onCall(async request =>
  readFurnitureSnapshot(db, await getFurnitureActor(request), request.data ?? {}));

export const mutateFurnitureInventory = onCall(async request =>
  runFurnitureCommand(db, await getFurnitureActor(request), request.data ?? {}));

const furniturePhotoTypes: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export const uploadFurniturePhoto = onCall(async request => {
  const actor = await getFurnitureActor(request);
  requireWarehouseWrite(actor);
  const customer = furnitureId(request.data?.customer_code, "cliente");
  const stock = furnitureId(request.data?.stock_id, "estoque");
  const mime = String(request.data?.mime ?? "");
  const content = request.data?.content;
  if (!Object.hasOwn(furniturePhotoTypes, mime) || typeof content !== "string" || !content.length || content.length > 4 * 1024 * 1024) {
    throw new HttpsError("invalid-argument", "Escolha uma imagem JPG, PNG ou WebP de até 3 MB.");
  }
  const bytes = Buffer.from(content, "base64");
  const validImage = (mime === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (mime === "image/png" && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") ||
    (mime === "image/webp" && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
  if (!bytes.length || !validImage) throw new HttpsError("invalid-argument", "A foto está vazia ou em um formato diferente do informado.");
  await db.runTransaction(async tx => {
    const scope = await loadFurnitureScope(db, tx, customer, actor.uid, actor.role);
    const target = await tx.get(stockCollection(db, customer).doc(stock));
    if (!scope.enabled || scope.write !== null || !target.exists) throw new HttpsError("permission-denied", "Estoque indisponível.");
  }, {readOnly: true});
  const path = `furniture/${customer}/${stock}/photos/${randomUUID()}.${furniturePhotoTypes[mime]}`;
  await getStorage().bucket(documentBucketName()).file(path).save(bytes, {resumable: false, metadata:{contentType:mime, cacheControl:"private, no-store"}});
  return {path};
});

export const getFurniturePhoto = onCall(async request => {
  const path = await authorizeFurniturePhoto(db, await getFurnitureActor(request), request.data ?? {});
  const [bytes] = await getStorage().bucket(documentBucketName()).file(path).download();
  const ext = path.split(".").pop()?.toLowerCase();
  return {content: bytes.toString("base64"), mime: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg"};
});
