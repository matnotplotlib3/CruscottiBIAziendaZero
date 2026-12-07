import assert from 'node:assert/strict';
import test from 'node:test';
import { currentYearPeriod, resolvePeriod, shiftDay } from '../web/period-filter.js';

test('anno corrente come finestra di default, anche dopo il cambio anno', () => {
  assert.deepEqual(currentYearPeriod(new Date('2026-12-07T12:00:00Z')).start, '2026-01-01');
  assert.deepEqual(currentYearPeriod(new Date('2027-01-01T12:00:00Z')).start, '2027-01-01');
});

test('anno, mese, intervallo e da una data a oggi includono il giorno finale', () => {
  const today = new Date('2026-12-07T12:00:00Z');
  assert.equal(resolvePeriod({ mode: 'year', year: '2025' }, today).endExclusive, '2026-01-01');
  assert.equal(resolvePeriod({ mode: 'month', month: '2024-02' }, today).endExclusive, '2024-03-01');
  assert.equal(resolvePeriod({ mode: 'range', start: '2025-11-03', end: '2026-01-04' }, today).endExclusive, '2026-01-05');
  assert.equal(resolvePeriod({ mode: 'from', start: '2026-09-10' }, today).endExclusive, '2026-12-08');
  assert.equal(shiftDay('2024-02-28', 1), '2024-02-29');
});

test('intervalli non validi non arrivano a QuickSight', () => {
  assert.throws(() => resolvePeriod({ mode: 'range', start: '2026-05-02', end: '2026-05-01' }), /data finale/);
  assert.throws(() => resolvePeriod({ mode: 'month', month: '2026-13' }), /mese/);
  assert.throws(() => resolvePeriod({ mode: 'year', year: 'abc' }), /anno/);
});
