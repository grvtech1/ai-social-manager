// UI3: what the Edit screen says about a recording it uploaded, from the server's own answer (src/web/api-content.js POST /api/assets):
// promiseBroken = kept, but a setting changed while it was uploading and nothing was started; notApplied = a finished video, only kept;
// aiEditStarts = the transcription is queued for that time; aiEditWaits = it does not start by itself, and why. And, after a reload, what the
// video's own jobs say (GET /api/content/:id/takes `jobs`). The page never says "transcribing" unless a job really runs. Pure.
import { fmt } from '../../strings/en.js';
import { TRUTH } from '../../strings/en.record.truth.js';
import { UP } from '../../strings/en.edit.upload.js';
import { truthOf } from '../../core/send-truth.model.js';

const MINUTE = 60_000;
const sentence = (s) => (/[.!?]$/.test(String(s).trim()) ? String(s).trim() : `${String(s).trim()}.`);
const minutesTo = (when, now) => Math.max(1, Math.round((Date.parse(when) - now) / MINUTE));

/** { state: 'held' | 'kept' | 'queued' | 'waits' | 'saved', text } for the answer of a saved camera recording. `truth` is the raw answer he read. */
export function outcomeOf({ response, now = Date.now(), truth = null }) {
  const r = response ?? {};
  if (r.promiseBroken) return { state: 'held', text: TRUTH.held };
  if (r.notApplied) return { state: 'kept', text: sentence(r.notApplied) };
  if (r.aiEditStarts) {
    const known = truthOf(truth);
    const text = known.known && known.soundGoes === 'pc' ? UP.startsPc : known.known && known.soundGoes === 'kaggle' ? UP.startsKaggle : UP.startsUnknown;
    return { state: 'queued', text: fmt(text, { n: minutesTo(r.aiEditStarts, now) }) };
  }
  if (r.aiEditWaits) return { state: 'waits', text: fmt(UP.waits, { why: sentence(r.aiEditWaits) }) };
  return { state: 'saved', text: UP.savedPlain };
}

/** The sentence of the waiting page: what the video's jobs and its own reason say now. `jobs` is the takes answer's `jobs` (a job: { status, error, result, startsAt }). */
export function waitingText({ jobs, reason = '', now = Date.now() }) {
  const job = jobs?.transcribe ?? null;
  if (job?.status === 'running') return UP.running;
  if (job?.status === 'queued') return job.startsAt ? fmt(UP.queued, { n: minutesTo(job.startsAt, now) }) : UP.queuedSoon;
  if (job?.status === 'failed') return fmt(UP.failed, { why: sentence(String(job.error ?? 'no reason was given').slice(0, 200)) });
  return reason || UP.notStarted;
}
