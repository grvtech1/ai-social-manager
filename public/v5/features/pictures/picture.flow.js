// UI3 step 9 (S2): the decision flow of one picture post as a small state machine. No DOM and no timers. A press either opens a question (Post, Reject,
// Send to Facebook again) or sends ONE request (Approve, Mark as posted); nothing public is sent without the question first, and nothing at all
// without a press. After every send the post is read again, and "done" is said only when that reading shows it. A lost reply holds everything
// (the same rule as Post for videos): no button, question or resend until the page is opened again. A clear refusal is shown in the server's words.
import { lostReply } from '../../core/write-guard.js';
import { WRITE } from '../../strings/en.write.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { callFor, decide, markChoice } from './picture.decide.model.js';
import { isPosted } from './picture.rows.model.js';
import { pictureModel } from './picture.model.js';

const REASON_MAX = 300; // what the server keeps of a reason (store.js rejectImagePost)
const PUBLIC = new Set(['post', 'again']); // the sends that reach a platform: their lost reply says "check each platform"
export const IDLE = Object.freeze({ ask: null, busy: '', error: '', done: '', hold: '', reason: '', off: Object.freeze([]), focus: '' });
const answered = (err) => err?.status >= 400;

/** calls = picturesApi(...); detail() = the last reading; reload() = read again (throws when it cannot); onChange(state) = draw. */
/** The server's 409 for a post that changed since the version on his screen (src/imageposts/seen.js). */
export const seenConflict = (err) => err?.status === 409 && /changed since you looked/i.test(String(err.message ?? ''));

export function createFlow({ calls, detail, reload, onChange = () => {}, block = () => '' }) {
  let st = IDLE;
  const assign = (patch) => { st = Object.freeze({ ...st, ...patch }); return st; };
  /** A new state and a redraw. The focus the state asks for is for this change only. */
  const set = (patch) => { assign({ focus: '', ...patch }); onChange(st); return st; };
  const choices = () => decide(detail(), pictureModel(detail()), { off: st.off, held: st.hold, busy: st.busy, blocked: block() });
  const changed = () => set({ ask: null, error: PIC.error.changed, focus: 'error' });
  const same = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);

  /** Is the open question still the one the post offers? */
  function stillOffered(ask) {
    const c = choices();
    if (ask.kind === 'post') return Boolean(c.main) && c.main.key === 'post' && !c.main.disabled && same(c.main.platforms, ask.platforms);
    if (ask.kind === 'reject') return c.reject;
    return c.again !== null && c.again.sentAt === ask.sentAt;
  }

  async function send(kind, run, doneText, shows) {
    set({ busy: kind, ask: null, error: '', done: '' });
    let failure = null;
    try { await run(); } catch (err) { failure = err ?? new Error(''); }
    const hold = PUBLIC.has(kind) ? WRITE.postUnknown : WRITE.unknown;
    if (failure && lostReply(failure)) {
      await reload().catch(() => {});
      set({ busy: '', hold, focus: 'status' });
      return;
    }
    let read = true;
    try { await reload(); } catch { read = false; }
    if (failure) {
      set({ busy: '', error: seenConflict(failure) ? PIC.error.changed : fmt(PIC.error.failed, { why: whyText(failure) }), focus: 'error' });
      return;
    }
    if (!read) { set({ busy: '', hold: PUBLIC.has(kind) ? WRITE.postSaved : PIC.error.unread, focus: 'status' }); return; }
    if (shows && !shows(detail())) { set({ busy: '', error: PIC.done.notShown, focus: 'error' }); return; }
    set({ busy: '', done: doneText, reason: '', focus: 'status' });
  }

  async function press(kind) {
    if (st.busy || st.hold || st.ask) return;
    const c = choices();
    if (kind === 'approve' && c.main?.key === 'approve' && !c.main.disabled) { await send('approve', calls.approve, PIC.done.approved, (d) => d.state === 'approved'); return; }
    if (kind === 'post' && c.main?.key === 'post' && !c.main.disabled) { set({ ask: { kind: 'post', platforms: [...c.main.platforms] }, error: '', done: '', focus: 'ask' }); return; }
    if (kind === 'reject' && c.reject) { set({ ask: { kind: 'reject' }, error: '', done: '', focus: 'ask' }); return; }
    if (kind === 'again' && c.again) { set({ ask: { kind: 'again', sentAt: c.again.sentAt }, error: '', done: '', focus: 'ask' }); }
  }

  /** What he types in the reason box, kept so a redraw never loses it. Silent: the box already shows it. */
  const typed = (value) => (st.ask?.kind === 'reject' ? assign({ reason: String(value ?? '') }) : st);

  function cancel() {
    if (st.busy || !st.ask) return;
    set({ ask: null, error: '', focus: 'opener' });
  }

  /** His answer to the open question. */
  async function confirm() {
    const ask = st.ask;
    if (st.busy || st.hold || !ask) return;
    if (!stillOffered(ask)) { changed(); return; }
    if (ask.kind === 'post') { await send('post', calls[callFor(ask.platforms)], PIC.done.posting); return; }
    if (ask.kind === 'again') { await send('again', () => calls.sendFacebookAgain(ask.sentAt), PIC.done.again); return; }
    const reason = st.reason.trim().slice(0, REASON_MAX);
    if (!reason) { set({ error: PIC.ask.rejectNeed, focus: 'field' }); return; }
    await send('reject', () => calls.reject(reason), PIC.done.rejected, (d) => d.state === 'rejected');
  }

  /** "I posted it myself": one request for one place, with an optional https link. */
  async function mark(input) {
    if (st.busy || st.hold || st.ask) return;
    const check = markChoice(input, choices().markable);
    if (!check.ok) { set({ error: check.error, focus: 'error' }); return; }
    await send('mark', () => calls.markPosted(check.platform, check.url), PIC.done.marked, (d) => isPosted(d, check.platform));
  }

  /** A place switched on or off for Post. Only a place that can be posted to has a switch. */
  function toggle(key) {
    if (st.busy || st.hold) return st;
    if (!choices().rows?.some((r) => r.key === key && r.canPost)) return st;
    return set({ off: st.off.includes(key) ? st.off.filter((k) => k !== key) : [...st.off, key], focus: `place:${key}` });
  }

  /** The page read the post again (a poll). Not while a press is on its way: its own report comes next. A question the post no longer offers closes. */
  function refresh() {
    if (st.busy) return st;
    if (st.ask && !stillOffered(st.ask)) return changed();
    return assign({ focus: '' });
  }

  return Object.freeze({ state: () => st, choices, press, typed, cancel, confirm, mark, toggle, refresh });
}
