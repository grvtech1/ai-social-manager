// Move: count-up v3 — animated metric/number with Indian grouping and optional unit.
// v2 upgrades: entrance scale starts at 0.5 (spec), accent stripe animates 0→full in 6f
// (entrance) and full→0 in EXIT_DUR (exit), count starts at frame 8 not frame 10,
// 1-frame 108% peak-bounce + 3-frame settle at landing, 6-frame accent-flash on number.
// v3 upgrades: 32px inner padding guard, auto-shrink font for long numbers, hold-pulse stripe.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Fonts: Inter (all weights), serif-400i (Instrument Serif Italic) — bundled in src/media/fonts.js.
import { clamp, lerp, prog, easeOut } from '../shared/ease.js';
import { pop, DURATIONS, DEPTH } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

// ── Devanagari digit map ──────────────────────────────────────────────────────
const DEVA = { '०': 0, '१': 1, '२': 2, '३': 3, '४': 4, '५': 5, '६': 6, '७': 7, '८': 8, '९': 9 };
const devaToLatin = (s) => String(s).replace(/[०-९]/g, (c) => DEVA[c] ?? c);

// Unit multipliers for Hinglish numbers.
const UNIT_MULT = { hazaar: 1_000, lakh: 100_000, crore: 10_000_000 };
// Fractional prefixes ("dedh" = 1.5, "dhai" = 2.5, "savaa" = 1.25, "paune" = 0.75).
const FRAC_PREFIX = { dedh: 1.5, dhai: 2.5, savaa: 1.25, paune: 0.75 };

/**
 * Parse a Hinglish / Hindi / digit string to a number, or null if not recognised.
 * Handles:
 *   plain digits: "40000"
 *   comma-separated (Indian or western): "40,000" / "1,20,000"
 *   Devanagari digits: "४०,०००"
 *   hazaar / lakh / crore: "40 hazaar", "1.2 lakh", "2 crore"
 *   fractional prefixes: "dedh lakh" (1.5 × lakh), "dhai crore" (2.5 × crore)
 *   "savaa lakh" (1.25 × lakh), "paune hazaar" (0.75 × hazaar)
 */
export function parseHinglish(raw) {
  const s = devaToLatin(String(raw ?? '')).trim().toLowerCase();
  if (!s) return null;

  // Fractional prefix + unit: "dedh lakh", "dhai crore"
  for (const [prefix, frac] of Object.entries(FRAC_PREFIX)) {
    for (const [unit, mult] of Object.entries(UNIT_MULT)) {
      if (s === `${prefix} ${unit}` || s.startsWith(`${prefix} ${unit}`)) {
        return frac * mult;
      }
    }
  }

  // Numeric prefix + unit: "40 hazaar", "1.2 lakh", "2 crore"
  for (const [unit, mult] of Object.entries(UNIT_MULT)) {
    const re = new RegExp(`^([0-9]+(?:\\.[0-9]+)?)\\s+${unit}\\b`);
    const m = re.exec(s);
    if (m) return parseFloat(m[1]) * mult;
  }

  // Plain digits with or without commas (remove all commas, parse).
  const stripped = s.replace(/,/g, '');
  if (/^[0-9]+(?:\.[0-9]+)?$/.test(stripped)) return parseFloat(stripped);

  return null;
}

// ── Indian number formatting ─────────────────────────────────────────────────

const VALID_UNITS = new Set(['hazaar', 'lakh', 'crore', '₹', '%', null, undefined]);

/**
 * Format a number with Indian grouping and an optional unit.
 *   formatIndian(40000)             → "40,000"
 *   formatIndian(120000)            → "1,20,000"
 *   formatIndian(40, 'hazaar')      → "40 hazaar"
 *   formatIndian(1.2, 'lakh')       → "1.2 lakh"
 *   formatIndian(40000, '₹')        → "₹40,000"
 *   formatIndian(75, '%')           → "75%"
 */
export function formatIndian(n, unit) {
  // For hazaar/lakh/crore units the caller passes the already-divided value
  // (e.g. n=40 for "40 hazaar"), so no grouping needed, just the number.
  if (unit === 'hazaar' || unit === 'lakh' || unit === 'crore') {
    // Trim trailing zeros: 1.20 → "1.2", 1.00 → "1"
    const raw2 = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
    return `${raw2} ${unit}`;
  }
  const formatted = Math.round(n).toLocaleString('en-IN');
  if (unit === '₹') return `₹${formatted}`;
  if (unit === '%') return `${Math.round(n)}%`;
  return formatted;
}

