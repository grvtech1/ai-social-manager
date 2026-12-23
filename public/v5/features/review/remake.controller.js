import { loadReview } from './review.api.js';
import { cancelWork, listBatches, listWork, readSettings, startWork } from './remake.api.js';
import { STRINGS as OLDER } from '../../../v2/strings/en.js';
import { plainProblem } from '../settings/ops.text.model.js';
import { active, choices, cloudWork, mine, sameReview, stageOf, warnings, workState } from './remake.model.js';

const later = (fn) => {
  const token = setTimeout(fn, 5000);
  return () => clearTimeout(token);
};

// A single reader or writer at a time. A lost response is resolved by reads only.
export function remakeController({ detail, api, paint, reload, schedule = later }) {
  const id = detail.item.id;
  const options = choices(detail);
  let state, stop, tracked, uncertain, replacement, wanted;
  let alive = true;
  let busy = false;
  let reading = false;
  let seen = new Set();

  /** Why it was not made, in plain words with no path or key: the job's reason, or the one kept on a video whose job is no longer listed. '' = not clear, null = nothing failed. */
  function whyOf(phase, job) {
    const kept = phase === 'idle' && detail.item.state === 'failed';
    if (phase !== 'failed' && !kept) return null;
    const why = plainProblem(kept ? detail.item.state_reason : job?.last_error);
    return why === OLDER.settingsA.plain.other ? '' : why;
  }

  function show(phase, stage, job, notes) {
    if (!alive) return;
    stop?.();
    stop = null;
    const locked = !['idle', 'cancelled', 'failed', 'skipped', 'cloudEnded'].includes(phase);
    state = { ...options, ...notes, phase, stage, locked, why: whyOf(phase, job), cancel: ['queued', 'paused'].includes(phase) };
    if (job) {
      tracked = job.id;
      seen = new Set([...seen, job.id]);
    }
    paint(state);
    if (active(job)) stop = schedule(refresh);
  }

  function apply(job, rows) {
    const next = workState(job, rows);
    if (next.replacement) replacement = next.replacement;
    // The file can already have changed even if its follow-up check never completed.
    const ended = ['failed', 'cancelled'].includes(next.phase);
    if (ended && replacement && replacement !== detail.render?.id) {
      show('changed');
      return reload();
    }
    if (ended) tracked = null;
    show(next.phase, next.stage, next.job);
    if (next.phase === 'finished') return reload();
  }

  /** What is going on for this video now: { rows, job } for active work, else { rows, phase } (waiting, or cloudWork's answer). */
  async function scan() {
    const look = async () => {
      const all = await listWork(api);
      const rows = all.filter(j => mine(j, id));
      const job = rows.find(active);
      const script = all.some(j => j.payload?.contentId === id && j.type === 'content.script' && active(j));
      return { rows, job, phase: !job && script ? 'waiting' : null };
    };
    const first = await look();
    if (first.job || first.phase || !first.rows.some(j => j.result?.cloud)) return first;
    const phase = cloudWork(first.rows, await listBatches(api), detail);
    if (!phase || phase === 'cloud') return { ...first, phase };
    // The batch may have ended after the jobs were read: read the checks or the laptop render it left behind.
    const again = await look();
    return again.job || again.phase ? again : { ...again, phase };
  }

  function changed() {
    show('changed');
    return reload();
  }

  /** The newest failed or cancelled work on this file that no later check has replaced. */
  function lastEnded(last) {
    const key = last?.idempotency_key;
    const forOldFile = key?.startsWith('qc:rnd_') && key !== 'qc:' + detail.render?.id;
    const ended = last && !forOldFile && ['failed', 'cancelled'].includes(last.status);
    return ended && (!detail.qc?.created_at || last.created_at >= detail.qc.created_at) ? last : undefined;
  }

  async function read() {
    const { rows, job: current, phase } = await scan();
    if (!alive) return;
    let job;
    if (tracked) {
      job = rows.find(j => j.id === tracked);
      if (!job) return show('lost');
    } else if (uncertain) {
      job = rows.find(j => !seen.has(j.id) && stageOf(j) === uncertain);
      if (!job) return show('noChange');
    }
    uncertain = null;
    seen = new Set(rows.map(j => j.id));
    // Handed to the cloud: that job is over, and the batch says the rest.
    if (job?.status === 'succeeded' && job.result?.cloud) job = tracked = null;
    if (!job) {
      if (['waiting', 'cloud'].includes(phase)) return show(phase);
      if (phase === 'changed') return changed();
      if (phase === 'cloudEnded' && rows[0]?.result?.cloud) return show(phase);
      job = current ?? lastEnded(rows[0]);
    }
    return apply(job, rows);
  }

  async function refresh() {
    if (!alive || busy) return;
    busy = reading = true;
    if (!state || !['queued', 'running', 'paused'].includes(state.phase)) show('loading');
    try {
      await read();
    } catch {
      show('offline');
    } finally {
      busy = reading = false;
    }
    return cancelWanted();
  }

  /** Cancel was tapped while the status was being read: sent now, or he is told it came too late. */
  function cancelWanted() {
    const asked = wanted;
    wanted = null;
    if (!alive || !asked) return;
    if (asked === tracked && ['queued', 'paused', 'offline'].includes(state.phase)) return send('cancel', state.stage);
    if (['queued', 'running', 'paused'].includes(state.phase)) paint(state = { ...state, late: true });
  }

  /** true when nothing else is going on for this video. Else that is shown (active work is followed) and nothing is sent. */
  async function clear() {
    const { rows, job, phase } = await scan();
    if (!alive) return false;
    if (job) apply(job, rows);
    else if (['waiting', 'cloud'].includes(phase)) show(phase);
    else if (phase === 'changed' || rows.some(j => !seen.has(j.id))) changed(); // work began and ended meanwhile
    else return true;
    return false;
  }

  async function ask(stage) {
    busy = true;
    show('reading', stage);
    try {
      const latest = await loadReview(api, id);
      if (!alive) return;
      if (!sameReview(detail, latest) || !choices(latest)[stage]) {
        show('changed');
        return reload(latest);
      }
      if (!await clear()) return;
      const settings = await readSettings(api);
      show('ask', stage, null, warnings(latest, settings, stage));
    } catch {
      show('offline');
    } finally {
      busy = false;
    }
  }

  async function confirm(stage) {
    busy = true;
    show('sending', stage);
    try {
      if (!await clear()) return;
    } catch {
      return show('offline'); // nothing was sent
    } finally {
      busy = false;
    }
    return send('start', stage);
  }

  /** The one write of a press. */
  async function send(action, stage) {
    const cancel = action === 'cancel';
    busy = true;
    show(cancel ? 'stopping' : 'sending', stage);
    try {
      const job = await (cancel ? cancelWork(api, tracked) : startWork(api, id, stage));
      if (!alive) return;
      if (!mine(job, id) || (cancel ? job.id !== tracked : stageOf(job) !== stage)) {
        if (!cancel) uncertain = stage;
        return show(cancel ? 'cancelError' : 'unknown');
      }
      tracked = job.id;
      return apply(job, []);
    } catch (err) {
      if (cancel) return show('cancelError');
      if (err?.status >= 400 && err.status < 500 && err.status !== 408) return show('refused');
      uncertain = stage;
      show('unknown');
    } finally {
      busy = false;
    }
  }

  async function press(action) {
    if (!alive || !state) return;
    if (busy) {
      if (reading && action === 'cancel' && state.cancel) wanted = tracked;
      return;
    }
    if (action === 'refresh') return refresh();
    if (action === 'reload' && ['refused', 'cloud', 'lost', 'noChange'].includes(state.phase)) {
      show('loading');
      return reload();
    }
    if (action === 'back' && state.phase === 'ask') return show('idle');
    if (action === 'confirm' && state.phase === 'ask') return confirm(state.stage);
    if (action === 'cancel' && state.cancel) return send('cancel', state.stage);
    if ((action === 'qc' || action === 'render') && state[action] && !state.locked) return ask(action);
  }

  return { refresh, press, cleanup() { alive = false; stop?.(); } };
}
