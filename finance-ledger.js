/* HVF finance ledger: accounts, transactions, transfers. Pure business logic.
 * Every mutating function returns a plan { put: [records], remove: [ids] } and
 * never touches storage, so the UI applies it with HVFStore.putMany/remove.
 * Amounts are positive integers in minor units; the sign comes from the type. */
(function (root, factory) {
  'use strict';
  var money = (typeof module === 'object' && module.exports) ? require('./finance-money.js') : root.HVFMoney;
  var api = factory(money);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HVFLedger = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  var ACCOUNT_KIND = 'fin-account', TX_KIND = 'fin-tx';
  var ACCOUNT_MONTH = '2000-06'; // global records live in a pseudo-month
  var ACCOUNT_TYPES = ['cash', 'card', 'wallet', 'savings', 'other'];
  var TX_TYPES = ['income', 'expense', 'transfer-out', 'transfer-in'];
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }
  function text(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
  function validDate(s) {
    if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  function tags(list) {
    var seen = {}, out = [];
    (Array.isArray(list) ? list : String(list || '').split(',')).forEach(function (t) {
      t = text(t, 30).replace(/^#/, '').toLowerCase();
      if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    });
    return out.slice(0, 10);
  }
  function positive(v, field) {
    if (!money.isMinor(v) || v <= 0) fail(field, 'Сумма должна быть больше нуля.');
    return v;
  }

  function accounts(records) { return records.filter(function (r) { return r && r.kind === ACCOUNT_KIND; }); }
  function transactions(records) { return records.filter(function (r) { return r && r.kind === TX_KIND; }); }
  function findAccount(records, id) {
    var found = accounts(records).filter(function (a) { return a.id === id; })[0];
    if (!found) fail('account-missing', 'Счёт не найден.');
    return found;
  }
  function exists(records, id) { return records.some(function (r) { return r && r.id === id; }); }

  /** Account: { id, name, type, currency, openingMinor }. */
  function createAccount(records, input) {
    if (!input || !input.id) fail('id', 'У счёта нет идентификатора.');
    if (exists(records, input.id)) fail('duplicate', 'Счёт с таким идентификатором уже создан.');
    var name = text(input.name, 60);
    if (!name) fail('name', 'Укажите название счёта.');
    if (ACCOUNT_TYPES.indexOf(input.type) < 0) fail('type', 'Неизвестный тип счёта.');
    if (!money.isCurrency(input.currency)) fail('currency', 'Неподдерживаемая валюта.');
    var opening = input.openingMinor == null ? 0 : input.openingMinor;
    if (!money.isMinor(opening)) fail('opening', 'Некорректный начальный остаток.');
    var clash = accounts(records).some(function (a) {
      return !a.archived && a.currency === input.currency && a.name.toLowerCase() === name.toLowerCase();
    });
    if (clash) fail('name-taken', 'Счёт с таким названием и валютой уже есть.');
    return { put: [{ id: input.id, kind: ACCOUNT_KIND, month: ACCOUNT_MONTH, name: name, type: input.type,
      currency: input.currency, openingMinor: opening, archived: false }], remove: [] };
  }

  function updateAccount(records, id, patch) {
    var acc = findAccount(records, id), next = Object.assign({}, acc);
    if (patch.name != null) { next.name = text(patch.name, 60); if (!next.name) fail('name', 'Укажите название счёта.'); }
    if (patch.type != null) {
      if (ACCOUNT_TYPES.indexOf(patch.type) < 0) fail('type', 'Неизвестный тип счёта.');
      next.type = patch.type;
    }
    if (patch.openingMinor != null) {
      if (!money.isMinor(patch.openingMinor)) fail('opening', 'Некорректный начальный остаток.');
      next.openingMinor = patch.openingMinor;
    }
    if (patch.archived != null) next.archived = !!patch.archived;
    if (patch.currency != null && patch.currency !== acc.currency) {
      if (transactions(records).some(function (t) { return t.accountId === id; })) {
        fail('currency-locked', 'Валюту счёта нельзя менять после первой операции.');
      }
      if (!money.isCurrency(patch.currency)) fail('currency', 'Неподдерживаемая валюта.');
      next.currency = patch.currency;
    }
    return { put: [next], remove: [] };
  }

  /** Income / expense: { id, type, accountId, amountMinor, date, time?, categoryId?, title?, note?, tags?, payMethod? } */
  function buildTx(records, input, id, extra) {
    var acc = findAccount(records, input.accountId);
    if (acc.archived) fail('account-archived', 'Счёт в архиве.');
    if (!validDate(input.date)) fail('date', 'Некорректная дата.');
    if (input.time && !TIME_RE.test(input.time)) fail('time', 'Некорректное время.');
    return Object.assign({
      id: id, kind: TX_KIND, month: input.date.slice(0, 7), txType: input.type,
      accountId: acc.id, amountMinor: positive(input.amountMinor, 'amount'), currency: acc.currency,
      date: input.date, time: input.time || '', categoryId: text(input.categoryId, 80),
      title: text(input.title, 120), note: text(input.note, 500), tags: tags(input.tags),
      payMethod: text(input.payMethod, 40), createdAt: input.createdAt || null
    }, extra || {});
  }

  function createTransaction(records, input) {
    if (!input || !input.id) fail('id', 'У операции нет идентификатора.');
    if (exists(records, input.id)) fail('duplicate', 'Операция уже создана.');
    if (input.type !== 'income' && input.type !== 'expense') fail('type', 'Тип операции: доход или расход.');
    return { put: [buildTx(records, input, input.id)], remove: [] };
}

  /** Transfer: { id, fromId, toId, amountMinor, toAmountMinor?, date, time?, note? }, rates for cross-currency. */
  function createTransfer(records, input, rates) {
    if (!input || !input.id) fail('id', 'У перевода нет идентификатора.');
    if (transactions(records).some(function (t) { return t.transferId === input.id; })) fail('duplicate', 'Перевод уже создан.');
    if (!input.fromId || input.fromId === input.toId) fail('same-account', 'Выберите два разных счёта.');
    var from = findAccount(records, input.fromId), to = findAccount(records, input.toId);
    var amount = positive(input.amountMinor, 'amount'), toAmount = input.toAmountMinor;
    if (toAmount == null) {
      toAmount = from.currency === to.currency ? amount : money.convert(amount, from.currency, to.currency, rates);
      if (toAmount === null) fail('rate-missing', 'Нет курса для перевода между ' + from.currency + ' и ' + to.currency + '. Укажите сумму зачисления вручную.');
    }
    positive(toAmount, 'to-amount');
    var shared = { date: input.date, time: input.time, title: 'Перевод', note: input.note, createdAt: input.createdAt };
    var out = buildTx(records, Object.assign({ type: 'transfer-out', accountId: from.id, amountMinor: amount }, shared),
      input.id + ':out', { transferId: input.id, counterAccountId: to.id });
    var inn = buildTx(records, Object.assign({ type: 'transfer-in', accountId: to.id, amountMinor: toAmount }, shared),
      input.id + ':in', { transferId: input.id, counterAccountId: from.id });
    return { put: [out, inn], remove: [] };
  }

  function pairOf(records, tx) {
    if (!tx.transferId) return [tx];
    return transactions(records).filter(function (t) { return t.transferId === tx.transferId; });
  }
  function baseId(id) { return String(id).replace(/~\d{4}-\d{2}(?=:|$)/, ''); }
  function movedId(id, month) { return baseId(id).replace(/(:out|:in)?$/, function (m) { return '~' + month + m; }); }

  function updateTransaction(records, id, patch) {
    var tx = transactions(records).filter(function (t) { return t.id === id; })[0];
    if (!tx) fail('not-found', 'Операция не найдена.');
    var pair = pairOf(records, tx), put = [], remove = [];
    var date = patch.date != null ? patch.date : tx.date;
    if (!validDate(date)) fail('date', 'Некорректная дата.');
    var moved = date.slice(0, 7) !== tx.month;
    if (!tx.transferId) {
      if (patch.type != null && patch.type !== 'income' && patch.type !== 'expense') fail('type', 'Тип операции: доход или расход.');
      var merged = Object.assign({}, tx, patch, { type: patch.type || tx.txType, date: date });
      var next = buildTx(records, merged, moved ? movedId(tx.id, date.slice(0, 7)) : tx.id, { createdAt: tx.createdAt });
      if (moved) remove.push(tx.id);
      return { put: [next], remove: remove };
    }
    var outTx = pair.filter(function (t) { return t.txType === 'transfer-out'; })[0];
    var inTx = pair.filter(function (t) { return t.txType === 'transfer-in'; })[0];
    if (!outTx || !inTx) fail('pair-broken', 'У перевода потеряна вторая часть.');
    var amount = patch.amountMinor != null ? positive(patch.amountMinor, 'amount') : outTx.amountMinor;
    var toAmount = patch.toAmountMinor != null ? positive(patch.toAmountMinor, 'to-amount')
      : (outTx.currency === inTx.currency ? amount : inTx.amountMinor);
    [[outTx, amount], [inTx, toAmount]].forEach(function (pairItem) {
      var old = pairItem[0];
      var copy = Object.assign({}, old, { amountMinor: pairItem[1], date: date, month: date.slice(0, 7),
        time: patch.time != null ? patch.time : old.time, note: patch.note != null ? text(patch.note, 500) : old.note });
      if (copy.time && !TIME_RE.test(copy.time)) fail('time', 'Некорректное время.');
      if (moved) { copy.id = movedId(old.id, copy.month); remove.push(old.id); }
      put.push(copy);
    });
    return { put: put, remove: remove };
  }

  function deleteTransaction(records, id) {
    var tx = transactions(records).filter(function (t) { return t.id === id; })[0];
    if (!tx) fail('not-found', 'Операция не найдена.');
    return { put: [], remove: pairOf(records, tx).map(function (t) { return t.id; }) };
  }

  function deleteMany(records, ids) {
    var remove = [], seen = {};
    ids.forEach(function (id) {
      deleteTransaction(records, id).remove.forEach(function (rid) { if (!seen[rid]) { seen[rid] = 1; remove.push(rid); } });
    });
    return { put: [], remove: remove };
  }

  function duplicateTransaction(records, id, newId, overrides) {
    var tx = transactions(records).filter(function (t) { return t.id === id; })[0];
    if (!tx) fail('not-found', 'Операция не найдена.');
    if (tx.transferId) fail('transfer-duplicate', 'Перевод дублируется как новый перевод.');
    overrides = overrides || {};
    return createTransaction(records, Object.assign({}, tx, overrides, { id: newId, type: tx.txType, createdAt: overrides.createdAt || null }));
  }

  var SIGN = { 'income': 1, 'transfer-in': 1, 'expense': -1, 'transfer-out': -1 };

  function accountBalance(records, accountId) {
    var acc = findAccount(records, accountId);
    return transactions(records).reduce(function (sum, t) {
      return t.accountId === accountId ? money.add(sum, SIGN[t.txType] * t.amountMinor) : sum;
    }, acc.openingMinor);
  }

  function inCurrency(minor, from, to, rates, missing) {
    var value = money.convert(minor, from, to, rates);
    if (value === null) { if (missing.indexOf(from) < 0) missing.push(from); return 0; }
    return value;
  }

  /** Total of all active accounts in one currency. Not net worth: only account balances. */
  function totalBalance(records, options) {
    var missing = [], total = 0;
    accounts(records).filter(function (a) { return !a.archived; }).forEach(function (a) {
      total = money.add(total, inCurrency(accountBalance(records, a.id), a.currency, options.currency, options.rates, missing));
    });
    return { totalMinor: total, currency: options.currency, missingCurrencies: missing };
  }

  /** Income and expenses for a date range. Transfers are never counted. */
  function summary(records, range, options) {
    if (!money.isCurrency(options && options.currency)) fail('currency', 'Укажите валюту отчёта.');
    var res = { incomeMinor: 0, expenseMinor: 0, netMinor: 0, count: 0, missingCurrencies: [], currency: options.currency };
    transactions(records).forEach(function (t) {
      if (t.transferId || t.date < range.from || t.date > range.to) return;
      var v = inCurrency(t.amountMinor, t.currency, options.currency, options.rates, res.missingCurrencies);
      if (t.txType === 'income') res.incomeMinor = money.add(res.incomeMinor, v); else res.expenseMinor = money.add(res.expenseMinor, v);
      res.count += 1;
    });
    res.netMinor = res.incomeMinor - res.expenseMinor;
    return res;
  }

  /** Expenses grouped by category for a range, biggest first, with share of all expenses. */
  function byCategory(records, range, options) {
    var map = {}, missing = [], total = 0;
    transactions(records).forEach(function (t) {
      if (t.txType !== 'expense' || t.date < range.from || t.date > range.to) return;
      var v = inCurrency(t.amountMinor, t.currency, options.currency, options.rates, missing), key = t.categoryId || '';
      map[key] = map[key] || { categoryId: key, totalMinor: 0, count: 0 };
      map[key].totalMinor = money.add(map[key].totalMinor, v); map[key].count += 1; total = money.add(total, v);
    });
    var list = Object.keys(map).map(function (k) { map[k].sharePercent = money.share(map[k].totalMinor, total); return map[k]; });
    list.sort(function (a, b) { return b.totalMinor - a.totalMinor; });
    return { items: list, totalMinor: total, missingCurrencies: missing };
  }

  /** Filter + search + sort. Everything is optional. */
  function query(records, f) {
    f = f || {};
    var needle = text(f.text, 100).toLowerCase();
    var list = transactions(records).filter(function (t) {
      if (f.from && t.date < f.from) return false;
      if (f.to && t.date > f.to) return false;
      if (f.types && f.types.length && f.types.indexOf(t.txType) < 0) return false;
      if (f.accountIds && f.accountIds.length && f.accountIds.indexOf(t.accountId) < 0) return false;
      if (f.currencies && f.currencies.length && f.currencies.indexOf(t.currency) < 0) return false;
      if (f.categoryIds && f.categoryIds.length && f.categoryIds.indexOf(t.categoryId) < 0) return false;
      if (f.tags && f.tags.length && !f.tags.every(function (g) { return t.tags.indexOf(g) >= 0; })) return false;
      if (f.minMinor != null && t.amountMinor < f.minMinor) return false;
      if (f.maxMinor != null && t.amountMinor > f.maxMinor) return false;
      if (needle && (t.title + ' ' + t.note + ' ' + t.tags.join(' ')).toLowerCase().indexOf(needle) < 0) return false;
      return true;
    });
    var by = f.sortBy || 'date', dir = f.sortDir === 'asc' ? 1 : -1;
    list.sort(function (a, b) {
      var x, y;
      if (by === 'amount') { x = a.amountMinor; y = b.amountMinor; }
      else if (by === 'category') { x = a.categoryId; y = b.categoryId; }
      else { x = a.date + ' ' + (a.time || '00:00'); y = b.date + ' ' + (b.time || '00:00'); }
      return (x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : 1) * dir;
    });
    return list;
  }

  return Object.freeze({
    ACCOUNT_KIND: ACCOUNT_KIND, TX_KIND: TX_KIND, ACCOUNT_MONTH: ACCOUNT_MONTH, ACCOUNT_TYPES: ACCOUNT_TYPES, TX_TYPES: TX_TYPES,
    validDate: validDate, accounts: accounts, transactions: transactions,
    createAccount: createAccount, updateAccount: updateAccount,
    createTransaction: createTransaction, createTransfer: createTransfer,
    updateTransaction: updateTransaction, deleteTransaction: deleteTransaction, deleteMany: deleteMany,
    duplicateTransaction: duplicateTransaction,
    accountBalance: accountBalance, totalBalance: totalBalance, summary: summary, byCategory: byCategory, query: query
  });
}));
