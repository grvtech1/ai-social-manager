// Captions on the Edit screen (pure): what each sentence shows on screen (the draft's `captionLines`, src/content/caption-lines.js), the paper slip
// in his words, and the commands of the look, the size and one sentence. Which caption stands on the player at a time: cap.cues.js.
import { CS } from '../../strings/en.capsound.js';
import { fmt } from '../../strings/en.js';
import { wordsIn } from './cap.cues.js';
import { importantOf, keyOf } from './capfx/important.js';
import { captionTexts, hasHindiLetters } from './capfx/preview.js';

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const HEX = /^#[0-9a-f]{6}$/i;
const COLOURS = Object.freeze({ text: '#FFFFFF', active: '#FFD23F', key: '#22D3EE' });

/** The looks he can pick, by the render's own highlight style (src/media/captions.js highlightTag); paper, slide and pop move (capfx). */
export const LOOK_STYLES = Object.freeze({ clean: 'none', bold: 'highlighter', colour: 'colour', underline: 'underline', box: 'box', paper: 'paper', slide: 'slide', pop: 'pop' });
export const SIZES = Object.freeze(['small', 'made', 'big']);
const SIZE_BY = Object.freeze({ small: 0.8, made: 1, big: 1.2 });
const SIZE_LIMITS = Object.freeze({ min: 24, max: 100 }); // src/content/package-schema.js editSettings.captions.fontSize

const captionsOf = (pkg, settings) => ({ ...settings?.production?.captions, ...pkg?.editSettings?.captions });
const madeSize = (settings) => settings?.production?.captions?.fontSize ?? 76;
const sizeFor = (name, settings) => Math.min(SIZE_LIMITS.max, Math.max(SIZE_LIMITS.min, Math.round(madeSize(settings) * SIZE_BY[name])));

/** A word without its case and its marks, as the render compares the words it colours. */
export { keyOf };
/** The words the video colours by itself: the pop-up words of the script and every number, also one he typed into a caption (src/media/captions.js captionKeyTerms). */
function keyWords(pkg) {
  const scenes = pkg?.scenes ?? [];
  const pops = scenes.flatMap((s) => (s.beats ?? []).flatMap((b) => wordsIn(b.word))).filter((w) => keyOf(w).length >= 3);
  const { lines, cues } = pkg?.editSettings?.captions ?? {};
  const texts = [...scenes.map((s) => s.narration), ...[...(lines ?? []), ...(cues ?? [])].map((c) => c.text)];
  const numbers = texts.flatMap((text) => wordsIn(text).filter((w) => /\p{N}/u.test(w)));
  return new Set([...pops, ...numbers].map(keyOf).filter(Boolean));
}

/** What the captions of this video look like: { look, style, moving, sizeName, size, colours, keys, important, hand, maxWords, lines, chars }. look, sizeName: '' = set elsewhere, no button of it. */
export function captionStyle(pkg, settings) {
  const c = captionsOf(pkg, settings);
  const style = c.highlightWord === false ? 'none' : c.highlightStyle ?? 'colour';
  const size = c.fontSize ?? madeSize(settings);
  return Object.freeze({
    look: Object.keys(LOOK_STYLES).find((k) => LOOK_STYLES[k] === style) ?? '',
    style,
    moving: c.style === 'kinetic',
    sizeName: size === madeSize(settings) ? 'made' : SIZES.find((name) => sizeFor(name, settings) === size) ?? '',
    size: Math.round(size * (c.position?.scale ?? 1)),
    colours: Object.freeze(Object.fromEntries(Object.entries(COLOURS).map(([k, v]) => [k, HEX.test(c.colors?.[k] ?? '') ? c.colors[k] : v]))),
    hand: Boolean(pkg?.editSettings?.captions?.cues?.length),
    keys: c.keyTerms ? keyWords(pkg) : new Set(),
    important: importantOf(pkg), // the words Word pop moves
    hindi: hasHindiLetters(captionTexts(pkg)), // over such letters a moving look is not drawn, anywhere in the video (drawnStyle)
    maxWords: Math.max(1, Number(c.maxWordsPerChunk) || 2),
    lines: Number(c.maxLines) || 2,
    chars: Number(c.maxCharsPerLine) || 24,
  });
}

