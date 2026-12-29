// Whether the words of his own recording may go to an AI outside this laptop. The one door of the AI calls (structuredCall, src/ai/llm.js)
// asks here at the moment it sends, so a route that forgets to ask is stopped too. Who he was told reads them is kept with each take
// (asset.meta_json.toldReader, words-reader.js): only 'google' is a yes, and only for Google's free AI. Nothing kept is not a yes.
// Reads the tables itself: llm.js uses it, and the content modules use llm.js.
import { AppError, conflict } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { savedTranscript } from '../media/transcript.js';
import { RECORDING_PROVIDER, isRecordingOrigin } from './recording-origin.js';
import { narrationOf, saidLines } from './said-words.js';

const TAKE = 'take_video'; // TAKE_KIND of takes-job.js
// What was heard in his takes goes with these tasks, also for a video that began with a script. Every other task sends the script alone,
// which holds his spoken words only when the video began with his recording.
const HEARD_TASKS = Object.freeze(['first_edit', 'take_review', 'edit_propose']);
// The suggestions read the captions too: those of a clip or a voice file of his are what was heard in it.
const HEARD_KINDS = Object.freeze([TAKE, 'presenter_video', 'audio_narration']);

export const NOT_TOLD = 'The AI did not get the words of your recording: the app had not told you that they would go there.';

const filesOf = (db, contentId, kinds) => db.all(`SELECT id, meta_json FROM assets WHERE content_id = ? AND kind IN (${kinds.map(() => '?').join(', ')})`, contentId, ...kinds)
  .map((row) => ({ id: row.id, reader: parseJson(row.meta_json, {}).toldReader }));
const allTold = (files, toldNow) => files.length > 0 && files.every((f) => f.reader === 'google' || toldNow.includes(f.id));

/** The files whose heard words the suggestions may hold: a press on that page speaks of the ones the video has at that moment. */
export const heardFileIds = (db, contentId) => filesOf(db, contentId, HEARD_KINDS).map((f) => f.id);

/** True when he was told about every take that Google's free AI reads its words. */
export const mayGoToGoogle = (db, contentId) => allTold(filesOf(db, contentId, [TAKE]), []);

/** Whether any version of the video was made from his recording: a version made since then in another way still holds what he said. */
const beganWithRecording = (db, contentId) => Boolean(db.get("SELECT 1 AS yes FROM content_versions WHERE content_id = ? AND json_extract(package_json, '$.generation.provider') = ? LIMIT 1", contentId, RECORDING_PROVIDER));

/**
 * The settings an AI call of a video is made with: as given when it holds none of his spoken words or stays on this PC, Google's free AI
 * alone when he was told about it, else a refusal. `toldNow`: the files that the press this call comes from spoke of.
 */
export function settingsForHisWords({ db, settings, task, contentId, toldNow = [] }) {
  if (!contentId || settings.ai.provider === 'local') return settings;
  const files = filesOf(db, contentId, task === 'edit_propose' ? HEARD_KINDS : [TAKE]);
  if (!(HEARD_TASKS.includes(task) && files.length) && !beganWithRecording(db, contentId)) return settings;
  if (!allTold(files, toldNow)) throw new AppError('words_not_told', NOT_TOLD, { status: 409, hint: 'Press "Ask for changes" in Edit, or "Write the words again" on each take in Your takes: both say who reads the words.' });
  return { ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true, fallbackOnly: ['gemini'] } };
}

/** A question about his recording that waited is asked about the edit he pressed it for (`versionId`; null: not kept), never about a newer one. */
export function assertSameWords(pkg, nowId, versionId) {
  if (versionId !== null && versionId !== nowId && isRecordingOrigin(pkg)) throw conflict('Your edit changed while this waited. Ask again.');
}

/**
 * The package of a video from his recording with only what its video says in each point: the script keeps the sentences he left out, and
 * those are nobody's business. A copy for a question to an AI or for another film, never saved. Any other package comes back as it is.
 */
export function saidPackage(db, contentId, pkg) {
  const plan = pkg?.takePlan;
  if (!isRecordingOrigin(pkg) || !Array.isArray(plan?.lines)) return pkg;
  const heard = new Map(db.all('SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = ?', contentId, TAKE).map((row) => [row.id, savedTranscript(row)?.words ?? null]));
  const lines = saidLines(plan, (takeId) => heard.get(takeId));
  return { ...pkg, scenes: pkg.scenes.map((s) => ({ ...s, narration: narrationOf(lines, s.id) })) };
}
