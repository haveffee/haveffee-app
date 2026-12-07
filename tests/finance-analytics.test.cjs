const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../finance-analytics.js');

const O = { currency: 'BYN', rates: { base: 'BYN', date: '2026-11-13', values: { USD: '3.2' } } };
const TODAY = '2026-11-13'; // Friday
const acc = (id, opening = 0, currency = 'BYN') => ({ id, kind: 'fin-account', month: '2000-06', name: id, type: 'card', currency, openingMinor: opening, archived: false });
let n = 0;
const tx = (date, txType, amountMinor, categoryId = '', extra = {}) =>
  Object.assign({ id: 't' + (n += 1), kind: 'fin-tx', month: date.slice(0, 7), txType, accountId: 'a1', amountMinor, currency: 'BYN', date, categoryId }, extra);

const data = () => [
  acc('a1', 100000), acc('a2', 0),
  tx('2026-11-05', 'income', 300000, 'inc-salary'),
  tx('2026-11-02', 'expense', 20000, 'exp-groceries'), tx('2026-11-09', 'expense', 15000, 'exp-groceries'),
  tx('2026-11-12', 'expense', 10000, 'exp-groceries'),
  tx('2026-11-03', 'expense', 6000, 'exp-fun'), tx('2026-11-10', 'expense', 12000, 'exp-fun'),
  tx('2026-11-07', 'expense', 1500, 'exp-subscriptions'),
  tx('2026-10-04', 'expense', 5000, 'exp-fun'), tx('2026-10-11', 'expense', 4000, 'exp-fun'),
  tx('2026-10-03', 'expense', 20000, 'exp-groceries'), tx('2026-10-10', 'expense', 20000, 'exp-groceries'),
  tx('2026-11-04', 'transfer-out', 5000), tx('2026-11-04', 'transfer-in', 5000, '', { accountId: 'a2' })
];

test('stats: totals, savings rate, tops, essential split, transfers excluded', () => {
  const s = A.stats(data(), { from: '2026-11-01', to: '2026-11-30' }, O, TODAY);
  assert.equal(s.incomeMinor, 300000);
  assert.equal(s.expenseMinor, 64500);
  assert.equal(s.netMinor, 235500);
  assert.equal(s.savingsRate, 78.5);
  assert.equal(s.count, 7);
  assert.equal(s.topCategory.categoryId, 'exp-groceries');
  assert.equal(s.topCategory.totalMinor, 45000);
  assert.equal(s.topCategory.share, 69.8); // 45000/64500 = 69.767%: nearest tenth, not truncated
  assert.equal(s.topTransaction.minor, 20000);
  assert.deepEqual(s.topDay, { date: '2026-11-02', minor: 20000 });
  assert.equal(s.essentialShare, 69.8);
  assert.equal(Math.round((s.essentialShare + s.discretionaryShare) * 10) / 10, 100, 'the two groups add up to 100%, no phantom remainder');
  assert.equal(s.discretionaryShare, 30.2);
  assert.equal(s.days, 13);
  assert.equal(s.avgDailyMinor, 4962);
  assert.equal(s.avgWeeklyMinor, 34731);
});

test('stats on empty period gives zeros and nulls, not invented numbers', () => {
  const s = A.stats(data(), { from: '2025-01-01', to: '2025-01-31' }, O, TODAY);
  assert.equal(s.expenseMinor, 0);
  assert.equal(s.savingsRate, null);
  assert.equal(s.topCategory, null);
  assert.equal(s.topDay, null);
  assert.equal(s.essentialShare, null);
});

test('comparisons: day, week, month', () => {
  const d = A.compare(data(), 'day', TODAY, O);
  assert.equal(d.current.expenseMinor, 0);
  assert.equal(d.previous.expenseMinor, 10000);
  assert.equal(d.expenseChangePercent, -100);
  const w = A.compare(data(), 'week', TODAY, O);
  assert.equal(w.current.expenseMinor, 37000);
  assert.equal(w.previous.expenseMinor, 26000);
  assert.equal(w.expenseChangePercent, 42.3);
  const m = A.compare(data(), 'month', TODAY, O);
  assert.equal(m.previous.expenseMinor, 49000);
  assert.equal(m.expenseChangePercent, 31.6);
  assert.equal(A.compare([], 'month', TODAY, O).expenseChangePercent, null);
});

