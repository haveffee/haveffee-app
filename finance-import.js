/* HVF finance CSV import. Two steps: preview() validates every row and shows
 * what would happen (new / duplicate / error) without saving anything; plan()
 * turns the new rows into ledger records. Re-importing the same file adds
 * nothing: rows already present are detected as duplicates. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(
    node ? require('./finance-money.js') : root.HVFMoney,
    node ? require('./finance-ledger.js') : root.HVFLedger,
    node ? require('./finance-categories.js') : root.HVFFinanceCategories);
  if (node) module.exports = api;
  if (root) root.HVFFinanceImport = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, ledger, cats) {
  'use strict';

  var MAX_ROWS = 5000, MAX_BYTES = 5 * 1024 * 1024;
  var ALIASES = {
    date: ['дата', 'date'], time: ['время', 'time'], type: ['тип', 'type'], account: ['счет', 'account'],
    amount: ['сумма', 'amount'], currency: ['валюта', 'currency'], category: ['категория', 'category'],
    title: ['название', 'title', 'description', 'описание', 'наименование'], note: ['комментарий', 'note', 'comment', 'memo'],
    tags: ['теги', 'tags'], payMethod: ['способ оплаты', 'payment', 'payment method']
  };

  function normHeader(h) { return String(h || '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/ё/g, 'е'); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function validDate(y, m, d) {
    if (y < 1990 || y > 2100) return false;
    var x = new Date(Date.UTC(y, m - 1, d));
    return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
  }

  /** RFC-4180-style parser: quotes, doubled quotes, CRLF/LF, delimiter ; , or tab. */
  function parseCsv(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var first = text.split(/\r?\n/)[0] || '', counts = { ';': 0, ',': 0, '\t': 0 }, q = false;
    for (var i = 0; i < first.length; i += 1) {
      var ch = first[i];
      if (ch === '"') q = !q; else if (!q && counts[ch] !== undefined) counts[ch] += 1;
    }
    var delimiter = counts[';'] >= counts[','] && counts[';'] >= counts['\t'] ? ';' : (counts['\t'] > counts[','] ? '\t' : ',');
    var rows = [], row = [], cell = '', inQ = false;
    for (var k = 0; k < text.length; k += 1) {
      var c = text[k];
      if (inQ) {
        if (c === '"') { if (text[k + 1] === '"') { cell += '"'; k += 1; } else inQ = false; } else cell += c;
      } else if (c === '"') inQ = true;
      else if (c === delimiter) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[k + 1] === '\n') k += 1;
        row.push(cell); cell = '';
        if (row.some(function (x) { return x.trim() !== ''; })) rows.push(row);
        row = [];
      } else cell += c;
    }
    row.push(cell);
    if (row.some(function (x) { return x.trim() !== ''; })) rows.push(row);
    return { delimiter: delimiter, rows: rows };
  }

  function mapHeader(header) {
    var map = {};
    header.forEach(function (h, idx) {
      var n = normHeader(h);
      Object.keys(ALIASES).forEach(function (key) { if (map[key] === undefined && ALIASES[key].indexOf(n) >= 0) map[key] = idx; });
    });
    return map;
  }

  /** Undo the leading apostrophe that export adds against spreadsheet formulas. */
  function text(v) { var s = String(v == null ? '' : v).trim(); return /^'[=+\-@]/.test(s) ? s.slice(1) : s; }

  function parseDate(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s) || null, y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
    else return null;
    return validDate(y, mo, d) ? y + '-' + pad(mo) + '-' + pad(d) : null;
  }
  function parseTime(s) {
    if (!s) return '';
    var m = /^(\d{1,2}):(\d{2})/.exec(s);
    return m && +m[1] < 24 && +m[2] < 60 ? pad(+m[1]) + ':' + m[2] : null;
  }
  /** "-1 234,50 BYN" -> { negative:true, minor:123450 }. */
  function parseSignedAmount(s) {
    var v = String(s || '').trim(), negative = /^[-\u2212(]/.test(v);
    var minor = money.parseAmount(v.replace(/^[-\u2212(+]\s*/, '').replace(/^[$€₽]\s*/, '')
      .replace(/[)\s\u00a0]*(?:BYN|USD|EUR|RUB|PLN|руб\.?|р\.?|\$|€|₽|zł)?\)?$/i, ''));
    return minor === null ? null : { negative: negative, minor: minor };
  }
  function typeFrom(s, signed) {
    var t = normHeader(s);
    if (/^(доход|income|приход)/.test(t)) return 'income';
    if (/^(расход|expense|трата)/.test(t)) return 'expense';
    if (/^(перевод|transfer)/.test(t)) return 'transfer';
    return signed ? (signed.negative ? 'expense' : 'income') : null;
  }
  function dupKey(accountId, type, minor, date, title) { return [accountId, type, minor, date, String(title || '').trim().toLowerCase()].join('|'); }

  /** options: { accounts:[{id,name,currency,archived}], defaultAccountId, customCategories:[{id,title,type}] }. */
  function preview(csvText, records, options) {
    options = options || {};
    var res = { delimiter: ';', mapping: {}, rows: [], counts: { total: 0, new: 0, duplicate: 0, error: 0, warnings: 0 }, fatal: '' };
    if (!csvText || !String(csvText).trim()) { res.fatal = 'Файл пустой.'; return res; }
    if (String(csvText).length > MAX_BYTES) { res.fatal = 'Файл слишком большой (максимум 5 МБ).'; return res; }
    var parsed = parseCsv(csvText); res.delimiter = parsed.delimiter;
    if (parsed.rows.length < 2) { res.fatal = 'В файле нет строк с данными.'; return res; }
    var map = mapHeader(parsed.rows[0]); res.mapping = map;
    if (map.date === undefined || map.amount === undefined) { res.fatal = 'Не найдены обязательные колонки «Дата» и «Сумма».'; return res; }
    if (map.account === undefined && !options.defaultAccountId) { res.fatal = 'Нет колонки «Счёт»: выбери счёт для импорта.'; return res; }
    if (parsed.rows.length - 1 > MAX_ROWS) { res.fatal = 'Слишком много строк (максимум ' + MAX_ROWS + ').'; return res; }

    var accounts = options.accounts || [], byName = {};
    accounts.forEach(function (a) { byName[normHeader(a.name)] = a; });
    var catIndex = {};
    ['expense', 'income'].forEach(function (type) {
      cats.list(type).concat((options.customCategories || []).filter(function (c) { return c.type === type; })).forEach(function (c) { catIndex[type + ':' + normHeader(c.title)] = c.id; });
    });
    var existing = {};
    records.forEach(function (r) {
      if (r && r.kind === 'fin-tx' && (r.txType === 'income' || r.txType === 'expense')) {
        var k = dupKey(r.accountId, r.txType, r.amountMinor, r.date, r.title); existing[k] = (existing[k] || 0) + 1;
      }
    });
    var seen = {};

    parsed.rows.slice(1).forEach(function (cols, i) {
      var line = i + 2, get = function (key) { return map[key] === undefined ? '' : text(cols[map[key]]); };
      var row = { line: line, status: 'new', reason: '', warnings: [], input: null };
      function bad(reason) { row.status = 'error'; row.reason = reason; }
      var date = parseDate(get('date')), time = parseTime(get('time')), signed = parseSignedAmount(get('amount'));
      var account = map.account === undefined ? accounts.filter(function (a) { return a.id === options.defaultAccountId; })[0]
        : (get('account') ? byName[normHeader(get('account'))] : accounts.filter(function (a) { return a.id === options.defaultAccountId; })[0]);
      var type = typeFrom(get('type'), signed);
      if (!date) bad('Неверная дата «' + get('date') + '».');
      else if (time === null) bad('Неверное время «' + get('time') + '».');
      else if (!signed || signed.minor <= 0) bad('Неверная сумма «' + get('amount') + '».');
      else if (!type) bad('Не удалось определить тип операции.');
      else if (type === 'transfer') bad('Переводы через CSV не импортируются — используй резервную копию.');
      else if (!account) bad(get('account') ? 'Счёт «' + get('account') + '» не найден.' : 'Не указан счёт.');
      else if (account.archived) bad('Счёт «' + account.name + '» в архиве.');
      else if (get('currency') && get('currency').toUpperCase() !== account.currency) bad('Валюта ' + get('currency') + ' не совпадает с валютой счёта (' + account.currency + ').');
      if (row.status === 'new') {
        var catTitle = get('category'), catId = catTitle ? (catIndex[type + ':' + normHeader(catTitle)] || '') : '';
        if (catTitle && !catId) row.warnings.push('Категория «' + catTitle + '» не найдена — операция будет без категории.');
        row.input = { type: type, accountId: account.id, amountMinor: signed.minor, date: date, time: time || '', categoryId: catId,
          title: get('title'), note: get('note'), tags: get('tags'), payMethod: get('payMethod') };
        var key = dupKey(account.id, type, signed.minor, date, row.input.title);
        seen[key] = (seen[key] || 0) + 1;
        if (seen[key] <= (existing[key] || 0)) { row.status = 'duplicate'; row.reason = 'Такая операция уже есть.'; }
      }
      res.counts.total += 1; res.counts[row.status] += 1; res.counts.warnings += row.warnings.length ? 1 : 0;
      res.rows.push(row);
    });
    return res;
  }

  /** Builds ledger plans only for rows with status 'new'; newId() must return a unique id. */
  function plan(records, prev, newId) {
    var put = [];
    prev.rows.forEach(function (r) {
      if (r.status !== 'new') return;
      put.push(ledger.createTransaction(records, Object.assign({ id: newId() }, r.input)).put[0]);
    });
    return { put: put, remove: [] };
  }

  /** Splits a plan into batches so a single store write stays small. */
  function chunk(planned, size) {
    var out = [];
    for (var i = 0; i < planned.put.length; i += size) out.push({ put: planned.put.slice(i, i + size), remove: [] });
    return out;
  }

  return Object.freeze({ MAX_ROWS: MAX_ROWS, parseCsv: parseCsv, preview: preview, plan: plan, chunk: chunk });
}));
