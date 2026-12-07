/* HVF finance UI: "Импорт" (CSV import). Two steps: choose a file -> read-only preview with counts and
 * every problem row -> confirm. Nothing is saved before the confirmation, and importing the same file twice
 * adds nothing (duplicates are detected by finance-import.js). Bank files in windows-1251 are decoded too. */
(function () {
  'use strict';
  var money = window.HVFMoney, L = window.HVFLedger, Imp = window.HVFFinanceImport;
  if (!money || !L || !Imp) return;
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];
  var MAX_FILE = 5 * 1024 * 1024, BATCH = 200;

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, fmt = S.fmt;
    var state = { accountId: '', name: '', text: '', prev: null, error: '', result: null, busy: false, version: 0 };

    function bump() { state.version += 1; S.rerender(); }
    function activeAccounts(records) { return L.accounts(records).filter(function (a) { return !a.archived; }); }
    function defaultAccount(records) {
      var list = activeAccounts(records);
      return list.filter(function (a) { return a.id === state.accountId; })[0] || list[0] || null;
    }
    function options(records) {
      var def = defaultAccount(records);
      return { accounts: L.accounts(records).map(function (a) { return { id: a.id, name: a.name, currency: a.currency, archived: a.archived }; }), defaultAccountId: def ? def.id : '' };
    }
    function accountName(records, id) { var a = L.accounts(records).filter(function (x) { return x.id === id; })[0]; return a ? a.name : ''; }

    /** UTF-8 first; a file that is not valid UTF-8 is a Windows-1251 bank export. */
    function decode(buffer) {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
      catch (e) { try { return new TextDecoder('windows-1251').decode(buffer); } catch (e2) { return new TextDecoder('utf-8').decode(buffer); } }
    }

    function load(file) {
      state.result = null; state.error = '';
      if (!file) return;
      if (file.size > MAX_FILE) { state.error = 'Файл слишком большой (максимум 5 МБ).'; state.prev = null; bump(); return; }
      var reader = new FileReader();
      reader.onerror = function () { state.error = 'Не удалось прочитать файл.'; state.prev = null; bump(); };
      reader.onload = function () {
        state.name = file.name; state.text = decode(reader.result);
        state.prev = Imp.preview(state.text, S.recs(), options(S.recs()));
        if (state.prev.fatal) { state.error = state.prev.fatal; state.prev = null; state.text = ''; }
        bump();
      };
      reader.readAsArrayBuffer(file);
    }

    function pick() {
      var input = document.createElement('input');
      input.type = 'file'; input.accept = '.csv,.txt,text/csv,text/plain'; input.style.display = 'none';
      input.onchange = function () { var f = input.files && input.files[0]; input.remove(); load(f); };
      document.body.appendChild(input); input.click();
    }

    function chips(records) {
      var list = activeAccounts(records), cur = defaultAccount(records);
      return '<div class="ana-chips" role="group" aria-label="Счёт по умолчанию">' + list.map(function (a) {
        return '<button type="button" class="chip' + (cur && a.id === cur.id ? ' is-on' : '') + '" data-fin="imp-account" data-id="' + esc(a.id) + '" aria-pressed="' + (!!cur && a.id === cur.id) + '">' + esc(a.name) + ' · ' + esc(a.currency) + '</button>';
      }).join('') + '</div>';
    }

    function previewHtml(records) {
      var p = state.prev, c = p.counts;
      var out = '<section class="panel"><div class="panel-head"><h2>Что найдено в файле</h2></div><p class="muted ana-note">' + esc(state.name) + '</p>' +
        '<div class="ana-kpis">' +
        '<article class="panel ana-kpi"><span class="eyebrow">Новых</span><strong>' + c.new + '</strong><small class="ana-delta">будут добавлены</small></article>' +
        '<article class="panel ana-kpi"><span class="eyebrow">Уже есть</span><strong>' + c.duplicate + '</strong><small class="ana-delta">будут пропущены</small></article>' +
        '<article class="panel ana-kpi"><span class="eyebrow">С ошибками</span><strong class="' + (c.error ? 'fin-neg' : '') + '">' + c.error + '</strong><small class="ana-delta">не будут добавлены</small></article>' +
        '<article class="panel ana-kpi"><span class="eyebrow">Всего строк</span><strong>' + c.total + '</strong><small class="ana-delta">без заголовка</small></article></div>';
      var errors = p.rows.filter(function (r) { return r.status === 'error'; });
      if (errors.length) {
        out += '<h3>Строки с ошибками</h3><ul class="nw-list">' + errors.slice(0, 15).map(function (r) {
          return '<li><div><strong>Строка ' + r.line + '</strong><span class="muted">' + esc(r.reason) + '</span></div></li>';
        }).join('') + '</ul>' + (errors.length > 15 ? '<p class="muted ana-note">Показаны первые 15 из ' + errors.length + '.</p>' : '');
      }
      if (c.warnings) out += '<p class="notice" role="status">У ' + c.warnings + ' строк категория не найдена: такие операции добавятся без категории.</p>';
      var fresh = p.rows.filter(function (r) { return r.status === 'new'; });
      if (fresh.length) {
        out += '<h3>Первые операции</h3><div class="ana-table-wrap"><table class="ana-table"><tbody>' + fresh.slice(0, 8).map(function (r) {
          var i = r.input, acc = records && accountName(records, i.accountId);
          return '<tr><th scope="row">' + esc(i.date) + '</th><td>' + esc(i.title || (i.type === 'income' ? 'Доход' : 'Расход')) + '<span class="muted"> · ' + esc(acc) + '</span></td>' +
            '<td class="' + (i.type === 'expense' ? 'fin-neg' : '') + '">' + (i.type === 'expense' ? '\u2212' : '+') + esc(money.formatPlain(i.amountMinor)) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      }
      out += '<div class="fin-actions">' + (c.new ? S.btn('Добавить ' + S.plural(c.new, 'операцию', 'операции', 'операций'), 'imp-confirm', '', '', 'plus') : '') +
        S.btn('Выбрать другой файл', 'imp-pick', 'secondary') + '</div>';
      if (!c.new) out += '<p class="muted ana-note">Новых операций нет: всё уже добавлено или содержит ошибки.</p>';
      return out + '</section>';
    }

    function html() {
      var records = S.recs(), accounts = activeAccounts(records);
      var out = S.head('ФИНАНСЫ', 'Импорт операций.', 'Загрузи CSV из банка или из экспорта этого приложения. Сначала покажу, что будет добавлено: пока ты не подтвердишь, ничего не сохраняется.',
        accounts.length ? S.btn('Выбрать CSV-файл', 'imp-pick', '', '', 'plus') : '');
      if (!accounts.length) {
        return out + '<section class="panel empty"><div class="empty-icon">' + S.icon('wallet') + '</div><h3>Сначала нужен счёт</h3><p>Операции импортируются на счета. Добавь хотя бы один счёт.</p><a class="button" href="#accounts">Перейти к счетам</a></section>';
      }
      if (state.error) out += '<p class="notice" role="alert">' + esc(state.error) + '</p>';
      if (state.result) {
        out += '<section class="panel"><div class="panel-head"><h2>Готово</h2></div><p>Добавлено операций: <strong>' + state.result.added + '</strong>' +
          (state.result.skipped ? ', пропущено как уже существующие: ' + state.result.skipped : '') + '.</p>' +
          '<div class="fin-actions">' + S.btn('Открыть операции', 'imp-open', '') + S.btn('Импортировать ещё файл', 'imp-pick', 'secondary') + '</div></section>';
      } else if (state.prev) {
        out += previewHtml(records);
      }
      out += '<section class="panel"><div class="panel-head"><h2>Счёт по умолчанию</h2></div><p class="muted ana-note">Используется для строк, где в файле нет колонки «Счёт» или она пустая.</p>' + chips(records) + '</section>';
      out += '<section class="panel"><div class="panel-head"><h2>Какой файл подходит</h2></div><ul class="nw-list">' +
        '<li><div><strong>Обязательные колонки</strong><span class="muted">«Дата» и «Сумма». Остальные необязательны: «Тип», «Счёт», «Валюта», «Категория», «Название», «Комментарий», «Теги», «Способ оплаты».</span></div></li>' +
        '<li><div><strong>Даты и суммы</strong><span class="muted">ГГГГ-ММ-ДД или ДД.ММ.ГГГГ. Минус перед суммой — расход, без знака — доход, если нет колонки «Тип». Разделитель ; , или табуляция определяется сам.</span></div></li>' +
        '<li><div><strong>Повторный импорт безопасен</strong><span class="muted">Операции, которые уже есть (тот же счёт, дата, сумма и название), пропускаются. Переводы между счетами через CSV не импортируются.</span></div></li></ul></section>';
      return out;
    }

    function confirmImport() {
      if (state.busy || !state.prev) return;
      var records = S.recs(), fresh = Imp.preview(state.text, records, options(records));
      if (fresh.fatal || !fresh.counts.new) { state.error = fresh.fatal || 'Новых операций нет.'; state.prev = fresh.fatal ? null : fresh; bump(); return; }
      state.busy = true;
      try {
        var batches = Imp.chunk(Imp.plan(records, fresh, function () { return S.newId('tx'); }), BATCH);
        batches.forEach(function (batch) { S.applyPlan(batch); });
        state.result = { added: fresh.counts.new, skipped: fresh.counts.duplicate };
        state.prev = null; state.text = ''; state.error = '';
        S.toast('Импортировано: ' + S.plural(fresh.counts.new, 'операция', 'операции', 'операций') + '.');
      } catch (e) {
        state.error = 'Импорт остановлен: ' + (e && e.message ? e.message : 'неизвестная ошибка') + ' Часть операций могла добавиться: повторный импорт этого файла пропустит их.';
      }
      state.busy = false; bump();
    }

    function act(action, id) {
      switch (action) {
        case 'imp-pick': pick(); return true;
        case 'imp-account': {
          if (!activeAccounts(S.recs()).some(function (a) { return a.id === id; })) return true;
          state.accountId = id;
          if (state.text) { state.prev = Imp.preview(state.text, S.recs(), options(S.recs())); if (state.prev.fatal) { state.error = state.prev.fatal; state.prev = null; } }
          bump(); return true;
        }
        case 'imp-confirm': confirmImport(); return true;
        case 'imp-open': S.showTransactions({}); return true;
        default: return false;
      }
    }

    return { tabs: [['import', 'Импорт']], html: html, act: act, key: function () { return String(state.version) + ':' + (state.result ? 'r' : '') + (state.prev ? 'p' : ''); } };
  });
})();
