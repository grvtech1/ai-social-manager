// Whether the words of his own recording may go to an AI outside this laptop. The one door of the AI calls (src/ai/llm.js) asks here before
// each request it sends, so a route that forgets to ask is stopped too, and so is a second try after he took his yes back. Who he was told reads
// them is kept with each take (asset.meta_json.toldReader, words-reader.js), with the number of that answer (toldRev): only 'google' is a yes,
// and only for Google's free AI. Nothing kept is not a yes. Reads the tables itself: llm.js uses it, and the content modules use llm.js.
import { AppError, conflict } from '../core/errors.js';
import { parseJson, sha256 } from '../core/util.js';
import { applyTranscriptAligned } from '../cloud/align-hindi.js';
import { savedTranscript } from '../media/transcript.js';
import { CHANGE_IN_EDIT, RECORDING_PROVIDER } from './recording-origin.js';
import { isMarked, keptScript, narrationOf, sureSpeech } from './said-words.js';
import { isWeak } from './takes-heard.js';

const TAKE = 'take_video'; // TAKE_KIND of takes-job.js
// What was heard in his takes goes with these tasks, also for a video that began with a script. Every other task sends the script alone,
// which holds his spoken words only when the video began with his recording.
const HEARD_TASKS = Object.freeze(['first_edit', 'take_review', 'edit_propose']);
// The suggestions read the captions too: those of a clip or a voice file of his are what was heard in it.
const HEARD_KINDS = Object.freeze([TAKE, 'presenter_video', 'audio_narration']);

export const NOT_TOLD = 'The AI did not get the words of your recording: the app had not told you that they would go there.';

/** { exact }: the words of a take on their exact times (transcriptAligned), [] when those times are not of these words; {} without such times. */
export const exactWords = (words, aligned) => (aligned ? { exact: aligned.length === words.length ? applyTranscriptAligned(words, aligned) : [] } : {});

/**
 * isOut(i): is this word of a take in a part he marked "do not use", on the heard times or on the exact ones? With parts marked and exact times
 * that are not of these words, every word may be meant.
 */
export function markedWords(meta) {
  const words = meta.transcript?.words ?? [];
  const { exact = words } = exactWords(words, meta.transcriptAligned);
  if (exact.length !== words.length) return () => meta.exclude?.length > 0;
  return (i) => isMarked(words[i], meta.exclude) || isMarked(exact[i], meta.exclude);
}

/** Has this take words that may be sent at all? Not one without words, nor one whose every word is in a part he marked "do not use". */
function hasWords(meta) {
  const isOut = markedWords(meta);
  return (meta.transcript?.words ?? []).some((_w, i) => !isOut(i));
}

const rowsOf = (db, contentId, kinds) => db.all(`SELECT id, kind, meta_json FROM assets WHERE content_id = ? AND kind IN (${kinds.map(() => '?').join(', ')}) ORDER BY id`, contentId, ...kinds)
  .map((row) => ({ ...row, meta: parseJson(row.meta_json, {}) }))
  .filter((f) => f.kind !== TAKE || hasWords(f.meta));
const asFile = ({ id, meta }) => ({ id, reader: meta.toldReader, rev: meta.toldRev ?? 0 });

/** The files with words of his that a question may hold: [{ id, reader, rev }]. A take he left out whole is none: it needs no yes, and holds none back. */
const filesOf = (db, contentId, kinds) => rowsOf(db, contentId, kinds).map(asFile);
/** The takes a first edit is made of: with words good enough to cut on (heardTakes, recording-start.js). */
const firstEditFiles = (db, contentId) => rowsOf(db, contentId, [TAKE]).filter((row) => !isWeak(row)).map(asFile);
const filesFor = (db, contentId, task) => (task === 'first_edit' ? firstEditFiles(db, contentId) : filesOf(db, contentId, task === 'edit_propose' ? HEARD_KINDS : [TAKE]));

/** A yes: kept with the file, or said by the press this call comes from about this file, with no answer of his about it since then. */
const allTold = (files, toldNow) => files.length > 0 && files.every((f) => f.reader === 'google' || toldNow.some((t) => t.id === f.id && t.rev === f.rev));

/** The files whose heard words the suggestions may hold, each with the number of his last answer about it: what one press on that page speaks of. */
export const heardFiles = (db, contentId) => filesOf(db, contentId, HEARD_KINDS).map(({ id, rev }) => ({ id, rev }));

/** The takes the first edit speaks of: every one whose words it reads. */
export const takesWithWords = (db, contentId) => firstEditFiles(db, contentId).map((f) => f.id);
/** Who he was told reads the words of each of them. */
export const readersTold = (db, contentId) => firstEditFiles(db, contentId).map((f) => f.reader);

/** Do these two lists name the same files, each of them once? */
export const sameFiles = (a, b) => new Set(a).size === a.length && a.length === b.length && a.every((id) => b.includes(id));
/** And with the same answer of his about each: [{ id, rev }]. */
export const sameAnswers = (a, b) => sameFiles(a.map((f) => f.id), b.map((f) => f.id)) && a.every((f) => b.find((x) => x.id === f.id).rev === f.rev);

