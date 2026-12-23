// UI3 D1c: one question before one request ("Post it now", the Facebook cut). No DOM, no network: send(item) and reload() are given.
// confirm() is the only way to send, it needs an open question, and while a request is on its way nothing else is taken.
// After every answer, a refusal or a lost one too, the video is read again. words = { done, refused, lost, noRefresh } of an item.
import { fmt } from '../../strings/en.js';
import { isLost } from './after-post.model.js';

const IDLE = Object.freeze({ asking: null, busy: false, said: '', bad: false, focus: '', opener: null });
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

export function createAsk({ send, reload, words, blocked = () => false, onChange }) {
  let state = IDLE;
  const set = (patch) => { state = Object.freeze({ ...state, focus: '', ...patch }); onChange(state); };

  /** The button that asks. While the question is open a second press only puts the focus on the safe button. */
  function press(item) {
    if (state.busy || !item || (!state.asking && blocked())) return;
    set(state.asking ? { focus: 'safe' } : { asking: item, opener: item, said: '', bad: false, focus: 'safe' });
  }

  const cancel = () => { if (state.asking && !state.busy) set({ asking: null, focus: 'opener' }); };
  /** He pressed something else: close the question without moving the focus. */
  const leave = () => { if (state.asking && !state.busy) set({ asking: null }); };
  /** What the question was about is gone: close it and say so. */
  const drop = (said) => { if (state.asking && !state.busy) set({ asking: null, said, bad: false, focus: 'status' }); };

  const told = (item, error, read) => {
    const w = words(item);
    if (error) return isLost(error) ? w.lost : fmt(w.refused, { why: why(error) });
    return read ? w.done : w.noRefresh;
  };

  async function confirm() {
    const item = state.asking;
    if (!item || state.busy || blocked()) return;
    set({ busy: true });
    const error = await send(item).then(() => null, (err) => err);
    const read = await reload().then(() => true, () => false);
    set({ asking: null, busy: false, said: told(item, error, read), bad: Boolean(error), focus: 'status' });
  }

  return Object.freeze({ press, cancel, leave, drop, confirm, state: () => state });
}