// ── SVG helpers ───────────────────────────────────────────────────────────────
const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Timing constants (M05 v2 spec) ───────────────────────────────────────────
// Entrance: short duration token (10f at 30fps).
const ENTRANCE_DUR = DURATIONS.short;   // 10/30 s = 0.333s
// Accent stripe fills in over 6f simultaneously with entrance.
const STRIPE_DUR   = 6 / 30;           // 0.200s
// Count starts at frame 8 (earlier than entrance end).
const COUNT_START_S = 8 / 30;          // 0.267s
// Exit: last 0.2 s of clip duration (card fade + stripe shrink).
const EXIT_DUR     = 0.2;
// Peak bounce: 1 frame at 108%, settles over 4 frames total.
const BOUNCE_DUR   = 4 / 30;           // 0.133s
const BOUNCE_SCALE = 0.08;             // +8% overshoot
// Accent flash: number fill becomes accent for 6 frames at landing.
const FLASH_DUR    = 6 / 30;           // 0.200s
// Hold stripe pulse: a brief opacity dip centered at t=2 s, 4 s, 6 s … (absolute clip time).
const PULSE_PERIOD = 2.0;              // seconds between pulse peaks
const PULSE_HALF   = 0.15;            // ±0.15 s half-width around each 2-s mark

// Width and height of the overlay card (1080×1920 canvas pixels).
const W = 420;
const H = 220;
// Maximum text width with 32 px padding each side (spec: number must not touch card edges).
const MAX_TEXT_W = W - 64;

// ── defaults ─────────────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({ from: 0, to: 0, unit: null });

/** Returns the time when counting finishes (value reaches `to`). */
function countEndTime(d) {
  return COUNT_START_S + (d - COUNT_START_S - EXIT_DUR) * 0.3;
}

/** Compute the final displayed label string (widest it can ever get). */
function finalLabelStr(params) {
  const { to, unit = null } = params;
  if (unit === 'hazaar') return formatIndian(to / 1_000, 'hazaar');
  if (unit === 'lakh') return formatIndian(to / 100_000, 'lakh');
  if (unit === 'crore') return formatIndian(to / 10_000_000, 'crore');
  if (unit === '%') return formatIndian(to, '%');
  if (unit === '₹') return formatIndian(to, '₹');
  return formatIndian(to);
}

/** Find the largest font size (step-2) that fits `label` within MAX_TEXT_W. */
function fittedSize(label, defaultSize) {
  let sz = defaultSize;
  while (sz > 20 && measure(label, sz, 800) > MAX_TEXT_W) {
    sz -= 2;
  }
  return sz;
}

/** Compute the displayed value string at local time t. */
function displayValue(t, d, params) {
  const { from = 0, to, unit } = params;
  // Before COUNT_START_S (frame 8), show the "from" value.
  if (t < COUNT_START_S) {
    if (unit === 'hazaar') return formatIndian(from / 1_000, 'hazaar');
    if (unit === 'lakh') return formatIndian(from / 100_000, 'lakh');
    if (unit === 'crore') return formatIndian(from / 10_000_000, 'crore');
    if (unit === '%') return formatIndian(from, '%');
    if (unit === '₹') return formatIndian(from, '₹');
    return formatIndian(from);
  }
  const countEnd = countEndTime(d);
  const k = easeOut(clamp((t - COUNT_START_S) / Math.max(countEnd - COUNT_START_S, 0.01)));
  const raw = lerp(from, to, k);

  if (unit === 'hazaar') return formatIndian(raw / 1_000, 'hazaar');
  if (unit === 'lakh') return formatIndian(raw / 100_000, 'lakh');
  if (unit === 'crore') return formatIndian(raw / 10_000_000, 'crore');
  if (unit === '%') return formatIndian(raw, '%');
  if (unit === '₹') return formatIndian(raw, '₹');
  return formatIndian(raw);
}

