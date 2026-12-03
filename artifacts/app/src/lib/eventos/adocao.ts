import { coerceNumber, getQuantityTotal, parseRequestDate, type CustomerRequest } from "@/lib/customer-request-data";
import { normalizeProfileRole } from "@/lib/modules";
import { canDecideRequests } from "@/lib/permissions";
import type { LinhaDaAgenda } from "./agenda";
import type { AdotarPedido } from "./tipos";

export const SEM_CANDIDATO = "Nenhuma solicitação de saída deste cliente para adotar.";
export type CandidatoAAdocao = { request_id: string; texto: string };
const STATUS: Record<string, string> = { open: "Aberta", approved: "Aprovada", closed: "Encerrada" };
const DIA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" });
const NUMERO = new Intl.NumberFormat("pt-BR");

export function podeAdotar(linha: Pick<LinhaDaAgenda, "status" | "pedidoId">, papel: string | null) {
  return linha.status === "enviado" && linha.pedidoId === null && canDecideRequests(normalizeProfileRole(papel));
}

export function candidatosAAdocao(solicitacoes: readonly CustomerRequest[]): CandidatoAAdocao[] {
  return solicitacoes
    .filter((pedido) => pedido.type === "retirada" && !pedido.event_edition_id && pedido.status !== "rejected" && pedido.status !== "cancelled")
    .map((pedido) => ({ pedido, data: parseRequestDate(pedido.created_at) }))
    .sort((a, b) => (b.data?.getTime() ?? 0) - (a.data?.getTime() ?? 0))
    .map(({ pedido, data }) => {
      const itens = coerceNumber(pedido.item_count) ?? pedido.items?.length;
      const pecas = getQuantityTotal(pedido);
      const texto = [
        pedido.request_number || pedido.title || pedido.id,
        data && DIA.format(data),
        itens !== undefined && `${NUMERO.format(itens)} ${itens === 1 ? "item" : "itens"}`,
        pecas !== undefined && `${NUMERO.format(pecas)} ${pecas === 1 ? "peça" : "peças"}`,
        pedido.status && STATUS[pedido.status],
      ].filter(Boolean).join(" · ");
      return { request_id: pedido.id, texto };
    });
}

export function entradaDaAdocao({ editionId, requestId, chave }: { editionId: string; requestId: string; chave: string }): AdotarPedido {
  return { edition_id: editionId, request_id: requestId, idempotency_key: chave };
}
