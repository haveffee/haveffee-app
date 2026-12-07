const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../finance-goals.js');

const goalInput = { id: 'g1', name: 'Ноутбук', targetMinor: 300000, currency: 'BYN', targetDate: '2027-02-10' };
const withGoal = () => G.createGoal([], goalInput).put;
const deposit = (recs, id, minor, date) => recs.concat(G.addMove(recs, { id, goalId: 'g1', direction: 'deposit', amountMinor: minor, date }).put);

test('create goal validates input', () => {
  assert.equal(withGoal()[0].kind, 'fin-goal');
  assert.throws(() => G.createGoal([], Object.assign({}, goalInput, { name: ' ' })), /название/);
  assert.throws(() => G.createGoal([], Object.assign({}, goalInput, { targetMinor: 0 })), /больше нуля/);
  assert.throws(() => G.createGoal([], Object.assign({}, goalInput, { currency: 'XXX' })), /валюта/);
  assert.throws(() => G.createGoal([], Object.assign({}, goalInput, { targetDate: '2027-13-40' })), /Дата/);
  assert.throws(() => G.createGoal(withGoal(), goalInput), /уже создана/);
});

test('deposits and withdrawals update saved amount and history', () => {
  let r = withGoal();
  r = deposit(r, 'm1', 50000, '2026-11-01');
  r = deposit(r, 'm2', 25000, '2026-11-10');
  r = r.concat(G.addMove(r, { id: 'm3', goalId: 'g1', direction: 'withdraw', amountMinor: 10000, date: '2026-11-12' }).put);
  const p = G.progress(r, r[0], '2026-11-13');
  assert.equal(p.savedMinor, 65000);
  assert.equal(p.remainingMinor, 235000);
  assert.equal(p.percent, 21.6); // truncated, never overstated
  assert.deepEqual(p.history.map((m) => m.id), ['m3', 'm2', 'm1']);
});

test('cannot withdraw more than saved; moves are validated', () => {
  const r = deposit(withGoal(), 'm1', 10000, '2026-11-01');
  assert.throws(() => G.addMove(r, { id: 'm2', goalId: 'g1', direction: 'withdraw', amountMinor: 10001, date: '2026-11-02' }), /меньше/);
  assert.throws(() => G.addMove(r, { id: 'm2', goalId: 'g1', direction: 'x', amountMinor: 1, date: '2026-11-02' }), /пополнение или снятие/);
  assert.throws(() => G.addMove(r, { id: 'm2', goalId: 'nope', direction: 'deposit', amountMinor: 1, date: '2026-11-02' }), /не найдена/);
  assert.throws(() => G.addMove(r, { id: 'm1', goalId: 'g1', direction: 'deposit', amountMinor: 1, date: '2026-11-02' }), /уже создана/);
});

test('required savings per day / week / month', () => {
  const r = deposit(withGoal(), 'm1', 100000, '2026-11-01');
  const p = G.progress(r, r[0], '2026-11-13');           // 89 days left, 200000 remaining
  assert.equal(p.daysLeft, 89);
  assert.equal(p.required.dailyMinor, 2248);             // ceil(200000/89)
  assert.equal(p.required.weeklyMinor, 15731);           // ceil(1400000/89)
  assert.equal(p.required.monthlyMinor, 68399);          // ceil(200000*30.4375/89)
});

test('completed and overdue goals', () => {
  let r = deposit(withGoal(), 'm1', 300000, '2026-11-01');
  const done = G.progress(r, r[0], '2026-11-13');
  assert.equal(done.completed, true);
  assert.equal(done.required, null);
  assert.equal(done.percent, 100);
  const late = G.progress(withGoal(), withGoal()[0], '2027-03-01');
  assert.equal(late.overdue, true);
  assert.equal(late.required, null);
  const noDate = G.progress([], Object.assign({}, withGoal()[0], { targetDate: '' }), '2026-11-13');
  assert.equal(noDate.required, null);
});

test('goals never touch accounts: moves are not fin-tx records', () => {
  const r = deposit(withGoal(), 'm1', 100, '2026-11-01');
  assert.ok(r.every((x) => x.kind !== 'fin-tx'));
});

test('update locks currency after deposits; delete removes history', () => {
  const r = deposit(withGoal(), 'm1', 100, '2026-11-01');
  assert.equal(G.updateGoal(r, 'g1', { targetMinor: 400000 }).put[0].targetMinor, 400000);
  assert.throws(() => G.updateGoal(r, 'g1', { currency: 'USD' }), /Валюту/);
  assert.deepEqual(G.deleteGoal(r, 'g1').remove.sort(), ['g1', 'm1']);
  assert.throws(() => G.deleteMove(deposit(r, 'm2', 50, '2026-11-02').concat(G.addMove(deposit(r, 'm2', 50, '2026-11-02'), { id: 'm3', goalId: 'g1', direction: 'withdraw', amountMinor: 150, date: '2026-11-03' }).put), 'm1'), /после него/);
});
