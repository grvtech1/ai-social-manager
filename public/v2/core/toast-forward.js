// A v1 view embedded in a v2 page (a bridge, Stats Learning and Check-ins, the Videos Takes tab, the Settings fallback) calls lib.js toast(),
// which draws <div class="toast"> into #toasts. On a v2 route #toasts is not a live region (a v2 page has exactly two, X9), so a success toast
// was silent for a screen reader. This watches #toasts and says each new toast through the polite region that already exists: no third
// live region is made. An error toast carries aria-hidden (lib.js says it once in #alert-region) and is skipped. The router starts it on a
// v2 route and stops it on a legacy route, where #toasts is live itself. No DOM is touched when the module loads, so it imports in Node.
import { announce } from './a11y.js';

const wantedText = (node) => {
  if (node?.nodeType !== 1 || !node.classList?.contains('toast') || node.hasAttribute('aria-hidden')) return '';
  return String(node.textContent ?? '').trim();
};

/**
 * @param {object} [o]
 * @param {Document} [o.doc]
 * @param {(kind: string, text: string) => void} [o.say]   how a sentence is spoken (default: announce)
 * @param {Function} [o.Observer]   MutationObserver, or a stand-in in tests
 * @returns {{ start: () => boolean, stop: () => void, running: () => boolean }}
 */
export function createToastForwarder({ doc = globalThis.document, say = (kind, text) => announce(kind, text, doc), Observer = globalThis.MutationObserver } = {}) {
  let observer = null;

  // Toasts that arrive together are one sentence: a second announce() would replace the first one still waiting.
  const onChange = (records) => {
    const sentences = [];
    for (const record of records) for (const node of record.addedNodes) {
      const text = wantedText(node);
      if (text) sentences.push(text);
    }
    if (sentences.length) say('polite', sentences.join(' '));
  };

  return {
    /** Begins watching #toasts. Returns false when there is nothing to watch; calling it again changes nothing. */
    start() {
      if (observer) return true;
      const target = doc?.getElementById?.('toasts');
      if (!target || typeof Observer !== 'function') return false;
      observer = new Observer(onChange);
      observer.observe(target, { childList: true });
      return true;
    },
    stop() {
      observer?.disconnect();
      observer = null;
    },
    running: () => observer !== null,
  };
}
