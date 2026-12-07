import { dataValida } from "./contratos-datas.js";

/** Situação publicada ao cliente, usada também nas consultas do Agent Dute. */
type Registro = Record<string, unknown>;

export const PORTAL_ORDER_LABEL = {
  sending: "Enviando pedido…",
  placed: "Aguardando confirmação",
  confirmed: "Confirmado pela Dutelog",
  picking: "Em separação",
  dispatched: "Saiu para entrega",
  delivered: "Entregue",
  rejected: "Recusado",
  cancelled: "Cancelado",
} as const;

export type OrderStage = keyof typeof PORTAL_ORDER_LABEL;

const separacao = new Set(["picking_planned", "separating", "separated", "checking", "ready_to_dispatch", "packing_ready", "picking", "packing"]);
const cancelados = new Set(["cancelled", "canceled", "cancelado"]);
const recusados = new Set(["rejected", "rejeitado", "rejeitada"]);
const diaEmSaoPaulo = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });

function codigo(valor: unknown) {
  return typeof valor === "string" ? valor.trim().toLowerCase() : "";
}

export function portalTrackingRequestId(acompanhamento: Registro) {
  const idDoPedido = acompanhamento.customer_request_id;
  if (typeof idDoPedido === "string" && idDoPedido.trim()) return idDoPedido.trim();
  return typeof acompanhamento.id === "string" ? acompanhamento.id.replace(/^ord_/, "") : "";
}

export function isPortalOrder(pedido: Registro) {
  const tipo = codigo(pedido.type).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return ["retirada", "ajuste", "pedido", "saida", "outbound"].some((nome) => tipo.includes(nome));
}

function etapaDoPedido(pedido: Registro, acompanhamento?: Registro): OrderStage {
  const status = codigo(pedido.status);
  const andamento = codigo(acompanhamento?.status) || codigo(pedido.operational_status);
  if (status === "enviando") return "sending";
  if (cancelados.has(status) || cancelados.has(andamento)) return "cancelled";
  if (recusados.has(status) || recusados.has(andamento)) return "rejected";
  if (status === "closed" || status === "delivered" || andamento === "delivered") return "delivered";
  if (andamento === "dispatched") return "dispatched";
  if (separacao.has(andamento)) return "picking";
  if (status === "approved" || status === "aprovado" || andamento === "pending") return "confirmed";
  return "placed";
}

function instante(valor: unknown): Date | undefined {
  if (valor instanceof Date) return valor;
  if (typeof valor === "string") return new Date(valor);
  if (valor && typeof valor === "object") {
    const data = valor as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof data.toDate === "function") return data.toDate();
    const segundos = data.seconds ?? data._seconds;
    if (typeof segundos === "number") return new Date(segundos * 1000);
  }
  return undefined;
}

function venceu(valor: unknown, agora: Date, considerarHora: boolean) {
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return dataValida(valor) && valor < diaEmSaoPaulo.format(agora);
  }
  const data = instante(valor);
  if (!data || !Number.isFinite(+data)) return false;
  return considerarHora ? +data < +agora : diaEmSaoPaulo.format(data) < diaEmSaoPaulo.format(agora);
}

export function portalOrderStatus(pedido: Registro, acompanhamento?: Registro, agora = new Date()) {
  const stage = etapaDoPedido(pedido, acompanhamento);
  const ativo = stage !== "sending" && stage !== "cancelled" && stage !== "rejected" && stage !== "delivered";
  return {
    stage,
    label: PORTAL_ORDER_LABEL[stage],
    overdue: ativo && venceu(pedido.due_at ?? acompanhamento?.due_at, agora, true),
  };
}

export const PORTAL_INVOICE_LABEL = { paga: "Paga", a_pagar: "A pagar", vencida: "Vencida" } as const;
export type PortalInvoiceStatus = keyof typeof PORTAL_INVOICE_LABEL;

export const PUBLISHED_INVOICE_STATUSES = ["emitido", "emitida", "issued", "pago", "paga", "paid"] as const;

export function isPublishedPortalInvoice(fatura: Registro): boolean {
  return PUBLISHED_INVOICE_STATUSES.some((status) => status === fatura.status)
    || (fatura.status === "historico" && fatura.payment_status === "paid");
}

/** Só uma fatura fechada tem situação de cobrança no portal. */
export function portalInvoiceStatus(fatura: Registro, agora = new Date()): PortalInvoiceStatus | null {
  if (!isPublishedPortalInvoice(fatura)) return null;
  const status = codigo(fatura.status);
  if (["pago", "paga", "paid"].includes(status) || codigo(fatura.payment_status) === "paid") return "paga";
  if (!["emitido", "emitida", "issued"].includes(status)) return null;
  return venceu(fatura.due_at ?? fatura.vencimento, agora, false) ? "vencida" : "a_pagar";
}

export function situacaoDaNfNoPortal(status: string, saldoCents: number, vencimento: string, hoje: string) {
  if (status === "cancelada") return "cancelada";
  if (status === "paga" || saldoCents === 0) return "paga";
  return dataValida(vencimento) && vencimento < hoje ? "vencida" : "a_vencer";
}
