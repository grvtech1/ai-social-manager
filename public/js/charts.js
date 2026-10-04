// Tiny SVG charts: single-series horizontal bars and a line with crosshair tooltip.
// Colours come from CSS tokens (.bar, .line …) so light/dark themes both work.
import { esc } from './lib.js';

function roundedBar(x, y, w, h, r = 4) {
  const rr = Math.min(r, w, h / 2);
  if (w <= 0) return '';
  return `M${x},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h - rr} Q${x + w},${y + h} ${x + w - rr},${y + h} H${x} Z`;
}

function attachTip(container, svg, onMove) {
  const tip = document.createElement('div');
  tip.className = 'tip';
  container.appendChild(tip);
  svg.addEventListener('mousemove', (e) => {
    const r = onMove(e);
    if (!r) {
      tip.style.display = 'none';
      return;
    }
    tip.textContent = r.text;
    tip.style.display = 'block';
    tip.style.left = `${r.x}px`;
    tip.style.top = `${r.y}px`;
  });
  svg.addEventListener('mouseleave', () => {
    tip.style.display = 'none';
    onMove(null);
  });
}

/** rows: [{label, value, note}] — one measure, one hue. */
export function barChart(container, rows, { format = (v) => v.toFixed(1), max = null } = {}) {
  const width = 640;
  const labelW = 210;
  const valueW = 64;
  const rowH = 34;
  const barH = 20;
  const height = rows.length * rowH + 24;
  const top = Math.max(max ?? 0, ...rows.map((r) => r.value), 1);
  const plotW = width - labelW - valueW;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * top);
  const parts = [`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Bar chart">`];
  for (const t of ticks) {
    const x = labelW + (t / top) * plotW;
    parts.push(`<line class="gridline" x1="${x}" x2="${x}" y1="0" y2="${height - 20}"/><text class="axis-text" x="${x}" y="${height - 6}" text-anchor="middle">${esc(format(t))}</text>`);
  }
  rows.forEach((r, i) => {
    const y = i * rowH + (rowH - barH) / 2;
    const w = (r.value / top) * plotW;
    parts.push(`<text class="label-text" x="${labelW - 10}" y="${y + barH / 2 + 4}" text-anchor="end">${esc(r.label.length > 30 ? `${r.label.slice(0, 29)}…` : r.label)}</text>`);
    parts.push(`<path class="bar" d="${roundedBar(labelW, y, Math.max(w, 1), barH)}"/>`);
    parts.push(`<text class="value-text" x="${labelW + w + 6}" y="${y + barH / 2 + 4}">${esc(format(r.value))}</text>`);
    parts.push(`<rect class="hit" data-i="${i}" x="0" y="${i * rowH}" width="${width}" height="${rowH}" fill="transparent"/>`);
  });
  parts.push('</svg>');
  container.classList.add('chart');
  container.innerHTML = parts.join('');
  const svg = container.querySelector('svg');
  attachTip(container, svg, (e) => {
    if (!e) return null;
    const i = e.target?.dataset?.i;
    if (i === undefined) return null;
    const r = rows[Number(i)];
    const box = container.getBoundingClientRect();
    return { text: `${r.label}: ${format(r.value)}${r.note ? ` (${r.note})` : ''}`, x: e.clientX - box.left, y: e.clientY - box.top };
  });
}

/** points: [{x (0..1), y}] — retention curve style line with area wash and crosshair. */
export function lineChart(container, points, { xFormat = (x) => `${Math.round(x * 100)}%`, yFormat = (y) => y.toFixed(2), yMax = null } = {}) {
  const width = 640;
  const height = 240;
  const pad = { l: 44, r: 16, t: 12, b: 26 };
  const ymax = yMax ?? Math.max(1, ...points.map((p) => p.y));
  const sx = (x) => pad.l + x * (width - pad.l - pad.r);
  const sy = (y) => pad.t + (1 - y / ymax) * (height - pad.t - pad.b);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  const area = `${d} L${sx(points.at(-1).x)},${sy(0)} L${sx(points[0].x)},${sy(0)} Z`;
  const parts = [`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Line chart">`];
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    parts.push(`<line class="gridline" x1="${pad.l}" x2="${width - pad.r}" y1="${sy(t * ymax)}" y2="${sy(t * ymax)}"/><text class="axis-text" x="${pad.l - 6}" y="${sy(t * ymax) + 4}" text-anchor="end">${esc(yFormat(t * ymax))}</text>`);
    parts.push(`<text class="axis-text" x="${sx(t)}" y="${height - 6}" text-anchor="middle">${esc(xFormat(t))}</text>`);
  }
  parts.push(`<path class="area" d="${area}"/><path class="line" d="${d}"/>`);
  const last = points.at(-1);
  parts.push(`<circle class="dot" cx="${sx(last.x)}" cy="${sy(last.y)}" r="4"/><line class="crosshair" x1="0" x2="0" y1="${pad.t}" y2="${height - pad.b}" visibility="hidden"/><circle class="dot hover-dot" r="5" visibility="hidden"/>`);
  parts.push('</svg>');
  container.classList.add('chart');
  container.innerHTML = parts.join('');
  const svg = container.querySelector('svg');
  const cross = svg.querySelector('.crosshair');
  const hdot = svg.querySelector('.hover-dot');
  attachTip(container, svg, (e) => {
    if (!e) {
      cross.setAttribute('visibility', 'hidden');
      hdot.setAttribute('visibility', 'hidden');
      return null;
    }
    const box = svg.getBoundingClientRect();
    const fx = ((e.clientX - box.left) / box.width) * width;
    const xr = Math.min(1, Math.max(0, (fx - pad.l) / (width - pad.l - pad.r)));
    const p = points.reduce((a, b) => (Math.abs(b.x - xr) < Math.abs(a.x - xr) ? b : a));
    cross.setAttribute('x1', sx(p.x));
    cross.setAttribute('x2', sx(p.x));
    cross.setAttribute('visibility', 'visible');
    hdot.setAttribute('cx', sx(p.x));
    hdot.setAttribute('cy', sy(p.y));
    hdot.setAttribute('visibility', 'visible');
    return { text: `${xFormat(p.x)} through: ${yFormat(p.y)}`, x: (sx(p.x) / width) * box.width, y: (sy(p.y) / height) * box.height };
  });
}
