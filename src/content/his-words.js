// Whether the words of his own recording may go to an AI outside this laptop. The one door of the AI calls (src/ai/llm.js) asks here before
// each request it sends, so a route that forgets to ask is stopped too, and so is a second try after he took his yes back. Who he was told reads
// them is kept with each take (asset.meta_json.toldReader, words-reader.js), with the number of that answer (toldRev): only 'google' is a yes,
// and only for Google's free AI. Nothing kept is not a yes. Reads the tables itself: llm.js uses it, and the content modules use llm.js.
import { AppError, conflict } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { applyTranscriptAligned } from '../cloud/align-hindi.js';
import { savedTranscript } from '../media/transcript.js';
import { CHANGE_IN_EDIT, RECORDING_PROVIDER } from './recording-origin.js';
import { narrationOf, sureSpeech } from './said-words.js';

const TAKE = 'take_video'; // TAKE_KIND of takes-job.js
// What was heard in his takes goes with these tasks, also for a video that began with a script. Every other task sends the script alone,
// which holds his spoken words only when the video began with his recording.
const HEARD_TASKS = Object.freeze(['first_edit', 'take_review', 'edit_propose']);
// The suggestions read the captions too: those of a clip or a voice file of his are what was heard in it.
const HEARD_KINDS = Object.freeze([TAKE, 'presenter_video', 'audio_narration']);

export const NOT_TOLD = 'The AI did not get the words of your recording: the app had not told you that they would go there.';

/** The files with words of his: [{ id, reader, rev }]. A take that has no words yet has none to send. */
const filesOf = (db, contentId, kinds) => db.all(`SELECT id, kind, meta_json FROM assets WHERE content_id = ? AND kind IN (${kinds.map(() => '?').join(', ')}) ORDER BY id`, contentId, ...kinds)
  .map((row) => ({ id: row.id, kind: row.kind, meta: parseJson(row.meta_json, {}) }))
  .filter((f) => f.kind !== TAKE || f.meta.transcript?.words?.length > 0)
  .map((f) => ({ id: f.id, reader: f.meta.toldReader, rev: f.meta.toldRev ?? 0 }));

/** A yes: kept with the file, or said by the press this call comes from about this file, with no answer of his about it since then. */
const allTold = (files, toldNow) => files.length > 0 && files.every((f) => f.reader === 'google' || toldNow.some((t) => t.id === f.id && t.rev === f.rev));

/** The files whose heard words the suggestions may hold, each with the number of his last answer about it: what one press on that page speaks of. */
export const heardFiles = (db, contentId) => filesOf(db, contentId, HEARD_KINDS).map(({ id, rev }) => ({ id, rev }));

/** The takes the first edit speaks of: every one with words. */
export const takesWithWords = (db, contentId) => filesOf(db, contentId, [TAKE]).map((f) => f.id);

/** Do these two lists name the same files? */
export const sameFiles = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

/** True when he was told about every take that Google's free AI reads its words. */
export const mayGoToGoogle = (db, contentId) => allTold(filesOf(db, contentId, [TAKE]), []);

/** Whether any version of the video was made from his recording: a version made since then in another way still holds what he said. */
export const holdsHisWords = (db, contentId) => Boolean(contentId) && Boolean(db.get("SELECT 1 AS yes FROM content_versions WHERE content_id = ? AND json_extract(package_json, '$.generation.provider') = ? LIMIT 1", contentId, RECORDING_PROVIDER));

/** An AI voice, or an AI's rewrite, of what he said himself: refused, whichever version is open. */
export function assertNotHisWords(db, contentId) {
  if (holdsHisWords(db, contentId)) throw conflict(CHANGE_IN_EDIT);
}

export const notTold = () => new AppError('words_not_told', NOT_TOLD, { status: 409, hint: 'Press "Ask for changes" in Edit, or "Write the words again" on each take in Your takes: both say who reads the words.' });

/** Who reads his words in the Edit screen with these settings: 'here' (the AI on this PC) or 'google'. */
export const readerNow = (settings) => (settings.aiEdit?.ai === 'local' ? 'here' : 'google');

/** His press said that the words stay on this PC, or that Google reads them: with the other setting it is another question. `reader`: what it said. */
export function assertSameReader(settings, reader) {
  if (reader && reader !== readerNow(settings)) throw new AppError('reader_changed', 'Who reads your words has changed since you asked', { status: 409, hint: 'Nothing was sent. See who reads them now, then ask again.' });
}

/**
 * The settings an AI call of a video is made with: as given when it holds none of his spoken words or stays on this PC, Google's free AI
 * alone when he was told about it, else a refusal. `toldNow`: the files that the press this call comes from spoke of ([{ id, rev }]).
 */
export function settingsForHisWords({ db, settings, task, contentId, toldNow = [] }) {
  if (!contentId || settings.ai.provider === 'local') return settings;
  const files = filesOf(db, contentId, task === 'edit_propose' ? HEARD_KINDS : [TAKE]);
  if (!(HEARD_TASKS.includes(task) && files.length) && !holdsHisWords(db, contentId)) return settings;
  if (!allTold(files, toldNow)) throw notTold();
  return { ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true, fallbackOnly: ['gemini'] } };
}

/**
 * A question about his recording is asked about the edit he pressed it for (`versionId`), never about a newer one. One that does not name its
 * edit (it waited since an older app) is not asked. A video with none of his words goes on as before.
 */
export function assertSameWords(db, contentId, versionId) {
  if (!holdsHisWords(db, contentId)) return;
  if (!versionId) throw conflict('The app does not know which edit this was about. Ask again.');
  if (db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', contentId)?.id !== versionId) throw conflict('Your edit changed while this waited. Ask again.');
}

/** The takes as keptSpeech reads them; the aligned times are there because a trim may have read them (trimTakeWords, edit-drafts.js). */
const savedTakes = (db, contentId) => Object.fromEntries(db.all('SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = ?', contentId, TAKE).flatMap((row) => {
  const words = savedTranscript(row)?.words;
  const { transcriptAligned: aligned, exclude: marked } = parseJson(row.meta_json, {});
  return words ? [[row.id, { words, marked, ...(aligned ? { trimWords: applyTranscriptAligned(words, aligned) } : {}) }]] : [];
}));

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
  const script = lines.filter((l) => l.whole);
  const isOf = (s) => narrationOf(pkg.takePlan.lines, s.id) === s.narration; // else the script was written anew since
  return { ...pkg, scenes: pkg.scenes.map((s) => (isOf(s) ? { ...s, narration: narrationOf(script, s.id) } : s)) };
}
