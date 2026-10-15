// The drawings of motion cards (motion-cards.js times them): each type is an SVG of the whole frame
// at time t, its items coming in at their own times. Sizes follow the content area (`u` = one unit
// of a 940×1000 design), so a card fits the clip half of a split point as well as the full frame.
import { measure } from './fonts.js';
import { escXml } from './slides.js';
import { ICONS } from '../imageposts/icons.js';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const easeOut = (x) => 1 - (1 - x) ** 3;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeBack = (x) => {
  const c1 = 1.70158;
  return 1 + (c1 + 1) * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};
const prog = (t, t0, d) => clamp((t - t0) / d);
/** A little swell as something lands (1 outside its moment). */
const bump = (t, t0, d = 0.35) => (t0 === null || t < t0 || t > t0 + d ? 1 : 1 + 0.16 * Math.sin((Math.PI * (t - t0)) / d));
const n2 = (v) => Math.round(v * 100) / 100;
const AMBER = '#F59E0B';

/** The size (≤ size, ≥ min) that fits `text` in maxW; `fits` is false when even `min` is too wide. */
export function fitSize(text, maxW, size, min, weight = 800) {
  const w = measure(text, size, weight);
  if (w <= maxW) return { size, fits: true };
  const s = Math.max(min, Math.floor((size * maxW) / w));
  return { size: s, fits: measure(text, s, weight) <= maxW };
}

