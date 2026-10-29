// Move: checklist — items tick in one by one, each with an entrance and a checkmark draw.
// Inspired by Vibha's "Notes" card ticking effects. Up to 6 items.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
import { clamp, lerp, prog, easeOut, easeBack } from '../shared/ease.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const MAX_ITEMS = 6;
const ENTRANCE_DUR = 0.3;  // each item entrance
const ITEM_STAGGER = 0.45; // time between item entrances
const TICK_LAG = 0.2;      // tick draws this long after the item appears
const EXIT_DUR = 0.2;
const W = 680;
// Height scales with items
const ROW_H = 80;
const PAD_V = 36;
const HEADER_H = 56;
const CARD_R = 36;

function height(n) {
  return PAD_V * 2 + HEADER_H + n * ROW_H;
}

export const move = {
  id: 'checklist',
  version: 1,
  defaults: Object.freeze({ items: [] }),

  validate(params) {
    const { items } = params ?? {};
    if (!Array.isArray(items)) return { ok: false, reason: 'items must be an array' };
    if (items.length === 0) return { ok: false, reason: 'items must not be empty' };
    if (items.length > MAX_ITEMS) return { ok: false, reason: `at most ${MAX_ITEMS} items` };
    return { ok: true };
  },

  size(params) {
    const n = Math.max(1, Math.min(MAX_ITEMS, (params?.items ?? []).length));
    return { w: W, h: height(n) };
  },

  frame(t, d, params, style) {
    const { items } = { ...move.defaults, ...params };
    const n = items.length;
    const H = height(n);
    const accent = style.accent ?? '#3A5BFF';
    const ink = style.ink ?? '#0E1330';
    const inkSoft = style.inkSoft ?? '#3B4266';
    const panelFill = style.panel ?? '#FFFFFF';
    const good = style.good ?? '#15803D';

    // Total entrance: first item at 0, last at (n-1)*ITEM_STAGGER
    const lastItemAt = (n - 1) * ITEM_STAGGER;
    // Exit
    const exitStart = Math.max(d - EXIT_DUR, lastItemAt + ENTRANCE_DUR + 0.1);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const containerOpacity = n2(1 - exitK);

    const shadow = style.shadow;
    const shadowFilter = shadow
      ? `<filter id="cl-sh" x="-8%" y="-8%" width="116%" height="130%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="${shadow.color}" flood-opacity="${shadow.shadow ?? shadow.opacity}"/></filter>`
      : '';
    const filterAttr = shadow ? ' filter="url(#cl-sh)"' : '';

    // clipPath: clips ALL card content (including the top accent bar) to the card's
    // rounded rect, preventing the straight-edged bar from leaking past the rounded corners.
    const clipDef = `<clipPath id="cl-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_R}"/></clipPath>`;

    const headerSize = 30;
    const textSize = 32;
    const discR = 20;
    const pad = 28;

    // Container panel (the whole card)
    let out = `<rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_R}" fill="${panelFill}"${filterAttr}/>`;
    // Accent top bar: rx=4 prevents ellipse effect; clipped by the outer clipPath at corners.
    out += `<rect x="0" y="0" width="${W}" height="8" rx="4" fill="${accent}"/>`;
    // Header "Checklist" label
    const headerK = prog(t, 0, ENTRANCE_DUR);
    if (headerK > 0) {
      out += `<text x="${pad}" y="${PAD_V + headerSize * 0.85}" font-family="Inter" font-weight="700" font-size="${headerSize}" fill="${accent}" opacity="${n2(easeOut(headerK))}" letter-spacing="2">CHECKLIST</text>`;
    }

    // Items
    items.forEach((item, i) => {
      const itemAt = i * ITEM_STAGGER;
      const k = prog(t, itemAt, ENTRANCE_DUR);
      if (k <= 0) return;

      const itemOpacity = n2(easeOut(k));
      const slideX = n2((1 - easeOut(k)) * -60);
      const rowY = PAD_V + HEADER_H + i * ROW_H;
      const cy = rowY + ROW_H / 2;

      // Disc (circle) for tick
      const tickAt = itemAt + TICK_LAG;
      const tickK = prog(t, tickAt, 0.25);
      const ticked = tickK >= 1;
      const discFill = ticked ? good : 'none';
      const discStroke = ticked ? good : accent;
      const discEl = `<circle cx="${pad + discR}" cy="${cy}" r="${discR}" fill="${discFill}" stroke="${discStroke}" stroke-width="3"/>`;

      // Tick mark (drawn as an SVG path, grows from 0 to 1)
      let tickEl = '';
      if (tickK > 0) {
        // The tick: a checkmark drawn as two line segments. Grow using stroke-dasharray.
        const tickLen = 54; // approximate path length
        const drawn = n2(tickLen * easeOut(tickK));
        const x0 = pad + discR - 10, y0 = cy + 2;
        const xm = pad + discR - 2, ym = cy + 10;
        const x1 = pad + discR + 12, y1 = cy - 8;
        tickEl = `<path d="M ${x0} ${y0} L ${xm} ${ym} L ${x1} ${y1}" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${drawn} ${tickLen}"/>`;
      }

      // Item text (clipped to card — long items are clipped rather than overflowing)
      const textX = pad + discR * 2 + 16;
      const textEl = `<text x="${textX}" y="${cy + textSize * 0.36}" font-family="Inter" font-weight="700" font-size="${textSize}" fill="${ticked ? inkSoft : ink}">${esc(item)}</text>`;

      out += `<g opacity="${itemOpacity}" transform="translate(${slideX},0)">${discEl}${tickEl}${textEl}</g>`;
    });

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
      + `<defs>${clipDef}${shadowFilter}</defs>`
      + `<g opacity="${containerOpacity}">`
      + `<g clip-path="url(#cl-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, params) {
    const n = (params?.items ?? []).length;
    const lastItemAt = (n - 1) * ITEM_STAGGER;
    const tickEnd = lastItemAt + ENTRANCE_DUR + TICK_LAG + 0.3;
    return [[0, tickEnd]];
  },
};
