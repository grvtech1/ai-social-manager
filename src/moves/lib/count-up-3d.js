// Move: count-up-3d v1 — a number on a dark slab, lit like a product shot, counting up with Indian digit grouping.
// Engine: HTML (three.js in the app's own headless browser, src/moves/engine-html.js). The SVG moves return an SVG
// string from frame(); this move returns a plain scene description (data) that the page turns into pixels.
// Pure and seek-safe: every frame is a function of (t, d, params, style) only. No clocks, no randomness, no state.
// Browser + Node safe: relative imports inside src/moves/lib and src/moves/shared only.
// Text: the 3D font (Helvetiker Bold) has Latin letters, digits and basic signs. No money signs: money is never counted
// up (a paused frame once showed a price that does not exist), so a rupee or dollar sign is refused as a unit.
import { clamp, lerp, prog, easeOut, easeIn, easeBack } from '../shared/ease.js';
import { stripControl } from '../shared/text-safe.js';

/** Letters the unit may use (all exist in the 3D font). */
export const UNIT_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz%/';

const MAX_UNIT = 8;
const MAX_VALUE = 1e12;
const MAX_DECIMALS = 4;
const MONEY = /[₹$€£¥]/;
const HEX = /^#[0-9A-Fa-f]{6}$/;
const RIM_FALLBACK = '#22D3EE';

// Timing, seconds (30 fps frames in brackets).
const ENTER_DUR = 10 / 30;     // slab pops in: scale 0 → 1 with a small overshoot, turns to face the viewer
const COUNT_START = 8 / 30;    // the number starts moving
const EXIT_DUR = 0.25;         // slab shrinks away at the end of the clip
const SETTLE = 0.3;            // sway fades out after the number lands
const BOUNCE_DUR = 4 / 30;
const BOUNCE = 0.06;           // +6 % scale kick at landing

// Poses, radians.
const ENTER_YAW = -0.55;
const ENTER_PITCH = 0.25;
const HOLD_YAW = -0.1;
const HOLD_PITCH = 0.04;
const SWAY_YAW = 0.07;
const SWAY_PITCH = 0.03;
const EXIT_YAW = 0.5;

const DEFAULTS = Object.freeze({ from: 0, to: 0, decimals: 0, unit: null });

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** Round to 4 places and turn -0 into 0, so the same frame is the same data on every machine. */
const r4 = (x) => Math.round(x * 1e4) / 1e4 + 0;

/** The unit as it will be drawn: control characters removed, trimmed; '' when there is none. */
function cleanUnit(unit) {
  return typeof unit === 'string' ? stripControl(unit).trim() : '';
}

/**
 * The text of a number: Indian digit grouping, fixed decimals, then the unit.
 *   formatCount(120000, 0)        → "1,20,000"
 *   formatCount(0.24, 2, 'Wh')    → "0.24 Wh"
 *   formatCount(75, 0, '%')       → "75%"
 */
export function formatCount(value, decimals = 0, unit = null) {
  const n = value.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const u = cleanUnit(unit);
  if (!u) return n;
  return u === '%' ? `${n}%` : `${n} ${u}`;
}

/** Second at which the number reaches its final value. */
function countEnd(d) {
  return COUNT_START + clamp((d - COUNT_START - EXIT_DUR) * 0.45, 0.4, 1.2);
}

export const move = {
  id: 'count-up-3d',
  version: 1,
  engine: 'html',
  defaults: DEFAULTS,
  paramsSchema: Object.freeze({
    from: { type: 'number', label: 'Start value', default: 0 },
    to: { type: 'number', label: 'End value', default: 0 },
    decimals: { type: 'number', label: 'Decimal places (0 to 4)', default: 0 },
    unit: { type: 'text', label: 'Unit (letters, up to 8)', default: null },
  }),

  validate(params) {
    const { from = 0, to, decimals = 0, unit = null } = params ?? {};
    if (!isNum(to) || to < 0 || to > MAX_VALUE) return { ok: false, reason: 'to must be a number from 0 to 1,000,000,000,000' };
    if (!isNum(from)) return { ok: false, reason: 'from must be a finite number' };
    if (from < 0 || from > to) return { ok: false, reason: 'from must be between 0 and to' };
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) return { ok: false, reason: `decimals must be a whole number from 0 to ${MAX_DECIMALS}` };
    if (unit !== null && typeof unit !== 'string') return { ok: false, reason: 'unit must be text' };
    const u = cleanUnit(unit);
    if (u.length > MAX_UNIT) return { ok: false, reason: `unit is too long (${MAX_UNIT} characters at most)` };
    if (MONEY.test(u)) return { ok: false, reason: 'unit cannot be a money sign: money is never counted up, and the 3D font has no money signs' };
    if ([...u].some((c) => !UNIT_GLYPHS.includes(c))) return { ok: false, reason: 'unit has a character the 3D font does not have (letters, % and / only)' };
    return { ok: true };
  },

  /** Size of the picture in canvas pixels (the whole hero band width). */
  size(_params, _tokens = null) {
    return { w: 1080, h: 600 };
  },

  /**
   * Scene description at local time t (0..d). The page draws it; nothing here touches pixels or HTML.
   * Entrance: scale 0 → 1 with overshoot while the slab turns to face the viewer.
   * Count: the number ticks up from COUNT_START with a gentle sway, lands, kicks +6 %, the sway fades.
   * Hold: perfectly still (so the engine draws one frame for the whole hold).
   * Exit: the slab shrinks to nothing and turns away.
   */
  frame(t, d, params, style) {
    const p = { ...DEFAULTS, ...params };
    const unit = cleanUnit(p.unit);
    const end = countEnd(d);
    const k = easeOut(prog(t, COUNT_START, end - COUNT_START));
    const value = t < COUNT_START ? p.from : lerp(p.from, p.to, k);

    const enterK = prog(t, 0, ENTER_DUR);
    const enter = easeOut(enterK);
    const sway = enter * (1 - easeOut(prog(t, end, SETTLE)));
    const bounce = t >= end ? BOUNCE * (1 - easeOut(prog(t, end, BOUNCE_DUR))) : 0;
    const exitK = prog(t, Math.max(d - EXIT_DUR, 0), EXIT_DUR);

    return {
      scene: 'number-slab',
      label: formatCount(value, p.decimals, unit),
      fitLabel: formatCount(p.to, p.decimals, unit),
      pose: {
        rotX: r4(lerp(ENTER_PITCH, HOLD_PITCH, enter) + SWAY_PITCH * Math.sin(t * 1.7 + 1) * sway),
        rotY: r4(lerp(ENTER_YAW, HOLD_YAW, enter) + SWAY_YAW * Math.sin(t * 2.2) * sway + EXIT_YAW * exitK),
        rotZ: 0,
        scale: r4(easeBack(enterK) * (1 + bounce) * (1 - easeIn(exitK))),
        y: 0,
      },
      colors: { slab: '#0B1226', text: '#F5F7FF', rim: HEX.test(style?.accent ?? '') ? style.accent : RIM_FALLBACK },
    };
  },

  /** Local-time spans where the picture changes: entrance + count + settle, and the exit. The hold between is still. */
  spans(d, _params) {
    return [
      [0, Math.min(countEnd(d) + SETTLE, d)],
      [Math.max(d - EXIT_DUR, 0), d],
    ];
  },
};
