import { LIMITES, TIPOS_DE_MOMENTO, type TipoDeMomento } from "@workspace/dominio";

import { rotuloCurtoDoMomento } from "./rotulos";
import type { MomentoPrevisto, MomentoView } from "./tipos";

/**
 * O cronograma na tela do portal (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "O cronograma"): as linhas do formulário, o que delas vai ao patch, o
 * período e a linha do cartão da lista. As datas são texto (AAAA-MM-DD); os
 * instantes do feito saem na hora de São Paulo.
 */

/**
 * Uma linha do formulário: o `id` do momento gravado (null na que ainda não
 * foi gravada), os campos como a pessoa os vê ("" no vazio) e o `local`, sem
 * coluna aqui, que só guarda o previsto que a ficha da Armazenagem edita.
 */
export type LinhaDoCronograma = {
  /** Identidade na tela, inclusive antes da primeira gravação. */
  chave: string;
  id: string | null;
  tipo: TipoDeMomento;
  /** Só no outro. */
  rotulo: string;
  data: string;
  hora: string;
  ate: string;
  local: string;
  observacao: string;
};

const TIPOS_DO_CARTAO: readonly TipoDeMomento[] = ["montagem", "evento", "desmontagem", "outro"];
const TIPOS_DO_PERIODO: readonly TipoDeMomento[] = ["entrega_no_local", ...TIPOS_DO_CARTAO];

const DIA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function novaLinhaDoCronograma(tipo: TipoDeMomento): LinhaDoCronograma {
  return { chave: crypto.randomUUID(), id: null, tipo, rotulo: "", data: "", hora: "", ate: "", local: "", observacao: "" };
}

type MomentoDoFormulario = Pick<MomentoView, "tipo" | "rotulo" | "previsto"> & { id?: string };

function linhaDoMomento(momento: MomentoDoFormulario): LinhaDoCronograma {
  return {
    chave: momento.id || crypto.randomUUID(),
    id: momento.id || null,
    tipo: momento.tipo,
    rotulo: momento.rotulo ?? "",
    data: momento.previsto.data ?? "",
    hora: momento.previsto.hora ?? "",
    ate: momento.previsto.ate ?? "",
    local: momento.previsto.local ?? "",
    observacao: momento.previsto.observacao ?? "",
  };
}

/** Cada edição mantém somente as etapas escolhidas, na ordem em que foram salvas. */
export function linhasDoFormulario(cronograma: readonly MomentoDoFormulario[]): LinhaDoCronograma[] {
  return cronograma.map(linhaDoMomento);
}

export function tiposDisponiveis(linhas: readonly LinhaDoCronograma[]): TipoDeMomento[] {
  if (linhas.length >= LIMITES.momentos) return [];
  return TIPOS_DE_MOMENTO.filter((tipo) => tipo === "outro"
    ? linhas.filter((linha) => linha.tipo === "outro").length < LIMITES.outros
    : !linhas.some((linha) => linha.tipo === tipo));
}

/**
 * O cronograma do patch: a linha sem data não vai; toda linha com data vai,
 * com a hora vazia em null em qualquer tipo (decisão 12: a da entrega no
 * local só é exigida no envio). O `id` vai só na linha que o tem: o servidor
 * funde por ele e o momento gravado mantém o id e o feito. O vazio vira null;
 * o rótulo, só no outro.
 */
export function cronogramaDasLinhas(linhas: readonly LinhaDoCronograma[]): MomentoPrevisto[] {
  return linhas
    .filter((linha) => linha.data.trim() !== "")
    .map((linha) => ({
      ...(linha.id ? { id: linha.id } : {}),
      tipo: linha.tipo,
      ...(linha.tipo === "outro" ? { rotulo: linha.rotulo.trim() || null } : {}),
      data: linha.data.trim(),
      hora: linha.hora.trim() || null,
      ate: linha.ate.trim() || null,
      local: linha.local.trim() || null,
      observacao: linha.observacao.trim() || null,
    }));
}

/** A chave local acompanha a etapa enquanto o servidor atribui o id. Os tipos
 * operacionais são únicos, e as etapas livres mantêm sua ordem relativa
 * também nas versões que agrupavam a resposta por tipo. */
export function comIdsGravados(
  atuais: readonly LinhaDoCronograma[],
  enviadas: readonly LinhaDoCronograma[],
  gravado: readonly MomentoView[],
): LinhaDoCronograma[] {
  const ids = new Map<string, string | null>();
  const outros = gravado.filter((momento) => momento.tipo === "outro");
  let indiceOutro = 0;
  for (const linha of enviadas) {
    if (!linha.data.trim()) {
      ids.set(linha.chave, null);
      continue;
    }
    const momento = linha.tipo === "outro" ? outros[indiceOutro++] : gravado.find((m) => m.tipo === linha.tipo);
    if (momento?.id) ids.set(linha.chave, momento.id);
  }
  return atuais.map((linha) => {
    const id = ids.get(linha.chave);
    return id !== undefined && id !== linha.id ? { ...linha, id } : linha;
  });
}

