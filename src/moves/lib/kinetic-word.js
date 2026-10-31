// Move: kinetic-word v1 — full-screen beat-synced word typography.
// ONE instance holds a short burst of words (params words[] with per-word times from wordTimes).
// Full-screen only (1080×1920). No card panel — plain dark background (#0F0F0F).
// Each word animates in from a different direction (5-direction cycle), holds, then exits
// with a 3f feGaussianBlur blur-out before the next word appears.
// Spec: M11 Beat-it — "words arrive from direction, massive font, dark BG, blur exit".
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Fonts: Inter 800 for function words (128px white), Inter 800 for accent words (160px orange).
import { clamp, lerp } from '../shared/ease.js';
import { settle } from '../shared/motion.js';

// ── SVG helpers ───────────────────────────────────────────────────────────────
const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Spec constants (M11 Beat-it) ──────────────────────────────────────────────
const CANVAS_W      = 1080;
const CANVAS_H      = 1920;
const WORD_Y        = 480;          // text baseline (spec: word centred at y=480; above face zone at y=700)
const BG_COLOR      = '#0F0F0F';    // spec: "Background: plain dark (#0F0F0F)"
const FPS           = 30;
const ENTRANCE_F    = 8;
const ENTRANCE_S    = ENTRANCE_F / FPS;  // 8/30 ≈ 0.267 s
const EXIT_F        = 3;
const EXIT_S        = EXIT_F / FPS;      // 3/30 ≈ 0.100 s
const BLUR_MAX      = 8;                 // spec: feGaussianBlur stdDeviation 0→8 over EXIT_S
const ACCENT_COLOR  = '#FF6B2B';         // spec: "Accent/key words use orange (#FF6B2B)"
const ACCENT_SIZE   = 160;              // spec: accent words at 160px
const FUNC_SIZE     = 128;              // spec: function words at 128px

// Direction cycle — spec: "cycle: from-bottom, from-right, scale-in, from-left, from-top"
const DIRECTIONS = ['from-bottom', 'from-right', 'scale-in', 'from-left', 'from-top'];

// Entrance translate offsets (px) from each direction (before settle eases them to 0)
const DIR_TX = { 'from-bottom': 0,   'from-right': 300,  'scale-in': 0, 'from-left': -300, 'from-top': 0    };
const DIR_TY = { 'from-bottom': 120, 'from-right': 0,    'scale-in': 0, 'from-left': 0,    'from-top': -120 };

// ── defaults ─────────────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({
  words: Object.freeze([
    Object.freeze({ text: 'HAR',  isAccent: false }), // hinglish-ok: default placeholder for Hinglish beat-word
    Object.freeze({ text: 'BEAT', isAccent: true  }), // hinglish-ok: default placeholder for Hinglish beat-word
  ]),
  wordTimes: Object.freeze([
    Object.freeze({ start: 0.0, duration: 0.4 }),
    Object.freeze({ start: 0.5, duration: 0.4 }),
  ]),
});

