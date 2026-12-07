'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../finance-money.js');
const L = require('../finance-ledger.js');

const apply = (records, plan) => {
  const gone = new Set(plan.remove);
  const next = records.filter((r) => !gone.has(r.id));
  plan.put.forEach((rec) => { const i = next.findIndex((r) => r.id === rec.id); if (i >= 0) next[i] = rec; else next.push(rec); });
  return next;
};
const RATES = { base: 'BYN', date: '2026-11-12', values: { USD: '3.2', EUR: '3.5' } };
const MONTH = { from: '2026-11-01', to: '2026-11-30' };

function world() {
  let r = [];
  r = apply(r, L.createAccount(r, { id: 'a-cash', name: 'Наличные', type: 'cash', currency: 'BYN', openingMinor: 20000 }));
  r = apply(r, L.createAccount(r, { id: 'a-card', name: 'Карта', type: 'card', currency: 'BYN', openingMinor: 100000 }));
  r = apply(r, L.createAccount(r, { id: 'a-usd', name: 'Доллары', type: 'savings', currency: 'USD', openingMinor: 10000 }));
  return r;
}

test('money: exact parsing, no float errors', () => {
  assert.equal(money.parseAmount('12,5'), 1250);
  assert.equal(money.parseAmount('1 234.56'), 123456);
  assert.equal(money.parseAmount('0.1') + money.parseAmount('0.2'), money.parseAmount('0.3'));
  assert.equal(money.parseAmount('1.005'), 101);
  assert.equal(money.parseAmount('-5'), null);
  assert.equal(money.parseAmount('abc'), null);
  assert.equal(money.format(123456, 'BYN'), '1\u00a0234,56\u00a0BYN');
});

test('money: allocate keeps the total, convert uses rates and rounds half up', () => {
  assert.deepEqual(money.allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.equal(money.convert(10000, 'USD', 'BYN', RATES), 32000);
  assert.equal(money.convert(32000, 'BYN', 'USD', RATES), 10000);
  assert.equal(money.convert(100, 'PLN', 'BYN', RATES), null);
  assert.equal(money.convert(500, 'BYN', 'BYN', null), 500);
});

test('accounts: validation and unique names per currency', () => {
  const r = world();
  assert.throws(() => L.createAccount(r, { id: 'x', name: '', type: 'cash', currency: 'BYN' }), { code: 'name' });
  assert.throws(() => L.createAccount(r, { id: 'x', name: 'Карта', type: 'card', currency: 'BYN' }), { code: 'name-taken' });
  assert.throws(() => L.createAccount(r, { id: 'a-cash', name: 'Другой', type: 'cash', currency: 'BYN' }), { code: 'duplicate' });
  assert.throws(() => L.createAccount(r, { id: 'x', name: 'Z', type: 'cash', currency: 'JPY' }), { code: 'currency' });
});

test('end to end: expense 50 BYN groceries from cash updates every figure', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'income', accountId: 'a-card', amountMinor: 200000, date: '2026-11-03', categoryId: 'salary' }));
  r = apply(r, L.createTransaction(r, { id: 't2', type: 'expense', accountId: 'a-cash', amountMinor: 5000, date: '2026-11-10', categoryId: 'groceries', title: 'Евроопт' }));
  assert.equal(L.accountBalance(r, 'a-cash'), 15000);
  assert.equal(L.accountBalance(r, 'a-card'), 300000);
  assert.equal(L.totalBalance(r, { currency: 'BYN', rates: RATES }).totalMinor, 15000 + 300000 + 32000);
  const s = L.summary(r, MONTH, { currency: 'BYN', rates: RATES });
  assert.deepEqual([s.incomeMinor, s.expenseMinor, s.netMinor, s.count], [200000, 5000, 195000, 2]);
  const cats = L.byCategory(r, MONTH, { currency: 'BYN' });
  assert.equal(cats.items[0].categoryId, 'groceries');
  assert.equal(cats.items[0].sharePercent, 100);
  assert.equal(L.query(r, { text: 'евро' }).length, 1);
});

test('transfer: moves money between accounts but is not income or expense', () => {
  let r = world();
  r = apply(r, L.createTransfer(r, { id: 'tr1', fromId: 'a-card', toId: 'a-cash', amountMinor: 10000, date: '2026-11-05' }));
  assert.equal(L.accountBalance(r, 'a-card'), 90000);
  assert.equal(L.accountBalance(r, 'a-cash'), 30000);
  assert.equal(L.totalBalance(r, { currency: 'BYN', rates: RATES }).totalMinor, 90000 + 30000 + 32000);
  const s = L.summary(r, MONTH, { currency: 'BYN' });
  assert.deepEqual([s.incomeMinor, s.expenseMinor, s.count], [0, 0, 0]);
  assert.equal(L.transactions(r).length, 2);
  assert.equal(L.transactions(r)[0].transferId, 'tr1');
});

