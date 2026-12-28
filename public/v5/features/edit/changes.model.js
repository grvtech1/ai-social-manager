// "What changed" on the Edit screen (pure): the draft's list of steps as rows (newest first: what it was, at which sentence, when, who), how many
// Undo calls take him back to before a row, and one step's difference as words without it and words with it. The list comes with the draft
// (GET .../editor, `history`); the difference from GET .../editor/history/:index. A video of several takes (`roll`) is told in screen words.
import { STRINGS, fmt } from '../../strings/en.js';
import { CHANGES as C } from '../../strings/en.edit-changes.js';
import { OVER } from '../../strings/en.over.js';
import { clockText } from './clock.model.js';
import { levelText } from './controls.model.js';
import { shiftWords } from './cap.model.js';
import { momentText, secondsText } from './over.model.js';

const QUOTE_WORDS = 7;
const MOST_CARDS = 6;
const NAMES_SHOWN = 3;
const SAME_TIME = 1e-3; // doc.model.js
const LOOKS = STRINGS.edit.looks;
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

/** How many Undo calls take the draft to just before step `index`: the steps from there on that are in the video. */
export const goBackCount = (history, index) => (history ?? []).filter((h, i) => i >= index && h.applied === true).length;

/** What names a step again after the list was read anew: a place in the list can hold another step by then. */
export const stepKey = (item) => (item ? `${item.at} ${item.type}` : '');

/** "Cut words"; a clean up by its own name; several different things: "3 changes: cut words, changed the music". */
export function actionOf(item) {
  const named = item.kind ? own(C.kinds, item.kind) : undefined;
  if (named) return named;
  const kinds = Array.isArray(item.commandKinds) && item.commandKinds.length ? item.commandKinds : [item.type];
  const names = [...new Set(kinds.map((k) => (item.back && own(C.back, k)) || own(C.actions, k) || C.other))];
  if (names.length === 1) return names[0];
  const shown = names.slice(0, NAMES_SHOWN).map(lower).join(', ');
  return fmt(C.many, { n: kinds.length, what: names.length > NAMES_SHOWN ? `${shown}…` : shown });
}

export const whoOf = (by) => own(C.who, by) ?? C.who.owner;

