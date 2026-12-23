// App v5: redraw a slot without losing keyboard focus. Pure at import (the slot and document are passed in).

/** A stable name for a focusable control inside a slot (data-focus names any other than the board's own), or null when it has none. */
export function focusKeyOf(el) {
  const data = el?.dataset;
  if (!data) return null;
  if ('more' in data) return `more:${data.more}`;
  if ('retry' in data) return 'retry';
  if ('focus' in data) return `focus:${data.focus}`;
  return null;
}

/**
 * Returns draw(markup) -> boolean. It writes the markup into `slot` only when it changed since the last draw, and puts focus back
 * on the button that had it (found by its key) after a write. false = nothing was written.
 */
export function createRedraw(slot, doc) {
  let last = null;
  return (markup) => {
    if (markup === last) return false;
    const active = doc.activeElement;
    const key = active && slot.contains(active) ? focusKeyOf(active) : null;
    slot.innerHTML = markup;
    last = markup;
    if (key) [...slot.querySelectorAll('[data-more],[data-retry],[data-focus]')].find((el) => focusKeyOf(el) === key)?.focus();
    return true;
  };
}
