// Move: tape-label — yellow masking-tape strip with text, lands in LOWER ZONE (y 1500-1620).
// Idea from the Vibha-Ramprakash/claude-video-effects set (MIT). Our OWN SVG implementation.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// 30 fps, 1080x1920 canvas. Font: Inter 700-800 (bundled).
import { clamp, lerp, prog, easeOut } from '../shared/ease.js';
import { pop, DURATIONS } from '../shared/motion.js';
import { panelPad } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';
import { stripControl } from '../shared/text-safe.js';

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
const BREATHE_AMP  = 1;           // px, shadow dy variation (spec: 1-2 px breathe)

// Serrated edge: 6-10 px deep, seeded zig-zag (spec line 1).
const ZIG_MIN     = 6;            // px, shallowest tooth (spec 6-10)
const ZIG_MAX     = 10;           // px, deepest tooth
const ZIG_COUNT   = 7;            // teeth per end

// Neo constants (from panel.js).
const NEO_OUTLINE = 8;
const NEO_INK     = '#111111';

// Thin hard offset shadow under the strip (soft styles; spec line 3). A drawn copy of the strip, not a blur,
// so its reach is exact and the box can never cut it.
const SHADOW_FILL    = '#000000';
const SHADOW_OPACITY = 0.28;
const SHADOW_DX      = 1;
const SHADOW_DY_BASE = 2;         // breathes 1..3 px
const NEO_SHADOW_OFF = 14;        // neo hard shadow offset from the strip (the strip starts 4 px in for its outline)

// The move's own SVG box is the strip box plus room to tilt, sway, lift and cast the shadow.
// The painted strip is fitted INSIDE it with FIT_MARGIN px to spare on every side (see fitStrip).
const BOX_H       = 120;          // px, blue/pink box height (the lower zone is 120 px: y 1500-1620)
const BOX_SLACK_X = 12;           // px, extra box width so the tilted ends and the shadow are not cut
const FIT_MARGIN  = 2;            // px, painted pixels stay this far from the box edge

const n2  = (v) => Math.round(v * 100) / 100;
const n3  = (v) => Math.round(v * 1000) / 1000;  // 3 decimal places for rotation

