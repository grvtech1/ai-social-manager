import { loadReview } from './review.api.js';
import { cancelWork, listWork, startWork } from './remake.api.js';
import { active, choices, mine, sameReview, stageOf, workState } from './remake.model.js';

const later = (fn) => {
  const token = setTimeout(fn, 5000);
  return () => clearTimeout(token);
};

// A single reader or writer at a time. A lost response is resolved by reads only.
export function remakeController({ detail, api, paint, reload, schedule = later }) {
  const id = detail.item.id;
  const options = choices(detail);
  let state, stop, tracked, uncertain, replacement;
  let alive = true;
  let busy = false;
  let seen = new Set();

  function show(phase, stage, job) {
    if (!alive) return;
    stop?.();
    stop = null;
    const locked = !['idle', 'cancelled', 'failed', 'skipped'].includes(phase);
    state = { ...options, phase, stage, locked, cancel: ['queued', 'paused'].includes(phase) };
    if (job) tracked = job.id;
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

  async function refresh() {
    if (!alive || busy) return;
    busy = true;
    if (!state || !['queued', 'running', 'paused'].includes(state.phase)) show('loading');
    try {
      const all = await listWork(api);
      if (!alive) return;
      if (!Array.isArray(all)) return show('offline');
      const rows = all.filter(j => mine(j, id));
      let job;
      if (tracked) {
        job = rows.find(j => j.id === tracked);
        if (!job) return show('lost');
      } else if (uncertain) {
        job = rows.find(j => !seen.has(j.id) && stageOf(j) === uncertain);
        if (!job) return show('noChange');
        uncertain = null;
      } else {
        job = rows.find(active);
        if (!job && all.some(j => j.payload?.contentId === id && j.type === 'content.script' && active(j))) return show('waiting');
        const last = rows[0];
        const key = last?.idempotency_key;
        const forOldFile = key?.startsWith('qc:rnd_') && key !== 'qc:' + detail.render?.id;
        if (!job && last && !forOldFile && ['failed', 'cancelled'].includes(last.status)
            && (!detail.qc?.created_at || last.created_at >= detail.qc.created_at)) job = last;
        if (!job && last?.result?.cloud && last.created_at > (detail.render?.created_at ?? '')) return show('cloud');
      }
      seen = new Set(rows.map(j => j.id));
      return apply(job, rows);
    } catch {
      show('offline');
    } finally {
      busy = false;
    }
  }

  async function press(action) {
    if (!alive || busy || !state) return;
    if (action === 'refresh') return refresh();
    if (action === 'reload' && ['refused', 'cloud', 'lost', 'noChange'].includes(state.phase)) {
      show('loading');
      return reload();
    }
    if (action === 'back' && state.phase === 'ask') return show('idle');
    const asking = (action === 'qc' || action === 'render') && state[action] && !state.locked;
    const cancel = action === 'cancel' && state.cancel;
    if (!asking && !cancel && !(action === 'confirm' && state.phase === 'ask')) return;
    const stage = asking ? action : state.stage;
    busy = true;
    show(asking ? 'reading' : cancel ? 'stopping' : 'sending', stage);
    try {
      if (asking) {
        const latest = await loadReview(api, id);
        if (!alive) return;
        if (!sameReview(detail, latest) || !choices(latest)[stage]) {
          show('changed');
          return reload(latest);
        }
        return show('ask', stage);
      }
      const job = await (cancel ? cancelWork(api, tracked) : startWork(api, id, stage));
      if (!alive) return;
      if (!mine(job, id) || stageOf(job) !== stage || (cancel && job.id !== tracked)) {
        if (!cancel) uncertain = stage;
        return show(cancel ? 'cancelError' : 'unknown');
      }
      tracked = job.id;
      return apply(job, []);
    } catch (err) {
      if (asking) return show('offline');
      if (cancel) return show('cancelError');
      if (err?.status >= 400 && err.status < 500 && err.status !== 408) return show('refused');
      uncertain = stage;
      show('unknown');
    } finally {
      busy = false;
    }
  }

  return { refresh, press, cleanup() { alive = false; stop?.(); } };
}
