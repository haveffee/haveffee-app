'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../finance-ledger.js');
const V = require('../finance-view.js');
const C = require('../finance-categories.js');
const CSV = require('../finance-csv.js');

const apply = (records, plan) => {
  const gone = new Set(plan.remove);
  const next = records.filter((r) => !gone.has(r.id));
  plan.put.forEach((rec) => { const i = next.findIndex((r) => r.id === rec.id); if (i >= 0) next[i] = rec; else next.push(rec); });
  return next;
};
function world() {
  let r = [];
  r = apply(r, L.createAccount(r, { id: 'a-card', name: 'Карта', type: 'card', currency: 'BYN', openingMinor: 100000 }));
  r = apply(r, L.createAccount(r, { id: 'a-cash', name: 'Наличные', type: 'cash', currency: 'BYN', openingMinor: 5000 }));
  r = apply(r, L.createAccount(r, { id: 'a-usd', name: 'Доллары', type: 'savings', currency: 'USD', openingMinor: 10000 }));
  return r;
}

test('categories: 13 expense + 5 income, unique ids, essential split', () => {
  assert.equal(C.list('expense').length, 13);
  assert.equal(C.list('income').length, 5);
  const ids = [...C.list('expense'), ...C.list('income')].map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(C.isEssential('exp-groceries'), true);
  assert.equal(C.isEssential('exp-fun'), false);
  assert.equal(C.title('nope'), 'Без категории');
  assert.equal(C.find('__proto__'), null);
});

test('csv: BOM, escaping, formula injection guard, decimal comma', () => {
  assert.equal(CSV.amount(123456), '1234,56');
  assert.equal(CSV.amount(5), '0,05');
  assert.equal(CSV.cell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(CSV.cell('a;b'), '"a;b"');
  assert.equal(CSV.cell('say "hi"'), '"say ""hi"""');
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 1250, date: '2026-11-10', time: '09:30', categoryId: 'exp-cafe', title: '-кофе; булка', tags: ['еда'] }));
  const csv = CSV.exportTransactions(L.transactions(r), { accountName: (id) => L.accounts(r).find((a) => a.id === id).name, categoryTitle: C.title });
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], `2026-11-10;09:30;Расход;Наличные;12,50;BYN;Рестораны и кафе;"'-кофе; булка";;еда;;`);
});

test('periods: month, previous month (incl. January), rolling windows, custom, all', () => {
  assert.deepEqual(V.periodRange({ period: 'month' }, '2026-02-14'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(V.periodRange({ period: 'prev' }, '2026-01-05'), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(V.periodRange({ period: '30' }, '2026-03-01'), { from: '2026-01-31', to: '2026-03-01' });
  assert.deepEqual(V.periodRange({ period: 'year' }, '2026-11-13'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(V.periodRange({ period: 'custom', from: '2026-05-01', to: 'bad' }, '2026-11-13'), { from: '2026-05-01' });
  assert.deepEqual(V.periodRange({ period: 'all' }, '2026-11-13'), {});
});

test('buildQuery maps every filter and validates amounts', () => {
  const { query, error } = V.buildQuery({ period: 'month', type: 'transfer', accountId: 'a', categoryId: 'exp-fun', currency: 'USD',
    tag: '#Еда, кафе', text: 'кофе', min: '10', max: '99,5', sortBy: 'amount', sortDir: 'asc' }, '2026-11-13');
  assert.equal(error, '');
  assert.deepEqual(query.types, ['transfer-out', 'transfer-in']);
  assert.deepEqual([query.accountIds, query.categoryIds, query.currencies, query.tags], [['a'], ['exp-fun'], ['USD'], ['еда', 'кафе']]);
  assert.deepEqual([query.minMinor, query.maxMinor, query.sortBy, query.sortDir, query.from, query.to], [1000, 9950, 'amount', 'asc', '2026-11-01', '2026-11-30']);
  assert.match(V.buildQuery({ min: 'abc' }, '2026-11-13').error, /неверно/);
  assert.match(V.buildQuery({ min: '50', max: '10' }, '2026-11-13').error, /больше/);
});

test('currency filter works in the ledger query', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-usd', amountMinor: 100, date: '2026-11-01' }));
  r = apply(r, L.createTransaction(r, { id: 't2', type: 'expense', accountId: 'a-cash', amountMinor: 100, date: '2026-11-01' }));
  assert.deepEqual(L.query(r, { currencies: ['USD'] }).map((t) => t.id), ['t1']);
});

test('accountCards: sorted by type then name, archived separated, live balances', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'expense', accountId: 'a-cash', amountMinor: 1000, date: '2026-11-10' }));
  r = apply(r, L.updateAccount(r, 'a-usd', { archived: true }));
  const cards = V.accountCards(r);
  assert.deepEqual(cards.active.map((c) => c.account.id), ['a-cash', 'a-card']);
  assert.equal(cards.active[0].balanceMinor, 4000);
  assert.equal(cards.active[0].count, 1);
  assert.equal(cards.active[0].lastDate, '2026-11-10');
  assert.deepEqual(cards.archived.map((c) => c.account.id), ['a-usd']);
  assert.deepEqual(V.totalsByCurrency(cards.active), [{ currency: 'BYN', totalMinor: 104000 }]);
});