/** True when he was told about every take of a first edit that Google's free AI reads its words. */
export const mayGoToGoogle = (db, contentId) => allTold(firstEditFiles(db, contentId), []);

/** Whether any version of the video was made from his recording: a version made since then in another way still holds what he said. */
export const holdsHisWords = (db, contentId) => Boolean(contentId) && Boolean(db.get("SELECT 1 AS yes FROM content_versions WHERE content_id = ? AND json_extract(package_json, '$.generation.provider') = ? LIMIT 1", contentId, RECORDING_PROVIDER));

/** An AI voice, or an AI's rewrite, of what he said himself: refused, whichever version is open. */
export function assertNotHisWords(db, contentId) {
  if (holdsHisWords(db, contentId)) throw conflict(CHANGE_IN_EDIT);
}

export const notTold = () => new AppError('words_not_told', NOT_TOLD, { status: 409, hint: 'Press "Ask for changes" in Edit, or "Write the words again" on each take in Your takes: both say who reads the words.' });

/** Who reads his words in the Edit screen with these settings: 'here' (the AI on this PC) or 'google'. */
export const readerNow = (settings) => (settings.aiEdit?.ai === 'local' ? 'here' : 'google');

/** What decides who may get his words in these settings. A change of it while a job waits or an AI is asked ends the question. */
const policyOf = (settings) => JSON.stringify([settings.aiEdit?.ai ?? null, settings.ai?.provider === 'local', settings.ai?.gemini?.freeTier !== false]);
export const policyMark = (settings) => sha256(policyOf(settings));
export function assertSamePolicy(before, now) {
  if (policyOf(before) !== policyOf(now)) throw readerChanged();
}

export const readerChanged = () => new AppError('reader_changed', 'Who reads your words has changed since you asked', { status: 409, hint: 'Nothing was sent. See who reads them now, then ask again.' });

/** His press said that the words stay on this PC, or that Google reads them: with the other setting it is another question. `reader`: what it said. */
export function assertSameReader(settings, reader) {
  if (reader && reader !== readerNow(settings)) throw readerChanged();
}

/**
 * The settings an AI call of a video is made with: as given when it holds none of his spoken words or stays on this PC, Google's free AI
 * alone when he was told about it, else a refusal. `toldNow`: the files that the press this call comes from spoke of ([{ id, rev }]).
 */
export function settingsForHisWords({ db, settings, task, contentId, toldNow = [] }) {
  if (!contentId || settings.ai.provider === 'local') return settings;
  const files = filesFor(db, contentId, task);
  if (!(HEARD_TASKS.includes(task) && files.length) && !holdsHisWords(db, contentId)) return settings;
  if (readerNow(settings) === 'here') throw new AppError('words_stay_here', 'Your words stay on this PC: that is what Settings says. Nothing was sent.', { status: 409, hint: 'Choose the free AI in Settings if Google may read them.' });
  if (!allTold(files, toldNow)) throw notTold();
  return { ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true, fallbackOnly: ['gemini'] } };
}

/**
 * What a press is about: the edit, who reads the words, the files with words and the number of his answer about each, and a mark of the heard words
 * with the parts he marked "do not use". A job keeps it from the press on; nothing is sent for anything else.
 */
export const askedNow = (db, settings, contentId) => ({ versionId: versionIdOf(db, contentId), reader: readerNow(settings), files: heardFiles(db, contentId), takes: takesMark(db, contentId) });

const versionIdOf = (db, contentId) => db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', contentId)?.id ?? null;
/** One mark for the takes as they are: the words, their exact times and the parts he marked, also those of a take without words yet. */
const takesMark = (db, contentId) => sha256(JSON.stringify(takeRows(db, contentId)
  .map(({ id, words, aligned, marked }) => [id, words ?? null, aligned ?? null, marked ?? []]).filter(([, words, , marked]) => words || marked.length)));

/**
 * A question about his recording is asked about the edit he pressed it for (`versionId`), never about a newer one. One that does not name its
 * edit (it waited since an older app) is not asked. A video with none of his words goes on as before.
 */
export function assertSameWords(db, contentId, versionId) {
  if (!holdsHisWords(db, contentId)) return;
  if (!versionId) throw conflict('The app does not know which edit this was about. Ask again.');
  if (versionIdOf(db, contentId) !== versionId) throw conflict('Your edit changed while this waited. Ask again.');
}

const editChanged = () => conflict('Your edit changed while this waited. Ask again.');
const filesChanged = () => conflict('Your files, or your answer about who reads them, changed while this waited. Ask again.');
const takesChanged = () => conflict('Your takes changed while this waited. Ask again.');

/** Does this question hold words of his? `heard`: what was heard in his takes is in it, also in a video that began with a script. */
export const asksOfHisWords = (db, contentId, heard = false) => holdsHisWords(db, contentId) || (heard && heardFiles(db, contentId).length > 0);

/**
 * A check for the time an AI is asked, before each request: is everything as it was at his press (`asked`: askedNow of that moment)? `settings`: what
 * the job reads; settingsNow(): what they are now. A video with none of his words goes on as before.
 */
