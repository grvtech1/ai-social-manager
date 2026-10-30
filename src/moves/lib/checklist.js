// Move: checklist — items tick in one by one, each with an entrance and a checkmark draw.
// Inspired by Vibha's "Notes" card ticking effects. Up to 6 items.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
import { clamp, lerp, prog, easeOut } from '../shared/ease.js';
import { settle, snap, DURATIONS, DEPTH, cardFrameState } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const MAX_ITEMS = 6;
const ENTRANCE_DUR = DURATIONS.short; // card panel entrance (catalogue: short token, 10f)
const ITEM_STAGGER = 0.45; // time between item entrances (STAGGER.item × ~4)
const TICK_LAG = 0.2;      // tick draws this long after the item appears
const EXIT_DUR = 0.2;
const W = 680;
const PAD_V = 20;           // vertical padding (was 36 — tighter to hug content)
const HEADER_H = 44;        // header row height (was 56)
const CARD_R = 36;

// Layout constants for item rows
const PAD_LEFT = 28;        // pad from card left edge
const DISC_R = 20;          // circle radius for tick
const TEXT_X = PAD_LEFT + DISC_R * 2 + 16; // 84 — where item text starts
const MAX_ITEM_W = W - TEXT_X - 16;         // 580 — max pixel width for item text
// Row heights scale with text size; computed in computeLayout.
const MIN_TEXT_SIZE = 36;   // smallest legible size (≥ TYPE_SCALE.minimum=28; keep 36 for lists)
const TEXT_WEIGHT = 700;

/**
 * Wrap `text` to at most 2 lines so each line fits within `maxW` pixels.
 * If the remainder of the text won't fit on line 2, it is ellipsized with '…'.
 * Returns a 1- or 2-element array of unescaped strings.
 */
function wrapItem(text, maxW, size, weight) {
  const words = text.split(' ');

  // Build line 1 greedily
  let line1 = '';
  let i = 0;
  for (; i < words.length; i++) {
    const trial = line1 ? `${line1} ${words[i]}` : words[i];
    if (measure(trial, size, weight) <= maxW) {
      line1 = trial;
    } else {
      break; // words[i] starts line 2
    }
  }

  // Handle degenerate case: first word alone exceeds maxW
  if (i === 0 && words.length > 0) {
    line1 = words[0];
    i = 1;
  }

  if (i >= words.length) return [line1]; // everything fits on line 1

  const rest = words.slice(i);
  const line2Full = rest.join(' ');

  if (measure(line2Full, size, weight) <= maxW) {
    return [line1, line2Full]; // fits without ellipsis
  }

  // Line 2 overflows: fill as many words as possible while still leaving room for '…'
  let l2 = '';
  for (const w of rest) {
    const trial = l2 ? `${l2} ${w}` : w;
    if (measure(`${trial}…`, size, weight) <= maxW) {
      l2 = trial;
    } else {
      break;
    }
  }

  // Rare: even the first word + '…' exceeds maxW — character-truncate
  if (!l2) {
    let ch = rest[0] ?? '';
    while (ch.length > 0 && measure(`${ch}…`, size, weight) > maxW) {
      ch = ch.slice(0, -1);
    }
    l2 = ch;
  }

  return [line1, `${l2}…`];
}

/** Row height for single-line item at a given textSize. */
const rowH1L = (sz) => sz + 32;   // text height + 32px breathing room
/** Row height for two-line item at a given textSize. */
const rowH2L = (sz) => sz * 2 + 40; // two text lines + 40px breathing room

/**
 * Compute item rows with word-wrapping, reducing textSize if needed so the
 * card fits within the FACE_ZONES card zone height (540 px).
 * Returns { rows: [{ item, lines: string[] }], textSize, h }.
 */
function computeLayout(items) {
  const slice = items.slice(0, MAX_ITEMS);
  // Start large; scale down until card fits within the face-zone card height.
  let textSize = 52;

  const buildRows = (sz) => slice.map(item => ({
    item,
    lines: wrapItem(item, MAX_ITEM_W, sz, TEXT_WEIGHT),
  }));

  const cardH = (rows, sz) => PAD_V * 2 + HEADER_H
    + rows.reduce((s, r) => s + (r.lines.length > 1 ? rowH2L(sz) : rowH1L(sz)), 0);

  // Max height: FACE_ZONES.card.h = 540 px
  const MAX_H = 540;
  let rows = buildRows(textSize);
  while (cardH(rows, textSize) > MAX_H && textSize > MIN_TEXT_SIZE) {
    textSize -= 2;
    rows = buildRows(textSize);
  }

  return { rows, textSize, h: cardH(rows, textSize) };
}

