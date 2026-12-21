// App v5 (UI3 Settings slice B1): what the Safety panel does, with no DOM in it (so the rules run under node --test).
//   - It reads the state of the app (GET /api/ops) and shows only that. After EVERY change it reads the state again: the value pressed is never
//     trusted. If that read fails the state is unknown and the page says so; it never keeps showing the old value as if it were true.
//   - A stop and a release first open a confirm (the page starts focus on Cancel); nothing is sent until it is confirmed. A pause acts at once.
//   - While the state is not known (being read, or unreadable) the stop stays reachable: it sends only { on: true }, which is safe to repeat and allowed
//     from a phone, and the state is read again after it. A release, a resume or an un-pause needs the state first and can never be built without it.
//   - One request at a time: a second press while one runs does nothing (so a double click sends one request).
//   - A phone may stop and pause; a release or a resume is never built, so nothing is sent (safety.model.js requestOf).
//   - No timers: nothing resumes, retries or undoes by itself. A release or a resume is always somebody's own press.
// Every message comes from a code or from the state read back; the app's own words are never shown.
import { safety as S } from '../../strings/en.safety.js';
import { stopPlan, pausePlan, requestOf, readOps, errorKind, saidOf, PAUSE_KEYS } from './safety.model.js';
import { loadOps, sendChange } from './safety.api.js';

// A stale page needs Reload page (reading again would only meet the same refusal); the other failures can be tried again.
const RETRY = new Set(['offline', 'other', 'unread', 'readFailed']);
const say = (kind, tone = 'error', text = S.errors[kind]) => Object.freeze({ tone, kind, text, retry: tone === 'error' && RETRY.has(kind), reload: tone === 'error' && kind === 'stale' });

/**
 * createSafetyController({ request, phone, onPhone }): request(method, path, body) is the Settings screen's request function; phone() says
 * whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop only" (the page then limits itself too).
 * Returns { state, subscribe, load, askStop, cancelConfirm, confirmStop, togglePause, destroy }.
 */
export function createSafetyController({ request, phone = () => false, onPhone = () => {} }) {
  let state = Object.freeze({ phase: 'idle', ops: null, busy: null, confirm: null, message: null });
  let alive = true;
  let reads = 0; // the newest read wins: an older, slower answer is dropped
  const listeners = new Set();

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };

  /** The state read from the app ({ ops }), or { ops: null, kind } (unreadable or damaged; kind = errorKind), or { stale: true } (overtaken by a newer read). */
  async function read() {
    reads += 1;
    const mine = reads;
    try {
      const ops = readOps(await loadOps(request));
      return mine === reads ? { ops, kind: 'other' } : { stale: true };
    } catch (err) {
      return mine === reads ? { ops: null, kind: errorKind(err) } : { stale: true };
    }
  }

  /** What a read leaves behind: a confirm that no longer fits the state is closed. */
  const fitted = (ops, confirm) => (confirm && (confirm.kind === 'release') !== ops.stopped ? null : confirm);

  async function load() {
    set(state.ops ? { busy: 'read', message: null } : { phase: 'loading', message: null });
    const got = await read();
    if (got.stale) return;
    if (!got.ops) {
      // a stop confirm still fits an unknown state; a release confirm does not
      set({ phase: 'failed', ops: null, busy: null, confirm: state.confirm?.kind === 'stop' ? state.confirm : null, message: got.kind === 'stale' ? say('stale') : say('readFailed', 'error', S.readFailed) });
      return;
    }
    set({ phase: 'ready', ops: got.ops, busy: null, confirm: fitted(got.ops, state.confirm), message: null });
  }

  /** Does the state read back show what was asked for? */
  const matches = (ops, plan) => (plan.kind === 'stop' ? ops.stopped : plan.kind === 'release' ? !ops.stopped : ops.paused[plan.key] === plan.nextPaused);

  async function act(plan, busy) {
    const req = requestOf(plan);
    if (!req) { set({ confirm: null, message: say('laptop') }); return; } // not allowed here: nothing is sent
    set({ busy, confirm: null, message: null });
    let failure = null;
    try {
      await sendChange(request, req);
    } catch (err) {
      failure = errorKind(err);
      if (failure === 'laptop' && alive) onPhone(); // a late answer never reaches a page that was left
    }
    const got = await read(); // never trust the pressed value: ask the app what is true now
    if (got.stale) { set({ busy: null }); return; } // a newer read took over and draws the state; this press is finished
    if (!got.ops) { set({ phase: 'failed', ops: null, busy: null, message: say(failure === 'laptop' ? 'laptop' : failure === 'stale' || got.kind === 'stale' ? 'stale' : 'unread') }); return; }
    const message = failure ? say(failure) : matches(got.ops, plan) ? say(plan.kind, 'ok', saidOf(plan.kind, plan.name)) : say('changedElsewhere', 'info', S.said.changedElsewhere);
    set({ phase: 'ready', ops: got.ops, busy: null, message });
  }

  const ready = () => alive && state.phase === 'ready' && state.ops && !state.busy;

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load,
    /**
     * Stop or Release was pressed: a confirm opens (a release on a phone says "only on the laptop" and opens nothing). While the state is not known
     * it is always a stop (the safe one): a release needs to know that posting is stopped.
     */
    askStop() {
      if (!alive || state.busy) return;
      const plan = stopPlan({ stopped: state.ops ? state.ops.stopped : false, phone: phone() });
      if (!plan.allowed) { set({ message: say('laptop') }); return; }
      set({ confirm: Object.freeze({ kind: plan.kind }), message: null });
    },
    cancelConfirm() { if (alive && state.confirm && !state.busy) set({ confirm: null }); },
    /** The confirm was confirmed. The plan is made again from the kind that was asked and the phone rule of now. */
    async confirmStop() {
      if (!alive || state.busy || !state.confirm) return;
      const kind = state.confirm.kind;
      if (!state.ops && kind !== 'stop') return; // an unknown state never releases
      await act(stopPlan({ stopped: kind === 'release', phone: phone() }), 'stop');
    },
    /** A pause switch was pressed (acts at once). */
    async togglePause(key) {
      if (!ready() || typeof key !== 'string' || !PAUSE_KEYS.includes(key)) return;
      const plan = pausePlan({ key, paused: state.ops.paused[key], phone: phone() });
      if (!plan?.allowed) { set({ message: say('laptop') }); return; }
      await act(plan, key);
    },
    destroy() { alive = false; listeners.clear(); },
  });
}