/** The captions.set of a look or a size; null when it is the one in use or has no such name. */
export function lookCommand(look, now) {
  if (!Object.hasOwn(LOOK_STYLES, look) || (look === now.look && !now.moving)) return null;
  return { type: 'captions.set', highlightStyle: LOOK_STYLES[look], ...(now.moving ? { style: 'chunk' } : {}) };
}
export const sizeCommand = (name, now, settings) => (SIZES.includes(name) && name !== now.sizeName ? { type: 'captions.set', fontSize: sizeFor(name, settings) } : null);

// ---- one sentence ----
/** Every sentence of the document, in the order of the video, with what it shows on screen: { k, id, text, said, mark?, hide?, check?, at? }. A video in English shows the words he was heard saying. */
export function captionRows(doc, captionLines, { heard = false } = {}) {
  const inVideo = captionLines?.lines ?? [];
  const byId = new Map(inVideo.map((l) => [l.id, l]));
  const nth = new Map(inVideo.map((l, n) => [l.id, n]));
  return doc.lines.filter((l) => l.kind === 'kept' && byId.has(l.id)).sort((a, b) => nth.get(a.id) - nth.get(b.id)).map((l) => {
    const row = byId.get(l.id);
    const own = row.mark !== undefined;
    const said = heard ? l.words.filter((i) => doc.words[i].kept && !doc.words[i].unheard).map((i) => doc.words[i].text).join(' ') || row.said : row.said;
    return { ...row, k: l.k, said, text: own ? row.text : said, ...(own && heard ? { mark: notIn(said, row.text) } : {}), ...(heard && !own ? { at: null } : {}) };
  });
}

/** The words of `text` that `said` does not have: the server names what differs from the script, and here the screen shows what he was heard saying. */
const notIn = (said, text) => { const has = new Set(said.split(' ')); return text.split(' ').filter((w) => !has.has(w)).join(' '); };

/** { [sentence number]: { kind: 'check' | 'hide' | 'mark', text } }: the slips that stand in his words. */
export function slipsOf(rows) {
  return Object.fromEntries(rows.flatMap((r) => {
    if (r.check) return [[r.k, { kind: 'check', text: CS.slipCheck }]];
    if (r.hide) return [[r.k, { kind: 'hide', text: CS.slipHide }]];
    if (!r.text) return [[r.k, { kind: 'type', text: CS.slipType }]]; // nobody understood him there
    if (r.joined) return [[r.k, { kind: 'mark', text: fmt(CS.slipMark, { text: r.joined }) }]]; // two heard words that are one: the word itself cannot show it
    if (r.mark === undefined || r.fix) return []; // spelled right: the words show it
    return [[r.k, { kind: 'mark', text: r.mark ? fmt(CS.slipMark, { text: r.mark }) : CS.slipShort }]];
  }));
}

/** The command for what he typed: his words, null for the words he says (typed again, or put back); no command when nothing changes. */
export function lineCommand(row, typed) {
  const text = clean(typed);
  if (!row || !text) return null;
  if (text === clean(row.text) && !row.check) return null;
  if (text === clean(row.said)) return row.mark === undefined ? null : { type: 'caption.line', lineId: row.id, text: null };
  return { type: 'caption.line', lineId: row.id, text };
}
export const hideCommand = (row) => ({ type: 'caption.line', lineId: row.id, hide: !row.hide });

// ---- when it shows ----
export const MAX_SHIFT = 5; // tenths of a second each way (src/content/package-schema.js MAX_CAPTION_SHIFT)
export const shiftWords = (shift = 0) => (shift ? fmt(shift < 0 ? CS.byEarlier : CS.byLater, { n: (Math.abs(shift) / 10).toFixed(1) }) : CS.asSpoken);
/** "Earlier" (-1) or "Later" (1) from where the sentence stands; null at the end of the range. */
export function shiftCommand(row, step) {
  const next = (row?.shift ?? 0) + step;
  return !row || Math.abs(next) > MAX_SHIFT ? null : { type: 'caption.line', lineId: row.id, shift: next };
}