export const move = {
  id: 'count-up',
  version: 3,
  defaults: DEFAULTS,
  paramsSchema: Object.freeze({
    from: { type: 'number', label: 'Start value', default: 0 },
    to:   { type: 'number', label: 'End value',   default: 0 },
    unit: { type: 'select', label: 'Unit', default: null, options: ['hazaar', 'lakh', 'crore', '₹', '%'] },
  }),

  validate(params) {
    const { from = 0, to, unit = null } = params ?? {};
    if (typeof to !== 'number' || !isFinite(to)) return { ok: false, reason: 'to must be a finite number' };
    if (typeof from !== 'number' || !isFinite(from)) return { ok: false, reason: 'from must be a finite number' };
    if (from > to) return { ok: false, reason: 'from must be ≤ to' };
    if (!VALID_UNITS.has(unit)) return { ok: false, reason: `unknown unit "${unit}"; use hazaar/lakh/crore/₹/%` };
    return { ok: true };
  },

  /** Size of the overlay card in 1080×1920 canvas pixels.
   *  @param {object} _params
   *  @param {object|null} [tokens]  Token set from styleTokens(); neo adds 18 px for offset shadow.
   */
  size(_params, tokens = null) {
    const pad = panelPad(tokens);
    return { w: W + pad, h: H + pad };
  },

  /**
   * Pure SVG frame at local time t (0..d).
   *
   * Entrance: outer group scale starts at 0.5, pops to 1.0 via Pop easing over ENTRANCE_DUR.
   * Stripe:   accent stripe width 0→full in STRIPE_DUR (6f), holds, then full→0 during EXIT_DUR.
   * Count:    number ticks up from COUNT_START_S (frame 8), finishes at ~30% of hold.
   * Bounce:   at count completion, number element scales +8% for 1f then settles over 3f.
   * Flash:    at count completion, number fill switches to accent for FLASH_DUR (6f).
   * Exit:     outer group fades + 6px slide-down over EXIT_DUR at end.
   */
  frame(t, d, params, style) {
    const { unit = null } = params ?? {};
    const resolved = { ...DEFAULTS, ...params };

    // ── Outer group entrance (scale 0.5 → pop → 1.0, opacity 0→1) ─────────────
    const entK = prog(t, 0, ENTRANCE_DUR);
    const sc = lerp(0.5, 1, pop(entK));         // spec: starts at 0.5, overshoots via pop
    const opacity = clamp(entK * 3);             // fast fade-in over first third

    // ── Outer group exit (fade + 6px slide-down) ──────────────────────────────
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const finalOpacity = n2(opacity * (1 - exitK));
    const exitDeltaY = n2(exitK * exitK * 6);    // ease-in 6px slide-down

    // ── Accent stripe width animation ────────────────────────────────────────
    // Blue/pink: full width = W; neo: inset by outlineWidth each side.
    const ow = style?.outlineWidth ?? 0;
    const isNeo = style?.panelKind === 'outline-offset';
    const fullStripeW = isNeo ? W - 2 * ow : W;

    let stripeW;
    if (t < STRIPE_DUR) {
      // Entrance: 0 → fullStripeW over 6f
      stripeW = lerp(0, fullStripeW, prog(t, 0, STRIPE_DUR));
    } else if (t >= exitStart) {
      // Exit: fullStripeW → 0 over EXIT_DUR
      stripeW = lerp(fullStripeW, 0, prog(t, exitStart, EXIT_DUR));
    } else {
      stripeW = fullStripeW;
    }

    // ── Count-up display value ────────────────────────────────────────────────
    const label = displayValue(t, d, resolved);

    // ── Peak bounce + accent flash at count completion ────────────────────────
    const countEndT = countEndTime(d);

    // ── Hold stripe pulse (absolute 2-s marks) ───────────────────────────────
    // During hold only (after flash clears, before exit): stripe briefly dims at t=2 s,
    // 4 s, 6 s … to signal the effect is still live. ±PULSE_HALF window around each mark.
    const holdStart = countEndT + FLASH_DUR;
    let stripeOpacity = 1.0;
    if (t >= holdStart && t < exitStart) {
      const tMod = t % PULSE_PERIOD;
      const distFromPulse = Math.min(tMod, PULSE_PERIOD - tMod);
      if (distFromPulse < PULSE_HALF) {
        stripeOpacity = n2(0.35 + 0.65 * (distFromPulse / PULSE_HALF));
      }
    }
    const dt = t - countEndT;
    const inBounce = dt >= 0 && dt < BOUNCE_DUR;
    const inFlash  = dt >= 0 && dt < FLASH_DUR;

    // Bounce scale applied to the number wrapper (outside the outer group scale).
    const bounceFrac = inBounce ? BOUNCE_SCALE * (1 - easeOut(dt / BOUNCE_DUR)) : 0;
    const numBounce = n2(1.0 + bounceFrac);

    // Auto-fit: find the largest font size where the final label fits in the card.
    const finLabel = finalLabelStr(resolved);
    // CATALOGUE.md M05 spec: "Number font: 128px for 1–5 digits".
    // With unit the number sits beside a unit label, so we allow a 12px concession
    // (112px) to give the label room; fittedSize auto-shrinks further only when
    // the rendered string genuinely overflows MAX_TEXT_W (388px).
    const defaultNumSize = unit ? 112 : 128;
    const numSize = fittedSize(finLabel, defaultNumSize);

    const r = 36;
    const ink    = style?.ink    ?? '#0E1330';
    const accent = style?.accent ?? '#3A5BFF';

    // Number fill: accent during flash window, ink otherwise.
    const numColor = inFlash ? accent : ink;

    // Panel helpers: derive SVG elements from the token set.
    const pad = panelPad(style);
    const svgW = W + pad;
    const svgH = H + pad;
    const cx = W / 2;
    const cy = H / 2;

    // ── Digit blur (feGaussianBlur during fast-count phase) ─────────────────────
    // stdDeviation lerps 3.0 → 0 as the count accelerates then decelerates to land.
    // Blur is only applied while t is strictly inside [COUNT_START_S, countEndT].
    const countPhaseK = clamp((t - COUNT_START_S) / Math.max(countEndT - COUNT_START_S, 0.01));
    const blurStd = (t >= COUNT_START_S && t < countEndT)
      ? n2(lerp(3.0, 0, countPhaseK))
      : 0;
    const useBlur = blurStd > 0.05;
    const blurFilterDef = useBlur
      ? `<filter id="cu-blur" x="-15%" y="-20%" width="130%" height="140%"><feGaussianBlur in="SourceGraphic" stdDeviation="${blurStd}"/></filter>`
      : '';
    const numFilterAttr = useBlur ? ' filter="url(#cu-blur)"' : '';

    // Layer 3 (Main card): shadow filter (empty string for neo — it uses a hard offset rect).
    const filterDef = panelFilterDef(style, 'cu-sh');
    const { beforeClip, background } = panelElements(style, { x: 0, y: 0, w: W, h: H, r, seed: 0, filterId: 'cu-sh' });

    // clipPath ensures the accent stripe and all content stay within the card's rounded corners.
    const clipDef = `<clipPath id="cu-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;

    // Accent stripe: for neo, inset by outlineWidth (8px) so the black outline runs unbroken.
    // Width is animated: 0 → full during entrance, full → 0 during exit.
    // Opacity: 1.0 normally; briefly dips during hold pulse windows.
    const stripeX = isNeo ? ow : 0;
    const stripeY = isNeo ? ow : 0;
    const stripe = `<rect x="${n2(stripeX)}" y="${n2(stripeY)}" width="${n2(stripeW)}" height="8" rx="4" fill="${accent}" opacity="${stripeOpacity}"/>`;

    // Accent border ring (non-neo only — neo uses the 8px black outline from panelElements).
    const border = isNeo ? '' : `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="none" stroke="${accent}" stroke-width="3"/>`;

    // Number text, vertically centred.
    const numY = cy + numSize * 0.36;
    const numX = cx;

    // Number element: wrap in a bounce-scale group when active.
    const textEl = `<text x="${n2(numX)}" y="${n2(numY)}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${numColor}"${numFilterAttr} text-anchor="middle">${esc(label)}</text>`;
    const numEl = inBounce
      ? `<g transform="translate(${n2(numX)},${n2(numY)}) scale(${numBounce}) translate(${n2(-numX)},${n2(-numY)})">${textEl}</g>`
      : textEl;

    // Structure: outer group (opacity + scale transform) → beforeClip (neo shadow rect) →
    // inner clip group (panel background + stripe + border + number).
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}${blurFilterDef}</defs>`
      + `<g opacity="${finalOpacity}" transform="translate(${n2(cx)},${n2(cy + exitDeltaY)}) scale(${n2(sc)}) translate(${n2(-cx)},${n2(-cy)})">`
      + beforeClip
      + `<g clip-path="url(#cu-clip)">`
      + background
      + stripe
      + border
      + numEl
      + `</g>`
      + `</g>`
      + `</svg>`;
    return svg;
  },

  /**
   * Local-time spans where the frame changes.
   * Covers: entrance + stripe fill, count-up window, bounce + flash, exit stripe + card,
   * and hold-pulse windows centered at absolute 2-s marks (t=2 s, 4 s, 6 s …).
   */
  spans(d, _params) {
    const countEndT = countEndTime(d);
    const exitStart = Math.max(d - EXIT_DUR, COUNT_START_S);
    const holdStart = countEndT + FLASH_DUR;

    // Hold-pulse spans: ±PULSE_HALF around each 2-s mark that falls within hold phase.
    const pulseSpans = [];
    const firstCenter = Math.ceil(holdStart / PULSE_PERIOD) * PULSE_PERIOD;
    for (let pc = firstCenter; pc - PULSE_HALF < exitStart; pc += PULSE_PERIOD) {
      const pStart = Math.max(pc - PULSE_HALF, holdStart);
      const pEnd   = Math.min(pc + PULSE_HALF, exitStart);
      if (pStart < pEnd) pulseSpans.push([pStart, pEnd]);
    }

    return [
      [0, ENTRANCE_DUR],                          // card entrance (opacity, scale)
      [0, STRIPE_DUR],                            // accent stripe fill-in (overlaps entrance)
      [COUNT_START_S, countEndT + FLASH_DUR],     // count + bounce window + flash window
      [exitStart, d],                             // exit: card fade + stripe shrink
      ...pulseSpans,                              // hold pulse windows at 2 s, 4 s, …
    ];
  },
};
