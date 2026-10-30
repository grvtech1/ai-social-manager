// Move: progress-chip v5 — "2/5" step counter with fill bar, slot-machine digits,
// gold flash + particle burst on final step, and top-left scale exit.
//
// v3 upgrades (fx/progress-chip → release/motion-b1 batch-1):
//   B: bar fill uses easeOut cubic (no overshoot)
//   C: slot-machine scroll — old number slides up (6f easeIn), new from below (6f settle)
//   D: gold flash #F59E0B for 8f when current === total
//   E: 5-particle SVG <circle> burst for 12f on final step
//   F: exit — scale 0.8→0 + translateX −60px over 8f easeIn (not just fade)
//
// v4 burst fix (release/motion-b1 batch-1 coordinator review):
//   E: particles now launch from chip OUTER EDGE (not centre), travel 40–60px outside
//      outline, r=4 (8px diameter); BURST_MARGIN=60 added to canvas so nothing clips
//
// v5 exit fix (fix/motion-b1-review):
//   M3: exit scale now starts from the hold scale (1.0) instead of 0.8, eliminating
//       the 1-frame pop at the hold→exit boundary. Scale eases 1.0→0 continuously.
//
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Pure: same (t, d, params, style) always produces the same SVG string.

import { clamp, lerp, easeOut, easeIn } from '../shared/ease.js';
import { pop, settle, DURATIONS, DEPTH } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Timing constants (all in seconds at 30 fps) ────────────────────────────────
const FPS          = 30;
const ENTRANCE_DUR = DURATIONS.short;   // 10f = 0.333 s — spec: DURATIONS.short
const SLOT_DUR     = 6  / FPS;          //  6f = 0.200 s — slot-machine scroll window
const GOLD_DUR     = 8  / FPS;          //  8f = 0.267 s — gold-flash window (final step)
const PARTICLE_DUR = 12 / FPS;          // 12f = 0.400 s — particle-burst lifetime
const EXIT_DUR     = 8  / FPS;          //  8f = 0.267 s — exit window
const EXIT_DX      = -60;               //       −60 px  — spec: translateX to top-left

// ── Geometry constants ─────────────────────────────────────────────────────────
const W         = 280;                   // spec: pill width 280 px
const H         = 88;                    // spec: pill height 88 px
const BAR_H     = 8;
const BAR_PAD   = 12;
const BAR_MAX_W = W - BAR_PAD * 2;      // 256 px

// ── Color constants ────────────────────────────────────────────────────────────
const GOLD_COLOUR = '#F59E0B';

// ── Burst margin: padding on all 4 sides so particles exiting the chip are not clipped ──
const BURST_MARGIN = 60;      // 60 px each side — accommodates 50 px travel beyond chip edge

// ── Particle angles: 5-angle fan from straight-up to straight-down through right side ──
// Angles: -π/2 (top) → -π/4 (upper-right) → 0 (right) → π/4 (lower-right) → π/2 (bottom).
// All angles point outward from chip centre; none overlap the label text zone.
const _P_ANGLES = Object.freeze([-Math.PI / 2, -Math.PI / 4, 0, Math.PI / 4, Math.PI / 2]);

// ── Pill edge distance: distance from chip centre to pill boundary at a given angle ──
// Uses the ellipse intersection formula for a pill with semi-axes a=W/2, b=H/2.
function pillEdgeDist(angle) {
  const a = W / 2, b = H / 2;
  const cosA = Math.cos(angle), sinA = Math.sin(angle);
  return (a * b) / Math.sqrt((b * cosA) ** 2 + (a * sinA) ** 2);
}

// ── Exported move ──────────────────────────────────────────────────────────────

