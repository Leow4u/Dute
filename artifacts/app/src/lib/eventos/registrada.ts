import { naoVoltaram, nomeComTamanho } from "@workspace/dominio";

import { formatarDia, periodoDaEdicao } from "./cronograma";
import { fotosPorMomento, textoDasFotos, textoDoFeito, tituloDoMomento } from "./ficha";
import type { EdicaoView, ItemView, MomentoPrevisto, StatusDaEdicao } from "./tipos";

export const LINHAS_A_VISTA_DO_QUE_FOI = 8;
const NUMERO = new Intl.NumberFormat("pt-BR");
const INSTANTE = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function diaEHora(iso: string | null): string | null {
  if (!iso) return null;
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? null : INSTANTE.format(data).replace(",", "");
}

export function previstoEmTexto(previsto: Pick<MomentoPrevisto, "data" | "hora" | "ate">): string {
  return [`previsto ${formatarDia(previsto.data)}`, previsto.hora, previsto.ate ? `${previsto.hora ? "às" : "até"} ${previsto.ate}` : null].filter(Boolean).join(" ");
}

export function resumoDaCapa(edicao: EdicaoView): string {
  return [edicao.label && `Edição ${edicao.label}`, periodoDaEdicao(edicao.cronograma), edicao.onde.local, edicao.pedido?.order_number ?? edicao.pedido?.request_number].filter(Boolean).join(" · ");
}

export function quantos(valor: number, um: string, muitos: string): string {
  return `${NUMERO.format(valor)} ${valor === 1 ? um : muitos}`;
}

function faltantes(item: ItemView): number {
  if (item.foi === null || item.voltou === null) return 0;
  return item.nao_voltaram ?? naoVoltaram(item.foi, item.voltou, item.avariadas ?? 0);
}

function diferencas(faltam: number, avariadas: number): string[] {
  return [faltam ? quantos(faltam, "não voltou", "não voltaram") : null, avariadas ? quantos(avariadas, "avariada", "avariadas") : null].filter((dado): dado is string => Boolean(dado));
}

export type LinhaDoQueFoi = { chave: string; nome: string; codigo: string; foi: number | null; voltou: number | null; diferenca: string | null };

export function linhasDoQueFoiEVoltou(edicao: EdicaoView): LinhaDoQueFoi[] {
  return edicao.itens.map((item) => {
    const diferenca = item.voltou === null ? [] : diferencas(faltantes(item), item.avariadas ?? 0);
    if (diferenca.length && item.observacao) diferenca.push(item.observacao);
    return {
      chave: item.sku_code,
      nome: nomeComTamanho({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size }),
      codigo: item.client_item_code ?? item.sku_code,
      foi: item.foi, voltou: item.voltou,
      diferenca: diferenca.join(" · ") || null,
    };
  });
}

export function totaisDoRetorno(edicao: EdicaoView) {
  const { itens, coleta } = edicao;
  const somaRegistrada = (campo: "foi" | "voltou") =>
    itens.length && itens.every((item) => item[campo] !== null) ? itens.reduce((soma, item) => soma + item[campo]!, 0) : null;
  return {
    itens: itens.length,
    foi: somaRegistrada("foi"), voltou: somaRegistrada("voltou"),
    naoVoltaram: itens.reduce((soma, item) => soma + faltantes(item), 0),
    avariadas: itens.reduce((soma, item) => soma + (item.avariadas ?? 0), 0),
    coleta: coleta.quantidade > 0 ? coleta : null,
  };
}

export function textoDosTotais(totais: ReturnType<typeof totaisDoRetorno>) {
  const { itens, foi, voltou, coleta, naoVoltaram, avariadas } = totais;
  const resumoDoEstoque = diferencas(naoVoltaram, avariadas).join(" · ");
  return {
    foi: foi === null ? "—" : quantos(foi, "peça", "peças"),
    voltou: voltou === null ? "—" : quantos(voltou, "peça", "peças"),
    detalheDoEnvio: [itens ? quantos(itens, "item", "itens") : null, coleta ? `${quantos(coleta.quantidade, "produto", "produtos")} do cliente` : null].filter(Boolean).join(" e "),
    detalheDoRetorno: [resumoDoEstoque, coleta?.voltou != null ? quantos(coleta.voltou, "produto", "produtos") : null].filter(Boolean).join(" · "),
    resumoDoEstoque,
  };
}

