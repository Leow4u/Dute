import { abreAgenteDoNucleo } from "./agente/navegacao";
import { podeConfirmar, type HomeEventEdition } from "./eventos/agenda";
import {
  canAccessModule,
  getRouteProfileRoles,
  type ProfileRole,
  WMS_OPERATOR_ROLES,
} from "./modules";
import type { WarehouseOpsResponse } from "./warehouse-ops/model";
import { groupWarehouseOrders, queueTasks } from "./warehouse-ops/orders";

/**
 * O Início responde "o que precisa de mim agora?". Cada item diz o que está
 * parado e leva direto à tela que resolve; nenhuma ação acontece aqui.
 */

export type HomeInboxTone = "critical" | "attention" | "info" | "agent";

export type HomeInboxItem = {
  id: string;
  tone: HomeInboxTone;
  title: string;
  detail: string;
  href: string;
  actionLabel: string;
};

export type HomeRequest = {
  id: string;
  status?: string | null;
  title?: string | null;
  type?: string | null;
  customer_code?: string | null;
  /** A edição do evento cujo envio criou a solicitação (eventos, parte 6): ela conta como evento para confirmar. */
  event_edition_id?: string | null;
};

export type HomeSummary = {
  toPick: number;
  toShip: number;
  inTransit: number;
  openReceipts: number;
};

/** O alerta do item parado aberto de um cliente (parte 5.4e), com quantos itens. */
export type HomeStockAlert = { id: string; customer_code: string; itens: number };

/**
 * O que o agente do núcleo espera da coordenação, no cliente ativo
 * (04/11/2026): o texto de cada anotação e o nome de cada playbook para aprovar.
 */
export type HomeAgentDecisions = { notes: readonly string[]; playbooks: readonly string[] };

export type HomeInbox = {
  items: HomeInboxItem[];
  summary: HomeSummary;
};

const TERMINAL_RECEIPT_STATUSES = new Set(["received", "completed", "closed"]);
const MAX_BLOCKED_ORDERS = 3;

function normalizeSlug(value: unknown) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

// Mesma leitura de status da tela de triagem: sem status = aberta.
export function isAwaitingTriage(status: unknown) {
  const normalized = normalizeSlug(status || "open");
  return ![
    "approved",
    "aprovada",
    "aprovado",
    "rejected",
    "rejeitada",
    "rejeitado",
    "closed",
    "encerrada",
    "encerrado",
    "concluida",
    "concluido",
    "cancelled",
    "canceled",
    "cancelada",
    "cancelado",
  ].includes(normalized);
}

function plural(count: number, singular: string, pluralForm: string) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function listPreview(values: ReadonlyArray<string | null | undefined>, max = 2) {
  const clean = values.filter((value): value is string => Boolean(value));
  if (!clean.length) return "";
  const shown = clean.slice(0, max).join(" · ");
  return clean.length > max ? `${shown} e mais ${clean.length - max}` : shown;
}

/**
 * A edição para confirmar no detalhe: "B2B Conference DEMO-Banco Cerrado (BTG)". O cliente
 * vai entre parênteses porque a lista junta as edições com " · ", e o par com
 * o mesmo separador não diria de quem é cada evento. Sem o nome, só o cliente;
 * sem o cliente, só o nome.
 */
function edicaoNoDetalhe(edition: HomeEventEdition): string {
  if (edition.event_name && edition.customer_code) return `${edition.event_name} (${edition.customer_code})`;
  return edition.event_name || edition.customer_code;
}

/**
 * O Início da Armazenagem. As pendências do Comercial ficam no Início do
 * Comercial desde a parte 2.5 (lib/comercial/pendencias.ts).
 */
