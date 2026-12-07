import { collection, limit, orderBy, query, where, type DocumentData, type Firestore, type Query } from "firebase/firestore";
import { ROTULO_DO_STATUS, separarAteDoCronograma, type StatusDaEdicao, type TipoDeMomento } from "@workspace/dominio";

// Sem rede, o getDocs direto responde com o cache, vazio na primeira visita, e o Início diria que não há evento para
// confirmar. Pelo lib/cloud-api.ts, a leitura que só achou o cache é a falta de conexão (carregamento v2, parte 13i).
import { lerDocsDoServidor } from "../cloud-api";
import { firestore } from "../firebase";
import { formatarDia, formatarInstante, periodoDaEdicao } from "./cronograma";
import { hrefDaFicha, oQueFalta, precoFormatado } from "./ficha";
import { resumoDosItens } from "./itens";
import { EDICOES_COLLECTION, edicaoDaLeitura } from "./leitura";
import { semAcento } from "./lista";
import { rotuloCurtoDoMomento } from "./rotulos";
import type { EdicaoView, MomentoView, PrecoView } from "./tipos";

/**
 * A agenda dos eventos da Armazenagem (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Armazenagem"; prancha docs/mockups/EventosWmsLista.dc.html):
 * as edições de todos os clientes, como Pedidos, lidas ao vivo por status,
 * um grupo por leitura. "Para confirmar" sempre; pelo filtro, Próximos (as
 * confirmadas e as separadas, pelo "separar até", e os rascunhos dos
 * clientes, só para ler), Em andamento, Para fechar ou Fechados. Aqui ficam
 * as consultas e a linha de cada edição, puras; a coordenação (owner, admin
 * e interno) confirma, e o wms vê a fila sem a ação.
 */

export const GRUPOS_DA_AGENDA = ["para_confirmar", "proximos", "rascunhos", "em_andamento", "para_fechar", "fechados"] as const;
export type GrupoDaAgenda = (typeof GRUPOS_DA_AGENDA)[number];

/** O filtro da agenda, na ordem do "Situação" da prancha. */
export const FILTROS_DA_AGENDA = ["proximos", "em_andamento", "para_fechar", "fechados"] as const;
export type FiltroDaAgenda = (typeof FILTROS_DA_AGENDA)[number];

/** Os grupos que cada filtro mostra abaixo de "Para confirmar": Próximos junta as confirmadas e os rascunhos. */
export const GRUPOS_DO_FILTRO: Record<FiltroDaAgenda, readonly GrupoDaAgenda[]> = {
  proximos: ["proximos", "rascunhos"],
  em_andamento: ["em_andamento"],
  para_fechar: ["para_fechar"],
  fechados: ["fechados"],
};

/** Os fechados à vista: os 50 mudados por último. */
const FECHADOS_A_VISTA = 50;

/**
 * A leitura de cada grupo, de todos os clientes (a regra abre a edição a quem
 * lê a operação). Os índices compostos são os da parte 1: `status` com
 * `separar_ate` e `status` com `updated_at` desc.
 */
