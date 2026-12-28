// Word-timed pop-ups ("beats"): the key word, number or step of a line appears on screen the
// moment it is said, in the space above your face, instead of a card that repeats the narration.
// Which beats: the scene's own, else from its visual (a stat counts up, a list or steps tick off,
// a short title pops) and the words stressed in the delivery cue. When: on the spoken word. How
// they look: a short pop-in (or count-up) drawn as SVG frames, then held until the next beat.
import { autoCue } from '../content/delivery.js';
import { cueWords } from '../content/package-schema.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { isVerb } from '../qc/spoken.js';
import { isSmall } from '../../public/v5/features/edit/cap.breaks.js';
import { bigNumbers, isDated, joinFigures } from './big-number.js';
import { fitText, measure } from './fonts.js';

export const BEAT_FPS = 30;
const POP_SCALES = [0.55, 0.78, 0.96, 1.07, 1.03, 1]; // ~0.2 s, settles with a small overshoot
const POP_PEAK = Math.max(...POP_SCALES);
const POP_MARGIN = { x: 20, y: 10 }; // room for the outline and the soft shadow at the top of the bounce
const READS = { number: 64, label: 34, check: 44, warn: 48, keyword: 70 }; // the smallest letters each kind is drawn with
const COUNT_FRAMES = 14; // an amount counts up over ~0.45 s
const COUNT_FROM = 10;
export const BEAT_MIN_GAP = 1.2; // seconds between two pop-ups
const CHECK_MIN_GAP = 0.45; // between two steps of one checklist
export const BEAT_MAX_HOLD = 2.6; // a pop-up stays at most this long
const MAX_AUTO = 3;

// Stressed words that mean little alone ("*mat* karna", "*sirf* yahi"): shown with the next word.
const NEEDS_NEXT = new Set(['mat', 'sirf', 'pehle', 'isi', 'yahi', 'wahi', 'ek', 'teen', 'kabhi', 'kitna', 'kitni', 'tabhi', 'zaroor', 'seedha', 'asli', 'galat', 'sahi', 'har', 'koi', 'apna', 'apni', 'tumhara', 'tumhari', 'last', 'same', 'free', 'no', 'not', 'only', 'never', 'always']);
// Words never worth a pop-up on their own.
// (Reactions like "Bas." and question words read as noise when they pop up alone.)
const SKIP = new Set(['ho', 'hai', 'hain', 'to', 'toh', 'aur', 'ki', 'ka', 'ke', 'ko', 'se', 'mein', 'pe', 'par', 'ye', 'yeh', 'wo', 'woh', 'the', 'a', 'an', 'and', 'or', 'is', 'it', 'you', 'tum', 'aap', 'na', 'nahi', 'hi', 'bas', 'ruko', 'dekho', 'socho', 'kya', 'kaun', 'kab', 'kaise', 'kyun', 'kahan', 'kitne', 'dono', 'bhi', 'do', 'ab', 'phir']);

const norm = (w) => cueWords(w);
const tokens = (text) => String(text).split(/\s+/).filter(Boolean);
const NUMBER = /[0-9]/;

