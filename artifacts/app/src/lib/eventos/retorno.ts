import { nomeComTamanho, naoVoltaram } from "@workspace/dominio";

import type { EdicaoView, ReceberRetorno } from "./tipos";

/**
 * O retorno da edição ao estoque na ficha da Armazenagem
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "O retorno ao
 * estoque"; prancha docs/mockups/EventosWmsFicha.dc.html; eventos, parte 9):
 * uma linha por item que foi, com o que voltou, as avariadas e a observação;
 * os filtros, a conta do rodapé, o que impede confirmar e o que vai a
 * receiveEventReturn. Regras puras, sem valor algum; as frases das recusas
 * são as do servidor (functions/wms/src/domain/eventos/retorno.ts).
 */

/** As linhas à vista antes do primeiro "Ver mais". */
export const LINHAS_A_VISTA_NO_RETORNO = 8;

export type LinhaDaTela = {
  sku_code: string;
  client_item_code: string | null;
  nome: string;
  foi: number;
  voltou: number | null;
  avariadas: number | null;
  observacao: string;
  /** A pessoa conferiu a linha (digitou nela, ou marcou que voltou igual). */
  tocada: boolean;
};

export type FiltroDoRetorno = "todos" | "diferenca" | "conferir";

export type TotaisDoRetorno = {
  foi: number;
  voltou: number;
  avariadas: number;
  naoVoltaram: number;
};

export type DevolucaoParaLigar = { id: string; texto: string; recebidaEm: string | null };
export const PAGINA_DE_DEVOLUCOES = 30;
export type DevolucaoLida = {
  id: string; reference: string | null; received_at: string | null; qty_total: number | null;
  status?: string | null; source?: string | null; order_id?: string | null; order_number?: string | null;
};

const DIA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" });

export function devolucoesParaLigar(recebidas: readonly DevolucaoLida[], pedido?: EdicaoView["pedido"]): DevolucaoParaLigar[] {
  const numeroDoPedido = pedido?.order_number?.toUpperCase();
  const elegiveis = recebidas.filter((d) => {
    if (d.source === "retorno_do_evento") return false;
    if (d.status ? !["received", "in_disposition", "completed"].includes(d.status) : !d.received_at) return false;
    if (d.order_id && pedido && d.order_id !== pedido.order_id) return false;
    const numeros: string[] = d.reference?.toUpperCase().match(/\bPED-\d+\b/g) ?? [];
    if (d.order_number) numeros.push(d.order_number.toUpperCase());
    return !numeroDoPedido || numeros.every((n) => n === numeroDoPedido);
  });
  return elegiveis.map((d) => {
    const data = d.received_at ? Date.parse(d.received_at) : NaN;
    const pecas = d.qty_total === null ? null : `${numero(d.qty_total)} ${d.qty_total === 1 ? "peça" : "peças"}`;
    return { id: d.id, recebidaEm: Number.isFinite(data) ? new Date(data).toISOString() : null, texto: [d.reference || d.id, Number.isFinite(data) ? DIA.format(data) : null, pecas].filter(Boolean).join(" · ") };
  });
}

export function podeSemEstoque(edicao: EdicaoView): boolean {
  return Boolean(edicao.pedido?.adotado_em && edicao.pedido.order_id);
}

const NUMERO = new Intl.NumberFormat("pt-BR");
const numero = (valor: number) => NUMERO.format(valor);