/** "just now", "10 min ago", "3 h ago", then "25 Dec"; '' when the time cannot be read. */
export function whenText(at, now) {
  const then = typeof at === 'string' ? Date.parse(at) : NaN;
  if (!isNum(then)) return '';
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return C.now;
  if (minutes < 60) return fmt(C.minutes, { n: minutes });
  if (minutes < 24 * 60) return fmt(C.hours, { n: Math.floor(minutes / 60) });
  return new Date(then).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** The screen's number of a take's word, or -1 when the screen does not show it. */
export function screenWord(doc, roll, takeId, word) {
  if (!roll) return takeId === doc.takeId && doc.words[word] ? word : -1;
  return roll.toWords(takeId, word, word)[0] ?? -1;
}

/** The sentences (their numbers on the screen, in order) a step acted on, from its `spots`. */
export function linesOfSpots(spots, doc, roll = null) {
  const numbers = (spots ?? []).map((spot) => {
    if (spot.lineId) return doc.lines.findIndex((l) => l.id === spot.lineId);
    return doc.words[screenWord(doc, roll, spot.takeId, spot.word)]?.line ?? -1;
  });
  return [...new Set(numbers.filter((k) => k >= 0 && doc.lines[k] && doc.lines[k].kind !== 'retake'))].sort((a, b) => a - b);
}

/** The last word of what stands from word `i` on in its sentence: a file or an effect to its end, a cut or a speed as far as it goes. */
function endOfPlace(doc, i) {
  const on = [...doc.inserts, ...doc.effects].find((x) => x.fromWord === i);
  if (on) return on.toWord;
  const { cut, speed, line } = doc.words[i];
  let end = i;
  while (doc.words[end + 1]?.line === line && doc.words[end + 1].cut === cut && doc.words[end + 1].speed === speed) end += 1;
  return end;
}
/** The words of the first sentence a step acted on, to hear that place: { fromWord, toWord }, or null when it names none. */
export function placeWords(spots, doc, roll = null) {
  const [k] = linesOfSpots(spots, doc, roll);
  if (k === undefined) return null;
  const { id, words } = doc.lines[k];
  if (spots.some((s) => s.lineId === id)) return { fromWord: words[0], toWord: words.at(-1) };
  const own = spots.map((s) => (s.lineId ? -1 : screenWord(doc, roll, s.takeId, s.word))).filter((i) => doc.words[i]?.line === k);
  return { fromWord: Math.min(...own), toWord: Math.max(...own.map((i) => endOfPlace(doc, i))) };
}

/** A sentence by its first words. */
export function quoteOf(doc, k) {
  const words = doc.lines[k]?.words ?? [];
  const head = words.slice(0, QUOTE_WORDS).map((i) => doc.words[i].text).join(' ');
  return words.length > QUOTE_WORDS ? `${head.replace(/[.,;:!?।]+$/, '')}…` : head;
}

function placeOf(spots, doc, roll) {
  const lines = linesOfSpots(spots, doc, roll);
  if (!lines.length) return null;
  const more = lines.length - 1;
  return { k: lines[0], quote: quoteOf(doc, lines[0]), more: more === 0 ? '' : more === 1 ? C.morePlace : fmt(C.morePlaces, { n: more }) };
}

/** The list as rows, newest first. `count`: how many changes "Go back to before this" takes back (0: this one is taken back already). */
export function rowsOf({ history = [], doc, roll = null, now }) {
  return history.map((item, index) => ({
    index,
    key: stepKey(item),
    what: actionOf(item),
    who: whoOf(item.by),
    when: whenText(item.at, now),
    why: typeof item.why === 'string' ? item.why : '',
    place: placeOf(item.spots, doc, roll),
    play: item.applied === true ? placeWords(item.spots, doc, roll) : null,
    applied: item.applied === true,
    count: item.applied === true ? goBackCount(history, index) : 0,
  })).reverse();
}

// ---- one step: the words without it and with it ----

/** The screen's number of a word the difference names (its text and its seconds on the take's own clock). */
function wordIndex(doc, roll, takeId, start) {
  const near = (w) => Math.abs(w.start - start) < SAME_TIME;
  if (!roll) return takeId === doc.takeId ? doc.words.findIndex(near) : -1;
  const at = roll.wordsOf(takeId)?.findIndex(near) ?? -1;
  return at < 0 ? -1 : screenWord(doc, roll, takeId, at);
}

const WORD_ACTIONS = Object.freeze({ cut_words: 'out', cut_range: 'out', restore_words: 'in', restore_range: 'in' });
const actionName = (item) => String(item.labelKey ?? '').replace('diff.cut.', '');

/** { out: words the step takes out, back: words it puts back }, both as screen numbers. */
function touchedWords(items, doc, roll) {
  const out = new Set();
  const back = new Set();
  for (const item of items) {
    const side = own(WORD_ACTIONS, actionName(item));
    if (!side) continue;
    for (const w of item.words ?? []) {
      const i = wordIndex(doc, roll, item.takeRange?.takeId, w.start);
      if (i >= 0) (side === 'out' ? out : back).add(i);
    }
  }
  return { out, back };
}

/**
 * One card per sentence whose words the step took out or put back. "With" and "without" differ only in the step's own words: whatever else is
 * cut now stays cut on both sides. `applied` false: the step is taken back, so what stands now is the side without it.
 */
function wordCards(items, doc, roll, applied) {
  const { out, back } = touchedWords(items, doc, roll);
  const all = [...out, ...back];
  const lines = [...new Set(all.map((i) => doc.words[i].line).filter((k) => k >= 0))].sort((a, b) => a - b);
  return lines.map((k) => {
    const words = doc.lines[k].words.map((i) => doc.words[i]);
    const stands = (w) => !w.cut;
    const without = words.filter((w) => out.has(w.i) || (!back.has(w.i) && stands(w)));
    const withIt = words.filter((w) => back.has(w.i) || (!out.has(w.i) && stands(w)));
    const segs = (list, marked, tag) => list.map((w) => ({ text: w.text, mark: marked.has(w.i) ? tag : '' }));
    return pair(C.cards.words, segs(without, out, 'del'), segs(withIt, back, 'ins'), applied);
  });
}

const plain = (text, mark = '') => [{ text, mark }];
/** `without` and `withIt` are lists of { text, mark }; the labels say which of the two stands now. */
function pair(title, without, withIt, applied) {
  return { title, sides: [{ label: applied ? C.without : C.nowIs, words: without }, { label: applied ? C.nowIs : C.withIt, words: withIt }] };
}
const note = (title) => ({ title, sides: [] });
const textPair = (title, was, is, applied) => pair(title, plain(was), plain(is), applied);

const SENTENCE_OUT = new Set(['drop_line', 'remove_point']);
function sentenceCard(item, applied) {
  const action = actionName(item);
  const text = item.after?.text ?? item.before?.text ?? item.before?.narration ?? '';
  if (!text) return note(C.cards.sentence);
  if (SENTENCE_OUT.has(action)) return pair(C.cards.sentence, plain(text, 'del'), plain(C.notInVideo), applied);
  if (action === 'restore_line') return pair(C.cards.sentence, plain(C.notInVideo), plain(text, 'ins'), applied);
  return note(C.cards.sentence);
}

const speedName = (speed) => {
  if (speed === 1) return C.speeds.made;
  if (speed === 1.02) return C.speeds.little;
  if (speed === 1.05) return C.speeds.faster;
  return isNum(speed) ? `${speed}x` : C.normal;
};
const MIX = Object.freeze({ voiceDb: ['voice', 'voice'], musicDb: ['music', 'music'], sfxDb: ['sfx', 'sfx'] });
const levels = (side, keys) => keys.map((k) => `${C[MIX[k][0]]}: ${levelText(side?.[k], MIX[k][1])}`).join(', ');
/** A file of his over the words: its place, the second it starts at and how long it stands there; `other` = the other side of the step. */
const fileText = ({ file, from, to }, other) => fmt(file.start > 0 ? OVER.hisFrom : OVER.his, {
  file: other?.file && other.file.assetId !== file.assetId ? OVER.another : OVER.one, place: own(OVER.places, file.place)?.toLowerCase() ?? '',
  s: secondsText(to - from), at: momentText(file.start),
});
function insertText(side, other = null) {
  if (!side) return C.nothing;
  return side.file ? fileText(side, other) : [own(LOOKS, side.look) ?? side.look, side.text].filter(Boolean).join(': ');
}

function captionCard(item, applied) {
  if (item.labelKey === 'diff.captions.cues_set') return note(C.cards.captionList);
  // His "Earlier" / "Later" of one sentence: how it stood and how it stands.
  if (item.command === 'caption.line' && item.labelKey === 'diff.captions.time') return textPair(C.cards.captionTime, shiftWords(item.before?.shift), shiftWords(item.after?.shift), applied);
  const text = (side) => (side ? String(side.text ?? '') : C.noCaption);
  return textPair(C.cards.caption, text(item.before), text(item.after), applied);
}

function timingCard(item, applied) {
  const { before, after, labelKey } = item;
  if (labelKey === 'diff.timing.speed') return textPair(C.cards.speed, speedName(before?.speed), speedName(after?.speed), applied);
  if (labelKey === 'diff.timing.speed_range') {
    const words = item.text ? `“${item.text}” ` : '';
    const rate = (v) => `${words}${isNum(v) ? `${v}x` : C.normal}`;
    return textPair(C.cards.partSpeed, rate(before?.speed), rate(after?.speed), applied);
  }
  return note(C.cards.pauses);
}

function audioCard(item, applied) {
  if (item.channel !== 'mix') return note(item.channel === 'sfx' ? C.cards.sfx : C.cards.music);
  const keys = Object.keys(item.after ?? {}).filter((k) => own(MIX, k));
  return textPair(C.cards.levels, levels(item.before, keys), levels(item.after, keys), applied);
}

function otherCard(item, applied) {
  const key = String(item.labelKey ?? '');
  if (key.startsWith('diff.insert.')) return textPair(C.cards.over, insertText(item.before), insertText(item.after, item.before), applied);
  if (key.startsWith('diff.effect.')) return textPair(C.cards.effect, item.before ? C.added : C.nothing, item.after ? C.added : C.removed, applied);
  if (item.field === 'narration') return textPair(C.cards.narration, String(item.before?.text ?? ''), String(item.after?.text ?? ''), applied);
  if (item.field === 'opening') return textPair(C.cards.opening, String(item.before?.text ?? ''), String(item.after?.text ?? ''), applied);
  return note(C.cards.else);
}

const lengthCard = (item, applied) => (isNum(item.lengthBefore) && isNum(item.lengthAfter)
  ? textPair(C.cards.length, clockText(item.lengthBefore), fmt(C.about, { what: clockText(item.lengthAfter) }), applied)
  : note(C.cards.length));

const BY_KIND = Object.freeze({
  captions_text: captionCard,
  captions_style: (item) => note(item.field === 'position' ? C.cards.captionPlace : C.cards.captionLook),
  timing: timingCard,
  audio: audioCard,
  other: otherCard,
  length: lengthCard,
  layout: () => note(C.cards.layout),
  order: () => note(C.cards.order),
});

/**
 * GET .../editor/history/:index as cards: { cards: [{ title, sides: [{ label, words: [{ text, mark }] }] }], more (text) }.
 * A card without sides only names what changed. The video's length comes last and is never pushed out by the others.
 */
export function detailOf(detail, { doc, roll = null, applied = true }) {
  const items = Array.isArray(detail?.summary?.items) ? detail.summary.items : [];
  const cuts = items.filter((x) => x.kind === 'cut');
  const sentences = cuts.filter((x) => !own(WORD_ACTIONS, actionName(x))).map((x) => sentenceCard(x, applied));
  const rest = items.filter((x) => x.kind !== 'cut' && x.kind !== 'length' && own(BY_KIND, x.kind)).map((x) => BY_KIND[x.kind](x, applied));
  const seen = new Set();
  const all = [...wordCards(cuts, doc, roll, applied), ...sentences, ...rest].filter((card) => {
    const key = JSON.stringify(card);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const left = all.length - MOST_CARDS;
  const length = items.filter((x) => x.kind === 'length').map((x) => lengthCard(x, applied));
  return { cards: [...all.slice(0, MOST_CARDS), ...length], more: left <= 0 ? '' : left === 1 ? C.moreCard : fmt(C.moreCards, { n: left }) };
}
