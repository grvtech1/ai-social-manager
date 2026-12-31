// A recording-first video (P1C): he records before any script. createRecording makes the video with a placeholder
// version (recording-package.js) for his upload to land in; after the transcription startRecordingEdit makes his own
// sentences the lines of a new version and says "Your edit is ready". Nothing is planned, joined or rendered here:
// that waits for his edit (Next: Check applies it). With the setting aiEdit.firstEdit = 'all', and for a recording made
// from files he filmed (its package says firstEdit 'all'), the lines are the first edit of every take
// (src/edit/first-edit.js), and the free AI is asked what each sentence means before them.
import { addVersion, createContentItem, currentVersion, getItem } from './store.js';
import { withCaptionLook } from '../../public/v5/features/edit/capfx/new-video.js';
import { LOCKED, editablePackage } from './presenter-actions.js';
import { finishedReelOf } from './finished-reel.js';
import { isBeingMade } from './making.js';
import { takesOf } from './takes-job.js';
import { isHeard, isLeftOut } from './takes-heard.js';
import { markedWords, sameTakesCheck } from './his-words.js';
import { fromAll, hasDraftSteps, isAppsEdit, RECORDING_NOTE } from './apps-edit.js';
import { trimTakeWords } from './edit-drafts.js';
import { BY_MODEL, BY_RULES, isFirstEdit, isRecordingOrigin, packageFromRecording, placeholderPackage, waitsForFirstEdit } from './recording-package.js';
import { fitting, makeFirstEdit, newTelling } from './first-edit-make.js';
import { askMeaning } from '../edit/ask-meaning.js';
import { needsShort, secondsNow, shortRate } from '../edit/short-version.js';
import { getSettings } from '../core/settings.js';
import { spellTakes } from './heard-spelling.js';
import { mergeRetakes, sentencesFromWords } from '../edit/transcript-sentences.js';
import { conflict, invalid } from '../core/errors.js';
import { seriesWithoutLength } from '../../public/js/series-promise.js';
import { canonicalJson, nowIso, truncate } from '../core/util.js';
import { Worker } from 'node:worker_threads';

export { fromAll, RECORDING_NOTE } from './apps-edit.js';
export const EDIT_READY = 'Your edit is ready';
export const EDIT_EXISTS = 'Your edit already exists, so your lines were not made again.';
const DEFAULT_SERIES = 'ai-in-30';
const NO_WORDS = 'Your recording has no words yet: transcribe it first';

/** A new recording-first video: { contentId, versionId }. `firstEdit` 'all': made from files he filmed, so edited from all of them. */
export function createRecording(db, settings, { title = null, language = 'hinglish', firstEdit = null } = {}) {
  const name = String(title ?? '').trim() || `My recording, ${nowIso().slice(0, 10)}`;
  const pkg = withCaptionLook(placeholderPackage({ title: name, language, settings, firstEdit }), settings, { isNew: true });
  return db.tx(() => {
    const item = createContentItem(db, { title: pkg.topic.title, series: (seriesWithoutLength(settings.series) ?? settings.series?.[0])?.id ?? DEFAULT_SERIES, pillar: pkg.topic.pillar, language, platforms: settings.publishing?.platforms });
    const version = addVersion(db, item.id, pkg, { createdBy: 'owner', note: 'A new video from your recording', actor: 'owner' });
    db.audit('owner', 'recording.create', item.id, { versionId: version.id });
    return { contentId: item.id, versionId: version.id };
  });
}

/**
 * Takes back a recording whose first file could not be saved, so that no empty video stays. Only one with no file and nothing but the
 * placeholder it was made with: a video with a take, an edit or a script is never removed here.
 */