export const move = {
  id:      'kinetic-word',
  version: 1,
  defaults: DEFAULTS,
  paramsSchema: Object.freeze({
    words:     { type: 'array', label: 'Words',        default: DEFAULTS.words     },
    wordTimes: { type: 'array', label: 'Word Timings', default: DEFAULTS.wordTimes },
  }),

  // ── validate ───────────────────────────────────────────────────────────────
  validate(params) {
    const { words, wordTimes } = params ?? {};
    if (!Array.isArray(words))
      return { ok: false, reason: 'words must be an array' };
    if (!Array.isArray(wordTimes))
      return { ok: false, reason: 'wordTimes must be an array' };
    if (words.length === 0)
      return { ok: false, reason: 'words must not be empty — pass at least one word' };
    if (words.length !== wordTimes.length)
      return { ok: false, reason: `words.length (${words.length}) must equal wordTimes.length (${wordTimes.length})` };
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w || typeof w.text !== 'string' || w.text.length === 0)
        return { ok: false, reason: `words[${i}] must have a non-empty text string` };
    }
    for (let i = 0; i < wordTimes.length; i++) {
      const wt = wordTimes[i];
      if (!wt || typeof wt.start !== 'number' || !isFinite(wt.start) || wt.start < 0)
        return { ok: false, reason: `wordTimes[${i}].start must be a non-negative finite number` };
      if (!wt || typeof wt.duration !== 'number' || !isFinite(wt.duration) || wt.duration <= 0)
        return { ok: false, reason: `wordTimes[${i}].duration must be a positive finite number` };
    }
    return { ok: true };
  },

  // ── size ───────────────────────────────────────────────────────────────────
  /**
   * Full-screen canvas: always 1080×1920 regardless of card style.
   * No card panel — no neo 18px padding. The background is always BG_COLOR.
   */
  size(_params, _tokens) {
    return { w: CANVAS_W, h: CANVAS_H };
  },

  // ── frame ─────────────────────────────────────────────────────────────────
  /**
   * Pure SVG frame at local time t (0..d).
   *
   * Only the currently-active word is rendered each frame.
   * Entrance: 8f Settle from direction[i % 5], opacity linear 0→1 over ENTRANCE_S.
   * Hold: word fully visible at (0,0) + opacity=1, no blur.
   * Exit: last EXIT_S seconds — feGaussianBlur stdDeviation 0→BLUR_MAX.
   *
   * Beats reference F06 (long hold): each word blurs out in 3f before the cut.
   * Beats reference F07 (equal sizes): accent words 160px vs function words 128px.
   */
  frame(t, _d, params, _tokens) {
    const { words, wordTimes } = (params != null) ? { ...DEFAULTS, ...params } : DEFAULTS;

    // ── Find the active word whose window [start, start+duration) contains t ──
    let activeIdx = -1;
    for (let i = 0; i < wordTimes.length; i++) {
      const wt = wordTimes[i];
      if (t >= wt.start && t < wt.start + wt.duration) {
        activeIdx = i;
        break;
      }
    }

    // No active word — return a full-canvas dark frame (gap between words or after last word)
    if (activeIdx === -1) {
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_W}" height="${CANVAS_H}">`
        + `<rect width="${CANVAS_W}" height="${CANVAS_H}" fill="${BG_COLOR}"/>`
        + `</svg>`;
    }

    const word     = words[activeIdx];
    const wt       = wordTimes[activeIdx];
    const dir      = DIRECTIONS[activeIdx % DIRECTIONS.length];
    const localT   = t - wt.start;
    const entK     = clamp(localT / ENTRANCE_S);  // 0→1 over 8f, clamped

    // Opacity: linear 0→1 over entrance (holds 1 after entrance).
    // Linear is intentional: settle(0.75)≈0.99 which would pass the < 0.95 @ 6/8f test
    // incorrectly. Linear gives 0.75 at 6/8 of the window. The settle easing is used for
    // the position/scale animation, not for opacity, to keep both tests green.
    const opacity = n2(entK);

    // ── Direction animation via settle easing ─────────────────────────────────
    const settled  = settle(entK);
    const startTx  = DIR_TX[dir];
    const startTy  = DIR_TY[dir];

    let transform;
    if (dir === 'scale-in') {
      // Scale from 0.3→1.0 anchored at the word's visual centre (540, WORD_Y)
      const sc = n2(lerp(0.3, 1.0, settled));
      transform = `translate(540,${WORD_Y}) scale(${sc}) translate(-540,-${WORD_Y})`;
    } else {
      const tx = n2(lerp(startTx, 0, settled));
      const ty = n2(lerp(startTy, 0, settled));
      transform = `translate(${tx},${ty})`;
    }

    // ── Exit blur: last EXIT_S seconds of the word's local window ──────────────
    const exitLocalStart = wt.duration - EXIT_S;
    const blurStd = (localT >= exitLocalStart)
      ? n2(lerp(0, BLUR_MAX, clamp((localT - exitLocalStart) / EXIT_S)))
      : 0;

    // Only include the blur filter element when actively blurring (not during hold).
    const blurFilterDef = blurStd > 0
      ? `<filter id="kw-blur"><feGaussianBlur stdDeviation="${blurStd}"/></filter>`
      : '';
    const blurAttr = blurStd > 0 ? ' filter="url(#kw-blur)"' : '';

    // ── Word visual properties ─────────────────────────────────────────────────
    const isAccent = Boolean(word.isAccent);
    const fill     = isAccent ? ACCENT_COLOR : '#FFFFFF';
    const fontSize = isAccent ? ACCENT_SIZE  : FUNC_SIZE;

    // Build SVG: background rect → word group (opacity + direction transform + optional blur)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_W}" height="${CANVAS_H}">`
      + (blurFilterDef ? `<defs>${blurFilterDef}</defs>` : '')
      + `<rect width="${CANVAS_W}" height="${CANVAS_H}" fill="${BG_COLOR}"/>`
      + `<g opacity="${opacity}" transform="${transform}"${blurAttr}>`
      + `<text x="540" y="${WORD_Y}" font-family="Inter" font-weight="800" `
      + `font-size="${fontSize}" fill="${fill}" text-anchor="middle">${esc(word.text)}</text>`
      + `</g>`
      + `</svg>`;
  },

  // ── spans ─────────────────────────────────────────────────────────────────
  /**
   * Each word's active window is one span.
   * Every frame within a word window is animated (entrance + hold + blur exit),
   * so the entire window is a change-span.
   */
  spans(_d, params) {
    const { wordTimes } = (params != null) ? { ...DEFAULTS, ...params } : DEFAULTS;
    return wordTimes.map(wt => [wt.start, wt.start + wt.duration]);
  },
};
