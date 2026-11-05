// Move: countdown-flip v1 — split-flap flip-clock numeral counting down from N to 1.
// Idea from the Vibha-Ramprakash effects set (MIT); our own SVG implementation.
// 30 fps engine, 1080x1920 canvas. Card zone move (y 160-700).
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// Deterministic: same params -> byte-identical frames.
import { clamp, lerp, prog, easeIn, easeOut } from '../shared/ease.js';
import { pop } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';
import { stripControl } from '../shared/text-safe.js';

const n2 = (v) => Math.round(v * 100) / 100;
const n3 = (v) => Math.round(v * 1000) / 1000;
// Text for the drawing: control and hidden characters removed (resvg refuses the whole drawing on some), then escaped.
const esc = (s) => stripControl(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Spec line 1: geometry (canvas 1080 wide) ──────────────────────────────────
// BOX is the cell the compositor places: 30 % x 38 % of the 1080 canvas = 324 x 410 (size() returns it).
// The card is drawn INSET in that cell so the soft shadow has room and the pop overshoot (scale peaks at 1.03)
// never pushes the card or its top stripe out of the cell. Bottom inset is larger: the shadow falls down.
const BOX_W    = 324;
const BOX_H    = 410;
const INSET_X  = 14;
const INSET_TOP = 10;
const INSET_BOTTOM = 26;
const CARD_W   = BOX_W - 2 * INSET_X;               // 296
const CARD_H   = BOX_H - INSET_TOP - INSET_BOTTOM;  // 374
const CORNER_R = Math.round(CARD_W * 0.1);          // 10 % of the card width
const HINGE_Y  = CARD_H / 2;
const HINGE_H  = 4;                   // 4 px dark line across the middle
// Numeral height = 62 % of the drawn card height (232 px). Inter ExtraBold digits are 0.7286 em tall for "1" and
// about 0.746 em for rounded digits (measured with the bundled font); 314 px gives 229 to 234 px.
const FONT_SIZE   = 314;
const DIGIT_BASE  = HINGE_Y + FONT_SIZE * 0.3643;   // baseline that centres the digit on the hinge
const SOFT_SHADOW = Object.freeze({ dx: 0, dy: 10, stdDeviation: 9 });   // fits the 14 / 26 px insets

// Optional label: a pill under the card, measured with the font metrics so wide capitals fit.
const LABEL_FONT  = 32;               // >= TYPE_SCALE minimum (28)
const LABEL_GAP   = 12;               // below the cell, clear of the neo hard shadow (card bottom + 18 px)
const LABEL_PILL_H = 52;
const LABEL_H     = LABEL_GAP + LABEL_PILL_H;
const LABEL_MAX   = 20;
const LABEL_PAD_X = 22;

// ── Timing (30 fps) ───────────────────────────────────────────────────────────
const FPS            = 30;
const ENTRANCE_DUR   = 9 / FPS;       // spec line 4: done by frame 9
const ENTRANCE_START = 0.7;           // spec line 4: pop scale 0.7 -> 1.0
const FLIP_DUR       = 9 / FPS;       // spec line 2: a flip is 9 frames
const FLIP_SPLIT     = 5 / FPS;       // frames 0-4 old top folds, frames 5-9 new bottom unfolds
const FOLD_SPAN      = 4 / FPS;       // each half-flip runs 100 % -> 0 % (or 0 -> 100 %) across 4 frame steps
const EXIT_DUR       = 0.2;           // spec line 4: 0.2 s fade
const MIN_FLIP_GAP   = FLIP_DUR;      // two flips cannot overlap

// Never frozen (spec extras): a slow 2 % float while a number is held, a 1.5 px settle after each flip.
const FLOAT_AMP    = CARD_H * 0.02;
const FLOAT_PERIOD = 2.4;
const SETTLE_DUR   = 0.12;
const SETTLE_AMP   = 1.5;

// ── Colours (numeral contrast >= 4.5:1 on every style) ────────────────────────
const NEO_FACE = '#1B1F3B';           // dark navy card for neo (numeral = the first neo paper colour)

function palette(style) {
  const neo = style?.panelKind === 'outline-offset';
  if (neo) return { neo, face: NEO_FACE, numeral: style?.papers?.[0] ?? '#FFE14D', accent: null, labelFill: '#FFFFFF', labelInk: style?.ink ?? '#111111' };
  return {
    neo,
    face: style?.ink ?? '#0E1330',
    numeral: '#FFFFFF',
    accent: style?.accent ?? '#1C36D6',
    labelFill: style?.panel ?? '#FFFFFF',
    labelInk: style?.ink ?? '#0E1330',
  };
}

// ── Flip times ────────────────────────────────────────────────────────────────
/** Normalise the flipTimes param. Null, undefined or an empty list mean "use the default spacing".
 *  Numeric strings are accepted because the editor sends list fields as text lines. */
function readFlipTimes(raw) {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return undefined;           // invalid
  if (raw.length === 0) return null;
  return raw.map((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v));
}

/** Spec: default = evenly spaced, segment = duration / from. The first flip is one segment in. */
function defaultFlipTimes(d, from) {
  const segment = d / from;
  return Array.from({ length: from - 1 }, (_, i) => (i + 1) * segment);
}

// ── Flip state ────────────────────────────────────────────────────────────────
/**
 * Which number is on screen at time t and how far the flip has gone.
 * Every frame shows ONE number: the old one until frame 5 of a flip, the new one from frame 5.
 * topK / botK are the heights (0..1) of the top and bottom flaps.
 */
function flipStateAt(t, from, flipTimes) {
  let started = -1;                                     // index of the last flip that has started
  for (let i = 0; i < flipTimes.length; i += 1) {
    if (t >= flipTimes[i]) started = i;
  }
  if (started < 0) return { num: from, topK: 1, botK: 1 };
  const ft = flipTimes[started];
  const oldNum = from - started;
  const newNum = oldNum - 1;
  if (t >= ft + FLIP_DUR) return { num: newNum, topK: 1, botK: 1 };
  if (t < ft + FLIP_SPLIT) {
    return { num: oldNum, topK: 1 - easeIn(prog(t, ft, FOLD_SPAN)), botK: 1 };
  }
  return { num: newNum, topK: 1, botK: easeOut(prog(t, ft + FLIP_SPLIT, FOLD_SPAN)) };
}

/** 1.5 px dip right after each flip, decaying to 0. */
function settleOffset(t, flipTimes) {
  let total = 0;
  for (const ft of flipTimes) {
    const dt = t - (ft + FLIP_DUR);
    if (dt >= 0 && dt < SETTLE_DUR) {
      const k = dt / SETTLE_DUR;
      total += SETTLE_AMP * Math.sin(k * Math.PI) * (1 - k);
    }
  }
  return total;
}

// ── Layout helpers ────────────────────────────────────────────────────────────
const hasLabelText = (label) => label !== null && label !== undefined && stripControl(label).length > 0;

function labelPillW(label) {
  return Math.ceil(measure(stripControl(label), LABEL_FONT, 700) + 2 * LABEL_PAD_X);
}

/** Cell width: the 324 px box, or the label pill when that is wider. */
function contentW(label) {
  return hasLabelText(label) ? Math.max(BOX_W, labelPillW(label)) : BOX_W;
}

function flapTransform(k) {
  return `translate(0,${HINGE_Y}) scale(1,${n3(k)}) translate(0,${-HINGE_Y})`;
}

export const move = {
  id: 'countdown-flip',
  version: 1,
  defaults: Object.freeze({ from: 3, label: null, flipTimes: null }),

  paramsSchema: Object.freeze({
    from: { type: 'number', label: 'Count down from (1 to 9)', default: 3, min: 1, max: 9 },
    label: { type: 'text', label: 'Label under the number (optional, up to 20 characters)', default: null },
    flipTimes: { type: 'list', label: 'Flip times in seconds (optional, one per line)', default: null },
  }),

  validate(params) {
    const { from, label = null, flipTimes = null } = params ?? {};
    if (!Number.isInteger(from) || from < 1 || from > 9) {
      return { ok: false, reason: 'from must be a whole number from 1 to 9' };
    }
    if (label !== null && label !== undefined) {
      if (typeof label !== 'string') return { ok: false, reason: 'label must be text or empty' };
      if (label.length > LABEL_MAX) return { ok: false, reason: `label must be at most ${LABEL_MAX} characters` };
      if (stripControl(label) !== label) return { ok: false, reason: 'label cannot contain control or hidden characters' };
    }
    const times = readFlipTimes(flipTimes);
    if (times === undefined) return { ok: false, reason: 'flipTimes must be a list of seconds or empty' };
    if (times !== null) {
      if (times.length !== from - 1) {
        return { ok: false, reason: `flipTimes needs ${from - 1} values for from=${from}; got ${times.length}` };
      }
      for (let i = 0; i < times.length; i += 1) {
        if (typeof times[i] !== 'number' || !Number.isFinite(times[i]) || times[i] <= 0) {
          return { ok: false, reason: 'each flip time must be a number above 0' };
        }
        if (i > 0 && times[i] - times[i - 1] < MIN_FLIP_GAP - 1e-9) {
          return { ok: false, reason: `flip times must be in order and at least ${MIN_FLIP_GAP.toFixed(1)} s apart` };
        }
      }
    }
    return { ok: true };
  },

  /** Spec line 1: 324 x 410 (30 % x 38 % of the 1080 canvas); neo adds the offset-shadow pad; a label adds a pill row. */
  size(params, tokens = null) {
    const label = params?.label;
    const pad = panelPad(tokens);
    return { w: contentW(label) + pad, h: BOX_H + (hasLabelText(label) ? LABEL_H : 0) + pad };
  },

  frame(t, d, params, style) {
    const resolved = { ...move.defaults, ...params };
    const { from, label } = resolved;
    const pal = palette(style);
    const given = readFlipTimes(resolved.flipTimes);
    const flipTimes = Array.isArray(given) ? given : defaultFlipTimes(d, from);

    // Entrance: opacity 0 -> 1, scale 0.7 -> 1.0 with the pop easing, done by frame 9.
    const entK = prog(t, 0, ENTRANCE_DUR);
    const entScale = lerp(ENTRANCE_START, 1, pop(entK));
    const entOpacity = clamp(entK * 3);
    // Exit: 0.2 s fade (with a small scale-down), starting after the entrance is finished.
    const exitK = prog(t, Math.max(d - EXIT_DUR, ENTRANCE_DUR), EXIT_DUR);
    const opacity = n2(entOpacity * (1 - exitK));
    const scale = n3(entScale * (1 - 0.06 * easeIn(exitK)));

    // Numeral drift: slow float while held, small settle dip after each flip. Moves inside the card so the
    // card edge never leaves the SVG box.
    const drift = n2(FLOAT_AMP * Math.sin((t * 2 * Math.PI) / FLOAT_PERIOD) + settleOffset(t, flipTimes));

    const { num, topK, botK } = flipStateAt(t, from, flipTimes);

    const W = contentW(label);
    const pad = panelPad(style);
    const label_ = hasLabelText(label);
    const svgW = W + pad;
    const svgH = BOX_H + (label_ ? LABEL_H : 0) + pad;
    const cardX = (W - CARD_W) / 2;
    const pivotX = cardX + CARD_W / 2;       // the pop scales about the card centre
    const pivotY = INSET_TOP + CARD_H / 2;

    const { beforeClip } = panelElements(style, { x: cardX, y: INSET_TOP, w: CARD_W, h: CARD_H, r: CORNER_R, seed: 0, filterId: 'cf-sh' });

    const numeral = `<g transform="translate(0,${drift})"><text x="${n2(CARD_W / 2)}" y="${n2(DIGIT_BASE)}" font-family="Inter" font-weight="800" font-size="${FONT_SIZE}" fill="${pal.numeral}" text-anchor="middle">${Number(num)}</text></g>`;
    const face = `<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" fill="${pal.face}"/>`;
    const accentBar = pal.accent ? `<rect x="0" y="0" width="${CARD_W}" height="6" fill="${pal.accent}"/>` : '';

    // Flaps: each half is the card face plus the numeral, clipped to its half and scaled about the hinge.
    const topFlap = topK > 0.01
      ? `<g clip-path="url(#cf-top)"><g transform="${flapTransform(topK)}">${face}${accentBar}${numeral}</g></g>`
      : '';
    const botFlap = botK > 0.01
      ? `<g clip-path="url(#cf-bot)"><g transform="${flapTransform(botK)}">${face}${numeral}</g></g>`
      : '';
    // Dark card back shows where a flap has folded away.
    const back = `<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" fill="${pal.face}"/><rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" fill="#000000" fill-opacity="0.45"/>`;
    const hinge = `<rect x="0" y="${HINGE_Y - HINGE_H / 2}" width="${CARD_W}" height="${HINGE_H}" fill="#05060F"/>`;

    // Neo: one continuous 8 px black outline drawn on top, fully inside the card edge.
    const neoOutline = pal.neo
      ? `<rect x="4" y="4" width="${CARD_W - 8}" height="${CARD_H - 8}" rx="${CORNER_R - 4}" fill="none" stroke="#111111" stroke-width="8"/>`
      : '';

    // hinglish-ok: the label is on-video content chosen by the director or the editor, never UI text
    const labelEl = label_
      ? `<rect x="${n2((W - labelPillW(label)) / 2)}" y="${BOX_H + LABEL_GAP}" width="${labelPillW(label)}" height="${LABEL_PILL_H}" rx="${LABEL_PILL_H / 2}" fill="${pal.labelFill}"${pal.neo ? ' stroke="#111111" stroke-width="4"' : ''}/>`
        + `<text x="${n2(W / 2)}" y="${BOX_H + LABEL_GAP + 36}" font-family="Inter" font-weight="700" font-size="${LABEL_FONT}" fill="${pal.labelInk}" text-anchor="middle">${esc(label)}</text>`
      : '';

    const defs = `<defs>`
      + `<clipPath id="cf-card"><rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" rx="${CORNER_R}"/></clipPath>`
      + `<clipPath id="cf-top"><rect x="0" y="0" width="${CARD_W}" height="${HINGE_Y}"/></clipPath>`
      + `<clipPath id="cf-bot"><rect x="0" y="${HINGE_Y}" width="${CARD_W}" height="${HINGE_Y}"/></clipPath>`
      + panelFilterDef(style, 'cf-sh', SOFT_SHADOW)
      + `</defs>`;

    // Blue and pink: a soft shadow under the card, cast by a card-shaped body drawn OUTSIDE the clip so it is not cut off.
    const shadowBody = !pal.neo && style?.mainCardShadow
      ? `<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" rx="${CORNER_R}" fill="${pal.face}" filter="url(#cf-sh)"/>`
      : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + defs
      + `<g opacity="${opacity}" transform="translate(${n2(pivotX)},${n2(pivotY)}) scale(${scale}) translate(${n2(-pivotX)},${n2(-pivotY)})">`
      + beforeClip
      + `<g transform="translate(${n2(cardX)},${INSET_TOP})">`
      + shadowBody
      + `<g clip-path="url(#cf-card)">${back}${topFlap}${botFlap}${hinge}</g>`
      + neoOutline
      + `</g>`
      + labelEl
      + `</g>`
      + `</svg>`;
  },

  /** The numeral always drifts, so the whole clip changes. */
  spans(d, _params) {
    return [[0, d]];
  },
};
