// Move: chapter-dots v2 — SVG chapter progress dots (M10).
// N dots (min 16 px diameter). Active dot expands to a 40×16 px pill over 8f Pop.
// On advance (current > 1): previous dot shrinks over 8f Settle; new dot starts 2f later.
// Final dot (current=total): 4-particle firework burst 12f after expansion, fades in 8f.
// Position: y=24 (top edge), x-centred at 540 — fits entirely within caption zone (0–160 px).
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Spec: AI-PopUp-review/178-EFFECTS-CATALOGUE/CATALOGUE.md → M10 chapter-dots
// Quality flaw F14 fix: original dots were 4–5 px (invisible in motion) → now 16 px minimum.
//
// v2 fixes (release/motion-b1 coordinator review):
//   a: advance timing — prev shrink + new expand start AFTER card entrance settles (DURATIONS.short),
//      not at t=0 while card is still fading in; keeps 2f stagger
//   b: spark particles r=4 (8px diam), travel CANVAS_H/2+35px outside card outline;
//      drawn outside clip group so they're visible beyond card boundary;
//      SPARK_MARGIN=40 added to canvas on all 4 sides so nothing clips
import { lerp, prog, easeOut } from '../shared/ease.js';
import { pop, settle, cardFrameState, DURATIONS } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

const n2 = (v) => Math.round(v * 100) / 100;

// ── Spec constants (30 fps) ───────────────────────────────────────────────────
const FPS             = 30;
const ENTRANCE_DUR    = DURATIONS.short;    // 10f = 0.333 s — pill expansion using Pop easing
const SETTLE_DUR      = DURATIONS.short;    // 10f = 0.333 s — previous pill shrink using Settle
const EXIT_DUR        = 0.2;               // seconds — card exit fade + 6 px slide-down
const ADVANCE_STAGGER = 2 / FPS;           // 2f  = 0.067 s — new dot starts 2f after old starts shrinking
const SPARK_DELAY     = 12 / FPS;          // 12f = 0.400 s — firework fires after the last dot expands
const SPARK_FADE      = 8 / FPS;           // 8f  = 0.267 s — firework particles fade out

// ── Geometry ─────────────────────────────────────────────────────────────────
const DOT_DIAMETER    = 16;                // px — spec minimum (flaw F14: was 4 px)
const DOT_RADIUS      = DOT_DIAMETER / 2; // 8 px
const DOT_GAP         = 12;               // px gap between dot centres
const PILL_W          = 40;               // px — active dot full-expansion width
const PILL_H          = DOT_DIAMETER;     // 16 px — pill height equals dot diameter
const CANVAS_H        = 48;               // px — card content canvas height
const H_PAD           = 36;              // px — horizontal side padding (each side)
// Note: for any N, firstDotCx = 44 px (proven below; kept as a formula for clarity).
// canvasW(N) = 28N + 60 => cx = 14N + 30; rowW/2 = 14N - 6; firstDotCx = cx - rowW/2 + 8 = 44.

// ── Spark margin: padding on all 4 sides so spark particles exit card boundary ──
// Particles travel up to CANVAS_H/2 + 35 = 59px from card centre → 35px outside edge.
// SPARK_MARGIN=40 absorbs up to 40px overshoot; all particles stay within SVG canvas.
const SPARK_MARGIN = 40;

// Pixel width of a row of N dots at the spec geometry.
function dotRowWidth(n) {
  return n * DOT_DIAMETER + (n - 1) * DOT_GAP; // = 28N - 12
}

// ── Move export ───────────────────────────────────────────────────────────────