/** Greedy lines of `text` within maxW at size (at most maxLines; the last one keeps the rest). */
export function wrapWords(text, maxW, size, weight = 800, maxLines = 3) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && measure(next, size, weight) > maxW && lines.length < maxLines - 1) {
      lines.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The background: deep ink, a slowly drifting violet glow and a faint cyan one (never still), a fine grid. */
export function backgroundSvg(W, H, c, t) {
  const x = 50 + 22 * Math.sin(t * 0.23);
  const y = 30 + 14 * Math.cos(t * 0.19);
  const grid = Math.round(48 * (W / 1080));
  return `<defs><radialGradient id="g1" cx="${n2(x)}%" cy="${n2(y)}%" r="62%"><stop offset="0" stop-color="${c.primary}" stop-opacity="0.32"/><stop offset="1" stop-color="${c.primary}" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="g2" cx="${n2(100 - x)}%" cy="${n2(92 - y / 2)}%" r="50%"><stop offset="0" stop-color="${c.accent}" stop-opacity="0.14"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></radialGradient>`
    + `<pattern id="gr" width="${grid}" height="${grid}" patternUnits="userSpaceOnUse"><path d="M ${grid} 0 L 0 0 0 ${grid}" fill="none" stroke="#fff" stroke-opacity="0.035" stroke-width="1"/></pattern></defs>`
    + `<rect width="${W}" height="${H}" fill="${c.background}"/><rect width="${W}" height="${H}" fill="url(#g1)"/><rect width="${W}" height="${H}" fill="url(#g2)"/><rect width="${W}" height="${H}" fill="url(#gr)"/>`;
}

/** The gradients the cards themselves use (the line fill, the agent, glows). */
export function defsSvg(c) {
  return `<defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.primary}"/><stop offset="1" stop-color="${c.accent}"/></linearGradient>`
    + `<linearGradient id="agent" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.primary}"/><stop offset="1" stop-color="${c.accent}"/></linearGradient>`
    + `<radialGradient id="glowA"><stop offset="0" stop-color="${c.accent}" stop-opacity="0.55"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="glowP"><stop offset="0" stop-color="${c.primary}" stop-opacity="0.55"/><stop offset="1" stop-color="${c.primary}" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="glowR"><stop offset="0" stop-color="${c.danger}" stop-opacity="0.5"/><stop offset="1" stop-color="${c.danger}" stop-opacity="0"/></radialGradient></defs>`;
}

const text = (x, y, s, { size, weight = 800, fill = '#fff', anchor = 'start', opacity = 1, spacing = 0 }) => `<text x="${n2(x)}" y="${n2(y)}" font-family="Inter" font-weight="${weight}" font-size="${n2(size)}" fill="${fill}" text-anchor="${anchor}"${opacity < 1 ? ` fill-opacity="${n2(opacity)}"` : ''}${spacing ? ` letter-spacing="${n2(spacing)}"` : ''}>${escXml(s)}</text>`;
const group = (inner, { opacity = 1, tx = 0, ty = 0, scale = 1, cx = 0, cy = 0 } = {}) => {
  if (opacity <= 0.001) return '';
  const tr = `translate(${n2(tx + cx)} ${n2(ty + cy)}) scale(${n2(scale)}) translate(${n2(-cx)} ${n2(-cy)})`;
  return `<g transform="${tr}"${opacity < 1 ? ` opacity="${n2(opacity)}"` : ''}>${inner}</g>`;
};
/** A stroke drawn to `part` (0–1) of its length, as a mark draws itself. */
const strokeTo = (x1, y1, x2, y2, part, color, width) => (part <= 0 ? '' : `<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(lerp(x1, x2, part))}" y2="${n2(lerp(y1, y2, part))}" stroke="${color}" stroke-width="${n2(width)}" stroke-linecap="round"/>`);
const icon = (name, x, y, size, color, stroke = 2) => (ICONS[name] ? `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(size / 24)})" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>` : '');

/** A big statement: a kicker, the value (it pops in on its word), a line under it. */
export function bigSvg(card, a, t, notes) {
  const { area, u, c, spec } = card;
  const cx = area.x + area.w / 2;
  const vSize = Math.min(150 * u, area.h * 0.32);
  const value = fitSize(spec.value, area.w * 0.94, vSize, vSize * 0.45, 800);
  if (!value.fits) notes.add('the big text is too long for the frame');
  const kSize = Math.max(16 * u, vSize * 0.18);
  const sub = spec.sub ? fitSize(spec.sub, area.w * 0.94, vSize * 0.26, 18 * u, 700) : null;
  const h = (spec.kicker ? kSize + 18 * u : 0) + value.size + (sub ? 18 * u + sub.size : 0);
  let y = area.y + area.h * 0.46 - h / 2;
  const at = a.at;
  let out = '';
  if (spec.kicker) {
    y += kSize;
    const k = prog(t, at - 0.1, 0.35);
    out += group(text(cx, y, spec.kicker.toUpperCase(), { size: kSize, fill: c.accent, anchor: 'middle', spacing: 7 * u }), { opacity: k, ty: (1 - easeOut(k)) * 20 * u });
    y += 18 * u;
  }
  y += value.size * 0.85;
  const kv = prog(t, at, 0.5);
  const float = Math.sin(t * 1.3) * 3 * u;
  out += group(text(cx, y, spec.value, { size: value.size, anchor: 'middle', spacing: -2 * u }), { opacity: clamp(kv * 3), scale: lerp(0.7, 1, easeBack(kv)), cx, cy: y - value.size * 0.35, ty: float });
  if (sub) {
    y += value.size * 0.15 + 18 * u + sub.size * 0.8;
    const ks = prog(t, at + 0.25, 0.4);
    out += group(text(cx, y, spec.sub, { size: sub.size, weight: 700, fill: '#fff', anchor: 'middle', opacity: 0.78 }), { opacity: ks, ty: (1 - easeOut(ks)) * 16 * u });
  }
  return out;
}

/** The rules, as listed: a cross on each banned one as he names it; the missing one arrives dashed, its tag with a shake. */
export function rulesSvg(card, a, t, notes) {
  const { area, u, c, spec } = card;
  const titleSize = 26 * u;
  const gap = 18 * u;
  const n = spec.items.length;
  const rowH = Math.min(104 * u, (area.h - titleSize - 40 * u) / n - gap);
  const font = Math.min(44 * u, rowH * 0.44);
  const disc = Math.min(62 * u, rowH * 0.62);
  const pad = 28 * u;
  const totalH = titleSize + 30 * u + n * (rowH + gap) - gap;
  const top = area.y + Math.max(0, (area.h - totalH) / 2);
  let out = group(text(area.x, top + titleSize, spec.title.toUpperCase(), { size: titleSize, fill: c.accent, spacing: 6 * u }), { opacity: prog(t, 0, 0.3) });
  spec.items.forEach((it, i) => {
    const ia = a.items[i];
    const y = top + titleSize + 30 * u + i * (rowH + gap);
    const k = prog(t, ia.at, 0.45);
    if (k <= 0) return;
    const tagW = it.tag ? measure(it.tag.toUpperCase(), 24 * u, 800) + 28 * u : 0;
    const textW = area.w - pad * 2 - disc - 22 * u - (tagW ? tagW + 16 * u : 0);
    const fit = fitSize(it.text, textW, font, Math.min(24 * u, font), 800);
    if (!fit.fits) notes.add(`rule ${i + 1} is too long for one line`);
    const iy = y + rowH / 2;
    const ix = area.x + pad + disc / 2;
    const draw = clamp((t - ia.at - 0.1) / 0.3);
    let row = it.missing
      ? `<rect x="${n2(area.x)}" y="${n2(y)}" width="${n2(area.w)}" height="${n2(rowH)}" rx="${n2(22 * u)}" fill="${AMBER}" fill-opacity="0.10" stroke="${AMBER}" stroke-width="${n2(3 * u)}" stroke-dasharray="${n2(14 * u)} ${n2(10 * u)}"/>`
        + `<circle cx="${n2(ix)}" cy="${n2(iy)}" r="${n2(disc / 2 - 2 * u)}" fill="none" stroke="${AMBER}" stroke-width="${n2(3 * u)}" stroke-dasharray="${n2(8 * u)} ${n2(6 * u)}"/>`
        + text(ix, iy + disc * 0.24, '?', { size: disc * 0.66, fill: AMBER, anchor: 'middle' })
      : `<rect x="${n2(area.x)}" y="${n2(y)}" width="${n2(area.w)}" height="${n2(rowH)}" rx="${n2(22 * u)}" fill="#fff" fill-opacity="0.06" stroke="#fff" stroke-opacity="0.12" stroke-width="${n2(2 * u)}"/>`
        + `<circle cx="${n2(ix)}" cy="${n2(iy)}" r="${n2(disc / 2)}" fill="${c.danger}"/>`
        + strokeTo(ix - disc * 0.2, iy - disc * 0.2, ix + disc * 0.2, iy + disc * 0.2, clamp(draw * 2), '#fff', 5 * u)
        + strokeTo(ix + disc * 0.2, iy - disc * 0.2, ix - disc * 0.2, iy + disc * 0.2, clamp(draw * 2 - 1), '#fff', 5 * u);
    row += text(area.x + pad + disc + 22 * u, iy + fit.size * 0.35, it.text, { size: fit.size });
    if (it.tag && ia.tagAt !== null) {
      const kt = prog(t, ia.tagAt, 0.35);
      const tx = area.x + area.w - pad - tagW;
      const th = 24 * u + 18 * u;
      if (kt > 0) {
        row += group(`<rect x="${n2(tx)}" y="${n2(iy - th / 2)}" width="${n2(tagW)}" height="${n2(th)}" rx="${n2(12 * u)}" fill="${AMBER}"/>`
          + text(tx + tagW / 2, iy + 24 * u * 0.36, it.tag.toUpperCase(), { size: 24 * u, fill: '#111', anchor: 'middle' }), { opacity: kt, scale: lerp(0.5, 1, easeBack(kt)), cx: tx + tagW / 2, cy: iy });
      }
    }
    const shake = it.missing && ia.tagAt !== null && t >= ia.tagAt && t < ia.tagAt + 0.5 ? Math.sin((t - ia.tagAt) * 60) * 10 * u * (1 - (t - ia.tagAt) / 0.5) : 0;
    out += group(row, { opacity: clamp(k * 2), tx: (1 - easeOut(k)) * -80 * u + shake, scale: bump(t, ia.at + 0.1), cx: area.x, cy: iy });
  });
  return out;
}

/** A vertical timeline: dates light up as he says them, the line fills towards them, a bracket shows the gap. */
export function timelineSvg(card, a, t, notes) {
  const { area, u, c, spec } = card;
  const n = spec.events.length;
  // Each step needs room for its date and line; a short frame makes the type smaller.
  const fitV = Math.min(1, (area.h - 40 * u) / ((n - 1) * 130 * u + 95 * u));
  const dateSize = 64 * u * fitV;
  const whatSize = 31 * u * fitV;
  const step = Math.min(330 * u, (area.h - dateSize - whatSize - 40 * u) / Math.max(1, n - 1));
  const span = step * (n - 1);
  const x0 = area.x + 40 * u;
  const top = area.y + Math.max(dateSize * 0.6, (area.h - span - whatSize) / 2);
  const dot = 44 * u;
  const lineW = 6 * u;
  let fillH = 0;
  for (let i = 1; i < n; i += 1) fillH += step * easeInOut(prog(t, a.events[i].at - 0.5, 0.5));
  let out = `<rect x="${n2(x0 - lineW / 2)}" y="${n2(top)}" width="${n2(lineW)}" height="${n2(span)}" rx="${n2(lineW / 2)}" fill="#fff" fill-opacity="0.14"/>`
    + `<rect x="${n2(x0 - lineW / 2)}" y="${n2(top)}" width="${n2(lineW)}" height="${n2(fillH)}" rx="${n2(lineW / 2)}" fill="url(#fill)"/>`;
  spec.events.forEach((e, i) => {
    const ea = a.events[i];
    const y = top + i * step;
    const lit = t >= ea.at;
    const k = prog(t, ea.at, 0.45);
    const shown = i === 0 || t >= ea.at - 0.6 ? lerp(0.35, 1, k) : 0.35;
    const date = fitSize(e.date, area.w * 0.6, dateSize, 30 * u, 800);
    const what = fitSize(e.what, area.w - (x0 - area.x) - dot - 40 * u, whatSize, 18 * u, 700);
    if (!date.fits || !what.fits) notes.add(`timeline step ${i + 1} is too long for one line`);
    const glow = lit ? `<circle cx="${n2(x0)}" cy="${n2(y)}" r="${n2(dot * 1.3)}" fill="url(#glowA)"/>` : '';
    const disc = lit
      ? `<circle cx="${n2(x0)}" cy="${n2(y)}" r="${n2(dot / 2)}" fill="${c.accent}"/>`
      : `<circle cx="${n2(x0)}" cy="${n2(y)}" r="${n2(dot / 2 - 3 * u)}" fill="${c.background}" stroke="#fff" stroke-opacity="0.25" stroke-width="${n2(6 * u)}"/>`;
    const tx = x0 + dot / 2 + 30 * u;
    const words = text(tx, y + date.size * 0.3, e.date, { size: date.size, spacing: -1 * u }) + text(tx, y + date.size * 0.3 + 12 * u + what.size, e.what, { size: what.size, weight: 700, opacity: 0.78 });
    out += group(glow + disc + words, { opacity: shown, scale: bump(t, ea.at), cx: x0, cy: y });
  });
  if (spec.gap && a.gapAt !== null) {
    const kg = prog(t, a.gapAt, 0.45);
    if (kg > 0) {
      const ya = top + spec.gap.from * step;
      const yb = top + spec.gap.to * step;
      const gx = area.x + area.w * 0.66;
      const r = 16 * u;
      const brace = `<path d="M ${n2(gx)} ${n2(ya)} H ${n2(gx + 4 * u)} Q ${n2(gx + 4 * u + r)} ${n2(ya)} ${n2(gx + 4 * u + r)} ${n2(ya + r)} V ${n2(yb - r)} Q ${n2(gx + 4 * u + r)} ${n2(yb)} ${n2(gx + 4 * u)} ${n2(yb)} H ${n2(gx)}" fill="none" stroke="${AMBER}" stroke-width="${n2(5 * u)}" stroke-linecap="round"/>`;
      const label = fitSize(spec.gap.text, area.x + area.w - gx - r - 30 * u, 40 * u, 22 * u, 800);
      out += group(brace + text(gx + r + 22 * u, (ya + yb) / 2 + label.size * 0.35, spec.gap.text, { size: label.size, fill: AMBER }), { opacity: kg, tx: (1 - easeOut(kg)) * 40 * u });
    }
  }
  return out;
}

// Where 2–6 tiles sit around the agent (fractions of the half-width and half-height they use).
const TILE_SPOTS = {
  2: [[-1, 0], [1, 0]],
  3: [[-1, -0.6], [1, -0.6], [0, 1]],
  4: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  5: [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 1.15]],
  6: [[-1, -1], [1, -1], [1.05, 0.1], [1, 1], [-1, 1], [-1.05, 0.1]],
};

