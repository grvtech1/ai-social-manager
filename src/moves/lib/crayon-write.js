// src/moves/lib/crayon-write.js
// idea from the Vibha-Ramprakash effects set (MIT)
// Our own SVG move implementation — no code, fonts, or colours from the original.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.

import { clamp, lerp, prog } from '../shared/ease.js';
import { cardFrameState, settle, DURATIONS } from '../shared/motion.js';
import { panelPad } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Canvas layout ──────────────────────────────────────────────────────────────
const CANVAS_W  = 1080;
const BASE_H    = 500;        // SVG height for non-neo; fits in CARD ZONE (540 px)
const WORD_CX   = 540;        // canvas x centre

// ── Spec timing (30 fps) ───────────────────────────────────────────────────────
const ENTRANCE_DUR      = DURATIONS.short;         // 0.333 s
const EXIT_DUR          = 0.2;                     // spec line 5
const WRITE_END_S       = 25 / 30;                 // 0.833 s — spec line 2
const UNDERLINE_START_S = 27 / 30;                 // 0.900 s — spec line 3
const UNDERLINE_DUR_S   = 0.25;                    // spec line 3
const UNDERLINE_END_S   = UNDERLINE_START_S + UNDERLINE_DUR_S;
const CRAYON_EXIT_S     = 1.1;                     // spec line 4
const CRAYON_GONE_S     = 1.4;                     // spec line 4

// ── Font / word geometry ───────────────────────────────────────────────────────
const FONT_MIN_PX   = 110;
const FONT_MAX_PX   = 210;
const WORD_MAX_W    = CANVAS_W * 0.82;             // 885.6 px — spec line 1
const CRAYON_COLOR  = '#D42020';                   // crayon red ≥ 3:1 contrast on card
const CRAYON_DARK   = '#9A1010';                   // darker bands on body
const CRAYON_WRAP   = '#F5E0B0';                   // wrapper end (pale ivory)
const CRAYON_LENGTH = CANVAS_W * 0.22;             // 237.6 px — spec line 4

// ── Deterministic seeded PRNG (Murmur3-inspired; no Math.random) ───────────────
function strHash(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  }
  return h;
}

function seededRng(seed) {
  let s = ((seed | 0) + 1) >>> 0; // avoid 0
  return () => {
    s = Math.imul(s ^ (s >>> 16), 0x45d9f3b) >>> 0;
    s = Math.imul(s ^ (s >>> 15), 0x45d9f3b) >>> 0;
    s ^= s >>> 16;
    return (s >>> 0) / 0x100000000;
  };
}

// ── Font-size auto-fit ─────────────────────────────────────────────────────────
function computeWord(text) {
  let fontSize = FONT_MAX_PX;
  while (fontSize > FONT_MIN_PX && measure(text, fontSize, 800) > WORD_MAX_W) {
    fontSize -= 2;
  }
  const wordW = measure(text, fontSize, 800);
  return { fontSize, wordW };
}

// ── Crayon shape in local space (tip at origin, body extends along -x axis) ────
function crayonBody(color, dark, wrap) {
  const L   = CRAYON_LENGTH;
  const HH  = 10;  // half-height of body
  const TL  = 32;  // length of tapered tip triangle
  const BW  = 20;  // width of each darker band
  return [
    // Main body rect (from tip-base to near wrapper end)
    `<rect x="${n2(-L)}" y="${-HH}" width="${n2(L - TL)}" height="${2 * HH}" rx="4" fill="${color}"/>`,
    // Band 1 (darker stripe)
    `<rect x="${n2(-L + 28)}" y="${-HH}" width="${BW}" height="${2 * HH}" fill="${dark}"/>`,
    // Band 2 (darker stripe)
    `<rect x="${n2(-L + 60)}" y="${-HH}" width="${BW}" height="${2 * HH}" fill="${dark}"/>`,
    // Wrapper end (ivory stub at the far end)
    `<rect x="${n2(-L)}" y="${-HH}" width="${BW}" height="${2 * HH}" rx="4" fill="${wrap}"/>`,
    // Tapered tip: triangle with point at origin
    `<polygon points="0,0 ${-TL},${-(HH + 2)} ${-TL},${HH + 2}" fill="${color}"/>`,
  ].join('');
}