type LinhaDoQueAconteceu = { id: string; titulo: string; por: string | null; previsto: string | null; feito: string | null; dados: string[]; romaneio: boolean };

export function linhasDoQueAconteceu(edicao: EdicaoView): LinhaDoQueAconteceu[] {
  const linhas: LinhaDoQueAconteceu[] = [];
  const vazio = { por: null, previsto: null, feito: null, dados: [], romaneio: false };
  const pedido = edicao.pedido;
  const numero = pedido?.order_number ?? pedido?.request_number;
  if (edicao.enviada_em) {
    linhas.push({ ...vazio, id: "envio", titulo: pedido ? "Pedido enviado" : "Edição enviada", por: "pelo cliente", feito: diaEHora(edicao.enviada_em), dados: numero ? [numero] : [] });
  }
  if (pedido?.adotado_em != null) {
    linhas.push({ ...vazio, id: "adocao", titulo: "Pedido adotado", por: "pela Dutelog", feito: diaEHora(pedido.adotado_em), dados: numero ? [numero] : [] });
  }
  if (edicao.confirmada_em) linhas.push({ ...vazio, id: "confirmacao", titulo: "Confirmado", por: "pela Dutelog", feito: diaEHora(edicao.confirmada_em) });
  if (pedido?.separado_em) {
    const volumes = pedido.volumes_total ?? pedido.volumes.length;
    const resumo = [quantos(volumes, "volume", "volumes"), pedido.lacre ? `lacre ${pedido.lacre}` : null].filter(Boolean).join(" · ");
    linhas.push({ ...vazio, id: "separado", titulo: "Separado", por: "no armazém", feito: diaEHora(pedido.separado_em), dados: [resumo], romaneio: pedido.volumes.length > 0 });
  }
  const fotos = fotosPorMomento(edicao.fotos);
  const totais = textoDosTotais(totaisDoRetorno(edicao));
  for (const momento of edicao.cronograma) {
    const dados: string[] = [];
    if (momento.tipo === "coleta_no_cliente" && edicao.coleta.quantidade) dados.push(quantos(edicao.coleta.quantidade, "produto", "produtos"));
    if (momento.tipo === "retorno_ao_estoque" && edicao.retorno && totais.voltou !== "—") dados.push([totais.voltou, totais.resumoDoEstoque].filter(Boolean).join(" · "));
    const contagem = textoDasFotos(fotos.get(momento.id) ?? 0);
    if (contagem) dados.push(contagem);
    linhas.push({ ...vazio, id: momento.id, titulo: tituloDoMomento(momento), previsto: previstoEmTexto(momento.previsto), feito: textoDoFeito(momento.feito, false), dados });
  }
  if (edicao.status === "fechado") linhas.push({ ...vazio, id: "fechada", titulo: "Edição fechada", feito: diaEHora(edicao.fechada_em) });
  if (edicao.status === "cancelado") linhas.push({ ...vazio, id: "cancelada", titulo: "Edição cancelada", feito: diaEHora(edicao.cancelada_em), dados: edicao.cancelamento_motivo ? [edicao.cancelamento_motivo] : [] });
  return linhas;
}

const SITUACAO: Record<StatusDaEdicao, string> = {
  rascunho: "rascunho", enviado: "enviada", confirmado: "confirmada", separado: "separada", no_evento: "no evento", retornado: "retornada", fechado: "fechada", cancelado: "cancelada",
};
export function edicoesDoEvento(edicoes: readonly EdicaoView[], atualId: string) {
  return [...edicoes].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "") || (b.label ?? "").localeCompare(a.label ?? "", "pt-BR", { numeric: true }))
    .map((edicao) => ({
      id: edicao.id, esta: edicao.id === atualId,
      texto: [edicao.label, periodoDaEdicao(edicao.cronograma), edicao.onde.local, SITUACAO[edicao.status], edicao.id === atualId ? "esta" : null].filter(Boolean).join(" · "),
    }));
}

export function podeCancelarNoPortal(status: StatusDaEdicao): boolean {
  return status === "enviado";
}
