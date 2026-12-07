const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../finance-charts.js');

const count = (s, re) => (s.match(re) || []).length;

test('compact axis labels', () => {
  assert.equal(C.compact(0), '0');
  assert.equal(C.compact(50), '0,5');
  assert.equal(C.compact(12500), '125');
  assert.equal(C.compact(150000), '1,5\u00a0тыс.');
  assert.equal(C.compact(123456789), '1,2\u00a0млн');
  assert.equal(C.compact(-150000), '\u22121,5\u00a0тыс.');
});

test('niceScale uses 1/2/5 steps and always covers the data', () => {
  const s = C.niceScale(0, 123400);
  assert.equal(s.min, 0);
  assert.ok(s.max >= 123400);
  assert.ok([1, 2, 5].includes(Number(String(s.step)[0])) || s.step === 1);
  assert.deepEqual(C.niceScale(0, 0).ticks.length > 1, true);
  const neg = C.niceScale(-30000, 50000);
  assert.ok(neg.min <= -30000 && neg.max >= 50000);
  assert.ok(neg.ticks.includes(0));
});

test('bars: one rect per value, tooltip per label, escaped text', () => {
  const svg = C.bars({ labels: ['1', '2', '<3>'], series: [{ name: 'Доходы', cls: 'fch-income', values: [100, 0, 300] }, { name: 'Расходы', cls: 'fch-expense', values: [50, 80, 0] }] });
  assert.equal(count(svg, /class="fch-bar /g), 6);
  assert.equal(count(svg, /<title>/g), 3);
  assert.ok(svg.includes('&lt;3&gt;'));
  assert.ok(!svg.includes('<3>'));
  assert.match(svg, /role="img"/);
  assert.match(svg, /tabindex="0"/);
});

test('bars: zero values draw nothing tall and never produce NaN', () => {
  const svg = C.bars({ labels: ['a', 'b'], series: [{ name: 'x', cls: 'c', values: [0, 0] }] });
  assert.ok(!/NaN|Infinity/.test(svg));
});

test('lines: polyline, dots for short series, area, negative values and zero line', () => {
  const svg = C.lines({ labels: ['a', 'b', 'c'], area: true, series: [{ name: 'Баланс', cls: 'fch-balance', values: [-5000, 0, 20000] }] });
  assert.equal(count(svg, /<polyline/g), 1);
  assert.equal(count(svg, /<circle/g), 3);
  assert.equal(count(svg, /<polygon/g), 1);
  assert.match(svg, /fch-zero/);
  assert.ok(!/NaN|Infinity/.test(svg));
});

test('lines: long series has no per-point dots; single point works', () => {
  const labels = Array.from({ length: 90 }, (_, i) => String(i)), values = labels.map((_, i) => i * 100);
  const svg = C.lines({ labels, series: [{ name: 's', cls: 'c', values }] });
  assert.equal(count(svg, /<circle/g), 0);
  assert.equal(count(svg, /class="fch-hit"/g), 90);
  const one = C.lines({ labels: ['x'], series: [{ name: 's', cls: 'c', values: [500] }] });
  assert.ok(!/NaN|Infinity/.test(one));
  assert.equal(count(one, /class="fch-hit"/g), 1);
});

test('axis labels are thinned so they do not overlap', () => {
  const labels = Array.from({ length: 120 }, (_, i) => 'd' + i);
  const svg = C.bars({ labels, series: [{ name: 's', cls: 'c', values: labels.map(() => 1) }] });
  assert.ok(count(svg, /class="fch-xlabel"/g) <= 10);
});

test('donut: slices sum to 100 and skip empty parts; empty input gives nothing', () => {
  const svg = C.donut({ parts: [{ label: 'A', value: 300 }, { label: 'B', value: 100 }, { label: 'C', value: 0 }], describe: (p, pct) => p.label + ' ' + pct + '%' });
  assert.equal(count(svg, /class="fch-slice /g), 2);
  assert.match(svg, /A 75%/);
  assert.match(svg, /B 25%/);
  assert.equal(C.donut({ parts: [] }), '');
  assert.equal(C.donut({ parts: [{ label: 'x', value: 0 }] }), '');
  assert.equal(C.bars({ labels: [], series: [] }), '');
  assert.equal(C.lines({ labels: [], series: [] }), '');
});
