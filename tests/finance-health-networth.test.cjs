const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../finance-health.js');
const NW = require('../finance-networth.js');

const O = { currency: 'BYN', rates: { base: 'BYN', date: '2026-11-13', values: { USD: '3.2' } } };
const TODAY = '2026-11-13';
let n = 0;
const acc = (id, type, opening, currency = 'BYN') => ({ id, kind: 'fin-account', month: '2000-06', name: id, type, currency, openingMinor: opening, archived: false });
const tx = (date, txType, amountMinor, categoryId = '', accountId = 'k1') =>
  ({ id: 't' + (n += 1), kind: 'fin-tx', month: date.slice(0, 7), txType, accountId, amountMinor, currency: 'BYN', date, categoryId });

function dataset() {
  const r = [acc('k1', 'card', 0)];
  ['2026-09-05', '2026-10-05', '2026-11-05'].forEach((d) => r.push(tx(d, 'income', 100000, 'inc-salary')));
  [['2026-09-10', 60000, 30000], ['2026-10-10', 65000, 35000], ['2026-11-10', 50000, 30000]].forEach(([d, ess, fun]) => {
    r.push(tx(d, 'expense', ess, 'exp-groceries'), tx(d, 'expense', fun, 'exp-fun'));
  });
  return r;
}

test('lin maps a range linearly in both directions and clamps', () => {
  assert.equal(H.lin(0.75, 1.0, 0.5), 50);
  assert.equal(H.lin(1.2, 1.0, 0.5), 0);
  assert.equal(H.lin(0.3, 1.0, 0.5), 100);
  assert.equal(H.lin(10, 0, 20), 50);
});

test('health score: formula is reproducible by hand (4 components)', () => {
  const h = H.evaluate(dataset(), TODAY, O);
  const by = Object.fromEntries(h.components.map((c) => [c.id, c]));
  assert.equal(by.ratio.score, 20);         // 270000/300000 = 90% -> (1.0-0.9)/0.5
  assert.equal(by.savings.score, 50);       // 10% of 20%
  assert.equal(by.stability.score, 100);    // Sep 90000 vs Oct 100000: CV 5.3%
  assert.equal(by.coverage.score, 100);     // 300000/175000 = 1.71
  assert.equal(by.budget.available, false);
  assert.equal(by.regularity.available, false);
  assert.equal(h.score, 57);                // (20*25+50*20+100*15+100*10)/70
  assert.equal(h.label, 'Требует внимания');
  const w = h.components.reduce((s, c) => s + c.effectiveWeight, 0);
  assert.ok(Math.abs(w - 100) < 0.2);
});

test('health score: budgets and goal regularity join the formula', () => {
  const recs = dataset().concat([
    { id: 'b1', kind: 'fin-budget', month: '2000-07', scope: 'category', period: 'month', categoryId: 'exp-groceries', limitMinor: 55000, currency: 'BYN' },
    { id: 'g1', kind: 'fin-goal', month: '2000-08', name: 'Отпуск', targetMinor: 100000, currency: 'BYN', targetDate: '' },
    { id: 'm1', kind: 'fin-goal-move', month: '2026-10', goalId: 'g1', direction: 'deposit', amountMinor: 1000, currency: 'BYN', date: '2026-10-20' },
    { id: 'm2', kind: 'fin-goal-move', month: '2026-11', goalId: 'g1', direction: 'deposit', amountMinor: 1000, currency: 'BYN', date: '2026-11-02' }
  ]);
  const h = H.evaluate(recs, TODAY, O);
  const by = Object.fromEntries(h.components.map((c) => [c.id, c]));
  assert.equal(by.budget.score, 33);        // limit kept in 1 of 3 months
  assert.equal(by.regularity.score, 67);    // deposits in 2 of 3 months
  assert.equal(h.score, 53);                // 5330 / 100
});

test('health score is withheld without enough data', () => {
  const empty = H.evaluate([], TODAY, O);
  assert.equal(empty.score, null);
  assert.equal(empty.label, 'Недостаточно данных');
  assert.ok(empty.note);
  const onlyExpenses = H.evaluate([acc('k1', 'card', 0), tx('2026-11-02', 'expense', 100, 'exp-fun')], TODAY, O);
  assert.equal(onlyExpenses.score, null);
});

test('net worth: assets minus liabilities, kept apart from available cash', () => {
  const recs = [acc('c1', 'cash', 50000), acc('k1', 'card', 100000), acc('s1', 'savings', 100000, 'USD'),
    tx('2026-11-02', 'expense', 10000, 'exp-fun', 'k1'),
    { id: 'goal', kind: 'fin-goal', month: '2000-08', name: 'x', targetMinor: 1, currency: 'BYN', targetDate: '' }]
    .concat(NW.createAsset([], { id: 'as1', name: 'Автомобиль', valueMinor: 1500000, currency: 'BYN', assetType: 'vehicle' }).put)
    .concat(NW.createLiability([], { id: 'li1', name: 'Кредит', amountMinor: 400000, currency: 'BYN' }).put);
  const s = NW.summary(recs, O);
  assert.equal(s.cashMinor, 50000);
  assert.equal(s.bankMinor, 90000);
  assert.equal(s.savingsMinor, 320000);
  assert.equal(s.otherAssetsMinor, 1500000);
  assert.equal(s.assetsMinor, 1960000);
  assert.equal(s.liabilitiesMinor, 400000);
  assert.equal(s.netWorthMinor, 1560000);
  assert.equal(s.availableMinor, 140000);
  assert.notEqual(s.availableMinor, s.netWorthMinor);
});

test('net worth: transfers between own accounts do not change it; missing rate is reported', () => {
  const base = [acc('c1', 'cash', 50000), acc('k1', 'card', 100000)];
  const before = NW.summary(base, O).netWorthMinor;
  const moved = base.concat([tx('2026-11-03', 'transfer-out', 20000, '', 'k1'), tx('2026-11-03', 'transfer-in', 20000, '', 'c1')]);
  assert.equal(NW.summary(moved, O).netWorthMinor, before);
  const noRate = NW.summary([acc('u1', 'card', 1000, 'USD')], { currency: 'BYN' });
  assert.deepEqual(noRate.missingCurrencies, ['USD']);
  assert.equal(noRate.netWorthMinor, 0);
});

test('net worth records: validation, update, delete', () => {
  assert.throws(() => NW.createAsset([], { id: 'a', name: '', valueMinor: 1, currency: 'BYN' }), /название/);
  assert.throws(() => NW.createAsset([], { id: 'a', name: 'x', valueMinor: -1, currency: 'BYN' }), /не меньше нуля/);
  assert.throws(() => NW.createLiability([], { id: 'a', name: 'x', amountMinor: 1, currency: 'ZZZ' }), /валюта/);
  const a = NW.createAsset([], { id: 'a1', name: 'Квартира', valueMinor: 100, currency: 'USD', assetType: 'property' }).put;
  assert.equal(NW.update(a, NW.ASSET, 'a1', { valueMinor: 200 }).put[0].valueMinor, 200);
  assert.deepEqual(NW.remove(a, NW.ASSET, 'a1').remove, ['a1']);
  assert.throws(() => NW.remove(a, NW.LIABILITY, 'a1'), /не найдена/);
});
