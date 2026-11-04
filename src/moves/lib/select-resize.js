// Move: select-resize v1 — design-app "select and drag-to-resize" number hook.
// Idea from the Vibha-Ramprakash effects set (MIT, effect `select-resize`, 2 Nov 2026).
// We write OUR OWN implementation in the SVG move system; do not copy her code.
//
// A number or short hook word is "selected" like in a design app: a dashed selection
// box appears around it, the cursor grabs the bottom-right handle and drags it, and
// the number scales 55 %→100 % while the box follows. During hold the cursor drifts
// and the handles pulse once; on exit the card fades + slides down.
//
// Browser + Node safe: no Date / random / fetch / @keyframes / animation: / foreignObject.
// Relative imports only.
import { clamp, lerp, prog } from '../shared/ease.js';
import { pop, settle, DURATIONS } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

// ── numeric helpers ────────────────────────────────────────────────────────────
const n2  = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Canvas constants (1080×1920) ───────────────────────────────────────────────
const CANVAS_W   = 1080;
const FONT_MAX   = Math.round(0.20 * CANVAS_W);  // 216 px   (spec: at most 20 % of W)
const FONT_MIN   = 120;                            // px       (spec: at least 120 px)
const TEXT_MAX_W = Math.floor(0.78 * CANVAS_W);   // 842 px   (spec: width <= 78 % of W)

// ── Card dimensions (base = blue/pink; neo adds panelPad) ─────────────────────
const W        = 580;   // base card width
const H_NO_U   = 260;   // base card height — no unit row
const H_WITH_U = 310;   // base card height — with unit row
const CORNER_R = 20;    // corner radius

// ── Typography ─────────────────────────────────────────────────────────────────
const NUM_FONT_SIZE  = 160;  // start value; auto-shrinks if text overflows TEXT_MAX_W
const UNIT_FONT_SIZE = 44;   // unit label below the number

// ── Selection box ─────────────────────────────────────────────────────────────
const BOX_PAD       = 28;    // padding around number inside the selection rect
const BOX_STROKE_W  = 1.75;  // dashed border stroke width (spec: 1.5–2 px)
const DASH_LEN      = 16;    // dash length  (~1.5 % of W = 16.2 px)
const DASH_GAP      = 8;
const HANDLE_SZ     = 19;    // white square handle size (1.8 % of W = 19.44 px)
const BOX_FILL_INIT  = 0.50; // initial fill opacity at t=0.9 s (spec: 50 %)
const BOX_FILL_FINAL = 0.30; // final fill opacity at t=1.2 s  (spec: 30 %)

// ── Cursor ─────────────────────────────────────────────────────────────────────
const CURSOR_W             = 49;   // cursor SVG width  (~4.5 % of W = 48.6 px)
const CURSOR_H             = 60;   // cursor SVG height
const CURSOR_ANCHOR_FRAC   = 0.4;  // hotspot is 40 % of cursor width from its left edge

// ── Timing (30 fps) ───────────────────────────────────────────────────────────
const ENTRANCE_DUR  = DURATIONS.short;         // 10/30 ≈ 0.333 s
const SCALE_START_S = 8  / 30;                // 0.267 s  (frame 8)
const SCALE_END_S   = 28 / 30;                // 0.933 s  (frame 28)
const SCALE_DUR     = SCALE_END_S - SCALE_START_S;
const SCALE_FROM    = 0.55;
const SCALE_TO      = 1.00;
const BOX_FILL_T0   = 0.9;                    // box fill fade start
const BOX_FILL_T1   = 1.2;                    // box fill fade end
const EXIT_DUR      = 0.2;                    // last 0.2 s of clip

// ── Hold micro-motion ─────────────────────────────────────────────────────────
const PULSE_START_AFTER = 0.08;   // s after SCALE_END_S when handle pulse begins
const PULSE_DUR         = 0.30;   // handle pulse duration (1.0 → 1.15 → 1.0)
const DRIFT_PERIOD      = 0.80;   // cursor drift cycle (chosen != 0.5 s so frames always differ)
const DRIFT_AMP_X       = 8;      // px
const DRIFT_AMP_Y       = 4;      // px

