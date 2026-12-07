/* HVF finance view logic: pure helpers behind the Accounts and Transactions
 * screens (periods, filters, grouping, totals, form parsing). No DOM here, so
 * every rule can be tested in Node. */
(function (root, factory) {
  'use strict';
  var isNode = typeof module === 'object' && module.exports;
  var api = factory(isNode ? require('./finance-money.js') : root.HVFMoney,
    isNode ? require('./finance-ledger.js') : root.HVFLedger,
    isNode ? require('./finance-categories.js') : root.HVFFinanceCategories);
  if (isNode) module.exports = api;
  if (root) root.HVFFinanceView = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, ledger, cats) {
  'use strict';

  var TYPE_ORDER = { cash: 0, card: 1, wallet: 2, savings: 3, other: 4 };
  var PAY_METHODS = ['Карта', 'Наличные', 'Перевод', 'Электронный кошелёк', 'Другое'];

  function fail(message) { throw new Error(message); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function lastDay(month) {
    var y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
    return month + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate());
  }
  function prevMonth(month) {
    var y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1;
    if (m === 0) { y -= 1; m = 12; }
    return y + '-' + pad(m);
  }
  function addDays(date, n) {
    var d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  /** Date range for a period preset; an empty object means "all time". */
  function periodRange(filters, today) {
    var month = today.slice(0, 7);
    switch (filters.period) {
      case 'month': return { from: month + '-01', to: lastDay(month) };
      case 'prev': var p = prevMonth(month); return { from: p + '-01', to: lastDay(p) };
      case '30': return { from: addDays(today, -29), to: today };
      case '90': return { from: addDays(today, -89), to: today };
      case 'year': return { from: today.slice(0, 4) + '-01-01', to: today.slice(0, 4) + '-12-31' };
      case 'custom': {
        var r = {};
        if (ledger.validDate(filters.from)) r.from = filters.from;
        if (ledger.validDate(filters.to)) r.to = filters.to;
        return r;
      }
      default: return {};
    }
  }

  function tagList(text) {
    return String(text || '').split(',').map(function (t) { return t.trim().replace(/^#/, '').toLowerCase(); }).filter(Boolean);
  }

  /** Screen filters -> ledger.query arguments. Returns { query, error }. */
  function buildQuery(filters, today) {
    var range = periodRange(filters, today), q = { sortBy: filters.sortBy || 'date', sortDir: filters.sortDir || 'desc' };
    if (range.from) q.from = range.from;
    if (range.to) q.to = range.to;
    if (filters.type === 'transfer') q.types = ['transfer-out', 'transfer-in'];
    else if (filters.type === 'income' || filters.type === 'expense') q.types = [filters.type];
    if (filters.accountId) q.accountIds = [filters.accountId];
    if (filters.categoryId) q.categoryIds = [filters.categoryId];
    if (filters.currency) q.currencies = [filters.currency];
    var tags = tagList(filters.tag);
    if (tags.length) q.tags = tags;
    if (String(filters.text || '').trim()) q.text = filters.text;
    var error = '';
    ['min', 'max'].forEach(function (key) {
      var raw = String(filters[key] == null ? '' : filters[key]).trim();
      if (!raw) return;
      var minor = money.parseAmount(raw);
      if (minor === null) error = 'Сумма в фильтре указана неверно.';
      else q[key + 'Minor'] = minor;
    });
    if (!error && q.minMinor != null && q.maxMinor != null && q.minMinor > q.maxMinor) error = 'Минимальная сумма больше максимальной.';
    return { query: q, error: error };
  }

  /** Groups a date-sorted list by day; other sort orders stay a single group. */
  function groupByDate(list, sortBy) {
    if (sortBy && sortBy !== 'date') return [{ date: null, items: list }];
    var groups = [], last = null;
    list.forEach(function (t) {
      if (!last || last.date !== t.date) { last = { date: t.date, items: [] }; groups.push(last); }
      last.items.push(t);
    });
    return groups;
  }

  /** Account cards with live balance, operation count and last operation date. */
  function accountCards(records) {
    var txs = ledger.transactions(records), cards = ledger.accounts(records).map(function (a) {
      var mine = txs.filter(function (t) { return t.accountId === a.id; });
      return { account: a, balanceMinor: ledger.accountBalance(records, a.id), count: mine.length,
        lastDate: mine.reduce(function (d, t) { return t.date > d ? t.date : d; }, '') };
    });
    function order(a, b) {
      return (TYPE_ORDER[a.account.type] - TYPE_ORDER[b.account.type]) ||
        a.account.name.localeCompare(b.account.name, 'ru') || (a.account.id < b.account.id ? -1 : 1);
    }
    return {
      active: cards.filter(function (c) { return !c.account.archived; }).sort(order),
      archived: cards.filter(function (c) { return c.account.archived; }).sort(order)
    };
  }

  /** Sum of balances per currency (no conversion, so nothing is guessed). */
  function totalsByCurrency(cards) {
    var map = {}, order = [];
    cards.forEach(function (c) {
      var cur = c.account.currency;
      if (!(cur in map)) { map[cur] = 0; order.push(cur); }
      map[cur] = money.add(map[cur], c.balanceMinor);
    });
    return order.map(function (cur) { return { currency: cur, totalMinor: map[cur] }; });
  }

  /** Income / expense / net per currency for a list; transfers are only counted. */
  function listTotals(list) {
    var map = {}, order = [], transfers = 0;
    list.forEach(function (t) {
      if (t.transferId) { transfers += 1; return; }
      if (!(t.currency in map)) { map[t.currency] = { currency: t.currency, incomeMinor: 0, expenseMinor: 0, netMinor: 0, count: 0 }; order.push(t.currency); }
      var row = map[t.currency];
      if (t.txType === 'income') row.incomeMinor = money.add(row.incomeMinor, t.amountMinor);
      else row.expenseMinor = money.add(row.expenseMinor, t.amountMinor);
      row.netMinor = row.incomeMinor - row.expenseMinor;
      row.count += 1;
    });
    return { currencies: order.map(function (c) { return map[c]; }), transfers: transfers };
  }

  function signedAmount(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return 0;
    var negative = /^[-\u2212]/.test(raw), minor = money.parseAmount(negative ? raw.slice(1) : raw);
    return minor === null ? null : (negative ? -minor : minor);
  }

  function parseAccountForm(values) {
    var opening = signedAmount(values.opening);
    if (opening === null) fail('Начальный остаток указан неверно. Пример: 1250,50.');
    return { name: values.name, type: values.type, currency: values.currency, openingMinor: opening };
  }

  function parseTransactionForm(values) {
    var amount = money.parseAmount(values.amount);
    if (!amount) fail('Введите сумму больше нуля, например 12,50.');
    if (!values.date) fail('Укажите дату.');
    if (values.type !== 'income' && values.type !== 'expense') fail('Выберите тип: доход или расход.');
    var category = cats.find(values.categoryId);
    if (values.categoryId && (!category || category.type !== values.type)) fail('Выберите категорию из списка.');
    return {
      type: values.type, accountId: values.accountId, amountMinor: amount, date: values.date, time: values.time || '',
      categoryId: values.categoryId || (values.type === 'income' ? 'inc-other' : 'exp-other'),
      title: values.title, note: values.note, tags: values.tags, payMethod: values.payMethod
    };
  }

  function parseTransferForm(values) {
    var amount = money.parseAmount(values.amount);
    if (!amount) fail('Введите сумму перевода больше нуля.');
    if (!values.date) fail('Укажите дату.');
    var out = { fromId: values.fromId, toId: values.toId, amountMinor: amount, date: values.date, time: values.time || '', note: values.note };
    if (String(values.toAmount || '').trim()) {
      var to = money.parseAmount(values.toAmount);
      if (!to) fail('Сумма зачисления указана неверно.');
      out.toAmountMinor = to;
    }
    return out;
  }

  return Object.freeze({
    PAY_METHODS: PAY_METHODS, lastDay: lastDay, prevMonth: prevMonth, addDays: addDays, periodRange: periodRange,
    buildQuery: buildQuery, groupByDate: groupByDate, accountCards: accountCards, totalsByCurrency: totalsByCurrency,
    listTotals: listTotals, parseAccountForm: parseAccountForm, parseTransactionForm: parseTransactionForm,
    parseTransferForm: parseTransferForm, tagList: tagList
  });
}));
