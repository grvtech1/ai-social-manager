// @aipop_up Motion Language — single source of truth for easing, timing, depth and vocabulary.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Pure: same inputs always produce the same outputs. Relative imports only.
import { clamp, lerp } from './ease.js';

// ── Cubic-Bezier solver (Newton–Raphson + bisection fallback) ─────────────────
// Evaluates a CSS cubic-bezier at input x ∈ [0, 1].
// P0=(0,0), P1=(x1,y1), P2=(x2,y2), P3=(1,1).
// B_x(t) = cx*t + dx*t² + ex*t³   (same pattern for y)
//
// Newton–Raphson finds the t for which B_x(t)=x quickly when the curve is
// non-degenerate. Bisection is the fallback when the derivative is tiny.

function _solveCubicT(cx, dx_, ex, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const sample = (t) => cx * t + dx_ * t * t + ex * t * t * t;
  const sampleDeriv = (t) => cx + 2 * dx_ * t + 3 * ex * t * t;

  // Newton–Raphson (up to 8 iterations)
  let t = x;
  for (let i = 0; i < 8; i++) {
    const fx = sample(t) - x;
    if (Math.abs(fx) < 1e-8) return t;
    const df = sampleDeriv(t);
    if (Math.abs(df) < 1e-8) break; // flat derivative — fall through to bisection
    t -= fx / df;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
  }

  // Bisection fallback (precision ~1e-7 in 23 iterations)
  let lo = 0;
  let hi = 1;
  t = x;
  while (hi - lo > 1e-7) {
    const mid = (lo + hi) * 0.5;
    if (sample(mid) < x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

/**
 * Create a pure easing function from CSS cubic-bezier(x1, y1, x2, y2) control points.
 * The returned function f(x) maps progress 0..1 to the eased value.
 * The result can exceed [0, 1] for curves with y1 > 1 (like Pop).
 *
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {(x: number) => number}
 */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const dx_ = 3 * (x2 - 2 * x1);
  const ex = 1 - 3 * x2 + 3 * x1;

  const cy = 3 * y1;
  const dy_ = 3 * (y2 - 2 * y1);
  const ey = 1 - 3 * y2 + 3 * y1;

  const sampleY = (t) => cy * t + dy_ * t * t + ey * t * t * t;

  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return sampleY(_solveCubicT(cx, dx_, ex, x));
  };
}

// ── Named easing curves ───────────────────────────────────────────────────────

/** Pop — cubic-bezier(0.34, 1.56, 0.64, 1).
 *  Card/badge entrances. Overshoots above 1.0 at ~t=0.5 (use for scale/translate spring). */
export const pop = cubicBezier(0.34, 1.56, 0.64, 1);

/** Settle — cubic-bezier(0.16, 1.0, 0.3, 1).
 *  UI elements sliding into reading position. Clean, professional (~0.97 at t=0.5). */
export const settle = cubicBezier(0.16, 1.0, 0.3, 1);

/** Snap — cubic-bezier(0.25, 0.46, 0.45, 0.94).
 *  Per-word caption pops. Fast arrival, no overshoot (~0.70 at t=0.5). */
export const snap = cubicBezier(0.25, 0.46, 0.45, 0.94);

/** Float — cubic-bezier(0.37, 0, 0.63, 1).
 *  Ambient drift of background blobs, device hover. Smooth and cyclical (0.5 at t=0.5). */
export const float = cubicBezier(0.37, 0, 0.63, 1);

// ── Spring helper ─────────────────────────────────────────────────────────────

/**
 * Spring easing helper.  Analytical underdamped/overdamped spring physics.
 * Returns a function f(t) where t ∈ [0, 1] and the result can exceed 1 when
 * the spring is underdamped (ζ < 1, i.e. damping < 2·√stiffness).
 *
 * Default parameters (stiffness=200, damping=20) are underdamped → overshoot.
 *
 * @param {number} stiffness  Spring constant k (ω₀² = k). Default 200.
 * @param {number} damping    Damping coefficient c (ζ = c / (2√k)).  Default 20.
 * @returns {(t: number) => number}
 */
export function spring(stiffness = 200, damping = 20) {
  const omega0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * omega0);
  // Normalised duration: approximately the settling time mapped to [0, 1].
  const duration = 5 / Math.max(0.01, zeta * omega0);

  if (zeta < 1) {
    // Underdamped — oscillates past the target → overshoot
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const ratio = zeta / Math.sqrt(1 - zeta * zeta);
    return (t) => {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      const time = t * duration;
      const envelope = Math.exp(-zeta * omega0 * time);
      return 1 - envelope * (Math.cos(omegaD * time) + ratio * Math.sin(omegaD * time));
    };
  }

  if (zeta === 1) {
    // Critically damped — no oscillation, fastest non-overshooting approach
    return (t) => {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      const time = t * duration;
      const envelope = Math.exp(-omega0 * time);
      return 1 - envelope * (1 + omega0 * time);
    };
  }

  // Overdamped — smooth, slow settling, no overshoot
  const sqrtTerm = Math.sqrt(zeta * zeta - 1);
  const r1 = -omega0 * (zeta - sqrtTerm);
  const r2 = -omega0 * (zeta + sqrtTerm);
  const c1 = r2 / (r2 - r1);
  const c2 = -r1 / (r2 - r1);
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const time = t * duration;
    return 1 - c1 * Math.exp(r1 * time) - c2 * Math.exp(r2 * time);
  };
}

