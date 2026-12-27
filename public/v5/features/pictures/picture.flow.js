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
import { MAKE } from '../../strings/en.pictures-make.js';
import { MORE } from '../../strings/en.pictures-more.js';
import { AGAIN, askOf, bodyAgain, isAsAsked } from './again.model.js';
import { newModel, NOTE_MAX } from './new.model.js';
import { storyGone } from './new.flow.js';

const REASON_MAX = 300; // what the server keeps of a reason (store.js rejectImagePost)
const PUBLIC = new Set(['post', 'again']); // the sends that reach a platform: their lost reply says "check each platform"
export const IDLE = Object.freeze({ ask: null, busy: '', error: '', done: '', hold: '', reason: '', off: Object.freeze([]), focus: '', way: '', again: AGAIN });
const answered = (err) => err?.status >= 400;

/** The server's 409 for a post that changed since the version on his screen (src/imageposts/seen.js). */
export const seenConflict = (err) => err?.status === 409 && /changed since you looked/i.test(String(err.message ?? ''));

/**
 * calls = picturesApi(...) with drawAgain, writeAgain and options; detail() = the last reading; reload() = read again (throws when it cannot);
 * onChange(state, part) = draw ('again' = only the looks in the open question); go(id) = open the new post that took this one's place.
 */
export function createFlow({ calls, detail, reload, onChange = () => {}, block = () => '', go = () => {} }) {
  let st = IDLE;
  const assign = (patch) => { st = Object.freeze({ ...st, ...patch }); return st; };
  /** A new state and a redraw. The focus the state asks for is for this change only. */
  const set = (patch) => { assign({ focus: '', way: '', ...patch }); onChange(st); return st; };
  const choices = () => decide(detail(), pictureModel(detail()), { off: st.off, held: st.hold, busy: st.busy, blocked: block() });
  const changed = () => set({ ask: null, error: PIC.error.changed, focus: 'error' });
  const same = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);

  /** Is the open question still the one the post offers? */
  function stillOffered(ask) {
    const c = choices();
    if (ask.kind === 'post') return Boolean(c.main) && c.main.key === 'post' && !c.main.disabled && same(c.main.platforms, ask.platforms);
    if (ask.kind === 'reject') return c.reject;
    if (ask.kind === 'rewrite') return (Boolean(c.rewrite) || c.main?.key === 'rewrite') && isAsAsked(ask, detail());
    return c.again !== null && c.again.sentAt === ask.sentAt;
  }

  async function send(kind, run, doneText, shows) {
    set({ busy: kind, ask: null, error: '', done: '' });
    let [failure, out] = [null, null];
    try { out = await run(); } catch (err) { failure = err ?? new Error(''); }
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
    set({ busy: '', done: typeof doneText === 'function' ? doneText(out) : doneText, reason: '', focus: 'status' });
  }

  const again = (patch) => assign({ again: Object.freeze({ ...st.again, ...patch }) });

  /** The looks for "Write it again", read when the question opens. Without them he can still keep the look and say what should change. */
  async function readLooks() {
    if (st.again.options) return;
    again({ options: newModel(await calls.options().catch(() => null)) });
    if (st.ask?.kind === 'rewrite') onChange(st, 'again');
  }

  /** The one request that puts a NEW post in this one's place. When it is refused the old post is still there: the server does both or neither.
   * The post is read once more right before: one he approved or changed in another tab is not set aside by a question he answered about the old one. */
  async function writeAgain(ask) {
    set({ busy: 'rewrite', ask: null, error: '', done: '' });
    try { await reload(); } catch (err) { set({ busy: '', error: fmt(PIC.error.failed, { why: whyText(err) }), focus: 'error' }); return; }
    if (!isAsAsked(ask, detail())) { set({ busy: '', error: PIC.error.changed, focus: 'error' }); return; }
    let [id, failure] = [null, null];
    try { id = await calls.writeAgain(bodyAgain(st.again)); } catch (err) { failure = err ?? new Error(''); }
    if (id) { go(id); return; } // still busy: nothing more is pressed here while the new post opens
    await reload().catch(() => {});
    if (!failure || lostReply(failure)) { set({ busy: '', hold: MAKE.again.hold, way: 'list', focus: 'status' }); return; }
    const gone = storyGone(failure);
    set({ busy: '', error: gone ? MAKE.again.storyGone : fmt(PIC.error.failed, { why: whyText(failure) }), way: gone ? 'new' : '', focus: 'error' });
  }

  async function press(kind) {
    if (st.busy || st.hold || st.ask) return;
    const c = choices();
    if (kind === 'redraw' && c.main?.key === 'redraw' && !c.main.disabled) { await send('redraw', calls.drawAgain, MAKE.draw.done, (d) => Boolean(d.job) || d.state === 'review'); return; }
    if (kind === 'rewrite' && (c.rewrite || (c.main?.key === 'rewrite' && !c.main.disabled))) {
      if (block()) { set({ error: block(), done: '', focus: 'error' }); return; } // words on their way to the app: first those
      set({ ask: askOf(detail()), error: '', done: '', focus: 'ask' });
      await readLooks();
      return;
    }
    if (kind === 'approve' && c.main?.key === 'approve' && !c.main.disabled) { await send('approve', calls.approve, PIC.done.approved, (d) => d.state === 'approved'); return; }
    if (kind === 'anyway' && c.main?.anyway) { await send('approve', calls.approveSmall, PIC.done.approved, (d) => d.state === 'approved'); return; }
    if (kind === 'export' && c.main?.key === 'export' && !c.main.disabled) { await send('export', calls.exportSingle, (out) => fmt(MORE.single.exported, { dir: out?.dir ?? '' })); return; }
    if (kind === 'post' && c.main?.key === 'post' && !c.main.disabled) { set({ ask: { kind: 'post', platforms: [...c.main.platforms] }, error: '', done: '', focus: 'ask' }); return; }
    if (kind === 'reject' && c.reject) { set({ ask: { kind: 'reject' }, error: '', done: '', focus: 'ask' }); return; }
    if (kind === 'again' && c.again) { set({ ask: { kind: 'again', sentAt: c.again.sentAt }, error: '', done: '', focus: 'ask' }); }
  }

  /** What he types in the box of the open question, kept so a redraw never loses it. Silent: the box already shows it. */
  function typed(value) {
    const words = String(value ?? '');
    if (st.ask?.kind === 'rewrite') return again({ text: words.slice(0, NOTE_MAX) });
    return st.ask?.kind === 'reject' ? assign({ reason: words }) : st;
  }

  /** The look of the new post. Picking is silent (the radio button shows it); opening the covers draws only their place in the question. */
  const look = (id) => again({ look: id });
  function looks() {
    if (st.ask?.kind !== 'rewrite') return;
    again({ looksOpen: true });
    onChange(st, 'again');
  }

  function cancel() {
    if (st.busy || !st.ask) return;
    set({ ask: null, error: '', focus: 'opener' });
  }

  /** His answer to the open question. */
  async function confirm() {
    const ask = st.ask;
    if (st.busy || st.hold || !ask) return;
    if (!stillOffered(ask)) { changed(); return; }
    if (ask.kind === 'rewrite') { await writeAgain(ask); return; }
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

  return Object.freeze({ state: () => st, choices, press, typed, look, looks, cancel, confirm, mark, toggle, refresh });
}
