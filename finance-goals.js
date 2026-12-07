/* HVF finance savings goals. Pure logic; mutating functions return { put, remove }.
 * A goal is an earmark: money stays on the account, deposits/withdrawals only
 * change the goal's saved amount. They are never income or expense, and they do
 * not change account balances. History lives in fin-goal-move records. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney);
  if (node) module.exports = api;
  if (root) root.HVFGoals = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  var GOAL_KIND = 'fin-goal', MOVE_KIND = 'fin-goal-move', GOAL_MONTH = '2000-08';
  var PRESETS = ['Покупка техники', 'Покупка автомобиля', 'Путешествие', 'Финансовая подушка', 'Личные покупки', 'Другое'];
  var DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }
  function goals(records) { return records.filter(function (r) { return r && r.kind === GOAL_KIND; }); }
  function moves(records, goalId) {
    return records.filter(function (r) { return r && r.kind === MOVE_KIND && (!goalId || r.goalId === goalId); });
  }
  function find(records, id) { return goals(records).filter(function (g) { return g.id === id; })[0] || null; }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  function ceilDiv(n, d) { n = BigInt(n); d = BigInt(d); return Number((n + d - 1n) / d); }

  function clean(input) {
    var name = String(input.name || '').trim();
    if (!name) fail('name', 'Укажи название цели.');
    if (name.length > 80) fail('name', 'Название цели слишком длинное.');
    if (!money.isMinor(input.targetMinor) || input.targetMinor <= 0) fail('target', 'Сумма цели должна быть больше нуля.');
    if (!money.isCurrency(input.currency)) fail('currency', 'Неизвестная валюта цели.');
    var date = input.targetDate || '';
    if (date && !DATE_RE.test(date)) fail('date', 'Дата достижения указана неверно.');
    return { name: name, targetMinor: input.targetMinor, currency: input.currency, targetDate: date };
  }

  function createGoal(records, input) {
    if (!input || !input.id) fail('id', 'У цели нет идентификатора.');
    if (records.some(function (r) { return r && r.id === input.id; })) fail('duplicate', 'Цель уже создана.');
    var v = clean(input);
    return { put: [{ id: input.id, kind: GOAL_KIND, month: GOAL_MONTH, name: v.name, targetMinor: v.targetMinor,
      currency: v.currency, targetDate: v.targetDate, createdOn: input.createdOn || '' }], remove: [] };
  }

  /** Currency cannot change once money was added. */
  function updateGoal(records, id, patch) {
    var old = find(records, id);
    if (!old) fail('missing', 'Цель не найдена.');
    var v = clean(Object.assign({}, old, patch));
    if (v.currency !== old.currency && moves(records, id).length) fail('currency-locked', 'Валюту цели нельзя менять после пополнений.');
    return { put: [Object.assign({}, old, v)], remove: [] };
  }

  function deleteGoal(records, id) {
    if (!find(records, id)) fail('missing', 'Цель не найдена.');
    return { put: [], remove: [id].concat(moves(records, id).map(function (m) { return m.id; })) };
  }

  function saved(records, goalId) {
    return moves(records, goalId).reduce(function (s, m) {
      return money.add(s, m.direction === 'withdraw' ? -m.amountMinor : m.amountMinor);
    }, 0);
  }

  /** input: { id, goalId, direction: 'deposit'|'withdraw', amountMinor, date, note? } */
  function addMove(records, input) {
    if (!input || !input.id) fail('id', 'У операции нет идентификатора.');
    if (records.some(function (r) { return r && r.id === input.id; })) fail('duplicate', 'Операция уже создана.');
    var goal = find(records, input.goalId);
    if (!goal) fail('missing', 'Цель не найдена.');
    if (input.direction !== 'deposit' && input.direction !== 'withdraw') fail('direction', 'Выбери пополнение или снятие.');
    if (!money.isMinor(input.amountMinor) || input.amountMinor <= 0) fail('amount', 'Сумма должна быть больше нуля.');
    if (!DATE_RE.test(input.date || '')) fail('date', 'Дата указана неверно.');
    if (input.direction === 'withdraw' && input.amountMinor > saved(records, goal.id)) {
      fail('insufficient', 'На цели накоплено меньше, чем вы снимаете.');
    }
    return { put: [{ id: input.id, kind: MOVE_KIND, month: input.date.slice(0, 7), goalId: goal.id,
      direction: input.direction, amountMinor: input.amountMinor, currency: goal.currency, date: input.date,
      note: String(input.note || '').trim().slice(0, 200) }], remove: [] };
  }

  function deleteMove(records, id) {
    var m = records.filter(function (r) { return r && r.kind === MOVE_KIND && r.id === id; })[0];
    if (!m) fail('missing', 'Операция не найдена.');
    var rest = records.filter(function (r) { return r !== m; });
    if (m.direction === 'deposit' && saved(rest, m.goalId) < 0) fail('insufficient', 'Нельзя удалить пополнение: после него были снятия.');
    return { put: [], remove: [id] };
  }

  /** How much to set aside per day/week/month to reach the target on time. */
  function progress(records, goal, today) {
    var s = saved(records, goal.id), remaining = Math.max(0, goal.targetMinor - s);
    var res = { goalId: goal.id, savedMinor: s, targetMinor: goal.targetMinor, remainingMinor: remaining,
      percent: Math.min(100, money.share(Math.max(0, s), goal.targetMinor)), completed: remaining === 0,
      daysLeft: null, overdue: false, required: null,
      history: moves(records, goal.id).slice().sort(function (a, b) {
        return a.date === b.date ? (a.id < b.id ? 1 : -1) : (a.date < b.date ? 1 : -1); }) };
    if (res.completed || !goal.targetDate) return res;
    var left = daysBetween(today, goal.targetDate);
    res.daysLeft = left;
    if (left <= 0) { res.overdue = true; return res; }
    res.required = { dailyMinor: ceilDiv(remaining, left), weeklyMinor: ceilDiv(BigInt(remaining) * 7n, left),
      monthlyMinor: ceilDiv(BigInt(remaining) * 487n, BigInt(left) * 16n) };
    return res;
  }

  return Object.freeze({ GOAL_KIND: GOAL_KIND, MOVE_KIND: MOVE_KIND, GOAL_MONTH: GOAL_MONTH, PRESETS: PRESETS,
    goals: goals, moves: moves, find: find, createGoal: createGoal, updateGoal: updateGoal, deleteGoal: deleteGoal,
    saved: saved, addMove: addMove, deleteMove: deleteMove, progress: progress });
}));