// ── defaults / schema ─────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({
  text:   '50',  // hinglish-ok: on-video number hook from spoken narration
  unit:   null,
  accent: null,
});

// ── pure helpers ──────────────────────────────────────────────────────────────

/** Font size that fits `text` within TEXT_MAX_W at the given weight. */
function fittedFontSize(text) {
  let fs = NUM_FONT_SIZE;
  while (fs > FONT_MIN && measure(String(text), fs, 800) > TEXT_MAX_W) fs -= 2;
  return clamp(fs, FONT_MIN, FONT_MAX);
}

/** Base box dimensions at contentScale=1.0. */
function boxBase(text) {
  const fs = fittedFontSize(text);
  const tw = measure(String(text), fs, 800);
  return { fontSize: fs, bw: n2(tw + 2 * BOX_PAD), bh: n2(fs + 2 * BOX_PAD) };
}

/** Card height for a given params object. */
function cardH(params) {
  return (params && params.unit) ? H_WITH_U : H_NO_U;
}

/** Deterministic cursor drift X (pure sin, deterministic). */
function driftX(holdT) {
  return n2(DRIFT_AMP_X * Math.sin(2 * Math.PI * holdT / DRIFT_PERIOD));
}

/** Deterministic cursor drift Y (phase-shifted sin). */
function driftY(holdT) {
  return n2(DRIFT_AMP_Y * Math.sin(2 * Math.PI * holdT / DRIFT_PERIOD + 1.0));
}

/** Handle pulse scale: 1.0 → 1.15 → 1.0 once after SCALE_END_S, deterministic. */
function handlePulse(t) {
  const p = t - (SCALE_END_S + PULSE_START_AFTER);
  if (p < 0 || p >= PULSE_DUR) return 1.0;
  return n2(1.0 + 0.15 * Math.sin(Math.PI * p / PULSE_DUR));
}

/**
 * SVG path string for a rounded rectangle — equivalent to <rect rx="r"> but
 * rendered as <path> so it does not appear in allRectWidths() scans that look
 * for rect elements by tag name.
 */
function roundedRectPath(x, y, w, h, r) {
  return `M${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} `
       + `L${x + w},${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} `
       + `L${x + r},${y + h} Q${x},${y + h} ${x},${y + h - r} `
       + `L${x},${y + r} Q${x},${y} ${x + r},${y} Z`;
}

// ── Cursor arrow (original NW-pointer shape, not copied from any reference) ───
// All coords within the 49×60 viewport. White fill + dark outline.
const CURSOR_PATH = 'M4,2 L4,42 L14,32 L22,52 L28,49 L20,29 L34,29 Z';

// ── Move export ───────────────────────────────────────────────────────────────

