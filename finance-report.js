/* HVF finance report helpers shared by the analytics/health/net-worth screens:
 * report periods, the reporting currency and exchange rates. Pure functions.
 * Rates are read from 'fin-rates' records ({base, date, values, source}); until
 * rates exist, amounts in other currencies are NOT converted or guessed: the
 * screens list the excluded currencies instead. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney);
  if (node) module.exports = api;
  if (root) root.HVFReport = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  var PERIODS = [
    { key: '7d', title: '7 дней' }, { key: '30d', title: '30 дней' }, { key: 'month', title: 'Этот месяц' },
    { key: '3m', title: '3 месяца' }, { key: '6m', title: '6 месяцев' }, { key: '12m', title: '12 месяцев' }
  ];

  function pad(n) { return String(n).padStart(2, '0'); }
  function addDays(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function shiftMonth(month, n) { var t = +month.slice(0, 4) * 12 + (+month.slice(5, 7) - 1) + n; return Math.floor(t / 12) + '-' + pad((t % 12) + 1); }
  function lastDay(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7); return month + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
  function isPeriod(key) { return PERIODS.some(function (p) { return p.key === key; }); }

  /** Range of a report period plus the comparable previous range of the same length. */
  function periodRange(key, today) {
    var m = today.slice(0, 7), from, prevFrom, prevTo, months = 0;
    if (key === '7d' || key === '30d') {
      var n = key === '7d' ? 7 : 30; from = addDays(today, -(n - 1)); prevTo = addDays(from, -1); prevFrom = addDays(prevTo, -(n - 1));
    } else if (key === '3m' || key === '6m' || key === '12m') {
      months = Number(key.slice(0, -1)); from = shiftMonth(m, -(months - 1)) + '-01';
      prevFrom = shiftMonth(m, -(2 * months - 1)) + '-01'; prevTo = lastDay(shiftMonth(m, -months));
    } else {
      key = 'month'; from = m + '-01';
      var pm = shiftMonth(m, -1), elapsed = +today.slice(8, 10), cap = +lastDay(pm).slice(8, 10);
      prevFrom = pm + '-01'; prevTo = pm + '-' + pad(Math.min(elapsed, cap));
    }
    return { key: key, from: from, to: today, prevFrom: prevFrom, prevTo: prevTo, months: months,
      granularity: months ? 'month' : 'day', title: PERIODS.filter(function (p) { return p.key === key; })[0].title };
  }

  function latestRates(records) {
    var best = null;
    records.forEach(function (r) {
      if (r && r.kind === 'fin-rates' && r.base && r.values && (!best || r.date > best.date)) best = r;
    });
    return best ? { base: best.base, date: best.date, values: best.values, source: best.source || '' } : null;
  }

  /** The currency of most active accounts (ties go to the order BYN, USD, EUR, RUB, PLN). */
  function defaultCurrency(records) {
    var count = {};
    records.forEach(function (r) { if (r && r.kind === 'fin-account' && !r.archived) count[r.currency] = (count[r.currency] || 0) + 1; });
    var best = 'BYN', bestN = 0;
    Object.keys(money.CURRENCIES).forEach(function (c) { if ((count[c] || 0) > bestN) { best = c; bestN = count[c]; } });
    return best;
  }

  /** Human note about amounts that could not be converted. Empty when everything was converted. */
  function missingNote(missing, currency) {
    if (!missing || !missing.length) return '';
    return 'Не учтены операции в ' + missing.join(', ') + ': нет курса к ' + currency + '. Добавь курс, и они войдут в расчёт.';
  }

  /** Merges missing-currency lists from several calculations. */
  function mergeMissing() {
    var out = [];
    Array.prototype.slice.call(arguments).forEach(function (list) { (list || []).forEach(function (c) { if (out.indexOf(c) < 0) out.push(c); }); });
    return out;
  }

  return Object.freeze({ PERIODS: PERIODS, isPeriod: isPeriod, periodRange: periodRange, latestRates: latestRates,
    defaultCurrency: defaultCurrency, missingNote: missingNote, mergeMissing: mergeMissing, shiftMonth: shiftMonth, addDays: addDays });
}));