/** What people hand an AI agent: tiles light as he names them; a "hot" one turns red; a warning at the end. */
export function accessSvg(card, a, t, notes) {
  const { area, u, c, spec } = card;
  const titleSize = 26 * u;
  const title = fitSize(spec.title.toUpperCase(), area.w, titleSize, 16 * u, 800);
  if (!title.fits) notes.add('the access title is too long');
  let out = group(text(area.x + area.w / 2, area.y + title.size, spec.title.toUpperCase(), { size: title.size, fill: c.accent, anchor: 'middle', spacing: 5 * u }), { opacity: prog(t, 0, 0.3) });
  const warnH = spec.warn ? 80 * u : 0;
  const cx = area.x + area.w / 2;
  const cy = area.y + title.size + 30 * u + (area.h - title.size - 30 * u - warnH) / 2;
  // Two rows of tiles and the agent between them must fit the height left under the title.
  const room = area.h - title.size - 30 * u - (spec.warn ? 80 * u : 0);
  const fitK = Math.min(1, room / (2 * 150 * u + 60 * u));
  const tileW = 214 * u * fitK;
  const tileH = 150 * u * fitK;
  const hw = Math.min(area.w / 2 - tileW / 2, 340 * u);
  const hh = Math.min((area.h - title.size - 30 * u - warnH) / 2 - tileH / 2, 190 * u);
  const agent = 150 * u * fitK;
  const spots = TILE_SPOTS[spec.items.length] ?? TILE_SPOTS[6];
  spec.items.forEach((it, i) => {
    const ia = a.items[i];
    const [fx, fy] = spots[i];
    const x = cx + fx * hw;
    const y = cy + fy * hh;
    // The wire grows from the agent towards the tile just before it lands.
    const len = Math.hypot(x - cx, y - cy);
    const reach = easeInOut(prog(t, ia.at - 0.2, 0.4)) * Math.max(0, 1 - (tileW / 2) / Math.max(1, len));
    if (reach > 0) out += `<line x1="${n2(cx)}" y1="${n2(cy)}" x2="${n2(lerp(cx, x, reach))}" y2="${n2(lerp(cy, y, reach))}" stroke="url(#agent)" stroke-width="${n2(4 * u)}" stroke-linecap="round"/>`;
    const k = prog(t, ia.at, 0.45);
    if (k <= 0) return;
    const hot = ia.hotAt !== null && t >= ia.hotAt;
    const label = fitSize(it.label, tileW - 24 * u, 30 * u, 18 * u, 800);
    if (!label.fits) notes.add(`"${it.label}" is too long for its tile`);
    const tile = (hot ? `<rect x="${n2(x - tileW * 0.8)}" y="${n2(y - tileH * 0.8)}" width="${n2(tileW * 1.6)}" height="${n2(tileH * 1.6)}" fill="url(#glowR)"/>` : '')
      + `<rect x="${n2(x - tileW / 2)}" y="${n2(y - tileH / 2)}" width="${n2(tileW)}" height="${n2(tileH)}" rx="${n2(26 * u)}" fill="${hot ? c.danger : '#fff'}" fill-opacity="${hot ? 0.22 : 0.07}" stroke="${hot ? c.danger : '#fff'}" stroke-opacity="${hot ? 1 : 0.16}" stroke-width="${n2(2 * u)}"/>`
      + icon(it.icon, x - 23 * u, y - tileH / 2 + 22 * u, 46 * u, hot ? '#fff' : c.accent, 2)
      + text(x, y + tileH / 2 - 26 * u, it.label, { size: label.size, anchor: 'middle' });
    out += group(tile, { opacity: clamp(k * 2), scale: lerp(0.5, 1, easeBack(k)) * bump(t, ia.hotAt), cx: x, cy: y });
  });
  const ka = prog(t, 0, 0.5);
  const pulse = 1 + 0.03 * Math.sin(t * 3);
  out += group(`<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(agent * 0.95)}" fill="url(#glowP)"/>`
    + `<rect x="${n2(cx - agent / 2)}" y="${n2(cy - agent / 2)}" width="${n2(agent)}" height="${n2(agent)}" rx="${n2(40 * u)}" fill="url(#agent)"/>`
    + text(cx, cy + 50 * u * 0.36, 'AI', { size: 50 * u, anchor: 'middle' }), { scale: lerp(0.6, 1, easeBack(ka)) * pulse, cx, cy });
  if (spec.warn && a.warnAt !== null) {
    const kw = prog(t, a.warnAt, 0.45);
    if (kw > 0) {
      const size = 34 * u;
      const fit = fitSize(spec.warn.text, area.w - 120 * u, size, 20 * u, 800);
      const w = measure(spec.warn.text, fit.size, 800) + 100 * u;
      const y = area.y + area.h - warnH / 2;
      out += group(`<rect x="${n2(cx - w / 2 - 30 * u)}" y="${n2(y - 40 * u)}" width="${n2(w + 60 * u)}" height="${n2(80 * u)}" fill="url(#glowR)"/>`
        + `<rect x="${n2(cx - w / 2)}" y="${n2(y - 30 * u)}" width="${n2(w)}" height="${n2(60 * u)}" rx="${n2(30 * u)}" fill="${c.danger}"/>`
        + icon('triangle-alert', cx - w / 2 + 22 * u, y - 16 * u, 32 * u, '#fff', 2.4)
        + text(cx - w / 2 + 70 * u, y + fit.size * 0.36, spec.warn.text, { size: fit.size }), { opacity: kw, scale: lerp(0.5, 1, easeBack(kw)), cx, cy: y });
    }
  }
  return out;
}

