/* HVF finance recurring payments and subscriptions. Pure logic; mutating
 * functions return { put, remove }. Rules:
 *  - nothing is posted before its date;
 *  - mode 'confirm' (default) never posts without confirm(); mode 'auto' is
 *    only posted by autoPost() for dates that have already arrived;
 *  - a posted occurrence has a deterministic id, so it can never be posted twice. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney, node ? require('./finance-ledger.js') : root.HVFLedger);
  if (node) module.exports = api;
  if (root) root.HVFRecurring = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, ledger) {
  'use strict';

  var KIND = 'fin-recurring', RECURRING_MONTH = '2000-09', CAP = 366;
  var FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'];
  var DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function validDate(d) {
    if (!DATE_RE.test(d || '')) return false;
    var p = d.split('-').map(Number), x = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return x.getUTCMonth() === p[1] - 1 && x.getUTCDate() === p[2];
  }
  function addDays(date, n) { var d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function addMonths(date, n, anchorDay) {
    var y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return y + '-' + pad(m + 1) + '-' + pad(Math.min(anchorDay, last));
  }

  /** The occurrence following `date`; month-end days are clamped (31st -> 30th/28th) but keep the anchor. */
  function nextAfter(date, frequency, interval, anchorDay) {
    if (frequency === 'daily') return addDays(date, interval);
    if (frequency === 'weekly') return addDays(date, 7 * interval);
    if (frequency === 'monthly') return addMonths(date, interval, anchorDay);
    return addMonths(date, 12 * interval, anchorDay);
  }

  function recurring(records) { return records.filter(function (r) { return r && r.kind === KIND; }); }
  function find(records, id) { return recurring(records).filter(function (r) { return r.id === id; })[0] || null; }
  function account(records, id) {
    return records.filter(function (r) { return r && r.kind === 'fin-account' && r.id === id; })[0] || null;
  }
  function txId(rec, date) { return 'fin-rec-' + rec.id + '-' + date; }
  function txExists(records, id) { return records.some(function (r) { return r && r.id === id; }); }

  function clean(records, input) {
    var title = String(input.title || '').trim();
    if (!title) fail('title', 'Укажи название платежа.');
    if (title.length > 80) fail('title', 'Название платежа слишком длинное.');
    if (input.txType !== 'income' && input.txType !== 'expense') fail('type', 'Тип платежа: доход или расход.');
    if (!money.isMinor(input.amountMinor) || input.amountMinor <= 0) fail('amount', 'Сумма должна быть больше нуля.');
    var acc = account(records, input.accountId);
    if (!acc) fail('account', 'Выбери счёт списания или зачисления.');
    if (acc.archived) fail('account', 'Счёт в архиве.');
    if (FREQUENCIES.indexOf(input.frequency) < 0) fail('frequency', 'Выбери периодичность.');
    var interval = input.interval === undefined ? 1 : input.interval;
    if (!Number.isInteger(interval) || interval < 1 || interval > 60) fail('interval', 'Интервал должен быть от 1 до 60.');
    if (!validDate(input.startDate)) fail('date', 'Дата начала указана неверно.');
    if (input.endDate && (!validDate(input.endDate) || input.endDate < input.startDate)) fail('end', 'Дата окончания указана неверно.');
    var mode = input.mode === 'auto' ? 'auto' : 'confirm';
    return { title: title, txType: input.txType, amountMinor: input.amountMinor, accountId: acc.id, currency: acc.currency,
      categoryId: String(input.categoryId || ''), frequency: input.frequency, interval: interval,
      endDate: input.endDate || '', mode: mode, subscription: !!input.subscription };
  }

  function createRecurring(records, input) {
    if (!input || !input.id) fail('id', 'У платежа нет идентификатора.');
    if (txExists(records, input.id)) fail('duplicate', 'Платёж уже создан.');
    var v = clean(records, input);
    return { put: [Object.assign({ id: input.id, kind: KIND, month: RECURRING_MONTH, startDate: input.startDate,
      anchorDay: Number(input.startDate.slice(8, 10)), nextDate: input.startDate, active: true }, v)], remove: [] };
  }

  /** Changing amount/mode/title is safe; the schedule (nextDate) is kept unless startDate is given. */
  function updateRecurring(records, id, patch) {
    var old = find(records, id);
    if (!old) fail('missing', 'Платёж не найден.');
    var merged = Object.assign({}, old, patch);
    var v = clean(records, merged);
    var next = Object.assign({}, old, v);
    if (patch.startDate && patch.startDate !== old.startDate) {
      next.startDate = patch.startDate; next.anchorDay = Number(patch.startDate.slice(8, 10)); next.nextDate = patch.startDate;
    }
    if (patch.active !== undefined) next.active = !!patch.active;
    return { put: [next], remove: [] };
  }

  function deleteRecurring(records, id) {
    if (!find(records, id)) fail('missing', 'Платёж не найден.');
    return { put: [], remove: [id] }; // already posted transactions stay in the history
  }

  function advance(rec) {
    var next = nextAfter(rec.nextDate, rec.frequency, rec.interval, rec.anchorDay);
    var done = !!rec.endDate && next > rec.endDate;
    return Object.assign({}, rec, { nextDate: next, active: done ? false : rec.active });
  }

  /** Occurrence dates of one payment inside [from, to], never before nextDate. */
  function occurrences(rec, from, to) {
    var out = [], d = rec.nextDate;
    for (var i = 0; i < 2000 && d <= to && out.length < CAP; i += 1) {
      if (rec.endDate && d > rec.endDate) break;
      if (d >= from) out.push(d);
      d = nextAfter(d, rec.frequency, rec.interval, rec.anchorDay);
    }
    return out;
  }

  /** Planned (not yet posted) operations in a window, for the payment calendar. */
  function upcoming(records, from, to) {
    var list = [];
    recurring(records).forEach(function (r) {
      if (!r.active) return;
      occurrences(r, from, to).forEach(function (date) {
        list.push({ recurringId: r.id, date: date, title: r.title, txType: r.txType, amountMinor: r.amountMinor,
          currency: r.currency, accountId: r.accountId, categoryId: r.categoryId, mode: r.mode, subscription: r.subscription });
      });
    });
    return list.sort(function (a, b) { return a.date === b.date ? (a.title < b.title ? -1 : 1) : (a.date < b.date ? -1 : 1); });
  }

  /** Payments whose date has arrived and that still wait for the user (confirm mode). */
  function due(records, today) {
    return recurring(records).filter(function (r) { return r.active && r.mode === 'confirm' && r.nextDate <= today; });
  }

  function post(records, rec, date, amountMinor) {
    var id = txId(rec, date);
    if (txExists(records, id)) fail('duplicate', 'Платёж за ' + date + ' уже проведён.');
    var plan = ledger.createTransaction(records, { id: id, type: rec.txType, accountId: rec.accountId,
      amountMinor: amountMinor || rec.amountMinor, date: date, categoryId: rec.categoryId, title: rec.title });
    var tx = Object.assign({}, plan.put[0], { recurringId: rec.id });
    return tx;
  }

  /** User confirms the next occurrence (optionally with the real amount). */
  function confirm(records, id, options) {
    var rec = find(records, id);
    if (!rec) fail('missing', 'Платёж не найден.');
    if (!rec.active) fail('inactive', 'Платёж отключён.');
    options = options || {};
    if (options.today && rec.nextDate > options.today) fail('early', 'Дата платежа ещё не наступила.');
    var amount = options.amountMinor === undefined ? rec.amountMinor : options.amountMinor;
    if (!money.isMinor(amount) || amount <= 0) fail('amount', 'Сумма должна быть больше нуля.');
    return { put: [post(records, rec, rec.nextDate, amount), advance(rec)], remove: [] };
  }

  /** Skip the next occurrence without creating a transaction. */
  function skip(records, id) {
    var rec = find(records, id);
    if (!rec || !rec.active) fail('missing', 'Платёж не найден или отключён.');
    return { put: [advance(rec)], remove: [] };
  }

  /** Posts every arrived occurrence of 'auto' payments (catch-up included). Future dates are never touched. */
  function autoPost(records, today) {
    var put = [], working = records.slice();
    recurring(records).forEach(function (r0) {
      var rec = r0, guard = 0;
      while (rec.active && rec.mode === 'auto' && rec.nextDate <= today && guard < CAP) {
        var id = txId(rec, rec.nextDate);
        if (!txExists(working, id)) { var tx = post(working, rec, rec.nextDate); put.push(tx); working.push(tx); }
        rec = advance(rec); guard += 1;
      }
      if (rec !== r0) put.push(rec);
    });
    return { put: put, remove: [] };
  }

  /** Cost per month in minor units (rounded), for subscription analytics. */
  function monthlyMinor(rec) {
    var a = BigInt(rec.amountMinor), n = BigInt(rec.interval), num, den;
    if (rec.frequency === 'daily') { num = a * 487n; den = 16n * n; }
    else if (rec.frequency === 'weekly') { num = a * 52n; den = 12n * n; }
    else if (rec.frequency === 'monthly') { num = a; den = n; }
    else { num = a; den = 12n * n; }
    return Number((num * 2n + den) / (den * 2n));
  }

  return Object.freeze({ KIND: KIND, RECURRING_MONTH: RECURRING_MONTH, FREQUENCIES: FREQUENCIES, nextAfter: nextAfter,
    recurring: recurring, find: find, createRecurring: createRecurring, updateRecurring: updateRecurring,
    deleteRecurring: deleteRecurring, occurrences: occurrences, upcoming: upcoming, due: due, confirm: confirm,
    skip: skip, autoPost: autoPost, monthlyMinor: monthlyMinor });
}));
