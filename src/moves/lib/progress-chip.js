// Move: progress-chip — "2/5" style step counter with a fill arc or bar.
// Inspired by Vibha's "02/24" orange pill at top-left that creates the "23 more to see" open loop.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
import { clamp, lerp, prog, easeBack } from '../shared/ease.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENTRANCE_DUR = 0.3;
const EXIT_DUR = 0.2;
const W = 280;
const H = 88;

export const move = {
  id: 'progress-chip',
  version: 1,
  defaults: Object.freeze({ current: 1, total: 1, label: '' }),

  validate(params) {
    const { current, total } = params ?? {};
    if (!Number.isInteger(current) || current < 1) return { ok: false, reason: 'current must be a positive integer' };
    if (!Number.isInteger(total) || total < 1) return { ok: false, reason: 'total must be a positive integer' };
    if (current > total) return { ok: false, reason: 'current must be ≤ total' };
    return { ok: true };
  },

  size(_params) {
    return { w: W, h: H };
  },

  frame(t, d, params, style) {
    const { current, total, label = '' } = { ...move.defaults, ...params };
    const accent = style.accent ?? '#3A5BFF';
    const ink = style.ink ?? '#0E1330';
    const panel = style.panel ?? '#FFFFFF';

    // Entrance spring
    const entK = prog(t, 0, ENTRANCE_DUR);
    const sc = lerp(0.4, 1, easeBack(entK));
    const opacity = n2(clamp(entK * 3));

    // Exit fade
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const finalOpacity = n2(opacity * (1 - exitK));

    const cx = W / 2;
    const cy = H / 2;
    const r = H / 2;

    // Fill bar: fraction of current/total, width grows from 0 to fillW during entrance.
    const fraction = current / total;
    const barH = 10;
    const barPad = 16;
    const barY = H - barPad - barH;
    const barMaxW = W - barPad * 2;
    const barFillW = n2(barMaxW * fraction * easeBack(entK));

    const shadow = style.shadow;
    const shadowFilter = shadow
      ? `<filter id="pc-sh" x="-15%" y="-30%" width="130%" height="160%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="${shadow.color}" flood-opacity="${shadow.opacity}"/></filter>`
      : '';
    const filterAttr = shadow ? ' filter="url(#pc-sh)"' : '';

    // Pill background
    const pillFill = accent;
    const numSize = 38;
    const labelSize = 22;

    // "current/total" centred; optional small label above
    const numText = `${current}/${total}`;
    const numY = label ? H / 2 + 4 + numSize * 0.36 : H / 2 + numSize * 0.36;
    const labelY = H / 2 - numSize * 0.3;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
      + `<defs>${shadowFilter}</defs>`
      + `<g opacity="${finalOpacity}" transform="translate(${cx},${cy}) scale(${n2(sc)}) translate(${-cx},${-cy})">`
      // Pill background
      + `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${pillFill}"${filterAttr}/>`
      // Fill bar track
      + `<rect x="${barPad}" y="${barY}" width="${barMaxW}" height="${barH}" rx="${barH / 2}" fill="#ffffff" fill-opacity="0.25"/>`
      // Fill bar fill
      + (barFillW > 0 ? `<rect x="${barPad}" y="${barY}" width="${barFillW}" height="${barH}" rx="${barH / 2}" fill="#ffffff"/>` : '')
      // Optional label
      + (label ? `<text x="${cx}" y="${labelY}" font-family="Inter" font-weight="600" font-size="${labelSize}" fill="#ffffff" fill-opacity="0.85" text-anchor="middle">${esc(label)}</text>` : '')
      // Number
      + `<text x="${cx}" y="${numY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${panel}" text-anchor="middle">${esc(numText)}</text>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, _params) {
    return [[0, ENTRANCE_DUR]];
  },
};