const MARKER_YELLOW = '#FFD60A'; // the page highlighter's yellow (page-pixels.js MARKER)

/**
 * A source's sentence word for word (the page could not be shown): a big quote mark, the words,
 * then the highlighter sweeping them line by line as he speaks (dark words on yellow), its source
 * named by the chip below and, when given, who said it.
 */
export function quoteSvg(card, a, t, notes) {
  const { area, u, c, spec } = card;
  const x0 = area.x + area.w * 0.06;
  const maxW = area.w * 0.88;
  const markH = 70 * u;
  const whoSize = 30 * u;
  const room = area.h - markH - (spec.who ? whoSize * 2.6 : 0);
  let size = 78 * u;
  let lines = wrapWords(spec.text, maxW, size, 700, 6);
  const overflows = (ls, sz) => ls.some((l) => measure(l, sz, 700) > maxW) || ls.length * sz * 1.34 > room;
  while (overflows(lines, size) && size > 30 * u) {
    size -= 3 * u;
    lines = wrapWords(spec.text, maxW, size, 700, 6);
  }
  if (overflows(lines, size)) notes.add('the quote is too long for the card: choose a shorter sentence');
  const lineH = size * 1.34;
  let y = area.y + Math.max(0, (area.h - (markH + lines.length * lineH + (spec.who ? whoSize * 2.6 : 0))) * 0.45);
  const k = prog(t, a.at, 0.45);
  let out = group(text(x0 - 6 * u, y + 100 * u, '“', { size: 150 * u, fill: c.accent }), { opacity: k, scale: lerp(0.6, 1, easeBack(k)), cx: x0 + 30 * u, cy: y + 50 * u });
  y += markH;
  // The sweep keeps an even pace of letters across the lines, from sweepAt over `sweep` seconds.
  const total = Math.max(1, lines.reduce((s, l) => s + l.length, 0));
  let done = 0;
  let body = '';
  lines.forEach((line, i) => {
    y += lineH;
    const w = measure(line, size, 700) + 16 * u;
    const part = easeInOut(prog(t, a.sweepAt + (done / total) * a.sweep, (line.length / total) * a.sweep));
    done += line.length;
    const top = y - size * 0.98;
    body += text(x0, y - size * 0.2, line, { size, weight: 700 });
    if (part > 0) {
      body += `<clipPath id="qh${i}"><rect x="${n2(x0 - 8 * u)}" y="${n2(top)}" width="${n2(w * part)}" height="${n2(size * 1.16)}"/></clipPath>`
        + `<g clip-path="url(#qh${i})"><rect x="${n2(x0 - 8 * u)}" y="${n2(top)}" width="${n2(w)}" height="${n2(size * 1.16)}" rx="${n2(6 * u)}" fill="${MARKER_YELLOW}"/>`
        + `${text(x0, y - size * 0.2, line, { size, weight: 700, fill: c.background })}</g>`;
    }
  });
  out += group(body, { opacity: clamp(prog(t, a.at, 0.4) * 1.4), ty: (1 - easeOut(k)) * 18 * u });
  if (spec.who) {
    y += whoSize * 2;
    out += group(text(x0, y, `— ${spec.who}`, { size: whoSize, weight: 600, opacity: 0.75 }), { opacity: prog(t, a.at + 0.4, 0.4) });
  }
  return out;
}

