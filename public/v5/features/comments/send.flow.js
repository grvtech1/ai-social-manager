// App v5 Comments: sending one reply. Eight seconds to stop it, then exactly one save and one send request, then watching the job.
// Nothing here retries a write: a lost answer is reported as "uncertain" and he checks the platform. No DOM; the clock is handed in.
import { lostReply } from '../../core/write-guard.js';

export const SEND_DELAY_MS = 8_000;
export const WATCH_MS = 2_000;
export const WATCH_TRIES = 30;
const LATE_MS = 5_000; // a timer this late means the page was asleep (a locked phone): nothing is sent on waking

const ALREADY_SENT = /already sent/i;
const browserClock = () => ({ now: () => Date.now(), setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (t) => globalThis.clearTimeout(t) });

/**
 * api: createCommentsApi(); emit(event): { type, id, item, text, reason?, lastJobId? } with type one of
 * waiting, undone, asleep, sending, queued, sent, held, slow, notSent, uncertain, check, lostSave, answered.
 */
export function createSendFlow({ api, clock = browserClock(), emit = () => {} }) {
  const entries = new Map(); // id -> { item, text, confirm, phase: 'wait' | 'sending' | 'watching', endsAt, left, timer, paused }
  const tell = (type, entry, more = {}) => emit({ type, id: entry.item.id, item: entry.item, text: entry.text, ...more });
  const arm = (entry) => {
    entry.endsAt = clock.now() + entry.left;
    entry.timer = clock.setTimeout(() => commit(entry), entry.left);
  };
  const sleep = (ms) => new Promise((resolve) => clock.setTimeout(resolve, ms));
  const end = (type, entry, more) => { entries.delete(entry.item.id); tell(type, entry, more); };

  /** false when this comment already has a reply on its way: pressing twice changes nothing. */
  function start(item, text, { confirm = false } = {}) {
    if (entries.has(item.id)) return false;
    const entry = { item, text, confirm, phase: 'wait', left: SEND_DELAY_MS, endsAt: 0, timer: null, paused: false };
    entries.set(item.id, entry);
    arm(entry);
    tell('waiting', entry);
    return true;
  }

  /** 'undone' (nothing was sent), 'late' (the request has left) or 'none'. */
  function undo(id) {
    const entry = entries.get(id);
    if (!entry) return 'none';
    if (entry.phase !== 'wait') return 'late';
    clock.clearTimeout(entry.timer);
    end('undone', entry);
    return 'undone';
  }

  function refused(entry, err, { saved }) {
    const reason = String(err?.message ?? err);
    if (err?.status === 409 && ALREADY_SENT.test(reason)) return end('answered', entry);
    if (err?.status === 409) return end('check', entry, { reason, lastJobId: err.details?.lastJobId ?? null });
    if (lostReply(err)) return end(saved ? 'uncertain' : 'lostSave', entry, { reason });
    return end('notSent', entry, { reason });
  }

  function failed(entry, job) {
    if (job.result?.delivery === 'ambiguous') return end('check', entry, { reason: job.last_error ?? '', lastJobId: job.id ?? null });
    return end('notSent', entry, { reason: job.last_error ?? '' });
  }

  async function watch(entry, job) {
    let state = job;
    for (let i = 0; i <= WATCH_TRIES; i += 1) {
      if (state?.status === 'succeeded') return end('sent', entry);
      if (state?.status === 'failed' || state?.status === 'cancelled') return failed(entry, state);
      if (state?.status === 'paused') return end('held', entry);
      if (i === WATCH_TRIES) break;
      await sleep(WATCH_MS);
      try { state = await api.job(job.id); } catch { state = null; } // not knowing is not a failure: look again
    }
    return end('slow', entry);
  }

  async function commit(entry) {
    if (entries.get(entry.item.id) !== entry || entry.phase !== 'wait') return undefined;
    if (clock.now() - entry.endsAt > LATE_MS) return end('asleep', entry);
    entry.phase = 'sending';
    tell('sending', entry);
    try {
      // A reply the server holds as "sending" (the app was interrupted) is already approved and accepts no change.
      if (entry.item.status !== 'sending') await api.saveReply(entry.item.id, entry.text);
    } catch (err) {
      return refused(entry, err, { saved: false });
    }
    let job;
    try {
      job = await api.send(entry.item.id, entry.confirm ? { confirmNotPosted: entry.item.lastSendJobId ?? true } : undefined);
    } catch (err) {
      return refused(entry, err, { saved: true });
    }
    entry.phase = 'watching';
    tell('queued', entry);
    return watch(entry, job);
  }

  return Object.freeze({
    start,
    undo,
    /** { phase, seconds } of a comment's reply, or null. */
    state(id) {
      const e = entries.get(id);
      if (!e) return null;
      const left = e.paused ? e.left : Math.max(0, e.endsAt - clock.now());
      return { phase: e.phase, seconds: Math.ceil(left / 1000), left, name: e.item.author, text: e.text };
    },
    /** The ids whose 8 seconds are running, oldest first. */
    waiting: () => [...entries.values()].filter((e) => e.phase === 'wait').map((e) => e.item.id),
    /** The ids whose reply has not reached the server yet: still counting, or the request is out. */
    unfinished: () => [...entries.values()].filter((e) => e.phase !== 'watching').map((e) => e.item.id),
    /** While he is asked whether to leave, the seconds stand still. */
    pause() {
      for (const e of entries.values()) {
        if (e.phase !== 'wait' || e.paused) continue;
        clock.clearTimeout(e.timer);
        e.left = Math.max(0, e.endsAt - clock.now());
        e.paused = true;
      }
    },
    resume() {
      for (const e of entries.values()) if (e.paused) { e.paused = false; arm(e); }
    },
    /** Leaving the screen: what has not left yet is not sent. -> the ids it stopped. */
    cancelAll() {
      return [...entries.values()].filter((e) => e.phase === 'wait').map((e) => { undo(e.item.id); return e.item.id; });
    },
  });
}
