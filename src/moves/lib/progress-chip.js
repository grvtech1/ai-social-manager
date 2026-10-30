// Move: progress-chip — "2/5" style step counter with a fill bar.
// Inspired by Vibha's "02/24" orange pill at top-left that creates the "23 more to see" open loop.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
import { clamp, lerp, prog } from '../shared/ease.js';
import { pop, DURATIONS, DEPTH } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENTRANCE_DUR = DURATIONS.short; // 10f at 30fps (catalogue: short duration token)
const EXIT_DUR = 0.2;
const W = 280;
const H = 88;
// 14 px padding on each side for text; 16 px minimum margin from card edge.
const TEXT_PAD = 14;
const BAR_H = 8;
const BAR_PAD = 12;

export const move = {
  id: 'progress-chip',
  version: 1,
  defaults: Object.freeze({ current: 1, total: 1, label: '' }),
  paramsSchema: Object.freeze({
    current: { type: 'number', label: 'Current step', default: 1, min: 1 },
    total:   { type: 'number', label: 'Total steps',  default: 1, min: 1 },
    label:   { type: 'text',   label: 'Label text',   default: '' },
  }),

  validate(params) {
    const { current, total } = params ?? {};
    if (!Number.isInteger(current) || current < 1) return { ok: false, reason: 'current must be a positive integer' };
    if (!Number.isInteger(total) || total < 1) return { ok: false, reason: 'total must be a positive integer' };
    if (current > total) return { ok: false, reason: 'current must be ≤ total' };
    return { ok: true };
  },

  size(_params, tokens = null) {
    const pad = panelPad(tokens);
    return { w: W + pad, h: H + pad };
  },

  frame(t, d, params, style) {
    const { current, total, label = '' } = { ...move.defaults, ...params };
    const accent = style.accent ?? '#3A5BFF';
    const panel = style.panel ?? '#FFFFFF';

    // Entrance: pop easing (catalogue: Pop on entrance, Layer 4 Accent)
    const entK = prog(t, 0, ENTRANCE_DUR);
    const sc = lerp(0.4, 1, pop(entK));
    const opacity = n2(clamp(entK * 3));

    // Exit fade
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const finalOpacity = n2(opacity * (1 - exitK));

    const cx = W / 2;
    const cy = H / 2;
    const r = H / 2;
    const isNeo = style?.panelKind === 'outline-offset';

    // Fill bar: grows during entrance using pop easing.
    const fraction = current / total;
    const barY = H - BAR_PAD - BAR_H;
    const barMaxW = W - BAR_PAD * 2;
    const barFillW = n2(barMaxW * fraction * pop(entK));

    // Panel helpers: shadow filter (Layer 4 / accent geometry) + panel elements.
    const pad = panelPad(style);
    const svgW = W + pad;
    const svgH = H + pad;
    // Layer 4 (Accent): use DEPTH.accent.shadow geometry (dy=8, stdDeviation=12)
    const filterDef = panelFilterDef(style, 'pc-sh', style?.accentShadow ?? DEPTH.accent.shadow);
    const { beforeClip, background } = panelElements(style, { x: 0, y: 0, w: W, h: H, r, seed: current, filterId: 'pc-sh' });

    // clipPath: constrains the pill background and bar to the pill's own rounded rect.
    const clipDef = `<clipPath id="pc-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;

    // Single-line display: "Step 2/5" (label + fraction) or just "2/5".
    const numText = label ? `${label} ${current}/${total}` : `${current}/${total}`;
    const numSize = 34;

    // Text colour: black ink on neo paper, white on accent background.
    const textFill = isNeo ? (style.ink ?? '#111111') : (style.panel ?? '#FFFFFF');

    // Text vertical centre: midpoint of the 16 px top margin and the bar top edge.
    const textCy = (16 + barY) / 2;
    const numY = textCy + numSize * 0.36;

    // For neo: pill face = seeded bright paper + 8px black outline (from panelElements).
    //          Fill bar is accent-coloured. Text is ink (black on paper = readable).
    // For blue/pink: pill face = solid accent colour. Fill bar and text overlay are white.
    const chipBg = isNeo
      ? background
      : `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${accent}"/>`;
    const barTrackFill = '#ffffff';
    const barFill      = isNeo ? accent : '#ffffff';

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${finalOpacity}" transform="translate(${cx},${cy}) scale(${n2(sc)}) translate(${-cx},${-cy})">`
      + beforeClip
      + `<g clip-path="url(#pc-clip)">`
      + chipBg
      // Fill bar track (white, 25 % opacity)
      + `<rect x="${BAR_PAD}" y="${barY}" width="${barMaxW}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${barTrackFill}" fill-opacity="0.25"/>`
      // Fill bar fill
      + (barFillW > 0 ? `<rect x="${BAR_PAD}" y="${barY}" width="${barFillW}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${barFill}"/>` : '')
      + `<text x="${cx}" y="${numY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${textFill}" text-anchor="middle">${esc(numText)}</text>`
      + `</g>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  spans(d, _params) {
    return [[0, ENTRANCE_DUR]];
  },
};
