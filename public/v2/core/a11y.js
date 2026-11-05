// Screen-reader and focus helpers for the v2 shell (plan X8, X9). No DOM is touched when the module loads, so it imports in Node.
// X9: v2-owned markup has exactly two live regions: #announce-polite and #alert-region (assertive). <main> is never live.

const REGION = Object.freeze({ polite: 'announce-polite', assertive: 'alert-region' });

/**
 * Says `text` to a screen reader: 'polite' waits for a pause, 'assertive' interrupts (errors). Emptying the region
 * first makes a repeated sentence announce again. Returns false when there is no page or no such region.
 */
export function announce(kind, text, doc = globalThis.document) {
  const region = doc?.getElementById?.(REGION[kind]);
  if (!region) return false;
  region.textContent = '';
  region.textContent = String(text ?? '');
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
