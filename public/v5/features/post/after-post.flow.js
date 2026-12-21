// App v5 (UI3 D1a): the after-Post buttons as one small state machine. No DOM and no timers: the page calls press / submit / cancel / repeat
// on his clicks and draws state() when onChange says it changed. One request at a time; after a request that worked the page reads the video
// again (reload) and shows what the server says; a refusal or a network failure leaves what was shown and offers Try again, once, on his press.
import { STRINGS, fmt } from '../../strings/en.js';
import { afterPost } from '../../strings/en.after-post.js';
import { changeTimeCheck, timeDefaults, folderOf, afterWhy, PHONE_LIMITED } from './after-post.model.js';

const P = STRINGS.post;
const A = afterPost;
// How a button starts: 'time' = a form with a day and a time, 'confirm' = a question first, 'run' = the request at once.
const START = Object.freeze({ changeTime: 'time', chooseTime: 'time', tryAgain: 'run', export: 'run', sendAgain: 'confirm', postedMyself: 'confirm', notMine: 'confirm', cancelPost: 'confirm' });
const NEEDS_POST = new Set(['tryAgain', 'sendAgain', 'postedMyself', 'notMine', 'cancelPost']);
const BLANK = Object.freeze({ date: '', time: '', url: '' });
export const IDLE = Object.freeze({ step: null, action: null, busy: false, error: '', failed: null, input: BLANK, field: '', nudge: false, done: '', folder: '', focus: '', opener: null });

/** The words after a request that worked: { done, folder, error } (error when the server did nothing). */
function outcome(action, result, extra) {
  const name = P.platform[action.key] ?? '';
  switch (action.kind) {
    case 'changeTime':
    case 'chooseTime':
      return Number(result?.moved) > 0
        ? { done: [fmt(A.time.done, { when: extra.when }), extra.nudge ? A.time.nudge : ''].filter(Boolean).join(' '), folder: '', error: '' }
        : { done: '', folder: '', error: A.time.nothingMoved };
    case 'tryAgain': return { done: fmt(A.tryAgain.done, { name }), folder: '', error: '' };
    case 'sendAgain': return { done: fmt(A.sendAgain.done, { name }), folder: '', error: '' };
    case 'postedMyself': return { done: fmt(A.postedMyself.done, { name }), folder: '', error: '' };
    case 'notMine': return { done: A.notMine.done, folder: '', error: '' };
    case 'cancelPost': return { done: A.cancelPost.done, folder: '', error: '' };
    default: return { done: A.export.done, folder: folderOf(result?.dir), error: '' };
  }
}

/**
 * calls = afterApi(api); contentId = the video; reload() = read the video again (the page's own load); context() = { tz, posts } now;
 * phone() = this is a phone; limited = the kinds the phone may not press (model PHONE_LIMITED); onChange(state) = redraw.
 */
export function createAfterPost({ calls, contentId, reload, context, now = Date.now, phone = () => false, limited = PHONE_LIMITED, onChange = () => {} }) {
  let st = IDLE;
  const set = (patch) => {
    st = Object.freeze({ ...st, ...patch, input: Object.freeze({ ...st.input, ...(patch.input ?? {}) }) });
    onChange(st);
    return st;
  };

  const send = (action, extra) => ({
    changeTime: () => calls.reschedule(contentId, extra.body),
    chooseTime: () => calls.reschedule(contentId, extra.body),
    tryAgain: () => calls.retryPost(action.postId),
    sendAgain: () => calls.retryPost(action.postId),
    postedMyself: () => calls.manualPost(contentId, { platform: action.key, url: extra.url }),
    notMine: () => calls.cancelPost(action.postId, { notOnAccount: true }),
    cancelPost: () => calls.cancelPost(action.postId),
    export: () => calls.exportPackage(contentId),
  }[action.kind]());

  async function run(action, extra) {
    if (st.busy) return;
    set({ busy: true, action, error: '', failed: null, done: '', folder: '', nudge: false, focus: '' });
    let result;
    try {
      result = await send(action, extra);
    } catch (err) {
      set({ busy: false, step: null, error: afterWhy(err), failed: Object.freeze({ action, extra }), focus: 'repeat' });
      return;
    }
    try {
      await reload();
    } catch {
      set({ busy: false, step: null, error: A.savedNoRefresh, failed: null, focus: 'opener' }); // it was done: sending it again could post it twice
      return;
    }
    set({ busy: false, step: null, failed: null, field: '', input: BLANK, focus: 'opener', ...outcome(action, result, extra) });
  }

  async function press(action) {
    if (st.busy || !action || !Object.hasOwn(START, action.kind)) return;
    if (NEEDS_POST.has(action.kind) && !action.postId) return;
    if (action.kind === 'postedMyself' && !action.key) return;
    const opener = Object.freeze({ kind: action.kind, key: action.key ?? '' });
    if (phone() && limited.includes(action.kind)) {
      set({ step: null, action: null, opener, error: A.laptopOnly, failed: null, done: '', folder: '', focus: 'opener' });
      return;
    }
    const start = START[action.kind];
    if (start === 'run') { set({ opener }); return run(action, null); }
    const open = { step: start, action, opener, error: '', failed: null, done: '', folder: '', nudge: false };
    if (start === 'time') {
      const d = timeDefaults({ at: action.at, tz: context().tz, now: now() });
      set({ ...open, field: 'date', input: { date: d.date, time: d.time, url: '' }, focus: 'field' });
    } else {
      set({ ...open, field: '', input: BLANK, focus: 'confirm' });
    }
  }

  /** His answer to the open form or question: the day and time ({ date, time }), the link ({ url }), or nothing. */
  async function submit(input = {}) {
    if (st.busy || !st.step || !st.action) return;
    const action = st.action;
    if (st.step === 'time') {
      const { tz, posts } = context();
      const typed = { date: String(input.date ?? ''), time: String(input.time ?? '') };
      const check = changeTimeCheck({ ...typed, tz, now: now(), posts, contentId });
      if (!check.ok) { set({ error: check.message, field: check.field, input: typed, focus: 'field' }); return; }
      return run(action, check);
    }
    if (action.kind === 'postedMyself') {
      const url = String(input.url ?? '').trim();
      if (!url) { set({ error: A.postedMyself.need, field: 'url', input: { url: String(input.url ?? '') }, focus: 'field' }); return; }
      return run(action, { url });
    }
    return run(action, null);
  }

  /** Closes the open form or question; nothing was sent. Not while a request is on its way. */
  function cancel() {
    if (st.busy || !st.step) return;
    set({ step: null, action: null, error: '', field: '', input: BLANK, focus: 'opener' });
  }

  /** The same request once more, after a failure, on his press only. */
  async function repeat() {
    if (st.busy || !st.failed) return;
    return run(st.failed.action, st.failed.extra);
  }

  return Object.freeze({ state: () => st, press, submit, cancel, repeat });
}
