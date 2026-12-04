import { PROJECT_ID } from "../project.js";

export function eventPeriodsEnabled(projectId = PROJECT_ID) {
  return projectId === "dute-homolog" || (projectId === "demo-dute-homolog" && Boolean(process.env.FIRESTORE_EMULATOR_HOST));
}

/** Dias civis do armazém. O dia da volta e os dias seguintes de conferência ficam ocupados. */
export const DEFAULT_RETURN_BUFFER_DAYS = 1;

export type EventPeriod = { separation_date: string; return_date: string };
export type EventCommitment = EventPeriod & {
  event_id: string;
  event_name: string;
  quantity: number;
  return_buffer_days: number;
  status: "scheduled" | "picking" | "dispatched" | "returned" | "cancelled";
  physical_qty?: number;
  outstanding_qty?: number;
  pending_putaway_qty?: number;
  returns?: Array<{ date: string; quantity: number }>;
};

export type EventConflict = EventPeriod & {
  event_id: string;
  event_name: string;
  quantity: number;
  overdue: boolean;
  blocked_through: string | null;
};

export type EventAvailability = { available: number; conflicts: EventConflict[] };

const warehouseDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function eventToday(now = new Date()) {
  return warehouseDay.format(now);
}

export function isEventDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function isEventPeriod(value: { separation_date?: unknown; return_date?: unknown }): value is EventPeriod {
  return isEventDate(value.separation_date) && isEventDate(value.return_date) && value.separation_date <= value.return_date;
}

export function isReturnBufferDays(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 365;
}

function dayNumber(value: string) {
  return Date.parse(value + "T00:00:00Z") / 86_400_000;
}

/**
 * O saldo físico livre já exclui as unidades separadas e as que deixaram o armazém.
 * Recompõe essas parcelas antes de descontá-las pela agenda, inclusive ao rever o próprio pedido.
 * Uma saída definitiva ou um descarte não têm parcela a recompor.
 */
export function eventCapacity(freeStock: number, commitments: EventCommitment[], freeInExpedition = 0) {
  let capacity = freeStock;
  let awaitingPutaway = 0;
  for (const entry of commitments) {
    if (entry.status === "cancelled") continue;
    capacity += (entry.physical_qty ?? 0) + (entry.outstanding_qty ?? 0);
    awaitingPutaway += entry.pending_putaway_qty ?? 0;
  }
  return capacity + Math.min(awaitingPutaway, freeInExpedition);
}

/** Calcula o pico simultâneo do SKU. Uma janela longa pode atravessar vários eventos que não se cruzam. */
export function eventAvailability(
  period: EventPeriod,
  quantity: number,
  capacity: number,
  commitments: EventCommitment[],
  today: string,
  returnBufferDays = DEFAULT_RETURN_BUFFER_DAYS,
): EventAvailability {
  const firstDay = dayNumber(period.separation_date);
  const lastDay = dayNumber(period.return_date) + returnBufferDays;
  type Change = { entry: EventCommitment; delta: number; overdue: boolean };
  const changes = new Map<number, Change[]>();
  const blockedThrough = new Map<EventCommitment, number>();
  function mark(day: number, change: Change) {
    const rows = changes.get(day) ?? [];
    rows.push(change);
    changes.set(day, rows);
  }
  function add(entry: EventCommitment, units: number, lastOccupiedDay: number, overdue = false) {
    const start = Math.max(firstDay, dayNumber(entry.separation_date));
    const end = Math.min(lastDay, lastOccupiedDay);
    if (units <= 0 || start > end) return;
    blockedThrough.set(entry, Math.max(blockedThrough.get(entry) ?? -Infinity, lastOccupiedDay));
    mark(start, { entry, delta: units, overdue });
    mark(end + 1, { entry, delta: -units, overdue });
  }

  for (const entry of commitments) {
    if (entry.status === "cancelled") continue;
    const plannedEnd = dayNumber(entry.return_date) + entry.return_buffer_days;
    const pastReturn = today > entry.return_date;
    if (entry.status === "scheduled" || entry.status === "picking") {
      const late = entry.status === "picking" && pastReturn;
      add(entry, entry.quantity, late ? Infinity : plannedEnd, late);
      continue;
    }
    // O que não voltou no prazo continua fora mesmo se a nova separação for bem mais tarde.
    add(entry, entry.outstanding_qty ?? 0, pastReturn ? Infinity : plannedEnd, pastReturn);
    // Cada parcela volta em seu próprio dia e cumpre sua própria folga.
    for (const receipt of entry.returns ?? []) {
      add(entry, receipt.quantity, dayNumber(receipt.date) + entry.return_buffer_days);
    }
  }

  let inUse = 0;
  let peak = 0;
  const active = new Map<EventCommitment, { units: number; overdueUnits: number }>();
  const conflicts = new Map<EventCommitment, EventConflict>();
  for (const day of [...changes.keys()].sort((left, right) => left - right)) {
    if (day > lastDay) break;
    for (const { entry, delta, overdue } of changes.get(day)!) {
      inUse += delta;
      const current = active.get(entry) ?? { units: 0, overdueUnits: 0 };
      current.units += delta;
      if (overdue) current.overdueUnits += delta;
      if (current.units) active.set(entry, current);
      else active.delete(entry);
    }
    peak = Math.max(peak, inUse);
    if (inUse + quantity <= capacity) continue;
    for (const [entry, { units, overdueUnits }] of active) {
      const previous = conflicts.get(entry);
      const end = blockedThrough.get(entry)!;
      conflicts.set(entry, {
        event_id: entry.event_id,
        event_name: entry.event_name,
        separation_date: entry.separation_date,
        return_date: entry.return_date,
        quantity: Math.max(previous?.quantity ?? 0, units),
        overdue: Boolean(previous?.overdue || overdueUnits > 0),
        blocked_through: Number.isFinite(end) ? new Date(end * 86_400_000).toISOString().split("T")[0]! : null,
      });
    }
  }
  return { available: Math.max(0, capacity - peak), conflicts: [...conflicts.values()] };
}
