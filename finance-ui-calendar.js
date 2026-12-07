/* HVF finance UI: "Календарь". Month / week / day views of income, expenses,
 * transfers, savings-goal moves and planned recurring payments, built by
 * finance-calendar.js. A planned payment is only a plan: it is never counted
 * as spent until the user confirms it (buttons call the recurring actions). */
(function () {
  'use strict';
  var money = window.HVFMoney, Cal = window.HVFCalendar, R = window.HVFRecurring, G = window.HVFGoals, Rep = window.HVFReport, C = window.HVFFinanceCategories;
  if (!money || !Cal || !R || !G || !Rep || !C) return;
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];
  var MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  var WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  var MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
  var MODES = [{ key: 'month', title: 'Месяц' }, { key: 'week', title: 'Неделя' }, { key: 'day', title: 'День' }];

  function pad(n) { return String(n).padStart(2, '0'); }
  function addDays(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function weekdayIndex(d) { return (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; }

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, fmt = S.fmt;
    var state = { mode: 'month', anchor: '', selected: '' };

    function ensure(today) { if (!state.anchor) { state.anchor = today; state.selected = today; } }
    function currencyNow(records) {
      var saved = ''; try { saved = window.localStorage.getItem('hvf-fin-currency') || ''; } catch (e) { saved = ''; }
      return money.isCurrency(saved) ? saved : Rep.defaultCurrency(records);
    }
    function dayTitle(date) {
      return +date.slice(8, 10) + ' ' + MONTH_GEN[+date.slice(5, 7) - 1] + ', ' + WEEKDAYS_FULL[weekdayIndex(date)];
    }
    function monthTitle(month) { return MONTH_NAMES[+month.slice(5, 7) - 1] + ' ' + month.slice(0, 4); }
    function shiftMonth(date, n) { var m = Rep.shiftMonth(date.slice(0, 7), n); return m + '-01'; }
    function accountName(id) { var a = S.accounts().filter(function (x) { return x.id === id; })[0]; return a ? a.name : 'Счёт удалён'; }

    function entryHtml(e, records, today) {
      var amount, title, meta = '', actions = '', cls = 'cal-entry t-' + e.type;
      if (e.type === 'income' || e.type === 'expense') {
        title = e.title || C.title(e.categoryId);
        meta = [e.time, C.title(e.categoryId), accountName(e.accountId)].filter(Boolean).join(' · ');
        amount = '<strong class="' + (e.type === 'expense' ? 'fin-neg' : 'cal-pos') + '">' + (e.type === 'expense' ? '\u2212' : '+') + fmt(e.amountMinor, e.currency).replace(/^\u2212/, '') + '</strong>';
        actions = '<button type="button" class="link-button" data-fin="tx-edit" data-id="' + esc(e.id) + '">Изменить</button>';
      } else if (e.type === 'transfer') {
        title = 'Перевод: ' + accountName(e.fromAccountId) + ' → ' + accountName(e.toAccountId);
        meta = (e.title && e.title !== 'Перевод' ? e.title + ' · ' : '') + 'не доход и не расход';
        amount = '<strong>' + fmt(e.amountMinor, e.currency) + (e.toCurrency !== e.currency ? ' → ' + fmt(e.toAmountMinor, e.toCurrency) : '') + '</strong>';
        actions = '<button type="button" class="link-button" data-fin="tx-edit" data-id="' + esc(e.id) + '">Изменить</button>';
      } else if (e.type === 'goal') {
        var goal = G.find(records, e.goalId);
        title = (e.direction === 'withdraw' ? 'Снятие с цели: ' : 'Пополнение цели: ') + (goal ? goal.name : 'цель удалена');
        meta = 'накопления, баланс счёта не меняется' + (e.title ? ' · ' + e.title : '');
        amount = '<strong>' + fmt(e.amountMinor, e.currency) + '</strong>';
      } else {
        var rec = R.find(records, e.recurringId), due = rec && rec.nextDate === e.date && e.date <= today;
        title = e.title;
        meta = 'запланировано · ' + (e.plannedType === 'income' ? 'доход' : 'расход') + ' · ' + accountName(e.accountId) + (e.mode === 'confirm' ? ' · нужно подтвердить' : '');
        amount = '<strong class="cal-plan">' + fmt(e.amountMinor, e.currency) + '</strong>';
        if (due) actions = '<button type="button" class="button small" data-fin="rec-confirm" data-id="' + esc(e.recurringId) + '">Подтвердить</button> <button type="button" class="link-button" data-fin="rec-skip" data-id="' + esc(e.recurringId) + '">Пропустить</button>';
      }
      return '<li class="' + cls + '"><div class="cal-entry-main"><span class="cal-entry-title">' + esc(title) + '</span><span class="cal-entry-meta muted">' + esc(meta) + '</span></div>' +
        '<div class="cal-entry-side">' + amount + '<span class="cal-entry-actions">' + actions + '</span></div></li>';
    }

    function dayListHtml(cell, records, today, heading) {
      var items = cell.entries.length ? '<ul class="cal-entries">' + cell.entries.map(function (e) { return entryHtml(e, records, today); }).join('') + '</ul>'
        : '<p class="muted">В этот день нет операций.</p>';
      var totals = cell.incomeMinor || cell.expenseMinor ? '<p class="cal-totals muted">Доходы ' + esc(fmt(cell.incomeMinor, state.cur)) + ' · расходы ' + esc(fmt(cell.expenseMinor, state.cur)) + '</p>' : '';
      return '<section class="panel cal-day"><div class="panel-head"><h2>' + esc(heading || dayTitle(cell.date)) + (cell.isToday ? ' <span class="cal-today-badge">сегодня</span>' : '') + '</h2></div>' + totals + items + '</section>';
    }

    function cellHtml(cell, selected) {
      var marks = (cell.hasTransfer ? '<i class="m-transfer" title="Перевод"></i>' : '') + (cell.hasGoal ? '<i class="m-goal" title="Накопления"></i>' : '') + (cell.hasPlanned ? '<i class="m-plan" title="Запланировано"></i>' : '');
      var label = dayTitle(cell.date) + (cell.count ? ', операций: ' + cell.count : ', операций нет');
      return '<button type="button" class="cal-cell' + (cell.inMonth === false ? ' out' : '') + (cell.isToday ? ' today' : '') + (cell.date === selected ? ' sel' : '') + '" data-fin="cal-day" data-id="' + cell.date + '" aria-label="' + esc(label) + '"' + (cell.date === selected ? ' aria-current="date"' : '') + '>' +
        '<span class="cal-num">' + +cell.date.slice(8, 10) + '</span>' +
        (cell.incomeMinor ? '<span class="cal-in">+' + esc(compact(cell.incomeMinor)) + '</span>' : '') +
        (cell.expenseMinor ? '<span class="cal-out">\u2212' + esc(compact(cell.expenseMinor)) + '</span>' : '') +
        (marks ? '<span class="cal-marks">' + marks + '</span>' : '') + '</button>';
    }
    function compact(minor) { return window.HVFCharts ? window.HVFCharts.compact(minor) : String(Math.round(minor / 100)); }

    function navHtml(title) {
      return '<div class="cal-nav"><div class="ana-chips" role="group" aria-label="Режим">' + MODES.map(function (m) {
        return '<button type="button" class="chip' + (m.key === state.mode ? ' is-on' : '') + '" data-fin="cal-mode" data-id="' + m.key + '" aria-pressed="' + (m.key === state.mode) + '">' + m.title + '</button>';
      }).join('') + '</div><div class="cal-step"><button type="button" class="button secondary small" data-fin="cal-prev" aria-label="Назад">←</button><h2 class="cal-title" aria-live="polite">' + esc(title) + '</h2><button type="button" class="button secondary small" data-fin="cal-next" aria-label="Вперёд">→</button><button type="button" class="button secondary small" data-fin="cal-today">Сегодня</button></div></div>';
    }

    function calendarHtml() {
      var records = S.recs(), today = S.today(), cur = currencyNow(records), rates = Rep.latestRates(records), o = { currency: cur, rates: rates };
      ensure(today); state.cur = cur;
      var top = S.head('ФИНАНСЫ', 'Календарь.', 'Доходы, расходы, переводы, накопления и предстоящие платежи по дням. Запланированное не считается потраченным, пока ты не подтвердишь платёж.');
      var html = top, missing = [], body = '';
      if (state.mode === 'month') {
        var grid = Cal.monthGrid(records, state.anchor.slice(0, 7), today, o);
        grid.weeks.forEach(function (w) { w.forEach(function (c) { missing = Rep.mergeMissing(missing, c.missingCurrencies); }); });
        body = navHtml(monthTitle(grid.month)) + '<section class="panel cal-month" aria-label="' + esc(monthTitle(grid.month)) + '"><div class="cal-head">' + WEEKDAYS.map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div>' +
          grid.weeks.map(function (w) { return '<div class="cal-week">' + w.map(function (c) { return cellHtml(c, state.selected); }).join('') + '</div>'; }).join('') +
          '</section><p class="cal-legend muted"><i class="m-transfer"></i> перевод <i class="m-goal"></i> накопления <i class="m-plan"></i> запланировано · за месяц: доходы ' + esc(fmt(grid.incomeMinor, cur)) + ', расходы ' + esc(fmt(grid.expenseMinor, cur)) + '</p>';
        body += dayListHtml(Cal.dayView(records, state.selected, today, o), records, today);
      } else if (state.mode === 'week') {
        var week = Cal.weekView(records, state.anchor, today, o);
        week.days.forEach(function (c) { missing = Rep.mergeMissing(missing, c.missingCurrencies); });
        body = navHtml(+week.from.slice(8, 10) + ' ' + MONTH_NAMES[+week.from.slice(5, 7) - 1].slice(0, 3).toLowerCase() + ' — ' + +week.to.slice(8, 10) + ' ' + MONTH_NAMES[+week.to.slice(5, 7) - 1].slice(0, 3).toLowerCase() + ' ' + week.to.slice(0, 4)) +
          '<p class="cal-legend muted">За неделю: доходы ' + esc(fmt(week.incomeMinor, cur)) + ', расходы ' + esc(fmt(week.expenseMinor, cur)) + '</p>' +
          week.days.map(function (c) { return dayListHtml(c, records, today); }).join('');
      } else {
        var day = Cal.dayView(records, state.anchor, today, o);
        missing = Rep.mergeMissing(missing, day.missingCurrencies);
        body = navHtml(dayTitle(state.anchor)) + dayListHtml(day, records, today);
      }
      var note = Rep.missingNote(missing, cur);
      return html + (note ? '<p class="notice" role="status">' + esc(note) + '</p>' : '') + body;
    }

    function act(action, id) {
      var today = S.today(); ensure(today);
      switch (action) {
        case 'cal-mode': if (MODES.some(function (m) { return m.key === id; })) { state.mode = id; state.anchor = state.selected || state.anchor; S.rerender(); } return true;
        case 'cal-day':
          if (/^\d{4}-\d{2}-\d{2}$/.test(id)) {
            state.selected = id;
            if (state.mode === 'month' && id.slice(0, 7) !== state.anchor.slice(0, 7)) state.anchor = id;
            S.rerender();
          }
          return true;
        case 'cal-prev': case 'cal-next': {
          var dir = action === 'cal-next' ? 1 : -1;
          if (state.mode === 'month') { state.anchor = shiftMonth(state.anchor, dir); state.selected = state.anchor.slice(0, 7) === today.slice(0, 7) ? today : state.anchor; }
          else { state.anchor = addDays(state.anchor, dir * (state.mode === 'week' ? 7 : 1)); state.selected = state.anchor; }
          S.rerender(); return true;
        }
        case 'cal-today': state.anchor = today; state.selected = today; S.rerender(); return true;
        default: return false;
      }
    }

    return {
      tabs: [['calendar', 'Календарь']],
      html: function () { return calendarHtml(); },
      act: act,
      key: function () { return JSON.stringify([state.mode, state.anchor, state.selected]); }
    };
  });
})();