/** "28/01". */
export function formatarDia(data: string): string {
  const partes = DIA.exec(data);
  return partes ? `${partes[3]}/${partes[2]}` : data;
}

const INSTANTE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "24/11 09:40", na hora de São Paulo. */
export function formatarInstante(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  const parte = (tipo: string) => INSTANTE.formatToParts(data).find((item) => item.type === tipo)?.value ?? "";
  return `${parte("day")}/${parte("month")} ${parte("hour")}:${parte("minute")}`;
}

function diasDoPeriodo(cronograma: readonly MomentoView[]): string[] {
  return cronograma
    .filter((momento) => TIPOS_DO_PERIODO.includes(momento.tipo) && DIA.test(momento.previsto.data))
    .map((momento) => momento.previsto.data)
    .sort();
}

/** O primeiro e o último dia do período (AAAA-MM-DD), para ordenar a lista; null sem nenhum. */
export function limitesDoPeriodo(cronograma: readonly MomentoView[]): { primeiro: string; ultimo: string } | null {
  const dias = diasDoPeriodo(cronograma);
  return dias.length ? { primeiro: dias[0], ultimo: dias[dias.length - 1] } : null;
}

function diaSeguinte(dia: string, outro: string): boolean {
  const emMs = (texto: string) => {
    const [, ano, mes, dd] = DIA.exec(texto)!;
    return Date.UTC(Number(ano), Number(mes) - 1, Number(dd));
  };
  return emMs(outro) - emMs(dia) === 24 * 60 * 60 * 1000;
}

/**
 * Do menor ao maior dia das etapas do evento: "03/09/2026",
 * "28 e 29/01/2027", "14 a 16/05/2026",
 * "30/01 a 02/02/2027"; null sem nenhum deles.
 */
export function periodoDaEdicao(cronograma: readonly MomentoView[]): string | null {
  const dias = diasDoPeriodo(cronograma);
  if (!dias.length) return null;
  const primeiro = dias[0];
  const ultimo = dias[dias.length - 1];
  const [, ano1, mes1, dia1] = DIA.exec(primeiro)!;
  const [, ano2, mes2, dia2] = DIA.exec(ultimo)!;
  if (primeiro === ultimo) return `${dia1}/${mes1}/${ano1}`;
  const liga = diaSeguinte(primeiro, ultimo) ? "e" : "a";
  if (ano1 !== ano2) return `${dia1}/${mes1}/${ano1} ${liga} ${dia2}/${mes2}/${ano2}`;
  if (mes1 !== mes2) return `${dia1}/${mes1} ${liga} ${dia2}/${mes2}/${ano2}`;
  return `${dia1} ${liga} ${dia2}/${mes2}/${ano2}`;
}

/** O último dia do período em diante de hoje é a próxima edição; antes, a última. */
export function rotuloDoPeriodo(cronograma: readonly MomentoView[], hoje: string): "Próxima edição" | "Última edição" | null {
  const dias = diasDoPeriodo(cronograma);
  if (!dias.length) return null;
  return dias[dias.length - 1] >= hoje ? "Próxima edição" : "Última edição";
}

function trechoDoMomento(momento: MomentoView): string {
  const rotulo = rotuloCurtoDoMomento(momento);
  const fim = momento.feito?.fim ? formatarInstante(momento.feito.fim) : "";
  if (fim) return momento.tipo === "evento" || momento.tipo === "outro" ? `${rotulo} terminou ${fim}` : `${rotulo} feita ${fim}`;
  const inicio = momento.feito?.inicio ? formatarInstante(momento.feito.inicio) : "";
  if (inicio) return `${rotulo} começou ${inicio}`;
  const dia = formatarDia(momento.previsto.data);
  const hora = momento.previsto.hora;
  const ate = momento.tipo === "evento" || momento.tipo === "outro" ? momento.previsto.ate : null;
  if (hora && ate) return `${rotulo} ${dia} ${hora} às ${ate}`;
  if (hora) return `${rotulo} ${dia} ${hora}`;
  if (ate) return `${rotulo} ${dia} até ${ate}`;
  return `${rotulo} ${dia}`;
}

/**
 * As etapas no local e as personalizadas, na ordem da edição. Quando há um
 * registro, ele substitui o previsto no resumo do cartão.
 */
export function linhaDoCronograma(cronograma: readonly MomentoView[]): string | null {
  const trechos = cronograma
    .filter((momento) => TIPOS_DO_CARTAO.includes(momento.tipo) && DIA.test(momento.previsto.data))
    .map(trechoDoMomento);
  return trechos.length ? trechos.join(" · ") : null;
}