export function dropEmptyRecording(db, contentId) {
  db.tx(() => {
    const only = db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId).n === 1;
    const files = db.get('SELECT 1 FROM assets WHERE content_id = ? LIMIT 1', contentId);
    const pkg = currentVersion(db, contentId)?.package;
    if (!only || files || pkg.takePlan || !isRecordingOrigin(pkg)) throw conflict('This video has more in it than an empty recording, so it stays.');
    for (const table of ['state_transitions', 'content_versions']) db.run(`DELETE FROM ${table} WHERE content_id = ?`, contentId);
    db.run('DELETE FROM content_items WHERE id = ?', contentId);
    db.audit('owner', 'recording.drop_empty', contentId, {});
  });
}

/** Whether a video exists and its current version was made from his recording. */
export function isRecordingItem(db, contentId) {
  const row = db.get('SELECT current_version_id FROM content_items WHERE id = ?', contentId);
  if (!row?.current_version_id) return false;
  return isRecordingOrigin(currentVersion(db, contentId)?.package);
}

/** The words, where each line was said and what was decided or asked: two packages with the same hold the same edit. */
const linesKey = (pkg) => canonicalJson({
  narration: pkg.scenes.map((s) => s.narration), choices: pkg.takePlan?.lineChoices ?? null,
  decisions: (pkg.takePlan?.lines ?? []).map((l) => l.decision ?? null), marks: pkg.takePlan?.marks ?? null, short: pkg.takePlan?.short ?? null,
});

/** The takes with words good enough to cut on, oldest first. */
export const heardTakes = (db, contentId) => takesOf(db, contentId).filter(isHeard);

/** Every take with heard words that he did not leave out, oldest first, each word on the trim's clock: what the first edit reads. */
const allTakes = (db, contentId) => heardTakes(db, contentId).filter((t) => !isLeftOut(t)).map((t) => ({ id: t.id, words: trimTakeWords(db, t) })).filter((t) => t.words.length);

/**
 * Whether the lines may be made (again): over the placeholder (also when its own lines were looked for in his takes), or over the
 * lines version itself. With the first edit of every take a step in his editor draft counts as his work too. Not while its video is
 * being made: that is the edit he sent with "Next: Check", and lines made anew would take its place without his face and his voice.
 */
function mayMake(db, contentId, pkg, version, all) {
  if (!pkg.takePlan) return true;
  if (waitsForFirstEdit(pkg)) return !hasDraftSteps(db, contentId);
  if (isBeingMade(db, contentId, version)) return false;
  return isAppsEdit(db, contentId, version, all);
}

/** The lines from the newest take's words as they are. */
function fromNewestTake(db, contentId, pkg) {
  const newest = heardTakes(db, contentId).at(-1);
  if (!newest) throw invalid(NO_WORDS);
  const words = trimTakeWords(db, newest);
  const sentences = mergeRetakes(sentencesFromWords(words), words);
  if (!sentences.length) throw invalid(NO_WORDS);
  return packageFromRecording(pkg, { takeId: newest.id, words, sentences });
}

/** A heavy step of the first edit (first-edit-make.js) on a thread of its own; null when it failed there. */
const offThread = (step, input) => new Promise((resolve) => {
  const worker = new Worker(new URL('./first-edit.worker.js', import.meta.url), { workerData: { step, input } });
  worker.once('message', resolve);
  worker.once('error', () => resolve(null));
  worker.once('exit', () => resolve(null));
});

/**
 * What startRecordingEdit will need of the first edit, made ahead on a thread of its own so the app answers meanwhile
 * (seconds for a very long talk): { step, of, result }, or null. It is used only if nothing changed in between.
 * Never throws: startRecordingEdit then does the work and reports the error where the job expects it.
 */
export async function firstEditAhead({ db, contentId, answer = null, all = null }) {
  try {
    if (!(all ?? fromAll(db, contentId)) || !isRecordingItem(db, contentId)) return null;
    const pkg = editablePackage(db, contentId, { asStored: true });
    const takes = allTakes(db, contentId);
    if (!takes.length) return null;
    const step = mayMake(db, contentId, pkg, currentVersion(db, contentId), true) ? 'makeFirstEdit' : 'newTelling';
    const input = { pkg, takes, answer, rate: shortRate(getSettings(db)) };
    const done = await offThread(step, input);
    return done && { step, of: canonicalJson(input), result: done.result };
  } catch {
    return null;
  }
}

