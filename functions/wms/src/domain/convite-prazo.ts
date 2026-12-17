/**
 * O convite por link mágico vale 72 horas a partir da criação ou do reenvio
 * e uma vez só. Sem `expires_at` (convite pendente de antes desta regra) o
 * link não abre: quem administra reenvia e o novo token nasce com prazo.
 */

export const VALIDADE_DO_CONVITE_MS = 72 * 60 * 60 * 1000;

/** Um pedido de novo convite por este intervalo, no mesmo documento. */
export const INTERVALO_DO_PEDIDO_MS = 15 * 60 * 1000;

/** Novo link de acesso do mesmo convite: no máximo 1 por minuto e 5 por hora. */
export const INTERVALO_DO_LINK_MS = 60 * 1000;
export const LIMITE_DE_LINKS_POR_HORA = 5;
const HORA_MS = 60 * 60 * 1000;

export type DecisaoDoNovoLink = "enviar" | "aguarde_minuto" | "aguarde_hora";

/** Os pedidos da última hora. O mais recente dentro de 1 minuto trava; o quinto da hora também. */
export function decisaoDoNovoLink(pedidos: readonly unknown[], agora: Date): DecisaoDoNovoLink {
  const recentes = pedidos
    .map((pedido) => instanteDoConvite(pedido))
    .filter((data): data is Date => data !== null && agora.getTime() - data.getTime() < HORA_MS && data.getTime() <= agora.getTime());
  const ultimo = recentes.reduce((max, data) => Math.max(max, data.getTime()), 0);
  if (ultimo && agora.getTime() - ultimo < INTERVALO_DO_LINK_MS) return "aguarde_minuto";
  if (recentes.length >= LIMITE_DE_LINKS_POR_HORA) return "aguarde_hora";
  return "enviar";
}

export function prazoDoConvite(agora: Date): Date {
  return new Date(agora.getTime() + VALIDADE_DO_CONVITE_MS);
}

/** Timestamp do Firestore, Date, ISO ou segundos. Null quando não há prazo. */
export function instanteDoConvite(valor: unknown): Date | null {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  if (typeof valor === "string") {
    const data = new Date(valor);
    return Number.isNaN(data.getTime()) ? null : data;
  }
  if (typeof valor === "number" && Number.isFinite(valor)) return new Date(valor);
  if (valor && typeof valor === "object") {
    const registro = valor as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
    if (typeof registro.toDate === "function") {
      const data = registro.toDate();
      return data instanceof Date && !Number.isNaN(data.getTime()) ? data : null;
    }
    if (typeof registro.toMillis === "function") {
      const millis = registro.toMillis();
      return Number.isFinite(millis) ? new Date(millis) : null;
    }
    if (typeof registro.seconds === "number") return new Date(registro.seconds * 1000);
  }
  return null;
}

/** Sem prazo gravado, o link não vale. O reenvio é o que cria o prazo. */
export function conviteVencido(expiresAt: unknown, agora: Date): boolean {
  const prazo = instanteDoConvite(expiresAt);
  return !prazo || prazo.getTime() <= agora.getTime();
}

/**
 * Conta de Auth criada antes do convite e sem `reinvite_user_id` apontando
 * para ela: não entregamos o acesso a um uid que já existia.
 */
export function contaAnteriorAoConvite(creationTime: string, criadoEm: unknown): boolean {
  const criacao = Date.parse(creationTime);
  const convite = instanteDoConvite(criadoEm);
  if (!Number.isFinite(criacao) || !convite) return false;
  return criacao + 120_000 < convite.getTime();
}
