const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../finance-budgets.js');

const tx = (id, date, minor, over) => Object.assign(
  { id, kind: 'fin-tx', txType: 'expense', accountId: 'a1', amountMinor: minor, currency: 'BYN', date, categoryId: 'exp-fun' }, over);
const fun = { id: 'b1', kind: 'fin-budget', scope: 'category', period: 'month', categoryId: 'exp-fun', limitMinor: 20000, currency: 'BYN' };

test('spec example: limit 200, spent 150 -> remaining 50, 75%', () => {
  const s = B.status([tx('t1', '2026-11-03', 15000)], fun, '2026-11-10');
  assert.equal(s.spentMinor, 15000);
  assert.equal(s.remainingMinor, 5000);
  assert.equal(s.usedPercent, 75);
  assert.equal(s.level, 75);
  assert.equal(s.overMinor, 0);
});

test('only expenses of the budget category in the period count; transfers and income never do', () => {
  const recs = [
    tx('t1', '2026-11-03', 1000),
    tx('t2', '2026-10-31', 9999),                         // previous month
    tx('t3', '2026-11-05', 700, { categoryId: 'exp-cafe' }),
    tx('t4', '2026-11-05', 800, { txType: 'transfer-out', categoryId: '' }),
    tx('t5', '2026-11-06', 500, { txType: 'income' })
  ];
  assert.equal(B.status(recs, fun, '2026-11-10').spentMinor, 1000);
  const total = { id: 'b0', kind: 'fin-budget', scope: 'total', period: 'month', categoryId: '', limitMinor: 50000, currency: 'BYN' };
  assert.equal(B.status(recs, total, '2026-11-10').spentMinor, 1700);
});

test('editing or deleting a transaction changes the status', () => {
  const t = tx('t1', '2026-11-03', 15000);
  assert.equal(B.status([t], fun, '2026-11-10').usedPercent, 75);
  assert.equal(B.status([Object.assign({}, t, { amountMinor: 5000 })], fun, '2026-11-10').usedPercent, 25);
  assert.equal(B.status([], fun, '2026-11-10').spentMinor, 0);
});

test('weekly budget uses Monday-Sunday week', () => {
  const week = Object.assign({}, fun, { period: 'week' });
  assert.deepEqual(B.rangeFor('week', '2026-11-13'), { from: '2026-11-09', to: '2026-11-15' });
  const s = B.status([tx('t1', '2026-11-08', 900), tx('t2', '2026-11-09', 300), tx('t3', '2026-11-15', 200)], week, '2026-11-13');
  assert.equal(s.spentMinor, 500);
});

test('over limit: negative remaining, overMinor, level 100, alert text', () => {
  const s = B.status([tx('t1', '2026-11-03', 25000)], fun, '2026-11-10');
  assert.equal(s.remainingMinor, -5000);
  assert.equal(s.overMinor, 5000);
  assert.equal(s.level, 100);
  const a = B.alerts([s], () => 'Развлечения');
  assert.equal(a.length, 1);
  assert.match(a[0].text, /Развлечения/);
  assert.match(a[0].text, /превышен/);
});

test('thresholds are configurable and 0 when nothing reached', () => {
  assert.equal(B.levelFor(49.9), 0);
  assert.equal(B.levelFor(50), 50);
  assert.equal(B.levelFor(89.9), 75);
  assert.equal(B.levelFor(60, [80, 100]), 0);
  assert.equal(B.levelFor(95, [80, 100]), 80);
  assert.deepEqual(B.alerts([B.status([tx('t1', '2026-11-03', 1000)], fun, '2026-11-10')]), []);
});

test('forecast: needs 3 days of data, predicts exceed date', () => {
  assert.equal(B.status([tx('t1', '2026-11-01', 1000)], fun, '2026-11-02').forecast, null);
  const s = B.status([tx('t1', '2026-11-02', 10000)], fun, '2026-11-10');
  assert.equal(s.forecast.projectedMinor, 30000);
  assert.equal(s.forecast.willExceed, true);
  assert.equal(s.forecast.exceedDate, '2026-11-20');
  const ok = B.status([tx('t1', '2026-11-02', 3000)], fun, '2026-11-10');
  assert.equal(ok.forecast.willExceed, false);
  assert.equal(ok.forecast.exceedDate, null);
});

test('foreign currency expenses are converted; missing rate is reported, not guessed', () => {
  const rates = { base: 'BYN', date: '2026-11-13', values: { USD: '3.2' } };
  const recs = [tx('t1', '2026-11-03', 1000, { currency: 'USD' })];
  assert.equal(B.status(recs, fun, '2026-11-10', { rates }).spentMinor, 3200);
  const s = B.status(recs, fun, '2026-11-10', {});
  assert.equal(s.spentMinor, 0);
  assert.deepEqual(s.missingCurrencies, ['USD']);
});

test('create / update / delete plans and validation', () => {
  const input = { id: 'b9', scope: 'category', categoryId: 'exp-fun', period: 'month', limitMinor: 20000, currency: 'BYN' };
  const plan = B.createBudget([], input);
  assert.equal(plan.put[0].kind, 'fin-budget');
  assert.equal(plan.put[0].month, B.BUDGET_MONTH);
  assert.throws(() => B.createBudget(plan.put, Object.assign({}, input, { id: 'b10' })), /уже есть/);
  assert.throws(() => B.createBudget([], Object.assign({}, input, { limitMinor: 0 })), /больше нуля/);
  assert.throws(() => B.createBudget([], Object.assign({}, input, { categoryId: '' })), /категорию/);
  const upd = B.updateBudget(plan.put, 'b9', { limitMinor: 30000 });
  assert.equal(upd.put[0].limitMinor, 30000);
  assert.deepEqual(B.deleteBudget(plan.put, 'b9').remove, ['b9']);
  assert.throws(() => B.deleteBudget([], 'nope'), /не найден/);
});
