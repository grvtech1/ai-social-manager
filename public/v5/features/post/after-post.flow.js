// App v5 (UI3 D1a): the after-Post buttons as one small state machine. No DOM and no timers: the page calls press / submit / cancel / repeat
// on his clicks and draws state() when onChange says it changed. One request at a time; after a request that worked the page reads the video
// again (reload) and shows what the server says. A refusal leaves what was shown and offers Try again, once, on his press. A lost connection
// is different: the app may have done it, so the page reads the video first, says so, and offers Try again only if the post still looks as it did.
// Try again never re-sends a stored request: it finds the button again in the video as it is now and opens it as if he had pressed it.
import { STRINGS, fmt } from '../../strings/en.js';
import { afterPost } from '../../strings/en.after-post.js';
import { changeTimeCheck, timeDefaults, folderOf, afterWhy, isLost, PHONE_LIMITED } from './after-post.model.js';

const P = STRINGS.post;
const A = afterPost;
// How a button starts: 'time' = a form with a day and a time, 'confirm' = a question first, 'run' = the request at once.
const START = Object.freeze({ changeTime: 'time', chooseTime: 'time', tryAgain: 'run', checkPlatform: 'run', export: 'run', sendAgain: 'confirm', sendNew: 'confirm', postedMyself: 'confirm', notMine: 'confirm', cancelPost: 'confirm' });
// postedMyself also works with no post yet (postId null: a platform he posted to by hand before the app posted anything).
const NEEDS_POST = new Set(['tryAgain', 'sendAgain', 'sendNew', 'postedMyself', 'notMine', 'cancelPost', 'checkPlatform']);
const MOVES_TIME = new Set(['changeTime', 'chooseTime']);
const FIELDS = new Set(['date', 'time', 'url']);
const BLANK = Object.freeze({ date: '', time: '', url: '' });
export const IDLE = Object.freeze({ step: null, action: null, busy: false, error: '', failed: null, stale: false, input: BLANK, field: '', nudge: false, done: '', folder: '', focus: '', opener: null });

/** The words after a request that worked: { done, folder, error } (error when the server did nothing). */
function outcome(action, result, extra) {
  const name = P.platform[action.key] ?? '';
  switch (action.kind) {
    case 'changeTime':
    case 'chooseTime':
      return Number(result?.moved) > 0
        ? { done: [fmt(A.time.done, { when: extra.when }), extra.nudge ? A.time.nudge : ''].filter(Boolean).join(' '), folder: '', error: '' }
        : { done: '', folder: '', error: A.time.nothingMoved };
    case 'checkPlatform': return { done: fmt(A.checkPlatform.done, { name }), folder: '', error: '' };
    case 'tryAgain': return { done: fmt(A.tryAgain.done, { name }), folder: '', error: '' };
    case 'sendAgain': return { done: fmt(A.sendAgain.done, { name }), folder: '', error: '' };
    case 'sendNew': return { done: fmt(A.sendNew.done, { name }), folder: '', error: '' };
    case 'postedMyself': return { done: fmt(A.postedMyself.done, { name }), folder: '', error: '' };
    case 'notMine': return { done: A.notMine.done, folder: '', error: '' };
    case 'cancelPost': return { done: A.cancelPost.done, folder: '', error: '' };
    default: return { done: A.export.done, folder: folderOf(result?.dir), error: '' };
  }
}

/**
 * calls = afterApi(api); contentId = the video; reload() = read the video again (the page's own load); find(kind, key) = the button of that kind
 * on that platform in the video as it is now (an action, or null); context() = { tz, posts, approvalId } now (approvalId is sent with a hand-posted link and an export); phone() = this is a phone;
 * limited = the kinds the phone may not press (model PHONE_LIMITED); onChange(state) = redraw.
 */
