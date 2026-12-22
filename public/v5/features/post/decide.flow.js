// App v5 (UI3 D1b): Reject and Cancel video as a small state machine. No DOM and no timers. A press only opens a question; submit sends
// one request, then ALWAYS reads the video again, and says it is done only when that reading shows it. A failure shows the server's words
// (a 4xx: it said no) or that the change may still go through (no answer, or the app failed); it is never sent again by itself.
// Reject is offered only while no job of the video is waiting or running: asked after every reading, and once more before it is sent.
import { decide as D } from '../../strings/en.decide.js';
import { afterWhy } from './after-post.model.js';
import { videoChoices, showsDone, sentNote, jobsBusy } from './decide.model.js';

const KINDS = new Set(['reject', 'cancel']);
const REASON_MAX = 500;
export const IDLE = Object.freeze({ step: null, busy: false, error: '', reason: '', done: '', stale: false, focus: '', opener: '', jobs: null });
const answered = (err) => err?.status >= 400 && err?.status < 500;

/**
 * calls = decideApi(api, id); reload() = read the video again (throws when it cannot); detail() = that reading (GET /api/content/:id);
 * blocked() = something else on the screen is on its way; onChange(state) = redraw; onJobs(state) = redraw the buttons only (the job
 * list came; the status line stays as it is). jobs in the state: null (not read yet) | 'idle' | 'busy' | 'unknown'.
 */
export function createDecide({ calls, contentId, reload, detail, blocked = () => false, onChange = () => {}, onJobs = onChange }) {
  let st = IDLE;
  let asked = 0; // only the newest job read counts
  const assign = (patch) => { st = Object.freeze({ ...st, ...patch }); return st; };
  /** A new state and a redraw. The focus the state asks for is for this change only. */
  const set = (patch) => { assign({ focus: '', ...patch }); onChange(st); return st; };
  const offered = (kind) => videoChoices(detail())[kind] === true;

  const readJobs = async () => {
    try { return jobsBusy(await calls.jobs(), contentId) ? 'busy' : 'idle'; } catch { return 'unknown'; }
  };

  async function checkJobs() {
    const mine = ++asked;
    const jobs = await readJobs();
    if (mine !== asked) return;
    if (!st.busy && st.step === 'reject' && jobs !== 'idle') { set({ jobs, step: null, error: D.jobs[jobs], focus: 'error' }); return; }
    onJobs(assign({ jobs, focus: '' }));
  }

  async function press(kind) {
    if (st.busy || st.step || st.stale || !KINDS.has(kind) || !offered(kind)) return;
    if (kind === 'reject' && st.jobs && st.jobs !== 'idle') return;
    if (blocked()) { set({ opener: kind, error: D.busyElsewhere, focus: 'error' }); return; }
    set({ step: kind, opener: kind, error: '', done: '', focus: 'confirm' });
  }

  /** What he types in the reason box, kept so a redraw never loses it. Silent: the box already shows it. */
  const typed = (value) => (st.step === 'reject' ? assign({ reason: String(value ?? '') }) : st);

  function cancel() {
    if (st.busy || !st.step) return;
    set({ step: null, error: '', reason: '', focus: 'opener' });
  }

  async function send(kind, reason) {
    set({ busy: true, error: '' });
    let failure = null;
    try {
      await (kind === 'reject' ? calls.reject(reason) : calls.cancel());
    } catch (err) {
      failure = err ?? new Error('');
    }
    try {
      await reload();
    } catch {
      set({ busy: false, step: null, stale: true, error: failure && answered(failure) ? `${afterWhy(failure)} ${D.unread}` : D.unread, focus: 'error' });
      return;
    }
    if (showsDone(kind, detail())) {
      const note = sentNote(videoChoices(detail()).sentTo);
      set({ busy: false, step: null, reason: '', done: [D[kind].done, note].filter(Boolean).join(' '), focus: 'status' });
      return;
    }
    const error = !failure ? D.notShown : answered(failure) ? afterWhy(failure) : D.maybe;
    set({ busy: false, step: null, error, focus: 'error' });
  }

  async function submit(value) {
    if (st.busy || !st.step) return;
    const kind = st.step;
    const reason = String(value ?? st.reason).trim().slice(0, REASON_MAX);
    if (blocked()) { set({ error: D.busyElsewhere, focus: 'confirm' }); return; }
    if (!offered(kind)) { set({ step: null, error: D.changed, focus: 'error' }); return; }
    if (kind === 'reject' && !reason) { set({ error: D.reject.need, focus: 'field' }); return; }
    if (kind === 'reject') {
      set({ busy: true, error: '' });
      const jobs = await readJobs(); // a job may have started since the screen was read
      if (jobs !== 'idle') { set({ busy: false, step: null, jobs, error: D.jobs[jobs], focus: 'error' }); return; }
    }
    await send(kind, reason);
  }

  /** The page read the video again (the page redraws after this). Not while a request is on its way: its own report comes next. */
  function refresh() {
    if (st.busy) return st;
    const gone = st.step && !offered(st.step);
    const old = st.stale || st.error === D.busyElsewhere; // a sentence about a reading or a change that is over
    return assign({ focus: '', done: '', stale: false, error: gone ? D.changed : old ? '' : st.error, step: gone ? null : st.step });
  }

  /** Another change on the screen has ended: the sentence that said to wait for it goes. */
  const settled = () => (st.error === D.busyElsewhere ? set({ error: '' }) : st);

  /** The page could not read the video after a change made elsewhere on it (Approve): nothing more is offered until it is opened again. */
  const lost = () => set({ step: null, stale: true, error: D.unread, focus: 'error' });

  return Object.freeze({ state: () => st, press, typed, submit, cancel, refresh, settled, lost, checkJobs });
}
