const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../finance-tools.js');
const R = require('../finance-recurring.js');
const L = require('../finance-ledger.js');

const TODAY = '2026-12-10';
const card = { id: 'a1', kind: 'fin-account', month: '2000-06', name: 'Карта', type: 'card', currency: 'BYN', openingMinor: 100000, archived: false };
const savings = { id: 'a2', kind: 'fin-account', month: '2000-06', name: 'Накопительный', type: 'savings', currency: 'BYN', openingMinor: 50000, archived: false };
const usd = { id: 'a3', kind: 'fin-account', month: '2000-06', name: 'Доллары', type: 'card', currency: 'USD', openingMinor: 10000, archived: false };
const archived = { id: 'a4', kind: 'fin-account', month: '2000-06', name: 'Старая', type: 'card', currency: 'BYN', openingMinor: 99999, archived: true };
const RATES = { base: 'BYN', date: TODAY, values: { USD: '3.0000' } };
const apply = (recs, plan) => {
  const byId = new Map(recs.map((r) => [r.id, r]));
  plan.put.forEach((r) => byId.set(r.id, r));
  plan.remove.forEach((id) => byId.delete(id));
  return [...byId.values()];
};
const recBase = { txType: 'expense', accountId: 'a1', categoryId: 'exp-subscriptions', frequency: 'monthly', mode: 'confirm', subscription: false };
const addRec = (records, over) => apply(records, R.createRecurring(records, Object.assign({}, recBase, over)));
const spend = (records, id, amountMinor, date) => apply(records, L.createTransaction(records, { id, type: 'expense', accountId: 'a1', amountMinor, date, categoryId: 'exp-groceries' }));
const opts = { currency: 'BYN', rates: null, today: TODAY, endDate: '2026-12-31' };