export function createAfterPost({ calls, contentId, reload, find = () => null, context, now = Date.now, phone = () => false, limited = PHONE_LIMITED, onChange = () => {} }) {
  let st = IDLE;
  /** A new state without telling the page (what he types, a fresh read): the page redraws on its own after those. */
  const assign = (patch) => {
    st = Object.freeze({ ...st, ...patch, input: Object.freeze({ ...st.input, ...(patch.input ?? {}) }) });
    return st;
  };
  /** A new state and a redraw. The focus the state asks for is for this change only. */
  const set = (patch) => {
    assign({ focus: '', ...patch });
    onChange(st);
    return st;
  };
  const found = (kind, key) => {
    try { return find(kind, key ?? '') ?? null; } catch { return null; }
  };

  const send = (action, extra) => ({
    changeTime: () => calls.reschedule(contentId, extra.body),
    chooseTime: () => calls.reschedule(contentId, extra.body),
    tryAgain: () => calls.retryPost(action.postId),
    checkPlatform: () => calls.reconcilePost(action.postId),
    sendAgain: () => calls.retryPost(action.postId),
    sendNew: () => calls.retryPost(action.postId, { repeatOk: true }),
    postedMyself: () => calls.manualPost(contentId, { platform: action.key, url: extra.url, approvalId: context().approvalId }),
    notMine: () => calls.cancelPost(action.postId, { notOnAccount: true }),
    cancelPost: () => calls.cancelPost(action.postId),
    export: () => calls.exportPackage(contentId, context().approvalId),
  }[action.kind]());

  /** The request did not get an answer: read the video first, then say it may have gone through, and offer Try again only if nothing moved. */
  async function lostAnswer(action, input) {
    try {
      await reload();
    } catch {
      set({ busy: false, step: null, error: A.lostNoRefresh, failed: null, stale: true, focus: 'opener' });
      return;
    }
    const fresh = found(action.kind, action.key);
    // Still the same post, and (for a time) still the same time: a moved time shows as a new time on the post.
    const unchanged = Boolean(fresh) && fresh.postId === action.postId && (!MOVES_TIME.has(action.kind) || fresh.at === action.at);
    // Try again would send the post at once: after a lost answer it asks first (ask), as Send it again does.
    const failed = unchanged ? Object.freeze({ kind: action.kind, key: action.key ?? '', postId: action.postId, input, ask: action.kind === 'tryAgain' }) : null;
    set({ busy: false, step: null, error: A.mayHaveGone, stale: false, failed, focus: unchanged ? 'repeat' : 'opener' });
  }

  async function run(action, extra, input = BLANK) {
    if (st.busy) return;
    set({ busy: true, action, error: '', failed: null, done: '', folder: '', nudge: false });
    let result;
    try {
      result = await send(action, extra);
    } catch (err) {
      if (isLost(err)) return lostAnswer(action, input);
      set({ busy: false, step: null, error: afterWhy(err), failed: Object.freeze({ kind: action.kind, key: action.key ?? '', postId: action.postId, input, ask: false }), focus: 'repeat' }); // the server said no: nothing changed
      return;
    }
    try {
      await reload();
    } catch {
      set({ busy: false, step: null, error: A.savedNoRefresh, failed: null, stale: true, focus: 'opener' }); // it was done: sending it again could post it twice
      return;
    }
    set({ busy: false, step: null, failed: null, stale: false, field: '', input: BLANK, focus: 'opener', ...outcome(action, result, extra) });
  }

  /**
   * A button was pressed (or asked for again, with what he had typed). Nothing happens while a request is on its way, a question is open or the page
   * is out of date. ask = Try again opens a question first instead of sending the post at once.
   */
  async function press(action, { input = null, ask = false } = {}) {
    if (st.busy || st.step || st.stale || !action || !Object.hasOwn(START, action.kind)) return;
    if (NEEDS_POST.has(action.kind) && !action.postId && !(action.kind === 'postedMyself' && action.postId === null)) return;
    if (action.kind === 'postedMyself' && !action.key) return;
    const opener = Object.freeze({ kind: action.kind, key: action.key ?? '' });
    if (phone() && limited.includes(action.kind)) {
      set({ step: null, action: null, opener, error: A.laptopOnly, failed: null, done: '', folder: '', focus: 'opener' });
      return;
    }
    const start = (ask || action.ask) && action.kind === 'tryAgain' ? 'confirm' : START[action.kind]; // action.ask: a missed post
    if (start === 'run') { set({ opener }); return run(action, null); }
    const open = { step: start, action, opener, error: '', failed: null, done: '', folder: '', nudge: false };
    if (start === 'time') {
      const d = timeDefaults({ at: action.at, tz: context().tz, now: now() });
      set({ ...open, field: 'date', input: { date: input?.date || d.date, time: input?.time || d.time, url: '' }, focus: 'field' });
    } else {
      set({ ...open, field: '', input: { ...BLANK, ...(input ?? {}) }, focus: 'confirm' });
    }
  }

  /** His answer to the open form or question: the day and time ({ date, time }), the link ({ url }), or nothing. What is not given is what he typed so far. */
  async function submit(given = {}) {
    if (st.busy || !st.step || !st.action) return;
    const action = st.action;
    const pick = (name) => String(given[name] ?? st.input[name] ?? '');
    if (st.step === 'time') {
      const { tz, posts } = context();
      const typed = { date: pick('date'), time: pick('time') };
      const check = changeTimeCheck({ ...typed, tz, now: now(), posts, contentId });
      if (!check.ok) { set({ error: check.message, field: check.field, input: typed, focus: 'field' }); return; }
      assign({ input: typed }); // what he sees in the form is what the busy redraw shows
      return run(action, check, st.input);
    }
    if (action.kind === 'postedMyself') {
      const typed = pick('url');
      const url = typed.trim();
      if (!url) { set({ error: A.postedMyself.need, field: 'url', input: { url: typed }, focus: 'field' }); return; }
      assign({ input: { url: typed } });
      return run(action, { url }, st.input);
    }
    return run(action, null, st.input);
  }

  /** What he types in the open form or question is kept here, so a redraw never loses it. Silent: the field already shows it. */
  function typed(field, value) {
    if (!st.step || !FIELDS.has(field)) return st;
    return assign({ input: { [field]: String(value ?? '') } });
  }

  /**
   * The page just read the video again (no request here). A question or form that is open is kept, with his words, and tied to the post as the new
   * read has it; if that post no longer offers it, the question is closed and says so. A Try again whose button is gone is dropped, and a page
   * that was out of date is trusted again. Not while a request is on its way: its own answer comes next. The page redraws after this.
   */
  function refresh() {
    if (st.busy) return st;
    const patch = {};
    if (st.stale) Object.assign(patch, { stale: false, error: '' });
    if (st.failed && !found(st.failed.kind, st.failed.key)) Object.assign(patch, { failed: null, error: '' });
    if (st.step && st.action) {
      const fresh = found(st.action.kind, st.action.key);
      if (!fresh || fresh.postId !== st.action.postId) Object.assign(patch, { step: null, action: null, error: A.changed, field: '', input: BLANK, focus: 'opener' });
      else if (fresh.at !== st.action.at) patch.action = fresh;
    }
    return Object.keys(patch).length ? assign({ focus: '', ...patch }) : st;
  }

  /** Closes the open form or question; nothing was sent. Not while a request is on its way. */
  function cancel() {
    if (st.busy || !st.step) return;
    set({ step: null, action: null, error: '', field: '', input: BLANK, focus: 'opener' });
  }

  /**
   * After a failure, on his press only: the button is found again in the video as it is now and opens as if he had pressed it, with what he typed.
   * The stored action is never used. A Try again that would send a post at once asks first when the answer was lost, or when the button is now
   * for another post than the one he pressed.
   */
  async function repeat() {
    if (st.busy || st.step || !st.failed) return;
    const { kind, key, postId, input, ask } = st.failed;
    const fresh = found(kind, key);
    if (!fresh) { set({ failed: null, error: '', focus: 'opener' }); return; } // the post moved on: nothing to ask again
    return press(fresh, { input, ask: ask || fresh.postId !== postId });
  }

  return Object.freeze({ state: () => st, press, submit, typed, refresh, cancel, repeat });
}
