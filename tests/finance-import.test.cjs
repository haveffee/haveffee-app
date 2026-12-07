const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../finance-import.js');
const Csv = require('../finance-csv.js');
const L = require('../finance-ledger.js');
const C = require('../finance-categories.js');

const ACCOUNTS = [
  { id: 'a1', name: 'Карта', currency: 'BYN' }, { id: 'a2', name: 'Наличные', currency: 'BYN' },
  { id: 'a3', name: 'Старый', currency: 'BYN', archived: true }, { id: 'u1', name: 'USD счёт', currency: 'USD' }
];
const records = () => ACCOUNTS.map((a) => ({ id: a.id, kind: 'fin-account', month: '2000-06', type: 'card', openingMinor: 0, archived: !!a.archived, name: a.name, currency: a.currency }));
const opts = { accounts: ACCOUNTS };
let n = 0;
const newId = () => 'imp-' + (n += 1);
const apply = (recs, plan) => recs.concat(plan.put);

test('round trip: our own export imports back and a second import adds nothing', () => {
  let recs = records();
  recs = apply(recs, L.createTransaction(recs, { id: 'x1', type: 'expense', accountId: 'a1', amountMinor: 123450, date: '2026-11-02', time: '09:30',
    categoryId: 'exp-groceries', title: 'Магазин; "Евроопт"', note: 'неделя', tags: 'еда, семья', payMethod: 'Карта' }));
  recs = apply(recs, L.createTransaction(recs, { id: 'x2', type: 'income', accountId: 'a2', amountMinor: 500000, date: '2026-11-05', categoryId: 'inc-salary', title: 'Аванс' }));
  const csv = Csv.exportTransactions(recs.filter((r) => r.kind === 'fin-tx'), {
    accountName: (id) => ACCOUNTS.find((a) => a.id === id).name, categoryTitle: (id) => C.title(id) });

  const fresh = I.preview(csv, records(), opts);
  assert.equal(fresh.fatal, '');
  assert.deepEqual([fresh.counts.new, fresh.counts.duplicate, fresh.counts.error], [2, 0, 0]);
  const imported = apply(records(), I.plan(records(), fresh, newId));
  const a = imported.find((r) => r.kind === 'fin-tx' && r.txType === 'expense');
  assert.equal(a.amountMinor, 123450);
  assert.equal(a.title, 'Магазин; "Евроопт"');
  assert.equal(a.categoryId, 'exp-groceries');
  assert.equal(a.time, '09:30');
  assert.deepEqual(a.tags, ['еда', 'семья']);
  assert.equal(a.accountId, 'a1');

  const again = I.preview(csv, imported, opts);
  assert.deepEqual([again.counts.new, again.counts.duplicate], [0, 2]);
  assert.equal(I.plan(imported, again, newId).put.length, 0);
});

test('English headers, comma delimiter, signed amounts, quotes with commas and newlines', () => {
  const csv = 'date,amount,description,account\r\n2026-11-01,-12.50,"Coffee, large",Карта\r\n2026-11-02,300,"Salary\nNovember",Наличные\r\n';
  const p = I.preview(csv, records(), opts);
  assert.equal(p.delimiter, ',');
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].input.type, 'expense');
  assert.equal(p.rows[0].input.amountMinor, 1250);
  assert.equal(p.rows[0].input.title, 'Coffee, large');
  assert.equal(p.rows[1].input.type, 'income');
  assert.equal(p.rows[1].input.title, 'Salary\nNovember');
});

test('dates and amounts in common local formats', () => {
  const csv = 'Дата;Сумма;Тип;Счёт\n13.11.2026;1 234,50 BYN;Расход;Карта\n14/11/2026;$ 5;Расход;Карта\n15.11.2026;12abc;Расход;Карта\n31.02.2026;5;Расход;Карта';
  const p = I.preview(csv, records(), opts);
  assert.equal(p.rows[0].input.date, '2026-11-13');
  assert.equal(p.rows[0].input.amountMinor, 123450);
  assert.equal(p.rows[1].input.date, '2026-11-14');
  assert.equal(p.rows[1].input.amountMinor, 500);
  assert.equal(p.rows[2].status, 'error');
  assert.match(p.rows[2].reason, /сумма/);
  assert.equal(p.rows[3].status, 'error');
  assert.match(p.rows[3].reason, /дата/);
});

test('row errors are reported with line numbers and nothing is guessed', () => {
  const csv = ['Дата;Сумма;Тип;Счёт;Валюта', '2026-11-01;10;Расход;Нет такого;', '2026-11-01;10;Расход;Старый;', '2026-11-01;0;Расход;Карта;',
    '2026-11-01;10;Расход;Карта;USD', '2026-11-01;10;Перевод (списание);Карта;', '2026-11-01;10;Расход;Карта;byn'].join('\n');
  const p = I.preview(csv, records(), opts);
  assert.deepEqual(p.rows.map((r) => r.status), ['error', 'error', 'error', 'error', 'error', 'new']);
  assert.deepEqual(p.rows.map((r) => r.line), [2, 3, 4, 5, 6, 7]);
  assert.match(p.rows[0].reason, /не найден/);
  assert.match(p.rows[1].reason, /архиве/);
  assert.match(p.rows[3].reason, /не совпадает/);
  assert.match(p.rows[4].reason, /Переводы/);
  assert.equal(p.counts.error, 5);
  assert.equal(I.plan(records(), p, newId).put.length, 1);
});

test('duplicates: existing rows are skipped, legitimate repeats inside the file are kept', () => {
  const recs = apply(records(), L.createTransaction(records(), { id: 'e1', type: 'expense', accountId: 'a1', amountMinor: 500, date: '2026-11-01', title: 'Кофе' }));
  const csv = 'Дата;Сумма;Тип;Счёт;Название\n2026-11-01;5;Расход;Карта;Кофе\n2026-11-01;5;Расход;Карта;кофе\n2026-11-01;5;Расход;Карта;Кофе';
  const p = I.preview(csv, recs, opts);
  assert.deepEqual(p.rows.map((r) => r.status), ['duplicate', 'new', 'new']);
  const none = I.preview(csv, records(), opts);
  assert.equal(none.counts.new, 3);
});

test('unknown category is a warning, formula guard is undone, default account works', () => {
  const csv = "Дата;Сумма;Название;Категория\n2026-11-01;5;'=SUM(1);Космос\n2026-11-02;-7;Хлеб;Продукты";
  assert.match(I.preview(csv, records(), opts).fatal, /Счёт/);
  const p = I.preview(csv, records(), { accounts: ACCOUNTS, defaultAccountId: 'a2' });
  assert.equal(p.rows[0].input.title, '=SUM(1)');
  assert.equal(p.rows[0].input.categoryId, '');
  assert.equal(p.rows[0].warnings.length, 1);
  assert.equal(p.counts.warnings, 1);
  assert.equal(p.rows[1].input.categoryId, 'exp-groceries');
  assert.equal(p.rows[1].input.type, 'expense');
});

test('fatal problems stop the import before any row is read', () => {
  assert.match(I.preview('', records(), opts).fatal, /пустой/);
  assert.match(I.preview('Дата;Сумма', records(), opts).fatal, /нет строк/);
  assert.match(I.preview('Название;Счёт\nx;y', records(), opts).fatal, /колонки/);
});

test('chunking keeps single writes small', () => {
  const planned = { put: Array.from({ length: 7 }, (_, i) => ({ id: 'r' + i })), remove: [] };
  assert.deepEqual(I.chunk(planned, 3).map((c) => c.put.length), [3, 3, 1]);
});
