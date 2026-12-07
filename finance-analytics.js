/* HVF finance analytics. Pure functions over store records (fin-tx, fin-account,
 * fin-budget). Everything is derived from real operations: there are no
 * placeholders, and insights are only produced when the data supports them.
 * Transfers and goal moves are never income or expense.
 * options: { currency, rates, categoryInfo(id) -> {title, group}|null } */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(
    node ? require('./finance-money.js') : root.HVFMoney,
    node ? require('./finance-categories.js') : root.HVFFinanceCategories,
    node ? require('./finance-budgets.js') : root.HVFBudgets);
  if (node) module.exports = api;
  if (root) root.HVFAnalytics = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, cats, budgets) {
  'use strict';

  var TX = 'fin-tx';

  function pad(n) { return String(n).padStart(2, '0'); }
  function addDays(date, n) { var d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  function lastDay(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7); return month + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
  function shiftMonth(month, n) {
    var t = +month.slice(0, 4) * 12 + (+month.slice(5, 7) - 1) + n;
    return Math.floor(t / 12) + '-' + pad((t % 12) + 1);
  }
  function weekStart(date) { return addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7)); }
  function ddmm(date) { return date.slice(8, 10) + '.' + date.slice(5, 7); }

  /** Change in percent with one decimal; null when there is nothing to compare with. */
  function changePercent(current, previous) {
    if (!previous) return null;
    return money.shareRounded(current - previous, previous);
  }

  function info(id, o) {
    var custom = o && o.categoryInfo ? o.categoryInfo(id) : null;
    if (custom) return custom;
    var c = cats.find(id);
    return c ? { title: c.title, group: c.group } : { title: 'Без категории', group: '' };
  }

  /** Income/expense operations in range, converted to the reporting currency. */
  function flows(records, range, o) {
    var items = [], missing = [];
    records.forEach(function (t) {
      if (!t || t.kind !== TX || (t.txType !== 'income' && t.txType !== 'expense')) return;
      if ((range.from && t.date < range.from) || (range.to && t.date > range.to)) return;
      var v = money.convert(t.amountMinor, t.currency, o.currency, o.rates);
      if (v === null) { if (missing.indexOf(t.currency) < 0) missing.push(t.currency); return; }
      items.push({ date: t.date, type: t.txType, minor: v, categoryId: t.categoryId || '', tx: t });
    });
    items.missing = missing;
    return items;
  }
  function total(items, type) { return items.reduce(function (s, i) { return i.type === type ? money.add(s, i.minor) : s; }, 0); }

  function categoryBreakdown(items, type, o) {
    var map = {}, sum = total(items, type);
    items.forEach(function (i) {
      if (i.type !== type) return;
      var e = map[i.categoryId] || (map[i.categoryId] = { categoryId: i.categoryId, title: info(i.categoryId, o).title, totalMinor: 0, count: 0 });
      e.totalMinor = money.add(e.totalMinor, i.minor); e.count += 1;
    });
    return Object.keys(map).map(function (k) { map[k].share = money.shareRounded(map[k].totalMinor, sum); return map[k]; })
      .sort(function (a, b) { return b.totalMinor - a.totalMinor || (a.title < b.title ? -1 : 1); });
  }

  function stats(records, range, o, today) {
    var items = flows(records, range, o);
    var income = total(items, 'income'), expense = total(items, 'expense');
    var expenses = items.filter(function (i) { return i.type === 'expense'; });
    var top = null, days = {}, groups = { essential: 0, discretionary: 0, other: 0 };
    expenses.forEach(function (i) {
      if (!top || i.minor > top.minor) top = i;
      days[i.date] = (days[i.date] || 0) + i.minor;
      var g = info(i.categoryId, o).group;
      groups[g === 'essential' || g === 'discretionary' ? g : 'other'] += i.minor;
    });
    var topDay = Object.keys(days).sort(function (a, b) { return days[b] - days[a] || (a < b ? -1 : 1); })[0];
    var categories = categoryBreakdown(items, 'expense', o);
    var end = today && range.to > today ? today : range.to;
    var span = range.from && end >= range.from ? daysBetween(range.from, end) + 1 : 0;
    return { range: range, incomeMinor: income, expenseMinor: expense, netMinor: income - expense,
      savingsRate: income > 0 ? money.share(income - expense, income) : null, count: items.length,
      expenseCount: expenses.length, categories: categories, topCategory: categories[0] || null,
      topTransaction: top ? { tx: top.tx, minor: top.minor } : null,
      topDay: topDay ? { date: topDay, minor: days[topDay] } : null,
      essentialMinor: groups.essential, discretionaryMinor: groups.discretionary, unclassifiedMinor: groups.other,
      essentialShare: expense ? money.shareRounded(groups.essential, expense) : null,
      discretionaryShare: expense ? money.shareRounded(groups.discretionary, expense) : null,
      days: span, avgDailyMinor: span && expense ? Math.round(expense / span) : (span ? 0 : null),
      avgWeeklyMinor: span && expense ? Math.round(expense * 7 / span) : (span ? 0 : null),
      missingCurrencies: items.missing };
  }

  /** day: today vs yesterday; week/month: so-far vs the same elapsed length of the previous period. */
  function compare(records, period, today, o) {
    var cur, prev;
    if (period === 'day') { cur = { from: today, to: today }; var y = addDays(today, -1); prev = { from: y, to: y }; }
    else if (period === 'week') {
      var ws = weekStart(today), n = daysBetween(ws, today); var pws = addDays(ws, -7);
      cur = { from: ws, to: today }; prev = { from: pws, to: addDays(pws, n) };
    } else {
      var m = today.slice(0, 7), pm = shiftMonth(m, -1), d = +today.slice(8, 10);
      cur = { from: m + '-01', to: today };
      prev = { from: pm + '-01', to: pm + '-' + pad(Math.min(d, +lastDay(pm).slice(8, 10))) };
    }
    var a = stats(records, cur, o, today), b = stats(records, prev, o, prev.to);
    return { period: period, current: a, previous: b,
      expenseChangePercent: changePercent(a.expenseMinor, b.expenseMinor),
      incomeChangePercent: changePercent(a.incomeMinor, b.incomeMinor),
      expenseDeltaMinor: a.expenseMinor - b.expenseMinor };
  }

  /** The last n months ending at endMonth (oldest first). */
  function monthlySeries(records, endMonth, n, o) {
    var first = shiftMonth(endMonth, -(n - 1)), items = flows(records, { from: first + '-01', to: lastDay(endMonth) }, o), out = [];
    for (var k = 0; k < n; k += 1) {
      var month = shiftMonth(first, k), part = items.filter(function (i) { return i.date.slice(0, 7) === month; });
      var inc = total(part, 'income'), exp = total(part, 'expense');
      out.push({ month: month, incomeMinor: inc, expenseMinor: exp, netMinor: inc - exp, count: part.length,
        savingsRate: inc > 0 ? money.share(inc - exp, inc) : null });
    }
    return out;
  }

  function dailySeries(records, range, o) {
    var items = flows(records, range, o), map = {}, out = [];
    items.forEach(function (i) { var e = map[i.date] || (map[i.date] = { incomeMinor: 0, expenseMinor: 0 }); e[i.type === 'income' ? 'incomeMinor' : 'expenseMinor'] += i.minor; });
    for (var d = range.from; d <= range.to && out.length < 4000; d = addDays(d, 1)) {
      var e = map[d] || { incomeMinor: 0, expenseMinor: 0 };
      out.push({ date: d, incomeMinor: e.incomeMinor, expenseMinor: e.expenseMinor });
    }
    return out;
  }

  /** Total balance of all accounts at the end of each day in range (reporting currency). */
  function balanceSeries(records, range, o) {
    var missing = [], delta = {}, base = 0;
    function conv(minor, cur) {
      var v = money.convert(minor, cur, o.currency, o.rates);
      if (v === null && missing.indexOf(cur) < 0) missing.push(cur);
      return v === null ? 0 : v;
    }
    records.forEach(function (r) {
      if (!r) return;
      if (r.kind === 'fin-account') base += conv(r.openingMinor || 0, r.currency);
      else if (r.kind === TX) {
        var sign = (r.txType === 'income' || r.txType === 'transfer-in') ? 1 : -1, v = sign * conv(r.amountMinor, r.currency);
        if (r.date < range.from) base += v; else if (r.date <= range.to) delta[r.date] = (delta[r.date] || 0) + v;
      }
    });
    var out = [], run = base;
    for (var d = range.from; d <= range.to && out.length < 4000; d = addDays(d, 1)) { run += delta[d] || 0; out.push({ date: d, balanceMinor: run }); }
    out.missing = missing;
    return out;
  }

  /** Cumulative savings (income minus expenses) month by month. */
  function savingsSeries(records, endMonth, n, o) {
    var run = 0;
    return monthlySeries(records, endMonth, n, o).map(function (m) { run += m.netMinor; return { month: m.month, netMinor: m.netMinor, cumulativeMinor: run }; });
  }

  /** Averages over the months that have expenses (the running month is excluded when older data exists). */
  function averages(records, today, o) {
    var m = today.slice(0, 7), series = monthlySeries(records, m, 12, o).filter(function (s) { return s.expenseMinor > 0; });
    var full = series.filter(function (s) { return s.month !== m; });
    var use = full.length ? full : series;
    var avgMonthly = use.length ? Math.round(use.reduce(function (s, x) { return s + x.expenseMinor; }, 0) / use.length) : null;
    var wk = stats(records, { from: addDays(today, -27), to: today }, o, today);
    return { avgMonthlyMinor: avgMonthly, monthsUsed: use.length, avgDailyMinor: wk.avgDailyMinor, avgWeeklyMinor: wk.avgWeeklyMinor };
  }

  function enoughData(records, today) {
    var from = addDays(today, -59), n = 0;
    records.forEach(function (t) { if (t && t.kind === TX && t.txType === 'expense' && t.date >= from && t.date <= today) n += 1; });
    return n >= 5;
  }

  /** Real-data insights. Returns [] when there is not enough information. */
  function insights(records, today, o) {
    var out = [];
    if (!enoughData(records, today)) return out;
    var cmp = compare(records, 'month', today, o), elapsed = +today.slice(8, 10), fmt = function (v) { return money.format(v, o.currency); };

    if (elapsed >= 7) {
      var prevMap = {}; cmp.previous.categories.forEach(function (c) { prevMap[c.categoryId] = c; });
      cmp.current.categories.map(function (c) {
        var p = prevMap[c.categoryId];
        return p && p.count >= 2 && c.count >= 2 ? { c: c, pct: changePercent(c.totalMinor, p.totalMinor), delta: c.totalMinor - p.totalMinor } : null;
      }).filter(function (x) { return x && x.pct >= 15 && x.delta > 0; })
        .sort(function (a, b) { return b.delta - a.delta; }).slice(0, 2).forEach(function (x) {
          out.push({ id: 'category-rise:' + x.c.categoryId, severity: 'warn', data: { categoryId: x.c.categoryId, percent: x.pct },
            text: 'В этом месяце расходы на «' + x.c.title + '» выросли на ' + Math.round(x.pct) + '% по сравнению с тем же периодом прошлого месяца.' });
        });
    }

    var ws = stats(records, { from: weekStart(today), to: today }, o, today);
    if (ws.expenseCount >= 3 && ws.topCategory) {
      out.push({ id: 'week-top-category', severity: 'info', data: { categoryId: ws.topCategory.categoryId },
        text: 'Больше всего денег за неделю ушло на «' + ws.topCategory.title + '»: ' + fmt(ws.topCategory.totalMinor) + '.' });
    }

    budgets.allStatuses(records, today, { rates: o.rates }).forEach(function (s) {
      if (s.forecast && s.forecast.willExceed && s.level < 100 && s.forecast.exceedDate) {
        var name = s.scope === 'total' ? 'бюджет' : 'бюджет «' + info(s.categoryId, o).title + '»';
        out.push({ id: 'budget-pace:' + s.budgetId, severity: 'warn', data: { budgetId: s.budgetId, date: s.forecast.exceedDate },
          text: 'При текущем темпе расходов ' + name + ' будет исчерпан раньше конца ' + (s.period === 'week' ? 'недели' : 'месяца') + ' — около ' + ddmm(s.forecast.exceedDate) + '.' });
      }
    });

    var m = today.slice(0, 7), subs = [2, 1, 0].map(function (k) {
      var mo = shiftMonth(m, -k);
      return flows(records, { from: mo + '-01', to: lastDay(mo) }, o).filter(function (i) { return i.type === 'expense' && i.categoryId === 'exp-subscriptions'; })
        .reduce(function (s, i) { return s + i.minor; }, 0);
    });
    if (subs[0] > 0 && subs[1] > subs[0] && subs[2] > subs[1] && elapsed >= 15) {
      out.push({ id: 'subscriptions-growth', severity: 'warn', data: { months: subs },
        text: 'За последние три месяца расходы на подписки выросли: с ' + fmt(subs[0]) + ' до ' + fmt(subs[2]) + '.' });
    }

    if (cmp.current.incomeMinor > 0) {
      var rate = cmp.current.savingsRate;
      if (rate >= 1) out.push({ id: 'savings-rate', severity: 'good', data: { percent: rate },
        text: 'В этом месяце удаётся сохранять ' + Math.floor(rate) + '% доходов.' });
      else if (cmp.current.netMinor < 0) out.push({ id: 'overspend', severity: 'warn', data: { minor: -cmp.current.netMinor },
        text: 'В этом месяце расходы превышают доходы на ' + fmt(-cmp.current.netMinor) + '.' });
    }
    return out;
  }

  return Object.freeze({ changePercent: changePercent, flows: flows, stats: stats, categoryBreakdown: categoryBreakdown,
    compare: compare, monthlySeries: monthlySeries, dailySeries: dailySeries, balanceSeries: balanceSeries,
    savingsSeries: savingsSeries, averages: averages, enoughData: enoughData, insights: insights,
    weekStart: weekStart, shiftMonth: shiftMonth });
}));
