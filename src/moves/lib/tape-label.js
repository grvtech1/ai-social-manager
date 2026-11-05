// Move: tape-label — yellow masking-tape strip with text, lands in LOWER ZONE (y 1500-1620).
// Idea from the Vibha-Ramprakash/claude-video-effects set (MIT). Our OWN SVG implementation.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// 30 fps, 1080x1920 canvas. Font: Inter 700-800 (bundled).
import { clamp, lerp, prog, easeOut } from '../shared/ease.js';
import { pop, DURATIONS } from '../shared/motion.js';
import { panelPad } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

// ── Constants (spec lines 1-4) ──────────────────────────────────────────────────
const TAPE_YELLOW   = '#FFE14D'; // spec line 1: rgb(255,225,77)
const TAPE_OPACITY  = 0.96;      // spec line 1: slightly translucent
const TEXT_INK      = '#17171B'; // spec line 1: dark ink rgb(23,23,27)
const TEXT_WEIGHT   = 700;       // Inter 700-800 (spec line 1); same value is measured and rendered
const TEXT_SIZE_MIN = 36;        // spec line 1
const TEXT_SIZE_MAX = 64;        // spec line 1
const STRIP_H_MIN   = 90;        // spec line 1
const STRIP_H_MAX   = 120;       // effective max (lower zone 1500-1620 = 120 px)
const STRIP_MAX_W   = Math.round(1080 * 0.92); // spec line 1: 92% = 994 px
const STRIP_PAD_X   = 70;        // spec line 1: text width + 70 px padding
const CORNER_RADIUS = 4;         // slight rounding on the tape strip body

// Entrance: 0.2 s = 6 frames (spec line 2). Scale starts at 0.85 (not 0.9).
const ENTRANCE_DUR    = 6 / 30;   // 0.200 s
const ENTRANCE_SCALE0 = 0.85;     // spec line 2
const ENTRANCE_Y_OFF  = 30;       // spec line 2: starts 30 px higher

// Corner lift: 2 frames after landing (spec line 2).
// Spec: "one end rises 6 px then presses down".
// Implementation: rotate the strip about its RIGHT end (x=bodyW, y=stripCy).
// Angle is derived per-call: asin(6 / bodyW) so the left end rises exactly 6 px.
// CORNER_LIFT_DUR drives the bell-curve timing; the angle is computed in frame().
const CORNER_LIFT_DUR = 2 / 30;   // 0.067 s

// Exit: 0.2 s fade (spec line 4).
const EXIT_DUR = 0.2;

// Sway parameters (spec line 4): angle ± 0.6 deg, slow seeded sway.
const SWAY_AMP  = 0.6;            // degrees (spec)
const SWAY_FREQ = 0.3;            // Hz — period ~3.3 s, slow and seeded

// Shadow breathe: subtle variation to ensure no 0.5 s frozen window.
// A secondary sine at an incommensurate frequency shifts the thin shadow.
const BREATHE_FREQ = 0.47;        // Hz, incommensurate with SWAY_FREQ
const BREATHE_AMP  = 1.5;         // px, shadow dy variation

// Serrated edge: 6-10 px deep, seeded zig-zag (spec line 1).
const ZIG_DEPTH   = 8;            // px (within 6-10 spec range)
const ZIG_COUNT   = 7;            // teeth per end

// Neo constants (from panel.js).
const NEO_OUTLINE = 8;
const NEO_OFFSET  = 18;
const NEO_INK     = '#111111';

// Thin shadow spec (non-neo).
const SHADOW_COLOR   = '#00000066'; // semi-transparent black
const SHADOW_DX      = 2;
const SHADOW_DY_BASE = 3;

const n2  = (v) => Math.round(v * 100) / 100;
const n3  = (v) => Math.round(v * 1000) / 1000;  // 3 decimal places for rotation

/** HTML-escape text content. */
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── Seeded pseudo-random (deterministic, no Math.random) ──────────────────────
function hashStr(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h;
}

/** Deterministic sway phase offset seeded by text. Maps to [-0.5, 0.5] * period. */
function swayPhase(text) {
  return (hashStr(text) & 0xFFFF) / 0xFFFF; // 0..1
}

// ── Serrated-edge path builder (deterministic) ────────────────────────────────
/**
 * Build the full tape-strip path with zig-zag ends.
 * @param {number} x  left edge of the strip body
 * @param {number} y  top edge of the strip body
 * @param {number} w  strip body width
 * @param {number} h  strip body height
 * @param {number} seed  integer seed for tooth positions
 * @returns {string}  SVG path d= attribute
 */
