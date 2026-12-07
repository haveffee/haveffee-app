const test = require('node:test');
const assert = require('node:assert/strict');
const Cal = require('../finance-calendar.js');
const L = require('../finance-ledger.js');
const R = require('../finance-recurring.js');

const O = { currency: 'BYN', rates: { base: 'BYN', date: '2026-11-13', values: { USD: '3.2' } } };
const TODAY = '2026-11-13';
const acc = (id) => ({ id, kind: 'fin-account', month: '2000-06', name: id, type: 'card', currency: 'BYN', openingMinor: 100000, archived: false });
let base = [acc('a1'), acc('a2')];
const add = (plan) => { base = base.concat(plan.put); };
const tx = (id, type, date, minor, extra = {}) => L.createTransaction(base, Object.assign({ id, type, accountId: 'a1', amountMinor: minor, date, categoryId: type === 'income' ? 'inc-salary' : 'exp-groceries' }, extra));

add(tx('e1', 'expense', '2026-11-02', 2000, { time: '18:30', title: 'Ужин' }));
add(tx('e2', 'expense', '2026-11-02', 500, { time: '09:00', title: 'Кофе' }));
add(tx('i1', 'income', '2026-11-05', 100000));
add(L.createTransfer(base, { id: 'tr1', fromId: 'a1', toId: 'a2', amountMinor: 5000, date: '2026-11-04' }));
add({ put: [{ id: 'gm1', kind: 'fin-goal-move', month: '2026-11', goalId: 'g1', direction: 'deposit', amountMinor: 3000, currency: 'BYN', date: '2026-11-04', note: '' }] });
add(R.createRecurring(base, { id: 'r1', title: 'Музыка', txType: 'expense', amountMinor: 1500, accountId: 'a1', categoryId: 'exp-subscriptions', frequency: 'monthly', startDate: '2026-11-20' }));

test('month grid: Monday-first weeks cover the month, today and out-of-month days are marked', () => {
  const g = Cal.monthGrid(base, '2026-11', TODAY, O);
  assert.equal(g.weeks.length, 6);
  assert.ok(g.weeks.every((w) => w.length === 7));
  assert.equal(g.weeks[0][0].date, '2026-10-26');
  assert.equal(g.weeks[0][0].inMonth, false);
  const flat = g.weeks.flat();
  assert.equal(flat.find((c) => c.date === TODAY).isToday, true);
  assert.equal(flat.filter((c) => c.isToday).length, 1);
  assert.equal(flat.find((c) => c.date === '2026-11-02').expenseMinor, 2500);
  assert.equal(flat.find((c) => c.date === '2026-11-05').incomeMinor, 100000);
});

test('month totals count only real income/expense: no transfers, goal moves or planned payments', () => {
  const g = Cal.monthGrid(base, '2026-11', TODAY, O);
  assert.equal(g.incomeMinor, 100000);
  assert.equal(g.expenseMinor, 2500);
  const d4 = g.weeks.flat().find((c) => c.date === '2026-11-04');
  assert.equal(d4.expenseMinor, 0);
  assert.equal(d4.hasTransfer, true);
  assert.equal(d4.hasGoal, true);
  const d20 = g.weeks.flat().find((c) => c.date === '2026-11-20');
  assert.equal(d20.hasPlanned, true);
  assert.equal(d20.expenseMinor, 0);
});

test('a transfer is one entry with both accounts', () => {
  const day = Cal.dayView(base, '2026-11-04', TODAY, O);
  const transfers = day.entries.filter((e) => e.type === 'transfer');
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].fromAccountId, 'a1');
  assert.equal(transfers[0].toAccountId, 'a2');
  assert.equal(transfers[0].amountMinor, 5000);
  assert.deepEqual(day.entries.map((e) => e.type), ['transfer', 'goal']);
});

test('day view lists everything of the day in a stable order', () => {
  const day = Cal.dayView(base, '2026-11-02', TODAY, O);
  assert.deepEqual(day.entries.map((e) => e.title), ['Кофе', 'Ужин']);
  assert.equal(day.count, 2);
  assert.equal(day.expenseMinor, 2500);
  assert.equal(Cal.dayView(base, '2026-11-10', TODAY, O).count, 0);
});

test('planned payments appear on their dates and are labelled with their type', () => {
  const day = Cal.dayView(base, '2026-11-20', TODAY, O);
  assert.equal(day.entries.length, 1);
  assert.equal(day.entries[0].type, 'planned');
  assert.equal(day.entries[0].plannedType, 'expense');
  assert.equal(day.entries[0].title, 'Музыка');
  assert.equal(Cal.dayView(base, '2026-12-20', TODAY, O).entries[0].type, 'planned');
  assert.equal(Cal.dayView(base, '2026-11-19', TODAY, O).count, 0);
});

test('week view covers Monday to Sunday with totals', () => {
  const w = Cal.weekView(base, '2026-11-03', TODAY, O);
  assert.equal(w.from, '2026-11-02');
  assert.equal(w.to, '2026-11-08');
  assert.equal(w.days.length, 7);
  assert.equal(w.expenseMinor, 2500);
  assert.equal(w.incomeMinor, 100000);
});

test('deleting a transaction removes it from the calendar immediately', () => {
  const without = base.filter((r) => r.id !== 'e1');
  assert.equal(Cal.dayView(without, '2026-11-02', TODAY, O).expenseMinor, 500);
});


test('every planned entry carries its own date (the UI needs it to offer Подтвердить / Пропустить on the due day)', () => {
  const d20 = Cal.dayView(base, '2026-11-20', TODAY, O).entries[0];
  assert.equal(d20.date, '2026-11-20');
  assert.equal(d20.recurringId, 'r1');
  const dec = Cal.dayView(base, '2026-12-20', TODAY, O).entries[0];
  assert.equal(dec.date, '2026-12-20');
  // the next occurrence is the one that can be confirmed: its date equals the recurring record's nextDate
  assert.equal(d20.date, R.find(base, 'r1').nextDate);
  assert.notEqual(dec.date, R.find(base, 'r1').nextDate);
});
