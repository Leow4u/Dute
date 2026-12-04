import assert from "node:assert/strict";
import test from "node:test";

import {
  eventAvailability, eventCapacity, eventPeriodsEnabled, eventToday, isEventDate,
  isEventPeriod, isReturnBufferDays, type EventCommitment, type EventPeriod,
} from "./event-periods.js";

const day = (n: number) => "2032-01-" + String(n).padStart(2, "0");
const period = (from: number, through: number): EventPeriod => ({ separation_date: day(from), return_date: day(through) });
const booking = (name: string, from: number, through: number, quantity: number, extra: Partial<EventCommitment> = {}): EventCommitment => ({
  ...period(from, through), event_id: name, event_name: name, quantity, status: "scheduled", return_buffer_days: 0, ...extra,
});
const existing = booking("Mostra", 10, 13, 3);
const check = (from: number, through: number, quantity: number, commitments: EventCommitment[] = [existing]) =>
  eventAvailability(period(from, through), quantity, 3, commitments, day(1), 0);

test("o mesmo saldo integral atende janelas anteriores e posteriores", () => {
  assert.deepEqual(check(2, 9, 3), { available: 3, conflicts: [] });
  assert.deepEqual(check(14, 19, 3), { available: 3, conflicts: [] });
});

test("sobreposições parciais, contidas, idênticas e englobantes informam a edição e suas unidades", () => {
  for (const [from, to] of [[7, 10], [13, 16], [11, 12], [10, 13], [7, 16]]) {
    const result = check(from!, to!, 1);
    assert.equal(result.available, 0);
    assert.equal(result.conflicts.length, 1);
    const [conflict] = result.conflicts;
    assert.equal(conflict!.event_name, "Mostra");
    assert.equal(conflict!.separation_date, day(10));
    assert.equal(conflict!.return_date, day(13));
    assert.equal(conflict!.quantity, 3);
    assert.equal(conflict!.overdue, false);
  }
});

test("considera o pico simultâneo de unidades, inclusive transições no mesmo dia", () => {
  const entries = [booking("A", 1, 4, 2), booking("B", 5, 8, 2), booking("C", 10, 11, 1)];
  assert.deepEqual(check(1, 12, 1, entries), { available: 1, conflicts: [] });
  const detail = check(1, 12, 2, entries);
  assert.equal(detail.available, 1);
  assert.deepEqual(detail.conflicts.map((row) => row.event_name), ["A", "B"]);
  const overlapping = [booking("A", 1, 5, 2), booking("B", 5, 9, 1)];
  assert.equal(check(1, 12, 1, overlapping).available, 0);
});

test("a folga em dias completos vale nos dois sentidos, incluindo virada do ano", () => {
  const justBefore = { ...existing, separation_date: "2031-12-29", return_date: "2031-12-31", return_buffer_days: 1 };
  assert.equal(check(1, 1, 3, [justBefore]).available, 0);
  assert.equal(check(2, 2, 3, [justBefore]).available, 3);
  assert.equal(check(1, 1, 3, [{ ...justBefore, return_buffer_days: 0 }]).available, 3);
  const next = booking("Próxima", 12, 15, 3);
  assert.equal(eventAvailability(period(4, 11), 1, 3, [next], day(1)).available, 0);
  assert.equal(eventAvailability(period(4, 11), 1, 3, [next], day(1), 0).available, 3);
  assert.equal(eventAvailability(period(4, 10), 1, 3, [next], day(1), 2).available, 0);
});

test("uma devolução atrasada mantém o saldo fora até voltar, e cada parcela cumpre sua folga a partir da volta física", () => {
  const late = { ...existing, status: "dispatched" as const, return_buffer_days: 1, outstanding_qty: 2, returns: [{ quantity: 1, date: day(16) }] };
  assert.equal(eventCapacity(1, [late]), 3);
  const onCleaningDay = eventAvailability(period(17, 17), 1, 3, [late], day(17), 0);
  assert.equal(onCleaningDay.available, 0);
  assert.equal(onCleaningDay.conflicts[0]!.quantity, 3);
  const future = eventAvailability(period(25, 25), 2, 3, [late], day(17), 0);
  assert.equal(future.available, 1);
  assert.equal(future.conflicts[0]!.quantity, 2);
  assert.equal(future.conflicts[0]!.overdue, true);
  assert.equal(eventAvailability(period(25, 25), 3, 3, [late], day(13), 0).available, 3);
  const returned = { ...late, status: "returned" as const, outstanding_qty: 0, returns: [...late.returns, { date: day(23), quantity: 2 }] };
  assert.equal(eventAvailability(period(24, 24), 3, 3, [returned], day(24), 0).available, 1);
  assert.equal(eventAvailability(period(25, 25), 3, 3, [returned], day(24), 0).available, 3);
});

test("a baixa definitiva reduz a capacidade futura e a guarda só recompõe as unidades físicas presentes", () => {
  const closed = { ...existing, status: "returned" as const, outstanding_qty: 0, pending_putaway_qty: 2, returns: [{ date: day(13), quantity: 2 }] };
  assert.equal(eventCapacity(0, [closed], 2), 2);
  assert.equal(eventCapacity(0, [closed], 1), 1);
  const stored = { ...closed, pending_putaway_qty: 0 };
  assert.equal(eventCapacity(2, [stored]), 2);
  assert.equal(eventAvailability(period(20, 30), 3, eventCapacity(2, [stored]), [stored], day(14)).available, 2);
});

test("cancelamento libera o período e separação física não duplica o desconto", () => {
  const entries = [{ ...existing, status: "cancelled" as const }, { ...existing, event_id: "B", status: "picking" as const, physical_qty: 2, quantity: 2 }];
  const capacity = eventCapacity(1, entries);
  assert.equal(capacity, 3);
  assert.equal(eventAvailability(period(10, 11), 1, capacity, entries, day(10)).available, 1);
  assert.equal(eventAvailability(period(20, 21), 3, capacity, entries, day(10)).available, 3);
});

test("datas reais, limites da folga, fuso do armazém e ambiente", () => {
  assert.equal(isEventDate("2032-02-29"), true);
  assert.equal(isEventDate("2031-02-29"), false);
  assert.equal(isEventPeriod(period(10, 9)), false);
  assert.equal(eventToday(new Date("2032-01-01T01:00:00Z")), "2031-12-31");
  for (const value of [-1, 0.5, "1", 366]) assert.equal(isReturnBufferDays(value), false);
  for (const value of [0, 1, 365]) assert.equal(isReturnBufferDays(value), true);
  assert.equal(eventPeriodsEnabled("dute-homolog"), true);
  assert.equal(eventPeriodsEnabled("outro"), false);
});