function serratedPath(x, y, w, h, seed) {
  // Build tooth offsets for left and right ends, seeded deterministically.
  // Each tooth offset is +/- ZIG_DEPTH with pseudo-random magnitude.
  const toothOffsets = (s, count) => {
    const offsets = [];
    let r = s;
    for (let i = 0; i < count; i++) {
      r = (r * 1664525 + 1013904223) & 0xFFFFFFFF;
      const frac = (r >>> 16) / 65535; // 0..1
      offsets.push(ZIG_DEPTH * 0.5 + frac * ZIG_DEPTH * 0.5); // 4-8 px deep
    }
    return offsets;
  };

  const leftTeeth  = toothOffsets(seed, ZIG_COUNT);
  const rightTeeth = toothOffsets(seed * 1664525 + 999, ZIG_COUNT);

  // Tooth Y positions: evenly spaced along the strip height.
  const toothYStep = h / (ZIG_COUNT + 1);

  // Build the path clockwise:
  // Start: top-left, go right along top, down the right serrated end,
  // back left along bottom, up the left serrated end, close.

  const pts = [];
  // Top-left corner
  pts.push(`M ${n2(x)} ${n2(y)}`);
  // Top edge to top-right
  pts.push(`L ${n2(x + w)} ${n2(y)}`);
  // Right serrated edge going DOWN (teeth point to the right)
  for (let i = 0; i < ZIG_COUNT; i++) {
    const tyMid = y + (i + 1) * toothYStep;
    // Tooth tip: extends right beyond the strip edge
    pts.push(`L ${n2(x + w + rightTeeth[i])} ${n2(tyMid - toothYStep * 0.5)}`);
    pts.push(`L ${n2(x + w)} ${n2(tyMid)}`);
  }
  // Bottom-right corner
  pts.push(`L ${n2(x + w)} ${n2(y + h)}`);
  // Bottom edge to bottom-left
  pts.push(`L ${n2(x)} ${n2(y + h)}`);
  // Left serrated edge going UP (teeth point to the left)
  for (let i = ZIG_COUNT - 1; i >= 0; i--) {
    const tyMid = y + (i + 1) * toothYStep;
    // Tooth tip: extends left beyond the strip edge
    pts.push(`L ${n2(x - leftTeeth[i])} ${n2(tyMid)}`);
    pts.push(`L ${n2(x)} ${n2(tyMid - toothYStep * 0.5)}`);
  }
  pts.push('Z');
  return pts.join(' ');
}

// ── Size computation ──────────────────────────────────────────────────────────
/**
 * Compute strip dimensions for the given params.
 * Returns { textSize, stripW, stripH, bodyW }.
 * bodyW = stripW without neo pad (the actual tape strip body width).
 */
function computeStripDims(params) {
  const { text = '' } = params ?? {};

  // Auto-fit font size: start at max and shrink until text fits in strip max width.
  const maxBodyW = STRIP_MAX_W - STRIP_PAD_X;
  let textSize = TEXT_SIZE_MAX;
  while (textSize > TEXT_SIZE_MIN && measure(text, textSize, TEXT_WEIGHT) > maxBodyW) {
    textSize -= 2;
  }
  textSize = Math.max(textSize, TEXT_SIZE_MIN);

  const textW = measure(text, textSize, TEXT_WEIGHT);
  const bodyW = Math.round(Math.min(textW + STRIP_PAD_X, STRIP_MAX_W));

  // Strip height: textSize * 1.6 clamped to [90, 120].
  const stripH = Math.round(clamp(textSize * 1.6, STRIP_H_MIN, STRIP_H_MAX));

  return { textSize, bodyW, stripH };
}

// ── Move export ───────────────────────────────────────────────────────────────