test('transfer: validation, cross-currency rate, duplicate protection', () => {
  const r = world();
  assert.throws(() => L.createTransfer(r, { id: 'x', fromId: 'a-cash', toId: 'a-cash', amountMinor: 1, date: '2026-11-05' }), { code: 'same-account' });
  assert.throws(() => L.createTransfer(r, { id: 'x', fromId: 'a-card', toId: 'a-usd', amountMinor: 3200, date: '2026-11-05' }), { code: 'rate-missing' });
  const plan = L.createTransfer(r, { id: 'x', fromId: 'a-card', toId: 'a-usd', amountMinor: 3200, date: '2026-11-05' }, RATES);
  assert.equal(plan.put[0].amountMinor, 3200);
  assert.equal(plan.put[1].amountMinor, 1000);
  assert.equal(plan.put[1].currency, 'USD');
  const manual = L.createTransfer(r, { id: 'y', fromId: 'a-card', toId: 'a-usd', amountMinor: 3300, toAmountMinor: 1000, date: '2026-11-05' });
  assert.equal(manual.put[1].amountMinor, 1000);
  const done = apply(r, plan);
  assert.throws(() => L.createTransfer(done, { id: 'x', fromId: 'a-card', toId: 'a-usd', amountMinor: 3200, date: '2026-11-05' }, RATES), { code: 'duplicate' });
});

test('transactions: validation and double-submit protection', () => {
  let r = world();
  const input = { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 100, date: '2026-11-10' };
  assert.throws(() => L.createTransaction(r, { ...input, amountMinor: 0 }), { code: 'amount' });
  assert.throws(() => L.createTransaction(r, { ...input, amountMinor: 1.5 }), { code: 'amount' });
  assert.throws(() => L.createTransaction(r, { ...input, date: '2026-02-30' }), { code: 'date' });
  assert.throws(() => L.createTransaction(r, { ...input, time: '25:00' }), { code: 'time' });
  assert.throws(() => L.createTransaction(r, { ...input, accountId: 'nope' }), { code: 'account-missing' });
  r = apply(r, L.createTransaction(r, input));
  assert.throws(() => L.createTransaction(r, input), { code: 'duplicate' });
});

test('edit: amount change updates balance; date in another month re-keys the record', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 5000, date: '2026-11-10', tags: ['Еда', '#еда', 'кафе'] }));
  assert.deepEqual(L.transactions(r)[0].tags, ['еда', 'кафе']);
  r = apply(r, L.updateTransaction(r, 't1', { amountMinor: 7000 }));
  assert.equal(L.accountBalance(r, 'a-cash'), 13000);
  const plan = L.updateTransaction(r, 't1', { date: '2026-10-31' });
  assert.equal(plan.remove[0], 't1');
  assert.notEqual(plan.put[0].id, 't1');
  assert.equal(plan.put[0].month, '2026-10');
  r = apply(r, plan);
  assert.equal(L.transactions(r).length, 1);
  assert.equal(L.accountBalance(r, 'a-cash'), 13000);
  assert.equal(L.summary(r, MONTH, { currency: 'BYN' }).expenseMinor, 0);
});

test('edit/delete transfer touches both halves, even across months', () => {
  let r = world();
  r = apply(r, L.createTransfer(r, { id: 'tr1', fromId: 'a-card', toId: 'a-cash', amountMinor: 10000, date: '2026-11-05' }));
  r = apply(r, L.updateTransaction(r, 'tr1:out', { amountMinor: 4000 }));
  assert.equal(L.accountBalance(r, 'a-card'), 96000);
  assert.equal(L.accountBalance(r, 'a-cash'), 24000);
  r = apply(r, L.updateTransaction(r, 'tr1:in', { date: '2026-12-01' }));
  assert.deepEqual(L.transactions(r).map((t) => t.month), ['2026-12', '2026-12']);
  const id = L.transactions(r)[0].id;
  r = apply(r, L.deleteTransaction(r, id));
  assert.equal(L.transactions(r).length, 0);
  assert.equal(L.accountBalance(r, 'a-card'), 100000);
});

