// huge-strike — one huge word on a card, wiped in left to right, then struck out by a
// hand-drawn red line; an optional small replacement word pops in under it.
// Idea from the Vibha-Ramprakash effects set (MIT) — our own SVG implementation.
//
// Pure SVG move: frame(t, d, params, tokens) returns an SVG string.
// No Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Relative imports only. No imports from src/media.
//
// Layout (card zone is centred by the engine, so the overlay is centred at y=430):
//   The SVG keeps a transparent strip at the bottom so the WORD centre lands on y=380
//   (spec line 1) when the engine centres the overlay in the card zone.

import { clamp, lerp, prog } from '../shared/ease.js';
import { pop, settle, snap, float, DURATIONS, cardFrameState } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';
import { stripControl } from '../shared/text-safe.js';

// ── Small helpers ─────────────────────────────────────────────────────────────

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

// ── Spec constants ────────────────────────────────────────────────────────────

const WORD_SIZE_MIN  = 130;   // px — spec line 1
const WORD_SIZE_MAX  = 300;   // px — spec line 1
const TEXT_MAX_CHARS = 10;
const REPL_MAX_CHARS = 14;
const AT_MIN         = 0.3;   // s
const AT_DEFAULT     = 0.6;   // s
const HOLD_BEFORE_EXIT = 0.5; // s — spec: at <= duration - 0.5

const REVEAL_DUR     = 0.35;  // s — spec line 2 (left-to-right clip, settle easing)
const STRIKE_DUR     = 0.18;  // s — spec line 3
const DIM_DUR        = 0.15;  // s — spec line 4
const WORD_DIM_TO    = 0.55;  // spec line 4
const REPL_DELAY     = 0.15;  // s after the strike ends — spec line 5
const EXIT_DUR       = 0.2;   // s — spec line 6
// The shared entrance (card scale 0.9 -> 1 and fade) runs a little longer than the wipe,
// so the card is still settling while the word wipes in (not a hard pop).
const ENTRANCE_DUR   = DURATIONS.medium;

const STRIKE_FROM    = 0.04;  // fraction of the word width — spec line 3
const STRIKE_TO      = 0.96;
const STRIKE_SLOPE   = Math.tan((3 * Math.PI) / 180); // about 3 degrees up
const LINE_W_FRAC    = 0.045;
const LINE_W_MIN     = 8;
const LINE_W_MAX     = 16;
const WOBBLE_PX      = 2;     // spec line 3: seeded sine of 1-3 px
const SHIMMER_PX     = 1.5;   // quality extra: 1-2 px while holding
const REPL_FRAC      = 0.3;   // spec line 5: 30 % of the word height
const REPL_SIZE_MIN  = 56;

// Default strike red: >= 3.7:1 on white and on all four neo papers (checked in the tests).
const STRIKE_RED     = '#D4181A';
const STRIKE_RED_DARK = '#7A0C0E';
const NEO_INK        = '#111111';

// ── Card geometry ─────────────────────────────────────────────────────────────

const CAP_HEIGHT     = 0.727; // Inter capital height / font size
const ZONE_W         = 1000;  // card zone width (layout.js)
const NEO_PAD        = 18;    // largest panelPad (neo hard shadow)
const MARGIN         = 4;     // room for the neo 8 px outline
const PAD_X          = 42;
const PAD_Y          = 36;
const REPL_GAP       = 44;    // caps baseline -> replacement slot (clears the neo glyph shadow + outline)
const GROW_LEAD      = 0.1;   // s before the strike ends: the card starts growing to make room
const PILL_PAD_X     = 22;    // neo replacement chip padding
const PANEL_R        = 28;
const WORD_CENTRE_DY = 100;   // engine centres at 430; word centre must be 380 (spec line 1)
// Widest content (word or replacement) so the card + neo pad still fits the 1000 px zone.
const MAX_CONTENT_W  = ZONE_W - NEO_PAD - 2 * MARGIN - 2 * PAD_X; // 890

/** Font size that makes `upper` as large as fits MAX_CONTENT_W (130-300 px), or null if too wide. */
function fitWordSize(upper) {
  const em = measure(upper, 1, 800);
  if (!(em > 0)) return null;
  const size = Math.min(WORD_SIZE_MAX, Math.floor(MAX_CONTENT_W / em));
  return size < WORD_SIZE_MIN ? null : size;
}