export function askedCheck({ db, contentId, asked, settings, settingsNow = () => settings, heard = false }) {
  return () => {
    if (!asksOfHisWords(db, contentId, heard)) return;
    if (!asked) throw conflict('The app does not know what this was about. Ask again.');
    const now = askedNow(db, settingsNow(), contentId);
    assertSamePolicy(settings, settingsNow());
    assertSameReader(settingsNow(), asked.reader);
    if (now.versionId !== asked.versionId) throw editChanged();
    if (!sameAnswers(asked.files, now.files)) throw filesChanged();
    if (now.takes !== asked.takes) throw takesChanged();
  };
}

/**
 * What a page about his takes shows, for a press that may keep an answer of his: the same, and one mark of his answer about every take, also about one
 * that is not heard yet (`files` names only those with words that may be sent). `shown`: who the page says reads the words ('google', 'here' or 'none':
 * words-reader.js readerOf), which is not always what the settings say (`reader`): without a key it is nobody. assertYes holds a yes to it.
 */
export const takesPage = (db, settings, contentId, shown) => ({ ...askedNow(db, settings, contentId), told: toldMark(db, contentId), ...(shown ? { shown } : {}) });
const toldMark = (db, contentId) => sha256(JSON.stringify(db.all('SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = ? ORDER BY id', contentId, TAKE)
  .map((row) => [row.id, parseJson(row.meta_json, {}).toldRev ?? 0])));

/**
 * Is what his page showed (`seen`: { versionId, reader, files, takes }, with draftRev where a draft is read and told where answers are kept) what is there now
 * (`now`: askedNow, with the same)? A page that does not say it is refused.
 */
export function assertSeen(now, seen) {
  if (!seen) throw conflict('This page does not say which edit it shows. Nothing was sent.', 'Open this video again, then ask once more.');
  if (seen.reader !== now.reader) throw readerChanged();
  if (seen.versionId !== now.versionId || seen.draftRev !== now.draftRev || seen.takes !== now.takes || seen.told !== now.told || !sameAnswers(seen.files, now.files)) throw conflict('This video changed since the page was opened. Nothing was sent.', 'Look at it as it is now, then ask once more.');
}

const takeRows = (db, contentId) => db.all('SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = ? ORDER BY id', contentId, TAKE).map((row) => {
  const { transcriptAligned: aligned, exclude: marked } = parseJson(row.meta_json, {});
  return { id: row.id, words: savedTranscript(row)?.words, aligned, marked };
});

/** The takes as keptSpeech reads them; the aligned times are there because a trim may have read them (trimTakeWords, edit-drafts.js). */
const savedTakes = (db, contentId) => Object.fromEntries(takeRows(db, contentId).flatMap(({ id, words, aligned, marked }) => (words
  ? [[id, { words, marked, ...exactWords(words, aligned), ...(aligned ? { trimWords: applyTranscriptAligned(words, aligned) } : {}) }]] : [])));

/**
 * Did he leave nothing out of this video and its takes so far, also of a take that the edit no longer uses? Only then may an AI compare the takes
 * as they were heard (takes-job.js). What a review of the AI itself dropped (points[].drop) is no choice of his.
 */
export function nothingLeftOut(db, contentId, { takePlan: plan }) {
  const some = (list) => (list ?? []).some((x) => x.ranges.length > 0);
  return !some(plan?.wordCuts) && !some(plan?.takeExcludes) && !(plan?.lines ?? []).some((l) => l.status === 'dropped')
    && Object.values(savedTakes(db, contentId)).every((t) => !t.marked?.length);
}

/**
 * A check for the time an AI is asked: throws once the heard words of his takes, or the parts he marked "do not use", are not what they are now.
 * The question was made of those.
 */
export function sameTakesCheck(db, contentId) {
  const now = () => JSON.stringify(savedTakes(db, contentId));
  const before = now();
  return () => { if (now() !== before) throw conflict('Your takes changed while this waited. Ask again.'); };
}

/**
 * The package of a video with only what it still says in each point: the script keeps the sentences he left out, and those are nobody's
 * business. A copy for a question to an AI or for another film, never saved. For a video from a script the text stays the script's own: a
 * sentence he left out, or took words out of, is gone from it. A video without takes comes back as it is.
 */
export function saidPackage(db, contentId, pkg) {
  const spoken = holdsHisWords(db, contentId);
  if (!pkg || (!spoken && !pkg.takePlan?.lines?.length)) return pkg;
  const lines = sureSpeech(pkg, savedTakes(db, contentId), { spoken })?.lines;
  if (!lines) return pkg; // a recording still without its first edit
  if (spoken) return { ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: narrationOf(lines, s.id) })) };
  const { narration } = keptScript(pkg, lines);
  return { ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: narration(s) })) };
}

/** isGone(text) of keptScript for a video from a script: what he left out of it is not looked for either when it is written on the screen. */
export function goneFrom(db, contentId, pkg) {
  const lines = holdsHisWords(db, contentId) || !pkg.takePlan?.lines?.length ? null : sureSpeech(pkg, savedTakes(db, contentId), { spoken: false })?.lines;
  return lines ? keptScript(pkg, lines).isGone : () => false;
}
