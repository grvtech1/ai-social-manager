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
const FLOAT_PERIOD = 2.0;                                 // ambient motion period (s) — quality bar 7
const FLOAT_AMP    = 3.0;                                 // ambient Y amplitude (px)

// Row height: spec line 1 — min(135, 500/rows)
function rowHeight(n) {
  if (n <= 3) return 135;
  if (n === 4) return 125;
  return 100; // 5 rows: min(135, 100) = 100
}

// Switch knob horizontal anchor positions (relative to track left edge)
// The pill cap centres sit at ±SWITCH_H/2 from the track edges.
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

export const move = {
  id:      'apple-toggles',
  version: 1,
  defaults: Object.freeze({ rows: ['2FA', 'Auto-update'] }),
  paramsSchema: Object.freeze({
    rows:    { type: 'list',   label: 'Rows (each 1-28 chars)',           default: ['2FA', 'Auto-update'] },
    ticks:   { type: 'list',   label: 'Tick times in seconds (optional)', default: null },
    onColor: { type: 'string', label: 'ON colour (optional)',             default: null },
    off:     { type: 'list',   label: 'Row indexes that stay OFF',        default: [] },
  }),

  // ── validate ────────────────────────────────────────────────────────────────
  validate(params) {
    const { rows, ticks, off } = params ?? {};
    if (!Array.isArray(rows)) return { ok: false, reason: 'rows must be an array' };
    if (rows.length < 2)      return { ok: false, reason: 'at least 2 rows required' };
    if (rows.length > 5)      return { ok: false, reason: 'at most 5 rows allowed' };
    for (const r of rows) {
      if (typeof r !== 'string' || r.length < 1)
        return { ok: false, reason: 'each row must be a non-empty string' };
      if (r.length > 28)
        return { ok: false, reason: `row too long (max 28 chars): "${r.slice(0, 20)}"` };
    }
    if (ticks != null) {
      if (!Array.isArray(ticks))
        return { ok: false, reason: 'ticks must be an array' };
      if (ticks.length !== rows.length)
        return { ok: false, reason: `ticks length (${ticks.length}) must equal rows length (${rows.length})` };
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
    const { rows, ticks: rawTicks, onColor, off: rawOff } =
      { ...move.defaults, ...params };
    const n       = rows.length;
    const rh      = rowHeight(n);
    const H       = n * rh;
    const W       = CARD_W;

    // Resolved ticks: custom or default (0.45 + 0.34 * rowIndex)
    const resolvedTicks = rawTicks ?? rows.map((_, i) => 0.45 + 0.34 * i);

    const accent = onColor ?? tokens?.accent ?? '#3a5bff';
    const ink    = tokens?.ink ?? '#0e1330';
    const offSet = new Set(rawOff ?? []);

    // ── Custom entrance: scale 0.6 → 1.0 (spec line 3: NOT standard cardFrameState 0.9) ──
    // Spec: "scale pop 0.6 → 1.0 with the pop easing, done by frame 11 (0.38 s)"
    const entK      = clamp(t / ENTRANCE_DUR);
    const sc        = lerp(0.6, 1.0, pop(entK));
    const panelOp   = clamp(entK * 3);             // fast opacity ramp (0→1 in first third)
    const exitStart = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK     = clamp((t - exitStart) / EXIT_DUR);
    const opacity   = n2(panelOp * (1 - exitK));
    const exitDeltaY = n2(exitK * exitK * 6);       // 6 px slide-down on exit

    // ── Ambient float (quality bar 7: never frozen) ────────────────────────────
    // Math.sin is deterministic and NOT in the forbidden list (Date/random/fetch/@keyframes/animation/foreignObject).
    // sin(0)=0 at t=0 for a clean start. Period = 2.0 s, amplitude = 3 px.
    const ambientY = n2(FLOAT_AMP * Math.sin(2 * Math.PI * t / FLOAT_PERIOD));

    // ── Panel setup ───────────────────────────────────────────────────────────
    const pad      = panelPad(tokens);
    const svgW     = W + pad;
    const svgH     = H + pad;
    const filterId = 'at-sh';
    const filterDef = panelFilterDef(tokens, filterId);

    // Knob drop-shadow filter (soft white circle shadow)
    const knobFiltDef = `<filter id="at-kf" x="-100%" y="-100%" width="300%" height="300%">`
      + `<feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.2"/>`
      + `</filter>`;

    const { beforeClip, background } = panelElements(tokens, {
      x: 0, y: 0, w: W, h: H, r: CARD_RX, seed: 0, filterId,
    });
    const clipDef = `<clipPath id="at-clip"><rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_RX}"/></clipPath>`;

    // ── Card content (inside clip) ────────────────────────────────────────────
    let content = background;

    // Row separators: 1 px hairlines between rows (spec line 4)
    for (let i = 1; i < n; i++) {
      const sepY = i * rh;
      content += `<rect x="0" y="${sepY}" width="${W}" height="1" fill="${ink}" opacity="0.1"/>`;
    }

    // Switch column: right-aligned with 36 px margin
    const swColX = W - 36 - SWITCH_W;

    for (let i = 0; i < n; i++) {
      const rowCY = i * rh + rh / 2;

      // Label text (spec line 4: >= TYPE_SCALE.minimum=28, ideal 54 px at 1080)
      const labelY = n2(rowCY + LABEL_SIZE * 0.36);
      // hinglish-ok: on-video row label from user/director — Hinglish content allowed
      content += `<text x="36" y="${labelY}" font-family="Inter" font-weight="600" `
        + `font-size="${LABEL_SIZE}" fill="${ink}">${esc(rows[i])}</text>`;

      // Switch track (pill shape; spec line 2)
      const swX      = swColX;
      const swY      = n2(rowCY - SWITCH_H / 2);
      const swRx     = SWITCH_H / 2;

      const tick      = resolvedTicks[i];
      // Rows in `off` array never flip: switchK stays 0 for them (spec line 5)
      const switchK   = offSet.has(i) ? 0 : clamp((t - tick) / SWITCH_DUR);
      const switchProg = settle(switchK);           // spec: settle easing for knob travel
      const trackFill  = blendTrack(accent, switchK); // blend OFF grey → onColor

      content += `<rect x="${n2(swX)}" y="${swY}" width="${SWITCH_W}" height="${SWITCH_H}" `
        + `rx="${swRx}" fill="${trackFill}"/>`;

      // Knob: white circle, travels from KNOB_X_OFF (left cap) to KNOB_X_ON (right cap)
      const knobX = n2(swX + KNOB_X_OFF + (KNOB_X_ON - KNOB_X_OFF) * switchProg);
      const knobY = n2(rowCY);
      content += `<circle cx="${knobX}" cy="${knobY}" r="${KNOB_R}" fill="#ffffff" filter="url(#at-kf)"/>`;
    }

    // ── Outer group: opacity + scale + exit slide + ambient float ─────────────
    const cx = n2(W / 2);
    const cy = n2(H / 2);
    const totalDeltaY = n2(exitDeltaY + ambientY);
    const transform   = `translate(${cx},${n2(Number(cy) + totalDeltaY)}) scale(${n2(sc)}) translate(${n2(-Number(cx))},${n2(-Number(cy))})`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}${knobFiltDef}</defs>`
      + `<g opacity="${opacity}" transform="${transform}">`
      + beforeClip
      + `<g clip-path="url(#at-clip)">${content}</g>`
      + `</g>`
      + `</svg>`;
  },

  // ── spans ────────────────────────────────────────────────────────────────────
  spans(d, params) {
    const rows  = params?.rows ?? move.defaults.rows;
    const n     = rows.length;
    const ticks = params?.ticks ?? rows.map((_, i) => 0.45 + 0.34 * i);
    const spans = [];

    // Entrance
    spans.push([0, Math.min(ENTRANCE_DUR + 0.1, d)]);

    // Per-switch transition windows
    for (let i = 0; i < n; i++) {
      const t0 = ticks[i];
      if (t0 < d) spans.push([Math.max(0, t0 - 0.05), Math.min(t0 + SWITCH_DUR + 0.1, d)]);
    }

    // Ambient motion windows (periodic through hold phase)
    const tAllOn  = ticks[n - 1] + SWITCH_DUR;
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
