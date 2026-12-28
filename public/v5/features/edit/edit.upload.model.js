// UI3: what the Edit screen says about a recording it uploaded, from the server's own answer (src/web/api-content.js POST /api/assets):
// promiseBroken = kept, but a setting changed while it was uploading and nothing was started; notApplied = a finished video, only kept;
// aiEditStarts = the transcription is queued for that time; aiEditWaits = it does not start by itself, and why. And, after a reload, what the
// video's own jobs say (GET /api/content/:id/takes `jobs`). The page never says that the app is finding his words unless a job really runs. Pure.
import { fmt } from '../../strings/en.js';
import { TRUTH } from '../../strings/en.record.truth.js';
import { UP } from '../../strings/en.edit.upload.js';
import { STEPS } from '../../strings/en.edit.wait.js';
import { truthOf } from '../../core/send-truth.model.js';
import { minutesText } from '../../core/minutes.js';
import { placeNames } from '../../core/place-names.js';
import { plainProblem } from '../settings/ops.text.model.js';
import { clockText } from './clock.model.js';

const MINUTE = 60_000;
const SOON_MS = 30_000; // closer than this, or already past: "soon", never "about 1 minute"
const GENERAL = /^Transcription did not finish\./; // the video's reason that names no cause (src/content/recording-route.js): the job may know one
const NEW = 'A new video from your recording'; // what the server writes when it makes the video (src/content/recording-start.js): no reason at all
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

/** The sentence of the waiting page: what the video's jobs and its own reason say now, or `none`. `jobs` is the takes answer's `jobs` (a job: { status, error, result, startsAt }). */
export function waitingText({ jobs, reason: told = '', paused = false, now = Date.now(), none = UP.notStarted }) {
  const reason = told === NEW ? '' : told;
  const job = jobs?.transcribe ?? null;
  if (job?.status === 'running') return UP.running;
  if (job?.status === 'queued' && paused) return STEPS.paused;
  if (job?.status === 'queued') return startsLater(job, now) ? fmt(UP.queued, { minutes: minutesTo(job.startsAt, now) }) : UP.queuedSoon;
  if (job?.status === 'failed' && (!reason || GENERAL.test(reason))) return fmt(UP.failed, { why: sentence(plainProblem(job.error) || UP.noReason) });
  return placeNames(reason) || none;
}

function savedText(files) {
  const saved = files.length === 1 ? STEPS.savedOne : fmt(STEPS.saved, { n: files.length });
  return files.every((f) => f.seconds > 0) ? fmt(STEPS.long, { saved, time: clockText(files.reduce((sum, f) => sum + f.seconds, 0)) }) : saved;
}

/** What the running job says of itself (src/content/hear-progress.js): { text, left }. Minutes only where the server knows them. */
function findingText(p, laptop) {
  const what = p?.where === 'here' ? STEPS[laptop ? 'here' : 'laptop'] : p?.where === 'kaggle' ? STEPS.kaggle : STEPS.finding;
  return {
    text: p?.file && p.files > 1 ? fmt(STEPS.file, { what, k: p.file, n: p.files }) : what,
    left: p?.late ? STEPS.late : p?.minutes ? fmt(STEPS.left, { n: p.minutes }) : '',
  };
}

const BUSY = new Set(['queued', 'running', 'paused']);
const TRIED = /^Your edit could not be made/; // the video's reason when the app tried by itself (src/content/recording-route.js)

/** Whether his first edit can be made of the words there are: every file has some, or the last hearing went to its end (Edit names a file it found none in). */
const canMake = ({ jobs, firstEdit, withoutWords }) => Boolean(firstEdit?.ready) && (!withoutWords || jobs?.transcribe?.status === 'succeeded' || BUSY.has(firstEdit.making?.status));

/** His words are there and he has no edit (the takes answer's `firstEdit`): the last step, with why it was not made when that is known. */
function editStep({ making }, reason, paused) {
  if (BUSY.has(making?.status)) return { state: 'now', text: making.status === 'running' ? STEPS.edit : paused ? STEPS.paused : STEPS.editNext };
  if (making?.status === 'failed') return { state: 'stop', text: fmt(STEPS.notMadeWhy, { why: sentence(plainProblem(making.error) || UP.noReason) }) };
  return { state: 'stop', text: TRIED.test(reason) ? sentence(placeNames(reason)) : STEPS.notMade };
}

/**
 * The steps from his saved files to his first edit: [{ state: 'done' | 'now' | 'next' | 'stop' (nothing runs, and why), text, left? }].
 * takes: the takes answer; laptop: this page stands on the laptop that does the work; paused: he paused all background work.
 */
export function waitSteps({ takes, reason = '', laptop = true, paused = false, now = Date.now() }) {
  const jobs = takes?.jobs;
  const job = jobs?.transcribe;
  const saved = { state: 'done', text: savedText(takes?.takes ?? []) };
  const found = { state: 'done', text: STEPS.found };
  if (job?.status === 'running' && ['ask', 'edit'].includes(job.progress?.step)) return [saved, found, { state: 'now', text: STEPS[job.progress.step] }];
  if (canMake(takes ?? {}) && !BUSY.has(job?.status)) return [saved, found, editStep(takes.firstEdit, reason, paused)];
  const words = job?.status === 'running' ? { state: 'now', ...findingText(job.progress, laptop) }
    : job?.status === 'queued' ? { state: 'now', text: paused ? STEPS.paused : startsLater(job, now) ? fmt(STEPS.startsIn, { minutes: minutesTo(job.startsAt, now) }) : STEPS.startsNext }
      : { state: 'stop', text: waitingText({ jobs, reason, now, none: STEPS.notYet }) };
  return [saved, words, { state: 'next', text: STEPS.edit }];
}

/**
 * What he can press when no job hears his files: 'find' (a recording: its words are found and its edit is made), 'make' (its words are
 * there: its first edit is made), 'takes' (a video with a script: that is done on Your takes), or null while a job does it.
 */
export function wayOn({ kind, jobs, firstEdit, withoutWords }) {
  if (BUSY.has(jobs?.transcribe?.status)) return null;
  if (kind !== 'recording') return 'takes';
  if (!canMake({ jobs, firstEdit, withoutWords })) return 'find';
  return BUSY.has(firstEdit.making?.status) ? null : 'make';
}

/** The files the last hearing kept no words of, each with its reason, when there is more than one (one is named by the reason itself). */
export function filesNotHeard(jobs) {
  const list = jobs?.transcribe?.status === 'succeeded' ? jobs.transcribe.result?.notKept ?? [] : [];
  return list.length > 1 ? list.map((line) => sentence(plainProblem(line))) : [];
}

/** Where the sound and the words of his recording go when he presses Find my words, from the takes answer. */
export const goesLines = ({ kaggle, reader }) => [TRUTH.fresh.sound[kaggle ? 'kaggle' : 'pc'], TRUTH.fresh.words[reader], kaggle ? TRUTH.fresh.change : ''].filter(Boolean);
