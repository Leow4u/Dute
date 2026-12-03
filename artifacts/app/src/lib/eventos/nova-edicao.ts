import { itemDeEntrada } from "./itens";
import { ROTA_NOVO_EVENTO } from "./navegacao";
import type { ConteudoDaEdicao, EdicaoView, MomentoView } from "./tipos";

export function hrefDaNovaEdicao(editionId: string): string {
  return `${ROTA_NOVO_EVENTO}?a_partir_de=${encodeURIComponent(editionId)}`;
}

export function aPartirDeDaBusca(busca: string): string | null {
  return new URLSearchParams(busca).get("a_partir_de")?.trim() || null;
}

export type MomentoSemData = Pick<MomentoView, "tipo" | "rotulo"> & Omit<MomentoView["previsto"], "data"> & { data: "" };

/** O previsto reutilizável fica no formulário até receber uma data na nova edição. */
export function conteudoDaNovaEdicao(origem: EdicaoView, preco: { valorDeclaradoCents: number | null } | null) {
  const valor = preco?.valorDeclaradoCents;
  const patch: ConteudoDaEdicao = {
    onde: origem.onde,
    itens: origem.itens.map(itemDeEntrada),
    coleta: { onde: origem.coleta.onde, quantidade: origem.coleta.quantidade, ...(valor != null ? { valor_declarado_cents: valor } : {}) },
    observacoes: origem.observacoes,
  };
  const cronogramaSemData: MomentoSemData[] = origem.cronograma.map(({ tipo, rotulo, previsto }) => ({ ...previsto, tipo, rotulo, data: "" }));
  return { eventId: origem.event_id, patch, cronogramaSemData };
}
