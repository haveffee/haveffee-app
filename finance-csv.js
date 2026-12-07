/* HVF finance CSV: export of transactions. Semicolon-separated with a UTF-8 BOM
 * so Russian-locale Excel opens it correctly. Cells that could be run as
 * formulas are neutralised (CSV injection). Amounts are positive; the sign is
 * given by the "Тип" column. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HVFFinanceCsv = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HEADER = ['Дата', 'Время', 'Тип', 'Счёт', 'Сумма', 'Валюта', 'Категория', 'Название', 'Комментарий', 'Теги', 'Способ оплаты', 'Перевод'];
  var TYPE_TITLES = {
    'income': 'Доход', 'expense': 'Расход',
    'transfer-out': 'Перевод (списание)', 'transfer-in': 'Перевод (зачисление)'
  };

  function cell(value) {
    var s = String(value == null ? '' : value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /** 123456 -> "1234,56" (no grouping, comma decimal). */
  function amount(minor) {
    var abs = Math.abs(minor), whole = Math.floor(abs / 100), frac = abs % 100;
    return String(whole) + ',' + (frac < 10 ? '0' : '') + frac;
  }

  /** transactions: ledger records; context: { accountName(id), categoryTitle(id) }. */
  function exportTransactions(transactions, context) {
    var rows = [HEADER].concat(transactions.map(function (t) {
      return [t.date, t.time || '', TYPE_TITLES[t.txType] || t.txType, context.accountName(t.accountId),
        amount(t.amountMinor), t.currency, t.categoryId ? context.categoryTitle(t.categoryId) : '',
        t.title || '', t.note || '', (t.tags || []).join(', '), t.payMethod || '', t.transferId || ''];
    }));
    return '\uFEFF' + rows.map(function (row) { return row.map(cell).join(';'); }).join('\r\n') + '\r\n';
  }

  return Object.freeze({ HEADER: HEADER, exportTransactions: exportTransactions, cell: cell, amount: amount });
}));
