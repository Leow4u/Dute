import type { DocumentData, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { freightRequest, wmsFreightCoverage } from "./freight-supply.js";

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const normal = (value: unknown): string => text(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const rows = (value: unknown): DocumentData[] => (Array.isArray(value) ? value.filter((row) => row && typeof row === "object") : []);
const fail = (message: string): never => {
  throw new HttpsError("failed-precondition", message);
};

export type OrderFreightCharge = {
  approvedCents: number | null;
  blockedReason: string;
  auxiliaryNames: Set<string>;
  auxiliaryCatalog: Set<string>;
};

function isTransport(row: DocumentData): boolean {
  return [row.item, row.descricao, row.servico, row.unidade].some((value) =>
    /\b(frete|viagem|transporte|entrega|retorno|deslocamento|abastecimento|carreto|coleta|transferencia|motoboy|courier|vuc)\b/.test(
      normal(value),
    ),
  );
}

function isAuxiliaryService(row: DocumentData): boolean {
  return (
    !isTransport(row) &&
    [row.item, row.descricao, row.servico].some((value) =>
      /\b(montagem|desmontagem|icamento|instalacao|manutencao|reparo|limpeza|higienizacao|inventario|contagem|etiquetagem|embalagem|desembalagem|separacao|conferencia|armazenagem)\b/.test(
        normal(value),
      ),
    )
  );
}

function cancelled(row: DocumentData | undefined): boolean {
  return (
    !!row &&
    (Boolean(row.cancelled_at || row.canceled_at || row.reversed_at) || /^(cancel|estorn|rejeit|reject)/.test(normal(row.status)))
  );
}

/** A origem do frete é o pedido, inclusive quando a demanda antiga só tem o vínculo pedido_wms. */
export async function readOrderFreightCharge(
  tx: Transaction,
  db: Firestore,
  numero: string,
  demand: DocumentData,
  legacyCustomer: string,
): Promise<OrderFreightCharge | null> {
  const orders = db.collection("orders");
  let orderId = text(demand.pedido_wms?.order_id);
  if (demand.pedido_wms == null) {
    if (demand.portal_origin !== "wms" && demand.canal !== "wms") return null;
    // Dados antigos podem trazer a demanda apenas no pedido, mas sua origem deve ser única.
    const linked = await tx.get(orders.where("entrega.demanda", "==", numero).limit(2));
    if (linked.size !== 1) return fail("Confira o vínculo único da demanda de entrega com o pedido de origem.");
    orderId = linked.docs[0].id;
  }
  if (!orderId || orderId.includes("/")) fail("Confira o pedido de origem do frete antes de cobrar.");
  const [orderSnap, decisionSnap] = await tx.getAll(orders.doc(orderId), db.collection("order_freight_finance").doc(orderId));
  const order = orderSnap.data();
  if (!order || !text(demand.customer_code) || order.customer_code !== demand.customer_code || order.entrega?.demanda !== numero)
    return fail("O pedido e a demanda de entrega não têm o mesmo vínculo de origem.");
  const stock = order.stock_id ?? "store";
  if (!text(stock) || [demand.stock_id, demand.pedido_wms?.stock_id].some((id) => id != null && id !== stock))
    fail("Confira o estoque de origem da entrega.");
  const decision = decisionSnap.data();
  if (decision && (decision.customer_code !== order.customer_code || decision.stock_id !== stock || decision.order_id !== orderId))
    fail("A revisão financeira do frete não pertence ao pedido e estoque desta demanda.");
  let approvedCents =
    decision?.billing_basis === "separate" &&
    decision.review_status === "approved" &&
    Number.isSafeInteger(decision.customer_charge_cents) &&
    decision.customer_charge_cents > 0
      ? Number(decision.customer_charge_cents)
      : null;
  let blockedReason = "O transporte deste pedido exige frete separado aprovado. Confira a revisão financeira.";
  if (decision?.wms_invoice_id) {
    approvedCents = null;
    blockedReason = "O frete deste pedido já entrou na fatura da armazenagem.";
  } else if (cancelled(order)) {
    approvedCents = null;
    blockedReason = "O pedido de origem foi cancelado. Confira a demanda de entrega antes de cobrar o frete.";
  } else if (decision?.billing_basis === "wms_supply") {
    blockedReason = "O abastecimento deste pedido é apurado na armazenagem. A entrega não pode cobrar o mesmo frete.";
  } else if (approvedCents !== null) {
    const request = await freightRequest(tx, db, orderId, order);
    if (cancelled(request)) {
      approvedCents = null;
      blockedReason = "A solicitação de origem foi cancelada. Confira a entrega antes de cobrar o frete.";
    } else if (await wmsFreightCoverage(tx, db, orderId, order, request, legacyCustomer, decision)) {
      approvedCents = null;
      blockedReason = "O abastecimento deste pedido é apurado na armazenagem. A entrega não pode cobrar o mesmo frete.";
    }
  }
  const executed = rows(demand.operacao?.itens);
  const scope = executed.length ? executed.filter((line) => Number(line.a_cobrar) > 0) : rows(demand.itens_pedidos);
  const auxiliary = scope.filter(isAuxiliaryService);
  return {
    approvedCents,
    blockedReason,
    auxiliaryNames: new Set(auxiliary.map((row) => normal(row.item)).filter(Boolean)),
    auxiliaryCatalog: new Set(auxiliary.map((row) => text(row.lpu_item_id)).filter(Boolean)),
  };
}

/** Sem correspondência demonstrável a um serviço distinto no escopo da OS, a linha depende da revisão de frete. */
export function isFreightChargeLine(charge: OrderFreightCharge, row: DocumentData): boolean {
  if (isTransport(row)) return true;
  if (text(row.lpu_item_id) && charge.auxiliaryCatalog.has(text(row.lpu_item_id))) return false;
  return !charge.auxiliaryNames.has(normal(row.item) || normal(row.descricao));
}

export function assertFreightChargeLines(charge: OrderFreightCharge | null, lines: unknown, total: unknown): void {
  if (!charge) return;
  const items = rows(lines);
  let transport = 0;
  let sum = 0;
  if (!Number.isSafeInteger(total) || Number(total) < 0) fail("Confira o total da cobrança da entrega.");
  for (const row of items) {
    if (!Number.isSafeInteger(row.total_cents)) fail("Há uma linha da entrega sem valor conferido.");
    sum += row.total_cents;
    if (row.total_cents > 0 && isFreightChargeLine(charge, row)) transport += row.total_cents;
  }
  if (!items.length)
    transport = Number(total); // RV histórica só com o total.
  else if (sum !== total) fail("As linhas não conferem com o total da cobrança da entrega.");
  if (transport > 0 && charge.approvedCents !== transport)
    fail(
      charge.approvedCents === null
        ? charge.blockedReason
        : "O total das linhas de frete deve corresponder ao valor aprovado para o pedido.",
    );
}

export function freightMeasurementItems(lines: unknown, numero: string): DocumentData[] {
  return rows(lines)
    .filter((line) => line.demanda_numero === numero)
    .flatMap((line) => {
      const items = rows(line.itens);
      return items.length ? items : [{ total_cents: line.total_cents }];
    });
}

type LegacyFreight = "none" | "billed" | "uncertain";

/** Examina apenas a demanda da entrega, sua NF e o documento comercial congelado que ela cita. */
export async function legacyOperationalFreight(
  tx: Transaction | undefined,
  db: Firestore,
  orderId: string,
  order: DocumentData,
): Promise<LegacyFreight> {
  const numero = text(order.entrega?.demanda);
  if (!numero) return "none";
  if (!/^\d{5,8}$/.test(numero)) return "uncertain";
  const read = async (path: string) => {
    const ref = db.doc(path);
    return (await (tx ? tx.get(ref) : ref.get())).data();
  };
  const customer = text(order.customer_code),
    stock = text(order.stock_id) || "store";
  const demand = await read(`demands/${numero}`);
  if (
    !demand ||
    !customer ||
    demand.customer_code !== customer ||
    (demand.pedido_wms?.order_id != null && demand.pedido_wms.order_id !== orderId) ||
    [demand.stock_id, demand.pedido_wms?.stock_id].some((id) => id != null && stock !== id)
  )
    return "uncertain";

  const invoiceId = text(demand.faturamento?.fatura_id);
  const reservation = text(demand.emissao_nf?.id);
  if (!invoiceId && !reservation) return ["faturada", "paga"].includes(demand.etapa) ? "uncertain" : "none";
  let invoiceRow: DocumentData | undefined;
  if (invoiceId) {
    if (invoiceId.includes("/")) return "uncertain";
    const invoice = await read(`faturas/${invoiceId}`);
    if (!invoice || invoice.customer_code !== customer) return "uncertain";
    if (invoice.status === "cancelada" && !reservation) return "none";
    if (!["emitida", "enviada", "paga"].includes(invoice.status)) return "uncertain";
    invoiceRow = rows(invoice.demandas).find((r) => r.numero === numero);
    if (!invoiceRow || !Number.isSafeInteger(invoiceRow.valor_cents) || invoiceRow.valor_cents < 0) return "uncertain";
    if (invoiceRow.valor_cents === 0) return "none";
  }

  // Medição e RV são alternativas: usamos a origem que a NF registrou, ou a comprometida pela reserva.
  const measurement = invoiceRow ? text(invoiceRow.medicao_id) : text(demand.medicao_id);
  let items: DocumentData[];
  let total: number;
  if (measurement) {
    if (measurement.includes("/")) return "uncertain";
    const data = await read(`medicoes/${measurement}`);
    if (!data || data.customer_code !== customer || data.status !== "aprovada") return "uncertain";
    const matched = rows(data.linhas).filter((line) => line.demanda_numero === numero);
    if (!matched.length || matched.some((line) => !Number.isSafeInteger(line.total_cents))) return "uncertain";
    total = matched.reduce((sum, line) => sum + line.total_cents, 0);
    items = freightMeasurementItems(matched, numero);
  } else {
    const revision = invoiceRow ? invoiceRow.rv : demand.validacao?.rv;
    if (!Number.isSafeInteger(revision) || revision < 0) return "uncertain";
    const data = await read(`quotes/${numero}/revisoes/${revision}`);
    if (!data || (data.customer_code != null && data.customer_code !== customer)) return "uncertain";
    total = data.total_cents;
    items = rows(data.linhas);
  }
  if (!Number.isSafeInteger(total) || total < 0 || (invoiceRow && invoiceRow.valor_cents !== total)) return "uncertain";
  if (total === 0) return "none";
  if (
    !items.length ||
    items.some((line) => !Number.isSafeInteger(line.total_cents)) ||
    items.reduce((sum, line) => sum + line.total_cents, 0) !== total
  )
    return "uncertain";
  const charged = items.filter((line) => line.total_cents > 0);
  if (charged.some(isTransport)) return invoiceRow ? "billed" : "uncertain";
  return charged.every(isAuxiliaryService) ? "none" : "uncertain";
}
