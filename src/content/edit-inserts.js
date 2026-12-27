// Pure: inserts over a run of his words (P1C `insert.set` / `insert.clear`), kept in editSettings.inserts sorted by start.
// `author` is made by the server (one command = 'owner', a batch = its `by`); the client can never claim it. The AI may
// never choose the Paper drawing look. Every function returns a new package; no input is changed.
import { INSERT_LOOKS } from './package-schema.js';
import { cleanWhy } from './edit-history.js';
import { invalid, notFound } from '../core/errors.js';
import { STALE_WORDS, fitsWords, insertNumber, insideLine, isCutIn, keptLinesOf, measuredWords, sentenceHasInsert, wordCutsOf } from './edit-words.js';
import { cleanCardText } from './clean-text.js';

export { INSERT_LOOKS };
export const MAX_INSERTS = 20;
export const INSERT_SECONDS = Object.freeze({ min: 0.8, max: 20 });
const EPS = 1e-6;
export const CHOOSE_FILE = 'Choose a clip or a picture from your files.';

const sameInsert = (a, b) => a.takeId === b.takeId && a.fromWord === b.fromWord;

/** The inserts that put one of his files over his words, and those files once each. */
export const fileInserts = (pkg) => (pkg?.editSettings?.inserts ?? []).filter((i) => i.look === 'file');
export const overAssetIds = (pkg) => [...new Set(fileInserts(pkg).map((i) => i.file.assetId))];
/** The kinds of his files that can stand over his words: a clip plays, a picture stands. */
export const OVER_KINDS = Object.freeze({
  clip: Object.freeze(['screen_recording', 'ai_video', 'stock_video']),
  picture: Object.freeze(['screenshot', 'image', 'generated_image', 'page_still']),
});
export const isMoving = (kind) => OVER_KINDS.clip.includes(kind);

const seconds = (s) => String(Math.round(s * 10) / 10);
/** His file on an insert: only he chooses it, and only a file the server looked at (`seen` = { id, moving, seconds }, over-words.js) is taken. */
function checkFile(file, seen, author) {
  if (author !== 'owner') throw invalid('Only you can put a clip or a picture over your words.');
  if (seen?.id !== file.assetId) throw invalid(CHOOSE_FILE);
  if (file.start === 0) return;
  if (!seen.moving) throw invalid('A picture has no part to choose. It stands over the words as it is.');
  if (!(seen.seconds > 0)) throw invalid('The length of this clip could not be measured, so it can only play from its start.');
  if (file.start >= seen.seconds - EPS) throw invalid(`This clip is ${seconds(seen.seconds)} s long. Choose a part inside it.`);
}

/** A new package with the insert set; one with the same take and fromWord is replaced. context: { takeWords, author, overFile }. */
export function setInsert(pkg, command, { takeWords, author = 'owner', overFile = null } = {}) {
  if (command.look === 'file') checkFile(command.file, overFile, author);
  if (author === 'ai' && command.look === 'paper') throw invalid('The AI cannot choose the Paper drawing look. Choose it yourself if you want it.');
  if (!pkg.takePlan) throw invalid('Choose the takes first before adding an insert');
  const words = measuredWords(takeWords, command.fromWord, command.toWord);
  const lines = keptLinesOf(pkg.takePlan, command.takeId);
  if (!words.every((w) => lines.some((l) => insideLine(w, l)))) throw invalid('An insert must sit on words inside kept sentences');
  const from = words[0].start;
  const to = words.at(-1).end;
  if (to - from < INSERT_SECONDS.min - EPS || to - from > INSERT_SECONDS.max + EPS) throw invalid(`An insert lasts ${INSERT_SECONDS.min} to ${INSERT_SECONDS.max} seconds`);
  const cuts = wordCutsOf(pkg.takePlan, command.takeId);
  const current = pkg.editSettings?.inserts ?? [];
  const stale = [...cuts.map((r) => [r.firstWord, r.lastWord, r.from, r.to]), ...current.filter((i) => i.takeId === command.takeId).map((i) => [i.fromWord, i.toWord, i.from, i.to])];
  if (stale.some(([a, b, f, t]) => !fitsWords(takeWords, a, b, f, t))) throw invalid(STALE_WORDS);
  const isCut = isCutIn(cuts);
  if (words.every((_, k) => isCut(command.fromWord + k))) throw invalid('An insert needs at least one word you kept');
  if (author === 'ai' && current.some((i) => sameInsert(i, command) && i.by === 'owner')) throw invalid('This insert was made by you, so the AI cannot replace it.');
  const text = command.text === undefined ? null : cleanCardText(command.text);
  if (command.text !== undefined && !text) throw invalid('The insert text is empty after removing tags and hidden characters. Write some words.');
  const others = current.filter((i) => !sameInsert(i, command));
  if (others.some((i) => i.takeId === command.takeId && i.fromWord <= command.toWord && i.toWord >= command.fromWord)) throw invalid('This insert overlaps another insert. Clear that one first.');
  if (others.length >= MAX_INSERTS) throw invalid(`A video holds at most ${MAX_INSERTS} inserts`);
  const why = author === 'ai' ? cleanWhy(command.why) : null;
  const insert = {
    takeId: command.takeId, fromWord: command.fromWord, toWord: command.toWord, from, to, look: command.look, by: author,
    ...(why ? { why } : {}), ...(text ? { text } : {}), ...(command.file ? { file: command.file } : {}),
  };
  const inserts = [...others, insert].sort((a, b) => a.from - b.from || a.takeId.localeCompare(b.takeId));
  return { ...pkg, editSettings: { ...pkg.editSettings, inserts } };
}

/** Refuses leaving out a kept sentence that has an insert on it (the insert would lose its words); anything else passes. */
export function assertNoInsertOnLine(pkg, lineId) {
  const line = pkg.takePlan?.lines?.find((l) => l.id === lineId);
  if (line?.status !== 'kept') return;
  const inserts = pkg.editSettings?.inserts ?? [];
  const found = inserts.find((i) => i.takeId === line.takeId && insideLine({ start: i.from, end: i.to }, line));
  if (found) throw invalid(sentenceHasInsert(insertNumber(inserts, found)));
}

/** A new package without the insert of this take that starts at fromWord; an empty list is deleted. The AI never clears his. */
export function clearInsert(pkg, command, { author = 'owner' } = {}) {
  const current = pkg.editSettings?.inserts ?? [];
  const found = current.find((i) => sameInsert(i, command));
  if (!found) throw notFound('Insert');
  if (author === 'ai' && found.by === 'owner') throw invalid('This insert was made by you, so the AI cannot remove it.');
  const inserts = current.filter((i) => !sameInsert(i, command));
  const { inserts: _old, ...settings } = pkg.editSettings;
  const editSettings = inserts.length ? { ...settings, inserts } : settings;
  if (Object.keys(editSettings).length) return { ...pkg, editSettings };
  const { editSettings: _empty, ...rest } = pkg;
  return rest;
}
