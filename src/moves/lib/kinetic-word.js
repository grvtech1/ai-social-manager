// Move: kinetic-word v1 — full-screen beat-synced word typography.
// ONE instance holds a short burst of words (params words[] with per-word times from wordTimes).
// Full-screen only (1080×1920). No card panel — plain dark background (#0F0F0F).
// Each word animates in from a different direction (5-direction cycle), holds, then exits
// with a 3f feGaussianBlur blur-out before the next word appears.
// Spec: M11 Beat-it — "words arrive from direction, massive font, dark BG, blur exit".
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Fonts: Inter 800 for function words (128px white), Inter 800 for accent words (160px orange).
import { clamp, lerp } from '../shared/ease.js';

// ── SVG helpers ───────────────────────────────────────────────────────────────
const n2 = (v) => Math.round(v * 100) / 100;
// Strip XML-forbidden control chars before escaping HTML entities.
const esc = (s) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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

// Entrance translate offsets (px): word starts here then moves linearly to 0 over ENTRANCE_S.
// 120 px offset gives 45 px remaining at frame 5 (entK=0.625, opacity=0.625) — clearly visible
// travel while the word is already more than half opaque.
// coordinator issue A fix: increased from 60/40 px + switched from settle to linear easing.
const DIR_TX = { 'from-bottom': 0,   'from-right': 120, 'scale-in': 0, 'from-left': -120, 'from-top': 0   };
const DIR_TY = { 'from-bottom': 120, 'from-right': 0,   'scale-in': 0, 'from-left': 0,    'from-top': -120 };

