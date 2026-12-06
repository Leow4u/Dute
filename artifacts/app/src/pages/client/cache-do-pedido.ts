import type { QueryClient } from "@tanstack/react-query";
import {
  overviewKey, ordersKey, getRequests, clientOrdersQueryKey, clientOverviewQueryKey,
  type ClientOverview, type ClientRequest, type CreateClientRequestPayload,
} from "./shared";

export function cancelarLeiturasDoPedido(client: QueryClient) {
  return Promise.all([clientOverviewQueryKey, clientOrdersQueryKey].map(queryKey => client.cancelQueries({ queryKey })));
}

export function invalidarLeiturasDoPedido(client: QueryClient) {
  return Promise.all([clientOverviewQueryKey, clientOrdersQueryKey].map(queryKey => client.invalidateQueries({ queryKey })));
}

/** Muda só o pedido desta operação. Uma recusa nunca desfaz outro pedido enviado em paralelo. */
export function atualizarHistorico(
  client: QueryClient, cliente: string | undefined, atualizar: (pedidos: ClientRequest[]) => ClientRequest[],
  accessKey?: string, stockId?: string,
) {
  const scope = overviewKey(accessKey);
  function aplicar(atual?: ClientOverview) {
    if (!atual || atual.customer?.code !== cliente) return atual;
    return { ...atual, request_history: atualizar(atual.request_history ?? getRequests(atual)) };
  }
  client.setQueriesData<ClientOverview>({
    queryKey: scope,
    predicate: q => q.queryKey.length === scope.length || (Boolean(accessKey) && (!stockId || q.queryKey[scope.length] === stockId)),
  }, aplicar);
  if (accessKey) client.setQueriesData<ClientOverview>({ queryKey: ordersKey(accessKey), exact: true }, aplicar);
}

export function pedidoEmEnvio(payload: CreateClientRequestPayload): ClientRequest {
  return {
    id: `envio-${payload.idempotency_key}`,
    type: payload.type,
    stock_id: payload.stock_id || "store",
    status: "enviando",
    reserva_no_cache: "reservar",
    title: payload.title,
    description: payload.description,
    destination: payload.destination,
    order_purpose: payload.order_purpose,
    destination_state: payload.destination_state,
    destination_postal_code: payload.destination_postal_code,
    due_at: payload.due_at,
    items: payload.items,
    quantity_total: payload.items.reduce((soma, item) => soma + item.quantity, 0),
    created_at: new Date().toISOString(),
  };
}

/** A releitura pode chegar antes da resposta da gravação e já trazer o id definitivo. */
export function confirmarEnvio(pedidos: ClientRequest[], provisoria: ClientRequest, resposta: ClientRequest) {
  const atuais = pedidos.filter((pedido) => pedido.id !== provisoria.id);
  if (!resposta.id || atuais.some((pedido) => pedido.id === resposta.id)) return atuais;
  return [{ ...provisoria, status: "open", ...resposta }, ...atuais];
}
