// The paper reel desk (pure): which step of a reel is next, and why. From the server's answers only:
// GET /api/riso/episodes/:id (steps newest first, old and stale ones among them) and GET /api/jobs.
// One next step, one sentence, at most one button. Nothing here starts anything.
import { RISO as R } from '../../strings/en.riso-desk.js';
import { fmt } from '../../strings/en.js';

export const KEYS = Object.freeze(['script', 'guess', 'voice', 'takes', 'timing', 'pictures', 'video', 'send']);
const DEAD = Object.freeze(['failed', 'cancelled', 'superseded']);
const WORKING = Object.freeze(['queued', 'running', 'paused']);

export const resultOf = (step) => {
  try { return JSON.parse(step?.result_json ?? 'null') ?? {}; } catch { return {}; }
};
const working = (step) => Boolean(step && WORKING.includes(step.status));
const guessed = (step) => resultOf(step).estimated === true;

/** The jobs of this reel: named by the reel, by one of its steps, or by its voice run. Newest first, as the server sends them. */
export function jobsOfReel(jobs, detail) {
  const steps = new Set((detail?.steps ?? []).map((s) => s.id));
  const id = detail?.episode?.id;
  return (jobs ?? []).filter((j) => String(j.type).startsWith('riso.')
    && (j.payload?.episodeId === id || steps.has(j.payload?.stepId) || (detail.activeVoiceRunId && j.payload?.runId === detail.activeVoiceRunId)));
}

/** The newest usable step of each kind, and the facts the desk is built on. */
export function reelFacts(detail, jobs = []) {
  const steps = detail?.steps ?? [];
  const mine = jobsOfReel(jobs, detail);
  const live = (kind, ok = () => true) => steps.find((s) => s.kind === kind && !DEAD.includes(s.status) && ok(s)) ?? null;
  const last = (kind, ok = () => true) => steps.find((s) => s.kind === kind && s.status !== 'superseded' && ok(s)) ?? null;
  const broke = (step) => (step && (step.status === 'failed' || step.status === 'cancelled') ? step.error || '' : null);
  const jobOn = (type) => mine.find((j) => j.type === type && WORKING.includes(j.status)) ?? null;
  const newestJob = (type) => mine.find((j) => j.type === type) ?? null;

  const guess = live('stills', guessed);
  const voice = live('voice');
  const voiceRunning = Boolean(detail?.activeVoiceRunId) || working(voice);
  const voiceDone = !voiceRunning && voice && ['done', 'accepted'].includes(voice.status) ? voice : null;
  const pick = live('pick');
  const pickNow = pick && voiceDone && pick.parent_id === voiceDone.id ? pick : null;
  const chosen = pickNow?.status === 'accepted' ? pickNow : null;
  const timing = live('timeline', (s) => !s.stale && s.parent_id === chosen?.id);
  const timed = timing && ['done', 'accepted'].includes(timing.status) ? timing : null;
  const pictures = live('stills', (s) => !guessed(s) && !s.stale && s.parent_id === timed?.id);
  const render = live('render');
  const voiceDir = resultOf(chosen).voiceDir ?? null;
  const renderNow = render && voiceDir && resultOf(render).voiceDir === voiceDir ? render : null;
  const check = renderNow?.status === 'done' ? last('gate', (s) => s.parent_id === renderNow.id) : null;
  const found = resultOf(check);
  const passed = check?.status === 'done' && found.allOk === true;
  const sent = Boolean(passed && detail?.video?.sent && detail.video.sent.renderStepId === renderNow.id);
  const filed = live('file', (s) => s.status === 'done' && Boolean(resultOf(s).contentId));

  return Object.freeze({
    guess, voice, voiceDone, voiceRunning, pick, pickNow, chosen, timing, timed, pictures, render, renderNow, check, found, passed, sent, filed,
    checkedFiles: live('file', (s) => s.status === 'done' && resultOf(s).dryRun === true),
    voiceDir,
    errors: Object.freeze({
      guess: broke(last('stills', guessed)),
      voice: broke(last('voice')),
      pick: broke(last('pick')),
      timing: broke(last('timeline')),
      pictures: broke(last('stills', (s) => !guessed(s))),
      video: broke(last('render')),
      file: broke(last('file')),
    }),
    jobOn, newestJob,
  });
}

