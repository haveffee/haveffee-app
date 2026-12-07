const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../finance-money.js');

test('parseAmount: exact decimals, commas, spaces, rounding', () => {
  assert.equal(M.parseAmount('12,5'), 1250);
  assert.equal(M.parseAmount('1 234.56'), 123456);
  assert.equal(M.parseAmount('0.1') + M.parseAmount('0.2'), M.parseAmount('0.3'));
  assert.equal(M.parseAmount('10.005'), 1001);
  assert.equal(M.parseAmount('10.004'), 1000);
  assert.equal(M.parseAmount(19.99), 1999);
  assert.equal(M.parseAmount('-5'), null);
  assert.equal(M.parseAmount('abc'), null);
  assert.equal(M.parseAmount(''), null);
  assert.equal(M.parseAmount('99999999999999999'), null);
});

test('format: grouping, sign, minus', () => {
  assert.equal(M.format(123456, 'BYN'), '1\u00a0234,56\u00a0BYN');
  assert.equal(M.format(-5, 'USD'), '\u22120,05\u00a0USD');
  assert.equal(M.format(100, 'EUR', { sign: true }), '+1,00\u00a0EUR');
  assert.equal(M.format(1.5, 'EUR'), '\u2014');
});

test('add/sum guard against unsafe results', () => {
  assert.equal(M.sum([10, 20, -5]), 25);
  assert.throws(() => M.add(M.MAX_MINOR, 1), RangeError);
});

test('allocate keeps the total', () => {
  const parts = M.allocate(100, [1, 1, 1]);
  assert.deepEqual(parts, [34, 33, 33]);
  assert.equal(M.sum(M.allocate(1001, [3, 2, 5])), 1001);
  assert.deepEqual(M.allocate(100, []), []);
});

test('percentOf and share', () => {
  assert.equal(M.percentOf(20000, 7500), 15000);
  assert.equal(M.percentOf(1, 5000), 1);
  assert.equal(M.share(15000, 20000), 75);
  assert.equal(M.share(1, 0), 0);
  assert.equal(M.shareRounded(13600, 1500), 906.7, '906.666...% rounds to the nearest tenth');
  assert.equal(M.share(13600, 1500), 906.6, 'share() keeps truncating: progress is never overstated');
  assert.equal(M.shareRounded(-1, 3), -33.3);
  assert.equal(M.shareRounded(1, 0), 0);
  assert.equal(M.shareRounded(15100, 16600) + M.shareRounded(1500, 16600) + M.shareRounded(0, 16600), 100, 'rounded shares of 151 and 15 out of 166 add up to 100');
});

test('convert via base currency with rounding and missing rates', () => {
  const rates = { base: 'BYN', date: '2026-11-12', values: { USD: '3.2', EUR: '3.5', RUB: '0.04', PLN: '0.8' } };
  assert.equal(M.convert(10000, 'USD', 'BYN', rates), 32000);
  assert.equal(M.convert(32000, 'BYN', 'USD', rates), 10000);
  assert.equal(M.convert(10000, 'USD', 'EUR', rates), 9143);
  assert.equal(M.convert(-10000, 'USD', 'BYN', rates), -32000);
  assert.equal(M.convert(500, 'BYN', 'BYN', rates), 500);
  assert.equal(M.convert(500, 'USD', 'BYN', { base: 'BYN', values: {} }), null);
  assert.equal(M.convert(500, 'XXX', 'BYN', rates), null);
});
