/* HVF finance money: exact integer arithmetic. Amounts are integers in minor
 * units (cents); rates are decimal strings. No floating point touches money. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HVFMoney = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CURRENCIES = Object.freeze({
    BYN: { code: 'BYN', name: 'Белорусский рубль', decimals: 2 },
    USD: { code: 'USD', name: 'Доллар США', decimals: 2 },
    EUR: { code: 'EUR', name: 'Евро', decimals: 2 },
    RUB: { code: 'RUB', name: 'Российский рубль', decimals: 2 },
    PLN: { code: 'PLN', name: 'Польский злотый', decimals: 2 }
  });
  var MAX_MINOR = 9007199254740991; // Number.MAX_SAFE_INTEGER
  var RATE_SCALE = 100000000n;      // rates keep 8 decimal places

  function isCurrency(code) { return Object.prototype.hasOwnProperty.call(CURRENCIES, code); }

  function isMinor(value) {
    return typeof value === 'number' && Number.isSafeInteger(value);
  }

  /** "12,5" / "1 234.56" -> 1250 / 123456. Returns null when the text is not a
   * valid non-negative amount. More than 2 decimals round half up. */
  function parseAmount(value) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value < 0) return null;
      value = String(value);
    }
    if (typeof value !== 'string') return null;
    var text = value.trim().replace(/[\s\u00a0]/g, '').replace(',', '.');
    var m = /^(\d+)(?:\.(\d*))?$/.exec(text);
    if (!m) return null;
    var frac = (m[2] || '');
    var cents = BigInt(m[1]) * 100n + BigInt((frac + '00').slice(0, 2));
    if (frac.length > 2 && frac.charAt(2) >= '5') cents += 1n;
    return cents > BigInt(MAX_MINOR) ? null : Number(cents);
  }

  function formatPlain(minor, withSign) {
    var negative = minor < 0;
    var abs = BigInt(Math.abs(minor));
    var whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
    var frac = String(abs % 100n).padStart(2, '0');
    return (negative ? '\u2212' : (withSign ? '+' : '')) + whole + ',' + frac;
  }

  /** 123456,'BYN' -> "1 234,56 BYN" */
  function format(minor, currency, options) {
    options = options || {};
    if (!isMinor(minor)) return '\u2014';
    return formatPlain(minor, options.sign) + '\u00a0' + (currency || '');
  }

  function add(a, b) {
    var sum = a + b;
    if (!isMinor(sum)) throw new RangeError('Сумма вне допустимого диапазона.');
    return sum;
  }
  function sum(list) { return list.reduce(add, 0); }

  /** Splits a total into integer parts by weights; the remainder goes to the
   * first parts so the parts always add up to the total. */
  function allocate(total, weights) {
    var weightSum = weights.reduce(function (s, w) { return s + w; }, 0);
    if (!weights.length || weightSum <= 0) return [];
    var parts = weights.map(function (w) { return Math.floor(total * w / weightSum); });
    var left = total - parts.reduce(function (s, p) { return s + p; }, 0);
    for (var i = 0; left > 0; i = (i + 1) % parts.length, left -= 1) parts[i] += 1;
    return parts;
  }

  /** Percentage in basis points (1% = 100) with round-half-up. */
  function percentOf(minor, basisPoints) {
    var n = BigInt(minor) * BigInt(basisPoints);
    var q = n / 10000n, r = n % 10000n;
    return Number(r * 2n >= 10000n ? q + 1n : q);
  }

  /** Share in percent (one decimal) for display only. */
  function share(part, whole) {
    if (!whole) return 0;
    return Math.round(Number(BigInt(part) * 1000n / BigInt(whole))) / 10;
  }

  /** Share in percent rounded to the NEAREST tenth (half away from zero). For distributions and changes, where parts must add up
   *  to ~100%. Progress bars keep using share(), which truncates so a goal or limit is never shown as reached early. */
  function shareRounded(part, whole) {
    if (!whole) return 0;
    var p = BigInt(part), w = BigInt(whole), neg = (p < 0n) !== (w < 0n);
    if (p < 0n) p = -p;
    if (w < 0n) w = -w;
    var tenths = Number((p * 2000n + w) / (2n * w));
    return (neg ? -tenths : tenths) / 10;
  }

  function parseRate(text) {
    if (typeof text === 'number') text = String(text);
    var m = /^(\d+)(?:\.(\d+))?$/.exec(String(text || '').trim().replace(',', '.'));
    if (!m) return null;
    var scaled = BigInt(m[1]) * RATE_SCALE + BigInt(((m[2] || '') + '00000000').slice(0, 8));
    return scaled > 0n ? scaled : null;
  }

  /** rates = { base: 'BYN', date: 'YYYY-MM-DD', values: { USD: '3.2145', ... } }
   * where values[c] is how many base units one unit of c costs.
   * Returns the converted minor amount, or null when a rate is missing. */
  function convert(minor, from, to, rates) {
    if (!isMinor(minor)) return null;
    if (from === to) return minor;
    if (!rates || !isCurrency(from) || !isCurrency(to)) return null;
    function scaledRate(code) {
      if (code === rates.base) return RATE_SCALE;
      return rates.values ? parseRate(rates.values[code]) : null;
    }
    var rf = scaledRate(from), rt = scaledRate(to);
    if (rf === null || rt === null) return null;
    var negative = minor < 0;
    var n = BigInt(Math.abs(minor)) * rf;
    var q = n / rt, r = n % rt;
    if (r * 2n >= rt) q += 1n;
    var result = Number(q);
    return negative ? -result : result;
  }

  return Object.freeze({
    CURRENCIES: CURRENCIES, MAX_MINOR: MAX_MINOR,
    isCurrency: isCurrency, isMinor: isMinor, parseAmount: parseAmount,
    format: format, formatPlain: formatPlain, add: add, sum: sum,
    allocate: allocate, percentOf: percentOf, share: share, shareRounded: shareRounded,
    parseRate: parseRate, convert: convert
  });
}));