/** The step's result: the one made ahead from the same words and versions, else made here. */
function stepNow(ahead, step, input) {
  return ahead?.step === step && ahead.of === canonicalJson(input) ? ahead.result : { makeFirstEdit, newTelling }[step](input);
}

/** The package whose lines will be made from every take now, or null when the edit would not use what an AI says. */
function packageToMake(db, settings, contentId, all) {
  if (!(all ?? fromAll(db, contentId, settings)) || !isRecordingItem(db, contentId)) return null;
  const pkg = editablePackage(db, contentId, { asStored: true });
  return mayMake(db, contentId, pkg, currentVersion(db, contentId), true) ? pkg : null;
}

/** The free AI reads the words that were just heard for wrong spelling, before anything is made of them (heard-spelling.js). Never throws. */
export async function spellRecording({ db, secrets, settings, contentId, jobId = null, check = null, wrote = () => {}, log = () => {}, spell = spellTakes }) {
  try {
    const pkg = packageToMake(db, settings, contentId, null);
    if (pkg) await spell({ db, secrets, settings, contentId, pkg, takes: heardTakes(db, contentId), jobId, check, wrote, log });
  } catch (err) {
    log(`the spelling was not read: ${truncate(String(err?.message ?? err), 200)}`, null, 'warn');
  }
}

/** The sentences as the free AI may read them: without the words in a part he marked "do not use". Each keeps its place, also with nothing left. */
function withoutMarked(db, contentId, takes, lines) {
  const wordsOf = Object.fromEntries(takes.map((t) => [t.id, t.words]));
  const marks = Object.fromEntries(heardTakes(db, contentId).map((t) => [t.id, markedWords(t.meta)]));
  return lines.map((l) => {
    const words = wordsOf[l.takeId].slice(l.firstWord, l.lastWord + 1);
    const left = words.filter((_w, i) => !marks[l.takeId](l.firstWord + i));
    return left.length === words.length ? l : { ...l, text: left.map((w) => w.text).join(' ') };
  });
}

/**
 * What the free AI says each sentence of his takes means, asked before startRecordingEdit; null when the edit would not
 * use it (the setting, a version of his own) or no answer came. `check`: asked with it before each request. Never throws: the edit is then made by rules alone.
 */
export async function meaningForRecording({ db, secrets, settings, contentId, jobId = null, check = null, log = () => {}, ask = askMeaning, all = null, again = false }) {
  try {
    const pkg = packageToMake(db, settings, contentId, all);
    if (!pkg) return null;
    const sameTakes = sameTakesCheck(db, contentId); // from before the fitting: that takes a while, and the lines are of these words
    const takes = allTakes(db, contentId);
    const fit = takes.length ? (await offThread('fitting', { pkg, takes }))?.result : null;
    if (!fit) return null;
    sameTakes();
    const lines = withoutMarked(db, contentId, takes, fit.edit.lines);
    if (!lines.some((l) => l.text)) return null;
    return await ask({ db, secrets, settings, contentId, jobId, lines, check: () => { check?.(); sameTakes(); }, groups: fit.edit.groups, again, anew: again && pkg.takePlan?.by === BY_MODEL, log });
  } catch (err) {
    log(`the free AI was not asked: ${truncate(String(err?.message ?? err), 200)}`, null, 'warn');
    return null;
  }
}

/** Whether the edit there was made with an answer of the free AI: without a new one it is not made again by rules. */
export const keepsItsAnswer = (db, contentId) => currentVersion(db, contentId).package.takePlan?.by === BY_MODEL;