/** All style-independent measurements for one set of params. */
function layout(rawText, rawRepl) {
  const upper = stripControl(rawText).trim().toUpperCase();
  const repl = rawRepl ? stripControl(rawRepl).trim().toUpperCase() : '';
  const fontSize = fitWordSize(upper) ?? WORD_SIZE_MIN;
  const capH = Math.round(fontSize * CAP_HEIGHT);
  const wordW = measure(upper, fontSize, 800);

  const replSize = repl ? Math.max(REPL_SIZE_MIN, Math.round(REPL_FRAC * fontSize)) : 0;
  const slotH = repl ? Math.round(replSize * 1.25) : 0;
  const replW = repl ? measure(repl, replSize, 800) : 0;

  const contentW = Math.max(wordW, repl ? replW + 2 * PILL_PAD_X : 0);
  const panelW = Math.ceil(contentW) + 2 * PAD_X; // final card width, with the replacement
  const panelW0 = Math.ceil(wordW) + 2 * PAD_X;    // card hugging the word alone
  const panelH0 = PAD_Y + capH + PAD_Y; // card hugging the word alone
  const panelH = PAD_Y + capH + (repl ? REPL_GAP + slotH : 0) + PAD_Y; // final card, with the replacement

  const wordCy = MARGIN + PAD_Y + capH / 2;
  const w = panelW + 2 * MARGIN;
  const h = Math.max(panelH + 2 * MARGIN, Math.round(WORD_CENTRE_DY + 2 * wordCy));

  return { upper, repl, fontSize, capH, wordW, replSize, slotH, replW, contentW, panelW0, panelW, panelH0, panelH, wordCy, w, h };
}

/** Seeded phase (0..2pi) from the word, so the wobble differs per word but is never random. */
function seedPhase(upper) {
  let sum = 0;
  for (const ch of upper) sum += ch.codePointAt(0) ?? 0;
  return ((sum * 37) % 628) / 100;
}

/** Ping-pong 0..1..0 with period `p` seconds, shaped by the shared float easing. */
const floatWave = (t, p) => {
  const ph = (t / p) % 2;
  return float(ph <= 1 ? ph : 2 - ph);
};

/** Keep `at` inside 0.3 <= at <= duration - 0.5 when the clip length is known. */
const effectiveAt = (at, d) => {
  const base = Number.isFinite(at) ? at : AT_DEFAULT;
  const hi = Number.isFinite(d) ? Math.max(AT_MIN, d - HOLD_BEFORE_EXIT) : Infinity;
  return clamp(base, AT_MIN, hi);
};

// ── Move ──────────────────────────────────────────────────────────────────────

