const test = require('node:test');
const assert = require('node:assert/strict');
const backup = require('../assistant-backup.js');
const NW = require('../finance-networth.js');
const G = require('../finance-goals.js');
const B = require('../finance-budgets.js');
const R = require('../finance-recurring.js');
const L = require('../finance-ledger.js');

function world() {
  let r = [{ id: 'a1', kind: 'fin-account', month: '2000-06', name: 'Карта', type: 'card', currency: 'BYN', openingMinor: 100000, archived: false }];
  const add = (plan) => { r = r.concat(plan.put); };
  add(L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a1', amountMinor: 5000, date: '2026-11-10', categoryId: 'exp-groceries' }));
  add(NW.createAsset(r, { id: 'as1', name: 'Автомобиль', valueMinor: 1500000, currency: 'BYN', assetType: 'vehicle' }));
  add(NW.createLiability(r, { id: 'li1', name: 'Кредит', amountMinor: 400000, currency: 'BYN', note: 'ремонт' }));
  add(G.createGoal(r, { id: 'g1', name: 'Отпуск', targetMinor: 300000, currency: 'BYN', targetDate: '2027-06-01' }));
  add(G.addMove(r, { id: 'm1', goalId: 'g1', direction: 'deposit', amountMinor: 10000, date: '2026-11-11' }));
  add(B.createBudget(r, { id: 'b1', scope: 'total', period: 'month', limitMinor: 80000, currency: 'BYN' }));
  add(R.createRecurring(r, { id: 'r1', title: 'Музыка', txType: 'expense', amountMinor: 1500, accountId: 'a1', frequency: 'monthly', startDate: '2026-11-20' }));
  return r;
}
const roundTrip = (records) => backup.parse(JSON.stringify(backup.create(Object.fromEntries(records.map((x) => [x.id, x])), { exportedAt: '2026-11-14T10:00:00.000Z' })));

test('every finance record kind survives export and restore, including assets and debts', () => {
  const r = world();
  const parsed = roundTrip(r);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.records.length, r.length);
  const kinds = new Set(parsed.records.map((x) => x.kind));
  ['fin-account', 'fin-tx', 'fin-asset', 'fin-liability', 'fin-goal', 'fin-goal-move', 'fin-budget', 'fin-recurring'].forEach((k) => assert.ok(kinds.has(k), k));
  const restored = NW.summary(parsed.records, { currency: 'BYN' });
  assert.equal(restored.netWorthMinor, NW.summary(r, { currency: 'BYN' }).netWorthMinor);
  assert.equal(restored.liabilitiesMinor, 400000);
});

test('broken asset and debt records are rejected by the backup validator', () => {
  const text = JSON.stringify(backup.create(Object.fromEntries(world().map((x) => [x.id, x])), { exportedAt: '2026-11-14T10:00:00.000Z' }));
  function broken(id, mutate) {
    const copy = JSON.parse(text);
    mutate(copy.records.find((x) => x.id === id));
    return backup.parse(JSON.stringify(copy));
  }
  assert.equal(broken('as1', (x) => { x.valueMinor = 12.5; }).ok, false);
  assert.equal(broken('as1', (x) => { x.valueMinor = -1; }).ok, false);
  assert.equal(broken('as1', (x) => { x.month = '2026-11'; }).ok, false);
  assert.equal(broken('as1', (x) => { x.currency = 'XXX'; }).ok, false);
  assert.equal(broken('as1', (x) => { x.name = ''; }).ok, false);
  assert.equal(broken('li1', (x) => { x.amountMinor = '400000'; }).ok, false);
  assert.equal(broken('li1', (x) => { x.name = 'x'.repeat(81); }).ok, false);
  assert.equal(broken('li1', (x) => { x.note = 'ok'; }).ok, true);
});


test('accounts and transactions in every supported currency (BYN, USD, EUR, RUB, PLN) can be backed up and restored', () => {
  ['BYN', 'USD', 'EUR', 'RUB', 'PLN'].forEach((currency) => {
    let r = [{ id: 'a1', kind: 'fin-account', month: '2000-06', name: 'Счёт', type: 'card', currency, openingMinor: 1000, archived: false }];
    r = r.concat(L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a1', amountMinor: 100, date: '2026-11-10', categoryId: 'exp-groceries' }).put);
    const parsed = roundTrip(r);
    assert.equal(parsed.ok, true, currency + ': ' + JSON.stringify(parsed.errors));
    assert.equal(parsed.records.find((x) => x.id === 'a1').currency, currency);
    assert.equal(parsed.records.find((x) => x.id === 't1').currency, currency);
  });
  const bad = JSON.parse(JSON.stringify(backup.create({ a: { id: 'a', kind: 'fin-account', month: '2000-06', name: 'x', type: 'card', currency: 'BYN', openingMinor: 0, archived: false } }, { exportedAt: '2026-11-14T10:00:00.000Z' })));
  bad.records[0].currency = 'GBP';
  assert.equal(backup.parse(JSON.stringify(bad)).ok, false, 'an unsupported currency is still rejected');
});