/* ---------------------------------------------------------------- dates */
test('addMonths keeps the day number and clamps to the end of a shorter month', () => {
  assert.equal(T.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(T.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(T.addMonths('2026-12-15', 2), '2027-02-15');
  assert.equal(T.addMonths('2026-12-15', 0), '2026-12-15');
  assert.equal(T.endOfMonth('2026-12-10'), '2026-12-31');
  assert.equal(T.endOfMonth('2028-02-10'), '2028-02-29');
  assert.equal(T.daysBetween('2026-12-10', '2026-12-31'), 21);
});

/* ---------------------------------------------------------- daily budget */
test('daily budget: spendable money minus planned payments, split over the days left (today included)', () => {
  let r = [card, savings];
  r = addRec(r, { id: 'p1', title: 'Интернет', amountMinor: 3000, startDate: '2026-12-15' });
  r = addRec(r, { id: 'p2', title: 'Зарплата', txType: 'income', categoryId: 'inc-salary', amountMinor: 50000, startDate: '2026-12-20' });
  const b = T.dailyBudget(r, opts);
  assert.equal(b.availableMinor, 100000, 'the savings account is not spendable money');
  assert.equal(b.plannedExpenseMinor, 3000);
  assert.equal(b.plannedIncomeMinor, 50000, 'planned income is reported but not counted');
  assert.equal(b.freeMinor, 97000);
  assert.equal(b.days, 22);
  assert.equal(b.dailyMinor, 4409);               // floor(97000 / 22)
  assert.equal(b.weeklyMinor, 30863);             // floor(97000 * 7 / 22)
  assert.equal(b.status, 'ok');
  assert.deepEqual(b.missingCurrencies, []);
});

test('daily budget: archived accounts are ignored and an overdue unconfirmed payment is reserved', () => {
  let r = [card, archived];
  r = addRec(r, { id: 'late', title: 'Аренда', amountMinor: 20000, startDate: '2026-12-01' });
  const b = T.dailyBudget(r, opts);
  assert.equal(b.availableMinor, 100000);
  assert.equal(b.plannedExpenseMinor, 20000);
  assert.equal(b.overdueCount, 1);
  assert.equal(b.freeMinor, 80000);
});

test('daily budget: a payment after the end date is not reserved', () => {
  const r = addRec([card], { id: 'later', title: 'Январь', amountMinor: 20000, startDate: '2027-01-05' });
  assert.equal(T.dailyBudget(r, opts).plannedExpenseMinor, 0);
});

test('daily budget compares with the real spending of the last 30 days', () => {
  let r = [Object.assign({}, card, { openingMinor: 500000 })];
  r = spend(r, 't1', 30000, '2026-12-05');          // inside the window
  r = spend(r, 't2', 90000, '2026-10-01');          // outside the window
  const b = T.dailyBudget(r, opts);
  assert.equal(b.avgDailyMinor, 1000);                 // 30000 / 30: the October expense is not part of it
  assert.equal(b.availableMinor, 380000);              // every expense lowers the balance, in or out of the window
});

test('daily budget status: tight when the daily limit is below the usual spending, none when nothing is left', () => {
  let r = [Object.assign({}, card, { openingMinor: 10000 })];
  r = spend(r, 't1', 6000, '2026-12-09');            // 4 000 left, 22 days -> 181 per day; average 200 per day
  const tight = T.dailyBudget(r, opts);
  assert.equal(tight.freeMinor, 4000);
  assert.equal(tight.dailyMinor, 181);
  assert.equal(tight.avgDailyMinor, 200);
  assert.equal(tight.status, 'tight');
  const none = T.dailyBudget(addRec(r, { id: 'big', title: 'Большой платёж', amountMinor: 9000, startDate: '2026-12-20' }), opts);
  assert.equal(none.freeMinor, -5000);
  assert.equal(none.dailyMinor, 0);
  assert.equal(none.status, 'none');
});

test('daily budget: other currencies count only with a saved rate; otherwise they are named as missing', () => {
  const r = [card, usd];
  const without = T.dailyBudget(r, opts);
  assert.equal(without.availableMinor, 100000);
  assert.deepEqual(without.missingCurrencies, ['USD']);
  const withRate = T.dailyBudget(r, Object.assign({}, opts, { rates: RATES }));
  assert.equal(withRate.availableMinor, 130000);      // 100,00 USD at 3,00 = 300,00 BYN
  assert.deepEqual(withRate.missingCurrencies, []);
});

test('daily budget rejects a bad or past end date', () => {
  assert.throws(() => T.dailyBudget([card], Object.assign({}, opts, { endDate: '2026-12-09' })), /уже прошла/);
  assert.throws(() => T.dailyBudget([card], Object.assign({}, opts, { endDate: '2026-02-30' })), /существующую дату/);
  assert.equal(T.dailyBudget([card], Object.assign({}, opts, { endDate: TODAY })).days, 1);
});

/* ------------------------------------------------------------ simulator */
test('simulator without interest: months, finish date and what was contributed', () => {
  const r = T.simulate({ targetMinor: 100000, savedMinor: 0, monthlyMinor: 25000, ratePercent: '', today: TODAY });
  assert.deepEqual([r.reached, r.months, r.finishDate, r.contributedMinor, r.interestMinor, r.finalMinor], [true, 4, '2027-04-10', 100000, 0, 100000]);
  const part = T.simulate({ targetMinor: 100000, savedMinor: 10000, monthlyMinor: 30000, ratePercent: '0', today: TODAY });
  assert.equal(part.months, 3);
  assert.equal(part.finalMinor, 100000);
});

test('simulator: an already reached goal needs 0 months; no contribution and no interest never gets there', () => {
  const done = T.simulate({ targetMinor: 5000, savedMinor: 5000, monthlyMinor: 0, ratePercent: '', today: TODAY });
  assert.deepEqual([done.reached, done.months, done.finishDate], [true, 0, TODAY]);
  const never = T.simulate({ targetMinor: 5000, savedMinor: 0, monthlyMinor: 0, ratePercent: '', today: TODAY });
  assert.deepEqual([never.reached, never.never, never.months], [false, true, null]);
  const far = T.simulate({ targetMinor: 1000000000, savedMinor: 0, monthlyMinor: 1, ratePercent: '', today: TODAY });
  assert.equal(far.never, true, 'more than 100 years is reported as never');
});

test('simulator with yearly interest matches an independent integer reference (monthly compounding, half up)', () => {
  const target = 100000, saved = 50000, rate = 12;     // 1 % a month
  let balance = saved, months = 0, interestSum = 0;
  while (balance < target && months < 1200) { const interest = Math.floor((balance * 2 + 100) / 200); balance += interest; interestSum += interest; months += 1; }
  const r = T.simulate({ targetMinor: target, savedMinor: saved, monthlyMinor: 0, ratePercent: '12', today: TODAY });
  assert.equal(r.months, months);
  assert.equal(r.finalMinor, balance);
  assert.equal(r.interestMinor, interestSum);
  assert.equal(r.contributedMinor, 0);
  const comma = T.simulate({ targetMinor: target, savedMinor: saved, monthlyMinor: 0, ratePercent: '12,0', today: TODAY });
  assert.equal(comma.months, months, 'a decimal comma is accepted');
  const earlier = T.simulate({ targetMinor: target, savedMinor: saved, monthlyMinor: 1000, ratePercent: '12', today: TODAY });
  assert.ok(earlier.months < months, 'a monthly contribution on top of interest is faster');
  assert.equal(earlier.finalMinor >= target, true);
});

test('simulator rejects nonsense input with a clear message', () => {
  const base = { targetMinor: 100000, savedMinor: 0, monthlyMinor: 1000, ratePercent: '', today: TODAY };
  assert.throws(() => T.simulate(Object.assign({}, base, { ratePercent: 'abc' })), /Ставка должна быть числом/);
  assert.throws(() => T.simulate(Object.assign({}, base, { ratePercent: '150' })), /больше 100%/);
  assert.throws(() => T.simulate(Object.assign({}, base, { targetMinor: 0 })), /Цель/);
  assert.throws(() => T.simulate(Object.assign({}, base, { monthlyMinor: -1 })), /Взнос/);
  assert.throws(() => T.simulate(Object.assign({}, base, { savedMinor: 1.5 })), /Накопленная сумма/);
  assert.throws(() => T.simulate(Object.assign({}, base, { today: 'вчера' })), /сегодняшняя дата/);
});

test('required monthly contribution is the smallest one that reaches the goal in time', () => {
  const r = T.required({ targetMinor: 120000, savedMinor: 0, months: 12, ratePercent: '', today: TODAY });
  assert.equal(r.monthlyMinor, 10000);
  assert.equal(r.result.months, 12);
  const one = T.simulate({ targetMinor: 120000, savedMinor: 0, monthlyMinor: r.monthlyMinor - 1, ratePercent: '', today: TODAY });
  assert.ok(one.months > 12, 'one minor unit less is too slow');
  const odd = T.required({ targetMinor: 100001, savedMinor: 0, months: 7, ratePercent: '', today: TODAY });
  assert.equal(odd.monthlyMinor, 14286);               // ceil(100001 / 7)
  const withInterest = T.required({ targetMinor: 120000, savedMinor: 0, months: 12, ratePercent: '12', today: TODAY });
  assert.ok(withInterest.monthlyMinor < 10000, 'interest lowers the required contribution');
  assert.ok(withInterest.result.reached && withInterest.result.months <= 12);
  assert.equal(T.required({ targetMinor: 5000, savedMinor: 5000, months: 6, ratePercent: '', today: TODAY }).monthlyMinor, 0);
  assert.throws(() => T.required({ targetMinor: 5000, savedMinor: 0, months: 0, ratePercent: '', today: TODAY }), /Срок/);
  assert.throws(() => T.required({ targetMinor: 5000, savedMinor: 0, months: 1201, ratePercent: '', today: TODAY }), /Срок/);
});

/* -------------------------------------------------------- subscriptions */
test('subscriptions: monthly and yearly cost, shares, and what is due in the next 30 days', () => {
  let r = [card];
  r = addRec(r, { id: 's1', title: 'Кино', amountMinor: 1500, startDate: '2026-12-15', subscription: true });
  r = addRec(r, { id: 's2', title: 'Облако', amountMinor: 12000, frequency: 'yearly', startDate: '2027-03-01', subscription: true });
  r = addRec(r, { id: 's3', title: 'Аренда', amountMinor: 80000, startDate: '2026-12-20', subscription: false });
  const s = T.subscriptions(r, { currency: 'BYN', rates: null, today: TODAY });
  assert.deepEqual(s.items.map((i) => i.title), ['Кино', 'Облако']);
  assert.equal(s.items[0].monthlyMinor, 1500);
  assert.equal(s.items[1].monthlyMinor, 1000, 'a yearly 120,00 costs 10,00 a month');
  assert.equal(s.monthlyMinor, 2500);
  assert.equal(s.yearlyMinor, 30000);
  assert.deepEqual(s.items.map((i) => i.sharePercent), [60, 40]);
  assert.equal(s.dueSoonMinor, 1500, 'only Кино falls into the next 30 days');
  assert.equal(s.dueSoon[0].date, '2026-12-15');
});

test('subscriptions: paused and ended ones are not counted, other currencies need a rate', () => {
  let r = [card, usd];
  r = addRec(r, { id: 's1', title: 'Активная', amountMinor: 1000, startDate: '2026-12-12', subscription: true });
  r = addRec(r, { id: 's2', title: 'Закончилась', amountMinor: 500, startDate: '2026-06-01', endDate: '2026-11-01', subscription: true });
  r = addRec(r, { id: 's3', title: 'Пауза', amountMinor: 700, startDate: '2026-12-12', subscription: true });
  r = apply(r, R.updateRecurring(r, 's3', { active: false }));
  r = addRec(r, { id: 's4', title: 'Доллары', accountId: 'a3', amountMinor: 1000, startDate: '2026-12-12', subscription: true });
  const none = T.subscriptions(r, { currency: 'BYN', rates: null, today: TODAY });
  assert.deepEqual(none.items.map((i) => i.title), ['Активная']);
  assert.equal(none.pausedCount, 1);
  assert.equal(none.endedCount, 1);
  assert.deepEqual(none.missingCurrencies, ['USD']);
  const rated = T.subscriptions(r, { currency: 'BYN', rates: RATES, today: TODAY });
  assert.deepEqual(rated.items.map((i) => i.title), ['Доллары', 'Активная']);
  assert.equal(rated.items[0].monthlyMinor, 3000);       // 10,00 USD at 3,00
  assert.equal(rated.monthlyMinor, 4000);
  assert.deepEqual(rated.missingCurrencies, []);
});

test('subscriptions with nothing set up is an empty, valid result', () => {
  const s = T.subscriptions([card], { currency: 'BYN', rates: null, today: TODAY });
  assert.deepEqual([s.items.length, s.monthlyMinor, s.yearlyMinor, s.dueSoonMinor], [0, 0, 0, 0]);
});
