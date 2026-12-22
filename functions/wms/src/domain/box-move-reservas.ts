/**
 * Reserva no mover de caixa (Opção A, Leonardo): a caixa com item reservado
 * na origem só muda de prateleira enquanto nenhum pedido afetado começou a
 * separação. A reserva é por item e prateleira, não por caixa: migra só o
 * excesso que a origem não cobre depois de a caixa sair, para nunca deixar
 * qty_reserved > qty_on_hand.
 *
 * Separação ainda não iniciada, sem brecha:
 * - reserva "picked": a separação já concluiu;
 * - pick_task diferente de "planned" (in_progress, completed, cancelled);
 * - linha com separated_at (a primeira linha já põe a tarefa em in_progress);
 * - pedido (order_id) sem tarefa planned;
 * - solicitação que não está mais "open" e ainda não tem pedido;
 * - reserva sem solicitação e sem pedido: não dá para provar que a
 *   separação não começou.
 * Pedido de evento só ganha reserva física quando a separação começa
 * (startScheduledPick, planned → in_progress): reserva física de evento
 * cai no bloqueio da tarefa.
 */

export type EstadoDaSeparacao = {
  reservationStatus: string;
  pickTaskStatus?: string | null;
  linhaSeparada?: boolean;
  requestStatus?: string | null;
  temOrderId: boolean;
};

export type ReservaParaFatiar = {
  id: string;
  qty: number;
};

export type FatiaDaReserva = {
  id: string;
  qty: number;
  fica: number;
  vai: number;
};

function texto(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return value == null ? "" : String(value).trim();
}

function numero(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** A quantidade da reserva, nos campos que o pedido e a aprovação gravam. */
export function quantidadeDaReserva(data: Record<string, unknown>): number {
  const reserved = numero(data.reserved_qty);
  if (reserved > 0) return reserved;
  const allocated = numero(data.allocated_qty);
  if (allocated > 0) return allocated;
  const requested = numero(data.requested_qty);
  if (requested > 0) return requested;
  return Math.max(0, numero(data.quantity));
}

/**
 * Quanto da reserva precisa ir com a caixa: o que a origem não cobre depois
 * de sair o saldo da caixa. Se o que fica cobre o reservado, nada migra.
 */
export function quantidadeReservadaAMigrar(naOrigem: number, reservado: number, saiDaCaixa: number): number {
  const fica = naOrigem - saiDaCaixa;
  if (fica < 0 || reservado <= 0) return 0;
  return Math.max(0, reservado - fica);
}

/** true quando a reserva não pode acompanhar a caixa. */
export function separacaoJaComecou(estado: EstadoDaSeparacao): boolean {
  const reserva = texto(estado.reservationStatus).toLowerCase();
  if (reserva === "picked") return true;
  if (reserva !== "reserved") return true;
  if (estado.linhaSeparada) return true;
  const tarefa = texto(estado.pickTaskStatus).toLowerCase();
  if (tarefa) return tarefa !== "planned";
  if (estado.temOrderId) return true;
  return texto(estado.requestStatus).toLowerCase() !== "open";
}

/**
 * Reparte `qtyMigrar` pelas reservas, da última para a primeira (id), para
 * o pedido mais antigo ficar na origem quando o saldo que resta o cobre.
 */
export function fatiarReservas(reservas: readonly ReservaParaFatiar[], qtyMigrar: number): FatiaDaReserva[] {
  const ordenadas = [...reservas].sort((left, right) => left.id.localeCompare(right.id));
  let falta = Math.max(0, qtyMigrar);
  const fatias = ordenadas.map((reserva) => ({ id: reserva.id, qty: reserva.qty, fica: reserva.qty, vai: 0 }));
  for (let index = fatias.length - 1; index >= 0 && falta > 0; index -= 1) {
    const fatia = fatias[index]!;
    const vai = Math.min(fatia.qty, falta);
    fatia.vai = vai;
    fatia.fica = fatia.qty - vai;
    falta -= vai;
  }
  return fatias;
}

export function somaDasReservas(reservas: readonly ReservaParaFatiar[]): number {
  return reservas.reduce((soma, reserva) => soma + reserva.qty, 0);
}

export function avisoDaReservaQueAcompanha(item: string, origem: string, unidades: number, pedido: string, parcial: boolean): string {
  const quantidade = new Intl.NumberFormat("pt-BR").format(unidades);
  const alvo = pedido ? ` para o pedido ${pedido}` : "";
  const parte = parcial ? "Parte da reserva" : "A reserva";
  return `${parte} de ${item} (${quantidade} un.) em ${origem}${alvo} acompanha a caixa.`;
}
