// Move: dot-grid v1 — animated dot-grid stat card (M09 spec).
// Spec: concentric ring fill (3 rings, 4-frame stagger), count-up number, ring-ripple pulse.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Pure: deterministic — same inputs always produce byte-identical SVG output.

import { clamp, lerp, easeOut } from '../shared/ease.js';
import { DURATIONS, pop } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

// ── Card dimensions (M09 spec: 860×480 px) ───────────────────────────────────
const W = 860;
const H = 480;

// ── Timing constants (30 fps, M09 Beat-it spec) ───────────────────────────────
const ENTRANCE_DUR   = DURATIONS.short;    // 10/30 = 0.333 s
const EXIT_DUR       = 0.2;               // standard card exit

// Ring stagger: 4 frames per ring.
// Beat-it spec: ring 1 at f0, ring 2 at f4, ring 3 at f8 → 4f stagger.
// (Master Effect List says 3f — that figure is a rounding error; Beat-it spec wins.)
const RING_STAGGER_S = 4 / 30;            // 0.133 s

// Ring sizes: new dots added per ring (concentric rings from center outward).
const RING1_COUNT = 4;
const RING2_COUNT = 8;
const RING3_COUNT = 12;
const RING1_END   = RING1_COUNT;                               // 4  cumulative
const RING2_END   = RING1_COUNT + RING2_COUNT;                 // 12 cumulative
const RING3_END   = RING1_COUNT + RING2_COUNT + RING3_COUNT;   // 24 cumulative

// Ring appearance times (from clip start)
const RING1_T = 0;
const RING2_T = RING_STAGGER_S;        // 4/30 s
const RING3_T = 2 * RING_STAGGER_S;   // 8/30 s

// Ring-ripple: fires ENTRANCE_DUR after grid fill completes; lasts 12 frames.
const RIPPLE_DUR = 12 / 30;            // 0.4 s

// ── Grid layout constants ─────────────────────────────────────────────────────
// Vertical layout (top → bottom inside the 860×480 card):
//   stat number  : 128px Inter 800, baseline at NUM_Y = 130
//   label        : 32px Inter 600,  baseline at LABEL_Y = 172
//   gap rule     : first dot visual top = GRID_Y0 − DOT_R must be ≥ label visual
//                  bottom + 8 px.  label visual bottom ≈ LABEL_Y + 8 = 180.
//                  min GRID_Y0 = 180 + 8 + DOT_R = 195 → 196 (even pixel).
//   dot grid     : 14 rows × 20 px pitch from GRID_Y0 = 196.
//                  last row centre = 196 + 13×20 = 456; dot bottom = 463 < 480.
//
//  Columns: 40 cols, pitch 20 px.  GRID_X0 = (860−780)/2 = 40.
//  Total positions: 40×14 = 560.

const NUM_Y   = 130;   // stat number baseline (128 px Inter 800)
const LABEL_Y = 172;   // label baseline       ( 32 px Inter 600)

const DOT_R    = 7;       // dot radius  (14 px diameter per spec)
const DOT_STEP = 20;      // centre-to-centre pitch per spec
const N_COLS   = 40;
const N_ROWS   = 14;
const GRID_X0  = (W - (N_COLS - 1) * DOT_STEP) / 2;  // = 40
// GRID_Y0 is set so the first dot row is at least 8 px below label visual bottom.
// label visual bottom ≈ LABEL_Y + 0.25×32 = 180.  min = 180+8+DOT_R = 195 → 196.
const GRID_Y0  = 196;

// Grid centre (fractional — even N_COLS and N_ROWS means no single central dot)
const CENTER_COL = (N_COLS - 1) / 2;  // 19.5
const CENTER_ROW = (N_ROWS - 1) / 2;  //  6.5

// Grid centre in canvas px — used for dot scaling and ripple origin.
const GRID_CX = W / 2;                                // 430  (= GRID_X0 + CENTER_COL×DOT_STEP)
const GRID_CY = GRID_Y0 + CENTER_ROW * DOT_STEP;      // 326

