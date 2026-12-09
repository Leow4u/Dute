import { MODELO_DE_AVISO_ROTULO, MODELOS_DE_AVISO, type ModeloDeAviso } from "@workspace/dominio";

import { operacaoLiberada } from "../liberacao";
import { rotaDisponivelNaArmazenagem } from "../somente-armazenagem";

/**
 * O sino do portal (docs/plataforma/fase-4-financeiro.md, parte 4.6c;
 * docs/mockups/Portal.dc.html): os últimos avisos do cliente
 * (`client_notifications`, gravados pela rotina dos avisos da Operação) e
 * até quando este login os viu (`client_notification_reads/{uid}`). Abrir o
 * sino marca tudo como visto (`markNotificationsRead`).
 */

export const AVISOS_NO_SINO = 20;
export const MODELOS_GERAIS = ["os_agendada", "os_iniciada", "os_concluida", "nf_emitida", "pedido_do_portal"] as const;

/** A rotina e a marcação de leitura continuam ativas quando a interface da Operação está pausada. */
export function sinoDisponivelNoPortal(papel: string | null | undefined, projectId: string | null | undefined): boolean {
  return papel === "cliente" && operacaoLiberada(projectId);
}

export type AvisoDoPortal = {
  id: string;
  stockId?: string;
  modelo: ModeloDeAviso;
  titulo: string;
  texto: string;
  /** A tela do portal que o aviso abre; nunca fora do portal. */
  link: string;
  criadoEm: Date | null;
};

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

/** O instante de um Timestamp do Firestore (ou de um texto ISO), ou null. */
export function instanteDe(valor: unknown): Date | null {
  if (valor && typeof (valor as { toDate?: unknown }).toDate === "function") {
    const data = (valor as { toDate: () => Date }).toDate();
    return Number.isNaN(data.getTime()) ? null : data;
  }
  if (typeof valor === "string" && !Number.isNaN(Date.parse(valor))) return new Date(valor);
  return null;
}

export function avisoDoPortal(id: string, dados: Record<string, unknown>, somenteArmazenagem = false): AvisoDoPortal | null {
  const modelo = texto(dados.modelo) as ModeloDeAviso;
  const link = texto(dados.link);
  if (!(MODELOS_DE_AVISO as readonly string[]).includes(modelo)) return null;
  // Avisos antigos podem trazer a chave do modelo, o tipo do evento ou o ID no lugar da mensagem.
  const codigos = [id, modelo, dados.evento_tipo, dados.evento_id, dados.entidade];
  const mensagem = (valor: unknown) => {
    const frase = texto(valor);
    return codigos.includes(frase) || /^[a-z][a-z0-9]*(?:[_.:][a-z0-9-]+)+$/i.test(frase) ? "" : frase;
  };
  const titulo = mensagem(dados.titulo) || MODELO_DE_AVISO_ROTULO[modelo];
  // As mensagens antigas de estoque terminam com a lista de SKUs após o separador.
  const resumo = mensagem(dados.texto);
  const ehEstoque = modelo === "estoque_disponivel" || modelo === "estoque_parado";
  const detalhe = mensagem(dados.texto_portal) || (ehEstoque ? resumo.split(" · ")[0] : resumo);
  const linkDoPortal = /^\/portal(\/|\?|$)/.test(link) ? link : "/portal";
  if (somenteArmazenagem) {
    // Faturas seguem no portal da armazenagem; OS e solicitações de serviço estão pausadas.
    if (!["estoque_parado", "estoque_disponivel", "nf_emitida"].includes(modelo)) return null;
    const caminho = new URL(linkDoPortal, "https://portal.invalid").pathname;
    if (!rotaDisponivelNaArmazenagem(caminho, true)) return null;
  }
  return {
    id,
    ...(texto(dados.stock_id) ? { stockId: texto(dados.stock_id) } : {}),
    modelo,
    titulo,
    texto: detalhe === titulo ? "" : detalhe,
    link: linkDoPortal,
    criadoEm: instanteDe(dados.created_at) ?? instanteDe(dados.ocorrido_em),
  };
}

/** Até quando o login viu os avisos, ou null quando nunca abriu o sino. */
export function vistosAteDoDocumento(dados: Record<string, unknown> | null | undefined): Date | null {
  return instanteDe(dados?.lidos_ate);
}

/** O aviso chegou depois da última vez que o login abriu o sino. */
export function avisoNovo(aviso: Pick<AvisoDoPortal, "criadoEm">, vistosAte: Date | null): boolean {
  if (!vistosAte) return true;
  return Boolean(aviso.criadoEm && aviso.criadoEm.getTime() > vistosAte.getTime());
}

export function avisosNovos(avisos: readonly AvisoDoPortal[], vistosAte: Date | null): number {
  return avisos.filter((aviso) => avisoNovo(aviso, vistosAte)).length;
}

/** "Avisos", "Avisos: 1 novo", "Avisos: 3 novos". */
export function rotuloDoSino(novos: number): string {
  if (novos <= 0) return "Avisos";
  return `Avisos: ${novos} ${novos === 1 ? "novo" : "novos"}`;
}

const DIA = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
const HORA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false });

/** "agora", "há 12 min", "hoje 14:05", "ontem 09:10", "22/10 09:10" ou "22/10/2025". */
export function quandoDoAviso(criadoEm: Date | null, agora: Date): string {
  if (!criadoEm) return "";
  const minutos = Math.floor((agora.getTime() - criadoEm.getTime()) / 60_000);
  if (minutos < 1) return "agora";
  if (minutos < 60) return `há ${minutos} min`;
  const dia = DIA.format(criadoEm);
  const hoje = DIA.format(agora);
  const ontem = DIA.format(new Date(agora.getTime() - 86_400_000));
  const hora = HORA.format(criadoEm);
  const [ano, mes, dd] = dia.split("-");
  if (dia === hoje) return `hoje ${hora}`;
  if (dia === ontem) return `ontem ${hora}`;
  if (ano !== hoje.slice(0, 4)) return `${dd}/${mes}/${ano}`;
  return `${dd}/${mes} ${hora}`;
}
