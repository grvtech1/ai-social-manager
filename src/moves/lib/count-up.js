// Move: count-up — a number counting to its final value with Indian grouping and an optional unit.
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

// ── defaults ─────────────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({ from: 0, to: 0, unit: null });

// Entrance: short duration token (10f at 30fps); exit: last 0.2 s of duration.
const ENTRANCE_DUR = DURATIONS.short;
const EXIT_DUR = 0.2;
// Width and height of the overlay card (1080×1920 canvas pixels).
const W = 420;
const H = 220;
// Maximum text width with 16 px padding each side.
const MAX_TEXT_W = W - 32;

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
  // Count ends well before the exit: finishes at ~30 % of the clip's hold time.
  const countEnd = ENTRANCE_DUR + (d - ENTRANCE_DUR - EXIT_DUR) * 0.3;
  const k = easeOut(clamp((t - ENTRANCE_DUR) / Math.max(countEnd - ENTRANCE_DUR, 0.01)));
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
  version: 1,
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
   * Entrance: scale from 0.5 with easeBack over ENTRANCE_DUR.
   * Count: number ticks up during the hold, finishes at ~30 % through the clip.
   * Exit: fade out over EXIT_DUR at the end.
   */
  frame(t, d, params, style) {
    const { unit = null } = params ?? {};
    const resolved = { ...DEFAULTS, ...params };

    // Entrance: scale 0.9 → pop overshoot → 1.0 + opacity 0→1 over DURATIONS.short.
    const entK = prog(t, 0, ENTRANCE_DUR);
    const sc = lerp(0.9, 1, pop(entK));   // starts at 0.9 (not 0.5)
    const opacity = clamp(entK * 3);      // fade in over first third of entrance

    // Exit: fade + 6px slide-down over EXIT_DUR.
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK = prog(t, exitStart, EXIT_DUR);
    const finalOpacity = n2(opacity * (1 - exitK));
    // 6px slide-down (ease-in: accelerates out)
    const exitDeltaY = n2(exitK * exitK * 6);

    const label = displayValue(t, d, resolved);

    // Auto-fit: find the largest font size where the final label fits in the card.
    const finLabel = finalLabelStr(resolved);
    const defaultNumSize = unit ? 96 : 108;
    const numSize = fittedSize(finLabel, defaultNumSize);

    const r = 36;
    const ink = style.ink ?? '#0E1330';
    const accent = style.accent ?? '#3A5BFF';
    const isNeo = style?.panelKind === 'outline-offset';

    // Panel helpers: derive SVG elements from the token set.
    const pad = panelPad(style);
    const svgW = W + pad;
    const svgH = H + pad;
    const cx = W / 2;
    const cy = H / 2;

    // Layer 3 (Main card): shadow filter (empty string for neo — it uses a hard offset rect).
    const filterDef = panelFilterDef(style, 'cu-sh');
    const { beforeClip, background } = panelElements(style, { x: 0, y: 0, w: W, h: H, r, seed: 0, filterId: 'cu-sh' });

    // clipPath ensures the accent stripe and all content stay within the card's rounded corners.
    const clipDef = `<clipPath id="cu-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}"/></clipPath>`;

    // Accent stripe: for neo, inset by outlineWidth (8px) so the black outline runs unbroken
    // around the full perimeter. For blue/pink, the stripe sits flush at y=0.
    const ow = style?.outlineWidth ?? 0;
    const stripe = isNeo
      ? `<rect x="${ow}" y="${ow}" width="${W - 2 * ow}" height="8" rx="4" fill="${accent}"/>`
      : `<rect x="0" y="0" width="${W}" height="8" rx="4" fill="${accent}"/>`;
    const border = isNeo ? '' : `<rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="none" stroke="${accent}" stroke-width="3"/>`;

    // Number text, vertically centred.
    const numY = cy + numSize * 0.36;
    const numEl = `<text x="${cx}" y="${numY}" font-family="Inter" font-weight="800" font-size="${numSize}" fill="${ink}" text-anchor="middle">${esc(label)}</text>`;

    // Structure: outer group (opacity + scale transform) contains beforeClip (neo offset shadow
    // rect, drawn outside the clip) then inner clip group (panel + stripe + content).
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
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

  /** Local-time spans where the frame changes (entrance + count animation). */
  spans(d, _params) {
    const countEnd = ENTRANCE_DUR + (d - ENTRANCE_DUR - EXIT_DUR) * 0.3;
    return [[0, countEnd]];
  },
};