export const move = {
  id: 'chapter-dots',
  version: 2,
  defaults: Object.freeze({ current: 1, total: 5 }),
  paramsSchema: Object.freeze({
    current: { type: 'number', label: 'Current chapter', default: 1, min: 1 },
    total:   { type: 'number', label: 'Total chapters',  default: 5, min: 1 },
  }),

  validate(params) {
    const { current, total } = params ?? {};
    if (!Number.isInteger(current) || current < 1) {
      return { ok: false, reason: 'current chapter number ek ya zyada hona chahiye (positive integer >= 1)' };
    }
    if (!Number.isInteger(total) || total < 1) {
      return { ok: false, reason: 'total chapters ek ya zyada hona chahiye (positive integer >= 1)' };
    }
    if (total > 20) {
      return { ok: false, reason: 'total chapters 20 se zyada nahi ho sakta — director cap 20 hai (total must be <= 20)' };
    }
    if (current > total) {
      return { ok: false, reason: 'current chapter number total se zyada nahi ho sakta (current must be <= total)' };
    }
    return { ok: true };
  },

  // size() returns the SVG canvas dimensions.
  // Includes SPARK_MARGIN on all 4 sides so spark particles that travel outside the
  // card boundary are not clipped.  Neo adds panelPad (18 px) on top of that.
  size(params, tokens = null) {
    const n       = params?.total ?? move.defaults.total;
    const canvasW = dotRowWidth(n) + H_PAD * 2;
    const pad     = panelPad(tokens);
    return { w: canvasW + 2 * SPARK_MARGIN + pad, h: CANVAS_H + 2 * SPARK_MARGIN + pad };
  },

  // frame() is pure: same inputs always produce byte-identical SVG.
  frame(t, d, params, tokens = null) {
    const { current, total } = { ...move.defaults, ...params };
    const n      = total;
    const accent = tokens?.accent ?? '#3A5BFF';
    const ink    = tokens?.ink    ?? '#0E1330';
    const pad    = panelPad(tokens);

    const canvasW = dotRowWidth(n) + H_PAD * 2;
    const svgW    = canvasW + 2 * SPARK_MARGIN + pad;
    const svgH    = CANVAS_H + 2 * SPARK_MARGIN + pad;

    // Pivot at centre of the CARD CONTENT area (not the full SVG canvas with margin+pad).
    const cx = canvasW / 2;
    const cy = CANVAS_H / 2; // = 24 px

    // Shared card entrance/exit: scale 0.9 → pop → 1.0, opacity 0→1; exit: fade + 6px slide-down.
    const { opacity, scale, exitDeltaY } = cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);

    // Dot x-centres are spaced 28 px apart; firstDotCx = 44 for all N (see formula above).
    const rowW       = dotRowWidth(n);
    const firstDotCx = cx - rowW / 2 + DOT_RADIUS; // always 44 px

    // Active dot pill expansion (v2 timing):
    //   current=1 → expansion starts at t=0 (card entrance).
    //   current>1 → card entrance plays first (ENTRANCE_DUR); advance starts after card settles:
    //               previous dot shrinks at t=ENTRANCE_DUR, new dot starts 2f (ADVANCE_STAGGER) later.
    //   This ensures viewers see the full card before the advance animation begins.
    const prevShrinkStart = current > 1 ? ENTRANCE_DUR : 0;
    const expandStart     = current > 1 ? ENTRANCE_DUR + ADVANCE_STAGGER : 0;
    const expandK         = prog(t, expandStart, ENTRANCE_DUR);
    const activePillW     = lerp(DOT_DIAMETER, PILL_W, pop(expandK));

    // Previous dot shrink (settle easing, starts at prevShrinkStart).
    const prevPillW = current > 1
      ? lerp(PILL_W, DOT_DIAMETER, settle(prog(t, prevShrinkStart, SETTLE_DUR)))
      : DOT_DIAMETER;

    // Render each dot (dots-only, no spark — spark is rendered outside the clip group).
    let dotContent = '';
    for (let i = 0; i < n; i++) {
      const dotIdx    = i + 1;
      const rawDotCx  = firstDotCx + i * (DOT_DIAMETER + DOT_GAP);
      const dotCy     = cy; // = 24

      if (dotIdx === current) {
        // Active dot: a pill that expands from circle width to PILL_W using Pop easing.
        const pw = n2(activePillW);
        const px = n2(rawDotCx - activePillW / 2);
        const py = n2(dotCy - PILL_H / 2);
        dotContent += `<rect x="${px}" y="${py}" width="${pw}" height="${PILL_H}" rx="${PILL_H / 2}" fill="${accent}"/>`;
      } else if (dotIdx === current - 1 && current > 1) {
        // Previous dot: pill shrinking back to circle width using Settle easing.
        const pw = n2(prevPillW);
        const px = n2(rawDotCx - prevPillW / 2);
        const py = n2(dotCy - PILL_H / 2);
        dotContent += `<rect x="${px}" y="${py}" width="${pw}" height="${PILL_H}" rx="${PILL_H / 2}" fill="${ink}" fill-opacity="0.4"/>`;
      } else {
        // Inactive dot: full circle at spec diameter (>= 16 px, fixing flaw F14).
        dotContent += `<circle cx="${n2(rawDotCx)}" cy="${dotCy}" r="${DOT_RADIUS}" fill="${ink}" fill-opacity="0.4"/>`;
      }
    }

    // Completion firework: only on the final chapter dot (current === total).
    // 4 particles (r=4 px = 8px diameter) shoot outward at 45°/135°/225°/315° using easeOut,
    // travelling CANVAS_H/2 + 35px from centre (35px outside the card outline), then fade.
    // Particles are drawn OUTSIDE the clip group so they show beyond the card boundary.
    // Positions are deterministic — no Math.random.
    let sparkSvg = '';
    if (current === total) {
      const sparkStart = expandStart + ENTRANCE_DUR + SPARK_DELAY;
      const sparkK     = prog(t, sparkStart, SPARK_FADE);
      if (sparkK > 0 && sparkK < 1) {
        const sparkOpacity = n2(1 - sparkK);
        const rawActiveCx  = firstDotCx + (current - 1) * (DOT_DIAMETER + DOT_GAP);
        // easeOut: particles shoot out fast then decelerate — natural firework feel.
        // Max travel = CANVAS_H/2 + 35 = 59px from card centre → 35px outside top/bottom edge.
        const outDist = n2((CANVAS_H / 2 + 35) * easeOut(sparkK));
        // Diagonal directions: NE, NW, SW, SE (each a 45° unit vector).
        // Cardinal left/right sit at the pill's y-centre, making those particles
        // invisible against the accent fill. Diagonal vectors move each particle in both
        // X and Y, so all four clear the pill bounding box and show against the card.
        const SQ2  = Math.SQRT2 / 2; // ≈ 0.707
        const dirs = [[SQ2, -SQ2], [-SQ2, -SQ2], [-SQ2, SQ2], [SQ2, SQ2]]; // NE NW SW SE
        for (const [dx, dy] of dirs) {
          const px = n2(rawActiveCx + dx * outDist);
          const py = n2(cy + dy * outDist);
          sparkSvg += `<circle cx="${px}" cy="${py}" r="4" fill="${accent}" opacity="${sparkOpacity}"/>`;
        }
      }
    }

    // Panel helpers: card background (neo outline+shadow, blue/pink white+feDropShadow).
    const filterId = 'cd-sh';
    const filterDef = panelFilterDef(tokens, filterId);
    const cardR = PILL_H / 2; // 8 px — pill corner radius matches the active dot
    const { beforeClip, background } = panelElements(tokens, {
      x: 0, y: 0, w: canvasW, h: CANVAS_H, r: cardR, seed: 0, filterId,
    });
    const clipDef = `<clipPath id="cd-clip"><rect x="0" y="0" width="${canvasW}" height="${CANVAS_H}" rx="${cardR}"/></clipPath>`;

    // Outer group pivot: card content centre in SVG space = (SPARK_MARGIN + cx, SPARK_MARGIN + cy).
    // Chip-local (0,0) maps to SVG (SPARK_MARGIN, SPARK_MARGIN) so the card sits inside the margin.
    const svgCX = n2(SPARK_MARGIN + cx);
    const svgCY = n2(SPARK_MARGIN + cy + exitDeltaY);

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${opacity}" transform="translate(${svgCX},${svgCY}) scale(${n2(scale)}) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#cd-clip)">${background}${dotContent}</g>`
      + sparkSvg
      + `</g>`
      + `</svg>`;
  },

  // spans() returns [[start, end]] pairs covering all animated regions.
  spans(d, params) {
    const { current = 1, total = 1 } = params ?? {};
    // v2 timing: advance starts at ENTRANCE_DUR (not 0) for current>1.
    const expandStart = current > 1 ? ENTRANCE_DUR + ADVANCE_STAGGER : 0;
    const expandEnd   = expandStart + ENTRANCE_DUR;
    const result      = [[0, expandEnd]]; // entrance always starts at t=0
    if (current === total) {
      const sparkStart = expandEnd + SPARK_DELAY;
      result.push([sparkStart, sparkStart + SPARK_FADE]);
    }
    return result;
  },
};
