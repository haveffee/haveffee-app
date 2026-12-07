/* HVF finance charts: dependency-free SVG strings (no CDN, works offline).
 * Pure functions: data in, markup out. Colors come from CSS classes so light and
 * dark themes need no code changes. Every data point has a native tooltip
 * (<title>) and a keyboard-focusable hit area, so charts are not mouse-only.
 * Values are integer minor units; they are only scaled for drawing. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HVFCharts = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var W = 640, PAD = { l: 52, r: 12, t: 12, b: 28 };

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function r1(n) { return Math.round(n * 10) / 10; }
  function r2(n) { return Math.round(n * 100) / 100; }

  /** Compact money label for axes: 1 200 -> "1,2 тыс.", 3 400 000 -> "3,4 млн". */
  function compact(minor) {
    var v = Math.abs(minor) / 100, sign = minor < 0 ? '\u2212' : '';
    function num(x) { return String(r1(x)).replace('.', ','); }
    if (v >= 1e6) return sign + num(v / 1e6) + '\u00a0млн';
    if (v >= 1e4) return sign + num(v / 1e3) + '\u00a0тыс.';
    if (v >= 1e3) return sign + num(v / 1e3) + '\u00a0тыс.';
    return sign + (Number.isInteger(v) ? String(v) : num(v));
  }

  /** Axis range with 1/2/5 x 10^k steps (in minor units, at least 1 cent). */
  function niceScale(min, max, ticks) {
    ticks = ticks || 4;
    if (max < 0) max = 0;
    if (min > 0) min = 0;
    if (max === min) max = min + 100;
    var span = max - min, raw = span / ticks, pow = Math.pow(10, Math.floor(Math.log10(raw))), step = pow;
    [1, 2, 5, 10].some(function (m) { step = m * pow; return step >= raw; });
    step = Math.max(1, Math.round(step));
    var lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, list = [];
    for (var v = lo; v <= hi + 1e-9 && list.length < 12; v += step) list.push(Math.round(v));
    return { min: lo, max: hi, step: step, ticks: list };
  }

  function frame(height, scale, innerH, y, format) {
    var out = '';
    scale.ticks.forEach(function (t) {
      out += '<line class="fch-grid' + (t === 0 ? ' fch-zero' : '') + '" x1="' + PAD.l + '" x2="' + (W - PAD.r) + '" y1="' + r1(y(t)) + '" y2="' + r1(y(t)) + '"/>' +
        '<text class="fch-ylabel" x="' + (PAD.l - 8) + '" y="' + r1(y(t) + 4) + '">' + esc(format(t)) + '</text>';
    });
    return out;
  }

  function wrap(height, label, body) {
    return '<svg class="fch" viewBox="0 0 ' + W + ' ' + height + '" role="img" aria-label="' + esc(label) + '" preserveAspectRatio="xMidYMid meet">' + body + '</svg>';
  }

  function tooltip(labels, i, series, format) {
    return labels[i] + ': ' + series.map(function (s) { return s.name + ' ' + format(s.values[i]); }).join(', ');
  }

  function geometry(height) { return { innerW: W - PAD.l - PAD.r, innerH: height - PAD.t - PAD.b }; }

  function xAxisText(labels, g, x, height) {
    var out = '', n = labels.length, maxLabels = Math.max(2, Math.floor(g.innerW / 64)), every = Math.max(1, Math.ceil(n / maxLabels));
    for (var i = 0; i < n; i += every) out += '<text class="fch-xlabel" x="' + r1(x(i)) + '" y="' + (height - 8) + '">' + esc(labels[i]) + '</text>';
    return out;
  }

  /** Grouped bars. series: [{name, cls, values:[minor,...]}]. */
  function bars(o) {
    var labels = o.labels || [], series = o.series || [], height = o.height || 240, g = geometry(height), fmt = o.format || compact;
    if (!labels.length || !series.length) return '';
    var max = 0;
    series.forEach(function (s) { s.values.forEach(function (v) { if (v > max) max = v; }); });
    var scale = niceScale(0, max), y = function (v) { return PAD.t + g.innerH - (v - scale.min) / (scale.max - scale.min) * g.innerH; };
    var slot = g.innerW / labels.length, groupW = Math.min(slot * 0.78, 56 * series.length), barW = Math.max(1.5, groupW / series.length - 1.5);
    var cx = function (i) { return PAD.l + slot * i + slot / 2; };
    var body = frame(height, scale, g.innerH, y, compact);
    labels.forEach(function (_, i) {
      series.forEach(function (s, k) {
        var v = s.values[i] || 0, x0 = cx(i) - groupW / 2 + k * (groupW / series.length), top = y(v), h = Math.max(v > 0 ? 1 : 0, y(0) - top);
        body += '<rect class="fch-bar ' + esc(s.cls) + '" x="' + r1(x0) + '" y="' + r1(y(0) - h) + '" width="' + r1(barW) + '" height="' + r1(h) + '" rx="2"/>';
      });
      body += '<g class="fch-hit" tabindex="0" aria-label="' + esc(tooltip(labels, i, series, fmt)) + '"><rect x="' + r1(PAD.l + slot * i) + '" y="' + PAD.t + '" width="' + r1(slot) + '" height="' + g.innerH + '"/><title>' + esc(tooltip(labels, i, series, fmt)) + '</title></g>';
    });
    return wrap(height, o.label || 'Столбчатая диаграмма', body + xAxisText(labels, g, cx, height));
  }

  /** Lines (optionally with area under the first series). Negative values are allowed. */
  function lines(o) {
    var labels = o.labels || [], series = o.series || [], height = o.height || 240, g = geometry(height), fmt = o.format || compact;
    if (!labels.length || !series.length) return '';
    var min = 0, max = 0;
    series.forEach(function (s) { s.values.forEach(function (v) { if (v > max) max = v; if (v < min) min = v; }); });
    var scale = niceScale(min, max), y = function (v) { return PAD.t + g.innerH - (v - scale.min) / (scale.max - scale.min) * g.innerH; };
    var n = labels.length, x = function (i) { return n === 1 ? PAD.l + g.innerW / 2 : PAD.l + g.innerW * i / (n - 1); };
    var body = frame(height, scale, g.innerH, y, compact);
    series.forEach(function (s, k) {
      var pts = s.values.map(function (v, i) { return r1(x(i)) + ',' + r1(y(v)); });
      if (k === 0 && o.area && n > 1) body += '<polygon class="fch-area ' + esc(s.cls) + '" points="' + r1(x(0)) + ',' + r1(y(0)) + ' ' + pts.join(' ') + ' ' + r1(x(n - 1)) + ',' + r1(y(0)) + '"/>';
      body += '<polyline class="fch-line ' + esc(s.cls) + '" fill="none" points="' + pts.join(' ') + '"/>';
      if (n <= 62) s.values.forEach(function (v, i) { body += '<circle class="fch-dot ' + esc(s.cls) + '" cx="' + r1(x(i)) + '" cy="' + r1(y(v)) + '" r="3"/>'; });
    });
    var slot = n === 1 ? g.innerW : g.innerW / (n - 1);
    labels.forEach(function (_, i) {
      var left = Math.max(PAD.l, x(i) - slot / 2), w = Math.min(slot, PAD.l + g.innerW - left);
      body += '<g class="fch-hit" tabindex="0" aria-label="' + esc(tooltip(labels, i, series, fmt)) + '"><line class="fch-guide" x1="' + r1(x(i)) + '" x2="' + r1(x(i)) + '" y1="' + PAD.t + '" y2="' + (PAD.t + g.innerH) + '"/><rect x="' + r1(left) + '" y="' + PAD.t + '" width="' + r1(w) + '" height="' + g.innerH + '"/><title>' + esc(tooltip(labels, i, series, fmt)) + '</title></g>';
    });
    return wrap(height, o.label || 'Линейный график', body + xAxisText(labels, g, x, height));
  }

  /** Donut. parts: [{label, value}] (value > 0). The tooltip text comes from o.describe(part, percent). */
  function donut(o) {
    var parts = (o.parts || []).filter(function (p) { return p.value > 0; }), total = parts.reduce(function (s, p) { return s + p.value; }, 0);
    if (!total) return '';
    var offset = 0, body = '<circle class="fch-donut-bg" cx="21" cy="21" r="15.915" fill="none" stroke-width="6"/>';
    parts.forEach(function (p, i) {
      var pct = p.value / total * 100, text = o.describe ? o.describe(p, Math.round(pct * 10) / 10) : p.label + ': ' + r1(pct) + '%';
      body += '<circle class="fch-slice fch-c' + (i % 8) + '" cx="21" cy="21" r="15.915" fill="none" stroke-width="6" stroke-dasharray="' + r2(pct) + ' ' + r2(100 - pct) + '" stroke-dashoffset="' + r2(25 - offset) + '" tabindex="0" aria-label="' + esc(text) + '"><title>' + esc(text) + '</title></circle>';
      offset += pct;
    });
    return '<svg class="fch fch-donut" viewBox="0 0 42 42" role="img" aria-label="' + esc(o.label || 'Круговая диаграмма') + '">' + body + '</svg>';
  }

  return Object.freeze({ esc: esc, compact: compact, niceScale: niceScale, bars: bars, lines: lines, donut: donut });
}));
