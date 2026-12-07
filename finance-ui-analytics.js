/* HVF finance UI: "Аналитика" and "Здоровье". Registers itself in
 * window.HVFFinanceScreens. Every number comes from finance-analytics.js /
 * finance-health.js (single source of truth); this file only renders it.
 * Nothing here is decorative: with no data the screens say so instead of
 * showing placeholder figures. */
(function () {
  'use strict';
  var money = window.HVFMoney, A = window.HVFAnalytics, H = window.HVFHealth, Ch = window.HVFCharts, Rep = window.HVFReport, C = window.HVFFinanceCategories;
  if (!money || !A || !H || !Ch || !Rep || !C) return;
  window.HVFFinanceScreens = window.HVFFinanceScreens || [];
  var MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var MINUS = '\u2212';
  /* Russian decimal comma inside prose produced by finance-health.js ("8.2%" -> "8,2%"). */
  function ruNum(text) { return String(text == null ? '' : text).replace(/(\d)\.(\d)/g, '$1,$2'); }

  function pref(key, fallback) { try { return window.localStorage.getItem(key) || fallback; } catch (e) { return fallback; } }
  function savePref(key, value) { try { window.localStorage.setItem(key, value); } catch (e) { /* private mode: keep in memory only */ } }

  window.HVFFinanceScreens.push(function (S) {
    var esc = S.esc, fmt = S.fmt;
    var state = { period: Rep.isPeriod(pref('hvf-fin-period', '')) ? pref('hvf-fin-period', '') : 'month', currency: pref('hvf-fin-currency', '') };

    function currencyNow(records) {
      return money.isCurrency(state.currency) ? state.currency : Rep.defaultCurrency(records);
    }
    function opts(records) { return { currency: currencyNow(records), rates: Rep.latestRates(records) }; }
    function pct(x) { return x === null || x === undefined ? '—' : (x > 0 ? '+' : x < 0 ? MINUS : '') + String(Math.abs(x)).replace('.', ',') + '%'; }
    function shortDay(d) { return d.slice(8, 10) + '.' + d.slice(5, 7); }
    function monthLabel(m, withYear) { return MONTHS[+m.slice(5, 7) - 1] + (withYear ? ' ' + m.slice(2, 4) : ''); }
    function hasOperations(records) { return records.some(function (r) { return r && r.kind === 'fin-tx' && (r.txType === 'income' || r.txType === 'expense'); }); }
    function chips(label, action, list, current) {
      return '<div class="ana-chips" role="group" aria-label="' + esc(label) + '">' + list.map(function (x) {
        return '<button type="button" class="chip' + (x.key === current ? ' is-on' : '') + '" data-fin="' + action + '" data-id="' + x.key + '" aria-pressed="' + (x.key === current) + '">' + esc(x.title) + '</button>';
      }).join('') + '</div>';
    }
    function toolbar(records, withPeriod) {
      var cur = currencyNow(records);
      return '<div class="ana-toolbar">' + (withPeriod ? chips('Период', 'ana-period', Rep.PERIODS, state.period) : '') +
        chips('Валюта отчёта', 'ana-currency', Object.keys(money.CURRENCIES).map(function (c) { return { key: c, title: c }; }), cur) + '</div>';
    }
    function emptyState(title, text) {
      return '<section class="panel empty"><div class="empty-icon">' + S.icon('wallet') + '</div><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' +
        '<a class="button" href="#transactions">Добавить операцию</a></section>';
    }
    function missingHtml(missing, currency, rates) {
      var note = Rep.missingNote(missing, currency);
      if (!note) return '';
      return '<p class="notice" role="status">' + esc(note) + (rates ? '' : ' Курсы пока не добавлены.') + '</p>';
    }
    function bar(score) {
      var cls = score >= 80 ? 'good' : score >= 60 ? 'ok' : score >= 40 ? 'warn' : 'bad';
      return '<div class="ana-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + score + '"><span class="' + cls + '" style="width:' + score + '%"></span></div>';
    }
    function delta(change, goodWhenDown) {
      if (change === null) return '<small class="ana-delta">нет данных для сравнения</small>';
      var bad = goodWhenDown ? change > 0 : change < 0, zero = change === 0;
      return '<small class="ana-delta ' + (zero ? '' : bad ? 'bad' : 'good') + '">' + pct(change) + ' к прошлому периоду</small>';
    }
    function kpi(title, value, extra) {
      return '<article class="panel ana-kpi"><span class="eyebrow">' + esc(title) + '</span><strong>' + value + '</strong>' + (extra || '') + '</article>';
    }

    /* --------------------------------------------------------------- Analytics */
    function chartPanel(title, svg, empty, legend) {
      return '<section class="panel ana-chart"><div class="panel-head"><h2>' + esc(title) + '</h2>' + (legend || '') + '</div>' + (svg || '<p class="muted">' + esc(empty) + '</p>') + '</section>';
    }
    function legend(items) {
      return '<ul class="ana-legend">' + items.map(function (i) { return '<li><i class="' + i[0] + '"></i>' + esc(i[1]) + '</li>'; }).join('') + '</ul>';
    }

    function analyticsHtml() {
      var records = S.recs(), today = S.today(), o = opts(records), cur = o.currency, range = Rep.periodRange(state.period, today);
      var top = S.head('ФИНАНСЫ', 'Аналитика.', 'Куда уходят деньги и как это меняется. Переводы между счетами в доходы и расходы не входят.');
      if (!hasOperations(records)) return top + emptyState('Пока нечего анализировать', 'Добавь доходы и расходы, и здесь появятся итоги, графики и выводы.');

      var stats = A.stats(records, { from: range.from, to: range.to }, o, today);
      var prev = A.stats(records, { from: range.prevFrom, to: range.prevTo }, o, range.prevTo);
      var balance = A.balanceSeries(records, { from: today, to: today }, o);
      var missing = Rep.mergeMissing(stats.missingCurrencies, prev.missingCurrencies, balance.missing);
      var fm = function (v) { return fmt(v, cur); };

      var html = top + toolbar(records, true) + missingHtml(missing, cur, o.rates);
      html += '<div class="ana-kpis">' +
        kpi('Общий баланс', fm(balance[0].balanceMinor), '<small class="ana-delta">на сегодня, все счета</small>') +
        kpi('Доходы', fm(stats.incomeMinor), delta(A.changePercent(stats.incomeMinor, prev.incomeMinor), false)) +
        kpi('Расходы', fm(stats.expenseMinor), delta(A.changePercent(stats.expenseMinor, prev.expenseMinor), true)) +
        kpi('Разница', '<span class="' + (stats.netMinor < 0 ? 'fin-neg' : '') + '">' + money.format(stats.netMinor, cur, { sign: true }) + '</span>', '<small class="ana-delta">доходы минус расходы</small>') +
        kpi('Сбережения', stats.savingsRate === null ? '—' : pct(stats.savingsRate).replace('+', ''), '<small class="ana-delta">' + (stats.savingsRate === null ? 'нет доходов за период' : 'часть доходов, которая осталась') + '</small>') +
        kpi('Операций', String(stats.count), '<small class="ana-delta">доходы и расходы за период</small>') + '</div>';

      var flowLabels, flowSeries;
      if (range.granularity === 'month') {
        var ms = A.monthlySeries(records, today.slice(0, 7), range.months, o);
        flowLabels = ms.map(function (m) { return monthLabel(m.month, range.months > 6); });
        flowSeries = [{ name: 'Доходы', cls: 'fch-income', values: ms.map(function (m) { return m.incomeMinor; }) }, { name: 'Расходы', cls: 'fch-expense', values: ms.map(function (m) { return m.expenseMinor; }) }];
      } else {
        var ds = A.dailySeries(records, { from: range.from, to: range.to }, o);
        flowLabels = ds.map(function (d) { return shortDay(d.date); });
        flowSeries = [{ name: 'Доходы', cls: 'fch-income', values: ds.map(function (d) { return d.incomeMinor; }) }, { name: 'Расходы', cls: 'fch-expense', values: ds.map(function (d) { return d.expenseMinor; }) }];
      }
      html += chartPanel('Доходы и расходы', Ch.bars({ labels: flowLabels, series: flowSeries, format: fm, label: 'Доходы и расходы за период' }), 'Нет данных.',
        legend([['fch-income', 'Доходы'], ['fch-expense', 'Расходы']]));

      var bs = A.balanceSeries(records, { from: range.from, to: today }, o);
      html += chartPanel('Изменение общего баланса', Ch.lines({ labels: bs.map(function (b) { return shortDay(b.date); }), area: true, format: fm,
        series: [{ name: 'Баланс', cls: 'fch-balance', values: bs.map(function (b) { return b.balanceMinor; }) }], label: 'Общий баланс по дням' }), 'Нет данных.');

      html += categoriesHtml(stats, prev, range, cur);

      var sv = A.savingsSeries(records, today.slice(0, 7), range.months || 6, o);
      html += chartPanel('Динамика накоплений', Ch.lines({ labels: sv.map(function (s) { return monthLabel(s.month, sv.length > 6); }), area: true, format: fm,
        series: [{ name: 'Накоплено', cls: 'fch-savings', values: sv.map(function (s) { return s.cumulativeMinor; }) }], label: 'Накопленная разница доходов и расходов по месяцам' }), 'Нет данных.',
        '<small class="muted">Нарастающий итог «доходы минус расходы»</small>');

      html += comparisonHtml(records, today, o) + figuresHtml(records, stats, today, o) + insightsHtml(records, today, o);
      return html;
    }

    function categoriesHtml(stats, prev, range, cur) {
      var prevMap = {};
      prev.categories.forEach(function (c) { prevMap[c.categoryId] = c; });
      if (!stats.categories.length) return chartPanel('Расходы по категориям', '', 'За выбранный период расходов нет.');
      var head = stats.categories.slice(0, 7), rest = stats.categories.slice(7);
      var parts = head.map(function (c) { return { label: c.title, value: c.totalMinor }; });
      if (rest.length) parts.push({ label: 'Остальное', value: rest.reduce(function (s, c) { return s + c.totalMinor; }, 0) });
      var donut = Ch.donut({ parts: parts, label: 'Расходы по категориям', describe: function (p, share) { return p.label + ': ' + fmt(p.value, cur) + ' (' + String(share).replace('.', ',') + '%)'; } });
      var rows = stats.categories.map(function (c) {
        var p = prevMap[c.categoryId], change = p ? A.changePercent(c.totalMinor, p.totalMinor) : null;
        var name = c.categoryId ? '<button type="button" class="link-button" data-fin="ana-cat" data-id="' + esc(c.categoryId) + '">' + esc(c.title) + '</button>' : esc(c.title);
        return '<tr><th scope="row">' + name + '</th><td>' + fmt(c.totalMinor, cur) + '</td><td>' + String(c.share).replace('.', ',') + '%</td><td>' + c.count + '</td>' +
          '<td class="' + (change > 0 ? 'fin-neg' : '') + '">' + (p ? pct(change) : 'нет в прошлом периоде') + '</td></tr>';
      }).join('');
      return '<section class="panel ana-chart"><div class="panel-head"><h2>Расходы по категориям</h2><small class="muted">Нажми на категорию, чтобы увидеть её операции</small></div>' +
        '<div class="ana-split"><div class="ana-donut">' + donut + '</div><div class="ana-table-wrap"><table class="ana-table"><thead><tr><th>Категория</th><th>Сумма</th><th>Доля</th><th>Операций</th><th>К прошлому периоду</th></tr></thead><tbody>' + rows + '</tbody></table></div></div></section>';
    }

    function comparisonHtml(records, today, o) {
      var cur = o.currency, items = [['day', 'Сегодня и вчера'], ['week', 'Эта неделя и прошлая (за тот же срок)'], ['month', 'Этот месяц и прошлый (за тот же срок)']];
      var rows = items.map(function (it) {
        var c = A.compare(records, it[0], today, o), change = c.expenseChangePercent;
        return '<tr><th scope="row">' + esc(it[1]) + '</th><td>' + fmt(c.current.expenseMinor, cur) + '</td><td>' + fmt(c.previous.expenseMinor, cur) + '</td>' +
          '<td class="' + (change > 0 ? 'fin-neg' : change < 0 ? 'ana-good' : '') + '">' + pct(change) + '</td><td>' + fmt(c.current.incomeMinor, cur) + '</td><td>' + fmt(c.previous.incomeMinor, cur) + '</td></tr>';
      }).join('');
      var months = A.monthlySeries(records, today.slice(0, 7), 6, o).filter(function (m) { return m.count > 0; });
      return '<section class="panel ana-chart"><div class="panel-head"><h2>Сравнение периодов</h2></div><div class="ana-table-wrap"><table class="ana-table"><thead><tr><th>Период</th><th>Расходы сейчас</th><th>Расходы раньше</th><th>Изменение</th><th>Доходы сейчас</th><th>Доходы раньше</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (months.length ? '<p class="muted ana-note">Месяцев с операциями за последние полгода: ' + months.length + '. Для сравнения за 3, 6 и 12 месяцев выбери период вверху страницы.</p>' : '') + '</section>';
    }

    function figuresHtml(records, stats, today, o) {
      var cur = o.currency, avg = A.averages(records, today, o), tiles = [];
      function tile(title, value, hint) { tiles.push('<article class="ana-tile"><span class="eyebrow">' + esc(title) + '</span><strong>' + value + '</strong>' + (hint ? '<small class="muted">' + hint + '</small>' : '') + '</article>'); }
      tile('В среднем в день', stats.avgDailyMinor === null ? '—' : fmt(stats.avgDailyMinor, cur), 'за выбранный период');
      tile('В среднем в неделю', stats.avgWeeklyMinor === null ? '—' : fmt(stats.avgWeeklyMinor, cur), 'за выбранный период');
      tile('В среднем в месяц', avg.avgMonthlyMinor === null ? '—' : fmt(avg.avgMonthlyMinor, cur), avg.monthsUsed ? 'по ' + avg.monthsUsed + ' мес. с расходами' : '');
      tile('Самая дорогая категория', stats.topCategory ? esc(stats.topCategory.title) : '—', stats.topCategory ? fmt(stats.topCategory.totalMinor, cur) : '');
      tile('Самая дорогая операция', stats.topTransaction ? fmt(stats.topTransaction.minor, cur) : '—', stats.topTransaction ? esc(stats.topTransaction.tx.title || C.title(stats.topTransaction.tx.categoryId)) + ' · ' + shortDay(stats.topTransaction.tx.date) : '');
      tile('Самый затратный день', stats.topDay ? shortDay(stats.topDay.date) : '—', stats.topDay ? fmt(stats.topDay.minor, cur) : '');
      var split = '';
      if (stats.expenseMinor > 0) {
        var e = stats.essentialShare || 0, d = stats.discretionaryShare || 0, u = money.shareRounded(stats.unclassifiedMinor || 0, stats.expenseMinor);
        split = '<div class="ana-split-bar" role="img" aria-label="Обязательные ' + e + '%, необязательные ' + d + '%, без категории ' + u + '%"><span class="ess" style="width:' + e + '%"></span><span class="dis" style="width:' + d + '%"></span><span class="oth" style="width:' + u + '%"></span></div>' +
          legend([['ess', 'Обязательные: ' + String(e).replace('.', ',') + '%'], ['dis', 'Необязательные: ' + String(d).replace('.', ',') + '%'], ['oth', 'Без категории: ' + String(u).replace('.', ',') + '%']]);
      }
      return '<section class="panel ana-chart"><div class="panel-head"><h2>Как вы тратите</h2></div><div class="ana-tiles">' + tiles.join('') + '</div>' +
        (split ? '<h3 class="ana-sub">Обязательные и необязательные расходы</h3>' + split : '<p class="muted">За период нет расходов.</p>') + '</section>';
    }

    function insightsHtml(records, today, o) {
      var list = A.insights(records, today, o), body;
      if (list.length) body = '<ul class="ana-insights">' + list.map(function (i) { return '<li class="sev-' + i.severity + '">' + esc(i.text) + '</li>'; }).join('') + '</ul>';
      else if (!A.enoughData(records, today)) body = '<p class="muted">Выводы появятся, когда накопится минимум 5 расходов за последние 60 дней. Сейчас данных мало, поэтому приложение ничего не утверждает.</p>';
      else body = '<p class="muted">Заметных изменений не найдено.</p>';
      return '<section class="panel ana-chart"><div class="panel-head"><h2>Выводы</h2><small class="muted">Считаются только по твоим операциям</small></div>' + body + '</section>';
    }

    /* ------------------------------------------------------------------ Health */
    function healthHtml() {
      var records = S.recs(), today = S.today(), o = opts(records), cur = o.currency;
      var top = S.head('ФИНАНСЫ', 'Здоровье.', 'Оценка от 0 до 100 по понятной формуле. Видно, из чего она складывается.');
      if (!hasOperations(records)) return top + emptyState('Пока нечего оценивать', 'Оценка считается по доходам, расходам, бюджетам и накоплениям за последние 3 месяца.');
      var h = H.evaluate(records, today, o);
      var scoreText = h.score === null ? '—' : String(h.score);
      var html = top + toolbar(records, false) + missingHtml(h.missingCurrencies, cur, o.rates);
      html += '<section class="panel ana-score"><div class="ana-score-num' + (h.score === null ? '' : ' s' + (h.score >= 80 ? 'good' : h.score >= 60 ? 'ok' : h.score >= 40 ? 'warn' : 'bad')) + '"><strong>' + scoreText + '</strong><span>из 100</span></div>' +
        '<div class="ana-score-info"><h2>' + esc(h.label) + '</h2><p class="muted">Период: ' + shortDay(h.window.from) + ' — ' + shortDay(h.window.to) + ' (последние 3 месяца).</p>' +
        (h.note ? '<p class="notice" role="status">' + esc(ruNum(h.note)) + '</p>' : '') + '</div></section>';
      html += '<section class="panel"><div class="panel-head"><h2>Из чего складывается оценка</h2></div><ul class="ana-components">' + h.components.map(function (c) {
        return '<li class="' + (c.available ? '' : 'is-off') + '"><div class="ana-comp-head"><h3>' + esc(c.title) + '</h3><span class="ana-weight">' +
          (c.available && h.score !== null ? 'вес ' + String(c.effectiveWeight).replace('.', ',') + '%' : c.available ? 'вес ' + c.weight + '%' : 'не учитывается') + '</span></div>' +
          (c.available ? bar(c.score) + '<p class="ana-comp-score"><strong>' + c.score + '</strong> из 100</p>' : '') + '<p class="muted">' + esc(ruNum(c.text)) + '</p></li>';
      }).join('') + '</ul></section>';
      html += '<section class="panel"><div class="panel-head"><h2>Как считается</h2></div><p class="muted">Итог — среднее взвешенное баллов показателей. Исходные веса: расходы к доходам 25, накопления 20, соблюдение бюджета 20, стабильность расходов 15, регулярность накоплений 10, покрытие обязательных расходов 10. ' +
        'Показатель без данных не учитывается, а веса остальных пересчитываются. Если данных меньше чем по трём показателям, оценка не выставляется.</p></section>';
      return html;
    }

    /* ---------------------------------------------------------------- Dispatch */
    function act(action, id) {
      if (action === 'ana-period') { if (Rep.isPeriod(id)) { state.period = id; savePref('hvf-fin-period', id); S.rerender(); } return true; }
      if (action === 'ana-currency') { if (money.isCurrency(id)) { state.currency = id; savePref('hvf-fin-currency', id); S.rerender(); } return true; }
      if (action === 'ana-cat') {
        var range = Rep.periodRange(state.period, S.today());
        S.showTransactions({ type: 'expense', categoryId: id, period: 'custom', from: range.from, to: range.to });
        return true;
      }
      return false;
    }

    return {
      tabs: [['analytics', 'Аналитика'], ['health', 'Здоровье']],
      html: function (view) { return view === 'health' ? healthHtml() : analyticsHtml(); },
      act: act,
      key: function () { return JSON.stringify([state.period, state.currency]); }
    };
  });
})();
