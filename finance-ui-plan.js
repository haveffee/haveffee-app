/* HVF finance UI: "Бюджеты", "Накопления", "Регулярные платежи".
 * Registers itself in window.HVFFinanceScreens; finance-ui.js hands it the shared
 * helpers (S). All money rules live in finance-budgets.js, finance-goals.js and
 * finance-recurring.js. Recurring payments are NEVER posted automatically here:
 * the app only asks the user to confirm or skip a due payment. */
(function () {
  'use strict';
  var money = window.HVFMoney, B = window.HVFBudgets, G = window.HVFGoals, R = window.HVFRecurring, C = window.HVFFinanceCategories;
  if (!money || !B || !G || !R || !C) return;
  var CURRENCIES = ['BYN', 'USD', 'EUR', 'RUB', 'PLN'];
  var FREQ = { daily: 'день', weekly: 'неделю', monthly: 'месяц', yearly: 'год' };
  var PERIOD_TITLES = { month: 'Месяц', week: 'Неделя' };
  var MINUS = '\u2212';
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, icon = S.icon, fmt = S.fmt;
    var showInactive = false;

    function addDays(date, n) { var d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
    function bar(percent, level, label) {
      var width = Math.max(0, Math.min(100, percent));
      return '<div class="fin-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(width) + '" aria-label="' + esc(label) + '"><span class="lvl-' + level + '" style="width:' + width + '%"></span></div>';
    }
    function defaultCurrency() {
      var accounts = S.activeAccounts(S.recs());
      return accounts.length ? accounts[0].currency : 'BYN';
    }
    function currencyOptions(current) { return CURRENCIES.map(function (c) { return S.opt(c, c, current); }); }
    function parseMoneyField(text, message) {
      var minor = money.parseAmount(text);
      if (!minor) throw new Error(message);
      return minor;
    }

    /* ------------------------------------------------------------------ Budgets */
    function budgetTitle(s) { return s.scope === 'total' ? 'Общий бюджет' : C.title(s.categoryId); }
    function budgetsHtml() {
      var records = S.recs(), today = S.today();
      var top = S.head('ФИНАНСЫ', 'Бюджеты.', 'Лимит расходов на месяц или неделю: общий или по категории. Переводы между счетами не считаются расходами.',
        S.btn('Добавить бюджет', 'budget-add', '', '', 'plus'));
      var statuses = B.allStatuses(records, today);
      if (!statuses.length) {
        return top + '<section class="panel empty"><div class="empty-icon">' + icon('wallet') + '</div><h3>Бюджетов пока нет</h3>' +
          '<p>Задай лимит, например на продукты в месяц, и приложение покажет, сколько осталось и когда лимит может закончиться.</p>' + S.btn('Добавить бюджет', 'budget-add', '', '', 'plus') + '</section>';
      }
      statuses.sort(function (a, b) {
        if (a.scope !== b.scope) return a.scope === 'total' ? -1 : 1;
        return b.usedPercent - a.usedPercent;
      });
      var alerts = B.alerts(statuses, C.title);
      var alertHtml = alerts.length ? '<section class="panel fin-alerts" role="status"><h2>Внимание</h2>' + alerts.map(function (a) {
        return '<p class="fin-alert lvl-' + a.level + '">' + esc(a.text) + '</p>';
      }).join('') + '</section>' : '';
      return top + alertHtml + '<div class="fin-card-grid">' + statuses.map(budgetCard).join('') + '</div>';
    }
    function budgetCard(s) {
      var forecast = '';
      if (s.forecast) {
        forecast = s.forecast.willExceed
          ? '<p class="fin-forecast fin-neg">При таком темпе расходы к концу периода составят около ' + fmt(s.forecast.projectedMinor, s.currency) +
            (s.forecast.exceedDate && s.usedPercent < 100 ? '; лимит закончится примерно ' + S.shortDate(s.forecast.exceedDate) : '') + '.</p>'
          : '<p class="fin-forecast muted">Оценка на конец периода при текущем темпе: около ' + fmt(s.forecast.projectedMinor, s.currency) + '.</p>';
      }
      var missing = s.missingCurrencies.length
        ? '<p class="fin-forecast fin-neg">Расходы в валюте ' + esc(s.missingCurrencies.join(', ')) + ' не учтены: нет курса для пересчёта в ' + s.currency + '.</p>' : '';
      var left = s.remainingMinor >= 0 ? 'Осталось ' + fmt(s.remainingMinor, s.currency) : 'Превышение ' + fmt(s.overMinor, s.currency);
      var level = s.level >= 100 ? 100 : s.level;
      return '<article class="panel fin-budget"><div class="fin-account-top"><span class="tag">' + PERIOD_TITLES[s.period] + ' · ' + S.shortDate(s.range.from) + ' – ' + S.shortDate(s.range.to) + '</span>' +
        '<div class="row-actions"><button type="button" class="icon-button" data-fin="budget-edit" data-id="' + esc(s.budgetId) + '" aria-label="Изменить бюджет">' + icon('edit') + '</button>' +
        '<button type="button" class="icon-button delete" data-fin="budget-delete" data-id="' + esc(s.budgetId) + '" aria-label="Удалить бюджет">' + icon('delete') + '</button></div></div>' +
        '<h3>' + (s.scope === 'category' ? '<span class="fin-dot" style="background:' + C.color(s.categoryId) + '"></span>' : '') + esc(budgetTitle(s)) + '</h3>' +
        '<p class="fin-budget-sum"><strong class="' + (s.remainingMinor < 0 ? 'fin-neg' : '') + '">' + fmt(s.spentMinor, s.currency) + '</strong> <span class="muted">из ' + fmt(s.limitMinor, s.currency) + '</span></p>' +
        bar(s.usedPercent, level, budgetTitle(s) + ': использовано ' + s.usedPercent + '%') +
        '<p class="fin-budget-meta"><span>' + s.usedPercent + '%</span><span class="' + (s.remainingMinor < 0 ? 'fin-neg' : '') + '">' + left + '</span></p>' + forecast + missing + '</article>';
    }
    function openBudgetDialog(budget) {
      var editing = !!budget, scope = budget ? budget.scope : 'category';
      var cats = C.list('expense');
      var fields = S.select('Что ограничиваем', 'scope', [S.opt('category', 'Категорию', scope), S.opt('total', 'Все расходы (общий бюджет)', scope)], 'id="finBudgetScope"') +
        '<div id="finBudgetCatBox"' + (scope === 'total' ? ' hidden' : '') + '>' +
        S.select('Категория', 'categoryId', cats.map(function (c) { return S.opt(c.id, c.title, budget ? budget.categoryId : ''); })) + '</div>' +
        S.select('Период', 'period', [S.opt('month', 'Календарный месяц', budget ? budget.period : 'month'), S.opt('week', 'Неделя (с понедельника)', budget ? budget.period : 'month')]) +
        S.select('Валюта лимита', 'currency', currencyOptions(budget ? budget.currency : defaultCurrency())) +
        S.input('Лимит', 'limit', 'text', budget ? S.plainAmount(budget.limitMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required');
      S.openEditor(editing ? 'Изменить бюджет' : 'Новый бюджет', fields, function (data) {
        var v = S.formValues(data);
        var input = { scope: v.scope, period: v.period, categoryId: v.scope === 'category' ? v.categoryId : '', currency: v.currency,
          limitMinor: parseMoneyField(v.limit, 'Укажи лимит числом больше нуля, например 500.') };
        S.applyPlan(editing ? B.updateBudget(S.recs(), budget.id, input) : B.createBudget(S.recs(), Object.assign({ id: S.newId('b') }, input)));
        S.toast(editing ? 'Бюджет обновлён.' : 'Бюджет добавлен.');
      });
      var form = S.formEl();
      form.elements.scope.addEventListener('change', function () { document.getElementById('finBudgetCatBox').hidden = form.elements.scope.value === 'total'; });
    }

    /* ------------------------------------------------------------ Savings goals */
    function savingsHtml() {
      var records = S.recs(), today = S.today(), goals = G.goals(records);
      var top = S.head('ФИНАНСЫ', 'Накопления.', 'Цели, на которые ты откладываешь. Деньги остаются на твоих счетах, а цель лишь отмечает, сколько уже отложено.',
        S.btn('Новая цель', 'goal-add', '', '', 'plus'));
      if (!goals.length) {
        return top + '<section class="panel empty"><div class="empty-icon">' + icon('target') + '</div><h3>Целей пока нет</h3>' +
          '<p>Например, финансовая подушка или отпуск. Укажи сумму и срок, а приложение посчитает, сколько откладывать.</p>' + S.btn('Новая цель', 'goal-add', '', '', 'plus') + '</section>';
      }
      var items = goals.map(function (g) { return { goal: g, progress: G.progress(records, g, today) }; });
      items.sort(function (a, b) { return Number(a.progress.completed) - Number(b.progress.completed) || (a.goal.name < b.goal.name ? -1 : 1); });
      return top + '<div class="fin-card-grid">' + items.map(goalCard).join('') + '</div>';
    }
    function goalCard(item) {
      var g = item.goal, p = item.progress, cur = g.currency, need = '';
      if (p.completed) need = '<p class="fin-forecast fin-in">Цель достигнута.</p>';
      else if (p.overdue) need = '<p class="fin-forecast fin-neg">Срок прошёл, не хватает ' + fmt(p.remainingMinor, cur) + '.</p>';
      else if (p.required) need = '<p class="fin-forecast muted">До ' + S.shortDate(g.targetDate) + ' (' + S.plural(p.daysLeft, 'день', 'дня', 'дней') + '): откладывать ' + fmt(p.required.monthlyMinor, cur) +
        ' в месяц, ' + fmt(p.required.weeklyMinor, cur) + ' в неделю или ' + fmt(p.required.dailyMinor, cur) + ' в день.</p>';
      else need = '<p class="fin-forecast muted">Срок не задан. Осталось отложить ' + fmt(p.remainingMinor, cur) + '.</p>';
      var history = p.history.length ? '<details class="fin-history"><summary>История (' + p.history.length + ')</summary>' + p.history.slice(0, 50).map(function (m) {
        var dep = m.direction === 'deposit';
        return '<div class="fin-history-row"><span>' + S.shortDate(m.date) + (m.note ? ' · ' + esc(m.note) : '') + '</span><strong class="' + (dep ? 'fin-in' : '') + '">' + (dep ? '+' : MINUS) + fmt(m.amountMinor, cur) + '</strong>' +
          '<button type="button" class="icon-button delete" data-fin="goal-move-delete" data-id="' + esc(m.id) + '" aria-label="Удалить запись истории">' + icon('delete') + '</button></div>';
      }).join('') + (p.history.length > 50 ? '<p class="muted">Показаны последние 50 записей.</p>' : '') + '</details>' : '';
      return '<article class="panel fin-goal' + (p.completed ? ' is-done' : '') + '"><div class="fin-account-top"><span class="tag">' + esc(cur) + (g.targetDate ? ' · до ' + S.shortDate(g.targetDate) : '') + '</span>' +
        '<div class="row-actions"><button type="button" class="icon-button" data-fin="goal-edit" data-id="' + esc(g.id) + '" aria-label="Изменить цель ' + esc(g.name) + '">' + icon('edit') + '</button>' +
        '<button type="button" class="icon-button delete" data-fin="goal-delete" data-id="' + esc(g.id) + '" aria-label="Удалить цель ' + esc(g.name) + '">' + icon('delete') + '</button></div></div>' +
        '<h3>' + esc(g.name) + '</h3><p class="fin-budget-sum"><strong>' + fmt(p.savedMinor, cur) + '</strong> <span class="muted">из ' + fmt(p.targetMinor, cur) + '</span></p>' +
        bar(p.percent, p.completed ? 'done' : 'goal', g.name + ': накоплено ' + p.percent + '%') + '<p class="fin-budget-meta"><span>' + p.percent + '%</span><span>Осталось ' + fmt(p.remainingMinor, cur) + '</span></p>' + need +
        '<div class="fin-card-buttons">' + S.btn('Пополнить', 'goal-deposit', 'small lime', g.id) + (p.savedMinor > 0 ? S.btn('Снять', 'goal-withdraw', 'small secondary', g.id) : '') + '</div>' + history + '</article>';
    }
    function openGoalDialog(goal) {
      var editing = !!goal, locked = editing && G.moves(S.recs(), goal.id).length > 0;
      var fields = S.input('Название', 'name', 'text', goal ? goal.name : '', 'maxlength="80" required autocomplete="off" list="finGoalPresets" placeholder="Например, Отпуск"') +
        '<datalist id="finGoalPresets">' + G.PRESETS.map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>' +
        S.input('Сумма цели', 'target', 'text', goal ? S.plainAmount(goal.targetMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required') +
        S.select('Валюта', 'currency', currencyOptions(goal ? goal.currency : defaultCurrency()), locked ? 'disabled' : '') +
        (locked ? '<p class="muted fin-hint">Валюту нельзя изменить после первого пополнения.</p>' : '') +
        S.input('Достичь к дате', 'targetDate', 'date', goal ? goal.targetDate : '', '', 'Можно не указывать.');
      S.openEditor(editing ? 'Изменить цель' : 'Новая цель', fields, function (data) {
        var v = S.formValues(data);
        var input = { name: v.name, targetMinor: parseMoneyField(v.target, 'Укажи сумму цели числом больше нуля.'), targetDate: v.targetDate || '' };
        if (!locked) input.currency = v.currency;
        S.applyPlan(editing ? G.updateGoal(S.recs(), goal.id, input) : G.createGoal(S.recs(), Object.assign({ id: S.newId('g'), createdOn: S.today() }, input)));
        S.toast(editing ? 'Цель обновлена.' : 'Цель создана.');
      });
    }
    function openMoveDialog(goal, direction) {
      var dep = direction === 'deposit', savedNow = G.saved(S.recs(), goal.id);
      var fields = '<p class="fin-transfer-route"><strong>' + esc(goal.name) + '</strong></p>' +
        S.input(dep ? 'Сумма пополнения' : 'Сумма снятия', 'amount', 'text', '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required', 'Валюта: ' + goal.currency + (dep ? '' : '. Накоплено: ' + fmt(savedNow, goal.currency))) +
        S.input('Дата', 'date', 'date', S.today(), 'required') + S.input('Заметка', 'note', 'text', '', 'maxlength="200" autocomplete="off"');
      S.openEditor(dep ? 'Пополнить цель' : 'Снять с цели', fields, function (data) {
        var v = S.formValues(data);
        S.applyPlan(G.addMove(S.recs(), { id: S.newId('m'), goalId: goal.id, direction: direction, amountMinor: parseMoneyField(v.amount, 'Укажи сумму числом больше нуля.'), date: v.date, note: v.note }));
        S.toast(dep ? 'Цель пополнена. Баланс счетов не менялся.' : 'Снято с цели. Баланс счетов не менялся.');
      });
    }

    /* ------------------------------------------------------ Recurring payments */
    function freqLabel(r) {
      if (r.interval === 1) return { daily: 'Каждый день', weekly: 'Каждую неделю', monthly: 'Каждый месяц', yearly: 'Каждый год' }[r.frequency];
      return 'Раз в ' + r.interval + ' ' + { daily: 'дн.', weekly: 'нед.', monthly: 'мес.', yearly: 'г.' }[r.frequency];
    }
    function accountName(id) {
      var a = S.accounts().filter(function (x) { return x.id === id; })[0];
      return a ? a.name : 'Счёт удалён';
    }
    function signedAmount(r) { return (r.txType === 'income' ? '+' : MINUS) + fmt(r.amountMinor, r.currency); }
    function recurringHtml() {
      var records = S.recs(), today = S.today(), all = R.recurring(records);
      var top = S.head('ФИНАНСЫ', 'Регулярные платежи.', 'Подписки, аренда, зарплата. Платежи не списываются сами: когда придёт срок, ты подтверждаешь или пропускаешь.',
        S.btn('Добавить платёж', 'rec-add', '', '', 'plus'));
      if (!all.length) {
        return top + '<section class="panel empty"><div class="empty-icon">' + icon('calendar') + '</div><h3>Регулярных платежей пока нет</h3>' +
          '<p>Добавь подписку, аренду или регулярный доход, чтобы видеть ближайшие платежи и не забывать о них.</p>' + S.btn('Добавить платёж', 'rec-add', '', '', 'plus') + '</section>';
      }
      var due = R.due(records, today);
      var dueHtml = due.length ? '<section class="panel fin-due"><h2>Ждут подтверждения</h2>' + due.map(function (r) {
        var missed = R.occurrences(r, r.nextDate, today).length;
        return '<div class="fin-due-row"><div class="fin-info"><h3>' + esc(r.title) + '</h3><p class="muted fin-sub">' + S.shortDate(r.nextDate) + ' · ' + esc(accountName(r.accountId)) +
          (missed > 1 ? ' · пропущено платежей: ' + missed : '') + '</p></div><strong class="fin-amount ' + (r.txType === 'income' ? 'fin-in' : 'fin-out') + '">' + signedAmount(r) + '</strong>' +
          '<div class="fin-card-buttons">' + S.btn(r.txType === 'income' ? 'Получено' : 'Оплачено', 'rec-confirm', 'small', r.id) + S.btn('Пропустить', 'rec-skip', 'small secondary', r.id) + '</div></div>';
      }).join('') + '</section>' : '';
      var soon = R.upcoming(records, today, addDays(today, 30)).filter(function (u) { return u.date >= today; });
      var soonHtml = soon.length ? '<section class="panel"><h2>Ближайшие 30 дней</h2>' + soon.slice(0, 40).map(function (u) {
        return '<div class="fin-history-row"><span>' + S.shortDate(u.date) + ' · ' + esc(u.title) + '</span><strong class="' + (u.txType === 'income' ? 'fin-in' : '') + '">' + (u.txType === 'income' ? '+' : MINUS) + fmt(u.amountMinor, u.currency) + '</strong></div>';
      }).join('') + '</section>' : '';
      var active = all.filter(function (r) { return r.active; }), inactive = all.filter(function (r) { return !r.active; });
      var list = active.length ? '<div class="fin-card-grid">' + active.map(recCard).join('') + '</div>' : '<p class="muted">Все платежи отключены.</p>';
      var inactiveHtml = inactive.length ? '<section class="panel"><div class="panel-head"><h2>Отключённые (' + inactive.length + ')</h2><button type="button" class="text-link" data-fin="rec-inactive-toggle">' +
        (showInactive ? 'Скрыть' : 'Показать') + '</button></div>' + (showInactive ? '<div class="fin-card-grid">' + inactive.map(recCard).join('') + '</div>' : '') + '</section>' : '';
      return top + dueHtml + soonHtml + '<h2 class="fin-section">Все платежи</h2>' + list + inactiveHtml;
    }
    function recCard(r) {
      var cat = r.categoryId ? C.title(r.categoryId) : '';
      return '<article class="panel fin-rec' + (r.active ? '' : ' is-archived') + '"><div class="fin-account-top"><span class="tag">' + esc(freqLabel(r)) + '</span>' + (r.subscription ? '<span class="tag">Подписка</span>' : '') +
        '<div class="row-actions"><button type="button" class="icon-button" data-fin="rec-edit" data-id="' + esc(r.id) + '" aria-label="Изменить платёж ' + esc(r.title) + '">' + icon('edit') + '</button>' +
        '<button type="button" class="icon-button delete" data-fin="rec-delete" data-id="' + esc(r.id) + '" aria-label="Удалить платёж ' + esc(r.title) + '">' + icon('delete') + '</button></div></div>' +
        '<h3>' + esc(r.title) + '</h3><strong class="fin-balance ' + (r.txType === 'income' ? 'fin-in' : '') + '">' + signedAmount(r) + '</strong>' +
        '<p class="muted fin-meta">' + (r.active ? 'Следующий: ' + S.shortDate(r.nextDate) : 'Отключён') + ' · ' + esc(accountName(r.accountId)) + (cat ? ' · ' + esc(cat) : '') + (r.endDate ? ' · до ' + S.shortDate(r.endDate) : '') + '</p>' +
        '<div class="fin-card-buttons">' + S.btn(r.active ? 'Приостановить' : 'Возобновить', 'rec-toggle', 'small secondary', r.id) + '</div></article>';
    }
    function openRecDialog(rec) {
      var records = S.recs(), editing = !!rec, accounts = S.activeAccounts(records, rec && rec.accountId);
      if (!accounts.length) { S.toast('Сначала добавь счёт.'); location.hash = 'accounts'; return; }
      var type = rec ? rec.txType : 'expense', r = rec || {};
      function cats(t, current) { return C.list(t).map(function (c) { return S.opt(c.id, c.title, current); }); }
      var fields = S.select('Тип', 'type', [S.opt('expense', 'Расход', type), S.opt('income', 'Доход', type)], 'id="finRecType"') +
        S.input('Название', 'title', 'text', r.title || '', 'maxlength="80" required autocomplete="off" placeholder="Например, Подписка на музыку"') +
        S.input('Сумма', 'amount', 'text', rec ? S.plainAmount(rec.amountMinor) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,00" required') +
        S.select('Счёт', 'accountId', accounts.map(function (a) { return S.opt(a.id, a.name + ' · ' + a.currency, r.accountId || accounts[0].id); })) +
        S.select('Категория', 'categoryId', cats(type, r.categoryId || ''), 'id="finRecCat"') +
        '<div class="field-row">' + S.select('Как часто', 'frequency', ['daily', 'weekly', 'monthly', 'yearly'].map(function (f) { return S.opt(f, { daily: 'Ежедневно', weekly: 'Еженедельно', monthly: 'Ежемесячно', yearly: 'Ежегодно' }[f], r.frequency || 'monthly'); })) +
        S.input('Каждые', 'interval', 'number', r.interval || 1, 'min="1" max="60" step="1" required', 'Например, 2 для «раз в 2 месяца»') + '</div>' +
        S.input(editing ? 'Следующий платёж' : 'Первый платёж', 'startDate', 'date', rec ? rec.nextDate : S.today(), 'required') +
        S.input('Закончить после', 'endDate', 'date', r.endDate || '', '', 'Можно не указывать.') +
        '<label class="fin-check fin-archive"><input type="checkbox" name="subscription" ' + (r.subscription ? 'checked' : '') + '><span>Это подписка</span></label>' +
        '<p class="muted fin-hint">Платёж не списывается сам: когда наступит дата, приложение попросит подтвердить.</p>';
      S.openEditor(editing ? 'Изменить платёж' : 'Новый регулярный платёж', fields, function (data) {
        var v = S.formValues(data), interval = Number(v.interval);
        var input = { title: v.title, txType: v.type, amountMinor: parseMoneyField(v.amount, 'Укажи сумму числом больше нуля.'), accountId: v.accountId, categoryId: v.categoryId,
          frequency: v.frequency, interval: interval, endDate: v.endDate || '', mode: 'confirm', subscription: data.has('subscription') };
        if (editing) {
          if (v.startDate && v.startDate !== rec.nextDate) input.startDate = v.startDate;
          S.applyPlan(R.updateRecurring(S.recs(), rec.id, input));
        } else S.applyPlan(R.createRecurring(S.recs(), Object.assign({ id: S.newId('r'), startDate: v.startDate }, input)));
        S.toast(editing ? 'Платёж обновлён.' : 'Платёж добавлен.');
      });
      var form = S.formEl();
      form.elements.type.addEventListener('change', function () { form.elements.categoryId.innerHTML = cats(form.elements.type.value, '').join(''); });
    }
    function openConfirmDialog(rec) {
      var fields = '<p class="fin-transfer-route"><strong>' + esc(rec.title) + '</strong> · ' + S.shortDate(rec.nextDate) + '</p>' +
        S.input('Фактическая сумма', 'amount', 'text', S.plainAmount(rec.amountMinor), 'inputmode="decimal" autocomplete="off" required', 'Валюта: ' + rec.currency + '. Если сумма изменилась, поправь её.');
      S.openEditor(rec.txType === 'income' ? 'Подтвердить поступление' : 'Подтвердить платёж', fields, function (data) {
        var v = S.formValues(data);
        S.applyPlan(R.confirm(S.recs(), rec.id, { today: S.today(), amountMinor: parseMoneyField(v.amount, 'Укажи сумму числом больше нуля.') }));
        S.toast('Операция добавлена в список транзакций.');
      });
    }

    /* ---------------------------------------------------------------- Dispatch */
    function find(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }
    function act(action, id) {
      var records = S.recs();
      switch (action) {
        case 'budget-add': openBudgetDialog(null); return true;
        case 'budget-edit': { var b = find(B.budgets(records), id); if (b) openBudgetDialog(b); return true; }
        case 'budget-delete': S.removeWithUndo(B.deleteBudget(records, id), 'Бюджет удалён.'); return true;
        case 'goal-add': openGoalDialog(null); return true;
        case 'goal-edit': { var g = find(G.goals(records), id); if (g) openGoalDialog(g); return true; }
        case 'goal-delete': S.removeWithUndo(G.deleteGoal(records, id), 'Цель удалена вместе с историей.'); return true;
        case 'goal-deposit': case 'goal-withdraw': { var goal = find(G.goals(records), id); if (goal) openMoveDialog(goal, action === 'goal-deposit' ? 'deposit' : 'withdraw'); return true; }
        case 'goal-move-delete': S.removeWithUndo(G.deleteMove(records, id), 'Запись истории удалена.'); return true;
        case 'rec-add': openRecDialog(null); return true;
        case 'rec-edit': { var rec = find(R.recurring(records), id); if (rec) openRecDialog(rec); return true; }
        case 'rec-delete': S.removeWithUndo(R.deleteRecurring(records, id), 'Платёж удалён. Уже проведённые операции остались в истории.'); return true;
        case 'rec-toggle': { var r = find(R.recurring(records), id); if (r) { S.applyPlan(R.updateRecurring(records, id, { active: !r.active })); S.toast(r.active ? 'Платёж приостановлен.' : 'Платёж возобновлён.'); } return true; }
        case 'rec-confirm': { var due = find(R.recurring(records), id); if (due) openConfirmDialog(due); return true; }
        case 'rec-skip': S.applyPlan(R.skip(records, id)); S.toast('Платёж пропущен: операция не создавалась.'); return true;
        case 'rec-inactive-toggle': showInactive = !showInactive; S.rerender(); return true;
        default: return false;
      }
    }

    return {
      tabs: [
        ['budgets', 'Бюджеты'], ['savings', 'Накопления'],
        ['recurring', function () { var n = R.due(S.recs(), S.today()).length; return 'Регулярные' + (n ? ' (' + n + ')' : ''); }]
      ],
      html: function (view) { return view === 'budgets' ? budgetsHtml() : view === 'savings' ? savingsHtml() : recurringHtml(); },
      act: act,
      key: function () { return String(showInactive); }
    };
  });
})();