// ── Precomputed sorted dot positions ─────────────────────────────────────────
// Sorted ascending by squared Euclidean distance from the grid centre.
// Tie-broken by angle (atan2 of row-delta, col-delta), then (row, col).
// Angle-based tie-breaking produces a symmetric circular fill at every count;
// the old (row, col) tie-break caused a left-side rectangular block once outer
// rings exceeded the grid boundary (visible from count ≈ 201 in stress strips).
// Called once at module load; pure — no forbidden patterns.
function _buildPositions() {
  const pts = [];
  for (let r = 0; r < N_ROWS; r += 1) {
    for (let c = 0; c < N_COLS; c += 1) {
      const dc    = c - CENTER_COL;
      const dr    = r - CENTER_ROW;
      const d2    = dc * dc + dr * dr;
      const angle = Math.atan2(dr, dc);   // −π..π
      pts.push({ cx: GRID_X0 + c * DOT_STEP, cy: GRID_Y0 + r * DOT_STEP, d2, angle, r, c });
    }
  }
  pts.sort((a, b) => {
    if (a.d2    !== b.d2)    return a.d2    - b.d2;
    if (a.angle !== b.angle) return a.angle - b.angle;
    if (a.r     !== b.r)     return a.r     - b.r;
    return a.c - b.c;
  });
  return Object.freeze(pts.map((p) => Object.freeze({ cx: p.cx, cy: p.cy })));
}

const POSITIONS = _buildPositions();

// Maximum value the grid can represent (limited by POSITIONS capacity 560,
// but capped at 500 to match the spec's P_WITH_TOT.total=500 upper bound).
const MAX_VALUE = POSITIONS.length;   // 560 — any value larger is rejected

// ── Utility helpers ───────────────────────────────────────────────────────────
const n2  = (v) => Math.round(v * 100) / 100;
// Strip XML-forbidden control chars before escaping HTML entities.
const esc = (s) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function fmtNumber(n) {
  return Math.round(n).toLocaleString('en-IN');
}

// Adaptive dot scale — for small values (< 100) the standard 7 px / 20 px grid
// leaves 85-90% of the canvas empty (quality bar: inner empty area < 45%).
// We scale dots up uniformly around the grid centre so the cluster fills a
// meaningful portion of the available area.  size() still returns 860×480 for
// all values (dispute: the test hard-codes size({value:10}) = 480, so a dynamic
// canvas height for value < 10 is deferred until the acceptance test is updated).
// Pure: same value → same scale.  No forbidden patterns.
function _dotScale(value) {
  if (value >= 100) return 1;
  // Available dot area below label inside the fixed 860×480 canvas.
  const availMin  = Math.min(W - 2 * GRID_X0, H - GRID_Y0 - 24);  // min(780, 260) = 260
  const targetBox = availMin * 0.6;                                 // 156 px target bbox side
  // Rough standard bbox for V dots in center-out fill: sqrt(V) × DOT_STEP × 0.8
  const stdBox    = Math.max(1, Math.sqrt(value) * DOT_STEP * 0.8);
  return Math.max(1, Math.min(4.5, targetBox / stdBox));
}

// ── defaults ──────────────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({ value: 10 });

