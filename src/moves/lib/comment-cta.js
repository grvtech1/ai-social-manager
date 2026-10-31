// Move: comment-cta v2 — lower-third stamp card for "Comment 'KEYWORD'" calls-to-action.
//
// Spec: M02 from CATALOGUE.md
//   Card:     860 × 220 px (+ 18 px neo shadow pad on w + h)
//   Position: y = FACE_ZONES.lower.y = 1500 (lower-third zone, fully below face zone)
//
// Entrance: stamp (10f, pop easing)
//   scale 1.4 → ~0.92 → 1.0, rotate 6° → 0°, opacity clamp(entK × 3)
// Secondary CTA line: slides up STAGGER.section (5/30 ≈ 0.167 s) after entrance ends (12f settle)
// Shimmer sweep: frame-computed userSpaceOnUse linearGradient band starting at 2.0 s, period 1.2 s
// Exit: stamp-down (8f), scale 1.0 → 0, opacity 1.0 → 0, linear
//
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Pure: same inputs always produce the same outputs. Relative imports only.

import { clamp, lerp, prog, easeIn } from '../shared/ease.js';
import { pop, settle, DURATIONS, FACE_ZONES, STAGGER } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

// ── SVG utilities ─────────────────────────────────────────────────────────────
const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Spec constants ────────────────────────────────────────────────────────────
const FPS              = 30;
const ENTRANCE_DUR     = DURATIONS.short;     // 10/30 = 0.333 s
const EXIT_DUR         = 8 / FPS;             // 8/30  = 0.267 s
const SECONDARY_DELAY  = STAGGER.section;     // 5/30 ≈ 0.167 s after entrance end
const SECONDARY_SETTLE = 12 / FPS;            // 12/30 = 0.4 s (slide-up duration)
const SHIMMER_START    = 2.0;                 // s — spec: shimmer starts at 2.0 s of hold
const SHIMMER_PERIOD   = 1.2;                 // s — spec: sweep crosses in 1.2 s (2.0→3.2)

const STAMP_SCALE_IN   = 1.4;
const STAMP_ROTATE_DEG = 6;

// Exit phase split: first EXIT_EXPAND_F frames expand 1.0→1.1, remaining collapse 1.1→0.
const EXIT_F           = 8;
const EXIT_EXPAND_F    = 2;
const EXIT_EXPAND_FRAC = EXIT_EXPAND_F / EXIT_F;  // 0.25

const CARD_W    = 860;
const CARD_H    = 220;
const CORNER_R  = 32;

const KEYWORD_FONT    = 96;
const BODY_FONT       = 88;
const SECONDARY_FONT  = 34;  // spec: 32–34 px canvas; 28 px was too close to TYPE_SCALE minimum

const DEFAULT_CTA_LINE = 'Niche comment karo zaroor'; // hinglish-ok: on-video CTA text (content, his Hinglish video)

// ── Defaults + schema ─────────────────────────────────────────────────────────

const DEFAULTS = Object.freeze({ keyword: '', ctaLine: null });

