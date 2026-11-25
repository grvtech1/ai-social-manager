// A page that is still loading used to be silent: the router puts aria-busy on #view and draws an aria-hidden skeleton, and ui/state.js loading()
// holds a hidden "Loading…" no screen reader reads. This watches #view and, when a page is STILL loading after LOADING_SAY_MS, says "Loading…" once
// through the polite region that already exists (#announce-polite, core/a11y.js): no third live region is made (X9). A page that loads at once says
// nothing. It says again for the next page that loads slowly. No DOM is touched when the module loads, so it imports in Node.
import { announce } from './a11y.js';
import { STRINGS } from '../strings/en.js';

export const LOADING_SAY_MS = 800;

const WATCH = Object.freeze({ attributes: true, attributeFilter: ['aria-busy'], childList: true, subtree: true });

/**
 * @param {object} [o]
 * @param {Document} [o.doc]
 * @param {(kind: string, text: string) => void} [o.say]   how a sentence is spoken (default: announce)
 * @param {Function} [o.Observer]   MutationObserver, or a stand-in in tests
 * @param {{ setTimeout: Function, clearTimeout: Function }} [o.timers]
 * @returns {{ start: () => boolean, stop: () => void, running: () => boolean }}
 */
export function createLoadingSayer({ doc = globalThis.document, say = (kind, text) => announce(kind, text, doc), Observer = globalThis.MutationObserver, timers = globalThis } = {}) {
  let observer = null;
  let timer = null;
  let spoken = false; // one sentence per loading episode

  const view = () => doc?.getElementById?.('view') ?? null;
  const loadingNow = () => {
    const el = view();
    return Boolean(el) && (el.getAttribute('aria-busy') === 'true' || el.querySelector('.sk-wrap') !== null);
  };
  const clear = () => { if (timer !== null) { timers.clearTimeout(timer); timer = null; } };

  const onChange = () => {
    if (!loadingNow()) { clear(); spoken = false; return; }
    if (spoken || timer !== null) return;
    timer = timers.setTimeout(() => {
      timer = null;
      if (!loadingNow()) return;
      spoken = true;
      say('polite', STRINGS.shell.loading);
    }, LOADING_SAY_MS);
  };

  return {
    /** Begins watching #view. Returns false when there is nothing to watch; calling it again changes nothing. */
    start() {
      if (observer) return true;
      const target = view();
      if (!target || typeof Observer !== 'function') return false;
      observer = new Observer(onChange);
      observer.observe(target, WATCH);
      onChange();
      return true;
    },
    stop() {
      observer?.disconnect();
      observer = null;
      clear();
      spoken = false;
    },
    running: () => observer !== null,
  };
}