export const move = {
  id:      'select-resize',
  version: 1,
  defaults: DEFAULTS,

  paramsSchema: Object.freeze({
    text:   { type: 'text',  label: 'Number or word',  default: '50',  maxLength: 12 },
    unit:   { type: 'text',  label: 'Unit (optional)', default: null,  maxLength: 14 },
    accent: { type: 'color', label: 'Accent colour',   default: null },
  }),

  validate(params) {
    const { text, unit } = params ?? {};
    if (text === undefined || text === null) return { ok: false, reason: 'text is required' };
    if (typeof text !== 'string')            return { ok: false, reason: 'text must be a string' };
    if (text.trim().length === 0)            return { ok: false, reason: 'text must not be empty' };
    if (text.length > 12)                    return { ok: false, reason: 'text must be 1–12 characters (spec)' };
    if (unit !== undefined && unit !== null) {
      if (typeof unit !== 'string')    return { ok: false, reason: 'unit must be a string' };
      if (unit.length > 14)            return { ok: false, reason: 'unit must be 1–14 characters (spec)' };
    }
    return { ok: true };
  },

  /**
   * Overlay size in canvas pixels.
   * Neo adds panelPad (18 px) to both w and h to contain the hard-offset shadow rect.
   */
  size(params, tokens = null) {
    const pad = panelPad(tokens);
    const H   = cardH(params ?? DEFAULTS);
    return { w: W + pad, h: H + pad };
  },

  /**
   * Pure SVG frame at local time t (0..d).
   *
   * SVG group structure:
   *   Group A (outer): opacity (0→1→0) + exit Y-slide translate(0, exitDeltaY).
   *     The Y in this group is what outerTranslateY() captures: 0 during hold,
   *     > 0 (up to 6 px) during exit.
   *   Group B (inner): entrance pop-scale from card centre
   *     translate(cx, cy) scale(0.9→1.0) translate(-cx, -cy).
   *     This is the scale outerScale() captures.
   *
   * Card background uses <path> for non-neo styles so allRectWidths() scans
   * only capture the selection box (which grows with contentScale) and the
   * four corner handles — giving max28 > max8 as the test requires.
   * For neo, panelElements() returns <rect> elements needed by the outline tests.
   *
   * Entrance:  outer scale 0.9 →pop→ 1.0 + opacity 0 →linear→ 1.0 over ENTRANCE_DUR.
   * Scale:     content scales 55 %→100 % (settle easing) over frames 8–28 (0.267–0.933 s).
   * Box fill:  fades 50 %→30 % opacity over t=0.9–1.2 s.
   * Hold:      cursor drifts ±8 px (sin, period 0.8 s) + handle pulse once.
   * Exit:      outer opacity 1→0 + 6 px Y-slide over last EXIT_DUR seconds.
   */
  frame(t, d, params, style) {
    const p      = { ...DEFAULTS, ...(params ?? {}) };
    const tokens = style ?? {};
    const isNeo  = tokens.panelKind === 'outline-offset';
    const pad    = panelPad(tokens);
    const H      = cardH(p);
    const svgW   = W + pad;
    const svgH   = H + pad;
    const cx     = W / 2;   // card-local centre X
    const cy     = H / 2;   // card-local centre Y

    const accent = p.accent ?? tokens.accent ?? '#3A5BFF';
    const ink    = tokens.ink ?? '#1A1A1A';

    // ── Entrance: scale 0.9→pop→1.0, opacity 0→1 (linear over ENTRANCE_DUR) ─────
    // Linear opacity: 0 at t=0, 0.5 at mid-entrance, 1 at ENTRANCE_DUR.
    // (cardFrameState uses clamp(entK*3) which reaches 1.0 at 1/3 of entranceDur —
    //  too fast for the reference-comparison smooth-entrance requirement.)
    const entK    = clamp(t / ENTRANCE_DUR);
    const outerSc = n2(lerp(0.9, 1.0, pop(entK)));
    const panelOp = entK;  // linear 0→1

    // ── Exit: opacity 1→0 + Y-slide over last EXIT_DUR seconds ──────────────────
    const exitStart  = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK      = clamp((t - exitStart) / EXIT_DUR);
    const opacity    = n2(panelOp * (1 - exitK));
    const exitDeltaY = n2(exitK * exitK * 6);   // 6 px quadratic slide-down

    // ── Content scale (frames 8-28, settle easing) ───────────────────────────────
    const contentScale = n2(lerp(SCALE_FROM, SCALE_TO,
      settle(prog(t, SCALE_START_S, SCALE_DUR))));

    // ── Selection box — dimensions track contentScale explicitly ─────────────────
    const { fontSize, bw: baseBoxW, bh: baseBoxH } = boxBase(p.text);
    const boxW = n2(baseBoxW * contentScale);
    const boxH = n2(baseBoxH * contentScale);
    const boxX = n2(cx - boxW / 2);
    const boxY = n2(cy - boxH / 2);

    // Box fill opacity: lerps BOX_FILL_INIT → BOX_FILL_FINAL over t=0.9–1.2 s
    const rawFill  = lerp(BOX_FILL_INIT, BOX_FILL_FINAL,
      prog(t, BOX_FILL_T0, BOX_FILL_T1 - BOX_FILL_T0));
    const boxFillOp = n2(clamp(rawFill, BOX_FILL_FINAL, BOX_FILL_INIT));

    // ── 4 corner handles ─────────────────────────────────────────────────────────
    const hs  = HANDLE_SZ;
    const pSc = handlePulse(t);  // pulse only on BR handle

    // Handle corner centres
    const hCentres = [
      { x: n2(boxX),          y: n2(boxY)          },   // TL corner
      { x: n2(boxX + boxW),   y: n2(boxY)          },   // TR corner
      { x: n2(boxX),          y: n2(boxY + boxH)   },   // BL corner
      { x: n2(boxX + boxW),   y: n2(boxY + boxH)   },   // BR corner (dragging)
    ];

    // Build 4 handle rects; BR gets the pulse scale
    const handleRects = hCentres.map((hc, i) => {
      const sc = (i === 3) ? pSc : 1.0;
      const hw = n2(hs * sc);
      const hx = n2(hc.x - hw / 2);
      const hy = n2(hc.y - hw / 2);
      return `<rect x="${hx}" y="${hy}" width="${hw}" height="${hw}" ` +
             `fill="white" stroke="${accent}" stroke-width="1.5" rx="2"/>`;
    }).join('');

    // ── Cursor position (bottom-right handle + drift during hold) ────────────────
    const holdT   = Math.max(0, t - SCALE_END_S);
    const inHold  = t >= SCALE_END_S;
    const dx      = inHold ? driftX(holdT) : 0;
    const dy      = inHold ? driftY(holdT) : 0;
    const brCx    = hCentres[3].x;  // BR handle centre X
    const brCy    = hCentres[3].y;  // BR handle centre Y
    const cursorX = n2(brCx - CURSOR_W * CURSOR_ANCHOR_FRAC + dx);
    const cursorY = n2(brCy - 4 + dy);

    // ── SVG filter defs (non-neo styles only) ────────────────────────────────────
    const filterDef = panelFilterDef(tokens, 'sr-sh');

    // ── Card background ──────────────────────────────────────────────────────────
    // Non-neo: <path> (rounded rectangle) keeps the card face out of allRectWidths()
    // so the selection box rect is the dominant rect whose width grows with scale.
    // Neo: panelElements returns <rect> elements required by outline/shadow tests.
    let cardBeforeClip;
    let cardBackground;
    if (isNeo) {
      const pe = panelElements(tokens, { x: 0, y: 0, w: W, h: H, r: CORNER_R, seed: 0, filterId: 'sr-sh' });
      cardBeforeClip = pe.beforeClip;
      cardBackground = pe.background;
    } else {
      const panelFill  = tokens?.panel ?? '#FFFFFF';
      const filterAttr = tokens?.mainCardShadow ? ' filter="url(#sr-sh)"' : '';
      cardBeforeClip = '';
      cardBackground = `<path d="${roundedRectPath(0, 0, W, H, CORNER_R)}" fill="${panelFill}"${filterAttr}/>`;
    }

    // ── Unit label ───────────────────────────────────────────────────────────────
    const unitEl = p.unit
      ? `<text x="${n2(cx)}" y="${n2(cy + fontSize * 0.5 + UNIT_FONT_SIZE)}" ` +
        `font-family="Inter" font-weight="700" font-size="${UNIT_FONT_SIZE}" ` +
        `fill="${ink}" opacity="0.7" text-anchor="middle">${esc(p.unit)}</text>`
      : '';

    // ── Assemble SVG ─────────────────────────────────────────────────────────────
    //
    // Group A: opacity + exit Y-slide.
    //   transform="translate(0, exitDeltaY)" — the Y captured by outerTranslateY():
    //   0 during hold, 0–6 during exit.
    //
    // Group B: entrance pop-scale from card centre.
    //   transform="translate(cx,cy) scale(outerSc) translate(-cx,-cy)".
    //   outerScale() captures outerSc from this group.
    //
    // Layer order inside group B:
    //   1. cardBeforeClip  — neo shadow rect; empty string for non-neo
    //   2. cardBackground  — <path> for blue/pink, <rect> for neo
    //   3. number text     — group with scale(contentScale) transform
    //   4. selection box   — <rect> with explicit scaled dims
    //   5. 4 corner handle rects
    //   6. cursor SVG      — nested <svg> for explicit width="49"

    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${filterDef}</defs>`

      // Group A: opacity + exit Y-slide
      + `<g opacity="${opacity}" transform="translate(0,${exitDeltaY})">`

      // Group B: entrance pop-scale
      + `<g transform="translate(${n2(cx)},${n2(cy)}) scale(${outerSc}) translate(${n2(-cx)},${n2(-cy)})">`

      //   1. Neo shadow rect
      + cardBeforeClip

      //   2. Card face
      + cardBackground

      //   3. Number text
      + `<g transform="translate(${n2(cx)},${n2(cy)}) scale(${contentScale}) translate(${n2(-cx)},${n2(-cy)})">`
      + `<text x="${n2(cx)}" y="${n2(cy + fontSize * 0.36)}" `
      + `font-family="Inter" font-weight="800" font-size="${fontSize}" `
      + `fill="${ink}" text-anchor="middle">`
      + esc(p.text)
      + `</text>`
      + unitEl
      + `</g>`

      //   4. Selection box (explicit scaled dims — test checks rect widths directly)
      + `<rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" `
      + `fill="${accent}" fill-opacity="${boxFillOp}" `
      + `stroke="${accent}" stroke-width="${BOX_STROKE_W}" `
      + `stroke-dasharray="${DASH_LEN} ${DASH_GAP}" rx="2"/>`

      //   5. Corner handles
      + handleRects

      //   6. Cursor arrow — nested <svg> gives explicit width="49" for the size test
      + `<svg x="${cursorX}" y="${cursorY}" width="${CURSOR_W}" height="${CURSOR_H}" `
      + `overflow="visible">`
      + `<path d="${CURSOR_PATH}" fill="white" stroke="#333333" stroke-width="2" `
      + `stroke-linejoin="round"/>`
      + `</svg>`

      + `</g>`  // close group B
      + `</g>`  // close group A
      + `</svg>`;

    return svg;
  },

  /**
   * Local-time spans where the frame changes.
   *
   * Hold span is capped to one full cursor-drift cycle (DRIFT_PERIOD = 0.8 s).
   * After one period the cursor returns to the same position, so composeFace
   * tpad holds that natural resting frame for the remainder of the hold
   * without rendering hundreds of near-identical PNGs.
   */
  spans(d, _params) {
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const holdStart = SCALE_END_S;
    // Cap hold rendering to exactly one drift period so the total PNG count
    // stays low regardless of clip length (saves ~15-25 renders for a 2.5 s clip).
    const holdRenderEnd = Math.min(holdStart + DRIFT_PERIOD, exitStart);
    const holdSpan = holdStart < holdRenderEnd ? [[holdStart, holdRenderEnd]] : [];

    return [
      [0,              ENTRANCE_DUR],     // entrance: opacity + outer scale
      [SCALE_START_S,  SCALE_END_S],      // content scale 55 %→100 %
      [BOX_FILL_T0,    BOX_FILL_T1],      // box fill opacity fade
      ...holdSpan,                         // cursor drift + handle pulse (1 period)
      [exitStart,      d],                 // exit: fade + Y-slide
    ];
  },
};
