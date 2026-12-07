/* HVF finance UI: "Капитал" (net worth). Net worth = assets − liabilities and is
 * deliberately kept apart from "available money". Accounts come from the ledger;
 * extra assets and debts are the user's own records (finance-networth.js). */
(function () {
  'use strict';
  var money = window.HVFMoney, NW = window.HVFNetWorth, Rep = window.HVFReport;
  if (!money || !NW || !Rep) return;
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];
  var ASSET_TITLES = { property: 'Недвижимость', vehicle: 'Транспорт', deposit: 'Вклад', investment: 'Инвестиции', equipment: 'Техника', other: 'Другое' };
  var BUCKET_TITLES = { cashMinor: 'Наличные', bankMinor: 'Карты и кошельки', savingsMinor: 'Сберегательные счета', otherMinor: 'Другие активы', liabilitiesMinor: 'Обязательства' };

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, fmt = S.fmt;

    function pref() { try { return window.localStorage.getItem('hvf-fin-currency') || ''; } catch (e) { return ''; } }
    function currencyNow(records) { var c = pref(); return money.isCurrency(c) ? c : Rep.defaultCurrency(records); }
    function amountOrThrow(text, message) {
      var minor = money.parseAmount(text);
      if (minor === null) throw new Error(message);
      return minor;
    }
    function currencyChips(cur) {
      return '<div class="ana-chips" role="group" aria-label="Валюта отчёта">' + Object.keys(money.CURRENCIES).map(function (c) {
        return '<button type="button" class="chip' + (c === cur ? ' is-on' : '') + '" data-fin="nw-currency" data-id="' + c + '" aria-pressed="' + (c === cur) + '">' + c + '</button>';
      }).join('') + '</div>';
    }
    function card(title, value, hint, cls) {
      return '<article class="panel ana-kpi' + (cls ? ' ' + cls : '') + '"><span class="eyebrow">' + esc(title) + '</span><strong>' + value + '</strong><small class="ana-delta">' + esc(hint) + '</small></article>';
    }

    function html() {
      var records = S.recs(), cur = currencyNow(records), rates = Rep.latestRates(records);
      var sum = NW.summary(records, { currency: cur, rates: rates });
      var top = S.head('ФИНАНСЫ', 'Капитал.', 'Чистый капитал — это активы минус долги. Он отличается от денег, которые можно потратить сейчас.',
        S.btn('Добавить актив', 'nw-asset-add', '', '', 'plus') + S.btn('Добавить долг', 'nw-liab-add', 'secondary'));
      var out = top + '<div class="ana-toolbar">' + currencyChips(cur) + '</div>';
      var note = Rep.missingNote(sum.missingCurrencies, cur);
      if (note) out += '<p class="notice" role="status">' + esc(note) + (rates ? '' : ' Курсы пока не добавлены.') + '</p>';
      var hasAnything = sum.rows.length > 0;
      if (!hasAnything) {
        return out + '<section class="panel empty"><div class="empty-icon">' + S.icon('wallet') + '</div><h3>Пока нечего считать</h3><p>Добавь счета, а также имущество, вклады или долги — и здесь появится чистый капитал.</p><a class="button" href="#accounts">Перейти к счетам</a></section>';
      }
      out += '<div class="ana-kpis">' +
        card('Чистый капитал', '<span class="' + (sum.netWorthMinor < 0 ? 'fin-neg' : '') + '">' + fmt(sum.netWorthMinor, cur) + '</span>', 'активы минус обязательства', 'nw-main') +
        card('Активы', fmt(sum.assetsMinor, cur), 'счета и добавленные активы') +
        card('Обязательства', fmt(sum.liabilitiesMinor, cur), 'долги и кредиты') +
        card('Доступные деньги', fmt(sum.availableMinor, cur), 'наличные, карты и кошельки; без сбережений, имущества и долгов') + '</div>';

      var rows = ['cashMinor', 'bankMinor', 'savingsMinor', 'otherMinor', 'liabilitiesMinor'].map(function (key) {
        var v = key === 'otherMinor' ? sum.otherAssetsMinor : sum[key];
        return '<tr><th scope="row">' + BUCKET_TITLES[key] + '</th><td class="' + (key === 'liabilitiesMinor' && v > 0 ? 'fin-neg' : '') + '">' + (key === 'liabilitiesMinor' && v > 0 ? '\u2212' : '') + fmt(v, cur) + '</td></tr>';
      }).join('');
      out += '<section class="panel"><div class="panel-head"><h2>Из чего складывается</h2></div><div class="ana-table-wrap"><table class="ana-table"><tbody>' + rows +
        '<tr class="ana-total"><th scope="row">Чистый капитал</th><td>' + fmt(sum.netWorthMinor, cur) + '</td></tr></tbody></table></div>' +
        '<p class="muted ana-note">Счета берутся из раздела «Счета». Переводы между своими счетами капитал не меняют. Накопительные цели — это часть денег на счетах, поэтому отдельно не добавляются.</p></section>';

      var assets = records.filter(function (r) { return r.kind === NW.ASSET; }), debts = records.filter(function (r) { return r.kind === NW.LIABILITY; });
      out += listPanel('Другие активы', 'Недвижимость, транспорт, вклады, техника и всё, что не лежит на счетах.', assets, function (a) { return ASSET_TITLES[a.assetType] || 'Другое'; }, function (a) { return a.valueMinor; }, 'nw-asset-add', 'Добавить актив');
      out += listPanel('Долги и кредиты', 'Всё, что ты должен. Уменьшает чистый капитал.', debts, function (d) { return d.note || 'Долг'; }, function (d) { return d.amountMinor; }, 'nw-liab-add', 'Добавить долг');
      return out;
    }

    function listPanel(title, sub, list, kindTitle, amountOf, addAction, addLabel) {
      var body = list.length ? '<ul class="nw-list">' + list.map(function (r) {
        return '<li><div><strong>' + esc(r.name) + '</strong><span class="muted">' + esc(kindTitle(r)) + '</span></div><div class="nw-side"><span>' + fmt(amountOf(r), r.currency) + '</span>' +
          '<button type="button" class="link-button" data-fin="nw-edit" data-id="' + esc(r.id) + '">Изменить</button><button type="button" class="link-button fin-neg" data-fin="nw-delete" data-id="' + esc(r.id) + '">Удалить</button></div></li>';
      }).join('') + '</ul>' : '<p class="muted">Пока ничего не добавлено.</p>';
      return '<section class="panel"><div class="panel-head"><h2>' + esc(title) + '</h2><button type="button" class="button secondary small" data-fin="' + addAction + '">' + esc(addLabel) + '</button></div><p class="muted ana-note">' + esc(sub) + '</p>' + body + '</section>';
    }

    function currencyOptions(current) { return Object.keys(money.CURRENCIES).map(function (c) { return S.opt(c, c, current); }); }

    function openAssetDialog(rec) {
      var editing = !!rec, r = rec || {};
      var fields = S.input('Название', 'name', 'text', r.name || '', 'maxlength="80" required autocomplete="off" placeholder="Например, Автомобиль"') +
        S.select('Тип', 'assetType', NW.ASSET_TYPES.map(function (t) { return S.opt(t, ASSET_TITLES[t], r.assetType || 'other'); })) +
        S.input('Стоимость', 'amount', 'text', editing ? S.plainAmount(r.valueMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required') +
        S.select('Валюта', 'currency', currencyOptions(r.currency || Rep.defaultCurrency(S.recs())));
      S.openEditor(editing ? 'Изменить актив' : 'Новый актив', fields, function (data) {
        var v = S.formValues(data), valueMinor = amountOrThrow(v.amount, 'Укажи стоимость числом, например 12000 или 1500,50.');
        if (editing) S.applyPlan(NW.update(S.recs(), NW.ASSET, rec.id, { name: v.name, valueMinor: valueMinor, currency: v.currency, assetType: v.assetType }));
        else S.applyPlan(NW.createAsset(S.recs(), { id: S.newId('as'), name: v.name, valueMinor: valueMinor, currency: v.currency, assetType: v.assetType }));
        S.toast(editing ? 'Актив обновлён.' : 'Актив добавлен.');
      });
    }

    function openLiabilityDialog(rec) {
      var editing = !!rec, r = rec || {};
      var fields = S.input('Название', 'name', 'text', r.name || '', 'maxlength="80" required autocomplete="off" placeholder="Например, Кредит на ремонт"') +
        S.input('Остаток долга', 'amount', 'text', editing ? S.plainAmount(r.amountMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required') +
        S.select('Валюта', 'currency', currencyOptions(r.currency || Rep.defaultCurrency(S.recs()))) +
        S.input('Заметка', 'note', 'text', r.note || '', 'maxlength="200" autocomplete="off"', 'Можно не заполнять.');
      S.openEditor(editing ? 'Изменить долг' : 'Новый долг', fields, function (data) {
        var v = S.formValues(data), amountMinor = amountOrThrow(v.amount, 'Укажи сумму долга числом, например 5000 или 1250,75.');
        if (editing) S.applyPlan(NW.update(S.recs(), NW.LIABILITY, rec.id, { name: v.name, amountMinor: amountMinor, currency: v.currency, note: v.note }));
        else S.applyPlan(NW.createLiability(S.recs(), { id: S.newId('li'), name: v.name, amountMinor: amountMinor, currency: v.currency, note: v.note }));
        S.toast(editing ? 'Долг обновлён.' : 'Долг добавлен.');
      });
    }

    function act(action, id) {
      var records = S.recs();
      function find(kind) { return records.filter(function (r) { return r.kind === kind && r.id === id; })[0]; }
      switch (action) {
        case 'nw-currency': if (money.isCurrency(id)) { try { window.localStorage.setItem('hvf-fin-currency', id); } catch (e) { /* keep default */ } S.rerender(); } return true;
        case 'nw-asset-add': openAssetDialog(null); return true;
        case 'nw-liab-add': openLiabilityDialog(null); return true;
        case 'nw-edit': { var a = find(NW.ASSET), d = find(NW.LIABILITY); if (a) openAssetDialog(a); else if (d) openLiabilityDialog(d); return true; }
        case 'nw-delete': {
          var asset = find(NW.ASSET), debt = find(NW.LIABILITY);
          if (asset) S.removeWithUndo(NW.remove(records, NW.ASSET, id), 'Актив удалён.');
          else if (debt) S.removeWithUndo(NW.remove(records, NW.LIABILITY, id), 'Долг удалён.');
          return true;
        }
        default: return false;
      }
    }

    return { tabs: [['networth', 'Капитал']], html: html, act: act, key: function () { return pref(); } };
  });
})();
