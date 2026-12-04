import type { QueryClient } from "@tanstack/react-query";
import {
  clientOverviewQueryKey, getRequests, type ClientOverview, type ClientRequest, type CreateClientRequestPayload,
} from "./shared";

/** Muda só o pedido desta operação. Uma recusa nunca desfaz outro pedido enviado em paralelo. */
export function atualizarHistorico(
  client: QueryClient, cliente: string | undefined, atualizar: (pedidos: ClientRequest[]) => ClientRequest[],
) {
  client.setQueryData<ClientOverview>(clientOverviewQueryKey, (atual) => {
    if (!atual || atual.customer?.code !== cliente) return atual;
    return { ...atual, request_history: atualizar(atual.request_history ?? getRequests(atual)) };
  });
}

export function pedidoEmEnvio(payload: CreateClientRequestPayload): ClientRequest {
  return {
    id: `envio-${payload.idempotency_key}`,
    type: payload.type,
    status: "enviando",
    reserva_no_cache: "reservar",
    title: payload.title,
    description: payload.description,
    destination: payload.destination,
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