/** Was the edit there made after the words of these takes were found? One made before does not have them. */
export function editKnows(db, contentId, takeIds) {
  const { created_at: made } = currentVersion(db, contentId);
  return takesOf(db, contentId).every((t) => !takeIds?.includes(t.id) || !t.meta.heardAt || t.meta.heardAt <= made);
}

/** The first edit of every take; `answer`: what the free AI said (meaningForRecording), or null. */
function fromAllTakes(db, contentId, pkg, { answer, ahead }) {
  const takes = allTakes(db, contentId);
  if (!takes.length) throw invalid(NO_WORDS);
  return stepNow(ahead, 'makeFirstEdit', { pkg, takes, answer, rate: shortRate(getSettings(db)) });
}

/**
 * What the Edit screen may offer for a video that has no first edit, whatever the setting says: { takes }, or null; `first`: it has
 * no edit at all yet, so one heard take is enough. Else only with several heard takes. And only while the lines are as the app made
 * them (no version, no draft step of his).
 * A first edit without a short version, long enough for one, may be made again with the free AI: { takes, short: true }.
 * A video that may not change now (approved to published, a finished reel) has no offer: its draft is still read.
 */
export function firstEditOffer(db, contentId) {
  if (!isRecordingItem(db, contentId)) return null;
  const version = currentVersion(db, contentId);
  if (LOCKED.has(getItem(db, contentId).state) || finishedReelOf(db, version.id)) return null;
  const pkg = version.package;
  if (!mayMake(db, contentId, pkg, version, true)) return null;
  const all = allTakes(db, contentId);
  const takes = all.length;
  if (isFirstEdit(pkg.takePlan)) {
    const rate = shortRate(getSettings(db));
    return !pkg.takePlan.short?.out && needsShort(secondsNow(all, pkg.takePlan, rate), rate) ? { takes, short: true } : null;
  }
  if (waitsForFirstEdit(pkg)) return takes ? { takes, first: true } : null;
  return takes > 1 ? { takes } : null;
}

/**
 * His recording's sentences as the lines of a new version (the newest take with heard words, or the first edit of every
 * take; the trim's clock, aligned when that setting is on). Only over the placeholder or the lines version itself: once
 * he has a version of his own (an applied edit; with every take, also a draft step) it is never replaced, and the video
 * says so. The same takes and words again change nothing.
 * Returns { editReady: true, versionId, versionNo, lines, unchanged? } or { editExists: true, versionId }. No join, no render.
 */
export function startRecordingEdit(db, contentId, log = () => {}, { answer = null, ahead = null, all = fromAll(db, contentId) } = {}) {
  const pkg = editablePackage(db, contentId, { asStored: true });
  if (!isRecordingOrigin(pkg)) throw conflict('This video was not started from a recording');
  const current = currentVersion(db, contentId);
  if (!mayMake(db, contentId, pkg, current, all)) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', (all && stepNow(ahead, 'newTelling', { pkg, takes: allTakes(db, contentId), answer, rate: shortRate(getSettings(db)) })) || EDIT_EXISTS, contentId);
    log('your own edit of this recording exists: its lines are not made again');
    return { editExists: true, versionId: current.id };
  }
  const { next, left = null } = all ? fromAllTakes(db, contentId, pkg, { answer, ahead }) : { next: fromNewestTake(db, contentId, pkg) };
  const ready = left ? `${EDIT_READY}. ${left}.` : EDIT_READY;
  if (pkg.takePlan && linesKey(next) === linesKey(pkg)) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', ready, contentId);
    return { editReady: true, unchanged: true, versionId: current.id, versionNo: current.version_no, lines: pkg.takePlan.lines.length };
  }
  return db.tx(() => {
    const version = addVersion(db, contentId, next, { createdBy: 'system', note: RECORDING_NOTE, actor: 'system' });
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', ready, contentId);
    const lines = next.takePlan.lines.length;
    log(`your recording made ${lines} lines in ${next.scenes.length} points: your edit is ready`);
    return { editReady: true, versionId: version.id, versionNo: version.version_no, lines };
  });
}