export function buildHomeInbox({
  role,
  ops,
  requests,
  stockAlerts,
  eventEditions,
  agentDecisions,
  agenteDoNucleo = abreAgenteDoNucleo(role),
}: {
  role: ProfileRole | null | undefined;
  ops?: WarehouseOpsResponse;
  requests?: HomeRequest[];
  stockAlerts?: HomeStockAlert[];
  /**
   * As edições de evento lidas para o Início: contam as enviadas, para quem as
   * confirma (eventos, parte 7), e as no evento, para quem opera registrar o
   * retorno (parte 9).
   */
  eventEditions?: HomeEventEdition[];
  /** As anotações e os playbooks do agente do núcleo para aprovar (só de quem os decide). */
  agentDecisions?: HomeAgentDecisions;
  /** A pessoa tem o agente do núcleo (liberação e papel); padrão: abreAgenteDoNucleo(role). */
  agenteDoNucleo?: boolean;
}): HomeInbox {
  const orders = groupWarehouseOrders(ops).filter(
    (order) => order.stage !== "entregue",
  );
  const blocked = orders.filter(
    (order) => order.blockedReason || order.exceptionCount > 0,
  );
  const blockedKeys = new Set(blocked.map((order) => order.key));
  const toPick = orders.filter(
    (order) => order.stage === "separar" && !blockedKeys.has(order.key),
  );
  // Entrega no mesmo dia: "pronto para envio" e "em rota" são um passo só.
  const toShip = orders.filter(
    (order) =>
      (order.stage === "enviar" || order.stage === "entregar") &&
      !blockedKeys.has(order.key),
  );
  const openReceipts = queueTasks(ops, "receiving").filter(
    (task) =>
      task.can_advance !== false &&
      !TERMINAL_RECEIPT_STATUSES.has(String(task.status ?? "")),
  );
  // A solicitação de uma edição de evento conta uma vez só, como evento para
  // confirmar (eventos, parte 7): ela continua em Pedidos, e aprovar lá
  // confirma a edição.
  const triage = (requests ?? []).filter(
    (request) => isAwaitingTriage(request.status) && !request.event_edition_id,
  );
  const toConfirm = podeConfirmar(role)
    ? (eventEditions ?? []).filter((edition) => edition.status === "enviado")
    : [];
  // A edição no evento espera quem opera o armazém registrar o retorno (eventos, parte 9).
  const toReturn = canAccessModule(role, WMS_OPERATOR_ROLES)
    ? (eventEditions ?? []).filter((edition) => edition.status === "no_evento")
    : [];
  const toClose = podeConfirmar(role)
    ? (eventEditions ?? []).filter((edition) => edition.status === "retornado")
    : [];
  const agentAlerts = ops?.alerts ?? [];
  const agentCount = Number(ops?.metrics?.agent_alerts ?? agentAlerts.length);

  const items: HomeInboxItem[] = [];

  for (const order of blocked.slice(0, MAX_BLOCKED_ORDERS)) {
    items.push({
      id: `blocked:${order.key}`,
      tone: "critical",
      title: `Pedido ${order.orderNumber} com exceção`,
      detail:
        order.blockedReason ??
        plural(order.exceptionCount, "exceção aberta", "exceções abertas"),
      href: "/pedidos",
      actionLabel: "Resolver",
    });
  }

  if (triage.length) {
    items.push({
      id: "triage",
      tone: "attention",
      title: `${plural(triage.length, "solicitação", "solicitações")} para aprovar`,
      detail:
        listPreview(triage.map((request) => request.title ?? request.type)) ||
        "Enviadas pelos clientes",
      href: "/solicitacoes",
      actionLabel: "Aprovar",
    });
  }

  if (toConfirm.length) {
    items.push({
      id: "event-editions",
      tone: "attention",
      title: `${plural(toConfirm.length, "evento", "eventos")} para confirmar`,
      detail: listPreview(toConfirm.map(edicaoNoDetalhe), 2),
      href: "/eventos",
      actionLabel: "Confirmar",
    });
  }

  if (toReturn.length) {
    items.push({
      id: "event-returns",
      tone: "attention",
      title: toReturn.length === 1 ? "Retorno do evento para registrar" : `${toReturn.length} retornos de evento para registrar`,
      detail: listPreview(toReturn.map(edicaoNoDetalhe), 2),
      href: "/eventos",
      actionLabel: "Registrar retorno",
    });
  }

  if (toClose.length) {
    items.push({
      id: "event-closings",
      tone: "attention",
      title: `${plural(toClose.length, "edição", "edições")} para fechar`,
      detail: listPreview(toClose.map(edicaoNoDetalhe), 2),
      href: "/eventos",
      actionLabel: "Fechar",
    });
  }

  const alerts = (stockAlerts ?? []).filter((alert) => alert.itens > 0);
  if (alerts.length) {
    const total = alerts.reduce((sum, alert) => sum + alert.itens, 0);
    items.push({
      id: "stock-alerts",
      tone: "attention",
      title:
        alerts.length === 1
          ? `Alerta de ${plural(total, "item parado", "itens parados")} para aprovar`
          : `${alerts.length} alertas de itens parados para aprovar`,
      detail: listPreview(alerts.map((alert) => alert.customer_code), 3),
      href: "/estoque/alertas",
      actionLabel: "Revisar",
    });
  }

  if (toPick.length) {
    items.push({
      id: "to-pick",
      tone: "attention",
      title: `${plural(toPick.length, "pedido", "pedidos")} para separar`,
      detail: listPreview(toPick.map((order) => order.orderNumber), 3),
      href: "/pedidos",
      actionLabel: "Separar",
    });
  }

  if (toShip.length) {
    items.push({
      id: "to-ship",
      tone: "info",
      title: `${plural(toShip.length, "pedido", "pedidos")} para entregar`,
      detail: listPreview(toShip.map((order) => order.orderNumber), 3),
      href: "/pedidos",
      actionLabel: "Entregar",
    });
  }

  if (openReceipts.length) {
    items.push({
      id: "receipts",
      tone: "info",
      title: `${plural(openReceipts.length, "recebimento", "recebimentos")} para conferir`,
      detail: listPreview(openReceipts.map((task) => task.title), 3),
      href: "/wms/receber",
      actionLabel: "Conferir",
    });
  }

  // As decisões do agente do núcleo (04/11/2026): a anotação se decide no
  // painel do agente; o playbook, que é longo, no Conhecimento.
  const notes = agenteDoNucleo ? (agentDecisions?.notes ?? []) : [];
  if (notes.length) {
    items.push({
      id: "agent-notes",
      tone: "agent",
      title: `${plural(notes.length, "anotação", "anotações")} do Agent Dute para aprovar`,
      detail: listPreview(notes, 1),
      href: "/agente/painel",
      actionLabel: "Revisar",
    });
  }

  const playbooks = agenteDoNucleo ? (agentDecisions?.playbooks ?? []) : [];
  if (playbooks.length) {
    items.push({
      id: "agent-playbooks",
      tone: "agent",
      title: `${plural(playbooks.length, "playbook", "playbooks")} do Agent Dute para aprovar`,
      detail: listPreview(playbooks, 2),
      href: "/agente/conhecimento",
      actionLabel: "Revisar",
    });
  }

  // A caixa antiga do agente (ai_agent_inbox) só fora do agente do núcleo:
  // com ele, o painel novo não a lê, e a linha levaria a um aviso que
  // ninguém consegue resolver.
  if (agentCount > 0 && !agenteDoNucleo) {
    items.push({
      id: "agent",
      tone: "agent",
      // A caixa do agente guarda avisos de eventos (ex.: solicitação criada),
      // não só recomendações — o texto diz o que é.
      title: `${plural(agentCount, "aviso", "avisos")} para revisar`,
      detail:
        agentCount > 1 && agentAlerts[0]?.title
          ? `${agentAlerts[0].title} e mais ${agentCount - 1}`
          : (agentAlerts[0]?.title ?? "Caixa do Agent Dute"),
      href: "/agente/painel",
      actionLabel: "Revisar",
    });
  }

  return {
    // Só aparece o que o papel consegue abrir: o botão nunca leva a uma
    // tela que devolveria a pessoa para o início.
    items: items.filter((item) =>
      canAccessModule(role, getRouteProfileRoles(item.href)),
    ),
    summary: {
      toPick: orders.filter((order) => order.stage === "separar").length,
      toShip: orders.filter((order) => order.stage === "enviar").length,
      inTransit: orders.filter((order) => order.stage === "entregar").length,
      openReceipts: openReceipts.length,
    },
  };
}
