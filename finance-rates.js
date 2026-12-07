/* HVF finance rates: exchange rates for converting between BYN, USD, EUR, RUB and PLN.
 * One record per date, kept in the shared section 2000-11:
 *   fin-rates: { id: 'rates-YYYY-MM-DD', kind: 'fin-rates', month: '2000-11', base: 'BYN',
 *                date, values: { USD: '3.0412', ... }, source: 'manual' | 'nbrb' }
 * values[c] is how many BYN one unit of c costs (decimal string, no floats).
 * The National Bank of Belarus quotes some currencies per 10 or 100 units (Cur_Scale);
 * parseNbrb divides that out exactly. Rates are never guessed: no rate means no conversion. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney);
  if (node) module.exports = api;
  if (root) root.HVFRates = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  var KIND = 'fin-rates', MONTH = '2000-11', BASE = 'BYN';
  var FOREIGN = ['USD', 'EUR', 'RUB', 'PLN'];
  var KEEP = 90;                      // newest rate records kept; older ones are pruned
  var MAX_AGE_DAYS = 3;               // older than this the UI calls the rates stale
  var SCALE = 100000000n;             // money.parseRate keeps 8 decimals

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }

  function validDate(text) {
    if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    var d = new Date(text + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
  }

  function isForeign(code) { return FOREIGN.indexOf(code) >= 0; }

  /** BigInt scaled by 1e8 -> '3.0412' (at least 4 decimals, trailing zeros trimmed down to 4). */
  function toDecimal(scaled) {
    var whole = scaled / SCALE, frac = String(scaled % SCALE).padStart(8, '0');
    while (frac.length > 4 && frac.charAt(frac.length - 1) === '0') frac = frac.slice(0, -1);
    return whole.toString() + '.' + frac;
  }

  /** 'USD rate text or number' -> canonical decimal string, or null when it is not a positive number. */
  function normalize(value) {
    var scaled = money.parseRate(value);
    return scaled === null ? null : toDecimal(scaled);
  }

  /** The Belarus National Bank daily list (https://api.nbrb.by/exrates/rates?periodicity=0):
   *  [{ Cur_Abbreviation:'USD', Cur_Scale:1, Cur_OfficialRate:3.0412, Date:'2026-12-02T00:00:00' }, ...]
   *  -> { date, values, missing, source:'nbrb' } with the rate of ONE unit of each supported currency. */
  function parseNbrb(list) {
    if (!Array.isArray(list)) fail('format', 'НБРБ вернул неожиданный ответ.');
    var values = {}, date = '';
    list.forEach(function (row) {
      if (!row || !isForeign(row.Cur_Abbreviation)) return;
      var scale = Number(row.Cur_Scale);
      if (!Number.isInteger(scale) || scale < 1 || scale > 1000000) return;
      var scaled = money.parseRate(row.Cur_OfficialRate);
      if (scaled === null) return;
      var divisor = BigInt(scale);
      var perUnit = (scaled * 2n + divisor) / (2n * divisor);   // round half up
      if (perUnit <= 0n) return;
      values[row.Cur_Abbreviation] = toDecimal(perUnit);
      var d = String(row.Date || '').slice(0, 10);
      if (validDate(d) && d > date) date = d;
    });
    if (!Object.keys(values).length) fail('empty', 'В ответе НБРБ нет нужных валют.');
    if (!date) fail('date', 'В ответе НБРБ нет даты курсов.');
    return { date: date, values: values, missing: FOREIGN.filter(function (c) { return !values[c]; }), source: 'nbrb' };
  }

  function ofKind(records) { return records.filter(function (r) { return r && r.kind === KIND; }); }

  /** input: { date, values: { USD: '3,04', ... }, source? }. Saving a date that already has a record merges
   *  the currencies, so typing only USD never wipes EUR for the same day. Old records beyond KEEP are removed. */
  function plan(records, input) {
    if (!input || !validDate(input.date)) fail('date', 'Укажи существующую дату курса.');
    var clean = {};
    Object.keys(input.values || {}).forEach(function (code) {
      var raw = input.values[code];
      if (raw === '' || raw === null || raw === undefined) return;
      if (!isForeign(code)) fail('currency', 'Курс можно задать для ' + FOREIGN.join(', ') + '.');
      var norm = normalize(raw);
      if (norm === null) fail('rate', 'Курс ' + code + ' должен быть положительным числом, например 3,0412.');
      clean[code] = norm;
    });
    if (!Object.keys(clean).length) fail('empty', 'Укажи хотя бы один курс.');
    var id = 'rates-' + input.date;
    var old = ofKind(records).filter(function (r) { return r.id === id; })[0];
    var merged = Object.assign({}, old && old.values, clean);
    var source = input.source === 'nbrb' ? 'nbrb' : 'manual';
    if (old && old.source !== source) source = 'manual';        // mixed sources: the user touched it by hand
    var record = { id: id, kind: KIND, month: MONTH, base: BASE, date: input.date, values: merged, source: source };
    var rest = ofKind(records).filter(function (r) { return r.id !== id; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var drop = rest.slice(KEEP - 1).map(function (r) { return r.id; });
    return { put: [record], remove: drop };
  }

  function remove(records, id) {
    if (!ofKind(records).some(function (r) { return r.id === id; })) fail('missing', 'Курс не найден.');
    return { put: [], remove: [id] };
  }

  function dayNumber(text) { return Math.floor(new Date(text + 'T00:00:00Z').getTime() / 86400000); }

  /** Whole days between the rates' date and today (0 = today). null when there are no rates. */
  function ageDays(rates, today) {
    if (!rates || !validDate(rates.date) || !validDate(today)) return null;
    return dayNumber(today) - dayNumber(rates.date);
  }

  function isStale(rates, today) {
    var age = ageDays(rates, today);
    return age === null || age > MAX_AGE_DAYS;
  }

  /** History for the screen: newest first. */
  function history(records) {
    return ofKind(records).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  }

  /** Which of the currencies in use have no rate at all (the UI asks only for those first). */
  function missingFor(rates, used) {
    return (used || []).filter(function (c) {
      return c !== BASE && isForeign(c) && !(rates && rates.values && money.parseRate(rates.values[c]) !== null);
    });
  }

  return Object.freeze({
    KIND: KIND, MONTH: MONTH, BASE: BASE, FOREIGN: FOREIGN, KEEP: KEEP, MAX_AGE_DAYS: MAX_AGE_DAYS,
    validDate: validDate, normalize: normalize, parseNbrb: parseNbrb, plan: plan, remove: remove,
    ageDays: ageDays, isStale: isStale, history: history, missingFor: missingFor
  });
}));