// ── Duration scale (30 fps) ───────────────────────────────────────────────────

/**
 * Standard duration tokens.  All values in seconds at 30 fps.
 * micro : 5f  = 0.167 s  — word pop, tick, click
 * short : 10f = 0.333 s  — card entrance, icon pop-in, stamp
 * medium: 18f = 0.600 s  — count-up, checklist sequence, badge
 * long  : 36f = 1.200 s  — complex reveal, scene transition, typewriter title
 */
export const DURATIONS = Object.freeze({
  micro:   5 / 30,
  short:  10 / 30,
  medium: 18 / 30,
  long:   36 / 30,
});

// ── Stagger rule ──────────────────────────────────────────────────────────────

/**
 * Stagger offsets between sequentially-animated items.
 * item    : 3f = 0.100 s  — items in a list/grid
 * section : 5f = 0.167 s  — major card sections (header then content)
 * radial  : 4f = 0.133 s  — each ring in a radial icon cluster
 * max     : 9f = 0.300 s  — never exceed this between adjacent items
 */
export const STAGGER = Object.freeze({
  item:     3 / 30,
  section:  5 / 30,
  radial:   4 / 30,
  max:      9 / 30,
});

// ── Entrance vocabulary ───────────────────────────────────────────────────────
// Each helper takes a local progress t ∈ [0, 1] and returns a frozen plain
// object with {opacity, translateX, translateY, scale, rotate, blur}.
// Extra keys (strokeProgress) are added where relevant.

/**
 * Pop-in entrance: scale 0.4→1.07→1.0, opacity 0→1.  Uses Pop easing.
 * Duration token: short (10f).
 */
export function popIn(t) {
  const k = clamp(t);
  const s = pop(k);
  return Object.freeze({
    opacity:    clamp(k * 3),          // fast fade-in over the first third
    translateX: 0,
    translateY: 0,
    scale:      lerp(0.4, 1.0, s),    // overshoots to ~1.07 via Pop
    rotate:     0,
    blur:       0,
  });
}

/**
 * Slide-up entrance: translateY +40px→0, opacity 0→1.  Uses Settle easing.
 * Duration token: short (12f).
 */
export function slideUp(t) {
  const k = clamp(t);
  const s = settle(k);
  return Object.freeze({
    opacity:    k,
    translateX: 0,
    translateY: lerp(40, 0, s),
    scale:      1,
    rotate:     0,
    blur:       0,
  });
}

/**
 * Type-in: characters appear one by one, instantly at their scheduled time.
 * charIndex 0..totalChars-1; the first char appears at t=0, last at t≥(totalChars-1)/(totalChars-1)=1.
 *
 * @param {number} charIndex   Zero-based index of the character.
 * @param {number} totalChars  Total number of characters in the sequence.
 * @param {number} t           Local progress 0..1.
 */
export function typeIn(charIndex, totalChars, t) {
  const charTime = totalChars <= 1 ? 0 : charIndex / (totalChars - 1);
  return Object.freeze({
    opacity:    t >= charTime ? 1 : 0,
    translateX: 0,
    translateY: 0,
    scale:      1,
    rotate:     0,
    blur:       0,
  });
}