export const move = {
  id: 'progress-chip',
  version: 5,
  defaults: Object.freeze({ current: 1, total: 1, label: '' }),
  paramsSchema: Object.freeze({
    current: { type: 'number', label: 'Current step', default: 1, min: 1 },
    total:   { type: 'number', label: 'Total steps',  default: 1, min: 1 },
    label:   { type: 'text',   label: 'Label text',   default: '' },
  }),

  validate(params) {
    const { current, total } = params ?? {};
    if (!Number.isInteger(current) || current < 1) return { ok: false, reason: 'current must be a positive integer' };
    if (!Number.isInteger(total)   || total   < 1) return { ok: false, reason: 'total must be a positive integer' };
    if (current > total)                            return { ok: false, reason: 'current must be ≤ total' };
    return { ok: true };
  },

  /** Width × height in canvas pixels.
   *  Includes BURST_MARGIN on all 4 sides so particles travelling 40–60px outside
   *  the chip outline are never clipped.  Neo adds panelPad (18px) on top of that.
   */
  size(_params, tokens = null) {
    const pad = panelPad(tokens);
    return { w: W + 2 * BURST_MARGIN + pad, h: H + 2 * BURST_MARGIN + pad };
  },

  /**
   * Pure SVG string for local time t inside a clip of duration d.
   * @param {number} t  Local time in seconds.
   * @param {number} d  Clip duration in seconds.
   * @param {object} params  { current, total, label }
   * @param {object} style   Token set from styleTokens(cardStyle(id)).
   */
  frame(t, d, params, style) {
    const { current, total, label = '' } = { ...move.defaults, ...params };
    const accent  = style?.accent  ?? '#3A5BFF';
    const isNeo   = style?.panelKind === 'outline-offset';
    const isFinal = current === total;

    const cx = W / 2;   // 140
    const cy = H / 2;   // 44
    const r  = H / 2;   // 44 — full-pill radius

    // ── Entrance: scale 0.4 → pop overshoot → 1.0, opacity 0 → 1 ────────────
    const entK       = clamp(t / ENTRANCE_DUR);
    const scEntrance = lerp(0.4, 1, pop(entK));    // overshoots ~1.07 at mid-entrance
    const entOpacity = clamp(entK * 3);             // fast fade-in over first third

    // ── Exit: scale 1.0 → 0 + translateX 0 → −60 px, 8f easeIn ─────────────
    // v5 fix (M3): scale starts from 1.0 (the hold scale), not 0.8, so the
    // transition is continuous with no 1-frame pop at the hold→exit boundary.
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK     = clamp((t - exitStart) / EXIT_DUR);
    const exitEase  = exitK * exitK;                // quadratic easeIn → scale ~0.75 at mid-exit
    const isInExit  = t >= exitStart;

    // Chip centre in SVG space is offset by BURST_MARGIN on both axes.
    const chipCentreX = BURST_MARGIN + cx;   // 200 at rest
    const chipCentreY = BURST_MARGIN + cy;   // 104 at rest

    let finalScale, finalOpacity, chipTX;
    if (isInExit) {
      finalScale   = n2(1 - exitEase);                            // 1.0 → 0 (continuous from hold)
      finalOpacity = n2(1 - exitEase);                            // 1 → 0
      chipTX       = n2(chipCentreX + EXIT_DX * exitEase);       // 200 → 140
    } else {
      finalScale   = n2(scEntrance);
      finalOpacity = n2(entOpacity);
      chipTX       = n2(chipCentreX);
    }

    // ── Bar fill: easeOut cubic — stays within [0, fraction×BAR_MAX_W] ───────
    const fraction  = current / total;
    const barY      = H - BAR_PAD - BAR_H;          // 68
    const barFillK  = easeOut(entK);                 // ≤ 1.0 at all t → no overshoot
    const barFillW  = n2(BAR_MAX_W * fraction * barFillK);

    // ── Gold flash: final step, 8f starting when entrance ends ───────────────
    const goldStart  = ENTRANCE_DUR;
    const goldEnd    = ENTRANCE_DUR + GOLD_DUR;
    const isFlashing = isFinal && t >= goldStart && t < goldEnd;

    // ── Particle burst: final step, 12f from entrance end ────────────────────
    const pStart  = ENTRANCE_DUR;
    const pEnd    = ENTRANCE_DUR + PARTICLE_DUR;
    const inBurst = isFinal && t >= pStart && t < pEnd;
    const burstK  = inBurst ? clamp((t - pStart) / PARTICLE_DUR) : 0;

    // ── Panel helpers ──────────────────────────────────────────────────────────
    const pad       = panelPad(style);
    const svgW      = W + 2 * BURST_MARGIN + pad;
    const svgH      = H + 2 * BURST_MARGIN + pad;
    const filterDef = panelFilterDef(style, 'pc-sh', style?.accentShadow ?? DEPTH.accent.shadow);
    const { beforeClip, background } = panelElements(
      style, { x: 0, y: 0, w: W, h: H, r, seed: current, filterId: 'pc-sh' },
    );
    const clipDef = `<clipPath id="pc-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;

    // ── Chip face (inside clip group) ──────────────────────────────────────────
    // Gold flash: swap the chip face to solid GOLD_COLOUR (neo retains its outline from beforeClip).
    const chipBg = (isFlashing && isNeo)
      ? `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${GOLD_COLOUR}" stroke="#111111" stroke-width="8"/>`
      : (isFlashing)
        ? `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${GOLD_COLOUR}"/>`
        : (isNeo)
          ? background
          : `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${accent}"/>`;

    // ── Bar fill ───────────────────────────────────────────────────────────────
    const barFill = isNeo ? accent : '#ffffff';
    const barSvg  = barFillW > 0
      ? `<rect x="${BAR_PAD}" y="${barY}" width="${barFillW}" height="${BAR_H}" rx="${n2(BAR_H / 2)}" fill="${barFill}"/>`
      : '';

    // ── Text colour and geometry ───────────────────────────────────────────────
    const textFill = isNeo ? (style?.ink ?? '#111111') : (style?.panel ?? '#FFFFFF');
    const numSize  = 34;                             // ≥ TYPE_SCALE.minimum (28 px)
    const textCy   = (16 + barY) / 2;               // vertical centre above bar
    const numY     = n2(textCy + numSize * 0.36);   // settled y ≈ 54 px

    // ── Slot-machine text scroll (6f) ─────────────────────────────────────────
    // During [0, SLOT_DUR]: old number slides up (easeIn), new slides from below (settle).
    // After SLOT_DUR: single text at settled numY.
    const SLOT_OFF = 30;                             // px travel distance for scroll
    const slotK    = clamp(t / SLOT_DUR);
    const inSlot   = t < SLOT_DUR;

    let textSvg;
    if (inSlot) {
      const newY   = n2(numY + SLOT_OFF * (1 - settle(slotK)));  // slides in from below
      const oldY   = n2(numY - SLOT_OFF * easeIn(slotK));        // slides up and out
      const newTxt = label ? `${esc(label)} ${current}/${total}` : `${current}/${total}`;
      const oldTxt = (current > 1)
        ? (label ? `${esc(label)} ${current - 1}/${total}` : `${current - 1}/${total}`)
        : null;
      const oldOp  = n2(1 - slotK);

      textSvg = oldTxt
        ? `<text x="${cx}" y="${oldY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${textFill}" text-anchor="middle" opacity="${oldOp}">${oldTxt}</text>`
          + `<text x="${cx}" y="${newY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${textFill}" text-anchor="middle">${newTxt}</text>`
        : `<text x="${cx}" y="${newY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${textFill}" text-anchor="middle">${newTxt}</text>`;
    } else {
      const numTxt = label ? `${esc(label)} ${current}/${total}` : `${current}/${total}`;
      textSvg = `<text x="${cx}" y="${numY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${textFill}" text-anchor="middle">${numTxt}</text>`;
    }

    // ── Particles: 5 SVG <circle> elements launching from chip edge for 12f ──
    // Each particle starts at the pill's outer boundary (pillEdgeDist) and travels
    // 50px further outward using easeOut, fading from opacity=1 to 0.
    // Positions are in chip-local coordinates; the outer transform maps them to SVG space.
    // All 5 angle points produce circles within the BURST_MARGIN canvas boundary.
    let particlesSvg = '';
    if (inBurst) {
      for (let i = 0; i < 5; i++) {
        const angle  = _P_ANGLES[i];
        const edgeR  = pillEdgeDist(angle);                         // chip boundary at this angle
        const dist   = edgeR + 50 * easeOut(burstK);               // launch from edge + 50px
        const px     = n2(cx + dist * Math.cos(angle));            // chip-local coords
        const py     = n2(cy + dist * Math.sin(angle));
        const popOp  = n2(1 - burstK);                             // opacity fades to 0
        particlesSvg += `<circle cx="${px}" cy="${py}" r="4" fill="${accent}" opacity="${popOp}"/>`;
      }
    }

    // ── Outer group: centred on (chipCentreX, chipCentreY) in SVG space ─────
    // Chip-local origin (0,0) maps to SVG (BURST_MARGIN, BURST_MARGIN), so the
    // chip is centred within the canvas and particles have room to travel outside.
    const ty = n2(chipCentreY);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${finalOpacity}" transform="translate(${chipTX},${ty}) scale(${finalScale}) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#pc-clip)">`
      + chipBg
      + barSvg
      + textSvg
      + `</g>`
      + particlesSvg
      + `</g>`
      + `</svg>`;
  },

  /**
   * Span pairs for the render engine.
   * Covers the full clip duration so entrance, flash, particles, and exit are all rendered.
   * @param {number} d  Clip duration.
   */
  spans(d, _params) {
    return [[0, d]];
  },
};