/** The *stressed* words of a delivery cue, in order, each with the word after it. */
export function stressedWords(cue) {
  const out = [];
  const parts = tokens(String(cue ?? '').replace(/(^|\s)\/\/?(?=\s|$)/g, ' '));
  parts.forEach((p, i) => {
    const m = p.match(/^\*([^*]+)\*([^\p{L}\p{N}]*)$/u);
    if (!m) return;
    // The next word belongs with it only inside the same clause ("*Ruko*, // ye" does not).
    const next = !m[2] && parts[i + 1] && !parts[i + 1].startsWith('*') ? parts[i + 1].replace(/[^\p{L}\p{N}'+%₹-]/gu, '') : null;
    out.push({ word: m[1].replace(/[^\p{L}\p{N}'+%₹.-]/gu, ''), next });
  });
  return out.filter((s) => s.word);
}

/** Whether these words stand in the text as they are, one after the other. */
const says = (text, part) => ` ${norm(text)} `.includes(` ${norm(part)} `);

/** A beat from a stressed word: the word itself, or with its next word when it means little alone. A number keeps its place here and pops by its own rule (big-number.js). */
function stressBeat({ word, next }) {
  const w = norm(word);
  if (!w || SKIP.has(w) || isVerb(w)) return null;
  if (NUMBER.test(word)) return { kind: 'number' };
  const text = (NEEDS_NEXT.has(w) && next ? `${word} ${next}` : word).replace(/[.,!?;:]+$/, '');
  return text.length > 28 || isSmall(text) ? null : { word, text, kind: 'keyword' };
}

/** The narration word an element of the visual is said on: its longest word, matched by its first 4 letters. */
function anchorFor(text, narration) {
  const said = tokens(norm(narration));
  const keys = tokens(norm(text)).filter((w) => w.length >= 3 && !SKIP.has(w)).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    const stem = k.slice(0, Math.min(4, k.length));
    const hit = said.find((w) => w === k || (w.length >= 3 && w.startsWith(stem)));
    if (hit) return hit;
  }
  return null;
}

const upper = (s) => String(s).toUpperCase();

/**
 * A point as its captions show it: { scene, words }. words: [{ text, start, end }] (shown-words.js), or null when nothing was measured. What pops up over
 * him is made of these words, never of what he was heard saying: the cue the app wrote for the heard words is written again, and a headline that only
 * repeats them goes. The same point when its captions are the script's words.
 */
export function pointAsShown(scene, words) {
  if (!words) return { scene, words };
  const joined = joinFigures(words);
  const narration = joined.map((w) => w.text).join(' ');
  if (narration === joinFigures(tokens(scene.narration).map((text) => ({ text }))).map((w) => w.text).join(' ')) return { scene, words: joined };
  const { visual, delivery } = scene;
  const gone = visual?.headline && says(scene.narration, visual.headline) && !says(narration, visual.headline);
  const cue = delivery?.cue === autoCue(scene.narration) ? autoCue(narration) : delivery?.cue;
  return { words: joined, scene: { ...scene, narration, ...(gone ? { visual: { ...visual, headline: '' } } : {}), ...(cue ? { delivery: { ...delivery, cue } } : {}) } };
}

/** Beats derived from a scene when it has none of its own (never more than three). */
export function autoBeats(scene) {
  // The opening shows the hook line itself; nothing pops over it.
  if (scene.role === 'hook') return [];
  const v = scene.visual;
  const out = [];
  const add = (b) => {
    if (b && out.length < MAX_AUTO && !out.some((x) => norm(x.word) === norm(b.word))) out.push(b);
  };
  if (v.type === 'stat') {
    const anchor = NUMBER.test(v.value) ? tokens(scene.narration).find((t) => NUMBER.test(t) && norm(t) && norm(v.value).includes(norm(t).split(' ')[0])) : null;
    const word = anchor ?? anchorFor(v.value, scene.narration) ?? anchorFor(v.label, scene.narration);
    // A short label explains the number; a long one would be a second caption.
    const label = v.label.length <= 26 ? { label: v.label } : {};
    if (word) add(NUMBER.test(v.value) ? { word: norm(word), text: v.value.slice(0, 28), kind: 'number', ...label } : { word: norm(word), text: v.value.slice(0, 28), kind: 'keyword' });
  }
  if (v.type === 'bullets' || v.type === 'flow') {
    for (const item of v.type === 'bullets' ? v.items : v.steps) {
      const word = anchorFor(item, scene.narration);
      if (word && item.length <= 28) add({ word, text: item, kind: 'check' });
    }
  }
  if ((v.type === 'title' || v.type === 'cta') && tokens(v.headline).length <= 4) {
    const word = anchorFor(v.headline, scene.narration);
    if (word) add({ word, text: v.headline, kind: 'keyword' });
  }
  // Of the numbers said aloud only those that are the point ("80 languages", "₹500") pop.
  const said = joinFigures(tokens(scene.narration).map((text) => ({ text }))).map((w) => w.text);
  for (const { at, text } of bigNumbers(said)) add({ word: said[at].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), text, kind: 'number' });
  // Lists already give this point its pop-ups; otherwise one stressed word per sentence (two at most).
  if (!out.some((b) => b.kind === 'check')) {
    const room = out.length ? 1 : 2;
    const stressed = stressedWords(scene.delivery?.cue).map(stressBeat).filter((b) => b && (b.kind === 'number' || says(scene.narration, b.text)));
    for (const b of stressed.slice(0, room)) if (b.kind !== 'number') add(b);
  }
  return out;
}

/** The beats a scene shows: its own when written with the script, else the derived ones. His recording (`pkg`) shows no word he did not ask for: no screen names it or takes it out. */
export const sceneBeats = (scene, pkg = null) => (scene.beats?.length ? scene.beats : isRecordingOrigin(pkg) ? [] : autoBeats(scene));

/**
 * When each beat appears: on the first word (from the previous beat on) that matches its
 * anchor, using measured or pause-timed word times; without word times, by its position in the
 * narration. Beats too close to the previous one, or inside a busy window (a card on screen),
 * are dropped. `words`: [{ text, start, end }] in video seconds. Returns [{ beat, start, end }].
 */
export function placeBeats(beats, { narration, start, end, words = null, busy = [] }) {
  const placed = [];
  let cursor = 0;
  const said = words?.length ? words.map((w) => norm(w.text)) : null;
  const plain = norm(narration);
  let charCursor = 0;
  for (const beat of beats) {
    const anchor = norm(tokens(beat.word)[0] ?? ''); // "2.5" and "1,200" are one word
    if (!anchor) continue;
    let t = null;
    if (said) {
      const i = said.findIndex((w, k) => k >= cursor && (w === anchor || (anchor.length >= 4 && w.startsWith(anchor.slice(0, 4)))));
      if (i >= 0) {
        t = words[i].start;
        cursor = i + 1;
      }
    }
    if (t === null) {
      const idx = plain.indexOf(anchor, charCursor);
      if (idx < 0) continue;
      t = start + ((end - start) * 0.92 * idx) / Math.max(1, plain.length);
      charCursor = idx + anchor.length;
    }
    t = Math.max(start + 0.15, t - 0.08); // lands a hair before the word, never on the cut itself
    const prev = placed.at(-1);
    // Steps of one checklist may follow each other closely (they add to the same list).
    const gap = prev?.beat.kind === 'check' && beat.kind === 'check' ? CHECK_MIN_GAP : BEAT_MIN_GAP;
    if (prev && t - prev.start < gap) continue;
    if (busy.some(([a, b]) => t >= a - 0.2 && t < b)) continue;
    placed.push({ beat, start: t, end });
  }
  // Each beat holds until the next one (a moment before it), at most BEAT_MAX_HOLD, never past the scene.
  return placed.map((p, i) => ({ ...p, end: Math.min(placed[i + 1] ? placed[i + 1].start - 0.06 : end - 0.05, p.start + BEAT_MAX_HOLD) })).filter((p) => p.end - p.start >= 0.5);
}

/** Seconds a pop-up is up at least before something of his, to be read. */
const READ = 1;
const APART = 0.1; // seconds between a pop-up and something of his

/**
 * The pop-ups as they stand in the video: a checklist stays up between its items (no blink as the next one comes in) and keeps the earlier ones (`stack`). None is
 * up together with what he placed on the picture himself (`his`: [[from, to]] in seconds): it leaves just before, or stays out when it could not be read.
 */
export function standingBeats(plans, his = []) {
  const isStep = (p, scene) => p?.beat.kind === 'check' && p.scene === scene;
  return plans.map((p, n) => (isStep(p, p.scene)
    ? { ...p, stack: plans.slice(0, n).filter((q) => isStep(q, p.scene)).map((q) => q.beat.text), end: isStep(plans[n + 1], p.scene) ? plans[n + 1].start : p.end }
    : p)).flatMap((p) => {
    const first = Math.min(...his.filter(([from, to]) => p.start < to && from < p.end).map(([from]) => from));
    if (first === Infinity) return [p];
    return first - APART - p.start >= READ ? [{ ...p, end: first - APART }] : [];
  });
}

// ── Drawing ─────────────────────────────────────────────────────────────────────────────────

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SHADOW = '<filter id="ds" x="-20%" y="-30%" width="140%" height="170%"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="0.6"/></filter>';

/** Split a number into prefix, value and suffix ("₹12.5L" → "₹", 12.5, "L"); null when it has no digits. */
export function parseFigure(text) {
  const m = String(text).match(/^([^0-9]*?)([0-9][0-9,]*(?:\.[0-9]+)?)(.*)$/s);
  if (!m) return null;
  const value = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  return { prefix: m[1], value, decimals: (m[2].split('.')[1] ?? '').length, grouped: m[2].includes(','), suffix: m[3] };
}

const MONEY_OR_SIGN = /^(?:rs\.?\s*|[₹$€£+~<>]\s*)?$/i;
const UNIT = /^\s?(?:%|(?:x|k|m|b|l|cr|lakh|crore|million|billion)\b)/i;

/**
 * Only an amount counts up. On the way to a small number, a year, a version ("4.5"), a model name ("H100") or a range
 * ("10-15") another fact would be on screen ("1 mahine" before "2 mahine"), so those only pop.
 */
function countsUp(f) {
  if (!f || f.value < COUNT_FROM || !MONEY_OR_SIGN.test(f.prefix) || /[0-9]/.test(f.suffix) || isDated(f.suffix)) return false;
  const named = f.prefix !== '' || UNIT.test(f.suffix);
  return named || (f.decimals === 0 && (f.grouped || f.value < 1900 || f.value >= 2100));
}

/** True when one of these pop-ups counted up before 26 Dec 2026 and no longer does: its video is made fresh once. */
export const stoppedCounting = (beats) => beats.some((b) => {
  const figure = b.kind === 'number' ? parseFigure(b.text) : null;
  return Boolean(figure) && figure.value >= 2 && !countsUp(figure);
});

const formatFigure = (f, v) => {
  const n = f.decimals ? v.toFixed(f.decimals) : String(Math.round(v));
  const body = f.grouped ? Number(n).toLocaleString('en-IN', { minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals }) : n;
  return `${f.prefix}${body}${f.suffix}`;
};

function textBlock({ lines, size, cx, y, fill, stroke = '#000', weight = 800 }) {
  return lines.map((l, i) => `<text x="${cx}" y="${Math.round(y + i * size * 1.02)}" font-family="Inter" font-weight="${weight}" font-size="${size}" text-anchor="middle" fill="${fill}" stroke="${stroke}" stroke-width="${Math.round(size * 0.07)}" stroke-linejoin="round" paint-order="stroke">${esc(l)}</text>`).join('');
}

/**
 * The beat's content as SVG body, centred in a w×h zone, and the size it takes. `shown` replaces the text
 * (count-up); `fresh` (0–1) is how far a checklist's newest item has come in.
 */
function beatBody(beat, { w, h, colors, shown = null, stack = [], fresh = 1 }) {
  const cx = w / 2;
  const maxWidth = w - 40;
  if (beat.kind === 'number') {
    const fit = fitText(beat.text, { maxSize: 230, minSize: READS.number, weight: 800, maxWidth, maxLines: 1 }); // sized for the final number, so it does not jump as digits come
    const line = shown ? shown.split(/\s+/).slice(0, fit.lines[0].split(' ').length).join(' ') : fit.lines[0];
    const label = beat.label ? fitText(upper(beat.label), { maxSize: 56, minSize: READS.label, weight: 700, maxWidth, maxLines: 2 }) : null;
    const blockH = fit.size + (label ? 24 + label.lines.length * label.size * 1.05 : 0);
    const top = (h - blockH) / 2 + fit.size * 0.82;
    const width = Math.max(measure(fit.lines[0], fit.size, 800) + fit.size * 0.07, ...(label?.lines ?? []).map((l) => measure(l, label.size, 700)));
    const svg = textBlock({ lines: [line], size: fit.size, cx, y: top, fill: colors.accent })
      + (label ? textBlock({ lines: label.lines, size: label.size, cx, y: top + 24 + label.size * 0.95, fill: '#ffffff', weight: 700 }) : '');
    return { svg, width, height: blockH, least: Math.max(READS.number / fit.size, label ? READS.label / label.size : 0) };
  }
  if (beat.kind === 'check') {
    // A checklist: earlier items of the scene stay, the newest is the one popping in.
    const items = [...stack, beat.text];
    // As large as the rows allow in height, and small enough that the widest item and its tick
    // fit across (text width grows in step with the size).
    const widestAt100 = Math.max(...items.map((t) => measure(t, 100, 800)));
    const byWidth = Math.floor((w - 40) / (widestAt100 / 100 + 1.25));
    const size = Math.min(92, Math.floor((h - 20) / (items.length * 1.35)), byWidth);
    const rowH = size * 1.35;
    const widest = Math.max(...items.map((t) => measure(t, size, 800)));
    const x0 = Math.max(20, (w - (widest + size * 1.25)) / 2);
    const y0 = (h - items.length * rowH) / 2;
    const svg = items.map((t, i) => {
      const y = y0 + i * rowH;
      const r = size * 0.42;
      const newest = i === items.length - 1;
      const ccx = x0 + r - (newest ? (1 - fresh) * 40 : 0);
      const ccy = y + rowH / 2;
      const tick = `M${ccx - r * 0.45} ${ccy} L${ccx - r * 0.1} ${ccy + r * 0.35} L${ccx + r * 0.5} ${ccy - r * 0.35}`;
      return `<g opacity="${newest ? fresh.toFixed(2) : 1}"><circle cx="${ccx}" cy="${ccy}" r="${r}" fill="${colors.success}"/><path d="${tick}" fill="none" stroke="#06281c" stroke-width="${Math.max(4, size * 0.09)}" stroke-linecap="round" stroke-linejoin="round"/>`
        + `<text x="${ccx - r + size * 1.05}" y="${ccy + size * 0.36}" font-family="Inter" font-weight="800" font-size="${size}" fill="#ffffff" stroke="#000" stroke-width="${Math.round(size * 0.07)}" stroke-linejoin="round" paint-order="stroke">${esc(t)}</text></g>`;
    }).join('');
    return { svg, width: 0, height: 0, ink: items.length * rowH }; // sized to fit above, and it does not bounce
  }
  if (beat.kind === 'warn') {
    const fit = fitText(upper(beat.text), { maxSize: 96, minSize: READS.warn, weight: 800, maxWidth: maxWidth - 80, maxLines: 2 });
    const tw = Math.max(...fit.lines.map((l) => measure(l, fit.size, 800)));
    const bw = tw + 80;
    const bh = fit.lines.length * fit.size * 1.05 + 50;
    const bx = (w - bw) / 2;
    const by = (h - bh) / 2;
    const svg = `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${Math.min(40, bh / 2)}" fill="${colors.warning}"/>`
      + fit.lines.map((l, i) => `<text x="${cx}" y="${by + 25 + fit.size * 0.86 + i * fit.size * 1.05}" font-family="Inter" font-weight="800" font-size="${fit.size}" text-anchor="middle" fill="#111111">${esc(l)}</text>`).join('');
    return { svg, width: bw, height: bh, least: READS.warn / fit.size };
  }
  // keyword: big white words with a short accent bar under them.
  const fit = fitText(upper(beat.text), { maxSize: 170, minSize: READS.keyword, weight: 800, maxWidth, maxLines: 2 });
  const blockH = fit.lines.length * fit.size * 1.02;
  const top = (h - blockH - 26) / 2 + fit.size * 0.82;
  const lastW = measure(fit.lines.at(-1), fit.size, 800);
  const barW = Math.round(Math.min(lastW * 0.6, 360));
  const barY = Math.round(top + (fit.lines.length - 1) * fit.size * 1.02 + fit.size * 0.24);
  const svg = textBlock({ lines: fit.lines, size: fit.size, cx, y: top, fill: '#ffffff' })
    + `<rect x="${Math.round(cx - barW / 2)}" y="${barY}" width="${barW}" height="14" rx="7" fill="${colors.accent}"/>`;
  return { svg, width: Math.max(...fit.lines.map((l) => measure(l, fit.size, 800))) + fit.size * 0.07, height: blockH + 26, least: READS.keyword / fit.size };
}

/** How much a beat of this size is made smaller so the top of its bounce fits the w×h zone. */
const roomIn = ({ width, height }, w, h) => Math.min(1, (w - 2 * POP_MARGIN.x) / (width * POP_PEAK), (h - 2 * POP_MARGIN.y) / (height * POP_PEAK));

/** The lowest zone a beat can be drawn in with letters that still read (`stack`: how many items of its checklist stand already). */
export function leastBeatZone(beat, { w, stack = 0 }) {
  if (beat.kind === 'check') return Math.ceil((stack + 1) * 1.35 * READS.check + 20);
  const { height, least } = beatBody(beat, { w, h: 0, colors: {} });
  return Math.ceil(height * least * POP_PEAK + 2 * POP_MARGIN.y);
}

/** How far down a beat's text reaches in its w×h zone (px from the zone's top), at the top of its bounce. */
export function beatBottom(beat, { w, h, colors, stack = [] }) {
  const body = beatBody(beat, { w, h, colors, stack });
  const reach = ((body.ink ?? body.height) * roomIn(body, w, h) * POP_PEAK) / 2;
  return Math.min(h, Math.round(h / 2 + reach + POP_MARGIN.y));
}

/** One frame of a beat as a w×h SVG: scaled around the centre for the pop-in, and made smaller when the top of the bounce would not fit. */
export function beatSvg(beat, { w, h, colors, scale = 1, shown = null, stack = [], fresh = 1 }) {
  const { svg, width, height } = beatBody(beat, { w, h, colors, shown, stack, fresh });
  const room = roomIn({ width, height }, w, h);
  const s = (scale * room).toFixed(3);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>${SHADOW}</defs>`
    + `<g filter="url(#ds)" transform="translate(${w / 2} ${h / 2}) scale(${s}) translate(${-w / 2} ${-h / 2})">${svg}</g></svg>`;
}

/**
 * The opening title set behind your head: the hook line in big heavy type (the second line in the
 * accent colour), w wide and at most `maxHeight` tall. Returns { frames, hold, h } with the same
 * pop-in as a beat, or null when it cannot fit in three lines at a size that reads as a title.
 */
export function depthTitle(line, { w, colors, maxSize = 190, minSize = 96, maxHeight = Infinity }) {
  let fit = null;
  for (let size = maxSize; size >= minSize; size -= 6) {
    const f = fitText(upper(line), { maxSize: size, minSize: size, weight: 800, maxWidth: w - 60, maxLines: 3 });
    if (!f.overflow && f.lines.length * f.size + 40 <= maxHeight) {
      fit = f;
      break;
    }
  }
  if (!fit) return null;
  const h = Math.round(fit.lines.length * fit.size * 1.0 + 40);
  const body = fit.lines.map((l, i) => `<text x="${w / 2}" y="${Math.round(20 + fit.size * 0.86 + i * fit.size)}" font-family="Inter" font-weight="800" font-size="${fit.size}" text-anchor="middle" letter-spacing="-2" fill="${i === fit.lines.length - 1 && fit.lines.length > 1 ? colors.accent : '#ffffff'}">${esc(l)}</text>`).join('');
  const frame = (scale) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>${SHADOW}</defs><g filter="url(#ds)" transform="translate(${w / 2} ${h}) scale(${scale.toFixed(3)}) translate(${-w / 2} ${-h})">${body}</g></svg>`;
  return { frames: POP_SCALES.map(frame), hold: frame(1), h, size: fit.size, lines: fit.lines.length };
}

/**
 * The frames of a beat's entrance (SVGs at BEAT_FPS), then the frame it holds on. Words pop in
 * with a small overshoot; amounts count up while they pop; a checklist slides its newest item in
 * (the earlier items stay where they are).
 */
export function beatFrames(beat, { w, h, colors, stack = [] }) {
  if (beat.kind === 'check') {
    const frames = [0.15, 0.35, 0.6, 0.8, 0.93, 1].map((fresh) => beatSvg(beat, { w, h, colors, stack, fresh }));
    return { frames, hold: frames.at(-1) };
  }
  const figure = beat.kind === 'number' ? parseFigure(beat.text) : null;
  const count = countsUp(figure) ? COUNT_FRAMES : 0;
  const n = Math.max(POP_SCALES.length, count);
  const frames = [];
  for (let k = 0; k < n; k += 1) {
    const scale = POP_SCALES[Math.min(k, POP_SCALES.length - 1)];
    const eased = 1 - (1 - Math.min(1, (k + 1) / Math.max(1, count))) ** 3;
    frames.push(beatSvg(beat, { w, h, colors, scale, shown: count ? formatFigure(figure, figure.value * eased) : null }));
  }
  return { frames, hold: beatSvg(beat, { w, h, colors }) };
}
