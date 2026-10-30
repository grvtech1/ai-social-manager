// Move: type-reveal v1 — letter-by-letter typewriter title (word1 white + word2 accent) with cursor.
// Spec M08: 1080×300 full-canvas title strip, 144px Inter 800 for both words,
//           3f/char word1 (white), 2f/char word2 (accent from tokens or accentColor param),
//           blinking cursor 8×80px (3f on / 3f off from frame 0),
//           1-frame feGaussianBlur smear (stdDeviation "3 0") on each character appearance,
//           6 post-type blink cycles, 4-frame cursor fade.
//           Entrance + exit via cardFrameState shared helper.
// Beat-the-reference (R6 flaw F23): cursor blinks throughout — absent in e16 reference strip.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Relative imports only (inside src/moves/lib or src/moves/shared).

import { cardFrameState, DURATIONS } from '../shared/motion.js';
import { measure } from '../shared/metrics.js';

// ── Canvas / spec constants ───────────────────────────────────────────────────
const FPS            = 30;
const CANVAS_W       = 1080;
const CANVAS_H       = 300;
const FONT_SIZE      = 144;         // spec: 144px Inter 800 for both words
const W1_FPL         = 3;           // frames per letter, word1 (white keyword)
const W2_FPL         = 2;           // frames per letter, word2 (accent punch word)
const CURSOR_W_PX    = 8;           // spec: cursor rect width  8px
const CURSOR_H_PX    = 80;          // spec: cursor rect height 80px
const CURSOR_ON_F    = 3;           // ON half-cycle (frames)
const CURSOR_CYCLE_F = 6;           // full blink cycle = ON + OFF = 3 + 3
const POST_BLINKS    = 6;           // post-type blink cycles before fade
const CURSOR_FADE_F  = 4;           // frames for cursor fade after blink phase
const ENTRANCE_DUR   = DURATIONS.short;   // 10/30 s = 0.333 s
const EXIT_DUR       = 0.2;
// Text geometry for 300px canvas: 144px Inter 800 cap-height ≈ 105px.
// Baseline at 205 visually centres the cap body; cursor aligns near cap-top (~110).
const TEXT_Y         = 205;
const CURSOR_Y       = 110;

/** Round to 2 decimal places (compact SVG attribute values). */
const n2 = (v) => Math.round(v * 100) / 100;

/** Minimal XML-text escaping for SVG text content. */
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Defaults ──────────────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({
  word1:       'ONE',
  word2:       'FOLDER',
  accentColor: null,  // null = use tokens.accent (two-colour split hard-baked into params)
});

// ── Internal: pre-compute frame-level timing for a given word pair ─────────────
function typingTimings(word1, word2) {
  const w1Frames       = word1.length * W1_FPL;
  const w2Frames       = word2.length * W2_FPL;
  const typingFrames   = w1Frames + w2Frames;
  const fadeStartFrame = typingFrames + POST_BLINKS * CURSOR_CYCLE_F;
  const fadeEndFrame   = fadeStartFrame + CURSOR_FADE_F;
  return { w1Frames, w2Frames, typingFrames, fadeStartFrame, fadeEndFrame };
}

