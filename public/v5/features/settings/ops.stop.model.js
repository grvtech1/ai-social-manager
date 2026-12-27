// App v5 (UI3 E1): Settings > Operations, how each background job is really stopped. Many jobs only FOLLOW a run somewhere else: "aiclips.poll" is the next
// look at a run on Kaggle, so cancelling that job leaves the run going and its GPU minutes counting. One Map says it for every type of job the app has
// (held by a test that walks through src/jobs/handlers.js):
//   'job'    the job has not begun and is the whole work: "Cancel job" ends it (POST /api/jobs/<id>/cancel);
//   'ends'   nothing in the app can stop it: the row says so;
//   a run    its own stop (RUNS), the same address the screen that started it uses;
//   a screen it is stopped somewhere else, and the row says where (SCREENS).
// Pure: no DOM, no network, no timers. The words are in strings/en.ops-stop.js.
import { opsStop as T, JOB_NAMES } from '../../strings/en.ops-stop.js';

const post = (path) => Object.freeze({ method: 'POST', path, body: Object.freeze({}) });
const cancelled = (answer) => answer?.status === 'cancelled';

/** The stops of their own: which id they take, their address, and what in the app's answer says that it stopped. */
const RUNS = new Map([
  ['clips', { path: (id) => `/api/ai-clips/${id}/cancel`, stopped: cancelled }],
  ['voice', { path: (id) => `/api/voice-runs/${id}/cancel`, stopped: cancelled }],
  ['risoVoice', { path: (id) => `/api/riso/voice/${id}/cancel`, stopped: cancelled }],
  ['reel', { byJob: true, path: (id) => `/api/engine-reels/jobs/${id}/cancel`, stopped: (answer) => answer?.stopping === true || cancelled(answer?.job) }],
  ['post', { path: (id) => `/api/posts/${id}/cancel`, stopped: (answer) => answer?.state === 'cancelled' }],
]);
export const RUN_KEYS = Object.freeze([...RUNS.keys()]);
const SCREENS = new Set(['riso', 'veo']);

const way = (waits, runs = waits) => Object.freeze({ waits, runs });
const LOCAL = way('job', 'ends'); // work on this laptop: a waiting job can be dropped, one that has begun runs to its end

/** The start of a job's type -> how it is stopped while it waits and while it runs. The longest start wins. */
const WAYS = new Map([
  ...['noop', 'research.', 'ideas.', 'ai.', 'learning.', 'content.', 'takes.', 'screen.', 'editor.', 'reels.', 'shot.', 'imagepost.', 'publish.', 'analytics.', 'brief.',
    'experiments.', 'report.', 'community.', 'ops.', 'export.', 'accounts.', 'planning.', 'riso.'].map((start) => [start, LOCAL]),
  ['aiclips.', way('clips')],
  ['voice.', way('voice')],
  ['voice.candidates.', way('ends')], // joins the takes that came back: a moment, on this laptop
  ['riso.voice.', way('risoVoice')],
  ['riso.render', way('job', 'riso')],
  ['engine.reels', way('reel')],
  ['publish.post', way('post', 'ends')], // cancelling only the job would leave the post in the plan, and it would never go out
  ['cloud.', way('ends')],
  ['fullai.', way('ends')], // puts the next step of a video in place: a moment
  ['veo.', way('veo')],
]);
const STARTS = [...WAYS.keys()].sort((a, b) => b.length - a.length);

/** What a job is called in plain words; the program name itself for a type with no name (an old row in the database). */
export const jobName = (type) => (Object.hasOwn(JOB_NAMES, type) ? JOB_NAMES[type] : String(type ?? ''));

/** How this type is stopped, or null for a type nobody has decided about yet. */
const wayOf = (type) => WAYS.get(STARTS.find((start) => String(type ?? '').startsWith(start))) ?? null;

/** The app's own list refuses to cancel these, whatever their phase (src/jobs/queue.js): the job is not the work. */
const NOT_THE_WORK = Object.freeze(['aiclips.', 'cloud.', 'riso.voice.', 'veo.', 'voice.']);

/** True where "Cancel job" really ends the work: a job that waits, is parked or has given up, and is itself the work. */
export function cancelsJob(type, phase) {
  if (phase === 'failed') return !NOT_THE_WORK.some((start) => type.startsWith(start));
  return ['queued', 'paused'].includes(phase) && (wayOf(type) ?? LOCAL).waits === 'job';
}

/**
 * What stops this job, when "Cancel job" is not it: { way: 'ends' } | { way: 'run', run, id } | { way: 'screen', screen, id } | null (it has ended, it is
 * cancelled as a job, or the app did not say which run it follows). `row` = { id, type, phase, target }, both ids already checked by the reader.
 */
export function stopOf(row) {
  const found = ['queued', 'paused', 'running'].includes(row?.phase) ? wayOf(row.type)?.[row.phase === 'running' ? 'runs' : 'waits'] : null;
  if (!found || found === 'job') return null;
  if (found === 'ends') return row.phase === 'paused' ? null : Object.freeze({ way: 'ends' });
  if (SCREENS.has(found)) return Object.freeze({ way: 'screen', screen: found, id: row.target ?? null });
  const id = RUNS.get(found).byJob ? row.id : row.target;
  return id && row.id ? Object.freeze({ way: 'run', run: found, id }) : null;
}

/** The question before a stop, and its one request; null when this job has no stop of its own. */
export function stopPlan(row) {
  const stop = stopOf(row);
  if (stop?.way !== 'run') return null;
  const words = T.runs[stop.run];
  return {
    part: 'jobs', title: words.title, scope: words.scope, effect: words.effect, confirmLabel: words.confirm ?? words.button, cancelLabel: words.keep ?? T.keep,
    danger: true, request: post(RUNS.get(stop.run).path(encodeURIComponent(stop.id))), reread: Object.freeze(['jobs']), run: stop.run, runId: stop.id,
  };
}

/** Whether the app's answer says that it stopped (never from the press alone). */
export const didStop = (run, answer) => RUNS.get(run)?.stopped(answer) === true;

/** What the card says after a stop: { tone, text }. */
export const stopOutcome = (run, answer) => (didStop(run, answer) ? Object.freeze({ tone: 'ok', text: T.runs[run].said }) : Object.freeze({ tone: 'info', text: T.unclear }));
