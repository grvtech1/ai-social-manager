// Move: workflow-card — A → B → C boxes appearing in order, each with an entrance.
// Inspired by Vibha's workflow diagram "FROM IDEA TO PRODUCT VIDEO".
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// 2–6 steps; steps appear left-to-right; arrows between them draw in after each step lands.
import { clamp, lerp, prog, easeOut } from '../shared/ease.js';
import { pop, settle, DURATIONS, DEPTH } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const MIN_STEPS = 2;
const MAX_STEPS = 6;
const ENTRANCE_DUR = DURATIONS.short; // 10f at 30fps (catalogue: short token)
const STAGGER = 0.4;
const ARROW_LAG = 0.15;
const EXIT_DUR = 0.2;

const W = 960;
const H = 200;
const BOX_H = 110;
const BOX_R = 20;

function boxW(n) {
  // Total width budget: W minus arrows. Arrow width ≈ 44px. For n steps: n boxes + (n-1) arrows.
  const arrowW = 44;
  return Math.floor((W - (n - 1) * arrowW) / n);
}

export const move = {
  id: 'workflow-card',
  version: 2,
  defaults: Object.freeze({ steps: [] }),
  paramsSchema: Object.freeze({
    steps: { type: 'list', label: 'Steps (har line ek step)', default: [] },
  }),

  validate(params) {
    const { steps } = params ?? {};
    if (!Array.isArray(steps)) return { ok: false, reason: 'steps must be an array' };
    if (steps.length < MIN_STEPS) return { ok: false, reason: `at least ${MIN_STEPS} steps required` };
    if (steps.length > MAX_STEPS) return { ok: false, reason: `at most ${MAX_STEPS} steps` };
    return { ok: true };
  },

  size(params, tokens = null) {
    const pad = panelPad(tokens);
    return { w: W + pad, h: H + pad };
  },

  frame(t, d, params, style) {
    const { steps } = { ...move.defaults, ...params };
    const n = steps.length;
    const accent = style.accent ?? '#3A5BFF';
    const accent2 = style.accent2 ?? '#5B21B6';
    const ink = style.ink ?? '#0E1330';
    const panelFill = style.panel ?? '#FFFFFF';

    const bW = boxW(n);
    const arrowW = 44;
    const topY = (H - BOX_H) / 2;
    const textSize = Math.max(22, Math.min(36, Math.floor(bW * 0.34)));

    // Exit: fade + 6px slide-down (matches card-panel standard across all moves).
    const lastBoxAt = (n - 1) * STAGGER;
    const exitStart = Math.max(d - EXIT_DUR, lastBoxAt + ENTRANCE_DUR + 0.15);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const containerOpacity = n2(1 - exitK);
    const exitDeltaY = n2(exitK * exitK * 6);

    // Panel helpers: card background (for all styles) + shadow filter.
    const pad = panelPad(style);
    const svgW = W + pad;
    const svgH = H + pad;
    const filterDef = panelFilterDef(style, 'wf-sh');
    const { beforeClip, background } = panelElements(style, { x: 0, y: 0, w: W, h: H, r: 0, seed: 0, filterId: 'wf-sh' });

    // clipPath: clips all step boxes to the SVG canvas bounds so nothing overflows.
    const clipDef = `<clipPath id="wf-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="0"/></clipPath>`;

    // Card background: transparent for blue/pink (no separate card panel needed — boxes ARE the card)
    // but for neo we add a seeded paper panel behind the boxes.
    const cardBg = style?.panelKind === 'outline-offset' ? background : '';

    let out = cardBg;
    steps.forEach((step, i) => {
      const boxAt = i * STAGGER;
      const k = prog(t, boxAt, ENTRANCE_DUR);
      if (k <= 0) return;

      const boxX = i * (bW + arrowW);
      const cx = boxX + bW / 2;
      const cy = topY + BOX_H / 2;
      // Catalogue: Pop per box (card/badge entrances)
      const sc = lerp(0.6, 1, pop(k));
      const opacity = n2(settle(k));

      // Gradient colour shifts from accent to accent2 across the steps
      const ratio = n === 1 ? 0 : i / (n - 1);
      // Blend accent and accent2: for SVG, use a per-step fill derived from a shared gradient
      const fill = i === 0 ? accent : (i === n - 1 ? accent2 : accent);

      out += `<g opacity="${opacity}" transform="translate(${cx},${cy}) scale(${n2(sc)}) translate(${-cx},${-cy})">`
        + `<rect x="${boxX}" y="${topY}" width="${bW}" height="${BOX_H}" rx="${BOX_R}" fill="${fill}"/>`
        + `<text x="${cx}" y="${cy + textSize * 0.38}" font-family="Inter" font-weight="700" font-size="${textSize}" fill="#ffffff" text-anchor="middle">${esc(step)}</text>`
        + `</g>`;

      // Arrow after this box (not after the last)
      if (i < n - 1) {
        const arrowAt = boxAt + ARROW_LAG;
        const ak = prog(t, arrowAt, ENTRANCE_DUR);
        if (ak > 0) {
          const ax = boxX + bW;
          const ay = topY + BOX_H / 2;
          // Catalogue: Settle on arrows (clean slide into position)
          const arrowOpacity = n2(settle(ak));
          // Arrow: a right-pointing chevron
          const aLen = arrowW - 8;
          const aHead = 14;
          out += `<g opacity="${arrowOpacity}">`
            + `<line x1="${ax + 6}" y1="${ay}" x2="${ax + 6 + aLen}" y2="${ay}" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`
            + `<polyline points="${ax + 6 + aLen - aHead},${ay - aHead / 1.8} ${ax + 6 + aLen},${ay} ${ax + 6 + aLen - aHead},${ay + aHead / 1.8}" fill="none" stroke="${ink}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`
            + `</g>`;
        }
      }
    });

    // 6px slide-down on exit: add exitDeltaY to the outer-group translate-Y.
    const cx = W / 2;
    const cy = H / 2;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${containerOpacity}" transform="translate(${n2(cx)},${n2(cy + exitDeltaY)}) scale(1) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#wf-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, params) {
    const n = (params?.steps ?? []).length;
    const lastBoxAt = (n - 1) * STAGGER;
    const arrowsEnd = lastBoxAt + ENTRANCE_DUR + ARROW_LAG + ENTRANCE_DUR;
    return [[0, arrowsEnd]];
  },
};
