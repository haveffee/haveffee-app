const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../finance-report.js');

const TODAY = '2026-11-13';

test('period ranges and comparable previous ranges', () => {
  const d7 = R.periodRange('7d', TODAY);
  assert.deepEqual([d7.from, d7.to, d7.prevFrom, d7.prevTo, d7.granularity], ['2026-11-07', TODAY, '2026-10-31', '2026-11-06', 'day']);
  const d30 = R.periodRange('30d', TODAY);
  assert.deepEqual([d30.from, d30.prevTo, d30.prevFrom], ['2026-10-15', '2026-10-14', '2026-09-15']);
  const m = R.periodRange('month', TODAY);
  assert.deepEqual([m.from, m.prevFrom, m.prevTo, m.granularity], ['2026-11-01', '2026-10-01', '2026-10-13', 'day']);
  const m3 = R.periodRange('3m', TODAY);
  assert.deepEqual([m3.from, m3.prevFrom, m3.prevTo, m3.granularity, m3.months], ['2026-09-01', '2026-06-01', '2026-08-31', 'month', 3]);
  const m12 = R.periodRange('12m', TODAY);
  assert.deepEqual([m12.from, m12.prevFrom, m12.prevTo], ['2025-12-01', '2024-12-01', '2025-11-30']);
});

test('previous month range is capped for short months', () => {
  assert.equal(R.periodRange('month', '2026-03-31').prevTo, '2026-02-28');
  assert.equal(R.periodRange('month', '2028-03-31').prevTo, '2028-02-29');
});

test('unknown period falls back to the current month', () => {
  assert.equal(R.periodRange('nonsense', TODAY).key, 'month');
  assert.equal(R.isPeriod('6m'), true);
  assert.equal(R.isPeriod('x'), false);
});

test('latest rates: newest dated record wins; none gives null', () => {
  assert.equal(R.latestRates([]), null);
  const recs = [
    { kind: 'fin-rates', base: 'BYN', date: '2026-11-01', values: { USD: '3.1' } },
    { kind: 'fin-rates', base: 'BYN', date: '2026-11-12', values: { USD: '3.2' }, source: 'nbrb' },
    { kind: 'fin-rates', base: 'BYN', date: '2026-10-20', values: { USD: '3.0' } },
    { kind: 'fin-rates' }
  ];
  const r = R.latestRates(recs);
  assert.equal(r.date, '2026-11-12');
  assert.equal(r.values.USD, '3.2');
  assert.equal(r.source, 'nbrb');
});

test('default currency follows active accounts, ignores archived', () => {
  const acc = (currency, archived = false) => ({ kind: 'fin-account', currency, archived });
  assert.equal(R.defaultCurrency([]), 'BYN');
  assert.equal(R.defaultCurrency([acc('USD'), acc('USD'), acc('BYN')]), 'USD');
  assert.equal(R.defaultCurrency([acc('USD', true), acc('EUR')]), 'EUR');
  assert.equal(R.defaultCurrency([acc('USD'), acc('EUR')]), 'USD');
});

test('missing-currency notes', () => {
  assert.equal(R.missingNote([], 'BYN'), '');
  assert.match(R.missingNote(['USD', 'EUR'], 'BYN'), /USD, EUR.*курса к BYN/);
  assert.deepEqual(R.mergeMissing(['USD'], ['EUR', 'USD'], null), ['USD', 'EUR']);
});