export function consultaDaAgenda(db: Firestore, grupo: GrupoDaAgenda): Query<DocumentData> {
  const edicoes = collection(db, EDICOES_COLLECTION);
  switch (grupo) {
    case "para_confirmar":
      return query(edicoes, where("status", "==", "enviado"), orderBy("updated_at", "desc"));
    case "proximos":
      return query(edicoes, where("status", "in", ["confirmado", "separado"]), orderBy("separar_ate", "asc"));
    case "rascunhos":
      return query(edicoes, where("status", "==", "rascunho"), orderBy("updated_at", "desc"));
    case "em_andamento":
      return query(edicoes, where("status", "==", "no_evento"), orderBy("updated_at", "desc"));
    case "para_fechar":
      return query(edicoes, where("status", "==", "retornado"), orderBy("updated_at", "desc"));
    case "fechados":
      return query(edicoes, where("status", "in", ["fechado", "cancelado"]), orderBy("updated_at", "desc"), limit(FECHADOS_A_VISTA));
  }
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const DIA_DA_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
const NUMERO = new Intl.NumberFormat("pt-BR");

function plural(quantos: number, um: string, muitos: string): string {
  return `${NUMERO.format(quantos)} ${quantos === 1 ? um : muitos}`;
}

/** O momento do tipo com o dia previsto. */
function momentoDoTipo(view: EdicaoView, tipo: TipoDeMomento): MomentoView | undefined {
  return view.cronograma.find((momento) => momento.tipo === tipo && DIA.test(momento.previsto.data));
}

/** O começo registrado do momento do tipo; null sem ele. */
function comecoDoMomento(view: EdicaoView, tipo: TipoDeMomento): string | null {
  const inicio = view.cronograma.find((momento) => momento.tipo === tipo)?.feito?.inicio;
  return inicio ? formatarInstante(inicio) || null : null;
}

/** "Montagem 28/01 10:00"; sem a hora prevista, só o dia (a hora só é exigida na entrega no local). */
function previstoDoMomento(momento: MomentoView): string {
  const dia = `${rotuloCurtoDoMomento(momento)} ${formatarDia(momento.previsto.data)}`;
  return momento.previsto.hora ? `${dia} ${momento.previsto.hora}` : dia;
}

/**
 * Os momentos da linha: a montagem e a desmontagem previstas que houver
 * ("Montagem 28/01 10:00 · Desmontagem 29/01 20:00") ou, sem as duas, o
 * evento ("Evento 28/01 10:00"), junto às etapas personalizadas da edição.
 * No evento, quando começou ("Evento começou
 * 25/11 08:00") ou, antes do registro do começo, quando o pedido chegou ao
 * local ("Entregue no local 24/11 07:10"); retornada, quando voltou
 * ("Retornou 19/11 10:20").
 */
export function momentosDaLinha(view: EdicaoView): string {
  if (view.status === "no_evento") {
    const evento = comecoDoMomento(view, "evento");
    if (evento) return `Evento começou ${evento}`;
    const entrega = comecoDoMomento(view, "entrega_no_local");
    if (entrega) return `Entregue no local ${entrega}`;
  }
  if (view.status === "retornado" && view.retorno?.chegou_em) {
    const chegou = formatarInstante(view.retorno.chegou_em);
    if (chegou) return `Retornou ${chegou}`;
  }
  const previstos = view.cronograma.filter((momento) => DIA.test(momento.previsto.data));
  const montagemOuDesmontagem = (momento: MomentoView) => momento.tipo === "montagem" || momento.tipo === "desmontagem";
  const temMontagemOuDesmontagem = previstos.some(montagemOuDesmontagem);
  return previstos
    .filter((momento) => momento.tipo === "outro" || montagemOuDesmontagem(momento) || (!temMontagemOuDesmontagem && momento.tipo === "evento"))
    .map(previstoDoMomento)
    .join(" · ");
}

/** "coleta no cliente 2.190"; com a inicial maiúscula quando abre a linha. Null sem coleta. */
function coletaDaLinha(view: EdicaoView, abre: boolean): string | null {
  if (view.coleta.quantidade <= 0) return null;
  return `${abre ? "Coleta" : "coleta"} no cliente ${NUMERO.format(view.coleta.quantidade)}`;
}

/**
 * O resumo da linha: "PED-0007 · 100 itens · 2.000 peças · coleta no cliente
 * 2.190" (o número do pedido ou, antes da aprovação, o da solicitação). O
 * rascunho: "Edição 2027 · 18 itens · ainda sem envio"; no evento, "9 itens ·
 * 22 peças · 4 fotos"; retornada, "7 itens · voltaram 7" (com uma peça,
 * "voltou 1").
 */
export function resumoDaLinha(view: EdicaoView, preco?: PrecoView | null): string {
  const valor = ["confirmado", "separado", "retornado"].includes(view.status) ? precoFormatado(preco) : null;
  const itens = view.itens.length ? resumoDosItens(view.itens) : null;
  if (view.status === "rascunho") {
    return [view.label ? `Edição ${view.label}` : null, view.itens.length ? plural(view.itens.length, "item", "itens") : null, "ainda sem envio"]
      .filter(Boolean)
      .join(" · ");
  }
  if (view.status === "no_evento") {
    const partes = [itens ?? coletaDaLinha(view, true), view.fotos.length ? plural(view.fotos.length, "foto", "fotos") : null];
    return partes.filter(Boolean).join(" · ");
  }
  if (view.status === "retornado" && view.itens.length) {
    const voltaram = view.itens.reduce((soma, item) => soma + (item.voltou ?? 0), 0);
    return [plural(view.itens.length, "item", "itens"), `${voltaram === 1 ? "voltou" : "voltaram"} ${NUMERO.format(voltaram)}`, valor].filter(Boolean).join(" · ");
  }
  const numero = view.pedido?.order_number ?? view.pedido?.request_number;
  const partes = [numero ?? (view.status === "enviado" && !view.pedido ? "sem pedido" : null), itens].filter((parte): parte is string => Boolean(parte));
  const coleta = coletaDaLinha(view, partes.length === 0);
  return [...partes, coleta, valor].filter(Boolean).join(" · ");
}

/** "Ter 26/01": o dia da semana sem o ponto, na inicial maiúscula, contado no calendário (UTC, sem o fuso). */
export function diaCurto(data: string): string {
  if (!DIA.test(data)) return data;
  return `${DIA_DA_SEMANA[new Date(`${data}T12:00:00Z`).getUTCDay()]} ${formatarDia(data)}`;
}

/** O "separar até" que a confirmação propõe: a véspera da entrega no local; sem ela, a do evento (o mesmo dia do servidor). */
function separarAteProposto(view: EdicaoView): string | null {
  return separarAteDoCronograma(
    view.cronograma.map((momento) => ({ tipo: momento.tipo, rotulo: momento.rotulo, data: momento.previsto.data, hora: momento.previsto.hora })),
  );
}

/**
 * O prazo da linha, o que a Armazenagem faz antes: na enviada, o "separar
 * até" que a confirmação propõe; na confirmada e na separada, o gravado
 * ("Separar até Ter 26/01"); no evento, a desmontagem ("Desmontagem hoje
 * 18:00", "Desmontagem 29/01 20:00"; sem a hora prevista, só o dia). `hoje`
 * em AAAA-MM-DD (o `hojeIso()` da tela). Na retornada, a linha mostra os
 * registros que faltam para o fechamento.
 */
export function prazoDaLinha(view: EdicaoView, hoje: string, preco?: PrecoView | null): string | null {
  if (view.status === "retornado") return oQueFalta(view, preco);
  if (view.status === "enviado") {
    const proposto = separarAteProposto(view);
    return proposto ? `Separar até ${diaCurto(proposto)}` : null;
  }
  if (view.status === "confirmado" || view.status === "separado") {
    return view.separar_ate ? `Separar até ${diaCurto(view.separar_ate)}` : null;
  }
  if (view.status === "no_evento") {
    const desmontagem = momentoDoTipo(view, "desmontagem");
    if (!desmontagem) return null;
    const dia = `Desmontagem ${desmontagem.previsto.data === hoje ? "hoje" : formatarDia(desmontagem.previsto.data)}`;
    return desmontagem.previsto.hora ? `${dia} ${desmontagem.previsto.hora}` : dia;
  }
  return null;
}

/** Quem confirma a edição (requireOperationsCoordinator, a coordenação). */
export const CONFIRMA_EDICAO_ROLES = ["owner", "admin", "interno"] as const;

export function podeConfirmar(role: string | null | undefined): boolean {
  return (CONFIRMA_EDICAO_ROLES as readonly string[]).includes(String(role ?? ""));
}

/** Quem opera o armazém (o Registrar da ficha); o suporte só lê. */
const OPERA_O_ARMAZEM = ["owner", "admin", "interno", "wms"];

/**
 * O rótulo do link da linha para a ficha (prancha EventosWmsLista.dc.html):
 * "Registrar" no evento para quem opera, "Fechar edição" na retornada para a
 * coordenação (o botão entra na ficha na parte 10) e "Abrir" no resto. Pelo
 * status da linha: cada status cai num grupo só.
 */
export function rotuloDaFichaNaAgenda(status: StatusDaEdicao, papel: string | null | undefined): string {
  if (status === "no_evento" && OPERA_O_ARMAZEM.includes(String(papel ?? ""))) return "Registrar";
  if (status === "retornado" && podeConfirmar(papel)) return "Fechar edição";
  return "Abrir";
}

export type LinhaDaAgenda = {
  id: string;
  evento: string;
  /** O label da edição ("2027"): a linha não o mostra, como a prancha; o diálogo da adoção (parte 13) o lê. */
  label: string | null;
  /** O nome do cadastro, ou o código do cliente. */
  cliente: string;
  codigoDoCliente: string;
  local: string | null;
  /** O período ("28 e 29/01/2027"); "" sem nenhum dia. */
  datas: string;
  momentos: string;
  status: StatusDaEdicao;
  selo: string;
  resumo: string;
  prazo: string | null;
  /** A solicitação, raiz do pedido da edição. */
  pedidoId: string | null;
  /** A ficha da edição (parte 8): o "Ver pedido" fica nela. */
  href: string;
  /** O `edicao` lido, o `expected_edicao` da confirmação. */
  expectedEdicao: number;
  /** O "separar até" que o diálogo propõe. */
  separarAtePadrao: string | null;
};

export function linhaDaAgenda(view: EdicaoView, nomeDoCliente: string, hoje: string, preco?: PrecoView | null): LinhaDaAgenda {
  return {
    id: view.id,
    evento: view.event_name,
    label: view.label,
    cliente: nomeDoCliente.trim() || view.customer_code,
    codigoDoCliente: view.customer_code,
    local: view.onde.local,
    datas: periodoDaEdicao(view.cronograma) ?? "",
    momentos: momentosDaLinha(view),
    status: view.status,
    selo: view.status === "rascunho" ? "Rascunho do cliente" : ROTULO_DO_STATUS[view.status],
    resumo: resumoDaLinha(view, preco),
    prazo: prazoDaLinha(view, hoje, preco),
    pedidoId: view.pedido?.request_id ?? null,
    href: hrefDaFicha(view.id),
    expectedEdicao: view.edicao,
    separarAtePadrao: separarAteProposto(view),
  };
}

/** A busca da agenda: o evento, o cliente ou o local que contém o texto, sem acento. */
export function filtrarLinhas(linhas: readonly LinhaDaAgenda[], busca: string): LinhaDaAgenda[] {
  const procura = semAcento(busca.trim());
  if (!procura) return [...linhas];
  return linhas.filter((linha) => [linha.evento, linha.cliente, linha.local ?? ""].some((texto) => semAcento(texto).includes(procura)));
}

/** A edição enviada no Início ("Evento para confirmar"); as partes 9 e 10 leem os status delas na mesma forma. */
export type HomeEventEdition = { id: string; event_name: string; label: string | null; customer_code: string; status: StatusDaEdicao };

/** As edições de um filtro da agenda, na forma do Início: a que não se lê sai. */
async function edicoesDoInicio(filtro: Parameters<typeof consultaDaAgenda>[1]): Promise<HomeEventEdition[]> {
  if (!firestore) throw new Error("Firebase não configurado.");
  const lidas = await lerDocsDoServidor(consultaDaAgenda(firestore, filtro));
  return lidas.docs
    .map((row) => edicaoDaLeitura(row.id, row.data()))
    .filter((view): view is EdicaoView => view !== null)
    .map((view) => ({ id: view.id, event_name: view.event_name, label: view.label, customer_code: view.customer_code, status: view.status }));
}

/** As edições enviadas, de todos os clientes, para o "Precisa de você" do Início da Armazenagem. */
export function edicoesEnviadas(): Promise<HomeEventEdition[]> {
  return edicoesDoInicio("para_confirmar");
}

/**
 * As edições no evento, de todos os clientes, para o "Retorno do evento para
 * registrar" do Início (eventos, parte 9): o "Em andamento" da agenda, uma
 * igualdade só no status, com o índice da parte 1.
 */
export function edicoesNoEvento(): Promise<HomeEventEdition[]> {
  return edicoesDoInicio("em_andamento");
}

export function edicoesRetornadas(): Promise<HomeEventEdition[]> {
  return edicoesDoInicio("para_fechar");
}
