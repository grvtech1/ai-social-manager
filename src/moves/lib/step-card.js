// Move: step-card — "Step 2: …" title in accent colour with Instrument Serif Italic for the label.
// Inspired by Vibha's "Step 1: Steal Like a Designer" with the serif-italic accent word.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Font: Instrument Serif Italic (serif-400i) is bundled; Inter for the "Step N:" badge.
import { clamp, lerp, prog, easeOut, easeBack } from '../shared/ease.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENTRANCE_DUR = 0.35;
const EXIT_DUR = 0.2;
const W = 860;
const H = 180;

export const move = {
  id: 'step-card',
  version: 1,
  defaults: Object.freeze({ step: 1, total: null, label: '' }),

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

    // Entrance: two-part — badge slides in first, then the label text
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
    const badgeW = 160;
    const badgeSize = 42;
    const badgeNumSize = 56;
    const labelSize = 52;

    // Badge (the "STEP N:" pill on the left)
    const badgeSc = lerp(0.5, 1, easeBack(badgeK));
    const badgeOpacity = n2(clamp(badgeK * 2));
    const badgeCx = badgeW / 2;
    const badgeCy = H / 2;

    const totalSuffix = total ? `/${total}` : '';
    const badgeLabel = 'STEP';
    const badgeNum = `${step}${totalSuffix}`;

    // Card panel
    let out = `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${panelFill}"${filterAttr}/>`;

    // Accent left stripe
    out += `<rect x="0" y="0" width="8" height="${H}" rx="4" fill="${accent}"/>`;

    // Badge pill
    out += `<g opacity="${badgeOpacity}" transform="translate(${badgeCx},${badgeCy}) scale(${n2(badgeSc)}) translate(${-badgeCx},${-badgeCy})">`
      + `<rect x="16" y="${H / 2 - 38}" width="${badgeW - 16}" height="76" rx="20" fill="${accent}"/>`
      + `<text x="${16 + (badgeW - 16) / 2}" y="${H / 2 - 6}" font-family="Inter" font-weight="600" font-size="${badgeSize * 0.55}" fill="#ffffff" text-anchor="middle" letter-spacing="2">${esc(badgeLabel)}</text>`
      + `<text x="${16 + (badgeW - 16) / 2}" y="${H / 2 + badgeNumSize * 0.72 - 8}" font-family="Inter" font-weight="800" font-size="${badgeNumSize}" fill="#ffffff" text-anchor="middle">${esc(badgeNum)}</text>`
      + `</g>`;

    // Label text (Instrument Serif Italic for the visual accent Vibha uses)
    if (labelK > 0 && label) {
      const labelX = badgeW + 24;
      const labelOpacity = n2(easeOut(labelK));
      const slideX = n2((1 - easeOut(labelK)) * 40);
      out += `<g opacity="${labelOpacity}" transform="translate(${slideX},0)">`
        + `<text x="${labelX}" y="${H / 2 + labelSize * 0.36}" font-family="'Instrument Serif'" font-style="italic" font-weight="400" font-size="${labelSize}" fill="${ink}">${esc(label)}</text>`
        + `</g>`;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
      + `<defs>${shadowFilter}</defs>`
      + `<g opacity="${containerOpacity}">${out}</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, _params) {
    return [[0, ENTRANCE_DUR]];
  },
};