test('duplicate copies an operation; transfers cannot be duplicated this way', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 900, date: '2026-11-10', title: 'Кофе', categoryId: 'cafe' }));
  r = apply(r, L.duplicateTransaction(r, 't1', 't2', { date: '2026-11-11' }));
  const copy = L.transactions(r).find((t) => t.id === 't2');
  assert.deepEqual([copy.title, copy.categoryId, copy.date, copy.amountMinor], ['Кофе', 'cafe', '2026-11-11', 900]);
  r = apply(r, L.createTransfer(r, { id: 'tr', fromId: 'a-card', toId: 'a-cash', amountMinor: 100, date: '2026-11-11' }));
  assert.throws(() => L.duplicateTransaction(r, 'tr:out', 'z'), { code: 'transfer-duplicate' });
});

test('query: filters, search and sorting; bulk delete', () => {
  let r = world();
  [['t1', 'expense', 'a-cash', 500, '2026-11-01', 'food', 'Хлеб', 'утро'], ['t2', 'expense', 'a-card', 9000, '2026-11-02', 'fun', 'Кино', 'вечер'],
    ['t3', 'income', 'a-card', 50000, '2026-11-03', 'job', 'Аванс', '']].forEach(([id, type, accountId, amountMinor, date, categoryId, title, tg]) => {
    r = apply(r, L.createTransaction(r, { id, type, accountId, amountMinor, date, categoryId, title, tags: tg }));
  });
  assert.deepEqual(L.query(r, { types: ['expense'] }).map((t) => t.id), ['t2', 't1']);
  assert.deepEqual(L.query(r, { accountIds: ['a-cash'] }).map((t) => t.id), ['t1']);
  assert.deepEqual(L.query(r, { minMinor: 1000, maxMinor: 10000 }).map((t) => t.id), ['t2']);
  assert.deepEqual(L.query(r, { tags: ['вечер'] }).map((t) => t.id), ['t2']);
  assert.deepEqual(L.query(r, { from: '2026-11-02', to: '2026-11-02' }).map((t) => t.id), ['t2']);
  assert.deepEqual(L.query(r, { sortBy: 'amount', sortDir: 'asc' }).map((t) => t.id), ['t1', 't2', 't3']);
  assert.deepEqual(L.query(r, { sortBy: 'category', sortDir: 'asc' }).map((t) => t.categoryId), ['food', 'fun', 'job']);
  r = apply(r, L.deleteMany(r, ['t1', 't2']));
  assert.deepEqual(L.transactions(r).map((t) => t.id), ['t3']);
});

test('account currency is locked after the first operation; archived accounts reject new operations', () => {
  let r = world();
  r = apply(r, L.updateAccount(r, 'a-usd', { currency: 'EUR' }));
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 100, date: '2026-11-10' }));
  assert.throws(() => L.updateAccount(r, 'a-cash', { currency: 'USD' }), { code: 'currency-locked' });
  r = apply(r, L.updateAccount(r, 'a-cash', { archived: true }));
  assert.throws(() => L.createTransaction(r, { id: 't2', type: 'expense', accountId: 'a-cash', amountMinor: 100, date: '2026-11-10' }), { code: 'account-archived' });
});

test('missing exchange rates are reported instead of being guessed', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-usd', amountMinor: 1000, date: '2026-11-10' }));
  const s = L.summary(r, MONTH, { currency: 'BYN' });
  assert.deepEqual(s.missingCurrencies, ['USD']);
  assert.equal(s.expenseMinor, 0);
});

test('backup: ledger records survive export -> parse and broken ones are rejected', () => {
  const backup = require('../assistant-backup.js');
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 5000, date: '2026-11-10', categoryId: 'food' }));
  r = apply(r, L.createTransfer(r, { id: 'tr1', fromId: 'a-card', toId: 'a-cash', amountMinor: 10000, date: '2026-11-05' }));
  const byId = Object.fromEntries(r.map((rec) => [rec.id, rec]));
  const text = JSON.stringify(backup.create(byId, { exportedAt: '2026-11-12T10:00:00.000Z' }));
  const parsed = backup.parse(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.records.length, r.length);
  assert.equal(L.accountBalance(parsed.records, 'a-cash'), 20000 - 5000 + 10000);
  const bad = JSON.parse(text);
  bad.records.find((rec) => rec.id === 't1').amountMinor = 12.5;
  assert.equal(backup.parse(JSON.stringify(bad)).ok, false);
});