export const move = {
  id: 'tape-label',
  version: 1,
  defaults: Object.freeze({ text: 'AI se ho raha hai', angle: -1.5 }), // hinglish-ok: on-video label text default

  paramsSchema: Object.freeze({
    text:  { type: 'text',   label: 'Label text (1-40 chars)', default: 'AI se ho raha hai' }, // hinglish-ok: on-video label text
    angle: { type: 'number', label: 'Tilt angle (-3 to 3 degrees)', default: -1.5, min: -3, max: 3 },
  }),

  validate(params) {
    const { text, angle = -1.5 } = params ?? {};
    if (typeof text !== 'string') return { ok: false, reason: 'text must be a string' };
    if (text.length === 0) return { ok: false, reason: 'text must not be empty' };
    if (text.length > 40) return { ok: false, reason: 'text must be 40 characters or fewer (spec: max 40)' };
    // Reject text that cannot fit at 36px (minimum size)
    const measuredW = measure(text, TEXT_SIZE_MIN, TEXT_WEIGHT);
    if (measuredW > STRIP_MAX_W - STRIP_PAD_X) {
      return { ok: false, reason: `text is too long to fit at minimum size (${TEXT_SIZE_MIN}px); shorten the text` };
    }
    if (typeof angle !== 'undefined' && angle !== null) {
      if (typeof angle !== 'number' || isNaN(angle)) return { ok: false, reason: 'angle must be a number' };
      if (angle < -3 || angle > 3) return { ok: false, reason: 'angle must be between -3 and 3 degrees (spec)' };
    }
    return { ok: true };
  },

  size(params, tokens = null) {
    const pad = panelPad(tokens);
    const { bodyW, stripH } = computeStripDims(params);
    return { w: bodyW + pad, h: stripH + pad };
  },

  frame(t, d, params, tokens) {
    const { text, angle = -1.5 } = { ...move.defaults, ...params };
    const isNeo = tokens?.panelKind === 'outline-offset';
    const pad   = panelPad(tokens);
    const { textSize, bodyW, stripH } = computeStripDims(params);

    const svgW = bodyW + pad;
    const svgH = stripH + pad;

    // ── Entrance animation ───────────────────────────────────────────────────
    // Scale: 0.85 → 1.0 with pop easing (spec line 2).
    const entK      = clamp(t / ENTRANCE_DUR);
    const sc        = lerp(ENTRANCE_SCALE0, 1.0, pop(entK));
    // Opacity: 0 → 1 with cubic ease-out (smooth easing, ~0.875 at mid-entrance).
    const entOp     = easeOut(entK);

    // ── Exit animation ───────────────────────────────────────────────────────
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK     = clamp((t - exitStart) / EXIT_DUR);
    const exitDeltaY = n2(exitK * exitK * 6); // 6 px slide-down

    const outerOpacity = n2(entOp * (1 - exitK));

    // ── Entrance Y offset: strip starts 30 px higher, slides down (spec line 2) ──
    const entranceYOffset = n2(lerp(-ENTRANCE_Y_OFF, 0, pop(entK)));

    // ── Corner lift: 2-frame bell-curve after landing (spec line 2) ─────────
    // Spec: "one end rises 6 px then presses down" — rotate about the RIGHT end.
    // Angle: asin(6 / bodyW) so the left end rises exactly 6 px.
    const cornerK    = clamp((t - ENTRANCE_DUR) / CORNER_LIFT_DUR);
    const cornerLiftDeg = (t > ENTRANCE_DUR && t < ENTRANCE_DUR + CORNER_LIFT_DUR && bodyW > 0)
      ? n3(Math.sin(Math.PI * cornerK) * (Math.asin(6 / Math.max(bodyW, 60)) * 180 / Math.PI))
      : 0;

    // ── Sway: slow seeded sin rotation, never frozen (spec line 4) ──────────
    const phase = swayPhase(text) * 2 * Math.PI;
    const swayRot = SWAY_AMP * Math.sin(2 * Math.PI * SWAY_FREQ * t + phase);

    // Base rotation for the whole strip (angle + sway only; corner lift is a nested group).
    const baseRot = n3(angle + swayRot);

    // ── Shadow breathe: incommensurate freq for secondary motion source ──────
    const breathePhase = (hashStr(text) * 7 & 0xFFFF) / 0xFFFF * 2 * Math.PI;
    const breatheDy = n2(SHADOW_DY_BASE + BREATHE_AMP * Math.sin(2 * Math.PI * BREATHE_FREQ * t + breathePhase));

    // ── Layout: scale pivot at SVG centre ───────────────────────────────────
    const cx = n2(svgW / 2);
    const cy = n2(svgH / 2);

    // ── Tape strip geometry (body rect without neo pad) ─────────────────────
    // Strip is centered in the SVG content area (excluding neo pad).
    const stripX = 0;  // body starts at x=0 within content
    const stripY = 0;
    const stripCx = n2(bodyW / 2);
    const stripCy = n2(stripH / 2);

    // Seed for serrated edges (from text hash).
    const seed = hashStr(text);
    const tapePath = serratedPath(stripX, stripY, bodyW, stripH, seed);

    // ── Build SVG content ────────────────────────────────────────────────────
    let defs = '';
    let neoShadow = '';
    let softShadow = '';

    if (isNeo) {
      // Neo: hard-offset shadow rect (must be INSIDE outer opacity group).
      neoShadow = `<rect x="${n2(NEO_OFFSET)}" y="${n2(NEO_OFFSET)}" `
        + `width="${n2(bodyW)}" height="${n2(stripH)}" rx="${CORNER_RADIUS}" fill="${NEO_INK}"/>`;
    } else {
      // Soft/pink: feDropShadow filter with breathing dy.
      const filterId = 'tl-sh';
      defs = `<filter id="${filterId}" x="-15%" y="-40%" width="130%" height="180%">`
        + `<feDropShadow dx="${SHADOW_DX}" dy="${breatheDy}" stdDeviation="2" `
        + `flood-color="#000000" flood-opacity="0.35"/>`
        + `</filter>`;
      softShadow = ` filter="url(#${filterId})"`;
    }

    // Text baseline: visually centred in the strip.
    const textY = n2(stripCy + textSize * 0.36);

    // Text element.
    const textEl = `<text x="${stripCx}" y="${textY}" `
      + `font-family="Inter" font-weight="${TEXT_WEIGHT}" font-size="${textSize}" `
      + `fill="${TEXT_INK}" text-anchor="middle">${esc(text)}</text>`;

    // Tape strip: a <rect> body (required for cardHeight/cardWidth helpers) wrapped with
    // a serratedPath overlay (torn edges), all in a group with opacity=TAPE_OPACITY.
    // For neo the black outline path goes inside the same group.
    let tapeInner;
    if (isNeo) {
      tapeInner = `<rect x="${n2(stripX)}" y="${n2(stripY)}" width="${n2(bodyW)}" height="${n2(stripH)}" rx="${CORNER_RADIUS}" fill="${TAPE_YELLOW}"/>`
        + `<path d="${tapePath}" fill="${TAPE_YELLOW}"/>`
        + `<path d="${tapePath}" fill="none" stroke="${NEO_INK}" stroke-width="${NEO_OUTLINE}" stroke-linejoin="round"/>`;
    } else {
      tapeInner = `<rect x="${n2(stripX)}" y="${n2(stripY)}" width="${n2(bodyW)}" height="${n2(stripH)}" rx="${CORNER_RADIUS}" fill="${TAPE_YELLOW}"/>`
        + `<path d="${tapePath}" fill="${TAPE_YELLOW}"/>`;
    }
    const tapeGroup = `<g opacity="${TAPE_OPACITY}"${softShadow}>${tapeInner}</g>`;

    // Strip group: all tape content, rotated by totalRot around strip centre.
    // Outer group: angle + sway about the strip centre. Inner group: the corner lift,
    // a small rotation about the RIGHT end so the left end rises 6 px then presses down.
    const liftAttr = cornerLiftDeg !== 0
      ? ` transform="rotate(${cornerLiftDeg},${n2(bodyW)},${stripCy})"`
      : '';
    const stripGroup = `<g transform="rotate(${baseRot},${stripCx},${stripCy})">`
      + `<g${liftAttr}>`
      + tapeGroup
      + textEl
      + `</g>`
      + `</g>`;

    // Outer animation group transform: scale pivot is (cx,cy).
    // The varying Y (entranceYOffset + exitDeltaY) is in the LAST translate so the
    // test helper (which uses a greedy regex extracting the last translate(X,Y)) sees it.
    const outerTransform = `translate(${cx},${cy}) scale(${n2(sc)}) translate(${n2(-cx)},${n2(-cy + entranceYOffset + exitDeltaY)})`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + (defs ? `<defs>${defs}</defs>` : '')
      + `<g opacity="${outerOpacity}" transform="${outerTransform}">`
      + neoShadow
      + stripGroup
      + `</g>`
      + `</svg>`;

    return svg;
  },

  spans(d, _params) {
    // The move is active the entire clip (entrance + sway hold + exit).
    return [[0, d]];
  },
};
