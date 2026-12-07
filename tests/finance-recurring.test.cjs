const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../finance-recurring.js');
const L = require('../finance-ledger.js');

const acc = { id: 'a1', kind: 'fin-account', month: '2000-06', name: 'Карта', type: 'card', currency: 'BYN', openingMinor: 100000, archived: false };
const base = { id: 'r1', title: 'Музыка', txType: 'expense', amountMinor: 1500, accountId: 'a1', categoryId: 'exp-subscriptions',
  frequency: 'monthly', startDate: '2026-09-15', mode: 'confirm', subscription: true };
const apply = (recs, plan) => {
  const byId = new Map(recs.map((r) => [r.id, r]));
  plan.put.forEach((r) => byId.set(r.id, r));
  plan.remove.forEach((id) => byId.delete(id));
  return [...byId.values()];
};
const withRec = (over) => apply([acc], R.createRecurring([acc], Object.assign({}, base, over)));

test('create validates and starts at startDate', () => {
  const rec = R.createRecurring([acc], base).put[0];
  assert.equal(rec.nextDate, '2026-09-15');
  assert.equal(rec.anchorDay, 15);
  assert.equal(rec.currency, 'BYN');
  assert.equal(rec.mode, 'confirm');
  assert.throws(() => R.createRecurring([acc], Object.assign({}, base, { amountMinor: 0 })), /больше нуля/);
  assert.throws(() => R.createRecurring([acc], Object.assign({}, base, { accountId: 'x' })), /счёт/);
  assert.throws(() => R.createRecurring([acc], Object.assign({}, base, { frequency: 'hourly' })), /периодичность/);
  assert.throws(() => R.createRecurring([acc], Object.assign({}, base, { startDate: '2026-02-30' })), /Дата/);
  assert.throws(() => R.createRecurring([acc], Object.assign({}, base, { endDate: '2026-01-01' })), /окончания/);
});

test('schedule math: month-end clamping keeps the anchor day', () => {
  assert.equal(R.nextAfter('2026-01-31', 'monthly', 1, 31), '2026-02-28');
  assert.equal(R.nextAfter('2026-02-28', 'monthly', 1, 31), '2026-03-31');
  assert.equal(R.nextAfter('2028-01-31', 'monthly', 1, 31), '2028-02-29');
  assert.equal(R.nextAfter('2028-02-29', 'yearly', 1, 29), '2029-02-28');
  assert.equal(R.nextAfter('2026-12-15', 'monthly', 1, 15), '2027-01-15');
  assert.equal(R.nextAfter('2026-11-13', 'weekly', 2, 13), '2026-11-27');
  assert.equal(R.nextAfter('2026-11-13', 'daily', 3, 13), '2026-11-16');
});

test('confirm posts one transaction, advances the date, and updates the account', () => {
  const recs = withRec({});
  const plan = R.confirm(recs, 'r1');
  const tx = plan.put.find((r) => r.kind === 'fin-tx');
  assert.equal(tx.date, '2026-09-15');
  assert.equal(tx.amountMinor, 1500);
  assert.equal(tx.recurringId, 'r1');
  assert.equal(tx.categoryId, 'exp-subscriptions');
  const after = apply(recs, plan);
  assert.equal(R.find(after, 'r1').nextDate, '2026-10-15');
  assert.equal(L.accountBalance(after, 'a1'), 98500);
});

test('an occurrence can never be posted twice', () => {
  const recs = withRec({});
  const after = apply(recs, R.confirm(recs, 'r1'));
  const stale = after.map((r) => (r.id === 'r1' ? Object.assign({}, r, { nextDate: '2026-09-15' }) : r));
  assert.throws(() => R.confirm(stale, 'r1'), /уже проведён/);
});

test('nothing is posted before its date', () => {
  const recs = withRec({ mode: 'auto', startDate: '2026-12-01' });
  assert.deepEqual(R.autoPost(recs, '2026-11-30').put, []);
  assert.throws(() => R.confirm(withRec({ startDate: '2026-12-01' }), 'r1', { today: '2026-11-13' }), /ещё не наступила/);
});

test('confirm-mode payments are never posted automatically, but show as due', () => {
  const recs = withRec({ mode: 'confirm' });
  assert.deepEqual(R.autoPost(recs, '2026-11-20').put, []);
  assert.equal(R.due(recs, '2026-11-20').length, 1);
  assert.equal(R.due(recs, '2026-09-14').length, 0);
});

test('autoPost catches up arrived dates only and is idempotent', () => {
  const recs = withRec({ mode: 'auto' });
  const plan = R.autoPost(recs, '2026-11-20');
  const txs = plan.put.filter((r) => r.kind === 'fin-tx');
  assert.deepEqual(txs.map((t) => t.date), ['2026-09-15', '2026-10-15', '2026-11-15']);
  const after = apply(recs, plan);
  assert.equal(R.find(after, 'r1').nextDate, '2026-12-15');
  assert.deepEqual(R.autoPost(after, '2026-11-20').put, []);
  assert.equal(L.accountBalance(after, 'a1'), 100000 - 3 * 1500);
});

test('skip advances without a transaction; end date deactivates', () => {
  const recs = withRec({ endDate: '2026-10-20' });
  const skipped = apply(recs, R.skip(recs, 'r1'));
  assert.equal(R.find(skipped, 'r1').nextDate, '2026-10-15');
  assert.ok(skipped.every((r) => r.kind !== 'fin-tx'));
  const done = apply(skipped, R.skip(skipped, 'r1'));
  assert.equal(R.find(done, 'r1').active, false);
  assert.deepEqual(R.due(done, '2027-01-01'), []);
});

test('upcoming lists planned operations in a window, sorted, active only', () => {
  const recs = withRec({});
  const second = apply(recs, R.createRecurring(recs, { id: 'r2', title: 'Аренда', txType: 'expense', amountMinor: 50000,
    accountId: 'a1', frequency: 'monthly', startDate: '2026-09-01', mode: 'confirm' }));
  const list = R.upcoming(second, '2026-11-01', '2026-12-31');
  assert.deepEqual(list.map((x) => x.date + ':' + x.recurringId), ['2026-11-01:r2', '2026-11-15:r1', '2026-12-01:r2', '2026-12-15:r1']);
  const off = apply(second, R.updateRecurring(second, 'r2', { active: false }));
  assert.ok(R.upcoming(off, '2026-11-01', '2026-12-31').every((x) => x.recurringId === 'r1'));
});

test('monthly cost equivalent', () => {
  const m = (frequency, amountMinor, interval = 1) => R.monthlyMinor({ frequency, amountMinor, interval });
  assert.equal(m('weekly', 1000), 4333);
  assert.equal(m('yearly', 12000), 1000);
  assert.equal(m('monthly', 1000, 2), 500);
  assert.equal(m('daily', 100), 3044);
});

test('update keeps schedule; delete keeps posted history', () => {
  const recs = withRec({});
  const posted = apply(recs, R.confirm(recs, 'r1'));
  const updated = R.updateRecurring(posted, 'r1', { amountMinor: 1800, mode: 'auto' }).put[0];
  assert.equal(updated.nextDate, '2026-10-15');
  assert.equal(updated.amountMinor, 1800);
  const removed = apply(posted, R.deleteRecurring(posted, 'r1'));
  assert.ok(removed.some((r) => r.kind === 'fin-tx'));
  assert.equal(R.find(removed, 'r1'), null);
});