/** The closing card: his question (a *word* in the accent colour), the call to comment, the sources. */
export function endSvg(card, a, t, notes) {
  const { area, u, c, spec, sources } = card;
  const cx = area.x + area.w / 2;
  const plain = spec.question.replace(/\*/g, '');
  let size = 84 * u;
  let lines = wrapWords(plain, area.w * 0.95, size, 800, 3);
  const tall = (ls, sz) => ls.length * sz * 1.14 + (spec.cta ? 124 * u : 0) + (sources ? 80 * u : 0) > area.h;
  while ((lines.some((l) => measure(l, size, 800) > area.w * 0.95) || tall(lines, size)) && size > 40 * u) {
    size -= 4 * u;
    lines = wrapWords(plain, area.w * 0.95, size, 800, 3);
  }
  if (lines.some((l) => measure(l, size, 800) > area.w * 0.95)) notes.add('the question is too long for the card');
  else if (tall(lines, size)) notes.add('the question and the ask are too tall for the card: shorten them');
  const emph = new Set([...spec.question.matchAll(/\*([^*]+)\*/g)].flatMap((m) => m[1].toLowerCase().split(/\s+/)));
  const lineH = size * 1.14;
  const ctaSize = 44 * u;
  const blockH = lines.length * lineH + (spec.cta ? 44 * u + ctaSize + 36 * u : 0);
  let y = area.y + Math.max(0, (area.h - blockH) * 0.42);
  const k = prog(t, a.at, 0.5);
  let q = '';
  for (const line of lines) {
    y += lineH;
    const spans = line.split(' ').map((w) => (emph.has(w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) ? `<tspan fill="${c.accent}">${escXml(w)}</tspan>` : escXml(w))).join(' ');
    q += `<text x="${n2(cx)}" y="${n2(y - lineH * 0.18)}" font-family="Inter" font-weight="800" font-size="${n2(size)}" fill="#fff" text-anchor="middle" letter-spacing="${n2(-1 * u)}">${spans}</text>`;
  }
  let out = group(q, { opacity: clamp(prog(t, a.at - 0.05, 0.3)), scale: lerp(0.8, 1, easeBack(k)), cx, cy: y - lines.length * lineH / 2 });
  if (spec.cta) {
    const fit = fitSize(spec.cta, area.w * 0.8, ctaSize, 24 * u, 800);
    const w = measure(spec.cta, fit.size, 800) + 72 * u;
    const cy = y + 44 * u + (ctaSize + 36 * u) / 2;
    const pulse = bump(t, a.at + 0.9, 0.5) * (1 + 0.025 * Math.sin(t * 5));
    out += group(`<rect x="${n2(cx - w * 0.6)}" y="${n2(cy - ctaSize * 1.1)}" width="${n2(w * 1.2)}" height="${n2(ctaSize * 2.2)}" fill="url(#glowP)"/>`
      + `<rect x="${n2(cx - w / 2)}" y="${n2(cy - (ctaSize + 36 * u) / 2)}" width="${n2(w)}" height="${n2(ctaSize + 36 * u)}" rx="${n2((ctaSize + 36 * u) / 2)}" fill="${c.primary}"/>`
      + text(cx, cy + fit.size * 0.36, spec.cta, { size: fit.size, anchor: 'middle' }), { opacity: prog(t, a.at + 0.3, 0.4), scale: pulse, cx, cy });
  }
  if (sources) {
    const size2 = 24 * u;
    const srcLines = wrapWords(sources, area.w * 0.95, size2, 600, 2);
    const sy = area.y + area.h - srcLines.length * size2 * 1.5;
    out += group(srcLines.map((l, i) => text(cx, sy + (i + 1) * size2 * 1.5 - size2 * 0.4, l, { size: size2, weight: 600, anchor: 'middle', opacity: 0.55 })).join(''), { opacity: prog(t, a.at + 0.6, 0.5) });
  }
  return out;
}
