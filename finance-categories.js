/* HVF finance categories: built-in expense and income categories.
 * `group` separates essential spending from discretionary spending for analytics. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HVFFinanceCategories = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function make(type, rows) {
    return Object.freeze(rows.map(function (r) {
      return Object.freeze({ id: r[0], title: r[1], type: type, group: r[2], color: r[3] });
    }));
  }
  var EXPENSE = make('expense', [
    ['exp-groceries', 'Продукты', 'essential', '#6f9a5b'],
    ['exp-cafe', 'Рестораны и кафе', 'discretionary', '#d08a4e'],
    ['exp-transport', 'Транспорт', 'essential', '#5b8fb0'],
    ['exp-fun', 'Развлечения', 'discretionary', '#9a78b8'],
    ['exp-subscriptions', 'Подписки', 'discretionary', '#5fa3a0'],
    ['exp-shopping', 'Покупки', 'discretionary', '#c4a24a'],
    ['exp-clothing', 'Одежда', 'discretionary', '#b87890'],
    ['exp-health', 'Здоровье', 'essential', '#c9615a'],
    ['exp-education', 'Образование', 'essential', '#6a78b8'],
    ['exp-housing', 'Жильё', 'essential', '#8a7a5e'],
    ['exp-utilities', 'Коммунальные услуги', 'essential', '#7a9aa8'],
    ['exp-gifts', 'Подарки', 'discretionary', '#d0788a'],
    ['exp-other', 'Прочее', 'discretionary', '#9aa399']
  ]);
  var INCOME = make('income', [
    ['inc-salary', 'Зарплата', 'income', '#6f9a5b'],
    ['inc-side', 'Подработка', 'income', '#8aa85b'],
    ['inc-freelance', 'Фриланс', 'income', '#5fa3a0'],
    ['inc-gifts', 'Подарки', 'income', '#d0788a'],
    ['inc-other', 'Прочие доходы', 'income', '#9aa399']
  ]);
  var BY_ID = {};
  EXPENSE.concat(INCOME).forEach(function (c) { BY_ID[c.id] = c; });

  /** type: 'expense' | 'income'. */
  function list(type) { return type === 'income' ? INCOME : EXPENSE; }
  function find(id) { return Object.prototype.hasOwnProperty.call(BY_ID, id) ? BY_ID[id] : null; }
  function title(id, fallback) { var c = find(id); return c ? c.title : (fallback == null ? 'Без категории' : fallback); }
  function color(id) { var c = find(id); return c ? c.color : '#c5cccf'; }
  function isEssential(id) { var c = find(id); return !!c && c.group === 'essential'; }

  return Object.freeze({ list: list, find: find, title: title, color: color, isEssential: isEssential });
}));
