/**
 * charts.js
 * Small, dependency-free SVG chart builders:
 *   - gantt()      the schedule as a timing diagram
 *   - barPanel()   one horizontal bar chart (used as small multiples)
 *   - lineChart()  metric-vs-quantum lines, with a hover crosshair
 * Colours come from CSS custom properties (see css/style.css), so light
 * and dark themes switch without redrawing logic changes.
 */
(function (root) {
  'use strict';

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Colour slot for the process at input position idx (8 categorical slots). */
  function processFill(idx) {
    return `var(--series-${(idx % 8) + 1})`;
  }
  function processInk(idx) {
    return `var(--on-series-${(idx % 8) + 1})`;
  }

  /** "Nice" axis ticks from 0 to at least max. */
  function niceTicks(max, count) {
    if (max <= 0) return [0, 1];
    const raw = max / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const ticks = [];
    for (let v = 0; v < max + step * 0.999; v += step) ticks.push(+v.toFixed(6));
    return ticks;
  }

  /* ---------------------------------------------------------------
   * Gantt chart
   * ------------------------------------------------------------- */
  function gantt(sim, opts) {
    const o = Object.assign({ unit: 28, barH: 40, cursor: null, compact: false }, opts || {});
    const end = sim.ticks.length;
    const width = Math.max(end * o.unit, 40);
    const axisH = 22;
    const top = 2;
    const height = top + o.barH + axisH;
    const parts = [];

    for (const seg of sim.gantt) {
      const x = seg.start * o.unit + 1;
      const w = (seg.end - seg.start) * o.unit - 2; // 2px gap between neighbours
      let tip;
      if (seg.kind === 'run') {
        tip = `${seg.label} runs ${seg.start}–${seg.end}${seg.level !== undefined ? ` in Q${seg.level}` : ''}`;
        parts.push(`<rect class="g-block" x="${x}" y="${top}" width="${w}" height="${o.barH}" rx="3" fill="${processFill(seg.idx)}" data-tip="${esc(tip)}"/>`);
        if (seg.idx >= 8) parts.push(`<rect x="${x}" y="${top}" width="${w}" height="${o.barH}" rx="3" fill="url(#stripes)" pointer-events="none"/>`);
        const label = seg.label;
        if (w >= label.length * 7.2 + 6) {
          parts.push(`<text x="${x + w / 2}" y="${top + o.barH / 2 + (seg.level !== undefined && !o.compact ? -3 : 4)}" text-anchor="middle" class="g-label" fill="${processInk(seg.idx)}" pointer-events="none">${esc(label)}</text>`);
          if (seg.level !== undefined && !o.compact) {
            parts.push(`<text x="${x + w / 2}" y="${top + o.barH / 2 + 12}" text-anchor="middle" class="g-sub" fill="${processInk(seg.idx)}" pointer-events="none">Q${seg.level}</text>`);
          }
        }
      } else if (seg.kind === 'idle') {
        tip = `CPU idle ${seg.start}–${seg.end}`;
        parts.push(`<rect class="g-block" x="${x}" y="${top}" width="${w}" height="${o.barH}" rx="3" fill="url(#idleHatch)" stroke="var(--rule)" data-tip="${esc(tip)}"/>`);
        if (w >= 34) parts.push(`<text x="${x + w / 2}" y="${top + o.barH / 2 + 4}" text-anchor="middle" class="g-label muted" pointer-events="none">idle</text>`);
      } else {
        tip = `Context switch to ${seg.to}, ${seg.start}–${seg.end}`;
        parts.push(`<rect class="g-block" x="${x}" y="${top}" width="${w}" height="${o.barH}" rx="3" fill="var(--cs-fill)" data-tip="${esc(tip)}"/>`);
        if (w >= 24) parts.push(`<text x="${x + w / 2}" y="${top + o.barH / 2 + 4}" text-anchor="middle" class="g-label" fill="var(--cs-ink)" pointer-events="none">CS</text>`);
      }
    }

    // Time axis: label every segment boundary that has room.
    const bounds = [...new Set(sim.gantt.flatMap((g) => [g.start, g.end]))].sort((a, b) => a - b);
    let lastX = -Infinity;
    let lastLabelAt = -1;
    const axisY = top + o.barH;
    bounds.forEach((tm, i) => {
      const x = tm * o.unit;
      const label = String(tm);
      const room = label.length * 7 + 8;
      const isLast = i === bounds.length - 1;
      parts.push(`<line x1="${x}" x2="${x}" y1="${axisY}" y2="${axisY + 5}" class="axis-tick"/>`);
      if (x - lastX >= room || isLast) {
        // Always show the final time; if it would collide, drop the previous label instead.
        if (isLast && x - lastX < room && lastLabelAt > 0) parts[lastLabelAt] = '';
        const anchor = i === 0 ? 'start' : isLast ? 'end' : 'middle';
        parts.push(`<text x="${x}" y="${axisY + 17}" text-anchor="${anchor}" class="axis-label">${label}</text>`);
        lastLabelAt = parts.length - 1;
        lastX = x;
      }
    });

    const cursor = o.cursor !== null
      ? `<line class="g-cursor" x1="${o.cursor * o.unit}" x2="${o.cursor * o.unit}" y1="0" y2="${top + o.barH + 4}"/>`
      : '';

    return `<svg class="gantt" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Gantt chart, ${end} time units">${parts.join('')}${cursor}</svg>`;
  }

  /* ---------------------------------------------------------------
   * Horizontal bar panel (one metric, all algorithms)
   * ------------------------------------------------------------- */
  function barPanel(spec) {
    const { rows, max, width } = spec;
    const labelW = 112;
    const valueW = 44;
    const rowH = 26;
    const barH = 14;
    const plotW = Math.max(60, width - labelW - valueW);
    const height = rows.length * rowH + 4;
    const scale = (v) => (max > 0 ? (v / max) * plotW : 0);
    const parts = [];

    rows.forEach((r, i) => {
      const y = i * rowH + 4;
      const w = Math.max(r.value > 0 ? 4 : 0, scale(r.value));
      const cls = r.highlight ? 'bar bar-hi' : r.muted ? 'bar bar-muted' : 'bar';
      parts.push(`<text x="${labelW - 8}" y="${y + barH / 2 + 4}" text-anchor="end" class="bar-label${r.highlight ? ' strong' : ''}">${esc(r.label)}</text>`);
      // Hit target is the full row, larger than the mark.
      parts.push(`<rect x="0" y="${y - 6}" width="${width}" height="${rowH}" fill="transparent" data-tip="${esc(r.tip)}"/>`);
      parts.push(`<path class="${cls}" d="${roundedRight(labelW, y, w, barH, 4)}" pointer-events="none"/>`);
      parts.push(`<text x="${labelW + w + 6}" y="${y + barH / 2 + 4}" class="bar-value" pointer-events="none">${esc(r.display)}</text>`);
    });
    parts.push(`<line x1="${labelW}" x2="${labelW}" y1="0" y2="${height}" class="axis-base"/>`);

    return `<svg class="bars" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(spec.title)}">${parts.join('')}</svg>`;
  }

  /** A bar anchored flat on the left (baseline) with rounded data end. */
  function roundedRight(x, y, w, h, r) {
    if (w <= 0) return '';
    const rr = Math.min(r, w, h / 2);
    return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
  }

  /* ---------------------------------------------------------------
   * Line chart (x = time quantum)
   * ------------------------------------------------------------- */
  function lineChart(spec) {
    const { xs, series, width, height, markers } = spec;
    const m = { l: 40, r: 88, t: 12, b: 34 };
    const pw = width - m.l - m.r;
    const ph = height - m.t - m.b;
    const yMax = Math.max(1, ...series.flatMap((s) => s.values));
    const yTicks = niceTicks(yMax, 4);
    const yTop = yTicks[yTicks.length - 1];
    const xMin = xs[0];
    const xMax = xs[xs.length - 1];
    const sx = (x) => m.l + (xMax === xMin ? pw / 2 : ((x - xMin) / (xMax - xMin)) * pw);
    const sy = (y) => m.t + ph - (y / yTop) * ph;
    const parts = [];

    yTicks.forEach((v) => {
      parts.push(`<line x1="${m.l}" x2="${m.l + pw}" y1="${sy(v)}" y2="${sy(v)}" class="grid"/>`);
      parts.push(`<text x="${m.l - 6}" y="${sy(v) + 4}" text-anchor="end" class="axis-label">${v}</text>`);
    });
    const xStep = Math.max(1, Math.ceil(xs.length / 10));
    xs.forEach((x, i) => {
      if (i % xStep === 0 || i === xs.length - 1) {
        parts.push(`<text x="${sx(x)}" y="${m.t + ph + 16}" text-anchor="middle" class="axis-label">${x}</text>`);
      }
    });
    parts.push(`<text x="${m.l + pw / 2}" y="${height - 2}" text-anchor="middle" class="axis-title">${esc(spec.xLabel)}</text>`);
    parts.push(`<line x1="${m.l}" x2="${m.l + pw}" y1="${sy(0)}" y2="${sy(0)}" class="axis-base"/>`);

    for (const mk of markers || []) {
      parts.push(`<line x1="${sx(mk.x)}" x2="${sx(mk.x)}" y1="${m.t}" y2="${m.t + ph}" class="marker ${mk.cls}"/>`);
    }

    // Direct labels at line ends, nudged apart so they never overlap.
    const ends = series.map((s) => ({ s, y: sy(s.values[s.values.length - 1]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;

    series.forEach((s) => {
      const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${sx(xs[i]).toFixed(1)},${sy(v).toFixed(1)}`).join('');
      parts.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
      if (xs.length === 1) parts.push(`<circle cx="${sx(xs[0])}" cy="${sy(s.values[0])}" r="4" fill="${s.color}"/>`);
    });
    if (series.length > 1) {
      ends.forEach(({ s, y }) => {
        parts.push(`<text x="${m.l + pw + 6}" y="${y + 4}" class="line-label">${esc(s.short || s.name)}</text>`);
      });
    }

    // Hover layer (handled by bindLineHover).
    parts.push(`<g class="hover-layer" visibility="hidden"><line class="crosshair" y1="${m.t}" y2="${m.t + ph}"/>${series.map((s) => `<circle r="4.5" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join('')}</g>`);
    parts.push(`<rect class="hover-overlay" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/>`);

    const svg = `<svg class="line-chart" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(spec.title)}">${parts.join('')}</svg>`;
    return { svg, geometry: { xs, sx, sy, series } };
  }

  /** Crosshair + tooltip for a line chart rendered into `container`. */
  function bindLineHover(container, geometry, tooltip, formatTip) {
    const svg = container.querySelector('svg');
    const overlay = svg.querySelector('.hover-overlay');
    const layer = svg.querySelector('.hover-layer');
    const line = layer.querySelector('line');
    const dots = layer.querySelectorAll('circle');

    const move = (evt) => {
      const pt = svg.createSVGPoint();
      pt.x = evt.clientX;
      pt.y = evt.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      let best = 0;
      geometry.xs.forEach((x, i) => {
        if (Math.abs(geometry.sx(x) - p.x) < Math.abs(geometry.sx(geometry.xs[best]) - p.x)) best = i;
      });
      const X = geometry.sx(geometry.xs[best]);
      line.setAttribute('x1', X);
      line.setAttribute('x2', X);
      geometry.series.forEach((s, i) => {
        dots[i].setAttribute('cx', X);
        dots[i].setAttribute('cy', geometry.sy(s.values[best]));
      });
      layer.setAttribute('visibility', 'visible');
      tooltip.show(formatTip(best), evt.clientX, evt.clientY);
    };
    const leave = () => {
      layer.setAttribute('visibility', 'hidden');
      tooltip.hide();
    };
    overlay.addEventListener('pointermove', move);
    overlay.addEventListener('pointerleave', leave);
  }

  root.CSA = Object.assign(root.CSA || {}, {
    charts: { gantt, barPanel, lineChart, bindLineHover, processFill, processInk, esc },
  });
})(window);
