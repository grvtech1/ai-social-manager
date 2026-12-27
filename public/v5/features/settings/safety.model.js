// App v5 (UI3 Settings slice B1): Settings > Safety, the pure side. The emergency stop and the four pause switches act through the older screen's
// own calls (GET /api/ops, POST /api/ops/emergency-stop, POST /api/ops/pause). This file decides what the page may show and send:
//   - the state is read from the app's answer; a damaged answer is "unknown" (null), never "running";
//   - a phone may STOP and PAUSE (safe from anywhere) and may never RELEASE or RESUME: for those no request is built, so nothing can be sent,
//     and the app refuses them anyway (src/web/phone.js). A phone's only possible bodies are { on: true } and { component, paused: true };
//   - the words of an error come from its code, never from the app's own sentence.
// Pure: no DOM, no network, no timers.
import { safety as S } from '../../strings/en.safety.js';

export const OPS_PATH = '/api/ops';
export const STOP_PATH = '/api/ops/emergency-stop';
export const PAUSE_PATH = '/api/ops/pause';
export const PAUSE_KEYS = Object.freeze(['worker', 'scheduler', 'paidGeneration', 'publishing']);

const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const isBool = (v) => typeof v === 'boolean';

// What a running job is called in plain words (the job type itself is the app's own name and is never shown).
const JOB_NAMES = Object.freeze([
  [/^(publish\.|imagepost\.publish)/, 'posting'], [/^content\.script/, 'script'], [/^ops\.backup/, 'backup'], [/^research\./, 'research'],
  [/^community\./, 'comments'], [/^(content\.|reels\.|engine\.)/, 'video'],
]);
const jobName = (type) => S.worker.jobs[JOB_NAMES.find(([re]) => re.test(String(type ?? '')))?.[1] ?? 'other'];

/** The worker as { paused, running, problem, job }: what the line needs, nothing else of the app's answer. `running` is true or false only when the app said so, else null (unknown). */
function workerOf(answer, paused) {
  const w = answer?.worker;
  return Object.freeze({
    paused,
    running: isBool(w?.running) ? w.running : null,
    problem: w?.health?.ok === false,
    job: typeof w?.current?.type === 'string' ? jobName(w.current.type) : null,
  });
}

/**
 * GET /api/ops -> { stopped, paused: { worker, scheduler, paidGeneration, publishing }, worker } or null when the answer cannot be trusted
 * (a missing or non-boolean value is not read as "off": the page then says it could not read the state).
 */
export function readOps(answer) {
  const ops = answer?.ops;
  if (!ops || typeof ops !== 'object' || !isBool(ops.emergencyStop) || !ops.paused || typeof ops.paused !== 'object') return null;
  if (!PAUSE_KEYS.every((key) => isBool(ops.paused[key]))) return null;
  const paused = Object.freeze(Object.fromEntries(PAUSE_KEYS.map((key) => [key, ops.paused[key]])));
  return Object.freeze({ stopped: ops.emergencyStop, paused, worker: workerOf(answer, paused.worker) });
}

/** One sentence for the background work: paused, not running, a problem, busy, or idle. */
export function workerLine(ops) {
  const w = ops?.worker;
  if (w?.paused) return S.worker.paused;
  if (w?.running === null) return S.worker.unknown; // the app did not say: never "Running"
  if (w && !w.running) return S.worker.notRunning;
  if (w?.problem) return S.worker.problem;
  if (w?.job) return fill(S.worker.busy, { job: w.job });
  return S.worker.idle;
}

/** The headline of the page: stopped first, then the parts that are paused, then "nothing" only when the background work is known to run without a problem. */
export function summaryOf(ops) {
  if (ops.stopped) return S.summary.stopped;
  const held = PAUSE_KEYS.filter((key) => ops.paused[key]).map((key) => S.pauses.names[key]);
  if (held.length) return fill(S.summary.paused, { list: held.join(', ') });
  return ops.worker.running === true && !ops.worker.problem ? S.summary.running : S.summary.check;
}

/**
 * What the stop button does. A stop is safe from anywhere; a release is for the laptop: on a phone it is not allowed, with the reason.
 * `danger` styles the confirm of a stop (forgetting it means nothing goes out); the confirm always starts on Cancel (the page does that).
 */
export function stopPlan({ stopped, phone }) {
  const E = S.estop;
  if (!stopped) {
    return Object.freeze({ kind: 'stop', nextOn: true, allowed: true, reason: null, danger: true, label: E.stopButton, title: E.stopTitle, body: E.stopBody, confirmLabel: E.stopConfirm, cancelLabel: E.cancel });
  }
  return Object.freeze({ kind: 'release', nextOn: false, allowed: !phone, reason: phone ? S.onlyLaptop : null, danger: false, label: E.releaseButton, title: E.releaseTitle, body: E.releaseBody, confirmLabel: E.releaseConfirm, cancelLabel: E.cancel });
}

/**
 * What pressing one pause switch does. The switch is ON while the part RUNS (`paused` is the app's value), so pressing a running part pauses it
 * (allowed anywhere) and pressing a paused part resumes it (the laptop only). An unknown part has no plan.
 */
export function pausePlan({ key, paused, phone }) {
  if (typeof key !== 'string' || !PAUSE_KEYS.includes(key)) return null;
  const name = S.pauses.names[key];
  if (!paused) return Object.freeze({ kind: 'pause', key, name, nextPaused: true, allowed: true, reason: null });
  return Object.freeze({ kind: 'resume', key, name, nextPaused: false, allowed: !phone, reason: phone ? S.onlyLaptop : null });
}

/** The request of a plan, or null when the plan is missing or not allowed: a phone's release and resume are never built. */
export function requestOf(plan) {
  if (!plan?.allowed) return null;
  if (plan.kind === 'stop' || plan.kind === 'release') return Object.freeze({ method: 'POST', path: STOP_PATH, body: Object.freeze({ on: plan.nextOn }) });
  return Object.freeze({ method: 'POST', path: PAUSE_PATH, body: Object.freeze({ component: plan.key, paused: plan.nextPaused }) });
}

/** Which sentence an error gets (S.errors[kind]): decided by its code only. */
export function errorKind(err) {
  const code = err?.code;
  if (code === 'laptop_only') return 'laptop';
  if (code === 'csrf' || code === 'bad_origin') return 'stale';
  if (code === 'offline' || code === 'timeout') return 'offline';
  return 'other';
}

/** The sentence that says a change happened, from the state read back (never from what was pressed). */
export const saidOf = (kind, name) => (kind === 'stop' ? S.said.stopped : kind === 'release' ? S.said.released : fill(kind === 'pause' ? S.said.paused : S.said.resumed, { what: name }));
