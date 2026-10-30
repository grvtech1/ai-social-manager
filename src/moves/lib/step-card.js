// Move: step-card — "Step 2: …" title in accent colour with Instrument Serif Italic for the label.
// Inspired by Vibha's "Step 1: Steal Like a Designer" with the serif-italic accent word.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Font: Instrument Serif Italic (serif-400i) is bundled; Inter for the "STEP N/total" badge.
import { clamp, lerp, prog, easeOut, easeBack } from '../shared/ease.js';
import { measure } from '../shared/metrics.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENTRANCE_DUR = 0.35;
const EXIT_DUR = 0.2;
const W = 860;
const H = 180;

// Badge occupies the left BADGE_W pixels; label occupies the remainder less a gap and padding.
const BADGE_W = 168;
const LABEL_X = BADGE_W + 24;
const LABEL_MAX_W = W - LABEL_X - 16; // 16 px right-padding

export const move = {
  id: 'step-card',
  version: 1,
  defaults: Object.freeze({ step: 1, total: null, label: '' }),
  // paramsSchema: descriptor format for the editor's params form.
  // Each key has { type, label, default } so the UI can render the right input.
  paramsSchema: Object.freeze({
    step:  { type: 'number', label: 'Step number', default: 1, min: 1 },
    total: { type: 'number', label: 'Total steps (blank = none)', default: null },
    label: { type: 'text',   label: 'Label text', default: '' },
  }),

  validate(params) {
    const { step, total = null, label = '' } = params ?? {};
    if (!Number.isInteger(step) || step < 1) return { ok: false, reason: 'step must be a positive integer' };
    if (total !== null && (!Number.isInteger(total) || total < step)) return { ok: false, reason: 'total must be an integer ≥ step, or null' };
    if (typeof label !== 'string') return { ok: false, reason: 'label must be a string' };
    return { ok: true };
  },

  size(_params) {
    return { w: W, h: H };
  },

  frame(t, d, params, style) {
    const { step, total = null, label = '' } = { ...move.defaults, ...params };
    const accent = style.accent ?? '#3A5BFF';
    const ink = style.ink ?? '#0E1330';
    const panelFill = style.panel ?? '#FFFFFF';

    // Entrance: badge slides in first, then the label text.
    const badgeK = prog(t, 0, ENTRANCE_DUR * 0.65);
    const labelK = prog(t, ENTRANCE_DUR * 0.4, ENTRANCE_DUR);

    // Exit fade
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR + 0.05);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const containerOpacity = n2(1 - exitK);

    const shadow = style.shadow;
    const shadowFilter = shadow
      ? `<filter id="sc-sh" x="-8%" y="-25%" width="116%" height="160%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="${shadow.color}" flood-opacity="${shadow.opacity}"/></filter>`
      : '';
    const filterAttr = shadow ? ' filter="url(#sc-sh)"' : '';

    const r = 30;
    const badgeCx = BADGE_W / 2;
    const badgeCy = H / 2;

    // clipPath: all content is clipped to the card's rounded rect, preventing corner bleed
    // from the accent left-stripe.
    const clipDef = `<clipPath id="sc-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;

    // Badge text: "STEP" label on top line, step number (with optional /total) on bottom line.
    // Two tspan elements with explicit x and y so they never share a baseline.
    const totalSuffix = total ? `/${total}` : '';
    const badgeNum = `${step}${totalSuffix}`;
    const badgeLabelSize = 14;
    const badgeNumSize = 46;
    // "STEP" baseline at upper third, number baseline at lower two-thirds of the badge pill.
    const badgeLabelY = H / 2 - 10;  // baseline at 80 (H/2=90)
    const badgeNumY = H / 2 + 28;    // baseline at 118
    // Gap check: STEP descender ≈ 80+14*0.3=84.2; number ascender ≈ 118-46*0.73=84.6 — 0.4 px gap (just clear)

    const badgeSc = lerp(0.5, 1, easeBack(badgeK));
    const badgeOpacity = n2(clamp(badgeK * 2));

    // Card panel and left accent stripe (both clipped to card rounded rect).
    let out = `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${panelFill}"${filterAttr}/>`;
    // Left accent stripe: a tall narrow rect starting at x=0.
    // Without clipPath this causes corner bleed at top-left and bottom-left of the stripe.
    out += `<rect x="0" y="0" width="8" height="${H}" fill="${accent}"/>`;

    // Badge pill with two-line text (one <text> with two <tspan> for absolute positioning).
    out += `<g opacity="${badgeOpacity}" transform="translate(${badgeCx},${badgeCy}) scale(${n2(badgeSc)}) translate(${-badgeCx},${-badgeCy})">`
      + `<rect x="16" y="${H / 2 - 44}" width="${BADGE_W - 16}" height="88" rx="22" fill="${accent}"/>`
      + `<text text-anchor="middle">`
      + `<tspan x="${16 + (BADGE_W - 16) / 2}" y="${badgeLabelY}" font-family="Inter" font-weight="700" font-size="${badgeLabelSize}" fill="#ffffff" fill-opacity="0.85" letter-spacing="3">STEP</tspan>`
      + `<tspan x="${16 + (BADGE_W - 16) / 2}" y="${badgeNumY}" font-family="Inter" font-weight="800" font-size="${badgeNumSize}" fill="#ffffff">${esc(badgeNum)}</tspan>`
      + `</text>`
      + `</g>`;

    // Label text: auto-fit font size so the label always fits within the available label area.
    if (labelK > 0 && label) {
      // Find the largest font size where measure(label, sz, 400) fits in LABEL_MAX_W.
      let labelSize = 52;
      while (labelSize > 18 && measure(label, labelSize, 400) > LABEL_MAX_W) {
        labelSize -= 2;
      }
      const labelOpacity = n2(easeOut(labelK));
      const slideX = n2((1 - easeOut(labelK)) * 40);
      out += `<g opacity="${labelOpacity}" transform="translate(${slideX},0)">`
        + `<text x="${LABEL_X}" y="${H / 2 + labelSize * 0.36}" font-family="'Instrument Serif'" font-style="italic" font-weight="400" font-size="${labelSize}" fill="${ink}">${esc(label)}</text>`
        + `</g>`;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
      + `<defs>${clipDef}${shadowFilter}</defs>`
      + `<g opacity="${containerOpacity}">`
      + `<g clip-path="url(#sc-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, _params) {
    return [[0, ENTRANCE_DUR]];
  },
};