// ── Move export ───────────────────────────────────────────────────────────────
export const move = {
  id:      'type-reveal',
  version: 1,
  defaults: DEFAULTS,
  paramsSchema: Object.freeze({
    word1:       { type: 'text',  label: 'Word 1 (white keyword)',     default: 'ONE'    },
    word2:       { type: 'text',  label: 'Word 2 (accent punch word)', default: 'FOLDER' },
    accentColor: { type: 'color', label: 'Accent colour override',     default: null     },
  }),

  // ── validate ─────────────────────────────────────────────────────────────────
  validate(params) {
    if (!params) return { ok: false, reason: 'params required' };
    const { word1, word2 } = params;
    if (typeof word1 !== 'string' || word1.length === 0) {
      return { ok: false, reason: 'word1 must be a non-empty string' };
    }
    if (typeof word2 !== 'string' || word2.length === 0) {
      return { ok: false, reason: 'word2 must be a non-empty string' };
    }
    return { ok: true };
  },

  // ── size ──────────────────────────────────────────────────────────────────────
  // Spec: full-canvas 1080×300, no panel pad — not a floating card.
  size(_params = null, _tokens = null) {
    return { w: CANVAS_W, h: CANVAS_H };
  },

  // ── frame ─────────────────────────────────────────────────────────────────────
  frame(t, d, params, tokens) {
    const word1       = (params?.word1)       || DEFAULTS.word1;
    const word2       = (params?.word2)       || DEFAULTS.word2;
    const accentColor = params?.accentColor   ?? null;
    const accent      = accentColor ?? tokens?.accent ?? '#FF6B00';

    // Outer group entrance / exit (opacity < 0.15 at t=0, settles by DURATIONS.short).
    const { opacity, scale, exitDeltaY } = cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);

    // Frame-level position (deterministic: Math.floor only).
    const frame = Math.floor(t * FPS);
    const { w1Frames, fadeStartFrame, fadeEndFrame } = typingTimings(word1, word2);

    // ── Character counts revealed at this frame ────────────────────────────────
    // word1: char i appears at frame i * W1_FPL.
    const n1 = Math.min(word1.length, Math.floor(frame / W1_FPL) + 1);
    // word2 starts only after word1 is fully typed.
    const n2Chars = frame < w1Frames
      ? 0
      : Math.min(word2.length, Math.floor((frame - w1Frames) / W2_FPL) + 1);

    // ── Cursor blink (global cycle from frame 0, continuous through typing + post-blink) ──
    const cursorPhase = frame % CURSOR_CYCLE_F;
    const cursorOn    = cursorPhase < CURSOR_ON_F;  // 0–2: ON, 3–5: OFF

    // ── 1-frame smear: active exactly on character appearance frames ───────────
    // word1 appearances at frames 0, W1_FPL, 2*W1_FPL, …
    // word2 appearances at frames w1Frames, w1Frames+W2_FPL, …
    let isSmearFrame = false;
    for (let i = 0; i < word1.length; i++) {
      if (frame === i * W1_FPL) { isSmearFrame = true; break; }
    }
    if (!isSmearFrame) {
      for (let i = 0; i < word2.length; i++) {
        if (frame === w1Frames + i * W2_FPL) { isSmearFrame = true; break; }
      }
    }

    // ── Text layout: full-width centred in 1080px canvas ──────────────────────
    const spaceWidth  = measure(' ', FONT_SIZE, 800);
    const word1FullW  = measure(word1, FONT_SIZE, 800);
    const word2FullW  = measure(word2, FONT_SIZE, 800);
    const totalWidth  = word1FullW + spaceWidth + word2FullW;
    const startX      = n2((CANVAS_W - totalWidth) / 2);
    const word2StartX = n2(startX + word1FullW + spaceWidth);

    // ── Cursor X: tracks the end of the last typed character ──────────────────
    let cursorX;
    if (n2Chars > 0) {
      cursorX = n2(word2StartX + measure(word2.slice(0, n2Chars), FONT_SIZE, 800) + 4);
    } else {
      cursorX = n2(startX + measure(word1.slice(0, n1), FONT_SIZE, 800) + 4);
    }

    // ── Cursor element ────────────────────────────────────────────────────────
    // Typing + post-type blink: ON frames have the rect with no opacity attr (visible);
    //   OFF frames have the rect with opacity="0" (hidden by test rules but rect PRESENT
    //   in SVG, so frames during blink-OFF differ from post-fade frames which have no rect).
    // Cursor fade (fadeStartFrame … fadeEndFrame): linearly fade opacity 1→0.
    // After cursor fade: no rect at all (byte-distinct from blink-OFF).
    let cursorEl = '';
    if (frame < fadeStartFrame) {
      if (cursorOn) {
        // ON phase — no explicit opacity attribute so cursorVisible() finds it.
        cursorEl = `<rect x="${cursorX}" y="${CURSOR_Y}" width="${CURSOR_W_PX}" height="${CURSOR_H_PX}" fill="#FFFFFF"/>`;
      } else {
        // OFF phase — opacity="0"; rect is still present in SVG string so it
        // differs from the post-fade state (no rect) for the exit-animates test.
        cursorEl = `<rect x="${cursorX}" y="${CURSOR_Y}" width="${CURSOR_W_PX}" height="${CURSOR_H_PX}" fill="#FFFFFF" opacity="0"/>`;
      }
    } else if (frame < fadeEndFrame) {
      const fadeK  = (frame - fadeStartFrame) / CURSOR_FADE_F;
      const fadeOp = n2(Math.max(0, 1 - fadeK));
      if (fadeOp > 0.005) {
        cursorEl = `<rect x="${cursorX}" y="${CURSOR_Y}" width="${CURSOR_W_PX}" height="${CURSOR_H_PX}" fill="#FFFFFF" opacity="${fadeOp}"/>`;
      }
      // else: opacity too near zero; omit rect
    }
    // else: post-fade — no rect

    // ── 1-frame smear filter ──────────────────────────────────────────────────
    const smearDef = isSmearFrame
      ? `<filter id="tr-smear" x="-5%" y="-15%" width="110%" height="130%">`
        + `<feGaussianBlur in="SourceGraphic" stdDeviation="3 0"/></filter>`
      : '';

    // ── Text group (with optional smear filter) ───────────────────────────────
    const word1Text  = word1.slice(0, n1);
    const word2Text  = word2.slice(0, n2Chars);
    const filterAttr = isSmearFrame ? ' filter="url(#tr-smear)"' : '';

    const textGroup = `<g${filterAttr}>`
      + `<text x="${startX}" y="${TEXT_Y}" font-family="Inter" font-weight="800" font-size="${FONT_SIZE}" fill="#FFFFFF" text-anchor="start">${esc(word1Text)}</text>`
      + (word2Text
          ? `<text x="${word2StartX}" y="${TEXT_Y}" font-family="Inter" font-weight="800" font-size="${FONT_SIZE}" fill="${accent}" text-anchor="start">${esc(word2Text)}</text>`
          : '')
      + `</g>`;

    // ── Assemble SVG ──────────────────────────────────────────────────────────
    const cx = n2(CANVAS_W / 2);
    const cy = n2(CANVAS_H / 2);
    const cyShifted = n2(cy + exitDeltaY);

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_W}" height="${CANVAS_H}">`
      + `<defs>${smearDef}</defs>`
      + `<g opacity="${opacity}" transform="translate(${cx},${cyShifted}) scale(${n2(scale)}) translate(${n2(-cx)},${n2(-cy)})">`
      + textGroup
      + cursorEl
      + `</g>`
      + `</svg>`;
  },

  // ── spans ─────────────────────────────────────────────────────────────────────
  // Returns [start, end] pairs covering all animation activity:
  //   [0, fadeEndS]      — typing + blink + cursor fade (one span covering everything)
  //   [exitStart, d]     — outer group exit fade
  //
  // Longer words → larger fadeEndS → greater total span coverage (test requirement).
  spans(d, params) {
    const word1 = (params?.word1) || DEFAULTS.word1;
    const word2 = (params?.word2) || DEFAULTS.word2;
    const { fadeEndFrame } = typingTimings(word1, word2);
    const fadeEndS   = Math.min(fadeEndFrame / FPS, d);
    const exitStart  = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    return [
      [0, fadeEndS],
      [exitStart, d],
    ];
  },
};
