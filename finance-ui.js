/* HVF finance UI: the "Счета" and "Транзакции" screens.
 * All money rules live in finance-ledger.js / finance-view.js; this file only
 * renders HTML, reads forms and applies ledger plans through HVFStore. */
(function () {
  'use strict';
  var money = window.HVFMoney, L = window.HVFLedger, V = window.HVFFinanceView, C = window.HVFFinanceCategories, CSV = window.HVFFinanceCsv;
  var VIEWS = ['accounts', 'transactions'];
  var TYPE_TITLES = { cash: 'Наличные', card: 'Банковская карта', wallet: 'Электронный кошелёк', savings: 'Сберегательный счёт', other: 'Другой счёт' };
  var CURRENCIES = ['BYN', 'USD', 'EUR', 'RUB', 'PLN'];
  var PAGE = 100;
  var MINUS = '\u2212';

  function create(ctx) {
    var root = ctx.root, esc = ctx.esc, icon = ctx.icon;
    var filters = freshFilters(), limit = PAGE, selected = new Set(), showArchived = false, typingTimer = 0;

    function freshFilters() {
      return { period: 'month', from: '', to: '', type: '', accountId: '', categoryId: '', currency: '', tag: '', text: '', min: '', max: '', sortBy: 'date', sortDir: 'desc' };
    }
    function recs() { return Object.values(ctx.store.getState().records); }
    function newId(prefix) {
      var rand = window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID().replace(/-/g, '').slice(0, 12) : Math.random().toString(36).slice(2, 14);
      return 'fin-' + prefix + '-' + Date.now().toString(36) + rand;
    }
    function fmt(minor, currency) { return money.format(minor, currency); }
    function signed(t) {
      var plus = t.txType === 'income' || t.txType === 'transfer-in';
      return (plus ? '+' : MINUS) + fmt(t.amountMinor, t.currency);
    }
    function dayTitle(date) {
      return new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: date.slice(0, 4) === ctx.today().slice(0, 4) ? undefined : 'numeric' })
        .format(new Date(date + 'T00:00:00Z'));
    }
    function shortDate(date) {
      return date ? new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date + 'T00:00:00Z')) : '';
    }
    function plural(n, one, few, many) {
      var m10 = n % 10, m100 = n % 100;
      return n + ' ' + (m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? few : many);
    }
    function head(eyebrow, title, sub, actions) {
      return '<div class="page-head"><div><p class="eyebrow">' + eyebrow + '</p><h1>' + title + '</h1><p class="subhead">' + sub + '</p></div><div class="fin-actions">' + (actions || '') + '</div></div>';
    }
    function btn(label, action, cls, id, iconName) {
      return '<button type="button" class="button ' + (cls || '') + '" data-fin="' + action + '"' + (id ? ' data-id="' + esc(id) + '"' : '') + '>' + (iconName ? icon(iconName) + ' ' : '') + label + '</button>';
    }
    function opt(value, title, current) {
      return '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(title) + '</option>';
    }
    function accountLabel(a) { return a.name + ' · ' + a.currency; }

    function financeStartGuide(records, cards) {
      var hasAccounts = cards.active.length > 0;
      var hasOperations = L.transactions(records).length > 0;
      var hasPlan = records.some(function (r) { return ['fin-budget', 'fin-goal', 'fin-recurring'].indexOf(r.kind) >= 0; });
      var operationAction = hasAccounts ? btn('Добавить операцию', 'tx-add', 'small secondary', '', 'plus') : '<p class="finance-guide-hint">Сначала добавь счёт.</p>';
      function step(number, title, copy, done, action) {
        return '<li class="finance-guide-step' + (done ? ' is-done' : '') + '"><span class="finance-guide-number" aria-hidden="true">' + (done ? '✓' : number) + '</span><div class="finance-guide-copy"><h3>' + title + '</h3><p>' + copy + '</p>' + action + '</div></li>';
      }
      return '<details class="finance-start-guide"' + (hasAccounts ? '' : ' open') + '><summary><span class="finance-guide-mark" aria-hidden="true">?</span><span class="finance-guide-summary"><strong>Как начать</strong><small>Короткий маршрут по трекеру · 4 шага</small></span><span class="finance-guide-toggle" aria-hidden="true"></span></summary>' +
        '<div class="finance-guide-body"><p class="finance-guide-intro">Вводи данные по мере необходимости. Начни с суммы, которая уже есть, и добавляй только реальные операции.</p><ol class="finance-guide-steps">' +
        step('1', 'Добавь счёт', 'Выбери наличные, карту или накопительный счёт и укажи текущий остаток.', hasAccounts, btn('Добавить счёт', 'account-add', 'small secondary', '', 'plus')) +
        step('2', 'Запиши операцию', 'Выбери счёт и категорию. Перевод между своими счетами — отдельный вид операции.', hasOperations, operationAction) +
        step('3', 'Задай план', 'Создай бюджет по категориям или цель накопления, чтобы видеть движение к плану.', hasPlan, '<a class="button small secondary" href="#budgets">Открыть бюджеты</a>') +
        step('4', 'Проверь итоги', 'Аналитика соберёт операции за период; пересчёт валют возможен только при сохранённом курсе.', hasOperations && hasAccounts, '<a class="button small secondary" href="#analytics">Открыть аналитику</a>') +
        '</ol><p class="finance-guide-note">Счета, доходы и расходы ты ведёшь сам. Изменения можно отменить сразу после действия, а полную копию — скачать в настройках.</p></div></details>';
    }

    /* ---------------------------------------------------------------- Accounts */
    function accountsHtml() {
      var records = recs(), cards = V.accountCards(records);
      var top = head('ЛИЧНЫЕ ФИНАНСЫ', 'Обзор счетов.', 'Остатки и операции собраны в одном месте.',
        btn('Добавить счёт', 'account-add', '', '', 'plus') + (cards.active.length > 1 ? btn('Перевод', 'transfer-add', 'secondary') : ''));
      if (!cards.active.length && !cards.archived.length) {
        return top + financeStartGuide(records, cards) + '<section class="panel empty"><div class="empty-icon">' + icon('wallet') + '</div><h3>Пока нет ни одного счёта</h3>' +
          '<p>Добавь наличные или карту с текущим остатком — баланс будет меняться вместе с операциями.</p>' + btn('Добавить счёт', 'account-add', '', '', 'plus') + '</section>';
      }
      var totals = V.totalsByCurrency(cards.active);
      var stats = totals.length ? '<div class="stats">' + totals.map(function (t) {
        return '<div class="stat"><div class="stat-top"><span>Всего на счетах, ' + t.currency + '</span>' + icon('wallet') + '</div><strong class="' + (t.totalMinor < 0 ? 'fin-neg' : '') + '">' +
          fmt(t.totalMinor, t.currency) + '</strong><small>' + (totals.length > 1 ? 'Валюты считаются отдельно, без пересчёта' : 'Сумма остатков по активным счетам') + '</small></div>';
      }).join('') + '</div>' : '';
      var grid = cards.active.length ? '<div class="fin-account-grid">' + cards.active.map(accountCard).join('') + '</div>' : '<p class="muted">Все счета в архиве.</p>';
      var archived = cards.archived.length ? '<section class="panel fin-archived"><div class="panel-head"><h2>Архив (' + cards.archived.length + ')</h2>' +
        '<button type="button" class="text-link" data-fin="archive-toggle">' + (showArchived ? 'Скрыть' : 'Показать') + '</button></div>' +
        (showArchived ? '<div class="fin-account-grid">' + cards.archived.map(accountCard).join('') + '</div>' : '<p class="muted">Счета в архиве не участвуют в общей сумме, история операций сохраняется.</p>') + '</section>' : '';
      return top + financeStartGuide(records, cards) + stats + grid + archived;
    }
    function accountCard(card) {
      var a = card.account;
      var meta = card.count ? plural(card.count, 'операция', 'операции', 'операций') + ' · последняя ' + shortDate(card.lastDate) : 'Операций пока нет';
      return '<article class="panel fin-account' + (a.archived ? ' is-archived' : '') + '"><div class="fin-account-top"><span class="tag">' + TYPE_TITLES[a.type] + '</span>' +
        '<div class="row-actions"><button type="button" class="icon-button" data-fin="account-edit" data-id="' + esc(a.id) + '" aria-label="Изменить счёт ' + esc(a.name) + '">' + icon('edit') + '</button></div></div>' +
        '<h3>' + esc(a.name) + '</h3><strong class="fin-balance ' + (card.balanceMinor < 0 ? 'fin-neg' : '') + '">' + fmt(card.balanceMinor, a.currency) + '</strong>' +
        '<p class="muted fin-meta">' + meta + '</p><div class="fin-card-buttons">' +
        btn('Операции', 'account-ops', 'small secondary', a.id) +
        (a.archived ? btn('Вернуть из архива', 'account-restore', 'small secondary', a.id) : btn('Перевод', 'transfer-from', 'small secondary', a.id) + btn('Операция', 'tx-add-for', 'small lime', a.id)) +
        '</div></article>';
    }

    /* ------------------------------------------------------------ Transactions */
    function filteredList(records) {
      var built = V.buildQuery(filters, ctx.today());
      return { list: built.error ? [] : L.query(records, built.query), error: built.error };
    }
    function transactionsHtml() {
      var records = recs(), accounts = L.accounts(records), top;
      top = head('ФИНАНСЫ', 'Транзакции.', 'Все доходы, расходы и переводы в одном списке.',
        btn('Добавить', 'tx-add', '', '', 'plus') + (accounts.filter(function (a) { return !a.archived; }).length > 1 ? btn('Перевод', 'transfer-add', 'secondary') : ''));
      if (!accounts.length) {
        return top + '<section class="panel empty"><div class="empty-icon">' + icon('wallet') + '</div><h3>Сначала добавь счёт</h3>' +
          '<p>Каждая операция привязана к счёту, чтобы баланс был точным.</p><a class="button" href="#accounts">Перейти к счетам</a></section>';
      }
      var result = filteredList(records), list = result.list;
      var legacy = records.some(function (r) { return r.kind === 'income' || r.kind === 'expense'; });
      var notice = legacy ? '<p class="notice">Расходы и доходы из раздела «Бюджет» пока живут там и сюда не попадают. Операции из этого списка учитываются только на счетах.</p>' : '';
      return top + notice + totalsHtml(list) + filtersHtml(accounts) + (result.error ? '<p class="error" role="alert">' + esc(result.error) + '</p>' : '') + listHtml(list, accounts);
    }
    function totalsHtml(list) {
      var totals = V.listTotals(list);
      if (!totals.currencies.length) return totals.transfers ? '<p class="muted fin-transfers-note">Переводы между счетами не входят в доходы и расходы.</p>' : '';
      function col(key, cls) { return totals.currencies.map(function (c) { return '<span class="' + cls(c) + '">' + fmt(c[key], c.currency) + '</span>'; }).join('<br>'); }
      var net = function (c) { return c.netMinor < 0 ? 'fin-neg' : ''; };
      var count = totals.currencies.reduce(function (n, c) { return n + c.count; }, 0);
      return '<div class="stats">' +
        '<div class="stat"><div class="stat-top"><span>Доходы</span>' + icon('plus') + '</div><strong class="fin-stat-lines">' + col('incomeMinor', function () { return ''; }) + '</strong><small>' + plural(count, 'операция', 'операции', 'операций') + ' за период</small></div>' +
        '<div class="stat"><div class="stat-top"><span>Расходы</span>' + icon('wallet') + '</div><strong class="fin-stat-lines">' + col('expenseMinor', function () { return ''; }) + '</strong><small>' + (totals.currencies.length > 1 ? 'Валюты отдельно, без пересчёта' : 'Без учёта переводов') + '</small></div>' +
        '<div class="stat"><div class="stat-top"><span>Итог</span>' + icon('calendar') + '</div><strong class="fin-stat-lines">' + col('netMinor', net) + '</strong><small>' + (totals.transfers ? 'Переводы (' + totals.transfers + ') не учитываются' : 'Доходы минус расходы') + '</small></div></div>';
    }
    function filtersHtml(accounts) {
      var f = filters, cats = C.list('expense').concat(C.list('income')), currencies = [], seen = {};
      accounts.forEach(function (a) { if (!seen[a.currency]) { seen[a.currency] = 1; currencies.push(a.currency); } });
      var active = ['type', 'accountId', 'categoryId', 'currency', 'tag', 'text', 'min', 'max'].filter(function (k) { return f[k]; }).length + (f.period !== 'month' ? 1 : 0);
      function sel(name, label, options) {
        return '<label class="field">' + label + '<select data-fin-filter="' + name + '" id="finf-' + name + '">' + options.join('') + '</select></label>';
      }
      function inp(name, label, type, extra) {
        return '<label class="field">' + label + '<input data-fin-filter="' + name + '" data-live="1" id="finf-' + name + '" type="' + type + '" value="' + esc(f[name]) + '" ' + (extra || '') + '></label>';
      }
      var period = [['month', 'Этот месяц'], ['prev', 'Прошлый месяц'], ['30', '30 дней'], ['90', '90 дней'], ['year', 'Этот год'], ['all', 'Всё время'], ['custom', 'Свой период']];
      return '<details class="panel fin-filters" data-hvf-disclosure="fin-filters"' + (window.innerWidth > 800 || active ? ' open' : '') + '><summary>Фильтры и поиск' + (active ? ' <span class="tag">' + active + '</span>' : '') + '</summary>' +
        '<div class="fin-filter-grid">' +
        inp('text', 'Поиск', 'search', 'placeholder="Название, комментарий, тег" autocomplete="off"') +
        sel('period', 'Период', period.map(function (p) { return opt(p[0], p[1], f.period); })) +
        (f.period === 'custom' ? inp('from', 'С', 'date') + inp('to', 'По', 'date') : '') +
        sel('type', 'Тип', [opt('', 'Все', f.type), opt('expense', 'Расходы', f.type), opt('income', 'Доходы', f.type), opt('transfer', 'Переводы', f.type)]) +
        sel('accountId', 'Счёт', [opt('', 'Все счета', f.accountId)].concat(accounts.map(function (a) { return opt(a.id, accountLabel(a) + (a.archived ? ' (архив)' : ''), f.accountId); }))) +
        sel('categoryId', 'Категория', [opt('', 'Все категории', f.categoryId)].concat(cats.map(function (c) { return opt(c.id, c.title + (c.type === 'income' ? ' (доход)' : ''), f.categoryId); }))) +
        (currencies.length > 1 ? sel('currency', 'Валюта', [opt('', 'Все', f.currency)].concat(currencies.map(function (c) { return opt(c, c, f.currency); }))) : '') +
        inp('tag', 'Теги', 'text', 'placeholder="через запятую" autocomplete="off"') +
        inp('min', 'Сумма от', 'text', 'inputmode="decimal" autocomplete="off"') + inp('max', 'Сумма до', 'text', 'inputmode="decimal" autocomplete="off"') +
        sel('sortBy', 'Сортировка', [opt('date', 'По дате', f.sortBy), opt('amount', 'По сумме', f.sortBy), opt('category', 'По категории', f.sortBy)]) +
        sel('sortDir', 'Порядок', [opt('desc', 'Сначала новые / большие', f.sortDir), opt('asc', 'Сначала старые / малые', f.sortDir)]) +
        '</div><div class="fin-filter-actions">' + (active ? btn('Сбросить фильтры', 'filters-reset', 'small secondary') : '') + '</div></details>';
    }
    function listHtml(list, accounts) {
      if (!list.length) {
        return '<section class="panel empty"><div class="empty-icon">' + icon('wallet') + '</div><h3>Ничего не найдено</h3><p>' +
          (isFiltered() ? 'Попробуй изменить фильтры или период.' : 'В этом периоде операций пока нет.') + '</p>' + (isFiltered() ? btn('Сбросить фильтры', 'filters-reset', 'secondary') : btn('Добавить операцию', 'tx-add', '', '', 'plus')) + '</section>';
      }
      var byAccount = {};
      accounts.forEach(function (a) { byAccount[a.id] = a; });
      var shown = list.slice(0, limit), groups = V.groupByDate(shown, filters.sortBy);
      var allChecked = shown.every(function (t) { return selected.has(t.id); });
      var bar = '<div class="fin-toolbar"><label class="fin-check"><input type="checkbox" data-fin-selectall ' + (allChecked ? 'checked' : '') + ' aria-label="Выбрать все показанные"><span>' +
        (selected.size ? 'Выбрано: ' + selected.size : plural(list.length, 'операция', 'операции', 'операций')) + '</span></label><div class="fin-toolbar-actions">' +
        (selected.size ? btn('Удалить выбранные', 'bulk-delete', 'small danger') : '') +
        btn(selected.size ? 'Экспорт выбранных (CSV)' : 'Экспорт в CSV', 'export-csv', 'small secondary') + '</div></div>';
      var body = groups.map(function (g) {
        return '<section class="panel fin-group">' + (g.date ? '<h2 class="fin-day">' + esc(dayTitle(g.date)) + '</h2>' : '') + g.items.map(function (t) { return rowHtml(t, byAccount); }).join('') + '</section>';
      }).join('');
      var more = list.length > limit ? '<div class="fin-more">' + btn('Показать ещё (' + (list.length - limit) + ')', 'show-more', 'secondary') + '</div>' : '';
      return bar + body + more;
    }
    function isFiltered() {
      var f = filters;
      return !!(f.type || f.accountId || f.categoryId || f.currency || f.tag || f.text || f.min || f.max || f.period !== 'month');
    }
    function rowHtml(t, byAccount) {
      var acc = byAccount[t.accountId], other = t.counterAccountId && byAccount[t.counterAccountId];
      var isTransfer = !!t.transferId, title, sub = [];
      if (isTransfer) {
        title = t.txType === 'transfer-out' ? 'Перевод на «' + esc(other ? other.name : 'счёт') + '»' : 'Перевод с «' + esc(other ? other.name : 'счёта') + '»';
      } else {
        title = esc(t.title || C.title(t.categoryId));
        sub.push('<span class="fin-dot" style="background:' + C.color(t.categoryId) + '"></span>' + esc(C.title(t.categoryId)));
      }
      sub.push(esc(acc ? acc.name : 'Счёт удалён'));
      if (t.time) sub.push(esc(t.time));
      if (t.payMethod) sub.push(esc(t.payMethod));
      var tags = (t.tags || []).map(function (g) { return '<span class="tag">#' + esc(g) + '</span>'; }).join('');
      var note = t.note ? '<p class="fin-note">' + esc(t.note) + '</p>' : '';
      var tone = isTransfer ? 'fin-transfer' : t.txType === 'income' ? 'fin-in' : 'fin-out';
      return '<article class="fin-row' + (selected.has(t.id) ? ' is-selected' : '') + '"><label class="fin-check fin-check-box"><input type="checkbox" data-fin-check="' + esc(t.id) + '" ' + (selected.has(t.id) ? 'checked' : '') +
        ' aria-label="Выбрать операцию"></label><div class="fin-info"><h3>' + title + '</h3><p class="muted fin-sub">' + sub.join(' · ') + '</p>' + (tags ? '<div class="fin-tags">' + tags + '</div>' : '') + note + '</div>' +
        '<strong class="fin-amount ' + tone + '">' + signed(t) + '</strong><div class="row-actions">' +
        '<button type="button" class="icon-button" data-fin="tx-edit" data-id="' + esc(t.id) + '" aria-label="Редактировать">' + icon('edit') + '</button>' +
        (isTransfer ? '' : '<button type="button" class="icon-button" data-fin="tx-duplicate" data-id="' + esc(t.id) + '" aria-label="Дублировать" title="Дублировать">' + icon('plus') + '</button>') +
        '<button type="button" class="icon-button delete" data-fin="tx-delete" data-id="' + esc(t.id) + '" aria-label="Удалить">' + icon('delete') + '</button></div></article>';
    }

    /* ------------------------------------------------------------------ Forms */
    function input(label, name, type, value, extra, hint) {
      return '<label class="field">' + label + '<input name="' + name + '" type="' + type + '" value="' + esc(value == null ? '' : value) + '" ' + (extra || '') + '>' + (hint ? '<small>' + hint + '</small>' : '') + '</label>';
    }
    function select(label, name, options, extra) {
      return '<label class="field">' + label + '<select name="' + name + '" ' + (extra || '') + '>' + options.join('') + '</select></label>';
    }
    function formValues(data) { var v = {}; data.forEach(function (val, key) { v[key] = typeof val === 'string' ? val : ''; }); return v; }
    function formEl() { return document.getElementById('editorForm'); }
    function plainAmount(minor) { return minor == null ? '' : CSV.amount(minor); }
    function applyPlan(plan) { ctx.store.applyPlan(plan); }
    function fail(error) { ctx.toast(error && error.message ? error.message : 'Не удалось выполнить действие.'); }
    function activeAccounts(records, keepId) {
      return L.accounts(records).filter(function (a) { return !a.archived || a.id === keepId; });
    }

    function categoryOptions(type, current) {
      return C.list(type).map(function (c) { return opt(c.id, c.title, current); });
    }

    function openTxDialog(tx, preset) {
      var records = recs(), accounts = activeAccounts(records, tx && tx.accountId);
      if (!accounts.length) { ctx.toast('Сначала добавь счёт.'); location.hash = 'accounts'; return; }
      var editing = !!tx, type = tx ? tx.txType : 'expense', id = editing ? tx.id : newId('t');
      var accountId = tx ? tx.accountId : (preset && preset.accountId) || accounts[0].id;
      var fields = '<div class="fin-type-toggle" role="radiogroup" aria-label="Тип операции">' +
        '<label class="fin-seg"><input type="radio" name="type" value="expense" ' + (type === 'expense' ? 'checked' : '') + '><span>Расход</span></label>' +
        '<label class="fin-seg"><input type="radio" name="type" value="income" ' + (type === 'income' ? 'checked' : '') + '><span>Доход</span></label></div>' +
        input('Сумма', 'amount', 'text', tx ? plainAmount(tx.amountMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required', '<span id="finCurrencyHint"></span>') +
        select('Счёт', 'accountId', accounts.map(function (a) { return opt(a.id, accountLabel(a), accountId); })) +
        '<div class="field-row">' + input('Дата', 'date', 'date', tx ? tx.date : ctx.today(), 'required') + input('Время', 'time', 'time', tx ? tx.time : '') + '</div>' +
        select('Категория', 'categoryId', categoryOptions(type, tx ? tx.categoryId : ''), 'id="finCategory"') +
        input('Название', 'title', 'text', tx ? tx.title : '', 'maxlength="120" autocomplete="off" placeholder="Например, обед в кафе"') +
        input('Теги', 'tags', 'text', tx ? (tx.tags || []).join(', ') : '', 'autocomplete="off"', 'Через запятую') +
        select('Способ оплаты', 'payMethod', [opt('', 'Не указан', tx ? tx.payMethod : '')].concat(V.PAY_METHODS.map(function (m) { return opt(m, m, tx ? tx.payMethod : ''); }))) +
        '<label class="field">Комментарий<textarea name="note" maxlength="500">' + esc(tx ? tx.note : '') + '</textarea></label>';
      ctx.openEditor(editing ? 'Изменить операцию' : 'Новая операция', fields, function (data) {
        var v = formValues(data);
        try {
          var parsed = V.parseTransactionForm(v);
          if (editing) applyPlan(L.updateTransaction(recs(), tx.id, parsed));
          else applyPlan(L.createTransaction(recs(), Object.assign({ id: id, createdAt: Date.now() }, parsed)));
        } catch (error) { if (error.code === 'duplicate') return; throw error; }
        ctx.toast(editing ? 'Операция обновлена.' : 'Операция добавлена.');
      });
      var form = formEl();
      function syncCurrency() {
        var acc = L.accounts(recs()).filter(function (a) { return a.id === form.elements.accountId.value; })[0];
        document.getElementById('finCurrencyHint').textContent = acc ? 'Валюта: ' + acc.currency : '';
      }
      form.elements.accountId.addEventListener('change', syncCurrency);
      Array.prototype.forEach.call(form.querySelectorAll('input[name="type"]'), function (radio) {
        radio.addEventListener('change', function () {
          var current = form.elements.categoryId.value;
          form.elements.categoryId.innerHTML = categoryOptions(radio.value, C.find(current) && C.find(current).type === radio.value ? current : '').join('');
        });
      });
      syncCurrency();
    }

    function openTransferDialog(preset, tx) {
      var records = recs(), accounts = activeAccounts(records);
      var editing = !!tx, pair = editing ? L.transactions(records).filter(function (t) { return t.transferId === tx.transferId; }) : [];
      var out = pair.filter(function (t) { return t.txType === 'transfer-out'; })[0], inn = pair.filter(function (t) { return t.txType === 'transfer-in'; })[0];
      if (editing && (!out || !inn)) { ctx.toast('У перевода потеряна вторая часть. Удали его и создай заново.'); return; }
      if (!editing && accounts.length < 2) { ctx.toast('Для перевода нужно минимум два активных счёта.'); return; }
      var id = editing ? tx.transferId : newId('x'), byId = {};
      records.forEach(function (r) { byId[r.id] = r; });
      var fromId = editing ? out.accountId : (preset && preset.fromId) || accounts[0].id;
      var toId = editing ? inn.accountId : (accounts.filter(function (a) { return a.id !== fromId; })[0] || accounts[0]).id;
      var date = editing ? out.date : ctx.today(), accountsHtml = editing ?
        '<p class="fin-transfer-route"><strong>' + esc(byId[fromId].name) + '</strong> → <strong>' + esc(byId[toId].name) + '</strong></p>' :
        select('Откуда', 'fromId', accounts.map(function (a) { return opt(a.id, accountLabel(a), fromId); })) +
        select('Куда', 'toId', accounts.map(function (a) { return opt(a.id, accountLabel(a), toId); }));
      var fields = accountsHtml + input('Сумма списания', 'amount', 'text', editing ? plainAmount(out.amountMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required', '<span id="finFromCur"></span>') +
        '<div id="finToAmountBox" hidden>' + input('Сумма зачисления', 'toAmount', 'text', editing && out.currency !== inn.currency ? plainAmount(inn.amountMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00"', '<span id="finToCur"></span> Курс не подставляется сам: укажи, сколько реально пришло.') + '</div>' +
        '<div class="field-row">' + input('Дата', 'date', 'date', date, 'required') + input('Время', 'time', 'time', editing ? out.time : '') + '</div>' +
        '<label class="field">Комментарий<textarea name="note" maxlength="500">' + esc(editing ? out.note : '') + '</textarea></label>';
      ctx.openEditor(editing ? 'Изменить перевод' : 'Перевод между счетами', fields, function (data) {
        var v = formValues(data);
        if (editing) { v.fromId = fromId; v.toId = toId; }
        try {
          var parsed = V.parseTransferForm(v);
          if (editing) {
            var patch = { amountMinor: parsed.amountMinor, date: parsed.date, time: parsed.time, note: parsed.note };
            if (parsed.toAmountMinor != null) patch.toAmountMinor = parsed.toAmountMinor;
            applyPlan(L.updateTransaction(recs(), tx.id, patch));
          } else applyPlan(L.createTransfer(recs(), Object.assign({ id: id, createdAt: Date.now() }, parsed)));
        } catch (error) { if (error.code === 'duplicate') return; throw error; }
        ctx.toast(editing ? 'Перевод обновлён.' : 'Перевод выполнен.');
      });
      var form = formEl();
      function sync() {
        var from = byId[editing ? fromId : form.elements.fromId.value], to = byId[editing ? toId : form.elements.toId.value];
        if (!from || !to) return;
        var cross = from.currency !== to.currency;
        document.getElementById('finToAmountBox').hidden = !cross;
        form.elements.toAmount.required = cross;
        document.getElementById('finFromCur').textContent = 'Валюта: ' + from.currency;
        document.getElementById('finToCur').textContent = 'Валюта: ' + to.currency + '.';
      }
      if (!editing) { form.elements.fromId.addEventListener('change', sync); form.elements.toId.addEventListener('change', sync); }
      sync();
    }

    function openAccountDialog(account) {
      var records = recs(), editing = !!account, used = editing && L.transactions(records).some(function (t) { return t.accountId === account.id; });
      var id = editing ? account.id : newId('a');
      var fields = input('Название', 'name', 'text', editing ? account.name : '', 'maxlength="60" required autocomplete="off" placeholder="Например, Карта Приорбанка"') +
        select('Тип', 'type', Object.keys(TYPE_TITLES).map(function (k) { return opt(k, TYPE_TITLES[k], editing ? account.type : 'card'); })) +
        select('Валюта', 'currency', CURRENCIES.map(function (c) { return opt(c, c, editing ? account.currency : 'BYN'); }), used ? 'disabled' : '') +
        (used ? '<p class="muted fin-hint">Валюту нельзя изменить после первой операции.</p>' : '') +
        input(editing ? 'Начальный остаток' : 'Текущий остаток', 'opening', 'text', editing ? plainAmount(account.openingMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00"',
          editing ? 'Баланс до первой операции. Текущий баланс = остаток + операции.' : 'Сколько сейчас на счёте. Можно оставить пустым.') +
        (editing ? '<label class="fin-check fin-archive"><input type="checkbox" name="archived" ' + (account.archived ? 'checked' : '') + '><span>Архивировать счёт: скрыть из списка и общей суммы, история сохранится</span></label>' : '');
      ctx.openEditor(editing ? 'Изменить счёт' : 'Новый счёт', fields, function (data) {
        var v = formValues(data), parsed = V.parseAccountForm(v);
        try {
          if (editing) {
            var patch = { name: parsed.name, type: parsed.type, openingMinor: parsed.openingMinor, archived: data.has('archived') };
            if (!used && v.currency) patch.currency = v.currency;
            applyPlan(L.updateAccount(recs(), id, patch));
          } else applyPlan(L.createAccount(recs(), Object.assign({ id: id }, parsed)));
        } catch (error) { if (error.code === 'duplicate') return; throw error; }
        ctx.toast(editing ? 'Счёт обновлён.' : 'Счёт добавлен.');
      });
    }

    /* ----------------------------------------------------------------- Actions */
    function removeWithUndo(plan, message) {
      var map = {};
      recs().forEach(function (r) { map[r.id] = r; });
      var removed = plan.remove.map(function (id) { return map[id]; }).filter(Boolean);
      applyPlan(plan);
      selected.clear();
      ctx.toast(message, function () { applyPlan({ put: removed, remove: [] }); });
    }
    function existingSelected(records) {
      var have = {};
      L.transactions(records).forEach(function (t) { have[t.id] = 1; });
      return Array.from(selected).filter(function (id) { return have[id]; });
    }
    function download(name, text) {
      var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      var a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
    function exportCsv() {
      var records = recs(), list = filteredList(records).list, ids = existingSelected(records);
      if (ids.length) list = list.filter(function (t) { return ids.indexOf(t.id) >= 0; });
      if (!list.length) { ctx.toast('Нечего экспортировать.'); return; }
      var names = {};
      L.accounts(records).forEach(function (a) { names[a.id] = a.name; });
      download('hvf-transactions-' + ctx.today() + '.csv', CSV.exportTransactions(list, { accountName: function (id) { return names[id] || ''; }, categoryTitle: C.title }));
      ctx.toast('Экспортировано операций: ' + list.length + '.');
    }
    function findTx(id) { return L.transactions(recs()).filter(function (t) { return t.id === id; })[0]; }
    function rerenderKeepFocus() {
      var a = document.activeElement, id = a && a.id, start = a && a.selectionStart, end = a && a.selectionEnd;
      ctx.rerender();
      if (!id) return;
      var el = document.getElementById(id);
      if (!el) return;
      el.focus();
      try { if (start != null) el.setSelectionRange(start, end); } catch (_) { /* not a text input */ }
    }
    function setFilter(name, value) {
      if (!(name in filters)) return;
      filters[name] = value; limit = PAGE; selected.clear();
      rerenderKeepFocus();
    }

    function onClick(event) {
      var el = event.target.closest('[data-fin]');
      if (!el || !root.contains(el)) return;
      var action = el.dataset.fin, id = el.dataset.id, records = recs();
      try {
        if (screenAct(action, id)) return;
        if (action === 'account-add') openAccountDialog(null);
        else if (action === 'account-edit') openAccountDialog(records.filter(function (r) { return r.id === id; })[0]);
        else if (action === 'account-restore') { applyPlan(L.updateAccount(records, id, { archived: false })); ctx.toast('Счёт возвращён из архива.'); }
        else if (action === 'account-ops') { filters = freshFilters(); filters.accountId = id; filters.period = 'all'; selected.clear(); limit = PAGE; location.hash = 'transactions'; }
        else if (action === 'archive-toggle') { showArchived = !showArchived; ctx.rerender(); }
        else if (action === 'tx-add') openTxDialog(null, null);
        else if (action === 'tx-add-for') openTxDialog(null, { accountId: id });
        else if (action === 'transfer-add') openTransferDialog(null, null);
        else if (action === 'transfer-from') openTransferDialog({ fromId: id }, null);
        else if (action === 'tx-edit') { var tx = findTx(id); if (tx) { if (tx.transferId) openTransferDialog(null, tx); else openTxDialog(tx, null); } }
        else if (action === 'tx-delete') { var target = findTx(id); removeWithUndo(L.deleteTransaction(records, id), target && target.transferId ? 'Перевод удалён: обе части.' : 'Операция удалена.'); }
        else if (action === 'tx-duplicate') {
          var copyId = newId('t'), plan = L.duplicateTransaction(records, id, copyId, { date: ctx.today(), createdAt: Date.now() });
          applyPlan(plan);
          ctx.toast('Операция продублирована с сегодняшней датой.', function () { applyPlan({ put: [], remove: [copyId] }); });
        } else if (action === 'bulk-delete') {
          var ids = existingSelected(records);
          if (ids.length) removeWithUndo(L.deleteMany(records, ids), 'Удалено операций: ' + ids.length + '.');
        } else if (action === 'export-csv') exportCsv();
        else if (action === 'filters-reset') { filters = freshFilters(); selected.clear(); limit = PAGE; ctx.rerender(); }
        else if (action === 'show-more') { limit += PAGE; ctx.rerender(); }
      } catch (error) { fail(error); }
    }
    function onChange(event) {
      var el = event.target;
      if (el.dataset.finFilter) { if (el.dataset.live && el.type !== 'date') return; setFilter(el.dataset.finFilter, el.value); }
      else if (el.dataset.finCheck !== undefined) { if (el.checked) selected.add(el.dataset.finCheck); else selected.delete(el.dataset.finCheck); rerenderKeepFocus(); }
      else if (el.dataset.finSelectall !== undefined) {
        filteredList(recs()).list.slice(0, limit).forEach(function (t) { if (el.checked) selected.add(t.id); else selected.delete(t.id); });
        rerenderKeepFocus();
      }
    }
    function onInput(event) {
      var el = event.target;
      if (!el.dataset.finFilter || !el.dataset.live || el.type === 'date') return;
      clearTimeout(typingTimer);
      typingTimer = setTimeout(function () { setFilter(el.dataset.finFilter, el.value); }, 250);
    }
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('input', onInput);

    /* Extra screens (finance-ui-plan.js and later modules) get the shared helpers. */
    var shared = {
      esc: esc, icon: icon, fmt: fmt, plural: plural, shortDate: shortDate, head: head, btn: btn, opt: opt, input: input, select: select,
      formValues: formValues, formEl: formEl, plainAmount: plainAmount, applyPlan: applyPlan, removeWithUndo: removeWithUndo,
      newId: newId, recs: recs, accounts: function () { return L.accounts(recs()); }, activeAccounts: activeAccounts,
      today: ctx.today, toast: ctx.toast, openEditor: ctx.openEditor, rerender: ctx.rerender,
      /* Opens "Операции" with a ready filter, e.g. { type: 'expense', categoryId, period: 'custom', from, to }. */
      showTransactions: function (preset) {
        filters = Object.assign(freshFilters(), preset || {}); selected.clear(); limit = PAGE; location.hash = 'transactions';
      }
    };
    var screens = (window.HVFFinanceScreens || []).map(function (factory) { return factory(shared); });
    var tabs = [['accounts', 'Счета'], ['transactions', 'Операции']];
    var screenOf = {};
    screens.forEach(function (screen) {
      screen.tabs.forEach(function (tab) { tabs.push(tab); screenOf[tab[0]] = screen; });
    });
    var allViews = VIEWS.concat(Object.keys(screenOf));
    function screenAct(action, id) {
      for (var i = 0; i < screens.length; i += 1) if (screens[i].act(action, id)) return true;
      return false;
    }
    function tabsHtml(view) {
      return '<nav class="fin-tabs" aria-label="Разделы финансов">' + tabs.map(function (tab) {
        var label = typeof tab[1] === 'function' ? tab[1]() : tab[1];
        return '<a href="#' + tab[0] + '"' + (tab[0] === view ? ' class="active" aria-current="page"' : '') + '>' + esc(label) + '</a>';
      }).join('') + '</nav>';
    }

    return {
      views: allViews,
      html: function (view) {
        var body = screenOf[view] ? screenOf[view].html(view) : view === 'accounts' ? accountsHtml() : transactionsHtml();
        return tabsHtml(view) + body;
      },
      navView: function (view) { return view; },
      key: function (view) {
        if (allViews.indexOf(view) < 0) return '';
        return JSON.stringify([filters, limit, Array.from(selected), showArchived, screens.map(function (s) { return s.key(view); })]);
      }
    };
  }

  /* The finance tab strip scrolls sideways and is rebuilt on every render, so on a narrow screen the active tab
   * can end up off-screen. Scroll only the strip (never the page) so the active tab is centred. */
  (function () {
    var queued = 0;
    function reveal() {
      queued = 0;
      var a = document.querySelector('.fin-tabs a.active'), strip = a && a.parentNode;
      if (!strip || strip.scrollWidth <= strip.clientWidth) return;
      strip.scrollLeft = Math.max(0, a.offsetLeft - (strip.clientWidth - a.offsetWidth) / 2);
    }
    function schedule() { if (!queued) queued = window.requestAnimationFrame(reveal); }
    window.addEventListener('hashchange', schedule);
    window.addEventListener('resize', schedule);
    document.addEventListener('DOMContentLoaded', function () {
      var host = document.getElementById('content');
      if (host && window.MutationObserver) new MutationObserver(schedule).observe(host, { childList: true });
      schedule();
    });
    if (document.readyState !== 'loading') schedule();
  })();
  window.HVFFinanceUI = Object.freeze({ create: create, VIEWS: VIEWS });
})();
