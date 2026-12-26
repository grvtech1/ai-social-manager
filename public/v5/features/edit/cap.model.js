// Captions on the Edit screen (pure): what each sentence shows on screen (the draft's `captionLines`, src/content/caption-lines.js), the paper slip
// in his words, the caption that stands on the player at a time, and the commands of the look, the size and one sentence.
import { CS } from '../../strings/en.capsound.js';
import { fmt } from '../../strings/en.js';

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const wordsIn = (text) => clean(text).split(' ').filter(Boolean);
const HEX = /^#[0-9a-f]{6}$/i;
const COLOURS = Object.freeze({ text: '#FFFFFF', active: '#FFD23F' });

/** The looks he can pick, by the render's own highlight style (src/media/captions.js highlightTag). */
export const LOOK_STYLES = Object.freeze({ clean: 'none', bold: 'highlighter', colour: 'colour', underline: 'underline', box: 'box' });
export const SIZES = Object.freeze(['small', 'made', 'big']);
const SIZE_BY = Object.freeze({ small: 0.8, made: 1, big: 1.2 });
const SIZE_LIMITS = Object.freeze({ min: 24, max: 100 }); // src/content/package-schema.js editSettings.captions.fontSize

const captionsOf = (pkg, settings) => ({ ...settings?.production?.captions, ...pkg?.editSettings?.captions });
const madeSize = (settings) => settings?.production?.captions?.fontSize ?? 76;
const sizeFor = (name, settings) => Math.min(SIZE_LIMITS.max, Math.max(SIZE_LIMITS.min, Math.round(madeSize(settings) * SIZE_BY[name])));

/** What the captions of this video look like: { look, style, moving, sizeName, size, colours, hand, maxWords }. look, sizeName: '' = set elsewhere, no button of it. */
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
    maxWords: Math.max(1, Number(c.maxWordsPerChunk) || 2),
  });
}

/** The captions.set of a look or a size; null when it is the one in use or has no such name. */
export function lookCommand(look, now) {
  if (!Object.hasOwn(LOOK_STYLES, look) || (look === now.look && !now.moving)) return null;
  return { type: 'captions.set', highlightStyle: LOOK_STYLES[look], ...(now.moving ? { style: 'chunk' } : {}) };
}
export const sizeCommand = (name, now, settings) => (SIZES.includes(name) && name !== now.sizeName ? { type: 'captions.set', fontSize: sizeFor(name, settings) } : null);

// ---- one sentence ----
/** Every sentence of the document with what it shows on screen: { k, id, text, said, mark?, hide?, check? }. A video in English shows the words he was heard saying. */
export function captionRows(doc, captionLines, { heard = false } = {}) {
  const byId = new Map((captionLines?.lines ?? []).map((l) => [l.id, l]));
  return doc.lines.filter((l) => l.kind === 'kept' && byId.has(l.id)).map((l) => {
    const row = byId.get(l.id);
    const own = row.mark !== undefined;
    const said = heard ? l.words.filter((i) => doc.words[i].kept).map((i) => doc.words[i].text).join(' ') || row.said : row.said;
    return { ...row, k: l.k, said, text: own ? row.text : said, ...(own && heard ? { mark: notIn(said, row.text) } : {}) };
  });
}

/** The words of `text` that `said` does not have: the server names what differs from the script, and here the screen shows what he was heard saying. */
const notIn = (said, text) => { const has = new Set(said.split(' ')); return text.split(' ').filter((w) => !has.has(w)).join(' '); };

/** { [sentence number]: { kind: 'check' | 'hide' | 'mark', text } }: the slips that stand in his words. */
export function slipsOf(rows) {
  return Object.fromEntries(rows.flatMap((r) => {
    if (r.check) return [[r.k, { kind: 'check', text: CS.slipCheck }]];
    if (r.hide) return [[r.k, { kind: 'hide', text: CS.slipHide }]];
    if (r.mark === undefined) return [];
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

// ---- the caption on the player ----
const ENDS = /[.!?…]["'’)]*$/; // src/media/captions.js SENTENCE_END
/** The words in the small groups the video shows (src/media/captions.js chunkNarration, without the width). */
function groups(words, most) {
  return words.reduce((out, w) => {
    const last = out.at(-1);
    const before = last?.at(-1).text ?? '';
    const full = last && last.length >= most + (ENDS.test(w.text) ? 1 : 0);
    return !last || full || ENDS.test(before) || (/[:;,]$/.test(before) && last.length >= 2) ? [...out, [w]] : [...out.slice(0, -1), [...last, w]];
  }, []);
}

/** When each word on screen is said, on the clock of the recording: word for word, or spread over the sentence when he shows other words than he says. */
function timed(texts, spoken) {
  const at = (p) => {
    const w = spoken[Math.min(spoken.length - 1, Math.floor(p))];
    return w.start + (p - Math.floor(p)) * (w.end - w.start);
  };
  return texts.map((text, j) => ({ text, at: at((j * spoken.length) / texts.length) }));
}

/** [{ k, from, to, words: [{ text, at }] }]: every caption of the edit, in order, on the clock of the recording. */
export function captionCues(doc, rows, { maxWords = 2 } = {}) {
  return rows.filter((r) => !r.hide).flatMap((r) => {
    const spoken = doc.lines[r.k].words.map((i) => doc.words[i]).filter((w) => w.kept);
    const texts = wordsIn(r.text);
    if (!spoken.length || !texts.length) return [];
    const parts = groups(timed(texts, spoken), maxWords);
    return parts.map((words, i) => ({ k: r.k, from: words[0].at, to: parts[i + 1]?.[0].at ?? spoken.at(-1).end, words }));
  });
}

/** The caption at time t; with `near`, the next one (or the last) when none stands there, so a look is seen on a still player too. */
export function cueAt(cues, t, { near = false } = {}) {
  return cues.find((c) => t >= c.from && t < c.to) ?? (near ? cues.find((c) => c.from >= t) ?? cues.at(-1) : null) ?? null;
}

/** The number of the word being said in a caption. */
export const wordAt = (cue, t) => Math.max(0, cue.words.findLastIndex((w) => w.at <= t));
