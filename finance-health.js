/* HVF financial health score (0-100). A transparent weighted formula: every
 * component has a visible weight, value and sub-score. Components without data
 * are left out and the remaining weights are renormalized; with fewer than 3
 * scored components no total is given (no random or decorative rating). */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(
    node ? require('./finance-money.js') : root.HVFMoney,
    node ? require('./finance-analytics.js') : root.HVFAnalytics,
    node ? require('./finance-budgets.js') : root.HVFBudgets);
  if (node) module.exports = api;
  if (root) root.HVFHealth = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, analytics, budgets) {
  'use strict';

  var WEIGHTS = { ratio: 25, savings: 20, budget: 20, stability: 15, regularity: 10, coverage: 10 };
  var MIN_COMPONENTS = 3;

  function clamp(x) { return Math.max(0, Math.min(100, x)); }
  /** 0 at `bad`, 100 at `good`, linear in between (works in either direction). */
  function lin(x, bad, good) { return Math.round(clamp((x - bad) / (good - bad) * 100)); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function addDays(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function lastDay(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7); return month + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }

  function component(id, title, weight, score, value, text) {
    return { id: id, title: title, weight: weight, score: score, available: score !== null, value: value, text: text };
  }

  function label(score) {
    if (score === null) return 'Недостаточно данных';
    if (score >= 80) return 'Отлично';
    if (score >= 60) return 'Хорошо';
    if (score >= 40) return 'Требует внимания';
    return 'Критично';
  }

  /** options: { currency, rates, categoryInfo }. The window is the last 3 months including the current one. */
  function evaluate(records, today, o) {
    var m = today.slice(0, 7), first = analytics.shiftMonth(m, -2) + '-01';
    var win = analytics.stats(records, { from: first, to: today }, o, today);
    var inc = win.incomeMinor, exp = win.expenseMinor, fmtP = function (v) { return v === null ? '—' : v + '%'; };

    var ratio = inc > 0 ? lin(Number(exp) / Number(inc), 1.0, 0.5) : null;
    var ratioValue = inc > 0 ? money.shareRounded(exp, inc) : null;
    var savingsValue = inc > 0 ? win.savingsRate : null;
    var savings = inc > 0 ? lin(win.savingsRate, 0, 20) : null;

    var series = analytics.monthlySeries(records, analytics.shiftMonth(m, -1), 3, o).filter(function (s) { return s.expenseMinor > 0; });
    var stability = null, cv = null;
    if (series.length >= 2) {
      var vals = series.map(function (s) { return Number(s.expenseMinor); });
      var mean = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
      var sd = Math.sqrt(vals.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / vals.length);
      cv = Math.round(sd / mean * 1000) / 10; stability = lin(sd / mean, 0.5, 0.1);
    }

    var pairs = 0, within = 0;
    budgets.budgets(records).forEach(function (b) {
      var dates = b.period === 'week' ? [-28, -21, -14, -7, 0].map(function (k) { return addDays(today, k); })
        : [lastDay(analytics.shiftMonth(m, -2)), lastDay(analytics.shiftMonth(m, -1)), today];
      dates.forEach(function (d) {
        var s = budgets.status(records, b, d, { rates: o.rates });
        if (s.spentMinor > 0) { pairs += 1; if (s.spentMinor <= s.limitMinor) within += 1; }
      });
    });
    var budget = pairs ? Math.round(within / pairs * 100) : null;

    var hasGoals = records.some(function (r) { return r && r.kind === 'fin-goal'; }), active = 0;
    if (hasGoals) {
      [m, analytics.shiftMonth(m, -1), analytics.shiftMonth(m, -2)].forEach(function (mo) {
        if (records.some(function (r) { return r && r.kind === 'fin-goal-move' && r.direction === 'deposit' && r.date.slice(0, 7) === mo; })) active += 1;
      });
    }
    var regularity = hasGoals ? Math.round(active / 3 * 100) : null;

    var coverage = null, coverageValue = null;
    if (inc > 0 && win.essentialMinor > 0) {
      var cr = Number(inc) / Number(win.essentialMinor);
      coverage = lin(cr, 1.0, 1.5); coverageValue = Math.round(cr * 100) / 100;
    }

    var comps = [
      component('ratio', 'Расходы к доходам', WEIGHTS.ratio, ratio, ratioValue,
        ratio === null ? 'Нет доходов за 3 месяца.' : 'Расходы составляют ' + fmtP(ratioValue) + ' доходов. 100 баллов — не больше 50%, 0 — 100% и выше.'),
      component('savings', 'Доля накоплений', WEIGHTS.savings, savings, savingsValue,
        savings === null ? 'Нет доходов за 3 месяца.' : 'Сохраняется ' + fmtP(savingsValue) + ' доходов. 100 баллов — от 20%, 0 — 0% и ниже.'),
      component('budget', 'Соблюдение бюджета', WEIGHTS.budget, budget, pairs ? within + '/' + pairs : null,
        budget === null ? 'Нет бюджетов с расходами за период.' : 'Лимит не превышен в ' + within + ' из ' + pairs + ' периодов за 3 месяца.'),
      component('stability', 'Стабильность расходов', WEIGHTS.stability, stability, cv,
        stability === null ? 'Нужны расходы минимум за 2 полных месяца.' : 'Разброс месячных расходов ' + cv + '%. 100 баллов — до 10%, 0 — от 50%.'),
      component('regularity', 'Регулярность накоплений', WEIGHTS.regularity, regularity, hasGoals ? active + '/3' : null,
        regularity === null ? 'Нет целей накопления.' : 'Пополнения целей были в ' + active + ' из 3 последних месяцев.'),
      component('coverage', 'Покрытие обязательных расходов', WEIGHTS.coverage, coverage, coverageValue,
        coverage === null ? 'Нет доходов или обязательных расходов за период.' : 'Доход покрывает обязательные расходы в ' + coverageValue + ' раза. 100 баллов — от 1,5, 0 — 1,0 и ниже.')
    ];
    var used = comps.filter(function (c) { return c.available; });
    var wsum = used.reduce(function (s, c) { return s + c.weight; }, 0);
    var score = used.length >= MIN_COMPONENTS
      ? Math.round(used.reduce(function (s, c) { return s + c.score * c.weight; }, 0) / wsum) : null;
    comps.forEach(function (c) { c.effectiveWeight = c.available && score !== null ? Math.round(c.weight / wsum * 1000) / 10 : 0; });
    return { score: score, label: label(score), components: comps, window: { from: first, to: today },
      missingCurrencies: win.missingCurrencies,
      note: score === null ? 'Для оценки нужны данные минимум по ' + MIN_COMPONENTS + ' показателям.' : '' };
  }

  return Object.freeze({ WEIGHTS: WEIGHTS, MIN_COMPONENTS: MIN_COMPONENTS, lin: lin, label: label, evaluate: evaluate });
}));