function semAcento(valor: string): string {
  return valor.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * As linhas dos itens que foram (`foi > 0`), na ordem da edição. Antes do
 * retorno, por conferir; com o retorno gravado, com o que voltou.
 */
export function linhasIniciais(edicao: Pick<EdicaoView, "itens">): LinhaDaTela[] {
  return edicao.itens
    .filter((item) => (item.foi ?? 0) > 0)
    .map((item) => ({
      sku_code: item.sku_code,
      client_item_code: item.client_item_code,
      nome: nomeComTamanho({
        nome: item.product_name,
        codigo: item.client_item_code,
        tamanho: item.size,
      }),
      foi: item.foi ?? 0,
      voltou: item.voltou,
      avariadas: item.voltou === null ? item.avariadas : (item.avariadas ?? 0),
      observacao: item.observacao ?? "",
      tocada: item.voltou !== null,
    }));
}

/**
 * Muda uma linha, que passa a conferida. O voltou digitado na linha sem
 * avariadas as põe em 0; o voltou apagado a deixa por conferir.
 */
export function mudarLinha(linhas: readonly LinhaDaTela[], skuCode: string, mudanca: Partial<Pick<LinhaDaTela, "voltou" | "avariadas" | "observacao">>): LinhaDaTela[] {
  return linhas.map((linha) => {
    if (linha.sku_code !== skuCode) return linha;
    const nova = { ...linha, ...mudanca, tocada: true };
    if (mudanca.voltou !== undefined && mudanca.voltou !== null && nova.avariadas === null) nova.avariadas = 0;
    return nova;
  });
}

/**
 * "Os outros N voltaram iguais": as não conferidas ganham o que foi, menos as
 * avariadas já digitadas nelas (sem elas, 0).
 */
export function preencherIguais(linhas: readonly LinhaDaTela[]): LinhaDaTela[] {
  return linhas.map((linha) => {
    if (!porConferir(linha)) return linha;
    const avariadas = linha.avariadas ?? 0;
    return { ...linha, voltou: Math.max(0, linha.foi - avariadas), avariadas, tocada: true };
  });
}

function porConferir(linha: LinhaDaTela): boolean {
  return !linha.tocada || linha.voltou === null;
}

/** A linha conferida em que faltou peça, ou com avariadas. */
export function comDiferenca(linha: LinhaDaTela): boolean {
  if (porConferir(linha)) return false;
  const avariadas = linha.avariadas ?? 0;
  return (linha.voltou ?? 0) + avariadas < linha.foi || avariadas > 0;
}

export function contagens(linhas: readonly LinhaDaTela[]): {
  todos: number;
  comDiferenca: number;
  porConferir: number;
} {
  return {
    todos: linhas.length,
    comDiferenca: linhas.filter(comDiferenca).length,
    porConferir: linhas.filter(porConferir).length,
  };
}

/** O filtro e a busca pelo nome ou pelos códigos, sem acento e sem caixa. */
export function filtrarLinhas(linhas: readonly LinhaDaTela[], filtro: FiltroDoRetorno, busca: string): LinhaDaTela[] {
  const termo = semAcento(busca.trim());
  return linhas.filter((linha) => {
    if (filtro === "diferenca" && !comDiferenca(linha)) return false;
    if (filtro === "conferir" && !porConferir(linha)) return false;
    if (!termo) return true;
    return [linha.nome, linha.sku_code, linha.client_item_code ?? ""].some((texto) => semAcento(texto).includes(termo));
  });
}

/**
 * A linha da coleta sob o filtro: no "Com diferença", só quando o que voltou
 * não é o que foi coletado; nos outros, sempre.
 */
export function coletaNoFiltro(filtro: FiltroDoRetorno, coleta: { quantidade: number; voltou: number | null }): boolean {
  if (filtro !== "diferenca") return true;
  return coleta.voltou !== null && coleta.voltou !== coleta.quantidade;
}

/** "Voltou e avariadas passam do que foi (1000)". */
export function problemaDaLinha(linha: LinhaDaTela): string | null {
  return (linha.voltou ?? 0) + (linha.avariadas ?? 0) > linha.foi ? `Voltou e avariadas passam do que foi (${linha.foi})` : null;
}

/** A conta das linhas: a por conferir não conta como não voltou. */
export function totaisDaTela(linhas: readonly LinhaDaTela[]): TotaisDoRetorno {
  return linhas.reduce<TotaisDoRetorno>(
    (totais, linha) => ({
      foi: totais.foi + linha.foi,
      voltou: totais.voltou + (linha.voltou ?? 0),
      avariadas: totais.avariadas + (linha.avariadas ?? 0),
      naoVoltaram: totais.naoVoltaram + (linha.voltou === null ? 0 : naoVoltaram(linha.foi, linha.voltou, linha.avariadas ?? 0)),
    }),
    { foi: 0, voltou: 0, avariadas: 0, naoVoltaram: 0 },
  );
}

/** "2.000 peças foram · 1.994 voltam ao estoque · 3 não voltaram · 3 avariadas · a devolução nasce com elas". */
export function fraseDoRodape(totais: TotaisDoRetorno, semEstoque = false): string {
  const foram = totais.foi === 1 ? "1 peça foi" : `${numero(totais.foi)} peças foram`;
  const voltam = totais.voltou === 1 ? "1 volta ao estoque" : `${numero(totais.voltou)} voltam ao estoque`;
  const naoVoltaram = totais.naoVoltaram === 1 ? "1 não voltou" : `${numero(totais.naoVoltaram)} não voltaram`;
  if (semEstoque) {
    const boas = totais.voltou === 1 ? "1 voltou" : `${numero(totais.voltou)} voltaram`;
    const avariadas = totais.avariadas === 1 ? "1 avariada" : `${numero(totais.avariadas)} avariadas`;
    return [foram, boas, naoVoltaram, avariadas, "nada entra no estoque: o retorno já foi recebido em Devoluções"].join(" · ");
  }
  const avariadas =
    totais.avariadas === 0
      ? "nenhuma avariada"
      : totais.avariadas === 1
        ? "1 avariada · a devolução nasce com ela"
        : `${numero(totais.avariadas)} avariadas · a devolução nasce com elas`;
  return [foram, voltam, naoVoltaram, avariadas].join(" · ");
}

/** Os produtos coletados que não voltaram (os distribuídos no evento); null antes do que voltou. */
export function distribuidosDaColeta(quantidade: number, voltou: number | null): number | null {
  return voltou === null ? null : Math.max(0, quantidade - voltou);
}

/**
 * O que impede confirmar, na ordem: as linhas por conferir, a linha que passa
 * do que foi (a frase do servidor) e a coleta. null quando pode.
 */
export function podeConfirmarRetorno(linhas: readonly LinhaDaTela[], coleta: { quantidade: number; voltou: number | null }, semEstoque?: { marcado: boolean; return_id: string | null }): string | null {
  const faltam = contagens(linhas).porConferir;
  if (faltam === 1) return "Confira o item por conferir, ou marque que ele voltou igual.";
  if (faltam > 1) return `Confira os ${numero(faltam)} itens por conferir, ou marque que os outros voltaram iguais.`;
  const passa = linhas.find((linha) => problemaDaLinha(linha));
  if (passa) return `${passa.nome}: voltou e avariadas passam do que foi (${passa.foi})`;
  if (coleta.quantidade > 0 && coleta.voltou === null) return "Informe o que voltou da coleta";
  if (coleta.quantidade > 0 && coleta.voltou !== null && coleta.voltou > coleta.quantidade) return `O que voltou da coleta passa do que foi coletado (${coleta.quantidade})`;
  if (semEstoque?.marcado && !semEstoque.return_id) return "Escolha a devolução registrada em Devoluções";
  return null;
}

/**
 * O que vai a receiveEventReturn, sem a chave (a da tentativa, na página) e
 * sem campo vazio: o código do cliente e a observação só preenchidos; a
 * coleta só na edição com coleta (`coletaVoltou` null sem ela).
 */
export function entradaDoRetorno(dados: {
  editionId: string;
  chegouEm: Date;
  linhas: readonly LinhaDaTela[];
  coletaVoltou: number | null;
  semEstoque?: { return_id: string };
  observacao: string;
}): Omit<ReceberRetorno, "idempotency_key"> {
  const observacao = dados.observacao.trim();
  return {
    edition_id: dados.editionId,
    ...(dados.semEstoque ? { sem_estoque: dados.semEstoque } : {}),
    chegou_em: dados.chegouEm.toISOString(),
    itens: dados.linhas.map((linha) => {
      const observacaoDaLinha = linha.observacao.trim();
      return {
        sku_code: linha.sku_code,
        ...(linha.client_item_code ? { client_item_code: linha.client_item_code } : {}),
        voltou: linha.voltou ?? 0,
        avariadas: linha.avariadas ?? 0,
        ...(observacaoDaLinha ? { observacao: observacaoDaLinha } : {}),
      };
    }),
    ...(dados.coletaVoltou !== null ? { coleta: { voltou: dados.coletaVoltou } } : {}),
    ...(observacao ? { observacao } : {}),
  };
}
