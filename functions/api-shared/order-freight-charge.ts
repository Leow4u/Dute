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
