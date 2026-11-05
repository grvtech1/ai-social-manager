// Move: apple-toggles — iOS-style settings card with animated switch flips.
// Idea from the open-source Vibha-Ramprakash/claude-video-effects set (MIT).
// We write our own SVG move in our card styles; do not copy her code or white-iOS-only look.
//
// Spec: AI-PopUp-work/skills/aipop-motion/specs/vibha-nov04/apple-toggles.md
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Pure: same inputs always produce the same outputs. Relative imports only.

import { clamp, lerp } from '../shared/ease.js';
import { pop, settle, DURATIONS } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

const n2  = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Spec constants ─────────────────────────────────────────────────────────────
const CANVAS_W   = 1080;
const CARD_W     = Math.round(0.72  * CANVAS_W);        // 778 px (spec line 1: 72% of canvas)
const CARD_RX    = Math.round(0.055 * CARD_W);           // 43 px  (spec line 1: 5.5% of width)
const SWITCH_W   = Math.round(0.135 * CANVAS_W);         // 146 px (spec line 2)
const SWITCH_H   = Math.round(0.08  * CANVAS_W);         // 86 px  (spec line 2)
const SWITCH_DUR = 0.2;                                   // 6 frames at 30 fps (spec line 2)
const OFF_GREY   = '#e9e9eb';                             // rgb(233,233,235) (spec line 2)

const ENTRANCE_DUR = DURATIONS.short;                     // 10/30 = 0.333 s (spec line 3)
const EXIT_DUR     = 0.2;                                 // 0.2 s fade (spec line 3)

const LABEL_SIZE   = 54;                                  // spec: ideal 54 px; > TYPE_SCALE.minimum=28
const TYPE_SCALE_MIN = 28;                                // matches motion.js TYPE_SCALE.minimum
// Switch column starts at x=596 (W-36-SWITCH_W), label starts at x=36.
// Available column = 596 - 36 = 560 px (spec line 4).
const LABEL_COL_W  = 560;                                 // px available for label text

const FLOAT_PERIOD = 2.0;                                 // ambient shadow breathe period (s)
const FLOAT_AMP    = 1.5;                                 // shadow stdDeviation amplitude
const KNOB_OVERSHOOT = 0.09;                              // bump height; with settle() the peak is ~1.03 of travel (limit 6 %)

// onColor regex — must match to pass through to SVG attributes (prevents injection).
const ON_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// Row height: spec line 1 — min(135, 500/rows)
function rowHeight(n) {
  if (n <= 3) return 135;
  if (n === 4) return 125;
  return 100; // 5 rows: min(135, 100) = 100
}

// Switch knob horizontal anchor positions (relative to track left edge)
const KNOB_X_OFF = SWITCH_H / 2;                          // 43 px from track left (OFF end)
const KNOB_X_ON  = SWITCH_W - SWITCH_H / 2;               // 103 px from track left (ON end)
const KNOB_R     = SWITCH_H / 2 - 5;                      // 38 px knob radius (5 px inset)

