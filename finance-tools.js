/* HVF finance tools: three calculators built on the user's own data. Pure logic, integer minor units only.
 *  - dailyBudget:   how much can be spent per day until a date (spendable money minus planned payments)
 *  - simulate / required: savings simulator with optional yearly interest, monthly compounding
 *  - subscriptions: what active subscriptions cost per month and per year, and what is due soon
 * Money in another currency is converted only with a saved rate; no rate means "not counted", never a guess. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(
    node ? require('./finance-money.js') : root.HVFMoney,
    node ? require('./finance-ledger.js') : root.HVFLedger,
    node ? require('./finance-recurring.js') : root.HVFRecurring);
  if (node) module.exports = api;
  if (root) root.HVFTools = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, ledger, recurring) {
  'use strict';

  var MAX_MONTHS = 1200;               // 100 years: beyond that "never" is the honest answer
  var MAX_RATE = 100n * 100000000n;    // 100 % per year, scaled like money.parseRate
  var SCALE = 100000000n;

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }

  /* ----------------------------------------------------------------- dates */
  function validDate(text) {
    if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    var d = new Date(text + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
  }
  function dayNumber(text) { return Math.floor(new Date(text + 'T00:00:00Z').getTime() / 86400000); }
  function daysBetween(from, to) { return dayNumber(to) - dayNumber(from); }
  function addDays(text, n) { return new Date((dayNumber(text) + n) * 86400000).toISOString().slice(0, 10); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function endOfMonth(text) { var y = +text.slice(0, 4), m = +text.slice(5, 7); return y + '-' + pad(m) + '-' + pad(daysInMonth(y, m)); }
  /** Same day number n months later; the 31st lands on the last day of a shorter month. */
  function addMonths(text, n) {
    var y = +text.slice(0, 4), m = +text.slice(5, 7) - 1, d = +text.slice(8, 10), total = m + n;
    var ny = y + Math.floor(total / 12), nm = ((total % 12) + 12) % 12;
    return ny + '-' + pad(nm + 1) + '-' + pad(Math.min(d, daysInMonth(ny, nm + 1)));
  }

  function converter(o, missing) {
    return function (minor, currency) {
      var v = money.convert(minor, currency, o.currency, o.rates);
      if (v === null) { if (missing.indexOf(currency) < 0) missing.push(currency); return null; }
      return v;
    };
  }

  /* ---------------------------------------------------------- daily budget */
  /** o: { currency, rates, today, endDate }. Spendable money = every active account except savings.
   *  Planned expenses (including overdue unconfirmed ones) up to endDate are reserved first.
   *  Planned income is NOT counted: it is not money you have yet. */
  function dailyBudget(records, o) {
    if (!o || !validDate(o.today) || !validDate(o.endDate)) fail('date', 'Укажи существующую дату окончания периода.');
    if (o.endDate < o.today) fail('past', 'Дата окончания периода уже прошла.');
    var missing = [], conv = converter(o, missing);
    var available = 0;
    ledger.accounts(records).filter(function (a) { return !a.archived && a.type !== 'savings'; }).forEach(function (a) {
      var v = conv(ledger.accountBalance(records, a.id), a.currency); if (v !== null) available += v;
    });
    var planned = 0, plannedIncome = 0, overdue = 0, count = 0;
    recurring.upcoming(records, '1990-01-01', o.endDate).forEach(function (p) {
      var v = conv(p.amountMinor, p.currency); if (v === null) return;
      if (p.txType === 'expense') { planned += v; count += 1; if (p.date < o.today) overdue += 1; }
      else if (p.txType === 'income') plannedIncome += v;
    });
    var days = daysBetween(o.today, o.endDate) + 1, free = available - planned;
    var daily = free > 0 ? Math.floor(free / days) : 0;
    var weekly = free > 0 ? Math.floor(free * 7 / days) : 0;
    // what the user really spends: the last 30 days (today included), same currency only
    var from = addDays(o.today, -29), spent = 0;
    ledger.transactions(records).forEach(function (t) {
      if (t.txType === 'expense' && t.currency === o.currency && t.date >= from && t.date <= o.today) spent += t.amountMinor;
    });
    var avg = Math.floor(spent / 30);
    var status = free <= 0 ? 'none' : (avg > 0 && daily < avg ? 'tight' : 'ok');
    return { currency: o.currency, endDate: o.endDate, days: days, availableMinor: available, plannedExpenseMinor: planned, plannedCount: count,
      overdueCount: overdue, plannedIncomeMinor: plannedIncome, freeMinor: free, dailyMinor: daily, weeklyMinor: weekly,
      avgDailyMinor: avg, status: status, missingCurrencies: missing };
  }

  /* ------------------------------------------------------ savings simulator */
  function rateOf(text) {
    if (text === '' || text === null || text === undefined) return 0n;
    var norm = String(text).trim().replace(',', '.');
    if (norm === '' || /^0+(\.0*)?$/.test(norm)) return 0n;
    var scaled = money.parseRate(norm);
    if (scaled === null) fail('rate', 'Ставка должна быть числом, например 8,5.');
    if (scaled > MAX_RATE) fail('rate', 'Ставка не может быть больше 100% годовых.');
    return scaled;
  }
  function wholeMinor(value, label, min) {
    if (!Number.isSafeInteger(value) || value < min) fail('amount', label + ' должна быть целым числом не меньше ' + min + ' в минимальных единицах.');
    return BigInt(value);
  }

  /** o: { targetMinor, savedMinor, monthlyMinor, ratePercent, today }. Interest accrues once a month on the balance
   *  at the start of the month (rate / 12), rounded half up to the minor unit, then the contribution is added. */
  function simulate(o) {
    if (!o || !validDate(o.today)) fail('date', 'Нужна сегодняшняя дата.');
    var target = wholeMinor(o.targetMinor, 'Цель', 1), saved = wholeMinor(o.savedMinor, 'Накопленная сумма', 0), contrib = wholeMinor(o.monthlyMinor, 'Взнос', 0);
    var rate = rateOf(o.ratePercent), balance = saved, interestTotal = 0n, denom = 1200n * SCALE;
    var result = { reached: false, months: null, finishDate: '', finalMinor: Number(saved), contributedMinor: 0, interestMinor: 0, never: false };
    if (balance >= target) { result.reached = true; result.months = 0; result.finishDate = o.today; return result; }
    if (contrib === 0n && rate === 0n) { result.never = true; return result; }
    for (var m = 1; m <= MAX_MONTHS; m += 1) {
      var interest = (balance * rate * 2n + denom) / (2n * denom);
      balance += interest + contrib; interestTotal += interest;
      if (balance >= target) {
        result.reached = true; result.months = m; result.finishDate = addMonths(o.today, m); result.finalMinor = Number(balance);
        result.contributedMinor = Number(contrib * BigInt(m)); result.interestMinor = Number(interestTotal);
        return result;
      }
    }
    result.never = true; result.finalMinor = Number(balance);
    return result;
  }

  /** Smallest monthly contribution that reaches the target within `months` months. */
  function required(o) {
    if (!o || !validDate(o.today)) fail('date', 'Нужна сегодняшняя дата.');
    if (!Number.isInteger(o.months) || o.months < 1 || o.months > MAX_MONTHS) fail('months', 'Срок должен быть от 1 до ' + MAX_MONTHS + ' месяцев.');
    wholeMinor(o.targetMinor, 'Цель', 1); wholeMinor(o.savedMinor, 'Накопленная сумма', 0); rateOf(o.ratePercent);
    function enough(monthly) { var r = simulate({ targetMinor: o.targetMinor, savedMinor: o.savedMinor, monthlyMinor: monthly, ratePercent: o.ratePercent, today: o.today }); return r.reached && r.months <= o.months; }
    if (o.savedMinor >= o.targetMinor) return { monthlyMinor: 0, months: o.months, result: simulate({ targetMinor: o.targetMinor, savedMinor: o.savedMinor, monthlyMinor: 0, ratePercent: o.ratePercent, today: o.today }) };
    var lo = 0, hi = o.targetMinor;            // one month at the full target always suffices
    while (lo < hi) { var mid = Math.floor((lo + hi) / 2); if (enough(mid)) hi = mid; else lo = mid + 1; }
    return { monthlyMinor: lo, months: o.months, result: simulate({ targetMinor: o.targetMinor, savedMinor: o.savedMinor, monthlyMinor: lo, ratePercent: o.ratePercent, today: o.today }) };
  }

  /* ---------------------------------------------------------- subscriptions */
  /** o: { currency, rates, today }. Only active expense subscriptions that have not ended. */
  function subscriptions(records, o) {
    if (!o || !validDate(o.today)) fail('date', 'Нужна сегодняшняя дата.');
    var missing = [], conv = converter(o, missing), all = recurring.recurring(records).filter(function (r) { return r.subscription && r.txType === 'expense'; });
    var items = [], paused = 0, ended = 0, monthly = 0;
    all.forEach(function (r) {
      if (!r.active) { paused += 1; return; }
      if (r.endDate && r.endDate < o.today) { ended += 1; return; }
      var own = recurring.monthlyMinor(r), v = conv(own, r.currency);
      if (v === null) return;
      monthly += v;
      items.push({ id: r.id, title: r.title, frequency: r.frequency, interval: r.interval, amountMinor: r.amountMinor, currency: r.currency,
        monthlyMinor: v, yearlyMinor: v * 12, nextDate: r.nextDate, overdue: r.nextDate < o.today });
    });
    items.sort(function (a, b) { return b.monthlyMinor - a.monthlyMinor || (a.title < b.title ? -1 : 1); });
    var horizon = addDays(o.today, 30), soon = 0, soonList = [];
    recurring.upcoming(records, '1990-01-01', horizon).forEach(function (p) {
      if (!p.subscription || p.txType !== 'expense') return;
      var v = conv(p.amountMinor, p.currency); if (v === null) return;
      soon += v; soonList.push({ title: p.title, date: p.date, amountMinor: p.amountMinor, currency: p.currency, overdue: p.date < o.today });
    });
    items.forEach(function (i) { i.sharePercent = monthly > 0 ? money.share(i.monthlyMinor, monthly) : 0; });
    return { currency: o.currency, items: items, monthlyMinor: monthly, yearlyMinor: monthly * 12, dueSoonMinor: soon, dueSoon: soonList,
      pausedCount: paused, endedCount: ended, missingCurrencies: missing };
  }

  return Object.freeze({
    MAX_MONTHS: MAX_MONTHS, validDate: validDate, daysBetween: daysBetween, addDays: addDays, addMonths: addMonths, endOfMonth: endOfMonth,
    dailyBudget: dailyBudget, simulate: simulate, required: required, subscriptions: subscriptions
  });
}));