/**
 * Draw-in: stroke-dashoffset animates from total→0.  Uses Settle easing.
 * Returns strokeProgress ∈ [0, 1]; caller maps to stroke-dasharray.
 * Duration token: 8f per line.
 */
export function drawIn(t) {
  const k = clamp(t);
  return Object.freeze({
    opacity:        1,
    translateX:     0,
    translateY:     0,
    scale:          1,
    rotate:         0,
    blur:           0,
    strokeProgress: settle(k),
  });
}

/**
 * Stamp entrance: scale 1.5→0.9→1.0, rotate ±5°→0°.  Uses Pop easing (reverse).
 * Duration token: short (8f).
 */
export function stamp(t) {
  const k = clamp(t);
  const s = pop(k);
  // lerp(1.5, 1.0, pop) → overshoots below 1.0 to ~0.94 via pop curve overshoot
  return Object.freeze({
    opacity:    clamp(k * 5),
    translateX: 0,
    translateY: 0,
    scale:      lerp(1.5, 1.0, s),
    rotate:     lerp(5, 0, s),
    blur:       0,
  });
}

// ── Shared card panel entrance / exit state ───────────────────────────────────

const _n2 = (v) => Math.round(v * 100) / 100;

/**
 * Compute the outer-group animation state for any card-panel move.
 * Encodes the @aipop_up standard:
 *   Entrance — scale 0.9 → pop overshoot → 1.0 + opacity 0→1 over `entranceDur`.
 *   Exit     — opacity 1→0 + 6px slide-down over `exitDur` starting at the end.
 *
 * Usage in frame():
 *   const { opacity, scale, exitDeltaY } = cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);
 *   <g opacity="${opacity}" transform="translate(cx, cy+exitDeltaY) scale(scale) translate(-cx,-cy)">
 *
 * @param {number} t           Local time in seconds.
 * @param {number} d           Total clip duration in seconds.
 * @param {number} entranceDur Entrance duration (use DURATIONS.short for card panels).
 * @param {number} exitDur     Exit duration (e.g. 0.2 for cards).
 * @returns {{ opacity: number, scale: number, exitDeltaY: number }}
 */
export function cardFrameState(t, d, entranceDur, exitDur) {
  // M1: guard against entranceDur=0 — 0/0 is NaN; treat as instantly settled.
  const entK         = entranceDur > 0 ? clamp(t / entranceDur) : 1;
  const sc           = lerp(0.9, 1, pop(entK));
  const panelOpacity = clamp(entK * 3);
  const exitStart    = Math.max(d - exitDur, entranceDur);
  const exitK        = clamp((t - exitStart) / exitDur);
  return Object.freeze({
    opacity:    _n2(panelOpacity * (1 - exitK)),
    scale:      sc,
    exitDeltaY: _n2(exitK * exitK * 6),
  });
}

// ── Exit vocabulary ───────────────────────────────────────────────────────────

/**
 * Fade-out: opacity 1→0 linearly.  Duration token: micro (6f).
 */
export function fadeOut(t) {
  const k = clamp(t);
  return Object.freeze({
    opacity:    1 - k,
    translateX: 0,
    translateY: 0,
    scale:      1,
    rotate:     0,
    blur:       0,
  });
}

/**
 * Slide-down exit: translateY 0→+40px, opacity 1→0.  Ease-in cubic.
 * Duration token: short (9f).
 */
export function slideDown(t) {
  const k = clamp(t);
  const s = k * k * k; // ease-in cubic
  return Object.freeze({
    opacity:    1 - k,
    translateX: 0,
    translateY: lerp(0, 40, s),
    scale:      1,
    rotate:     0,
    blur:       0,
  });
}

/**
 * Hand-off exit: moves in `dir` direction as element fades.  Ease-in cubic.
 * dir: 'left' | 'right' | 'up' | 'down'
 * Duration token: short (8f).
 */
export function handOff(dir, t) {
  const k = clamp(t);
  const s = k * k * k; // ease-in cubic
  const dx = dir === 'left' ? -40 : dir === 'right' ? 40 : 0;
  const dy = dir === 'up'   ? -40 : dir === 'down'  ? 40 : 0;
  return Object.freeze({
    opacity:    1 - k,
    translateX: lerp(0, dx, s),
    translateY: lerp(0, dy, s),
    scale:      1,
    rotate:     0,
    blur:       0,
  });
}

