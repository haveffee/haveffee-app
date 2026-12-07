/* HVF finance UI: "Курсы" (exchange rates). Converting between BYN, USD, EUR, RUB and PLN needs a rate;
 * without one the app says so instead of guessing. Rates come from the National Bank of Belarus
 * (through the app's own /api/rates relay) or are typed by hand. One record per date (finance-rates.js). */
(function () {
  'use strict';
  var money = window.HVFMoney, Rates = window.HVFRates, Rep = window.HVFReport, L = window.HVFLedger;
  if (!money || !Rates || !Rep || !L) return;
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, busy = false;

    function sourceTitle(source) { return source === 'nbrb' ? 'НБРБ' : 'вручную'; }
    function rateText(text) { return String(text).replace('.', ','); }
    function ageText(age) {
      if (age === null) return '';
      if (age <= 0) return 'сегодня';
      if (age === 1) return 'вчера';
      return S.plural(age, 'день', 'дня', 'дней') + ' назад';
    }
    function longDate(date) { var p = String(date).split('-'); return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : date; }

    /** Currencies the user actually holds: accounts, assets and debts. */
    function usedCurrencies(records) {
      var seen = {};
      L.accounts(records).forEach(function (a) { if (a.currency) seen[a.currency] = true; });
      records.forEach(function (r) { if (r && (r.kind === 'fin-asset' || r.kind === 'fin-liability') && r.currency) seen[r.currency] = true; });
      return Object.keys(seen);
    }

    function html() {
      var records = S.recs(), rates = Rep.latestRates(records), today = S.today(), age = Rates.ageDays(rates, today);
      var used = usedCurrencies(records), missing = Rates.missingFor(rates, used);
      var out = S.head('ФИНАНСЫ', 'Курсы валют.', 'Нужны, чтобы складывать счета и операции в разных валютах. Основная валюта курсов — белорусский рубль.',
        S.btn('Обновить из НБРБ', 'rates-fetch', '', '', 'repeat') + S.btn('Ввести вручную', 'rates-add', 'secondary'));

      if (!rates) {
        return out + '<section class="panel empty"><div class="empty-icon">' + S.icon('wallet') + '</div><h3>Курсов пока нет</h3>' +
          '<p>Без курса суммы в разных валютах не складываются, и приложение честно об этом пишет. Загрузи курсы Нацбанка одной кнопкой или введи свои.</p></section>';
      }
      if (Rates.isStale(rates, today)) {
        out += '<p class="notice" role="status">Курсам ' + esc(S.plural(age, 'день', 'дня', 'дней')) + ' (на ' + esc(longDate(rates.date)) + '). Обнови их, чтобы итоги были точнее.</p>';
      }
      if (missing.length) {
        out += '<p class="notice" role="status">Нет курса для ' + esc(missing.join(', ')) + ': эти суммы не попадут в общие итоги, пока курс не добавлен.</p>';
      }

      var rows = Rates.FOREIGN.map(function (code) {
        var v = rates.values[code], info = money.CURRENCIES[code];
        return '<tr><th scope="row">' + code + '<span class="muted"> · ' + esc(info.name) + '</span></th><td>' +
          (v ? '1 ' + code + ' = ' + esc(rateText(v)) + ' ' + Rates.BASE : '<span class="muted">нет курса</span>') + '</td></tr>';
      }).join('');
      out += '<section class="panel"><div class="panel-head"><h2>Текущие курсы</h2></div>' +
        '<p class="muted ana-note">На ' + esc(longDate(rates.date)) + (age !== null ? ' (' + esc(ageText(age)) + ')' : '') + ', источник: ' + esc(sourceTitle(rates.source)) + '.</p>' +
        '<div class="ana-table-wrap"><table class="ana-table"><tbody>' + rows + '</tbody></table></div>' +
        '<p class="muted ana-note">Курс — сколько белорусских рублей стоит одна единица валюты. Между собой валюты пересчитываются через BYN.</p></section>';

      var hist = Rates.history(records);
      out += '<section class="panel"><div class="panel-head"><h2>История</h2></div><ul class="nw-list">' + hist.slice(0, 12).map(function (r) {
        var line = Rates.FOREIGN.filter(function (c) { return r.values[c]; }).map(function (c) { return c + ' ' + rateText(r.values[c]); }).join(' · ');
        return '<li><div><strong>' + esc(longDate(r.date)) + '</strong><span class="muted">' + esc(line) + ' · ' + esc(sourceTitle(r.source)) + '</span></div>' +
          '<div class="nw-side"><button type="button" class="link-button" data-fin="rates-edit" data-id="' + esc(r.id) + '">Изменить</button>' +
          '<button type="button" class="link-button fin-neg" data-fin="rates-delete" data-id="' + esc(r.id) + '">Удалить</button></div></li>';
      }).join('') + '</ul>' + (hist.length > 12 ? '<p class="muted ana-note">Показаны 12 последних записей из ' + hist.length + '.</p>' : '') + '</section>';
      return out;
    }

    function openDialog(rec) {
      var editing = !!rec, base = rec || Rep.latestRates(S.recs()) || { values: {} };
      var fields = S.input('Дата курса', 'date', 'date', editing ? rec.date : S.today(), 'required') +
        Rates.FOREIGN.map(function (code) {
          return S.input(code + ' · ' + money.CURRENCIES[code].name, code, 'text', base.values[code] ? rateText(base.values[code]) : '',
            'inputmode="decimal" autocomplete="off" placeholder="0,0000"', 'Сколько BYN стоит 1 ' + code + '.');
        }).join('');
      S.openEditor(editing ? 'Изменить курсы' : 'Курсы вручную', fields, function (data) {
        var v = S.formValues(data), values = {};
        Rates.FOREIGN.forEach(function (c) { values[c] = v[c]; });
        var plan = Rates.plan(S.recs(), { date: v.date, values: values, source: 'manual' });
        if (editing && rec.id !== plan.put[0].id) plan.remove = plan.remove.concat([rec.id]);
        S.applyPlan(plan);
        S.toast(editing ? 'Курсы обновлены.' : 'Курсы сохранены.');
      });
    }

    function fetchRates() {
      if (busy) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { S.toast('Нет интернета. Курсы можно ввести вручную.'); return; }
      busy = true; S.toast('Загружаю курсы НБРБ…');
      var timer = typeof AbortController === 'function' ? new AbortController() : null;
      var timeout = timer ? setTimeout(function () { timer.abort(); }, 12000) : null;
      fetch('./api/rates', { headers: { Accept: 'application/json' }, cache: 'no-store', signal: timer ? timer.signal : undefined })
        .then(function (res) { if (!res.ok) throw new Error('http ' + res.status); return res.json(); })
        .then(function (list) {
          var parsed = Rates.parseNbrb(list);
          S.applyPlan(Rates.plan(S.recs(), { date: parsed.date, values: parsed.values, source: 'nbrb' }));
          S.toast(parsed.missing.length ? 'Курсы обновлены, но НБРБ не дал: ' + parsed.missing.join(', ') + '.' : 'Курсы обновлены: ' + longDate(parsed.date) + '.');
        })
        .catch(function () { S.toast('Не удалось получить курсы НБРБ. Попробуй позже или введи их вручную.'); })
        .then(function () { busy = false; if (timeout) clearTimeout(timeout); });
    }

    function act(action, id) {
      var records = S.recs();
      switch (action) {
        case 'rates-fetch': fetchRates(); return true;
        case 'rates-add': openDialog(null); return true;
        case 'rates-edit': { var rec = records.filter(function (r) { return r.kind === Rates.KIND && r.id === id; })[0]; if (rec) openDialog(rec); return true; }
        case 'rates-delete': {
          if (records.some(function (r) { return r.kind === Rates.KIND && r.id === id; })) S.removeWithUndo(Rates.remove(records, id), 'Курсы удалены.');
          return true;
        }
        default: return false;
      }
    }

    return { tabs: [['rates', 'Курсы']], html: html, act: act, key: function () { return ''; } };
  });
})();
