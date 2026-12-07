/* HVF finance calendar: month / week / day views over real records. Shows
 * income, expenses, transfers (one entry per transfer), savings-goal moves and
 * planned recurring payments. Planned items are never counted as money spent. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney, node ? require('./finance-recurring.js') : root.HVFRecurring);
  if (node) module.exports = api;
  if (root) root.HVFCalendar = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, recurring) {
  'use strict';

  function pad(n) { return String(n).padStart(2, '0'); }
  function addDays(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function lastDay(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7); return month + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
  function weekStart(d) { return addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7)); }

  /** All entries with dates inside [from, to], grouped by date. */
  function entriesByDate(records, from, to, o) {
    var map = {}, outs = {}, ins = {};
    function push(date, e) { (map[date] || (map[date] = [])).push(e); }
    records.forEach(function (r) {
      if (!r || r.date < from || r.date > to) return;
      if (r.kind === 'fin-tx') {
        if (r.txType === 'income' || r.txType === 'expense') {
          push(r.date, { type: r.txType, id: r.id, time: r.time || '', title: r.title || '', amountMinor: r.amountMinor,
            currency: r.currency, accountId: r.accountId, categoryId: r.categoryId || '' });
        } else if (r.transferId) { (r.txType === 'transfer-out' ? outs : ins)[r.transferId] = r; }
      } else if (r.kind === 'fin-goal-move') {
        push(r.date, { type: 'goal', id: r.id, time: '', direction: r.direction, goalId: r.goalId, amountMinor: r.amountMinor, currency: r.currency, title: r.note || '' });
      }
    });
    Object.keys(outs).forEach(function (tid) {
      var out = outs[tid], inn = ins[tid];
      push(out.date, { type: 'transfer', id: out.id, transferId: tid, time: out.time || '', title: out.title || '',
        fromAccountId: out.accountId, toAccountId: inn ? inn.accountId : out.counterAccountId || '',
        amountMinor: out.amountMinor, currency: out.currency, toAmountMinor: inn ? inn.amountMinor : out.amountMinor, toCurrency: inn ? inn.currency : out.currency });
    });
    recurring.upcoming(records, from, to).forEach(function (p) {
      push(p.date, { type: 'planned', date: p.date, id: 'plan:' + p.recurringId + ':' + p.date, recurringId: p.recurringId, time: '', title: p.title,
        plannedType: p.txType, amountMinor: p.amountMinor, currency: p.currency, accountId: p.accountId, categoryId: p.categoryId, mode: p.mode });
    });
    var order = { income: 0, expense: 0, transfer: 1, goal: 2, planned: 3 };
    Object.keys(map).forEach(function (d) {
      map[d].sort(function (a, b) { return order[a.type] - order[b.type] || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0) || (a.id < b.id ? -1 : 1); });
    });
    return map;
  }

  function summarize(list, o) {
    var inc = 0, exp = 0, missing = [];
    list.forEach(function (e) {
      if (e.type !== 'income' && e.type !== 'expense') return;
      var v = money.convert(e.amountMinor, e.currency, o.currency, o.rates);
      if (v === null) { if (missing.indexOf(e.currency) < 0) missing.push(e.currency); return; }
      if (e.type === 'income') inc += v; else exp += v;
    });
    return { incomeMinor: inc, expenseMinor: exp, missingCurrencies: missing };
  }

  function dayCell(date, list, o, extra) {
    var s = summarize(list || [], o);
    var cell = { date: date, incomeMinor: s.incomeMinor, expenseMinor: s.expenseMinor, missingCurrencies: s.missingCurrencies,
      count: (list || []).length, hasPlanned: false, hasTransfer: false, hasGoal: false, entries: list || [] };
    cell.entries.forEach(function (e) { if (e.type === 'planned') cell.hasPlanned = true; if (e.type === 'transfer') cell.hasTransfer = true; if (e.type === 'goal') cell.hasGoal = true; });
    return Object.assign(cell, extra || {});
  }

  /** 6 or fewer Monday-first weeks covering the month. */
  function monthGrid(records, month, today, o) {
    var first = month + '-01', last = lastDay(month), start = weekStart(first), end = addDays(weekStart(last), 6);
    var map = entriesByDate(records, start, end, o), weeks = [], d = start;
    while (d <= end) {
      var week = [];
      for (var i = 0; i < 7; i += 1, d = addDays(d, 1)) week.push(dayCell(d, map[d], o, { inMonth: d.slice(0, 7) === month, isToday: d === today }));
      weeks.push(week);
    }
    var totals = summarize([].concat.apply([], Object.keys(map).filter(function (k) { return k >= first && k <= last; }).map(function (k) { return map[k]; })), o);
    return { month: month, weeks: weeks, incomeMinor: totals.incomeMinor, expenseMinor: totals.expenseMinor };
  }

  function weekView(records, date, today, o) {
    var start = weekStart(date), map = entriesByDate(records, start, addDays(start, 6), o), days = [];
    for (var i = 0; i < 7; i += 1) { var d = addDays(start, i); days.push(dayCell(d, map[d], o, { isToday: d === today })); }
    var t = summarize([].concat.apply([], days.map(function (x) { return x.entries; })), o);
    return { from: start, to: addDays(start, 6), days: days, incomeMinor: t.incomeMinor, expenseMinor: t.expenseMinor };
  }

  function dayView(records, date, today, o) {
    return dayCell(date, entriesByDate(records, date, date, o)[date], o, { isToday: date === today });
  }

  return Object.freeze({ entriesByDate: entriesByDate, monthGrid: monthGrid, weekView: weekView, dayView: dayView, weekStart: weekStart });
}));
