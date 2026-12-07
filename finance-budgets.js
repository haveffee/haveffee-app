/* HVF finance budgets: limits per category (or total), month or week.
 * Pure logic over store records; mutating functions return { put, remove }.
 * Spending is always read from fin-tx records (txType 'expense' only, so
 * transfers never count), converted to the budget currency with given rates. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney);
  if (node) module.exports = api;
  if (root) root.HVFBudgets = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  var KIND = 'fin-budget', TX_KIND = 'fin-tx', BUDGET_MONTH = '2000-07';
  var DEFAULT_THRESHOLDS = [50, 75, 90, 100];
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function addDays(date, n) {
    var d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
  }
  function lastDay(month) {
    var y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
    return month + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate());
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

  /** Period range containing `today`; weeks start on Monday. */
  function rangeFor(period, today) {
    if (period === 'week') {
      var dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7;
      var from = addDays(today, -dow);
      return { from: from, to: addDays(from, 6) };
    }
    var month = today.slice(0, 7);
    return { from: month + '-01', to: lastDay(month) };
  }

  function budgets(records) { return records.filter(function (r) { return r && r.kind === KIND; }); }
  function sameSlot(a, b) { return a.scope === b.scope && (a.categoryId || '') === (b.categoryId || '') && a.period === b.period; }

  function normalize(input, currencyDefault) {
    var scope = input.scope === 'category' ? 'category' : 'total';
    var period = input.period === 'week' ? 'week' : 'month';
    var categoryId = scope === 'category' ? String(input.categoryId || '').trim() : '';
    if (scope === 'category' && !categoryId) fail('category', 'Выбери категорию для бюджета.');
    if (!money.isMinor(input.limitMinor) || input.limitMinor <= 0) fail('limit', 'Лимит должен быть больше нуля.');
    var currency = input.currency || currencyDefault;
    if (!money.isCurrency(currency)) fail('currency', 'Неизвестная валюта бюджета.');
    return { scope: scope, period: period, categoryId: categoryId, limitMinor: input.limitMinor, currency: currency };
  }

  function createBudget(records, input) {
    if (!input || !input.id) fail('id', 'У бюджета нет идентификатора.');
    var v = normalize(input);
    var rec = { id: input.id, kind: KIND, month: BUDGET_MONTH, scope: v.scope, period: v.period,
      categoryId: v.categoryId, limitMinor: v.limitMinor, currency: v.currency };
    if (budgets(records).some(function (b) { return b.id === rec.id || sameSlot(b, rec); })) {
      fail('duplicate', 'Такой бюджет уже есть — измени его лимит.');
    }
    return { put: [rec], remove: [] };
  }

  function updateBudget(records, id, patch) {
    var old = budgets(records).filter(function (b) { return b.id === id; })[0];
    if (!old) fail('missing', 'Бюджет не найден.');
    var v = normalize(Object.assign({}, old, patch));
    var next = Object.assign({}, old, { scope: v.scope, period: v.period, categoryId: v.categoryId,
      limitMinor: v.limitMinor, currency: v.currency });
    if (budgets(records).some(function (b) { return b.id !== id && sameSlot(b, next); })) fail('duplicate', 'Такой бюджет уже есть.');
    return { put: [next], remove: [] };
  }

  function deleteBudget(records, id) {
    if (!budgets(records).some(function (b) { return b.id === id; })) fail('missing', 'Бюджет не найден.');
    return { put: [], remove: [id] };
  }

  /** Highest threshold (from the list) that usedPercent has reached, else 0. */
  function levelFor(usedPercent, thresholds) {
    var level = 0;
    (thresholds || DEFAULT_THRESHOLDS).slice().sort(function (a, b) { return a - b; }).forEach(function (t) {
      if (usedPercent >= t) level = t;
    });
    return level;
  }

  /** options: { rates, thresholds }. today: 'YYYY-MM-DD'. */
  function status(records, budget, today, options) {
    options = options || {};
    if (!DATE_RE.test(today)) fail('date', 'Дата указана неверно.');
    var range = rangeFor(budget.period, today), spent = 0, count = 0, missing = [];
    records.forEach(function (t) {
      if (!t || t.kind !== TX_KIND || t.txType !== 'expense') return;
      if (t.date < range.from || t.date > range.to) return;
      if (budget.scope === 'category' && t.categoryId !== budget.categoryId) return;
      var v = money.convert(t.amountMinor, t.currency, budget.currency, options.rates);
      if (v === null) { if (missing.indexOf(t.currency) < 0) missing.push(t.currency); return; }
      spent = money.add(spent, v); count += 1;
    });
    var used = money.share(spent, budget.limitMinor);
    var elapsed = Math.min(daysBetween(range.from, today) + 1, daysBetween(range.from, range.to) + 1);
    var total = daysBetween(range.from, range.to) + 1;
    var forecast = null;
    if (today >= range.from && today <= range.to && elapsed >= 3 && spent > 0) {
      var projected = Math.round(spent * total / elapsed);
      var dailyRate = spent / elapsed;
      var exceedDay = projected > budget.limitMinor ? Math.ceil(budget.limitMinor / dailyRate) : null;
      forecast = { projectedMinor: projected, willExceed: projected > budget.limitMinor,
        exceedDate: exceedDay !== null && exceedDay <= total ? addDays(range.from, Math.max(exceedDay, 1) - 1) : null };
    }
    return { budgetId: budget.id, scope: budget.scope, categoryId: budget.categoryId, period: budget.period,
      currency: budget.currency, range: range, limitMinor: budget.limitMinor, spentMinor: spent,
      remainingMinor: budget.limitMinor - spent, overMinor: Math.max(0, spent - budget.limitMinor),
      usedPercent: used, level: levelFor(used, options.thresholds), count: count,
      missingCurrencies: missing, forecast: forecast };
  }

  function allStatuses(records, today, options) {
    return budgets(records).map(function (b) { return status(records, b, today, options); });
  }

  /** One warning per budget that reached a configured threshold. */
  function alerts(statuses, titleOf) {
    return statuses.filter(function (s) { return s.level > 0; }).map(function (s) {
      var name = s.scope === 'total' ? 'Общий бюджет' : 'Бюджет «' + (titleOf ? titleOf(s.categoryId) : s.categoryId) + '»';
      var text = s.level >= 100
        ? name + ': лимит превышен на ' + money.format(s.overMinor, s.currency) + '.'
        : name + ': использовано ' + s.usedPercent + '% (' + money.format(s.spentMinor, s.currency) +
          ' из ' + money.format(s.limitMinor, s.currency) + ').';
      return { budgetId: s.budgetId, level: s.level, text: text };
    }).sort(function (a, b) { return b.level - a.level; });
  }

  return Object.freeze({ KIND: KIND, BUDGET_MONTH: BUDGET_MONTH, DEFAULT_THRESHOLDS: DEFAULT_THRESHOLDS,
    rangeFor: rangeFor, budgets: budgets, createBudget: createBudget, updateBudget: updateBudget,
    deleteBudget: deleteBudget, levelFor: levelFor, status: status, allStatuses: allStatuses, alerts: alerts });
}));