const press = (key, act, label, sentence, more = {}) => Object.freeze({ key, kind: 'press', act, label, sentence, ...more });
const wait = (key, sentence, more = {}) => Object.freeze({ key, kind: 'working', act: null, label: null, sentence, ...more });
const say = (key, kind, sentence, more = {}) => Object.freeze({ key, kind, act: null, label: null, sentence, ...more });
const why = (template, error) => (error ? fmt(template, { why: error }).trim() : null);

/** A job of this kind that waits or runs, or whose newest end was a failure: its plain error. */
const jobFailed = (f, type) => {
  const job = f.newestJob(type);
  return job?.status === 'failed' ? job.last_error || '' : null;
};

function guessStep(f, detail) {
  if (f.guess && working(f.guess)) return wait('guess', R.guessRunning);
  const made = (detail.readiness?.unitCount ?? 0) > 0;
  if (!f.guess && !made && detail.video) return press('guess', 'redraw', R.guessAgain, why(R.guessFailed, f.errors.guess) ?? R.guessFailed.replace('{why}', '').trim());
  return null;
}

function voiceStep(f, detail) {
  if (f.voiceRunning) return wait('voice', R.voiceRunning, { stop: detail.activeVoiceRunId ? 'voice-stop' : null, stopLabel: R.voiceStop });
  const lines = detail.readiness?.unitCount ?? 0;
  if (!lines) return say('voice', 'blocked', R.noReel);
  return press('voice', 'voice-ask', R.voiceButton, why(R.voiceFailed, f.errors.voice) ?? fmt(R.voiceReady, { n: lines }));
}

function takesStep(f) {
  if (working(f.pickNow) || f.jobOn('riso.pick')) return wait('takes', R.takesRunning);
  if (f.pickNow?.status === 'done') {
    const missing = resultOf(f.pickNow).missing?.length ?? 0;
    const sentence = !missing ? R.useReady : missing === 1 ? R.useMissingOne : fmt(R.useMissing, { n: missing });
    return press('takes', 'use', R.useButton, sentence, { stepId: f.pickNow.id });
  }
  const stale = f.pick && f.pick.parent_id !== f.voiceDone?.id;
  return press('takes', 'pick', R.takesButton, why(R.takesFailed, f.errors.pick) ?? (stale ? R.takesStale : R.takesReady));
}

/** Timing and pictures share their shape: running, failed, stale because the voice changed, or ready. */
function timingStep(f, steps) {
  if (working(f.timing) || f.jobOn('riso.timeline')) return wait('timing', R.timingRunning);
  const stale = steps.some((s) => s.kind === 'timeline' && s.status !== 'superseded' && s.status !== 'failed' && (s.stale || s.parent_id !== f.chosen.id));
  return press('timing', 'timing', R.timingButton, why(R.timingFailed, f.errors.timing) ?? (stale ? R.timingStale : R.timingReady));
}

function picturesStep(f, steps) {
  if (working(f.pictures) || f.jobOn('riso.stills')) return wait('pictures', R.picturesRunning);
  if (f.pictures?.status === 'done') return press('pictures', 'pictures-ok', R.picturesOk, R.picturesLook, { stepId: f.pictures.id });
  const stale = steps.some((s) => s.kind === 'stills' && !guessed(s) && s.status !== 'superseded' && s.status !== 'failed' && (s.stale || s.parent_id !== f.timed.id));
  return press('pictures', 'stills', R.picturesButton, why(R.picturesFailed, f.errors.pictures) ?? (stale ? R.picturesStale : R.picturesReady));
}

function videoStep(f) {
  const job = f.jobOn('riso.render');
  if (working(f.render) || job) {
    const waiting = job?.status === 'queued' && !working(f.render);
    return wait('video', waiting ? R.videoWaiting : R.videoRunning, {
      stop: working(f.render) ? 'video-stop' : 'video-unqueue', stopLabel: R.videoStop,
      stepId: working(f.render) ? f.render.id : null, jobId: job?.id ?? null, progress: true,
    });
  }
  const again = (sentence) => press('video', 'render', R.videoAgain, sentence);
  if (f.renderNow) {
    if (f.check?.status === 'running' || f.check?.status === 'queued' || f.jobOn('riso.gate')) return wait('video', R.videoChecking);
    if (!f.check) return again(R.videoNoCheck);
    return again(why(R.videoCheckFailed, f.found.failed?.join('; ') || f.found.placeError || f.check.error) ?? R.videoNoCheck);
  }
  // A job that failed before it wrote a step (no disk space, no engine) says why in the job.
  const early = jobFailed(f, 'riso.render');
  const failed = why(R.videoFailed, f.errors.video || early);
  if (failed) return press('video', 'render', R.videoButton, failed);
  return f.render ? again(R.videoStale) : press('video', 'render', R.videoButton, R.videoReady);
}