/** Escape text for SVG. Control characters are removed first: one of them makes the renderer refuse the whole drawing. */
const esc = (s) => stripControl(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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
 * Build the tape-strip outline with torn (zig-zag) left and right ends.
 * Teeth point outwards: the tips sit on the strip box edge (x and x+w), the valleys
 * are ZIG_MIN..ZIG_MAX px inside, so nothing is cut off by the box (spec line 1: 6-10 px deep).
 * @param {number} x  left edge of the strip box
 * @param {number} y  top edge of the strip box
 * @param {number} w  strip box width
 * @param {number} h  strip box height
 * @param {number} seed  integer seed for the valley depths
 * @returns {string}  SVG path d= attribute
 */
function serratedPath(x, y, w, h, seed) {
  const depths = (s) => {
    const out = [];
    let r = s;
    for (let i = 0; i <= ZIG_COUNT; i++) {
      r = (r * 1664525 + 1013904223) & 0xFFFFFFFF;
      out.push(ZIG_MIN + ((r >>> 16) / 65535) * (ZIG_MAX - ZIG_MIN)); // 6..10 px
    }
    return out;
  };
  const left  = depths(seed);
  const right = depths(seed * 1664525 + 999);
  const step  = h / ZIG_COUNT;

  // Clockwise: top edge, down the right end, bottom edge, up the left end.
  const pts = [`M ${n2(x + left[0])} ${n2(y)}`, `L ${n2(x + w - right[0])} ${n2(y)}`];
  for (let i = 0; i < ZIG_COUNT; i++) {
    pts.push(`L ${n2(x + w)} ${n2(y + (i + 0.5) * step)}`);
    pts.push(`L ${n2(x + w - right[i + 1])} ${n2(y + (i + 1) * step)}`);
  }
  pts.push(`L ${n2(x + left[ZIG_COUNT])} ${n2(y + h)}`);
  for (let i = ZIG_COUNT - 1; i >= 0; i--) {
    pts.push(`L ${n2(x)} ${n2(y + (i + 0.5) * step)}`);
    pts.push(`L ${n2(x + left[i])} ${n2(y + i * step)}`);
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
  const text = stripControl(params?.text ?? '');

  // Auto-fit font size: start at max and shrink until text fits in strip max width.
  const maxBodyW = STRIP_MAX_W - STRIP_PAD_X;
  let textSize = TEXT_SIZE_MAX;
  while (textSize > TEXT_SIZE_MIN && measure(text, textSize, TEXT_WEIGHT) > maxBodyW) {
    textSize -= 2;
  }
  textSize = Math.max(textSize, TEXT_SIZE_MIN);

  const textW = measure(text, textSize, TEXT_WEIGHT);
  const bodyW = Math.round(Math.min(textW + STRIP_PAD_X, STRIP_MAX_W));

  // Strip height: text height + 40 % padding, never below 90 px (spec line 1).
  const stripH = Math.round(clamp(textSize * 1.4, STRIP_H_MIN, STRIP_H_MAX));

  return { textSize, bodyW, stripH };
}

// ── Fit: everything painted stays inside the move's own box ──────────────────
const rad = (deg) => (deg * Math.PI) / 180;

/** Rotate point p about pivot q by deg (SVG sense: positive is clockwise on screen). */
function rotAbout(p, q, deg) {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  const dx = p.x - q.x;
  const dy = p.y - q.y;
  return { x: q.x + dx * c - dy * s, y: q.y + dx * s + dy * c };
}

/** Corner-lift angle (deg): rotating about the right end lifts the left end by exactly 6 px. */
const liftDeg = (stripW) => (Math.asin(6 / Math.max(stripW, 60)) * 180) / Math.PI;

/**
 * Box geometry for one label: box size, strip centre, and the tilt factor k (0..1).
 * The strip body is kept at its spec size. If the tilted strip (angle +/- sway, with the corner lift, its
 * shadow and the neo outline) would reach the box edge, the tilt and the sway are scaled down by k
 * until it fits with FIT_MARGIN px to spare. Checked for the landed strip (scale 1.0, frame 6 on); the entrance
 * overshoot is at most 1.01, so for 1-2 frames the very tips may brush the edge. Pure: depends only on the
 * label, the tilt and the style.
 */
function fitStrip(params, tokens) {
  const { textSize, bodyW, stripH } = computeStripDims(params);
  const isNeo = tokens?.panelKind === 'outline-offset';
  const pad = panelPad(tokens);
  const boxW = bodyW + BOX_SLACK_X + pad;
  const boxH = BOX_H + pad;
  // Neo: the hard shadow reaches down-right, so the strip sits up-left of the box centre.
  const shift = isNeo ? NEO_SHADOW_OFF / 2 : 0;
  const cx = boxW / 2 - shift;
  const cy = boxH / 2 - shift;

  const o = isNeo ? NEO_OUTLINE / 2 : 0;                  // outline reaches 4 px outside the strip
  const sx = isNeo ? NEO_SHADOW_OFF : SHADOW_DX;
  const sy = isNeo ? NEO_SHADOW_OFF : SHADOW_DY_BASE + BREATHE_AMP;
  const hw = bodyW / 2;
  const hh = stripH / 2;
  const corners = [];
  for (const [ax, ay] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    corners.push({ x: ax * (hw + o), y: ay * (hh + o) });            // strip (and neo outline)
    corners.push({ x: ax * hw + sx, y: ay * hh + sy });              // shadow
  }
  const rightEnd = { x: hw, y: 0 };
  const lift = liftDeg(bodyW);
  const angle = typeof params?.angle === 'number' ? params.angle : move.defaults.angle;

  const fits = (k) => {
    const lo = (angle - SWAY_AMP) * k;
    const hi = (angle + SWAY_AMP) * k;
    for (const theta of [lo, (lo + hi) / 2, hi]) {
      for (const lf of [0, lift]) {
        for (const c of corners) {
          const p = rotAbout(lf ? rotAbout(c, rightEnd, lf) : c, { x: 0, y: 0 }, theta);
          const x = cx + p.x;
          const y = cy + p.y;
          if (x < FIT_MARGIN || x > boxW - FIT_MARGIN || y < FIT_MARGIN || y > boxH - FIT_MARGIN) return false;
        }
      }
    }
    return true;
  };

  let k = 1;
  if (!fits(1)) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    k = lo;
  }
  return { textSize, bodyW, stripH, boxW, boxH, cx, cy, k, lift };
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
    if (typeof text !== 'string') return { ok: false, reason: 'The label text must be text.' };
    if (text.length === 0) return { ok: false, reason: 'The label text cannot be empty.' };
    if (stripControl(text) !== text) return { ok: false, reason: 'The label must be plain text on one line, with no control characters.' };
    if (text.length > 40) return { ok: false, reason: 'The label text must be 40 characters or fewer.' };
    // Reject text that cannot fit at 36px (minimum size)
    const measuredW = measure(text, TEXT_SIZE_MIN, TEXT_WEIGHT);
    if (measuredW > STRIP_MAX_W - STRIP_PAD_X) {
      return { ok: false, reason: 'The label text is too wide to fit on the tape. Shorten it.' };
    }
    if (typeof angle !== 'undefined' && angle !== null) {
      if (typeof angle !== 'number' || isNaN(angle)) return { ok: false, reason: 'The tilt angle must be a number.' };
      if (angle < -3 || angle > 3) return { ok: false, reason: 'The tilt angle must be between -3 and 3 degrees.' };
    }
    return { ok: true };
  },

  size(params, tokens = null) {
    const pad = panelPad(tokens);
    const { bodyW } = computeStripDims(params);
    return { w: bodyW + BOX_SLACK_X + pad, h: BOX_H + pad };
  },

  frame(t, d, params, tokens) {
    const { text: rawText, angle = -1.5 } = { ...move.defaults, ...params };
    const text = stripControl(rawText);
    const isNeo = tokens?.panelKind === 'outline-offset';
    const { textSize, bodyW, stripH, boxW, boxH, cx: stripCx, cy: stripCy, k, lift } = fitStrip(params, tokens);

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
    // Spec: "one end rises 6 px then presses down" — rotate about the RIGHT end by the angle
    // that lifts the left end exactly 6 px.
    const cornerK    = clamp((t - ENTRANCE_DUR) / CORNER_LIFT_DUR);
    const cornerLiftDeg = (t > ENTRANCE_DUR && t < ENTRANCE_DUR + CORNER_LIFT_DUR)
      ? n3(Math.sin(Math.PI * cornerK) * lift)
      : 0;

    // ── Sway: slow seeded sin rotation, never frozen (spec line 4) ──────────
    // Tilt and sway are scaled by the fit factor k so the tilted strip stays inside the box.
    const phase = swayPhase(text) * 2 * Math.PI;
    const swayRot = SWAY_AMP * Math.sin(2 * Math.PI * SWAY_FREQ * t + phase);

    // Base rotation for the whole strip (angle + sway only; corner lift is a nested group).
    const baseRot = n3((angle + swayRot) * k);

    // ── Shadow breathe: incommensurate freq for secondary motion source ──────
    const breathePhase = (hashStr(text) * 7 & 0xFFFF) / 0xFFFF * 2 * Math.PI;
    const breatheDy = SHADOW_DY_BASE + BREATHE_AMP * Math.sin(2 * Math.PI * BREATHE_FREQ * t + breathePhase);

    // ── Strip geometry: body centred on (stripCx, stripCy) ──────────────────
    const stripX = stripCx - bodyW / 2;
    const stripY = stripCy - stripH / 2;

    // Seed for serrated edges (from text hash).
    const seed = hashStr(text);
    const tapePath = serratedPath(stripX, stripY, bodyW, stripH, seed);

    // ── Shadow under the strip (drawn first, rotates with the strip) ─────────
    const shadow = isNeo
      // Neo: hard-offset shadow rect (must be INSIDE the outer opacity group).
      ? `<rect x="${n2(stripX + NEO_SHADOW_OFF)}" y="${n2(stripY + NEO_SHADOW_OFF)}" `
        + `width="${n2(bodyW)}" height="${n2(stripH)}" rx="${CORNER_RADIUS}" fill="${NEO_INK}"/>`
      // Soft/pink: thin hard offset copy of the strip, 1-3 px down (breathes).
      : `<path d="${serratedPath(stripX + SHADOW_DX, stripY + breatheDy, bodyW, stripH, seed)}" `
        + `fill="${SHADOW_FILL}" opacity="${SHADOW_OPACITY}"/>`;

    // Text baseline: visually centred in the strip.
    const textEl = `<text x="${n2(stripCx)}" y="${n2(stripCy + textSize * 0.36)}" `
      + `font-family="Inter" font-weight="${TEXT_WEIGHT}" font-size="${textSize}" `
      + `fill="${TEXT_INK}" text-anchor="middle">${esc(text)}</text>`;

    // Tape strip: a <rect> body wrapped with a serratedPath overlay (torn edges), all in a group with
    // opacity=TAPE_OPACITY. The rect stops ZIG_MAX px short of each end so it never fills the gaps between
    // the teeth. For neo the black outline path goes inside the same group.
    let tapeInner = `<rect x="${n2(stripX + ZIG_MAX)}" y="${n2(stripY)}" width="${n2(bodyW - 2 * ZIG_MAX)}" height="${n2(stripH)}" rx="${CORNER_RADIUS}" fill="${TAPE_YELLOW}"/>`
      + `<path d="${tapePath}" fill="${TAPE_YELLOW}"/>`;
    if (isNeo) {
      tapeInner += `<path d="${tapePath}" fill="none" stroke="${NEO_INK}" stroke-width="${NEO_OUTLINE}" stroke-linejoin="round"/>`;
    }
    const tapeGroup = `<g opacity="${TAPE_OPACITY}">${tapeInner}</g>`;

    // Outer group: angle + sway about the strip centre. Inner group: the corner lift,
    // a small rotation about the RIGHT end so the left end rises 6 px then presses down.
    const liftAttr = cornerLiftDeg !== 0
      ? ` transform="rotate(${cornerLiftDeg},${n2(stripX + bodyW)},${n2(stripCy)})"`
      : '';
    const stripGroup = `<g transform="rotate(${baseRot},${n2(stripCx)},${n2(stripCy)})">`
      + `<g${liftAttr}>`
      + shadow
      + tapeGroup
      + textEl
      + `</g>`
      + `</g>`;

    // Outer animation group transform: scale pivot is the box centre.
    // The varying Y (entranceYOffset + exitDeltaY) is in the LAST translate so the
    // test helper (which uses a greedy regex extracting the last translate(X,Y)) sees it.
    const bx = n2(boxW / 2);
    const by = n2(boxH / 2);
    const outerTransform = `translate(${bx},${by}) scale(${n2(sc)}) translate(${n2(-bx)},${n2(-by + entranceYOffset + exitDeltaY)})`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${boxW}" height="${boxH}">`
      + `<g opacity="${outerOpacity}" transform="${outerTransform}">`
      + stripGroup
      + `</g>`
      + `</svg>`;
  },

  spans(d, _params) {
    // The move is active the entire clip (entrance + sway hold + exit).
    return [[0, d]];
  },
};