test('listTotals: per currency, transfers excluded but counted', () => {
  let r = world();
  r = apply(r, L.createTransaction(r, { id: 't1', type: 'income', accountId: 'a-card', amountMinor: 50000, date: '2026-11-01' }));
  r = apply(r, L.createTransaction(r, { id: 't2', type: 'expense', accountId: 'a-card', amountMinor: 2000, date: '2026-11-02' }));
  r = apply(r, L.createTransaction(r, { id: 't3', type: 'expense', accountId: 'a-usd', amountMinor: 700, date: '2026-11-02' }));
  r = apply(r, L.createTransfer(r, { id: 'tr', fromId: 'a-card', toId: 'a-cash', amountMinor: 9999, date: '2026-11-03' }));
  const totals = V.listTotals(L.query(r, {}));
  assert.equal(totals.transfers, 2);
  assert.deepEqual(totals.currencies.map((c) => [c.currency, c.incomeMinor, c.expenseMinor, c.netMinor]), [['BYN', 50000, 2000, 48000], ['USD', 0, 700, -700]].sort((a, b) => totals.currencies.findIndex((c) => c.currency === a[0]) - totals.currencies.findIndex((c) => c.currency === b[0])));
});

test('groupByDate keeps day groups for date sort only', () => {
  const list = [{ date: '2026-11-03' }, { date: '2026-11-03' }, { date: '2026-11-01' }];
  assert.deepEqual(V.groupByDate(list, 'date').map((g) => [g.date, g.items.length]), [['2026-11-03', 2], ['2026-11-01', 1]]);
  assert.equal(V.groupByDate(list, 'amount').length, 1);
});

test('form parsing: friendly errors, defaults and category/type consistency', () => {
  const ok = { type: 'expense', accountId: 'a', amount: '12,5', date: '2026-11-10', categoryId: '', title: 'x', tags: 'a, b' };
  const parsed = V.parseTransactionForm(ok);
  assert.equal(parsed.amountMinor, 1250);
  assert.equal(parsed.categoryId, 'exp-other');
  assert.equal(V.parseTransactionForm({ ...ok, type: 'income' }).categoryId, 'inc-other');
  assert.throws(() => V.parseTransactionForm({ ...ok, amount: '0' }), /больше нуля/);
  assert.throws(() => V.parseTransactionForm({ ...ok, amount: '-5' }), /больше нуля/);
  assert.throws(() => V.parseTransactionForm({ ...ok, date: '' }), /дату/);
  assert.throws(() => V.parseTransactionForm({ ...ok, categoryId: 'inc-salary' }), /категорию/);
  assert.equal(V.parseTransferForm({ fromId: 'a', toId: 'b', amount: '100', toAmount: '31,25', date: '2026-11-10' }).toAmountMinor, 3125);
  assert.throws(() => V.parseTransferForm({ fromId: 'a', toId: 'b', amount: '', date: '2026-11-10' }), /перевода/);
  assert.equal(V.parseAccountForm({ name: 'X', type: 'card', currency: 'BYN', opening: '-150,50' }).openingMinor, -15050);
  assert.equal(V.parseAccountForm({ name: 'X', type: 'card', currency: 'BYN', opening: '' }).openingMinor, 0);
  assert.throws(() => V.parseAccountForm({ name: 'X', type: 'card', currency: 'BYN', opening: 'abc' }), /неверно/);
});