export const move = {
  id: 'checklist',
  version: 2,
  defaults: Object.freeze({ items: [] }),
  paramsSchema: Object.freeze({
    items: { type: 'list', label: 'Items (har line ek item)', default: [] },
  }),

  validate(params) {
    const { items } = params ?? {};
    if (!Array.isArray(items)) return { ok: false, reason: 'items must be an array' };
    if (items.length === 0) return { ok: false, reason: 'items must not be empty' };
    if (items.length > MAX_ITEMS) return { ok: false, reason: `at most ${MAX_ITEMS} items` };
    return { ok: true };
  },

  size(params, tokens = null) {
    const items = (params?.items ?? []).slice(0, MAX_ITEMS);
    const pad = panelPad(tokens);
    if (items.length === 0) return { w: W + pad, h: PAD_V * 2 + HEADER_H + rowH1L(52) + pad };
    const { h } = computeLayout(items);
    return { w: W + pad, h: h + pad };
  },

  frame(t, d, params, style) {
    const { items } = { ...move.defaults, ...params };
    const { rows, textSize, h: H } = computeLayout(items);
    const accent = style.accent ?? '#3A5BFF';
    const ink = style.ink ?? '#0E1330';
    const inkSoft = style.inkSoft ?? '#3B4266';
    const good = style.good ?? '#15803D';

    const n = rows.length;

    // Card-panel entrance: scale 0.9→pop→1.0, opacity 0→1; exit: fade + 6px slide.
    // The card entrance duration covers the header + first item; items stagger in after.
    const { opacity: panelOpacity, scale: sc, exitDeltaY } = cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);

    const isNeo = style?.panelKind === 'outline-offset';

    // Panel helpers: shadow filter + card background elements.
    const filterDef = panelFilterDef(style, 'cl-sh');
    const { beforeClip, background } = panelElements(style, { x: 0, y: 0, w: W, h: H, r: CARD_R, seed: 0, filterId: 'cl-sh' });

    // clipPath: clips ALL card content to the card's rounded rect.
    const clipDef = `<clipPath id="cl-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_R}"/></clipPath>`;

    const headerSize = 30;
    const lineH = textSize * 1.25; // inter-line distance for 2-line items

    // Container panel background + accent stripe.
    // For neo: inset by outlineWidth (8px) so the black outline runs unbroken around the perimeter.
    const ow = style?.outlineWidth ?? 0;
    let out = background;
    out += isNeo
      ? `<rect x="${ow}" y="${ow}" width="${W - 2 * ow}" height="8" rx="4" fill="${accent}"/>`
      : `<rect x="0" y="0" width="${W}" height="8" rx="4" fill="${accent}"/>`;

    const headerK = prog(t, 0, ENTRANCE_DUR);
    if (headerK > 0) {
      // Catalogue: Settle on card entrance
      out += `<text x="${PAD_LEFT}" y="${PAD_V + headerSize * 0.85}" font-family="Inter" font-weight="700" font-size="${headerSize}" fill="${accent}" opacity="${n2(settle(headerK))}" letter-spacing="2">CHECKLIST</text>`;
    }

    let rowY = PAD_V + HEADER_H;

    rows.forEach(({ item, lines }, i) => {
      const is2Line = lines.length > 1;
      // Dynamic row heights based on textSize (hug content).
      const rowH = is2Line ? rowH2L(textSize) : rowH1L(textSize);
      const lineH = textSize * 1.25;

      // Items stagger in after the card panel entrance (STAGGER.item offset each).
      const itemAt = i * ITEM_STAGGER;
      const k = prog(t, itemAt, ENTRANCE_DUR);
      if (k > 0) {
        // Catalogue: Settle on card items (clean slide into reading position)
        const itemOpacity = n2(settle(k));
        const slideX = n2((1 - settle(k)) * -60);
        const cy = rowY + rowH / 2;

        // Disc and tick
        const tickAt = itemAt + TICK_LAG;
        const tickK = prog(t, tickAt, 0.25);
        const ticked = tickK >= 1;
        const discFill = ticked ? good : 'none';
        const discStroke = ticked ? good : accent;
        const discEl = `<circle cx="${PAD_LEFT + DISC_R}" cy="${cy}" r="${DISC_R}" fill="${discFill}" stroke="${discStroke}" stroke-width="3"/>`;

        let tickEl = '';
        if (tickK > 0) {
          // Catalogue: Snap per tick (fast arrival, no overshoot)
          const tickLen = 54;
          const drawn = n2(tickLen * snap(tickK));
          const x0 = PAD_LEFT + DISC_R - 10, y0 = cy + 2;
          const xm = PAD_LEFT + DISC_R - 2, ym = cy + 10;
          const x1 = PAD_LEFT + DISC_R + 12, y1 = cy - 8;
          tickEl = `<path d="M ${x0} ${y0} L ${xm} ${ym} L ${x1} ${y1}" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${drawn} ${tickLen}"/>`;
        }

        const textColor = ticked ? inkSoft : ink;
        let textEl;
        if (is2Line) {
          // Two-line item: baselines symmetric around cy
          const b1 = n2(cy - lineH * 0.5 + textSize * 0.36);
          const b2 = n2(cy + lineH * 0.5 + textSize * 0.36);
          textEl = `<text x="${TEXT_X}" font-family="Inter" font-weight="${TEXT_WEIGHT}" font-size="${textSize}" fill="${textColor}">`
            + `<tspan x="${TEXT_X}" y="${b1}">${esc(lines[0])}</tspan>`
            + `<tspan x="${TEXT_X}" y="${b2}">${esc(lines[1])}</tspan>`
            + `</text>`;
        } else {
          const baselineY = n2(cy + textSize * 0.36);
          textEl = `<text x="${TEXT_X}" y="${baselineY}" font-family="Inter" font-weight="${TEXT_WEIGHT}" font-size="${textSize}" fill="${textColor}">${esc(lines[0])}</text>`;
        }

        out += `<g opacity="${itemOpacity}" transform="translate(${slideX},0)">${discEl}${tickEl}${textEl}</g>`;
      }

      rowY += rowH;
    });

    const pad  = panelPad(style);
    const svgW = W + pad;
    const svgH = H + pad;
    // Scale pivot at card centre (cx, cy). exitDeltaY adds 6px slide on exit.
    const cx = W / 2;
    const cy = H / 2;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${panelOpacity}" transform="translate(${n2(cx)},${n2(cy + exitDeltaY)}) scale(${n2(sc)}) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#cl-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
  },

  spans(d, params) {
    const n = Math.min((params?.items ?? []).length, MAX_ITEMS);
    const lastItemAt = (n - 1) * ITEM_STAGGER;
    const tickEnd = lastItemAt + ENTRANCE_DUR + TICK_LAG + 0.3;
    return [[0, tickEnd]];
  },
};