// ── Depth system (Z-layers + SVG shadow specs) ────────────────────────────────
// Shadow values are expressed as feDropShadow parameters so resvg can render them.
// stdDeviation approximates CSS blur-radius / 2 for Gaussian blur.
//
// Catalogue:
//   Layer 3 Main card:  box-shadow 0 16px 48px rgba(0,0,0,0.38)
//   Layer 4 Accent:     box-shadow 0  8px 24px rgba(0,0,0,0.32)
//   Layer 5 Caption:    text-shadow 0  2px  8px rgba(0,0,0,0.90)

export const DEPTH = Object.freeze({
  ground:    Object.freeze({ z: 0, shadow: null }),
  media:     Object.freeze({ z: 1, shadow: null }),
  presenter: Object.freeze({ z: 2, shadow: null }),
  mainCard:  Object.freeze({ z: 3, shadow: Object.freeze({ dx: 0, dy: 16, stdDeviation: 24, color: '#000000', opacity: 0.38 }) }),
  accent:    Object.freeze({ z: 4, shadow: Object.freeze({ dx: 0, dy:  8, stdDeviation: 12, color: '#000000', opacity: 0.32 }) }),
  caption:   Object.freeze({ z: 5, shadow: Object.freeze({ dx: 0, dy:  2, stdDeviation:  4, color: '#000000', opacity: 0.90 }) }),
});

// ── Type scale (1080×1920) ────────────────────────────────────────────────────

/**
 * Minimum readable size on a phone is 28 px at 1080-wide canvas.
 * All text elements must be ≥ TYPE_SCALE.minimum.
 */
export const TYPE_SCALE = Object.freeze({
  heroTitle:     Object.freeze({ min: 144, max: 180, weight: 800, font: 'Inter' }),
  heroNumber:    Object.freeze({ min: 128, max: 160, weight: 800, font: 'Inter' }),
  cardHeadline:  Object.freeze({ min:  56, max:  72, weight: 700, font: 'Inter' }),
  captionStd:    Object.freeze({ min:  62, max:  70, weight: 800, font: 'Inter' }),
  captionAccent: Object.freeze({ min:  70, max:  80, weight: 400, font: 'Instrument Serif', style: 'italic' }),
  badgeLabel:    Object.freeze({ min:  32, max:  40, weight: 700, font: 'Inter' }),
  badgeSubtext:  Object.freeze({ min:  22, max:  28, weight: 700, font: 'Inter' }),
  stepIndicator: Object.freeze({ min:  18, max:  24, weight: 700, font: 'Inter' }),
  minimum:       28,
});

// ── Face-safe zones (1080×1920) ───────────────────────────────────────────────

/**
 * Vertical regions for 1080×1920 reels.
 *
 *  y=0    ┌─ CAPTION ZONE (top captions R3/R4/R5/R6 style) ─────  0–160 px
 *  y=160  ├─ CARD ZONE (main info cards; max height 540 px) ─────  160–700 px
 *  y=700  ├─ FACE ZONE ⚠ NEVER place cards here ───────────────  700–1500 px
 *  y=1500 ├─ LOWER-THIRD ZONE (CTA, captions) ─────────────────  1500–1720 px
 *  y=1720 └─ SYSTEM CHROME (scrub bar) ─────────────────────────  1720–1920 px
 *
 * Cards in CARD ZONE must not exceed 540 px height.
 * Captions live in either CAPTION ZONE (top) or LOWER-THIRD ZONE — never both.
 */
export const FACE_ZONES = Object.freeze({
  caption: Object.freeze({ x: 0, y:    0, w: 1080, h:  160 }),
  card:    Object.freeze({ x: 0, y:  160, w: 1080, h:  540 }),
  face:    Object.freeze({ x: 0, y:  700, w: 1080, h:  800 }),
  lower:   Object.freeze({ x: 0, y: 1500, w: 1080, h:  220 }),
  chrome:  Object.freeze({ x: 0, y: 1720, w: 1080, h:  200 }),
});

// ── SFX pairing table ─────────────────────────────────────────────────────────

/**
 * Maps motion kind to sound name, trigger timing, and approximate duration (ms).
 * duration: null means the sound plays continuously during the motion.
 */