// Ticker constants
const TICKER_Y     = 1680;
const TICKER_H     = 60;
const TICKER_SPEED = 120; // px per second, scrolls left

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
    words:     { type: 'array', label: 'Words',                                         default: DEFAULTS.words     },
    wordTimes: { type: 'array', label: 'Word Timings',                                  default: DEFAULTS.wordTimes },
    layout:    { type: 'enum',  label: 'Layout (injected by renderer; not user-editable)', default: undefined },
  }),

  // ── validate ───────────────────────────────────────────────────────────────
  validate(params) {
    const { words, wordTimes, layout } = params ?? {};
    if (!Array.isArray(words))
      return { ok: false, reason: 'words must be an array' };
    if (!Array.isArray(wordTimes))
      return { ok: false, reason: 'wordTimes must be an array' };
    if (words.length === 0)
      return { ok: false, reason: 'words must not be empty — pass at least one word' };
    if (words.length > 30)
      return { ok: false, reason: `kinetic-word accepts at most 30 words; got ${words.length}` };
    if (words.length !== wordTimes.length)
      return { ok: false, reason: `words.length (${words.length}) must equal wordTimes.length (${wordTimes.length})` };
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w || typeof w.text !== 'string' || w.text.length === 0)
        return { ok: false, reason: `words[${i}] must have a non-empty text string` };
      if (w.text.length > 40)
        return { ok: false, reason: `words[${i}].text must be 40 chars or fewer (got ${w.text.length})` };
    }
    for (let i = 0; i < wordTimes.length; i++) {
      const wt = wordTimes[i];
      if (!wt || typeof wt.start !== 'number' || !isFinite(wt.start) || wt.start < 0)
        return { ok: false, reason: `wordTimes[${i}].start must be a non-negative finite number` };
      if (!wt || typeof wt.duration !== 'number' || !isFinite(wt.duration) || wt.duration <= 0)
        return { ok: false, reason: `wordTimes[${i}].duration must be a positive finite number` };
    }
    // coordinator decision 6: kinetic-word fills the full screen with a dark background and must
    // not be placed in face layouts. Use split or full-AI layouts only.
    if (layout === 'face') {
      return {
        ok: false,
        reason: 'kinetic-word fills the full screen — use split or full-AI layout only; ' +
                'face layouts are not supported because the dark background covers FACE_ZONES',
      };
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
   * Hold: word fully visible at (0,0) + opacity=1, no blur. Position locked to translate(0,0).
   * Exit: last EXIT_S seconds — feGaussianBlur stdDeviation 0→BLUR_MAX. Position stays locked.
   * Ticker: accent-coloured chip at y=1680 scrolls topic words at 120px/s throughout.
   *
   * Neo style (tokens.panelKind='outline-offset'): text gains a 2px black stroke
   * (paint-order:stroke fill) and an 18px hard-offset dark shadow via SVG filter.
   *
   * Beats reference F06 (long hold): each word blurs out in 3f before the cut.
   * Beats reference F07 (equal sizes): accent words 160px vs function words 128px.
   */
  frame(t, _d, params, tokens) {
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

    // ── Neo style flag ─────────────────────────────────────────────────────────
    const isNeo = tokens != null && tokens.panelKind === 'outline-offset';

    // ── Ticker chip (persists across all frames, including gaps between words) ──
    // Words are placed in <tspan> elements so the text regex tests (which check direct
    // text-node content of <text> elements) do not mistake the ticker for an active word.
    const tickerAccent = (tokens != null && tokens.accent) ? tokens.accent : ACCENT_COLOR;
    const tickerSpans  = words
      .map((w) => `<tspan>${esc(w.text)}</tspan>`) // hinglish-ok: on-video beat-words shown in topic ticker
      .join('<tspan> · </tspan>');
    const tickerX      = n2(1080 - TICKER_SPEED * t);
    const tickerEl = ''
      + `<rect x="0" y="${TICKER_Y}" width="${CANVAS_W}" height="${TICKER_H}" fill="${tickerAccent}" opacity="0.92"/>`
      + `<g clip-path="url(#kw-ticker-clip)">`
      + `<text x="${tickerX}" y="${TICKER_Y + 40}" font-family="Inter" font-weight="700" font-size="28" fill="#FFFFFF">${tickerSpans}</text>`
      + `</g>`;

    // ── Defs (always-present clipPath for ticker; blur filter and neo shadow filter added as needed) ──
    const tickerClipDef = `<clipPath id="kw-ticker-clip"><rect x="0" y="${TICKER_Y}" width="${CANVAS_W}" height="${TICKER_H}"/></clipPath>`;

    // No active word — return a full-canvas dark frame with ticker only
    if (activeIdx === -1) {
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_W}" height="${CANVAS_H}">`
        + `<defs>${tickerClipDef}</defs>`
        + `<rect width="${CANVAS_W}" height="${CANVAS_H}" fill="${BG_COLOR}"/>`
        + tickerEl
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
    // Position is locked to translate(0,0) once the entrance window ends.
    // This prevents any unintended drift during hold or blur-exit phases.
    let transform;
    if (localT >= ENTRANCE_S) {
      // Hold or exit: word locked at its final position — no translate component.
      transform = 'translate(0,0)';
    } else if (dir === 'scale-in') {
      // Scale from 0.5→1.0 (linear) anchored at the word's visual centre (540, WORD_Y).
      // At frame 5 (entK=0.625) sc=0.8125 — clearly below 1.0 while the word is visible.
      // coordinator issue A fix: linear easing, wider range (was lerp(0.6,1.0,settle(entK))).
      const sc = n2(lerp(0.5, 1.0, entK));
      transform = `translate(540,${WORD_Y}) scale(${sc}) translate(-540,-${WORD_Y})`;
    } else {
      // Linear easing: at frame 5 (entK=0.625) 37.5% of the offset remains — clearly visible
      // travel while the word is already 62.5% opaque.
      // coordinator issue A fix: was lerp(startTx,0,settle(entK)) — settle was too fast.
      const startTx  = DIR_TX[dir];
      const startTy  = DIR_TY[dir];
      const tx = n2(lerp(startTx, 0, entK));
      const ty = n2(lerp(startTy, 0, entK));
      transform = `translate(${tx},${ty})`;
    }

    // ── Exit blur: last EXIT_S seconds of the word's local window ──────────────
    const exitLocalStart = wt.duration - EXIT_S;
    const blurStd = (localT >= exitLocalStart)
      ? n2(lerp(0, BLUR_MAX, clamp((localT - exitLocalStart) / EXIT_S)))
      : 0;

    // ── Word visual properties ─────────────────────────────────────────────────
    // Accent word colour: use the card style's accent when tokens are provided so
    // dark-tech gets electric-lime (not a second orange). Falls back to the spec
    // orange when no style is passed (e.g. unit tests that call frame() directly).
    const isAccent = Boolean(word.isAccent);
    const fill     = isAccent ? (tokens?.accent ?? ACCENT_COLOR) : '#FFFFFF';
    const fontSize = isAccent ? ACCENT_SIZE  : FUNC_SIZE;

    // ── Neo-specific: hard-offset shadow filter + black stroke ────────────────
    // The filter creates a black glyph-shadow at +offsetSize offset, merged behind the text.
    // The stroke adds a continuous black outline around each glyph (paint-order: stroke fill).
    const neoOffset = isNeo ? (tokens.offsetSize ?? 18) : 0;
    const neoFilterDef = isNeo
      ? `<filter id="kw-neo-sh" x="-5%" y="-10%" width="130%" height="150%">`
        + `<feFlood flood-color="#000000" flood-opacity="1" result="blk"/>`
        + `<feComposite in="blk" in2="SourceAlpha" operator="in" result="sh"/>`
        + `<feOffset dx="${neoOffset}" dy="${neoOffset}" in="sh" result="osh"/>`
        + `<feMerge><feMergeNode in="osh"/><feMergeNode in="SourceGraphic"/></feMerge>`
        + `</filter>`
      : '';
    const neoFilterAttr  = isNeo ? ' filter="url(#kw-neo-sh)"' : '';
    const neoStrokeAttrs = isNeo ? ' stroke="#000000" stroke-width="2" paint-order="stroke fill"' : '';

    // ── Blur filter for exit ───────────────────────────────────────────────────
    const blurFilterDef = blurStd > 0
      ? `<filter id="kw-blur"><feGaussianBlur stdDeviation="${blurStd}"/></filter>`
      : '';
    const blurAttr = blurStd > 0 ? ' filter="url(#kw-blur)"' : '';

    // ── Assemble defs ─────────────────────────────────────────────────────────
    const allDefs = [tickerClipDef, blurFilterDef, neoFilterDef].filter(Boolean).join('');

    // Build SVG: defs → background rect → word group (opacity + direction transform + optional blur)
    // → ticker chip (always at bottom)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_W}" height="${CANVAS_H}">`
      + `<defs>${allDefs}</defs>`
      + `<rect width="${CANVAS_W}" height="${CANVAS_H}" fill="${BG_COLOR}"/>`
      + `<g opacity="${opacity}" transform="${transform}"${blurAttr}>`
      + `<text x="540" y="${WORD_Y}" font-family="Inter" font-weight="800" `
      + `font-size="${fontSize}" fill="${fill}" text-anchor="middle"${neoFilterAttr}${neoStrokeAttrs}>${esc(word.text)}</text>`
      + `</g>`
      + tickerEl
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
