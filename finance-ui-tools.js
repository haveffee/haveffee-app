/* HVF finance UI: "Инструменты" - three calculators on the user's own data (finance-tools.js).
 * 1) how much can be spent per day until a date   2) savings simulator (goal + contribution + interest)
 * 3) subscriptions: cost per month and per year, what is due soon. Nothing here saves anything. */
(function () {
  'use strict';
  var money = window.HVFMoney, L = window.HVFLedger, T = window.HVFTools, Rep = window.HVFReport, G = window.HVFGoals;
  if (!money || !L || !T || !Rep || !G) return;
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, fmt = S.fmt;
    var state = { currency: '', endDate: '', sim: null, version: 0 };

    function longDate(d) { var p = String(d).split('-'); return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : d; }
    function currencyNow(records) { return state.currency && money.CURRENCIES[state.currency] ? state.currency : Rep.defaultCurrency(records); }
    function endNow(today) { return state.endDate && state.endDate >= today ? state.endDate : T.endOfMonth(today); }
    function bump() { state.version += 1; S.rerender(); }
    function monthsText(n) {
      var y = Math.floor(n / 12), m = n % 12, out = [];
      if (y) out.push(S.plural(y, 'год', 'года', 'лет'));
      if (m || !y) out.push(S.plural(m, 'месяц', 'месяца', 'месяцев'));
      return out.join(' ');
    }
    function kpi(title, value, sub) {
      return '<article class="panel ana-kpi"><span class="eyebrow">' + esc(title) + '</span><strong>' + esc(value) + '</strong><small class="ana-delta">' + esc(sub || '') + '</small></article>';
    }
    function missingNotice(list) {
      return list.length ? '<p class="notice" role="status">Нет курса для ' + esc(list.join(', ')) + ': эти суммы не учтены. Добавь курс на вкладке <a href="#rates">«Курсы»</a>.</p>' : '';
    }
    function chips(current) {
      return '<div class="ana-chips" role="group" aria-label="Валюта расчётов">' + Object.keys(money.CURRENCIES).map(function (c) {
        return '<button type="button" class="chip' + (c === current ? ' is-on' : '') + '" data-fin="tool-currency" data-id="' + c + '" aria-pressed="' + (c === current) + '">' + c + '</button>';
      }).join('') + '</div>';
    }

    /* ------------------------------------------------------ 1. daily budget */
    function dailyHtml(records, rates, today, cur) {
      var end = endNow(today), b = T.dailyBudget(records, { currency: cur, rates: rates, today: today, endDate: end });
      var out = '<section class="panel"><div class="panel-head"><h2>Сколько можно тратить в день</h2>' + S.btn('Изменить дату', 'tool-period', 'small secondary') + '</div>' +
        '<p class="muted ana-note">До ' + esc(longDate(end)) + ' включительно: ' + esc(S.plural(b.days, 'день', 'дня', 'дней')) + '. Считаю деньги на счетах (без накопительных) минус платежи, которые ещё предстоят.</p>';
      out += '<div class="ana-kpis">' + kpi('В день', b.freeMinor > 0 ? fmt(b.dailyMinor, cur) : fmt(0, cur), b.freeMinor > 0 ? 'без выхода за период' : 'свободных денег нет') +
        kpi('В неделю', fmt(b.weeklyMinor, cur), 'при таком же темпе') + kpi('Свободно', fmt(b.freeMinor, cur), 'после платежей') +
        kpi('Обычно тратишь', b.avgDailyMinor ? fmt(b.avgDailyMinor, cur) : '—', 'в день, за 30 дней') + '</div>';
      if (b.status === 'none') out += '<p class="notice" role="alert">Запланированные платежи не меньше доступных денег. Проверь вкладку «Регулярные» или пополни счёт.</p>';
      else if (b.status === 'tight') out += '<p class="notice" role="status">Этот лимит ниже твоих обычных трат (' + esc(fmt(b.avgDailyMinor, cur)) + ' в день): придётся экономить.</p>';
      else if (b.avgDailyMinor) out += '<p class="muted ana-note">Лимит выше твоих обычных трат: можно не менять привычки.</p>';
      out += '<div class="ana-table-wrap"><table class="ana-table"><tbody>' +
        '<tr><th scope="row">Деньги на счетах</th><td>' + esc(fmt(b.availableMinor, cur)) + '</td></tr>' +
        '<tr><th scope="row">Платежи до этой даты (' + b.plannedCount + ')</th><td>\u2212' + esc(fmt(b.plannedExpenseMinor, cur)) + '</td></tr>' +
        '<tr><th scope="row">Свободно</th><td><strong>' + esc(fmt(b.freeMinor, cur)) + '</strong></td></tr></tbody></table></div>';
      if (b.overdueCount) out += '<p class="muted ana-note">Среди платежей ' + esc(S.plural(b.overdueCount, 'просроченный', 'просроченных', 'просроченных')) + ': он учтён, подтверди или пропусти его в «Регулярных».</p>';
      if (b.plannedIncomeMinor > 0) out += '<p class="muted ana-note">Ещё ожидаются поступления на ' + esc(fmt(b.plannedIncomeMinor, cur)) + ': они не учтены, пока деньги не пришли.</p>';
      return out + missingNotice(b.missingCurrencies) + '</section>';
    }

    /* --------------------------------------------------- 2. savings simulator */
    function simResult(sim, today) {
      var base = { targetMinor: sim.targetMinor, savedMinor: sim.savedMinor, ratePercent: sim.rate, today: today };
      if (sim.mode === 'amount') {
        var req = T.required(Object.assign({}, base, { months: sim.months }));
        return { mode: 'amount', required: req, result: req.result };
      }
      return { mode: 'time', result: T.simulate(Object.assign({}, base, { monthlyMinor: sim.monthlyMinor })) };
    }
    function simCard(records, today) {
      var sim = state.sim; if (!sim) return '';
      var out = '<h3>' + esc(sim.name || 'Расчёт') + '</h3><p class="muted ana-note">Цель ' + esc(fmt(sim.targetMinor, sim.currency)) + ', уже накоплено ' + esc(fmt(sim.savedMinor, sim.currency)) +
        (sim.rate ? ', доход ' + esc(sim.rate) + '% годовых' : ', без процентов') + '.</p>';
      var res;
      try { res = simResult(sim, today); } catch (e) { return out + '<p class="notice" role="alert">' + esc(e.message) + '</p>'; }
      var r = res.result;
      if (res.mode === 'amount') {
        out += '<div class="ana-kpis">' + kpi('Откладывать в месяц', fmt(res.required.monthlyMinor, sim.currency), 'чтобы успеть') + kpi('Срок', monthsText(sim.months), 'до ' + (r.finishDate ? longDate(r.finishDate) : '—')) +
          kpi('Накопится', fmt(r.finalMinor, sim.currency), 'к концу срока') + kpi('Проценты', fmt(r.interestMinor, sim.currency), 'за весь срок') + '</div>';
      } else if (r.reached && r.months === 0) {
        out += '<p class="notice" role="status">Цель уже достигнута: накоплено не меньше нужной суммы.</p>';
      } else if (r.reached) {
        out += '<div class="ana-kpis">' + kpi('Срок', monthsText(r.months), 'до ' + longDate(r.finishDate)) + kpi('Накоплю', fmt(r.finalMinor, sim.currency), 'к этой дате') +
          kpi('Твои взносы', fmt(r.contributedMinor, sim.currency), 'по ' + fmt(sim.monthlyMinor, sim.currency) + ' в месяц') + kpi('Проценты', fmt(r.interestMinor, sim.currency), 'за весь срок') + '</div>';
      } else {
        out += '<p class="notice" role="alert">При таких условиях цель не набирается даже за ' + esc(S.plural(T.MAX_MONTHS / 12, 'год', 'года', 'лет')) + '. Увеличь взнос или укажи доход по накоплениям.</p>';
      }
      return out + '<div class="fin-actions">' + S.btn('Изменить расчёт', 'tool-sim', 'secondary', sim.goalId || '') + S.btn('Сбросить', 'tool-sim-clear', 'secondary') + '</div>';
    }
    function simHtml(records, today, cur) {
      var goals = G.goals(records).filter(function (g) { return g.currency in money.CURRENCIES; });
      var out = '<section class="panel"><div class="panel-head"><h2>Симулятор накоплений</h2>' + S.btn('Своя цель', 'tool-sim', 'small secondary', '') + '</div>' +
        '<p class="muted ana-note">За сколько накопишь при выбранном взносе или сколько откладывать, чтобы успеть к сроку. Проценты начисляются раз в месяц.</p>';
      if (goals.length) {
        out += '<ul class="nw-list">' + goals.map(function (g) {
          var p = G.progress(records, g, today);
          return '<li><div><strong>' + esc(g.name) + '</strong><span class="muted">' + esc(fmt(p.savedMinor, g.currency)) + ' из ' + esc(fmt(g.targetMinor, g.currency)) + (g.targetDate ? ' · до ' + esc(longDate(g.targetDate)) : '') + '</span></div>' +
            '<div class="nw-side"><button type="button" class="link-button" data-fin="tool-sim" data-id="' + esc(g.id) + '">Смоделировать</button></div></li>';
        }).join('') + '</ul>';
      } else out += '<p class="muted ana-note">Целей пока нет. Добавь цель на вкладке «Накопления» или посчитай свою.</p>';
      return out + simCard(records, today) + '</section>';
    }
    function openSim(goalId) {
      var records = S.recs(), today = S.today(), goal = goalId ? G.find(records, goalId) : null, prev = state.sim && (state.sim.goalId || '') === (goalId || '') ? state.sim : null;
      var cur = prev ? prev.currency : goal ? goal.currency : currencyNow(records), target = prev ? prev.targetMinor : goal ? goal.targetMinor : null;
      var saved = prev ? prev.savedMinor : goal ? G.progress(records, goal, today).savedMinor : 0;
      var months = prev && prev.months ? prev.months : '', monthly = prev && prev.monthlyMinor != null ? prev.monthlyMinor : null, mode = prev ? prev.mode : 'time';
      if (goal && !prev && goal.targetDate) {
        var pr = G.progress(records, goal, today);
        if (pr.required) { monthly = pr.required.monthlyMinor; months = Math.max(1, Math.ceil(pr.daysLeft / 30.4375)); }
      }
      var fields = S.input('Название (необязательно)', 'name', 'text', prev ? prev.name : goal ? goal.name : '', 'maxlength="60" autocomplete="off"') +
        S.select('Валюта', 'currency', Object.keys(money.CURRENCIES).map(function (c) { return S.opt(c, c, cur); })) +
        S.input('Сколько нужно накопить', 'target', 'text', target == null ? '' : S.plainAmount(target), 'inputmode="decimal" autocomplete="off" required') +
        S.input('Уже накоплено', 'saved', 'text', S.plainAmount(saved), 'inputmode="decimal" autocomplete="off"') +
        S.select('Что посчитать', 'mode', [S.opt('time', 'За сколько накоплю при взносе', mode), S.opt('amount', 'Сколько откладывать, чтобы успеть к сроку', mode)]) +
        S.input('Откладывать в месяц', 'monthly', 'text', monthly == null ? '' : S.plainAmount(monthly), 'inputmode="decimal" autocomplete="off"', 'Нужно, если считаем срок.') +
        S.input('Срок, месяцев', 'months', 'text', months, 'inputmode="numeric" autocomplete="off"', 'Нужно, если считаем взнос.') +
        S.input('Доход по накоплениям, % годовых', 'rate', 'text', prev ? prev.rate : '', 'inputmode="decimal" autocomplete="off" placeholder="0"', 'Необязательно. Для копилки без процентов оставь пустым.');
      S.openEditor(goal ? 'Симулятор: ' + goal.name : 'Симулятор накоплений', fields, function (data) {
        var v = S.formValues(data), t = money.parseAmount(v.target), s = v.saved.trim() === '' ? 0 : money.parseAmount(v.saved);
        if (t === null || t <= 0) throw new Error('Укажи, сколько нужно накопить: число больше нуля.');
        if (s === null || s < 0) throw new Error('Накопленная сумма должна быть числом, не меньше нуля.');
        var sim = { goalId: goalId || '', name: v.name.trim(), currency: v.currency, targetMinor: t, savedMinor: s, mode: v.mode === 'amount' ? 'amount' : 'time', rate: v.rate.trim().replace(',', '.'), monthlyMinor: null, months: null };
        if (sim.mode === 'time') {
          var m = v.monthly.trim() === '' ? 0 : money.parseAmount(v.monthly);
          if (m === null || m < 0) throw new Error('Взнос должен быть числом, не меньше нуля.');
          sim.monthlyMinor = m;
        } else {
          if (!/^\d{1,4}$/.test(v.months.trim())) throw new Error('Срок укажи целым числом месяцев.');
          sim.months = parseInt(v.months, 10);
        }
        simResult(sim, today);                       // validates the whole input; throws a readable message
        state.sim = sim; bump();
      });
    }

    /* ----------------------------------------------------- 3. subscriptions */
    function subsHtml(records, rates, today, cur) {
      var s = T.subscriptions(records, { currency: cur, rates: rates, today: today });
      var out = '<section class="panel"><div class="panel-head"><h2>Подписки</h2><a class="button small secondary" href="#recurring">Регулярные платежи</a></div>';
      if (!s.items.length) {
        return out + '<p class="muted ana-note">Подписок нет. Отметь регулярный платёж галочкой «Это подписка» на вкладке «Регулярные», и я посчитаю, во сколько они обходятся.</p>' + missingNotice(s.missingCurrencies) + '</section>';
      }
      out += '<div class="ana-kpis">' + kpi('В месяц', fmt(s.monthlyMinor, cur), S.plural(s.items.length, 'подписка', 'подписки', 'подписок')) + kpi('В год', fmt(s.yearlyMinor, cur), 'если ничего не менять') +
        kpi('Ближайшие 30 дней', fmt(s.dueSoonMinor, cur), s.dueSoon.length ? S.plural(s.dueSoon.length, 'списание', 'списания', 'списаний') : 'списаний нет') + '</div>';
      out += '<div class="ana-table-wrap"><table class="ana-table"><tbody>' + s.items.map(function (i) {
        return '<tr><th scope="row">' + esc(i.title) + '<span class="muted"> · ' + esc(fmt(i.amountMinor, i.currency)) + ' ' + esc(freq(i)) + '</span></th><td>' + esc(fmt(i.monthlyMinor, cur)) + ' / мес · ' + i.sharePercent + '%</td></tr>';
      }).join('') + '</tbody></table></div>';
      if (s.pausedCount || s.endedCount) out += '<p class="muted ana-note">Не учтены: ' + (s.pausedCount ? esc(S.plural(s.pausedCount, 'приостановленная', 'приостановленные', 'приостановленных')) : '') + (s.pausedCount && s.endedCount ? ', ' : '') + (s.endedCount ? esc(S.plural(s.endedCount, 'закончившаяся', 'закончившиеся', 'закончившихся')) : '') + '.</p>';
      return out + missingNotice(s.missingCurrencies) + '</section>';
    }
    function freq(i) {
      var n = i.interval > 1 ? 'каждые ' + i.interval + ' ' : '';
      return ({ daily: n ? n + 'дн.' : 'в день', weekly: n ? n + 'нед.' : 'в неделю', monthly: n ? n + 'мес.' : 'в месяц', yearly: n ? n + 'г.' : 'в год' })[i.frequency] || '';
    }

    function html() {
      var records = S.recs(), today = S.today(), rates = Rep.latestRates(records), cur = currencyNow(records);
      var out = S.head('ФИНАНСЫ', 'Инструменты.', 'Расчёты на твоих данных: дневной лимит, накопления и подписки. Ничего не сохраняется, цифры всегда актуальны.', '');
      out += '<section class="panel"><div class="panel-head"><h2>Валюта расчётов</h2></div>' + chips(cur) + '<p class="muted ana-note">Деньги в других валютах пересчитываются по сохранённому курсу.</p></section>';
      return out + dailyHtml(records, rates, today, cur) + simHtml(records, today, cur) + subsHtml(records, rates, today, cur);
    }

    function act(action, id) {
      switch (action) {
        case 'tool-currency': if (money.CURRENCIES[id]) { state.currency = id; bump(); } return true;
        case 'tool-period': {
          var today = S.today();
          S.openEditor('До какой даты считать', S.input('Последний день периода', 'end', 'date', endNow(today), 'required min="' + today + '"', 'Например, дата следующей зарплаты или конец месяца.'), function (data) {
            var v = S.formValues(data);
            if (!T.validDate(v.end)) throw new Error('Укажи существующую дату.');
            if (v.end < today) throw new Error('Дата уже прошла.');
            state.endDate = v.end; bump();
          });
          return true;
        }
        case 'tool-sim': openSim(id || ''); return true;
        case 'tool-sim-clear': state.sim = null; bump(); return true;
        default: return false;
      }
    }

    return { tabs: [['tools', 'Инструменты']], html: html, act: act,
      key: function () { return JSON.stringify([state.version, state.currency, state.endDate, !!state.sim]); } };
  });
})();