export const SFX = Object.freeze({
  popIn:   Object.freeze({ sound: 'pop',      timing: 'first frame of scale-up',       duration: 50   }),
  stamp:   Object.freeze({ sound: 'thud',     timing: 'scale-peak (frame 3 of 8f)',    duration: 80   }),
  countUp: Object.freeze({ sound: 'ticks',    timing: 'continuous during count',       duration: null }),
  tick:    Object.freeze({ sound: 'ding',     timing: 'on tick completion',            duration: 60   }),
  typeIn:  Object.freeze({ sound: 'click',    timing: 'each letter frame',             duration: 30   }),
  hardCut: Object.freeze({ sound: 'kick',     timing: 'frame 0 of cut',               duration: null }),
  slideIn: Object.freeze({ sound: 'swish',    timing: 'first frame of move',           duration: 120  }),
  reveal:  Object.freeze({ sound: 'fanfare',  timing: 'on card landing',              duration: 400  }),
  pinDrop: Object.freeze({ sound: 'tap',      timing: 'on pin arrive',                duration: 40   }),
  connect: Object.freeze({ sound: 'zap',      timing: 'on plug contact frame',        duration: 80   }),
});

// ── Card-style integration ────────────────────────────────────────────────────

/**
 * Derive the panel rendering kind from a card-style object.
 * - neo has `papers` (a multi-colour array) and no shadow → 'outline-offset'
 * - pink has `headingFilter` (a filter reference) → 'gradient'
 * - blue (default) → 'soft'
 */
function _panelKind(cs) {
  if (Array.isArray(cs.papers)) return 'outline-offset'; // neo
  if (cs.headingFilter)          return 'gradient';       // pink
  return 'soft';                                          // blue
}

/**
 * Build a fully-serializable token bundle from a card-style object.
 *
 * The result contains ONLY plain values (strings, numbers, arrays, plain
 * objects) — no functions, so it can be JSON.stringify'd and sent to the
 * browser without modification.
 *
 * New fields added for Phase A.2 (panel fidelity):
 *   panelKind   — 'soft' | 'gradient' | 'outline-offset'
 *   papers      — colour array (4 for neo, 1 for blue/pink)
 *   outlineWidth — pixels of black outline stroke (8 for neo, 0 otherwise)
 *   offsetSize   — pixels of hard offset shadow (18 for neo, 0 otherwise)
 *   badges       — [{fill, ink}] colour-rotated badge palette
 *   highlight    — shared yellow highlight colour (#FFD23F)
 *
 * @param {object} cs  A card style object from cardStyle(id) in card-style.js.
 * @returns {object}   Frozen token bundle (no functions).
 */
export function styleTokens(cs) {
  const kind = _panelKind(cs);
  const isNeo = kind === 'outline-offset';

  // Serialise badges to plain objects (they are already plain in card-style.js but freeze them).
  const badges = (cs.badges ?? []).map((b) => Object.freeze({ fill: b.fill, ink: b.ink }));

  return Object.freeze({
    // ── Rendering kind (drives panel.js) ──────────────────────────────────────
    panelKind: kind,

    // ── Colour palette ────────────────────────────────────────────────────────
    accent:    cs.accent,
    kineticAccent: cs.kineticAccent, // only Dark Tech sets it; undefined keeps kinetic-word's orange
    accent2:   cs.accent2,
    ink:       cs.ink,
    inkSoft:   cs.inkSoft,
    panel:     cs.panel,
    good:      cs.good,
    danger:    cs.danger,
    highlight: cs.highlight,

    // ── Paper list (neo: 4 bright papers; blue/pink: [panel colour]) ──────────
    papers: isNeo ? Object.freeze([...cs.papers]) : Object.freeze([cs.panel]),

    // ── Neo outline + offset (0 for blue/pink) ────────────────────────────────
    outlineWidth: isNeo ? 8  : 0,
    offsetSize:   isNeo ? 18 : 0,

    // ── Badge fills ───────────────────────────────────────────────────────────
    badges: Object.freeze(badges),

    // ── Card-style's own shadow (colour varies per style; null for neo) ───────
    shadow: cs.shadow ?? null,

    // ── Depth-layer shadows (geometry from DEPTH, colour merged from style) ───
    mainCardShadow: cs.shadow != null
      ? Object.freeze({ ...DEPTH.mainCard.shadow, color: cs.shadow.color, opacity: cs.shadow.opacity })
      : DEPTH.mainCard.shadow,
    accentShadow: DEPTH.accent.shadow,
  });
}