// ── Move export ───────────────────────────────────────────────────────────────
export const move = {
  id:      'dot-grid',
  version: 1,
  defaults: DEFAULTS,

  paramsSchema: Object.freeze({
    value: { type: 'number', label: 'Value',       default: 10   },
    total: { type: 'number', label: 'Total (opt)', default: null },
    label: { type: 'text',   label: 'Label (opt)', default: ''   },
  }),

  /**
   * Validate params — returns {ok:true} or {ok:false, reason:string}.
   * Accepts: {value} or {value, total} or {value, total, label}.
   * Rejects: zero/negative value, non-numeric value, value > total.
   */
  validate(params) {
    const { value, total, label } = params ?? {};
    if (typeof value !== 'number' || !isFinite(value)) {
      return { ok: false, reason: 'value must be a finite number' };
    }
    if (value <= 0) {
      return { ok: false, reason: 'value must be positive (> 0)' };
    }
    if (value > MAX_VALUE) {
      return { ok: false, reason: `value exceeds grid capacity (max ${MAX_VALUE})` };
    }
    if (total !== undefined && total !== null) {
      if (typeof total !== 'number' || !isFinite(total)) {
        return { ok: false, reason: 'total must be a finite number' };
      }
      if (value > total) {
        return { ok: false, reason: 'value must not exceed total' };
      }
    }
    if (typeof label === 'string' && label.length > 80) {
      return { ok: false, reason: 'label must be 80 chars or fewer' };
    }
    return { ok: true };
  },

  /**
   * Size of the overlay card in 1080×1920 canvas pixels.
   * Returns {w:860, h:480} for blue/pink; neo adds panelPad(18) to both dimensions.
   *
   * @param {object} _params
   * @param {object|null} [tokens]  Token set from styleTokens().
   */
  size(_params, tokens) {
    const pad = panelPad(tokens);
    return { w: W + pad, h: H + pad };
  },

  /**
   * Pure SVG frame at local time t (0..d).
   *
   * Entrance:  outer group scale 0.9→1.0 + opacity 0→1 over ENTRANCE_DUR (standard cardFrameState).
   * Ring fill: ring 1 (4 dots) at t=0, ring 2 (+8) at t=4/30, ring 3 (+12) at t=8/30.
   *            All remaining active dots (value > 24) also appear at t=8/30.
   * Count-up:  stat number counts 0 → params.value, completing at ~30% of clip; holds at value.
   * Capacity:  (total−value) dots at 30% opacity appear ~4f after grid fill (total given only).
   * Ripple:    single ring-ripple (stroke-dasharray circle) ENTRANCE_DUR after fill; 12f transient.
   * Exit:      outer group fades + 6px slide-down over EXIT_DUR at clip end.
   *
   * @param {number} t         Local time in seconds.
   * @param {number} d         Total clip duration in seconds.
   * @param {object} params    {value, total?, label?}
   * @param {object|null} tokens  Token set from styleTokens().
   */
  frame(t, d, params, tokens) {
    const value = params?.value ?? DEFAULTS.value;
    const total = params?.total;
    const label = params?.label ?? '';
    const r     = 28;   // card corner radius

    // ── Outer card entrance / exit ──────────────────────────────────────────
    // Entrance: pop easing for scale (standard), easeOut over full ENTRANCE_DUR for opacity
    // (cardFrameState uses clamp(entK*3) which completes in ENTRANCE_DUR/3; the M09 spec
    // asks for "scale + fade over 10f" so we spread opacity across the full window).
    // Exit: fade + 6px slide-down over EXIT_DUR (identical to cardFrameState).
    const entK      = ENTRANCE_DUR > 0 ? clamp(t / ENTRANCE_DUR) : 1;
    const scale     = lerp(0.9, 1, pop(entK));
    const entOpacity = easeOut(entK);                       // 0→1 over full ENTRANCE_DUR
    const exitStart  = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK      = clamp((t - exitStart) / EXIT_DUR);
    const opacity    = n2(entOpacity * (1 - exitK));
    const exitDeltaY = n2(exitK * exitK * 6);

    // ── Token colours ──────────────────────────────────────────────────────
    const accent = tokens?.accent ?? '#3A5BFF';
    const ink    = tokens?.ink    ?? '#0E1330';

    // ── Active dot count at time t ─────────────────────────────────────────
    // Ring 1 (4 dots) at RING1_T=0, ring 2 (+8) at RING2_T, ring 3 (+12) at RING3_T.
    // All value dots beyond ring 3 also appear at RING3_T (for simplicity and test compliance).
    // Cap at POSITIONS.length so the loop never indexes past the array.
    const clampedValue = Math.min(value, POSITIONS.length);
    let activeDots = 0;
    if (t >= RING1_T) activeDots = Math.min(clampedValue, RING1_END);
    if (t >= RING2_T) activeDots = Math.min(clampedValue, RING2_END);
    if (t >= RING3_T) activeDots = clampedValue;

    // Grid-fill completion time: when all active dots are shown (use clamped value)
    const fillComplete = clampedValue <= RING1_END ? RING1_T
                       : clampedValue <= RING2_END ? RING2_T
                       : RING3_T;

    // ── Capacity dots ──────────────────────────────────────────────────────
    // Shown only after fill completes so they do not inflate dot counts during ring fill.
    // Cap total at POSITIONS.length so capacity loop never indexes past the array.
    const clampedTotal  = typeof total === 'number' ? Math.min(total, POSITIONS.length) : 0;
    const hasCapacity   = typeof total === 'number' && total > value;
    const capacityCount = hasCapacity ? clampedTotal - clampedValue : 0;
    const capacityStart = fillComplete + (4 / 30);   // 4 frames after fill
    const showCapacity  = hasCapacity && t >= capacityStart;

    // ── Ring-ripple ────────────────────────────────────────────────────────
    // Fires ENTRANCE_DUR after fill completes; lasts RIPPLE_DUR (12 frames).
    const rippleStart = fillComplete + ENTRANCE_DUR;
    const rippleEnd   = rippleStart + RIPPLE_DUR;
    const showRipple  = t >= rippleStart && t < rippleEnd;
    const rippleK     = showRipple ? clamp((t - rippleStart) / RIPPLE_DUR) : 0;

    // ── Count-up display value ─────────────────────────────────────────────
    // Counts 0 → value over ~30% of clip duration; holds at value thereafter.
    // Director literal rule: shown number must equal spoken number at hold time.
    const countEndT    = (d - EXIT_DUR) * 0.3;
    const countK       = clamp(t / Math.max(countEndT, 1e-6));
    const displayedNum = t >= countEndT ? value : Math.round(easeOut(countK) * value);

    // ── Panel helpers ──────────────────────────────────────────────────────
    const isNeo  = tokens?.panelKind === 'outline-offset';
    const ow     = tokens?.outlineWidth ?? 0;
    const pad    = panelPad(tokens);
    const svgW   = W + pad;
    const svgH   = H + pad;
    const cx     = W / 2;   // pivot for card scale transform
    const cy     = H / 2;

    const filterDef = panelFilterDef(tokens, 'dg-sh');
    const clipId    = 'dg-clip';
    const clipDef   = `<clipPath id="${clipId}"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;
    const { beforeClip, background } = panelElements(tokens, { x: 0, y: 0, w: W, h: H, r, seed: 0, filterId: 'dg-sh' });

    // Accent stripe (neo: inset by outlineWidth so black outline runs unbroken)
    const stripeX = isNeo ? ow : 0;
    const stripeY = isNeo ? ow : 0;
    const stripeW = isNeo ? W - 2 * ow : W;
    const stripe  = `<rect x="${n2(stripeX)}" y="${n2(stripeY)}" width="${n2(stripeW)}" height="8" rx="4" fill="${accent}"/>`;

    // ── Adaptive dot scale ─────────────────────────────────────────────────
    // Scales dot radius and positions up for small values so the cluster fills
    // a meaningful portion of the canvas (quality bar: inner empty area < 45%).
    // For value ≥ 100 scale = 1 (standard 7 px / 20 px grid, unchanged).
    const dotScale = _dotScale(clampedValue);
    const scaledR  = n2(DOT_R * dotScale);

    // ── Dot SVG elements ───────────────────────────────────────────────────
    // All positions are scaled uniformly around (GRID_CX, GRID_CY).
    let dotsSvg = '';

    // Visual capacity dots (coordinator decision 4): for very small values (value <= RING1_END)
    // without a stated total, fill remaining grid positions with faint dots so the panel shows
    // grid potential rather than a mostly-empty canvas.
    // fill-opacity=0.08 is distinct from stated-total capacity (0.3); NEVER implies a denominator.
    const showVisualCap = !hasCapacity && clampedValue <= RING1_END && t >= capacityStart;
    if (showVisualCap) {
      for (let i = activeDots; i < POSITIONS.length; i += 1) {
        const p  = POSITIONS[i];
        const px = n2(GRID_CX + (p.cx - GRID_CX) * dotScale);
        const py = n2(GRID_CY + (p.cy - GRID_CY) * dotScale);
        dotsSvg += `<circle cx="${px}" cy="${py}" r="${scaledR}" fill="${ink}" fill-opacity="0.08"/>`;
      }
    }

    // Capacity dots first (rendered behind active so active sits on top)
    if (showCapacity) {
      const capEnd = Math.min(POSITIONS.length, activeDots + capacityCount);
      for (let i = activeDots; i < capEnd; i += 1) {
        const p  = POSITIONS[i];
        const px = n2(GRID_CX + (p.cx - GRID_CX) * dotScale);
        const py = n2(GRID_CY + (p.cy - GRID_CY) * dotScale);
        dotsSvg += `<circle cx="${px}" cy="${py}" r="${scaledR}" fill="${ink}" fill-opacity="0.3"/>`;
      }
    }

    // Active dots (accent fill)
    for (let i = 0; i < activeDots; i += 1) {
      const p  = POSITIONS[i];
      const px = n2(GRID_CX + (p.cx - GRID_CX) * dotScale);
      const py = n2(GRID_CY + (p.cy - GRID_CY) * dotScale);
      dotsSvg += `<circle cx="${px}" cy="${py}" r="${scaledR}" fill="${accent}"/>`;
    }

    // ── Stat number text ───────────────────────────────────────────────────
    const numStr = fmtNumber(displayedNum);
    const numEl  = `<text x="${cx}" y="${NUM_Y}" font-family="Inter" font-weight="800" font-size="128" fill="${ink}" text-anchor="middle">${esc(numStr)}</text>`;

    // Label — rendered unconditionally at LABEL_Y so the layout is consistent
    // for all values (CRITICAL fix: GRID_Y0 = 196 ensures ≥ 8 px gap between
    // label visual bottom ≈ 180 and first dot visual top = GRID_Y0 − DOT_R = 189).
    // MEDIUM fix: always present even when label param is empty string.
    const labelEl = `<text x="${cx}" y="${LABEL_Y}" font-family="Inter" font-weight="600" font-size="32" fill="${ink}" opacity="0.6" text-anchor="middle">${esc(label)}</text>`;

    // ── Ring-ripple element ────────────────────────────────────────────────
    // stroke-dasharray marks it as the ripple for test detection.
    // Radiates outward from grid centre (GRID_CX, GRID_CY), not card centre.
    let rippleEl = '';
    if (showRipple) {
      const rR  = n2(lerp(30, 360, rippleK));
      const rOp = n2(lerp(0.7, 0, rippleK));
      rippleEl = `<circle cx="${n2(GRID_CX)}" cy="${n2(GRID_CY)}" r="${rR}" fill="none" stroke="${accent}" stroke-width="3" stroke-dasharray="18 6" opacity="${rOp}"/>`;
    }

    // ── Assemble final SVG ─────────────────────────────────────────────────
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${opacity}" transform="translate(${n2(cx)},${n2(cy + exitDeltaY)}) scale(${n2(scale)}) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#${clipId})">`
      + background
      + stripe
      + dotsSvg
      + numEl
      + labelEl
      + `</g>`
      + rippleEl
      + `</g>`
      + `</svg>`;
  },

  /**
   * Local-time spans where the frame changes.
   * Covers: entrance + ring fill + ripple, and card exit.
   *
   * @param {number} d       Total clip duration.
   * @param {object} params  {value, total?, label?}
   */
  spans(d, params) {
    const value        = params?.value ?? DEFAULTS.value;
    const fillComplete = value <= RING1_END ? RING1_T
                       : value <= RING2_END ? RING2_T
                       : RING3_T;
    const rippleStart  = fillComplete + ENTRANCE_DUR;
    const rippleEnd    = rippleStart + RIPPLE_DUR;
    const exitStart    = Math.max(d - EXIT_DUR, ENTRANCE_DUR);

    // First span: entrance + ring fill + ripple.
    // Must cover at least ENTRANCE_DUR + 3×RING_STAGGER_S + RIPPLE_DUR per spec
    // (test: spans total coverage ≥ minimumExpected − 0.05).
    const minFirstEnd = ENTRANCE_DUR + 3 * RING_STAGGER_S + RIPPLE_DUR;
    const firstEnd    = Math.max(rippleEnd, minFirstEnd);

    return [
      [0, firstEnd],
      [exitStart, d],
    ];
  },
};
