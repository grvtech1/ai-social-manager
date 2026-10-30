// Move: step-card — "Step 2: …" title in accent colour with Instrument Serif Italic for the label.
// Inspired by Vibha's "Step 1: Steal Like a Designer" with the serif-italic accent word.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Font: Instrument Serif Italic (serif-400i) is bundled; Inter for the "STEP N/total" badge.
import { clamp, lerp, prog, easeOut } from '../shared/ease.js';
import { pop, settle, DURATIONS, DEPTH, cardFrameState } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// 0.35 s = 10.5 frames at 30 fps: within the short token range (9–12 f).
const ENTRANCE_DUR = 0.35;
const EXIT_DUR = 0.2;
const H = 180;
const CARD_MAX_W = 1080; // FACE_ZONES.card.w

// Badge occupies the left BADGE_W pixels; label occupies the remainder.
const BADGE_W = 168;
const LABEL_GAP = 24;   // gap between badge right edge and label text
const RIGHT_PAD = 16;   // padding on the right edge

/**
 * Compute the card width from the label text so the card hugs its content.
 * Starts at 56px label font, scales down to 28px (TYPE_SCALE.minimum).
 * Returns { w, labelSize, labelW }.
 */
function computeStepW(params) {
  const { label = '' } = params ?? {};
  // Auto-fit label font: start large, shrink until it fits within a 500px label area.
  const MAX_LABEL_AREA = CARD_MAX_W - BADGE_W - LABEL_GAP - RIGHT_PAD;
  let labelSize = 56;
  while (labelSize > 28 && label && measure(label, labelSize, 400) > MAX_LABEL_AREA) {
    labelSize -= 2;
  }
  const labelW = label ? measure(label, labelSize, 400) : 120; // min 120 for no/short label
  // Card width: badge + gap + label text + right padding, clamped to canvas width.
  const rawW = Math.min(BADGE_W + LABEL_GAP + labelW + RIGHT_PAD + 32, CARD_MAX_W);
  const w = Math.ceil(Math.max(rawW, BADGE_W + 200));
  return { w, labelSize, labelW };
}

export const move = {
  id: 'step-card',
  version: 2,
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

  size(params, tokens = null) {
    const pad = panelPad(tokens);
    const { w } = computeStepW(params);
    return { w: w + pad, h: H + pad };
  },

  frame(t, d, params, style) {
    const { step, total = null, label = '' } = { ...move.defaults, ...params };
    const accent = style.accent ?? '#3A5BFF';
    const ink = style.ink ?? '#0E1330';

    // Dynamic card width based on label text.
    const { w: W, labelSize, labelW: _lw } = computeStepW(params);
    const LABEL_X = BADGE_W + LABEL_GAP;
    const LABEL_MAX_W = W - LABEL_X - RIGHT_PAD;

    // Card-panel entrance: scale 0.9→pop→1.0 + opacity 0→1; exit: fade + 6px slide.
    const { opacity: panelOpacity, scale: sc, exitDeltaY } = cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);

    // Badge contents stagger in after card panel starts (STAGGER.item after card).
    const badgeK = prog(t, 0, ENTRANCE_DUR * 0.65);
    const labelK = prog(t, ENTRANCE_DUR * 0.4, ENTRANCE_DUR);

    const isNeo = style?.panelKind === 'outline-offset';
    const r = 30;
    const badgeCx = BADGE_W / 2;
    const badgeCy = H / 2;

    // Panel helpers.
    const pad = panelPad(style);
    const svgW = W + pad;
    const svgH = H + pad;
    const filterDef = panelFilterDef(style, 'sc-sh');
    const { beforeClip, background } = panelElements(style, { x: 0, y: 0, w: W, h: H, r, seed: step, filterId: 'sc-sh' });

    // clipPath: all content is clipped to the card's rounded rect, preventing corner bleed.
    const clipDef = `<clipPath id="sc-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;

    // Badge text: "STEP" label on top line, step number (with optional /total) on bottom line.
    const totalSuffix = total ? `/${total}` : '';
    const badgeNum = `${step}${totalSuffix}`;
    const badgeLabelSize = 14;
    const badgeNumSize = 46;
    const badgeLabelY = H / 2 - 10;
    const badgeNumY = H / 2 + 28;

    // Catalogue: Pop on badge (card/badge entrances — excited and alive)
    const badgeSc = lerp(0.5, 1, pop(badgeK));
    const badgeOpacity = n2(clamp(badgeK * 2));

    // Card panel + left accent stripe (clipped to card rounded rect).
    let out = background;
    // Left accent stripe: skip thin stripe for neo — the 8px outline is the signature border.
    out += isNeo ? '' : `<rect x="0" y="0" width="8" height="${H}" fill="${accent}"/>`;

    // Badge pill with two-line text (one <text> with two <tspan> for absolute positioning).
    out += `<g opacity="${badgeOpacity}" transform="translate(${badgeCx},${badgeCy}) scale(${n2(badgeSc)}) translate(${-badgeCx},${-badgeCy})">`
      + `<rect x="16" y="${H / 2 - 44}" width="${BADGE_W - 16}" height="88" rx="22" fill="${accent}"/>`
      + `<text text-anchor="middle">`
      + `<tspan x="${16 + (BADGE_W - 16) / 2}" y="${badgeLabelY}" font-family="Inter" font-weight="700" font-size="${badgeLabelSize}" fill="#ffffff" fill-opacity="0.85" letter-spacing="3">STEP</tspan>`
      + `<tspan x="${16 + (BADGE_W - 16) / 2}" y="${badgeNumY}" font-family="Inter" font-weight="800" font-size="${badgeNumSize}" fill="#ffffff">${esc(badgeNum)}</tspan>`
      + `</text>`
      + `</g>`;

    // Label text: use pre-computed labelSize from computeStepW (already fitted to card width).
    if (labelK > 0 && label) {
      // Catalogue: Settle on label (clean slide into reading position)
      const labelOpacity = n2(settle(labelK));
      const slideX = n2((1 - settle(labelK)) * 40);
      out += `<g opacity="${labelOpacity}" transform="translate(${slideX},0)">`
        + `<text x="${LABEL_X}" y="${H / 2 + labelSize * 0.36}" font-family="'Instrument Serif'" font-style="italic" font-weight="400" font-size="${labelSize}" fill="${ink}">${esc(label)}</text>`
        + `</g>`;
    }

    // Scale pivot at card centre; exitDeltaY adds 6px slide on exit.
    const cx = W / 2;
    const cy = H / 2;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${panelOpacity}" transform="translate(${n2(cx)},${n2(cy + exitDeltaY)}) scale(${n2(sc)}) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#sc-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, _params) {
    return [[0, ENTRANCE_DUR]];
  },
};