/** A reel made from a script goes back into its video; one made by hand is checked, then saved as a new draft. */
function sendStep(f, detail) {
  const video = detail.video;
  const job = f.jobOn('riso.file');
  if (video) {
    if (f.sent) return say('send', 'done', R.sent, { act: 'open-check', label: R.openCheck, contentId: video.contentId });
    if (job) return wait('send', R.sendRunning);
    if (video.refusal) return say('send', 'blocked', fmt(R.blocked, { why: video.refusal.message }), { contentId: video.contentId });
    return press('send', 'send', R.sendButton, why(R.sendFailed, jobFailed(f, 'riso.file')) ?? R.sendReady);
  }
  if (job) return wait('send', job.payload?.mode === 'save' ? R.fileSaveRunning : R.fileCheckRunning);
  if (f.filed) return say('send', 'done', R.fileSaved, { act: 'open-check', label: R.openCheck, contentId: resultOf(f.filed).contentId });
  const failed = why(R.sendFailed, jobFailed(f, 'riso.file'));
  const guards = resultOf(f.checkedFiles).guards ?? [];
  if (f.checkedFiles && !guards.some((g) => g.ok === false)) return press('send', 'file-save', R.fileSaveButton, failed ?? R.fileSave, { guards });
  return press('send', 'file-check', R.fileCheckButton, failed ?? (f.checkedFiles ? R.fileBlocked : R.fileCheck), { guards });
}

/** The one next step. */
export function nextStep(detail, jobs = []) {
  const f = reelFacts(detail, jobs);
  const steps = detail?.steps ?? [];
  // A video already made and passed on this voice needs nothing before it: an old look at pictures never holds it back.
  if (f.passed) return sendStep(f, detail);
  const drawing = f.voiceDone || f.voiceRunning ? null : guessStep(f, detail);
  if (drawing) return drawing;
  if (!f.voiceDone) return voiceStep(f, detail);
  if (!f.chosen) return takesStep(f);
  if (f.renderNow || working(f.render) || f.jobOn('riso.render')) return videoStep(f);
  if (!f.timed) return timingStep(f, steps);
  if (f.pictures?.status !== 'accepted') return picturesStep(f, steps);
  return videoStep(f);
}

function doneText(key, f, detail) {
  const lines = detail.readiness?.scriptLines || detail.readiness?.unitCount || 0;
  if (key === 'script') return fmt(detail.video ? R.done.script : R.done.scriptClaude, { n: lines });
  if (key === 'guess') return f.guess ? R.done.guess : R.done.guessGone;
  return R.done[key];
}

/**
 * The sheet, top to bottom: [{ key, title, state: 'done' | 'now' | 'later', text }]. What lies above the next step is done; what comes after it is
 * only a pencil line. The row of the first drawings is there only for a reel made from a script.
 */
export function sheetRows(detail, jobs = []) {
  const f = reelFacts(detail, jobs);
  const next = nextStep(detail, jobs);
  const keys = KEYS.filter((k) => k !== 'guess' || detail.video || f.guess);
  const at = keys.indexOf(next.key);
  const finished = next.kind === 'done';
  return Object.freeze(keys.map((key, i) => {
    const state = i < at || (finished && i === at) ? 'done' : i === at ? 'now' : 'later';
    return Object.freeze({ key, title: R.rows[key], state: key === next.key ? (finished ? 'done' : 'now') : state, text: state === 'done' ? doneText(key, f, detail) : '' });
  }));
}

/** A warning while he still works: the reel could not go back into its video, or a new try failed and the earlier one is still in use. */
export function warningOf(detail, next) {
  const refusal = detail?.video?.refusal;
  if (refusal && next.key !== 'send' && refusal.code !== 'riso_busy') return fmt(R.blocked, { why: refusal.message });
  const f = reelFacts(detail);
  if (next.kind === 'done') return null;
  if (f.voiceDone && f.errors.voice !== null) return fmt(R.voiceKept, { why: f.errors.voice }).trim();
  if (f.chosen && f.errors.pick !== null) return fmt(R.takesKept, { why: f.errors.pick }).trim();
  return null;
}

/** Is something going on that the page should keep reading for? */
export const isBusy = (detail, jobs = []) => nextStep(detail, jobs).kind === 'working'
  || jobsOfReel(jobs, detail).some((j) => WORKING.includes(j.status));