// Blend OFF grey (#e9e9eb) → accent over switch transition
function blendTrack(accHex, k) {
  if (k <= 0) return OFF_GREY;
  if (k >= 1) return accHex;
  const hex = (accHex ?? '#3a5bff').replace('#', '');
  if (hex.length !== 6) return k >= 0.5 ? accHex : OFF_GREY;
  const r2 = parseInt(hex.slice(0, 2), 16);
  const g2 = parseInt(hex.slice(2, 4), 16);
  const b2 = parseInt(hex.slice(4, 6), 16);
  const r  = Math.round(lerp(233, r2, k));
  const g  = Math.round(lerp(233, g2, k));
  const b  = Math.round(lerp(235, b2, k));
  const h  = (c) => c.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

// Shrink font size until label fits in LABEL_COL_W, stopping at TYPE_SCALE_MIN.
// Steps by 2 px for smooth degradation.
function fittedFontSize(text) {
  for (let sz = LABEL_SIZE; sz > TYPE_SCALE_MIN; sz -= 2) {
    if (measure(text, sz, 600) <= LABEL_COL_W) return sz;
  }
  return TYPE_SCALE_MIN;
}

// Coerce a list that may contain string numbers (from editor form) to real numbers.
// Only strings are coerced; null/undefined/boolean are left as-is so validate() can
// reject them.  Returns null if the array is empty (treat as "use defaults").
function coerceNumberList(arr) {
  if (!Array.isArray(arr)) return arr;
  const out = arr.map((v) => (typeof v === 'string' ? Number(v) : v));
  return out.length === 0 ? null : out;
}

export const move = {
  id:      'apple-toggles',
  version: 1,
  defaults: Object.freeze({ rows: ['2FA', 'Auto-update'] }),
  paramsSchema: Object.freeze({
    rows:    { type: 'list',   label: 'Rows (each 1-28 chars)',           default: ['2FA', 'Auto-update'] },
    ticks:   { type: 'list',   label: 'Tick times in seconds (optional)', default: null },
    onColor: { type: 'string', label: 'ON colour (optional #RRGGBB)',     default: null },
    off:     { type: 'list',   label: 'Row indexes that stay OFF',        default: [] },
  }),

  // ── validate ────────────────────────────────────────────────────────────────
  validate(params) {
    const { rows, onColor } = params ?? {};
    // Coerce string lists from editor textarea (numbers arrive as strings after form split).
    let ticks = coerceNumberList((params ?? {}).ticks);
    let off   = coerceNumberList((params ?? {}).off);

    if (!Array.isArray(rows)) return { ok: false, reason: 'rows must be an array' };
    if (rows.length < 2)      return { ok: false, reason: 'at least 2 rows required' };
    if (rows.length > 5)      return { ok: false, reason: 'at most 5 rows allowed' };
    for (const r of rows) {
      if (typeof r !== 'string' || r.length < 1)
        return { ok: false, reason: 'each row must be a non-empty string' };
      if (r.length > 28)
        return { ok: false, reason: `row too long (max 28 chars): "${r.slice(0, 20)}"` };
      // Spec line 4: label must fit at minimum font size, else reject.
      if (measure(r, TYPE_SCALE_MIN, 600) > LABEL_COL_W)
        return { ok: false, reason: `label too long to fit at ${TYPE_SCALE_MIN} px: "${r.slice(0, 20)}"` };
    }

    // onColor: must be absent or a strict #RRGGBB hex (prevents attribute injection).
    // A blank string is what the editor sends when the box is cleared: treat it as not set.
    if (onColor != null && onColor !== '') {
      if (typeof onColor !== 'string' || !ON_COLOR_RE.test(onColor))
        return { ok: false, reason: `onColor must be a #RRGGBB hex colour; got: ${JSON.stringify(onColor)}` };
    }

    if (ticks != null) {
      if (!Array.isArray(ticks))
        return { ok: false, reason: 'ticks must be an array' };
      if (ticks.length !== rows.length)
        return { ok: false, reason: `ticks length (${ticks.length}) must equal rows length (${rows.length})` };
      for (let i = 0; i < ticks.length; i++) {
        const tk = ticks[i];
        if (typeof tk !== 'number' || !Number.isFinite(tk) || tk < 0)
          return { ok: false, reason: `ticks[${i}] must be a finite non-negative number; got: ${tk}` };
      }
      for (let i = 1; i < ticks.length; i++) {
        if (ticks[i] <= ticks[i - 1])
          return { ok: false, reason: `ticks must be ascending: ticks[${i}]=${ticks[i]} <= ticks[${i - 1}]=${ticks[i - 1]}` };
      }
    }

    if (off != null) {
      if (!Array.isArray(off))
        return { ok: false, reason: 'off must be an array' };
      for (const idx of off) {
        if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length)
          return { ok: false, reason: `off index ${idx} out of range (valid: 0..${rows.length - 1})` };
      }
    }
    return { ok: true };
  },

  // ── size ─────────────────────────────────────────────────────────────────────
  size(params, tokens) {
    const rows = params?.rows ?? move.defaults.rows;
    const n    = rows.length;
    const rh   = rowHeight(n);
    const pad  = panelPad(tokens);
    return { w: CARD_W + pad, h: n * rh + pad };
  },

  // ── frame ────────────────────────────────────────────────────────────────────
  frame(t, d, params, tokens) {
    const { rows, onColor } = { ...move.defaults, ...params };
    // Coerce string lists from editor form before use.
    const rawTicks = coerceNumberList((params ?? {}).ticks);
    const rawOff   = coerceNumberList((params ?? {}).off);

    const n       = rows.length;
    const rh      = rowHeight(n);
    const H       = n * rh;
    const W       = CARD_W;

    // Resolved ticks: custom or default (0.45 + 0.34 * rowIndex)
    const resolvedTicks = rawTicks ?? rows.map((_, i) => 0.45 + 0.34 * i);

    // onColor: validate before use — fall back to accent on any invalid value.
    const safeOnColor = (typeof onColor === 'string' && ON_COLOR_RE.test(onColor))
      ? onColor : null;
    const accent = safeOnColor ?? tokens?.accent ?? '#3a5bff';
    const ink    = tokens?.ink ?? '#0e1330';
    const offSet = new Set(rawOff ?? []);

    // ── Custom entrance: scale 0.6 → 1.0 (spec line 3: NOT standard cardFrameState 0.9) ──
    // Scale is CLAMPED to 1.0 (Math.min) so the card never exceeds its SVG viewport bounds.
    const entK      = clamp(t / ENTRANCE_DUR);
    const sc        = Math.min(1.0, lerp(0.6, 1.0, pop(entK)));
    const panelOp   = clamp(entK * 3);             // fast opacity ramp (0→1 in first third)
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK     = clamp((t - exitStart) / EXIT_DUR);
    const opacity   = n2(panelOp * (1 - exitK));
    const exitDeltaY = n2(exitK * exitK * 6);       // 6 px slide-down on exit

    // ── Ambient motion: shadow breathe (quality bar 7: never frozen) ──────────
    // Math.sin is deterministic and NOT in the forbidden list.
    // Modulate the knob drop-shadow stdDeviation rather than translating the card,
    // so the card stays inside its SVG viewport at all times (spec line 6 fix).
    const ambientK  = Math.sin(2 * Math.PI * t / FLOAT_PERIOD); // -1..+1
    const shadowSd  = n2(3 + FLOAT_AMP * ambientK);             // range: 1.5 – 4.5

    // ── Panel setup ───────────────────────────────────────────────────────────
    const pad      = panelPad(tokens);
    const svgW     = W + pad;
    const svgH     = H + pad;
    const filterId = 'at-sh';
    const filterDef = panelFilterDef(tokens, filterId);

    // Knob drop-shadow filter — stdDeviation breathes gently (ambient motion).
    const knobFiltDef = `<filter id="at-kf" x="-100%" y="-100%" width="300%" height="300%">`
      + `<feDropShadow dx="0" dy="2" stdDeviation="${shadowSd}" flood-color="#000000" flood-opacity="0.2"/>`
      + `</filter>`;

    const { beforeClip, background } = panelElements(tokens, {
      x: 0, y: 0, w: W, h: H, r: CARD_RX, seed: 0, filterId,
    });
    const clipDef = `<clipPath id="at-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_RX}"/></clipPath>`;

    // ── Card content (inside clip) ────────────────────────────────────────────
    let content = background;

    // Row separators: 1-2 px hairlines between rows (spec line 4).
    // Use iOS-style #c5c5c7 (R=197, G=197, B=197) for white-bg styles (blue/pink),
    // slightly stronger ink for neo's textured paper background.
    const isNeo = tokens?.panelKind === 'outline-offset';
    const sepColor = isNeo ? ink : '#c5c5c7';
    const sepOpacity = isNeo ? ' opacity="0.18"' : '';
    for (let i = 1; i < n; i++) {
      const sepY = i * rh;
      content += `<rect x="0" y="${sepY}" width="${W}" height="1" fill="${sepColor}"${sepOpacity}/>`;
    }

    // Switch column: right-aligned with 36 px margin
    const swColX = W - 36 - SWITCH_W;

    for (let i = 0; i < n; i++) {
      const rowCY = i * rh + rh / 2;

      // Label text — fitted font size keeps every label above TYPE_SCALE_MIN (spec line 4).
      // hinglish-ok: on-video row label from user/director — Hinglish content allowed
      const lsz    = fittedFontSize(rows[i]);
      const labelY = n2(rowCY + lsz * 0.36);
      content += `<text x="36" y="${labelY}" font-family="Inter" font-weight="600" `
        + `font-size="${lsz}" fill="${ink}">${esc(rows[i])}</text>`;

      // Switch track (pill shape; spec line 2)
      const swX      = swColX;
      const swY      = n2(rowCY - SWITCH_H / 2);
      const swRx     = SWITCH_H / 2;

      const tick      = resolvedTicks[i];
      // Rows in `off` array never flip: switchK stays 0 for them (spec line 5)
      const switchK   = offSet.has(i) ? 0 : clamp((t - tick) / SWITCH_DUR);
      // spec: settle easing for knob travel + a tiny landing overshoot (<= 6 % of travel).
      // The bump is 0 at both ends, so the knob rests exactly on OFF / ON.
      const switchProg = settle(switchK) + KNOB_OVERSHOOT * Math.sin(Math.PI * switchK) * switchK * switchK;
      const trackFill  = blendTrack(accent, switchK); // blend OFF grey → onColor

      content += `<rect x="${n2(swX)}" y="${swY}" width="${SWITCH_W}" height="${SWITCH_H}" `
        + `rx="${swRx}" fill="${trackFill}"/>`;

      // Knob: white circle, travels from KNOB_X_OFF (left cap) to KNOB_X_ON (right cap)
      const knobX = n2(swX + KNOB_X_OFF + (KNOB_X_ON - KNOB_X_OFF) * switchProg);
      const knobY = n2(rowCY);
      content += `<circle cx="${knobX}" cy="${knobY}" r="${KNOB_R}" fill="#ffffff" filter="url(#at-kf)"/>`;

      // ── Tap ripple micro-interaction (reference quality bar: cursor micro-motion) ─
      // Ring tracks the knob position (tapX = knobX) to prevent two separate circles from
      // appearing in the same frame during the transition (Issue 8: double-render fix).
      if (!offSet.has(i)) {
        const tapWin   = 0.35;                          // total tap animation window (s)
        const tapStart = tick - 0.08;
        const tapEnd   = tick + tapWin;
        if (t >= tapStart && t < tapEnd) {
          const tapK  = (t - tapStart) / (tapWin + 0.08);
          const tapR  = n2(KNOB_R + 20 * tapK);         // ring grows outward from knob edge
          const tapOp = n2(0.6 * (1 - tapK));
          const tapX  = knobX;                           // follow knob; prevents double-circle render
          const tapY  = n2(rowCY);
          content += `<circle cx="${tapX}" cy="${tapY}" r="${tapR}" fill="none" `
            + `stroke="${accent}" stroke-width="3" opacity="${tapOp}"/>`;
        }
      }
    }

    // ── Neo: explicit full-perimeter stroke OUTSIDE the clip group ───────────
    // spec line 6: neo requires "continuous black outline + hard offset shadow" as two
    // separate elements. The clip group inner stroke is insufficient because the outer
    // half of the stroke is clipped, leaving top and left edges without visible black line.
    // This rect is drawn OUTSIDE the clip group so all four sides are unclipped.
    const neoStroke = isNeo
      ? `<rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_RX}" `
        + `fill="none" stroke="#111111" stroke-width="4"/>`
      : '';

    // ── Outer group: opacity + scale + exit slide ─────────────────────────────
    // Scale is clamped to 1.0 above, so the card never clips at the SVG viewport edges.
    // Ambient motion is the knob shadow breathe (not a translate), keeping the card in-bounds.
    const cx = n2(W / 2);
    const cy = n2(H / 2);
    const transform = `translate(${cx},${n2(Number(cy) + exitDeltaY)}) scale(${n2(sc)}) translate(${n2(-Number(cx))},${n2(-Number(cy))})`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}${knobFiltDef}</defs>`
      + `<g opacity="${opacity}" transform="${transform}">`
      + beforeClip
      + `<g clip-path="url(#at-clip)">${content}</g>`
      + neoStroke
      + `</g>`
      + `</svg>`;
  },

  // ── spans ────────────────────────────────────────────────────────────────────
  spans(d, params) {
    const rows  = params?.rows ?? move.defaults.rows;
    const n     = rows.length;
    const ticks = coerceNumberList((params ?? {}).ticks)
      ?? rows.map((_, i) => 0.45 + 0.34 * i);
    const spans = [];

    // Entrance
    spans.push([0, Math.min(ENTRANCE_DUR + 0.1, d)]);

    // Per-switch transition windows (include tap ripple window)
    for (let i = 0; i < n; i++) {
      const t0 = ticks[i];
      if (typeof t0 === 'number' && Number.isFinite(t0) && t0 < d) {
        spans.push([Math.max(0, t0 - 0.1), Math.min(t0 + SWITCH_DUR + 0.4, d)]);
      }
    }

    // Ambient shadow breathe windows (periodic through hold phase)
    const lastTick = ticks[n - 1];
    const tAllOn  = (typeof lastTick === 'number' && Number.isFinite(lastTick))
      ? lastTick + SWITCH_DUR : ENTRANCE_DUR;
    const tHoldEnd = Math.max(d - EXIT_DUR - 0.05, tAllOn + 0.1);
    if (tHoldEnd > tAllOn) {
      let st = tAllOn;
      while (st < tHoldEnd) {
        const se = Math.min(st + FLOAT_PERIOD / 2, tHoldEnd);
        spans.push([st, se]);
        st += FLOAT_PERIOD / 2;
      }
    }

    // Exit
    if (d > EXIT_DUR) spans.push([Math.max(0, d - EXIT_DUR - 0.05), d]);

    return spans;
  },
};
