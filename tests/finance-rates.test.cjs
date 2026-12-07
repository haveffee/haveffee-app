const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../finance-money.js');
const Rates = require('../finance-rates.js');
const Rep = require('../finance-report.js');
const backup = require('../assistant-backup.js');

const NBRB = [
  { Cur_ID: 431, Date: '2026-12-02T00:00:00', Cur_Abbreviation: 'USD', Cur_Scale: 1, Cur_Name: 'Доллар США', Cur_OfficialRate: 3.0412 },
  { Cur_ID: 451, Date: '2026-12-02T00:00:00', Cur_Abbreviation: 'EUR', Cur_Scale: 1, Cur_Name: 'Евро', Cur_OfficialRate: 3.5871 },
  { Cur_ID: 456, Date: '2026-12-02T00:00:00', Cur_Abbreviation: 'RUB', Cur_Scale: 100, Cur_Name: 'Российских рублей', Cur_OfficialRate: 3.8 },
  { Cur_ID: 452, Date: '2026-12-02T00:00:00', Cur_Abbreviation: 'PLN', Cur_Scale: 10, Cur_Name: 'Злотых', Cur_OfficialRate: 8.4123 },
  { Cur_ID: 999, Date: '2026-12-02T00:00:00', Cur_Abbreviation: 'JPY', Cur_Scale: 100, Cur_Name: 'Иен', Cur_OfficialRate: 2.1 }
];

test('NBRB answer: rates per 10 and per 100 units are divided out exactly, unsupported currencies are ignored', () => {
  const r = Rates.parseNbrb(NBRB);
  assert.equal(r.date, '2026-12-02');
  assert.equal(r.source, 'nbrb');
  assert.deepEqual(Object.keys(r.values).sort(), ['EUR', 'PLN', 'RUB', 'USD']);
  assert.equal(r.values.USD, '3.0412');
  assert.equal(r.values.RUB, '0.0380');         // 3.8 / 100, no floating point noise
  assert.equal(r.values.PLN, '0.84123');         // 8.4123 / 10
  assert.deepEqual(r.missing, []);
});

test('a partial NBRB answer reports what is missing; garbage is rejected', () => {
  const r = Rates.parseNbrb(NBRB.slice(0, 2));
  assert.deepEqual(r.missing, ['RUB', 'PLN']);
  assert.throws(() => Rates.parseNbrb({}), /неожиданный/);
  assert.throws(() => Rates.parseNbrb([]), /нужных валют/);
  assert.throws(() => Rates.parseNbrb([{ Cur_Abbreviation: 'USD', Cur_Scale: 0, Cur_OfficialRate: 3, Date: '2026-12-02T00:00:00' }]), /нужных валют/);
  assert.throws(() => Rates.parseNbrb([{ Cur_Abbreviation: 'USD', Cur_Scale: 1, Cur_OfficialRate: 'abc', Date: '2026-12-02T00:00:00' }]), /нужных валют/);
  assert.throws(() => Rates.parseNbrb([{ Cur_Abbreviation: 'USD', Cur_Scale: 1, Cur_OfficialRate: 3, Date: '' }]), /даты/);
});

test('parsed rates actually convert money through HVFMoney', () => {
  const r = Rates.parseNbrb(NBRB);
  const rates = { base: 'BYN', date: r.date, values: r.values };
  assert.equal(money.convert(10000, 'USD', 'BYN', rates), 30412);     // 100,00 USD -> 304,12 BYN
  assert.equal(money.convert(100000, 'RUB', 'BYN', rates), 3800);     // 1000,00 RUB -> 38,00 BYN
  assert.equal(money.convert(30412, 'BYN', 'USD', rates), 10000);
});

test('manual entry accepts a comma, normalizes the text and keeps one record per date', () => {
  const plan = Rates.plan([], { date: '2026-12-02', values: { USD: '3,04', EUR: '', RUB: '' } });
  assert.equal(plan.put.length, 1);
  const rec = plan.put[0];
  assert.equal(rec.id, 'rates-2026-12-02');
  assert.equal(rec.kind, 'fin-rates');
  assert.equal(rec.month, '2000-11');
  assert.equal(rec.base, 'BYN');
  assert.deepEqual(rec.values, { USD: '3.0400' });
  assert.equal(rec.source, 'manual');
  assert.deepEqual(plan.remove, []);
});

test('saving a date again merges currencies instead of wiping the others', () => {
  const first = Rates.plan([], { date: '2026-12-02', values: { USD: '3.04', EUR: '3.5' }, source: 'nbrb' }).put[0];
  const second = Rates.plan([first], { date: '2026-12-02', values: { USD: '3.05' } }).put[0];
  assert.deepEqual(second.values, { USD: '3.0500', EUR: '3.5000' });
  assert.equal(second.source, 'manual', 'a hand edit of an NBRB record is marked manual');
  const again = Rates.plan([first], { date: '2026-12-02', values: { USD: '3.04' }, source: 'nbrb' }).put[0];
  assert.equal(again.source, 'nbrb');
});