export const move = {
  id:        'comment-cta',
  version:   2,
  placement: Object.freeze({ y: FACE_ZONES.lower.y }),  // 1500 — fully below face zone
  defaults:  DEFAULTS,
  paramsSchema: Object.freeze({
    keyword: { type: 'text', label: 'Keyword',          default: '' },
    ctaLine: { type: 'text', label: 'CTA line (opt.)',  default: null },
  }),

  // ── validate ───────────────────────────────────────────────────────────────
  validate(params) {
    const { keyword, ctaLine = null } = params ?? {};
    if (typeof keyword !== 'string') {
      return { ok: false, reason: 'keyword must be a string' };
    }
    if (keyword.trim().length === 0) {
      return { ok: false, reason: 'keyword cannot be empty' };
    }
    if (keyword.length > 40) {
      return { ok: false, reason: 'keyword cannot exceed 40 characters (overflows 96 px lower-third card)' };
    }
    if (ctaLine !== null && ctaLine !== undefined && typeof ctaLine !== 'string') {
      return { ok: false, reason: 'ctaLine must be a string when provided' };
    }
    return { ok: true };
  },

  // ── size ───────────────────────────────────────────────────────────────────
  size(params, tokens = null) {
    const pad = panelPad(tokens);
    return { w: CARD_W + pad, h: CARD_H + pad };
  },

  // ── frame ──────────────────────────────────────────────────────────────────
  frame(t, d, params, tokens = null) {
    const { keyword = '', ctaLine = null } = { ...DEFAULTS, ...params };
    const ctaText = ctaLine != null ? String(ctaLine) : DEFAULT_CTA_LINE;

    const accent  = tokens?.accent  ?? '#3A5BFF';
    const ink     = tokens?.ink     ?? '#0E1330';
    const inkSoft = tokens?.inkSoft ?? '#3B4266';

    const pad  = panelPad(tokens);
    const svgW = CARD_W + pad;
    const svgH = CARD_H + pad;
    const cx   = CARD_W / 2;   // 430
    const cy   = CARD_H / 2;   // 110

    // ── stamp entrance ────────────────────────────────────────────────────
    const entK    = prog(t, 0, ENTRANCE_DUR);
    const popK    = pop(entK);
    const sc      = lerp(STAMP_SCALE_IN, 1.0, popK);   // 1.4 → ~0.92 → 1.0
    const rot     = lerp(STAMP_ROTATE_DEG, 0, popK);   // 6° → 0°
    const entOpac = clamp(entK * 3);                    // fast fade: 0 → 1 over first ~0.11 s

    // ── exit stamp-down (scale 1.0→1.1→0 over 8f) ───────────────────────
    // Phase 1 (frames 0–2, exitK 0→0.25): card expands 1.0→1.1 linearly.
    // Phase 2 (frames 2–8, exitK 0.25→1.0): card collapses 1.1→0 with easeIn.
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK     = prog(t, exitStart, EXIT_DUR);

    let finalScale;
    if (exitK > 0) {
      if (exitK <= EXIT_EXPAND_FRAC) {
        // Phase 1: linear expansion 1.0 → 1.1
        finalScale = n2(lerp(1.0, 1.1, exitK / EXIT_EXPAND_FRAC));
      } else {
        // Phase 2: easeIn collapse 1.1 → 0
        const collapseK = (exitK - EXIT_EXPAND_FRAC) / (1 - EXIT_EXPAND_FRAC);
        finalScale = n2(lerp(1.1, 0, easeIn(collapseK)));
      }
    } else {
      finalScale = n2(sc);
    }
    const finalOpacity = n2(entOpac * (1 - exitK));
    const svgRotate    = n2(exitK > 0 ? 0 : rot);

    // ── secondary CTA line ────────────────────────────────────────────────
    const secStart  = ENTRANCE_DUR + SECONDARY_DELAY;
    const secK      = prog(t, secStart, SECONDARY_SETTLE);
    const secSettle = settle(secK);
    const secOpacity = n2(secSettle);
    const secSlideY  = n2(lerp(22, 0, secSettle));

    // ── shimmer sweep ─────────────────────────────────────────────────────
    // Periodic gradient rect sweeps left→right from SHIMMER_START.
    const shimW = 120;
    let shimmerX = -200;
    if (t >= SHIMMER_START) {
      const shimPhase = ((t - SHIMMER_START) % SHIMMER_PERIOD) / SHIMMER_PERIOD;
      shimmerX = n2(shimPhase * (CARD_W + 160) - 80);
    }
    const shimmerRect = shimmerX > -110 && shimmerX < CARD_W + 90
      ? `<rect x="${shimmerX}" y="10" width="${shimW}" height="${CARD_H - 20}" fill="url(#cta-shim)"/>`
      : '';

    // ── panel background ─────────────────────────────────────────────────
    const filterId   = 'cta-sh';
    const filterDef  = panelFilterDef(tokens, filterId);
    const { beforeClip, background } = panelElements(tokens, {
      x: 0, y: 0, w: CARD_W, h: CARD_H, r: CORNER_R, seed: 0, filterId,
    });

    // ── clip path ────────────────────────────────────────────────────────
    const clipDef = `<clipPath id="cta-clip"><rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" rx="${CORNER_R}"/></clipPath>`;

    // ── shimmer gradient def ─────────────────────────────────────────────
    // gradientUnits="userSpaceOnUse": x1/x2 are in SVG user space (not bounding-box fractions),
    // so the gradient position shifts with shimmerX each frame — the band visually moves.
    const shimGradDef = `<linearGradient id="cta-shim" gradientUnits="userSpaceOnUse" `
      + `x1="${shimmerX}" y1="0" x2="${n2(shimmerX + shimW)}" y2="0">`
      + `<stop offset="0%" stop-color="white" stop-opacity="0"/>`
      + `<stop offset="50%" stop-color="white" stop-opacity="0.35"/>`
      + `<stop offset="100%" stop-color="white" stop-opacity="0"/>`
      + `</linearGradient>`;

    // ── accent stripe at top ─────────────────────────────────────────────
    const isNeo   = tokens?.panelKind === 'outline-offset';
    const ow      = isNeo ? (tokens?.outlineWidth ?? 8) : 0;
    const stripeX = ow;
    const stripeW = CARD_W - 2 * ow;
    const accentStripe = `<rect x="${stripeX}" y="${ow}" width="${stripeW}" height="6" rx="3" fill="${accent}"/>`;

    // ── non-neo border ───────────────────────────────────────────────────
    const border = isNeo
      ? ''
      : `<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" rx="${CORNER_R}" fill="none" stroke="${accent}" stroke-width="2.5"/>`;

    // ── main CTA text: "Comment 'KEYWORD'" with mixed font sizes ─────────
    // text-anchor="middle" centres the whole tspan run at x=cx.
    const mainY = 118;
    const mainText = `<text x="${n2(cx)}" y="${mainY}" font-family="Inter" font-weight="800" text-anchor="middle">`
      + `<tspan font-size="${BODY_FONT}" fill="${ink}">Comment ‘</tspan>`
      + `<tspan font-size="${KEYWORD_FONT}" fill="${accent}">${esc(keyword)}</tspan>`
      + `<tspan font-size="${BODY_FONT}" fill="${ink}">’</tspan>`
      + `</text>`;

    // ── secondary CTA line (slides up after delay) ────────────────────────
    const secY    = n2(175 + secSlideY);
    const secText = `<text x="${n2(cx)}" y="${secY}" font-family="Inter" font-weight="700" font-size="${SECONDARY_FONT}" fill="${inkSoft}" text-anchor="middle" opacity="${secOpacity}">${esc(ctaText)}</text>`;

    // ── outer group transform (pivot at card centre) ──────────────────────
    const transform = `translate(${n2(cx)},${n2(cy)}) rotate(${svgRotate}) scale(${finalScale}) translate(${n2(-cx)},${n2(-cy)})`;

    // ── SVG assembly ─────────────────────────────────────────────────────
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}${shimGradDef}</defs>`
      + `<g opacity="${finalOpacity}" transform="${transform}">`
      + beforeClip
      + `<g clip-path="url(#cta-clip)">`
      + background
      + accentStripe
      + border
      + shimmerRect
      + mainText
      + secText
      + `</g>`
      + `</g>`
      + `</svg>`;
  },

  // ── spans ─────────────────────────────────────────────────────────────────
  spans(d, params) {
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const secStart  = ENTRANCE_DUR + SECONDARY_DELAY;
    const secEnd    = secStart + SECONDARY_SETTLE;

    // Shimmer spans: one window per SHIMMER_PERIOD from SHIMMER_START until exitStart.
    const shimmerSpans = [];
    let st = SHIMMER_START;
    while (st < exitStart) {
      const se = Math.min(st + SHIMMER_PERIOD, exitStart);
      shimmerSpans.push([st, se]);
      st += SHIMMER_PERIOD;
    }

    return [
      [0,         ENTRANCE_DUR],  // stamp entrance
      [secStart,  secEnd],        // secondary CTA slides up
      [exitStart, d],             // exit stamp-down
      ...shimmerSpans,            // shimmer sweeps
    ];
  },
};
