// UI3: what the Edit screen says about a recording it uploaded, from the server's own answer (src/web/api-content.js POST /api/assets):
// promiseBroken = kept, but a setting changed while it was uploading and nothing was started; notApplied = a finished video, only kept;
// aiEditStarts = the transcription is queued for that time; aiEditWaits = it does not start by itself, and why. And, after a reload, what the
// video's own jobs say (GET /api/content/:id/takes `jobs`). The page never says that the app is finding his words unless a job really runs. Pure.
import { fmt } from '../../strings/en.js';
import { TRUTH } from '../../strings/en.record.truth.js';
import { UP } from '../../strings/en.edit.upload.js';
import { truthOf } from '../../core/send-truth.model.js';
import { minutesText } from '../../core/minutes.js';
import { placeNames } from '../../core/place-names.js';
import { plainProblem } from '../settings/ops.text.model.js';

const MINUTE = 60_000;
const SOON_MS = 30_000; // closer than this, or already past: "soon", never "about 1 minute"
const GENERAL = /^Transcription did not finish\./; // the video's reason that names no cause (src/content/recording-route.js): the job may know one
const sentence = (s) => (/[.!?]$/.test(String(s).trim()) ? String(s).trim() : `${String(s).trim()}.`);
const minutesTo = (when, now) => minutesText(Math.max(1, Math.round((Date.parse(when) - now) / MINUTE)));

/** { state: 'held' | 'kept' | 'queued' | 'waits' | 'saved', text } for the answer of a saved camera recording. `truth` is the raw answer he read. */
export function outcomeOf({ response, now = Date.now(), truth = null }) {
  const r = response ?? {};
  if (r.promiseBroken) return { state: 'held', text: TRUTH.held };
  if (r.notApplied) return { state: 'kept', text: sentence(r.notApplied) };
  if (r.aiEditStarts) {
    const known = truthOf(truth);
    const text = known.known && known.soundGoes === 'pc' ? UP.startsPc : known.known && known.soundGoes === 'kaggle' ? UP.startsKaggle : UP.startsUnknown;
    return { state: 'queued', text: fmt(text, { minutes: minutesTo(r.aiEditStarts, now) }) };
  }
  if (r.aiEditWaits) return { state: 'waits', text: fmt(UP.waits, { why: sentence(placeNames(r.aiEditWaits)) }) };
  return { state: 'saved', text: UP.savedPlain };
}

/** The app waits before it starts, in case more files come: he may start it now. `job`: the video's own transcription ({ status, startsAt }). */
export const startsLater = (job, now = Date.now()) => job?.status === 'queued' && Boolean(job.startsAt) && Date.parse(job.startsAt) - now > SOON_MS;

/** The sentence of the waiting page: what the video's jobs and its own reason say now. `jobs` is the takes answer's `jobs` (a job: { status, error, result, startsAt }). */
export function waitingText({ jobs, reason = '', now = Date.now() }) {
  const job = jobs?.transcribe ?? null;
  if (job?.status === 'running') return UP.running;
  if (job?.status === 'queued') return startsLater(job, now) ? fmt(UP.queued, { minutes: minutesTo(job.startsAt, now) }) : UP.queuedSoon;
  if (job?.status === 'failed' && (!reason || GENERAL.test(reason))) return fmt(UP.failed, { why: sentence(plainProblem(job.error) || UP.noReason) });
  return placeNames(reason) || UP.notStarted;
}

const BUSY = new Set(['queued', 'running', 'paused']);

/**
 * What he can press when no job hears his files: 'find' (a recording: its words are found and its edit is made), 'takes' (a video with a
 * script: that is done on Your takes), or null while a job does it.
 */
export const wayOn = ({ kind, jobs }) => (BUSY.has(jobs?.transcribe?.status) ? null : kind === 'recording' ? 'find' : 'takes');

/** The files the last hearing kept no words of, each with its reason, when there is more than one (one is named by the reason itself). */
export function filesNotHeard(jobs) {
  const list = jobs?.transcribe?.status === 'succeeded' ? jobs.transcribe.result?.notKept ?? [] : [];
  return list.length > 1 ? list.map((line) => sentence(plainProblem(line))) : [];
}

/** Where the sound and the words of his recording go when he presses Find my words, from the takes answer. */
export const goesLines = ({ kaggle, reader }) => [TRUTH.fresh.sound[kaggle ? 'kaggle' : 'pc'], TRUTH.fresh.words[reader], kaggle ? TRUTH.fresh.change : ''].filter(Boolean);