test('invalid manual input is rejected with a clear message', () => {
  assert.throws(() => Rates.plan([], { date: '2026-02-30', values: { USD: '3' } }), /дату/);
  assert.throws(() => Rates.plan([], { date: '2026-12-02', values: {} }), /хотя бы один/);
  assert.throws(() => Rates.plan([], { date: '2026-12-02', values: { USD: '0' } }), /положительным/);
  assert.throws(() => Rates.plan([], { date: '2026-12-02', values: { USD: '-3' } }), /положительным/);
  assert.throws(() => Rates.plan([], { date: '2026-12-02', values: { USD: 'три' } }), /положительным/);
  assert.throws(() => Rates.plan([], { date: '2026-12-02', values: { JPY: '2' } }), /Курс можно задать/);
});

test('only the newest 90 rate records are kept', () => {
  let records = [];
  const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 86400000).toISOString().slice(0, 10);
  for (let n = 0; n < 95; n += 1) {
    const plan = Rates.plan(records, { date: day(n), values: { USD: '3.0' } });
    const gone = new Set(plan.remove);
    records = records.filter((r) => !gone.has(r.id)).concat(plan.put);
  }
  assert.equal(records.length, 90);
  assert.equal(Rates.history(records)[0].date, day(94), 'newest first');
  assert.ok(!records.some((r) => r.date === day(0)), 'oldest dropped');
});

test('Report.latestRates reads the newest record; age and staleness are counted in whole days', () => {
  const a = Rates.plan([], { date: '2026-11-28', values: { USD: '3.0' } }).put[0];
  const b = Rates.plan([a], { date: '2026-12-01', values: { USD: '3.1', EUR: '3.6' } }).put[0];
  const rates = Rep.latestRates([a, b]);
  assert.equal(rates.date, '2026-12-01');
  assert.equal(Rates.ageDays(rates, '2026-12-01'), 0);
  assert.equal(Rates.ageDays(rates, '2026-12-04'), 3);
  assert.equal(Rates.isStale(rates, '2026-12-04'), false);
  assert.equal(Rates.isStale(rates, '2026-12-05'), true);
  assert.equal(Rates.isStale(null, '2026-12-05'), true);
  assert.deepEqual(Rates.missingFor(rates, ['BYN', 'USD', 'EUR', 'RUB']), ['RUB']);
  assert.deepEqual(Rates.missingFor(null, ['BYN', 'USD']), ['USD']);
});

test('remove deletes a record by id and rejects an unknown one', () => {
  const a = Rates.plan([], { date: '2026-12-01', values: { USD: '3.0' } }).put[0];
  assert.deepEqual(Rates.remove([a], a.id), { put: [], remove: [a.id] });
  assert.throws(() => Rates.remove([a], 'rates-1999-01-01'), /не найден/);
});

function exportOf(records) {
  return JSON.stringify(backup.create(Object.fromEntries(records.map((x) => [x.id, x])), { exportedAt: '2026-12-02T10:00:00.000Z' }));
}

test('rates survive backup export and restore', () => {
  const rec = Rates.plan([], { date: '2026-12-02', values: { USD: '3.0412', RUB: '0.038' }, source: 'nbrb' }).put[0];
  const parsed = backup.parse(exportOf([rec]));
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  assert.deepEqual(parsed.records[0].values, { USD: '3.0412', RUB: '0.0380' });
  assert.equal(Rep.latestRates(parsed.records).values.USD, '3.0412');
});

test('broken rate records are rejected by the backup validator', () => {
  const good = Rates.plan([], { date: '2026-12-02', values: { USD: '3.0412' } }).put[0];
  const text = exportOf([good]);
  function broken(mutate) {
    const copy = JSON.parse(text);
    mutate(copy.records[0]);
    return backup.parse(JSON.stringify(copy));
  }
  assert.equal(broken(() => {}).ok, true);
  assert.equal(broken((x) => { x.month = '2026-12'; }).ok, false);
  assert.equal(broken((x) => { x.base = 'USD'; }).ok, false);
  assert.equal(broken((x) => { x.date = '2026-13-40'; }).ok, false);
  assert.equal(broken((x) => { x.values = {}; }).ok, false);
  assert.equal(broken((x) => { x.values = { USD: '0' }; }).ok, false);
  assert.equal(broken((x) => { x.values = { USD: 3.04 }; }).ok, false);
  assert.equal(broken((x) => { x.values = { JPY: '2.1' }; }).ok, false);
  assert.equal(broken((x) => { x.values = { USD: 'abc' }; }).ok, false);
  assert.equal(broken((x) => { x.source = 'guess'; }).ok, false);
});
