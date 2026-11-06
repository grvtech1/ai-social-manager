// Screen-reader and focus helpers for the v2 shell (plan X8, X9). No DOM is touched when the module loads, so it imports in Node.
// X9: v2-owned markup has exactly two live regions: #announce-polite and #alert-region (assertive). <main> is never live.

const REGION = Object.freeze({ polite: 'announce-polite', assertive: 'alert-region' });

// R4-V2 B2 (a11y review item 13): emptying and refilling a live region in the same task is one change to a screen reader, so a repeated
// sentence was not spoken again. The region is emptied now and the sentence is written ANNOUNCE_DELAY_MS later. A caller needs no change:
// announce() still returns at once (true when there is a region); only the moment the text appears moved. A newer sentence replaces one still waiting.
const ANNOUNCE_DELAY_MS = 50;
const waiting = new WeakMap(); // region -> { id, timers } of the sentence not written yet

/**
 * Says `text` to a screen reader: 'polite' waits for a pause, 'assertive' interrupts (errors). The region is emptied at once and the
 * text follows after a short pause, so a repeated sentence announces again. Returns false when there is no page or no such region.
 * `timers` ({ setTimeout, clearTimeout }) is for tests.
 */
export function announce(kind, text, doc = globalThis.document, timers = globalThis) {
  const region = doc?.getElementById?.(REGION[kind]);
  if (!region) return false;
  const earlier = waiting.get(region);
  if (earlier) earlier.timers.clearTimeout(earlier.id);
  waiting.delete(region);
  region.textContent = '';
  const said = String(text ?? '');
  if (said === '') return true;
  const id = timers.setTimeout(() => {
    waiting.delete(region);
    region.textContent = said;
  }, ANNOUNCE_DELAY_MS);
  waiting.set(region, { id, timers });
  return true;
}

/**
 * Route change (X8): focus the page heading so the next Tab starts inside the page; nothing is announced. A page
 * without an h1 (a legacy page) keeps focus on the view itself. The heading is made focusable here, so a page need not.
 */
export function focusHeading(root = globalThis.document?.getElementById('view')) {
  if (!root) return false;
  const h1 = root.querySelector?.('h1') ?? null;
  if (h1 && !h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
  (h1 ?? root).focus({ preventScroll: true });
  return true;
}

/** After a dialog or sheet closes: back to what opened it, or to the page heading when that is gone. */
export function restoreFocus(opener, root) {
  if (opener?.isConnected && typeof opener.focus === 'function') {
    opener.focus({ preventScroll: true });
    return true;
  }
  return focusHeading(root);
}
