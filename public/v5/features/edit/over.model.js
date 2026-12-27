// "Show over these words" with one of his files (Edit): what the chosen words, a part of a clip and a place come to. Pure:
// the document and the clock of the screen in; words, numbers and the command of a press out. The server checks every command
// again (src/content/edit-inserts.js, over-words.js).
import { ownPath } from '../../core/own-path.js';
import { fmt } from '../../strings/en.js';
import { OVER } from '../../strings/en.over.js';
import { clockText, insertSpan } from './clock.model.js';
import { wordsText } from './fx.model.js';

const [MIN, MAX] = [0.8, 20]; // s of his recording: edit-inserts.js INSERT_SECONDS
const MOST = 20; // edit-inserts.js MAX_INSERTS
const FRAME = 1 / 30;
const EPS = 1e-6;
const STILLS = 8; // of a clip in its strip
const r1 = (x) => Math.round(x * 10) / 10;
const down1 = (x) => Math.floor(x * 10 + EPS) / 10;
const numbers = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

export const isOver = (ins) => ins?.look === 'file';
export const secondsText = (s) => fmt(OVER.seconds, { s: r1(s) });
/** A moment of a clip: 0:12, or 0:12.4 between two seconds. */
export const momentText = (t) => `${clockText(r1(t) + EPS)}${r1(t) % 1 ? `.${Math.round((r1(t) % 1) * 10)}` : ''}`;

/**
 * The words a file would stand on when he chose from one word to another: { fromWord, toWord }, a word of the video at each
 * end, or { error }. `own`: the insert that would move there (its own words are free for it).
 */
export function wordsFor(doc, range, own = null) {
  const [a, b] = [Math.min(range.from, range.to), Math.max(range.from, range.to)];
  const kept = numbers(a, b).filter((i) => doc.words[i]?.kept);
  if (!kept.length) return { error: OVER.noWords };
  const [fromWord, toWord] = [kept[0], kept.at(-1)];
  if (numbers(fromWord, toWord).some((i) => doc.lines[doc.words[i].line]?.kind !== 'kept')) return { error: OVER.notInOneGo };
  const seconds = doc.words[toWord].end - doc.words[fromWord].start;
  if (seconds < MIN - EPS) return { error: fmt(OVER.tooShort, { s: r1(seconds) }) };
  if (seconds > MAX + EPS) return { error: fmt(OVER.tooLong, { s: r1(seconds) }) };
  const others = doc.inserts.filter((x) => x.fromWord !== own?.fromWord);
  if (others.some((x) => x.fromWord <= toWord && x.toWord >= fromWord)) return { error: OVER.wordsTaken };
  return others.length < MOST ? { fromWord, toWord } : { error: OVER.many };
}

/** The same for a whole sentence of the text: its words, as far as a file can stand. */
export function wordsOfLine(doc, k, own = null) {
  const kept = (doc.lines[k]?.words ?? []).filter((i) => doc.words[i].kept);
  if (!kept.length) return { error: OVER.noWords };
  const start = doc.words[kept[0]].start;
  return wordsFor(doc, { from: kept[0], to: kept.findLast((i) => doc.words[i].end - start <= MAX + EPS) ?? kept[0] }, own);
}

/** The words as they are quoted: a long run by its first five and its last three. */
export function quoteOf(doc, { fromWord, toWord }) {
  const said = wordsText(doc, fromWord, toWord).split(' ');
  return said.length > 9 ? `${said.slice(0, 5).join(' ')} … ${said.slice(-3).join(' ')}` : said.join(' ');
}

/** How long these words are in the video, after cuts and speed (about). */
export function secondsOn(doc, clock, words) {
  const span = insertSpan(doc, clock, words);
  return span ? span.to - span.from : 0;
}

/**
 * Which part of a clip of `seconds` plays over words of `need` seconds from its second `start`: null while its length is not
 * known, else { start, latest (the last second at which it can start and still fill them), short (it does not last as long),
 * rest (seconds its last picture stays), frame: { x, w } (the part, as shares of the clip) }.
 */
export function partOf({ seconds, need, start = 0 }) {
  if (!(seconds > 0)) return null;
  const left = start + need - seconds;
  return {
    start,
    latest: Math.max(0, down1(seconds - need)),
    short: seconds < need - FRAME,
    rest: left > FRAME ? left : 0,
    frame: { x: start / seconds, w: Math.min(1 - start / seconds, need / seconds) },
  };
}

/** A start he asks for, to a tenth of a second and inside the clip. */
export const startIn = (part, t) => r1(Math.min(part.latest, Math.max(0, t)));

/** The last word up to which a clip with `have` seconds left covers the words from `fromWord` on; null when that would be too few of them. */
export function fewerWords(doc, clock, { fromWord, toWord }, have) {
  const last = numbers(fromWord, toWord - 1).findLast((i) => doc.words[i].kept && secondsOn(doc, clock, { fromWord, toWord: i }) <= have + FRAME);
  return last !== undefined && doc.words[last].end - doc.words[fromWord].start >= MIN - EPS ? last : null;
}

export const setCommand = (doc, { fromWord, toWord }, file) => ({ type: 'insert.set', takeId: doc.takeId, fromWord, toWord, look: 'file', file });
export const offCommand = (ins) => ({ type: 'insert.clear', takeId: ins.takeId, fromWord: ins.fromWord });
/** A file on words, in place of the insert that was there (`before`: this file on other words, another file, or an old card). One step: one Undo brings all back. */
export const putCommands = (doc, before, words, file) => [...(!before || words.fromWord === before.fromWord ? [] : [offCommand(before)]), setCommand(doc, words, file)];

/** An address of this app's own files, or null. */
export const ownPicture = (url) => ownPath(url, ['/files/', '/api/files/', '/api/takes/']);
/** The picture of a file: a still of a clip at `t` (a little way in when not said), a picture as it is; null when there is none to show. */
export function pictureOf(item, t = null) {
  if (!item?.url) return null;
  return ownPicture(item.moving ? `/api/files/${encodeURIComponent(item.id)}/still?t=${r1(t ?? (item.seconds ? Math.min(1, item.seconds / 2) : 0))}` : item.url);
}
/** The stills of a clip's strip: the middle of each of eight equal parts. */
export const stripOf = (item, seconds) => numbers(0, STILLS - 1).map((k) => pictureOf(item, down1(((k + 0.5) * seconds) / STILLS)));

/** What kind of file it is, for a reader that does not see it. */
export const kindText = (item) => (!item.moving ? OVER.picture : item.seconds ? fmt(OVER.clip, { s: r1(item.seconds) }) : OVER.clipNoLength);
// A shot he saved for a line of his script has the line's own number as its file name (src/looks/shot-promote.js).
const SHOT_NAME = /^shot-[\w-]+\.mp4$/;
export const nameText = (item) => (item?.kind === 'ai_video' && SHOT_NAME.test(item.name) ? OVER.shot : item?.name || OVER.noName);

/** What the text and the timeline show of the files on them: { [first word]: { name, picture } }. */
export const marksOf = (doc, known) => Object.fromEntries(doc.inserts.filter(isOver).map((ins) => {
  const item = known.get(ins.file.assetId);
  return [ins.fromWord, { name: item ? nameText(item) : '', picture: pictureOf(item, ins.file.start) }];
}));
