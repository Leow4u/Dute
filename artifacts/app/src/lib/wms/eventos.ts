import { httpsCallable } from "firebase/functions";

import type { ConsultaDaReserva, PreviaDaReserva } from "../eventos/reserva";
import type { AgendamentoDoEstoque } from "./agendamentos-do-estoque";

import type {
  AdotarPedido,
  AnexarDocumento,
  AnexarFoto,
  ArquivarEvento,
  CancelarEdicao,
  ConfirmarEdicao,
  CriarEdicao,
  EnviarEdicao,
  FecharEdicao,
  FecharPreco,
  PatchDaEdicao,
  ReceberRetorno,
  RegistrarMomento,
  ResultadoDaAdocao,
  ResultadoDaConfirmacao,
  ResultadoDaEquipe,
  ResultadoDaFoto,
  ResultadoDaRetirada,
  ResultadoDaRetiradaDaFoto,
  ResultadoDoAnexo,
  ResultadoDoArquivamento,
  ResultadoDoCancelamento,
  ResultadoDoEnvio,
  ResultadoDoFechamento,
  ResultadoDoPreco,
  ResultadoDoRegistro,
  ResultadoDoRetorno,
  ResultadoDoSalvar,
  RetirarFoto,
  SalvarEquipe,
  TirarDocumento,
} from "../eventos/tipos";
import { firebaseApp } from "../firebase";
import { functionsDoApp } from "../firebase-functions";

import { erroDaCallable } from "./erro-da-callable";
import { semCamposVazios } from "./separacao";

/**
 * Os Eventos do portal, do portal ao histórico
 * (docs/superpowers/specs/2026-11-26-eventos-design.md): as callables do WMS
 * (functions/wms, domain/eventos/), um wrapper por callable. A lista é
 * travada contra o index.ts em platform-lists.test.ts: cada uma existe numa
 * linha e confere a liberação. O campo sem valor não vai: o SDK do Firebase
 * troca o `undefined` por `null`, e o servidor recusa `null` no campo só
 * opcional; o `null` de propósito (o `ate` do momento, o texto apagado) vai.
 * O erro leva a frase do servidor, o código da callable e o motivo em
 * `detalhe`.
 */

export const CALLABLES_DOS_EVENTOS = [
  "saveEventEdition",
  "sendEventEdition",
  "cancelEventEdition",
  "archiveClientEvent",
  "attachEventDocument",
  "removeEventDocument",
  "attachEventPhoto",
  "removeEventPhoto",
  "confirmEventEdition",
  "previewEventReservation",
  "listScheduledStockEvents",
  "adoptOrderIntoEdition",
  "registerEventMoment",
  "saveEventEditionTeam",
  "receiveEventReturn",
  "setEventEditionPrice",
  "closeEventEdition",
] as const;
export function preverReserva(entrada: ConsultaDaReserva): Promise<PreviaDaReserva> {
  return chamarEventos("previewEventReservation", entrada);
}

export function listarAgendamentosDoEstoque(entrada: { customer_code: string; stock_id: "store" }): Promise<{ items: AgendamentoDoEstoque[] }> {
  return chamarEventos("listScheduledStockEvents", entrada);
}

export type CallableDosEventos = (typeof CALLABLES_DOS_EVENTOS)[number];

async function chamarEventos<T>(nome: CallableDosEventos, dados: object): Promise<T> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  const callable = httpsCallable<Record<string, unknown>, T>(functionsDoApp(firebaseApp), nome);
  try {
    return (await callable(semCamposVazios({ ...dados }) as Record<string, unknown>)).data;
  } catch (error) {
    throw erroDaCallable(error);
  }
}

/** Sem `id`, a edição nasce em rascunho; com `id`, o patch pelo `expected_edicao`. */
export function salvarEdicao(entrada: CriarEdicao | PatchDaEdicao): Promise<ResultadoDoSalvar> {
  return chamarEventos("saveEventEdition", entrada);
}

export function enviarEdicao(entrada: EnviarEdicao): Promise<ResultadoDoEnvio> {
  return chamarEventos("sendEventEdition", entrada);
}

/** O rascunho é excluído; a edição enviada, cancelada. */
export function cancelarEdicao(entrada: CancelarEdicao): Promise<ResultadoDoCancelamento> {
  return chamarEventos("cancelEventEdition", entrada);
}

export function arquivarEvento(entrada: ArquivarEvento): Promise<ResultadoDoArquivamento> {
  return chamarEventos("archiveClientEvent", entrada);
}

/** O arquivo que já subiu ao Storage entra na edição (o cliente, o an_; a Dutelog, o dc_). */
export function anexarDocumento(entrada: AnexarDocumento): Promise<ResultadoDoAnexo> {
  return chamarEventos("attachEventDocument", entrada);
}

/** Tira o documento da edição; o arquivo fica no bucket. */
export function tirarDocumento(entrada: TirarDocumento): Promise<ResultadoDaRetirada> {
  return chamarEventos("removeEventDocument", entrada);
}

/** A foto que já subiu entra na edição, no momento dela. */
export function anexarFoto(entrada: AnexarFoto): Promise<ResultadoDaFoto> {
  return chamarEventos("attachEventPhoto", entrada);
}

/** A coordenação retira a foto anexada por engano; o arquivo fica no bucket. */
export function retirarFoto(entrada: RetirarFoto): Promise<ResultadoDaRetiradaDaFoto> {
  return chamarEventos("removeEventPhoto", entrada);
}

/**
 * A coordenação confirma a edição enviada, com o separar até; o `null` vai de propósito e pede o padrão. O preço
 * (parte 10) vai só de quem escreve valores, com a proposta que já subiu para valores/.
 */
export function confirmarEdicao(entrada: ConfirmarEdicao): Promise<ResultadoDaConfirmacao> {
  return chamarEventos("confirmEventEdition", entrada);
}

export function adotarPedido(entrada: AdotarPedido): Promise<ResultadoDaAdocao> {
  return chamarEventos("adoptOrderIntoEdition", entrada);
}

/** O início, o fim ou a observação do momento, a correção (com a versão) ou a entrega do pedido pela ficha. */
export function registrarMomento(entrada: RegistrarMomento): Promise<ResultadoDoRegistro> {
  return chamarEventos("registerEventMoment", entrada);
}

/** A equipe, o veículo e as observações da Dutelog; o `null` da equipe vai de propósito. */
export function salvarEquipe(entrada: SalvarEquipe): Promise<ResultadoDaEquipe> {
  return chamarEventos("saveEventEditionTeam", entrada);
}

/** O retorno da edição no evento ao estoque; a coleta só vai na edição com coleta. */
export function receberRetorno(entrada: ReceberRetorno): Promise<ResultadoDoRetorno> {
  return chamarEventos("receiveEventReturn", entrada);
}

/** O preço fechado da edição, de confirmado a retornado (o "Fechar preço" e o "Alterar" da ficha); a proposta que já subiu para valores/. */
export function fecharPreco(entrada: FecharPreco): Promise<ResultadoDoPreco> {
  return chamarEventos("setEventEditionPrice", entrada);
}

/** A coordenação fecha a edição retornada. */
export function fecharEdicao(entrada: FecharEdicao): Promise<ResultadoDoFechamento> {
  return chamarEventos("closeEventEdition", entrada);
}
