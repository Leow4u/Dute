import { getQuantityTotal, parseRequestDate, type CustomerRequest } from "@/lib/customer-request-data";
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
    .filter((r) => r.type === "retirada" && !r.event_edition_id && r.status !== "rejected" && r.status !== "cancelled")
    .map((r) => ({ r, data: parseRequestDate(r.created_at) }))
    .sort((a, b) => (b.data?.getTime() ?? 0) - (a.data?.getTime() ?? 0))
    .map(({ r, data }) => {
      const itens = Number(r.item_count ?? r.items?.length ?? 0);
      const pecas = getQuantityTotal(r) ?? 0;
      const texto = [
        r.request_number || r.title || r.id,
        data && DIA.format(data),
        `${NUMERO.format(itens)} ${itens === 1 ? "item" : "itens"}`,
        `${NUMERO.format(pecas)} ${pecas === 1 ? "peça" : "peças"}`,
        r.status && STATUS[r.status],
      ].filter(Boolean).join(" · ");
      return { request_id: r.id, texto };
    });
}

export function entradaDaAdocao({ editionId, requestId, chave }: { editionId: string; requestId: string; chave: string }): AdotarPedido {
  return { edition_id: editionId, request_id: requestId, idempotency_key: chave };
}