test('series: monthly, daily, cumulative savings', () => {
  const ms = A.monthlySeries(data(), '2026-11', 3, O);
  assert.deepEqual(ms.map((x) => x.month), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(ms.map((x) => x.expenseMinor), [0, 49000, 64500]);
  assert.equal(ms[2].netMinor, 235500);
  const ds = A.dailySeries(data(), { from: '2026-11-01', to: '2026-11-05' }, O);
  assert.equal(ds.length, 5);
  assert.equal(ds[1].expenseMinor, 20000);
  assert.equal(ds[3].expenseMinor, 0);
  assert.equal(ds[4].incomeMinor, 300000);
  const sv = A.savingsSeries(data(), '2026-11', 3, O);
  assert.deepEqual(sv.map((x) => x.cumulativeMinor), [0, -49000, 186500]);
});

test('balance series: opening + history, transfers between own accounts are neutral', () => {
  const b = A.balanceSeries(data(), { from: '2026-11-01', to: '2026-11-05' }, O);
  assert.deepEqual(b.map((x) => x.balanceMinor), [51000, 31000, 25000, 25000, 325000]);
});

test('foreign currency: converted with rates, missing rate reported', () => {
  const usd = tx('2026-11-06', 'expense', 1000, 'exp-fun', { currency: 'USD' });
  assert.equal(A.stats([usd], { from: '2026-11-01', to: '2026-11-30' }, O, TODAY).expenseMinor, 3200);
  const s = A.stats([usd], { from: '2026-11-01', to: '2026-11-30' }, { currency: 'BYN' }, TODAY);
  assert.equal(s.expenseMinor, 0);
  assert.deepEqual(s.missingCurrencies, ['USD']);
});

test('changing a transaction changes every derived number (single source of truth)', () => {
  const recs = data();
  const before = A.stats(recs, { from: '2026-11-01', to: '2026-11-30' }, O, TODAY);
  const edited = recs.map((r) => (r.date === '2026-11-02' && r.txType === 'expense' ? Object.assign({}, r, { amountMinor: 5000 }) : r));
  const after = A.stats(edited, { from: '2026-11-01', to: '2026-11-30' }, O, TODAY);
  assert.equal(before.expenseMinor - after.expenseMinor, 15000);
  assert.equal(after.topCategory.totalMinor, 30000);
  assert.equal(A.balanceSeries(edited, { from: '2026-11-02', to: '2026-11-02' }, O)[0].balanceMinor, 46000);
});

test('averages use full months when available', () => {
  const a = A.averages(data(), TODAY, O);
  assert.equal(a.avgMonthlyMinor, 49000);
  assert.equal(a.monthsUsed, 1);
});

test('insights: derived from real data only', () => {
  const list = A.insights(data(), TODAY, O);
  const ids = list.map((i) => i.id);
  assert.ok(ids.includes('category-rise:exp-fun'));
  assert.ok(!ids.includes('category-rise:exp-groceries'));              // +12.5% is below the threshold
  assert.match(list.find((i) => i.id === 'category-rise:exp-fun').text, /«Развлечения» выросли на 100%/);
  assert.match(list.find((i) => i.id === 'week-top-category').text, /«Продукты»/);
  assert.match(list.find((i) => i.id === 'savings-rate').text, /78%/);
  assert.ok(!ids.includes('subscriptions-growth'));
});

test('insights: nothing is shown without enough data', () => {
  const few = [acc('a1'), tx('2026-11-02', 'expense', 100, 'exp-fun'), tx('2026-11-03', 'expense', 200, 'exp-fun')];
  assert.deepEqual(A.insights(few, TODAY, O), []);
  assert.deepEqual(A.insights([], TODAY, O), []);
});

test('insight: budget will run out early; subscriptions growth over three months', () => {
  const budget = { id: 'b1', kind: 'fin-budget', month: '2000-07', scope: 'total', period: 'month', categoryId: '', limitMinor: 80000, currency: 'BYN' };
  const pace = A.insights(data().concat(budget), TODAY, O).find((i) => i.id === 'budget-pace:b1');
  assert.match(pace.text, /раньше конца месяца — около 17\.11/);
  const subs = [tx('2026-09-05', 'expense', 1000, 'exp-subscriptions'), tx('2026-10-05', 'expense', 1200, 'exp-subscriptions'),
    tx('2026-11-05', 'expense', 1500, 'exp-subscriptions'), tx('2026-11-06', 'expense', 100, 'exp-other'),
    tx('2026-11-07', 'expense', 100, 'exp-other'), tx('2026-11-08', 'expense', 100, 'exp-other')];
  const growth = A.insights([acc('a1')].concat(subs), '2026-11-20', O).find((i) => i.id === 'subscriptions-growth');
  assert.match(growth.text, /с 10,00\u00a0BYN до 15,00\u00a0BYN/);
});

test('insight: spending above income is reported', () => {
  const recs = [acc('a1'), tx('2026-11-01', 'income', 10000, 'inc-salary')].concat(
    [2, 3, 4, 5, 6].map((d) => tx('2026-11-0' + d, 'expense', 5000, 'exp-other')));
  const over = A.insights(recs, TODAY, O).find((i) => i.id === 'overspend');
  assert.match(over.text, /превышают доходы на 150,00\u00a0BYN/);
});