// ── Move export ────────────────────────────────────────────────────────────────
export const move = {
  id:      'crayon-write',
  version: 1,
  defaults: Object.freeze({ text: 'AI', color: CRAYON_COLOR }),

  paramsSchema: Object.freeze({
    text:  { type: 'text',  label: 'Word to write', default: 'AI', maxLength: 14 },
    color: { type: 'color', label: 'Crayon color',  default: CRAYON_COLOR },
  }),

  validate(params) {
    const { text, color } = params ?? {};
    if (typeof text !== 'string' || text.length === 0) {
      return { ok: false, reason: 'text must be a non-empty string' };
    }
    if (text.length > 14) {
      // spec: 1-14 characters; a 15+ char word at 110 px minimum would exceed 82 % canvas width
      return { ok: false, reason: 'text must be 14 characters or fewer (spec: 1-14 chars)' };
    }
    if (color !== undefined && color !== null && typeof color !== 'string') {
      return { ok: false, reason: 'color must be a CSS color string' };
    }
    return { ok: true };
  },

  size(params, tokens = null) {
    const pad = panelPad(tokens);
    return { w: CANVAS_W, h: BASE_H + pad };
  },

  frame(t, d, params, tokens) {
    const text        = params?.text  ?? move.defaults.text;
    const crayonColor = params?.color ?? CRAYON_COLOR;

    const { fontSize, wordW } = computeWord(text);
    const wordLeft = WORD_CX - wordW / 2;
    const WORD_CY  = BASE_H / 2;        // vertical centre in SVG coords
    const pad      = panelPad(tokens);
    const W        = CANVAS_W;
    const H        = BASE_H + pad;

    // ── Outer envelope (cardFrameState) ──────────────────────────────────────
    const { opacity: outerOpacity, scale: outerScale, exitDeltaY } =
      cardFrameState(t, d, ENTRANCE_DUR, EXIT_DUR);

    const pivX = W / 2;
    const pivY = H / 2;

    // ── Writing reveal (spec line 2) ──────────────────────────────────────────
    const writeK     = prog(t, 0, WRITE_END_S);
    const revealFrac = settle(writeK);
    const revealX    = wordLeft + wordW * revealFrac;

    // ── Text seed (determines per-text jitter, bob phase, shimmer, turbulence) ─
    const textSeed = strHash(text);

    // ── Crayon tip bob (seeded phase, deterministic per text + time) ──────────
    const bobPhase = ((textSeed % 6283) / 1000);            // 0..~6.28
    const tipBobY  = Math.sin(t * 25 + bobPhase) * fontSize * 0.06;

    // ── Crayon position (spec line 4) ─────────────────────────────────────────
    // During writing: tip follows reveal edge.
    // After CRAYON_EXIT_S: slides lower-right with settle easing, gone by CRAYON_GONE_S.
    let tipX         = revealX;
    let tipY         = WORD_CY + tipBobY;
    let crayonOpac   = 1;

    if (t >= CRAYON_EXIT_S) {
      const exitK = prog(t, CRAYON_EXIT_S, CRAYON_GONE_S - CRAYON_EXIT_S);
      const eased = settle(exitK);
      tipX     = revealX + eased * W * 0.6;
      tipY     = WORD_CY + tipBobY + eased * H * 0.35;
      crayonOpac = 1 - eased;
    }

    const showCrayon = crayonOpac > 0.01;

    // ── Underline (spec line 3) ───────────────────────────────────────────────
    const ulK     = prog(t, UNDERLINE_START_S, UNDERLINE_DUR_S);
    const ulFrac  = settle(ulK);                           // 0 → 1 over underline draw
    const ulLeft  = wordLeft + wordW * 0.06;               // start at 6 % of word width
    const ulDrawW = wordW * 0.88 * ulFrac;                 // grows to 88 % (6 % to 94 %)
    const ulRight = ulLeft + ulDrawW;
    const ulStroke = Math.max(7, n2(fontSize * 0.04));     // 4 % of word height, min 7 px
    const ulBaseY  = WORD_CY + fontSize * 0.18;            // below word baseline

    // Wobble: seeded per-text (2-4 px), applied only once per text to keep determinism
    const wobRng     = seededRng(textSeed + 42);
    const ulWobble   = 2 + wobRng() * 2;                  // 2-4 px seeded
    const ulSlope    = wordW * 0.01;                       // slight upward slope (~1 %)

    // ── Shimmer / float hold (quality extras) ─────────────────────────────────
    // After crayon leaves: underline shimmers ±1 px per frame (seeded),
    // whole word floats ±3 px with a continuous sine.
    const inHold    = t > CRAYON_GONE_S;
    const frameNum  = Math.round(t * 30);
    const shimRng   = seededRng(strHash(`${textSeed}_s${frameNum}`));
    const shimmer   = inHold ? (shimRng() - 0.5) * 2 : 0;    // ±1 px per frame
    const floatY    = inHold ? Math.sin(t * Math.PI * 2 / 1.6) * 3 : 0; // ±3 px

    // ── Neo style extras (spec line 5) ────────────────────────────────────────
    const isNeo = tokens?.panelKind === 'outline-offset';

    // ── Filter definitions ─────────────────────────────────────────────────────
    const roughSeed = (textSeed % 65535) + 1;
    const roughFilter =
      `<filter id="cw-rough" x="-5%" y="-20%" width="110%" height="140%">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" seed="${roughSeed}" result="noise"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="noise" scale="4" xChannelSelector="R" yChannelSelector="G"/>` +
      `</filter>`;

    const shadowFilter =
      `<filter id="cw-shadow" x="-20%" y="-40%" width="140%" height="180%">` +
      `<feDropShadow dx="2" dy="3" stdDeviation="4" flood-color="#000000" flood-opacity="0.35"/>` +
      `</filter>`;

    // ClipPath grows left-to-right to reveal the word (spec line 2)
    const clipX = n2(wordLeft - 5);
    const clipY = n2(WORD_CY - fontSize - 10);
    const clipW = n2(Math.max(0, revealX - wordLeft + 15));
    const clipH = n2(fontSize * 1.5 + 20);
    const clipPath =
      `<clipPath id="cw-word-clip">` +
      `<rect x="${clipX}" y="${clipY}" width="${clipW}" height="${clipH}"/>` +
      `</clipPath>`;

    // ── Word SVG ───────────────────────────────────────────────────────────────
    const wordY = n2(WORD_CY + floatY);
    let wordSvg = '';

    if (isNeo) {
      // Hard offset shadow: black text offset by 6 px (fill="#111111") — spec line 5
      wordSvg +=
        `<text x="${n2(WORD_CX + 6)}" y="${n2(WORD_CY + floatY + 6)}" ` +
        `font-family="Inter" font-weight="800" font-size="${fontSize}" ` +
        `text-anchor="middle" fill="#111111">${esc(text)}</text>`;
      // Main text with continuous black outline (stroke="#111111" stroke-width="8")
      wordSvg +=
        `<text x="${WORD_CX}" y="${wordY}" ` +
        `font-family="Inter" font-weight="800" font-size="${fontSize}" ` +
        `text-anchor="middle" fill="${crayonColor}" ` +
        `stroke="#111111" stroke-width="8" paint-order="stroke">${esc(text)}</text>`;
    } else {
      wordSvg =
        `<text x="${WORD_CX}" y="${wordY}" ` +
        `font-family="Inter" font-weight="800" font-size="${fontSize}" ` +
        `text-anchor="middle" fill="${crayonColor}">${esc(text)}</text>`;
    }

    // ── Underline SVG ──────────────────────────────────────────────────────────
    let ulSvg = '';
    if (ulK > 0 && ulDrawW > 0) {
      const ulY1 = n2(ulBaseY + ulWobble + shimmer);
      const ulY2 = n2(ulY1 - ulSlope);  // slight upward slope — spec line 3
      ulSvg =
        `<line x1="${n2(ulLeft)}" y1="${ulY1}" x2="${n2(ulRight)}" y2="${ulY2}" ` +
        `stroke="${crayonColor}" stroke-width="${ulStroke}" stroke-linecap="round"/>`;
    }

    // ── Crayon SVG ─────────────────────────────────────────────────────────────
    let crayonSvg = '';
    if (showCrayon) {
      crayonSvg =
        `<g opacity="${n2(crayonOpac)}" ` +
        `transform="translate(${n2(tipX)},${n2(tipY)}) rotate(-38)" ` +
        `filter="url(#cw-shadow)">` +
        crayonBody(CRAYON_COLOR, CRAYON_DARK, CRAYON_WRAP) +
        `</g>`;
    }

    // ── Final SVG ──────────────────────────────────────────────────────────────
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
      `<defs>${roughFilter}${shadowFilter}${clipPath}</defs>` +
      `<g opacity="${outerOpacity}" ` +
      `transform="translate(${pivX},${n2(pivY + exitDeltaY)}) scale(${n2(outerScale)}) translate(${-pivX},${-pivY})">` +
      `<g clip-path="url(#cw-word-clip)" filter="url(#cw-rough)">${wordSvg}</g>` +
      ulSvg +
      crayonSvg +
      `</g>` +
      `</svg>`
    );
  },

  spans(d, _params) {
    const holdEnd = Math.max(d - EXIT_DUR, CRAYON_GONE_S + 0.5);
    return [
      [0,              WRITE_END_S],       // writing phase
      [WRITE_END_S,    UNDERLINE_END_S],   // underline draw
      [UNDERLINE_END_S, CRAYON_GONE_S],   // crayon exit
      [CRAYON_GONE_S,  holdEnd],           // shimmer/float hold
      [Math.min(holdEnd, d - EXIT_DUR), d], // exit fade
    ].filter(([a, b]) => b > a && b <= d + 0.001);
  },
};
