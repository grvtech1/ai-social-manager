// The wiring of "Words you corrected" in Settings: read when "Look and captions" is opened, and a Remove that acts at once.
import { fill } from './accounts.model.js';
import { WORDS as W } from '../../strings/en.words.js';
import { wordsCard } from './words.view.js';

const PATH = '/api/word-fixes';

/** deps: view, request(method, path, body), listen(type, fn) on the view, isAlive(), readOnly(). Returns { show, redraw }. */
export function mountWords({ view, request, listen, isAlive, readOnly }) {
  let state = Object.freeze({ status: 'idle', words: [] });
  const set = (patch) => { state = Object.freeze({ ...state, ...patch }); paint(); };
  const reason = (err) => String(err?.message ?? err);

  function paint() {
    const slot = view.querySelector('[data-slot="word-fixes"]');
    if (slot && isAlive()) slot.innerHTML = String(wordsCard(state, { readOnly: readOnly() }));
  }
  async function show() {
    set({ note: '', bad: false, ...(state.status === 'ready' ? {} : { status: 'loading' }) });
    try { set({ status: 'ready', words: (await request('GET', PATH)).words }); } catch (err) { set({ status: 'failed', why: reason(err) }); }
  }
  async function remove(id) {
    const at = state.words.findIndex((w) => w.id === id);
    if (at < 0 || state.busy) return;
    const { heard } = state.words[at];
    set({ busy: true, note: '', bad: false });
    try {
      const { words } = await request('POST', `${PATH}/remove`, { id });
      set({ busy: false, words, note: fill(W.removed, { heard }) });
    } catch (err) { set({ busy: false, bad: true, note: fill(W.removeFailed, { heard, why: reason(err) }) }); }
    const buttons = view.querySelectorAll('[data-wordfix]');
    (buttons[Math.min(at, buttons.length - 1)] ?? view.querySelector('#word-fixes'))?.focus({ preventScroll: true });
  }
  listen('click', (ev) => {
    const button = ev.target?.closest?.('[data-wordfix], [data-wordfix-again]');
    if (!button) return;
    if (button.dataset.wordfix) remove(button.dataset.wordfix); else show();
  });
  return Object.freeze({ show, redraw: paint });
}
