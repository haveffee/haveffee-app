/* HVF net worth: assets minus liabilities. Not the same as spendable cash.
 * Account balances come from the ledger; extra assets (property, deposits,
 * equipment...) and debts are user records.
 *   fin-asset:     { id, name, kind:'fin-asset',     valueMinor, currency, assetType }
 *   fin-liability: { id, name, kind:'fin-liability', amountMinor, currency, note }
 * Savings goals are earmarks of account money and are never counted twice. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(node ? require('./finance-money.js') : root.HVFMoney, node ? require('./finance-ledger.js') : root.HVFLedger);
  if (node) module.exports = api;
  if (root) root.HVFNetWorth = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (money, ledger) {
  'use strict';

  var ASSET = 'fin-asset', LIABILITY = 'fin-liability', NW_MONTH = '2000-10';
  var ASSET_TYPES = ['property', 'vehicle', 'deposit', 'investment', 'equipment', 'other'];

  function fail(code, message) { var e = new Error(message); e.code = code; throw e; }
  function ofKind(records, kind) { return records.filter(function (r) { return r && r.kind === kind; }); }
  function exists(records, id) { return records.some(function (r) { return r && r.id === id; }); }

  function clean(input, field, label) {
    var name = String(input.name || '').trim();
    if (!name) fail('name', 'Укажи название.');
    if (name.length > 80) fail('name', 'Название слишком длинное.');
    if (!money.isMinor(input[field]) || input[field] < 0) fail('amount', label + ' должна быть числом не меньше нуля.');
    if (!money.isCurrency(input.currency)) fail('currency', 'Неизвестная валюта.');
    return { name: name, currency: input.currency, amount: input[field] };
  }

  function createAsset(records, input) {
    if (!input || !input.id) fail('id', 'Нет идентификатора.');
    if (exists(records, input.id)) fail('duplicate', 'Запись уже создана.');
    var v = clean(input, 'valueMinor', 'Стоимость');
    var type = ASSET_TYPES.indexOf(input.assetType) >= 0 ? input.assetType : 'other';
    return { put: [{ id: input.id, kind: ASSET, month: NW_MONTH, name: v.name, valueMinor: v.amount, currency: v.currency, assetType: type }], remove: [] };
  }
  function createLiability(records, input) {
    if (!input || !input.id) fail('id', 'Нет идентификатора.');
    if (exists(records, input.id)) fail('duplicate', 'Запись уже создана.');
    var v = clean(input, 'amountMinor', 'Сумма долга');
    return { put: [{ id: input.id, kind: LIABILITY, month: NW_MONTH, name: v.name, amountMinor: v.amount, currency: v.currency,
      note: String(input.note || '').trim().slice(0, 200) }], remove: [] };
  }
  function update(records, kind, id, patch) {
    var old = ofKind(records, kind).filter(function (r) { return r.id === id; })[0];
    if (!old) fail('missing', 'Запись не найдена.');
    var field = kind === ASSET ? 'valueMinor' : 'amountMinor';
    var v = clean(Object.assign({}, old, patch), field, kind === ASSET ? 'Стоимость' : 'Сумма долга');
    var next = Object.assign({}, old, { name: v.name, currency: v.currency });
    next[field] = v.amount;
    if (kind === ASSET && patch.assetType && ASSET_TYPES.indexOf(patch.assetType) >= 0) next.assetType = patch.assetType;
    if (kind === LIABILITY && patch.note !== undefined) next.note = String(patch.note).trim().slice(0, 200);
    return { put: [next], remove: [] };
  }
  function remove(records, kind, id) {
    if (!ofKind(records, kind).some(function (r) { return r.id === id; })) fail('missing', 'Запись не найдена.');
    return { put: [], remove: [id] };
  }

  /** options: { currency, rates }. Entries with no rate are listed in missingCurrencies, never guessed. */
  function summary(records, o) {
    var missing = [], res = { cashMinor: 0, bankMinor: 0, savingsMinor: 0, otherMinor: 0, liabilitiesMinor: 0 };
    function conv(minor, cur) {
      var v = money.convert(minor, cur, o.currency, o.rates);
      if (v === null && missing.indexOf(cur) < 0) missing.push(cur);
      return v === null ? 0 : v;
    }
    var rows = [];
    ofKind(records, 'fin-account').forEach(function (a) {
      var v = conv(ledger.accountBalance(records, a.id), a.currency);
      var bucket = a.type === 'cash' ? 'cashMinor' : a.type === 'savings' ? 'savingsMinor' : 'bankMinor';
      res[bucket] += v; rows.push({ group: 'account', id: a.id, name: a.name, bucket: bucket, valueMinor: v, archived: !!a.archived });
    });
    ofKind(records, ASSET).forEach(function (a) { var v = conv(a.valueMinor, a.currency); res.otherMinor += v; rows.push({ group: 'asset', id: a.id, name: a.name, bucket: 'otherMinor', valueMinor: v }); });
    ofKind(records, LIABILITY).forEach(function (l) { var v = conv(l.amountMinor, l.currency); res.liabilitiesMinor += v; rows.push({ group: 'liability', id: l.id, name: l.name, bucket: 'liabilitiesMinor', valueMinor: v }); });
    var assets = res.cashMinor + res.bankMinor + res.savingsMinor + res.otherMinor;
    return { currency: o.currency, cashMinor: res.cashMinor, bankMinor: res.bankMinor, savingsMinor: res.savingsMinor,
      otherAssetsMinor: res.otherMinor, assetsMinor: assets, liabilitiesMinor: res.liabilitiesMinor,
      netWorthMinor: assets - res.liabilitiesMinor,
      availableMinor: res.cashMinor + res.bankMinor, // spendable money only: no savings accounts, no other assets, debts not deducted
      rows: rows, missingCurrencies: missing };
  }

  return Object.freeze({ ASSET: ASSET, LIABILITY: LIABILITY, NW_MONTH: NW_MONTH, ASSET_TYPES: ASSET_TYPES,
    createAsset: createAsset, createLiability: createLiability, update: update, remove: remove, summary: summary });
}));