export const move = {
  id: 'huge-strike',
  version: 1,

  defaults: Object.freeze({
    text: 'WRONG',
    at: AT_DEFAULT,
  }),

  paramsSchema: Object.freeze({
    text:        { type: 'text',   label: 'Word (1-10 letters)',                   default: 'WRONG' },
    at:          { type: 'number', label: 'Strike starts at (seconds)',            default: AT_DEFAULT, min: AT_MIN },
    replacement: { type: 'text',   label: 'New word under it (optional)',          default: '', optional: true },
    strikeColor: { type: 'text',   label: 'Strike colour, like #D4181A (optional)', default: '', optional: true },
  }),

  validate(params) {
    const { text, at = AT_DEFAULT, replacement, strikeColor } = params ?? {};

    const cleanText = typeof text === 'string' ? stripControl(text).trim() : '';
    if (cleanText.length === 0) {
      return { ok: false, reason: 'text must be a non-empty string' };
    }
    if (cleanText.length > TEXT_MAX_CHARS) {
      return { ok: false, reason: `text must be 1-${TEXT_MAX_CHARS} characters (max ${TEXT_MAX_CHARS})` };
    }
    if (typeof at !== 'number' || !Number.isFinite(at) || at < AT_MIN) {
      return { ok: false, reason: `at must be a number >= ${AT_MIN} s` };
    }
    if (fitWordSize(cleanText.toUpperCase()) === null) {
      return { ok: false, reason: `text is too wide to fit at the minimum size (${WORD_SIZE_MIN}px)` };
    }
    if (replacement !== undefined && replacement !== null) {
      const cleanRepl = typeof replacement === 'string' ? stripControl(replacement).trim() : '';
      if (cleanRepl.length === 0) {
        return { ok: false, reason: 'replacement must be at least 1 character when provided' };
      }
      if (cleanRepl.length > REPL_MAX_CHARS) {
        return { ok: false, reason: `replacement must be 1-${REPL_MAX_CHARS} characters (max ${REPL_MAX_CHARS})` };
      }
      const lay = layout(text, replacement);
      if (lay.replW + 2 * PILL_PAD_X > MAX_CONTENT_W) {
        return { ok: false, reason: 'replacement is too wide for the card; use a shorter word' };
      }
    }
    if (strikeColor !== undefined && strikeColor !== null && strikeColor !== '' && !HEX_COLOR.test(strikeColor)) {
      return { ok: false, reason: 'strikeColor must be a hex colour like #D4181A' };
    }
    return { ok: true };
  },

  size(params, tokens) {
    const { w, h } = layout(params?.text, params?.replacement);
    const pad = panelPad(tokens);
    return { w: w + pad, h: h + pad };
  },

  frame(t, d, params, tokens) {
    const p = { ...move.defaults, ...(params ?? {}) };
    const lay = layout(p.text, p.replacement);
    const { upper, repl, fontSize, capH, wordW, replSize, slotH, replW, panelW0, panelW, panelH0, panelH, wordCy } = lay;
    const pad = panelPad(tokens);
    const W = lay.w + pad;
    const H = lay.h + pad;

    const isNeo = tokens?.panelKind === 'outline-offset';
    const ink = tokens?.ink ?? '#0E1330';
    const accent = tokens?.accent ?? '#3A5BFF';
    const strikeColor = typeof p.strikeColor === 'string' && HEX_COLOR.test(p.strikeColor) ? p.strikeColor : STRIKE_RED;
    const at = effectiveAt(p.at, d);
    const strikeEnd = at + STRIKE_DUR;
    const seed = seedPhase(upper);

    // ── Card: shared entrance + exit, panel (neo: outline + hard shadow rect) ──
    const { opacity, scale, exitDeltaY } = cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);
    const cx = n2(W / 2);
    const cy = n2(H / 2);
    // The card hugs the word first; with a replacement it grows (down, and wider if needed) around the same centre just before the pop (no blank band).
    const growK = repl ? settle(prog(t, strikeEnd - GROW_LEAD, REPL_DELAY + GROW_LEAD)) : 1;
    const cardH = n2(lerp(panelH0, panelH, growK));
    const cardW = n2(lerp(Math.min(panelW0, panelW), panelW, growK));
    const { beforeClip, background } = panelElements(tokens, {
      x: n2(MARGIN + (panelW - cardW) / 2), y: MARGIN, w: cardW, h: cardH, r: PANEL_R, seed: 0, filterId: 'hs-sh',
    });
    const filterDef = panelFilterDef(tokens, 'hs-sh');

    // ── Word ─────────────────────────────────────────────────────────────────
    const centreX = MARGIN + panelW / 2;
    const left = centreX - wordW / 2;
    const baseline = n2(wordCy + capH / 2);
    const wordOpacity = n2(lerp(1, WORD_DIM_TO, prog(t, strikeEnd, DIM_DUR)));

    // Left-to-right reveal clip (settle easing, 0.35 s). At the end it covers the full word
    // plus the neo outline and hard shadow, so nothing is cut.
    const reach = wordW + 48 + (isNeo ? 8 : 0);
    const clipW = n2(reach * settle(prog(t, 0, REVEAL_DUR)));
    const clipDef = `<clipPath id="hs-rv"><rect x="${n2(left - 24)}" y="0" width="${clipW}" height="${H}"/></clipPath>`;

    const wordAttrs = `text-anchor="middle" font-family="Inter" font-weight="800" font-size="${fontSize}"`;
    // Neo: black glyph with a continuous 8 px black outline and a hard offset shadow in the accent tone
    // (a black shadow merged into the black glyph). Glyph + shadow dim as ONE group so the shadow
    // never shows through the dimmed glyph.
    const wordEl = isNeo
      ? `<g clip-path="url(#hs-rv)" opacity="${wordOpacity}">`
        + `<text x="${n2(centreX + 8)}" y="${n2(baseline + 8)}" ${wordAttrs} fill="${accent}" stroke="${accent}" stroke-width="8" stroke-linejoin="round" paint-order="stroke">${esc(upper)}</text>`
        + `<text x="${n2(centreX)}" y="${baseline}" ${wordAttrs} fill="${ink}" stroke="${NEO_INK}" stroke-width="8" stroke-linejoin="round" paint-order="stroke">${esc(upper)}</text></g>`
      : `<g clip-path="url(#hs-rv)"><text x="${n2(centreX)}" y="${baseline}" ${wordAttrs} fill="${ink}" opacity="${wordOpacity}">${esc(upper)}</text></g>`;

    // ── Strike: hand-drawn polyline, seeded wobble, shimmer while holding ────
    let strikeEl = '';
    const strikeK = t >= at ? snap(prog(t, at, STRIKE_DUR)) : 0;
    if (strikeK > 0) {
      const x1 = left + wordW * STRIKE_FROM;
      const x2 = left + wordW * STRIKE_TO;
      const rise = (x2 - x1) * STRIKE_SLOPE;
      const shimmerAmp = SHIMMER_PX * prog(t, strikeEnd, 0.25);
      const pointAt = (u, dx, dy) => {
        const y = wordCy + rise / 2 - rise * u
          + WOBBLE_PX * Math.sin(u * Math.PI * 3 + seed)
          + shimmerAmp * Math.sin(u * Math.PI * 2 + t * 8 + seed);
        return `${n2(x1 + (x2 - x1) * u + dx)},${n2(y + dy)}`;
      };
      const steps = 20;
      const us = [];
      for (let i = 0; i < steps && i / steps < strikeK; i += 1) us.push(i / steps);
      us.push(strikeK);
      const poly = (dx, dy, color, width) => `<polyline points="${us.map((u) => pointAt(u, dx, dy)).join(' ')}" fill="none" `
        + `stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

      const lineW = clamp(Math.round(fontSize * LINE_W_FRAC), LINE_W_MIN, LINE_W_MAX);
      strikeEl = isNeo
        ? poly(5, 5, NEO_INK, lineW + 6) + poly(0, 0, NEO_INK, lineW + 6) + poly(0, 0, strikeColor, lineW)
        : poly(2, 2, STRIKE_RED_DARK, lineW) + poly(0, 0, strikeColor, lineW);
    }

    // ── Replacement: pop 0.15 s after the strike ends, then floats 3 px ──────
    let replEl = '';
    const replStart = strikeEnd + REPL_DELAY;
    if (repl && t >= replStart) {
      const k = prog(t, replStart, DURATIONS.short);
      const sc = n2(lerp(0.8, 1, pop(k)));
      const op = n2(clamp(k * 3));
      const floatY = t >= replStart + DURATIONS.short
        ? n2(3 * (floatWave(t - replStart - DURATIONS.short + 0.9, 1.8) - 0.5))
        : 0;
      const slotCy = n2(MARGIN + PAD_Y + capH + REPL_GAP + slotH / 2 + floatY);
      const textY = n2(slotCy + replSize * 0.364);
      const rcx = n2(centreX);
      const pillW = n2(replW + 2 * PILL_PAD_X);
      const pill = isNeo
        ? `<rect x="${n2(rcx - pillW / 2 + 6)}" y="${n2(slotCy - slotH / 2 + 6)}" width="${pillW}" height="${slotH}" rx="${n2(slotH / 2)}" fill="${NEO_INK}" opacity="${op}"/>`
          + `<rect x="${n2(rcx - pillW / 2)}" y="${n2(slotCy - slotH / 2)}" width="${pillW}" height="${slotH}" rx="${n2(slotH / 2)}" fill="${accent}" stroke="${NEO_INK}" stroke-width="4" opacity="${op}"/>`
        : '';
      replEl = `<g transform="translate(${rcx},${slotCy}) scale(${sc}) translate(${-rcx},${-slotCy})">${pill}`
        + `<text x="${rcx}" y="${textY}" text-anchor="middle" font-family="Inter" font-weight="800" font-size="${replSize}" `
        + `fill="${isNeo ? '#FFFFFF' : accent}" opacity="${op}">${esc(repl)}</text></g>`;
    }

    // Idle drift: the word block floats +-2 px so the hold is never frozen (before and after the strike).
    const bob = n2(2 * (2 * floatWave(t, 2.4) - 1) * prog(t, REVEAL_DUR, 0.3));

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
      + `<defs>${filterDef}${clipDef}</defs>`
      + `<g opacity="${opacity}" transform="translate(${cx},${cy}) scale(${n2(scale)}) translate(${n2(-cx)},${n2(-cy + exitDeltaY)})">`
      + beforeClip + background
      + `<g transform="translate(0,${bob})">${wordEl}${strikeEl}${replEl}</g>`
      + `</g></svg>`;
  },

  spans(d, _params) {
    // Something is always moving (wipe, strike, shimmer, float, drift): one span for the whole clip.
    return [[0, d]];
  },
};
