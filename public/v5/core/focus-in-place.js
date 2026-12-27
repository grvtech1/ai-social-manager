// Opening a question must not throw the page about. A plain focus() scrolls the control to the middle of the screen, which puts whatever was
// below (a link, a switch) under a second press.
const QUESTION = '.confirm, .pa-step, [role="alertdialog"]';

/**
 * A question inside a dialog or in the picture plan: the box itself is scrolled into sight. In a dialog or the plan's side panel moving the
 * page cannot do it; on a phone the plan's question has a scroll margin (plan.css) for the bar that is fixed at the foot.
 */
export function revealBox(box) {
  box?.scrollIntoView?.({ block: 'nearest' });
  box?.querySelector?.('.acts')?.scrollIntoView?.({ block: 'nearest' }); // taller than its room: the buttons at least
}

/**
 * Focus `el`. Inside a question box the focus itself does not scroll: the page moves only as far as the box needs to be seen, so a second press
 * at the same point still finds the box or what was above it. Anywhere else this is a plain focus().
 */
export function focusInPlace(el) {
  const box = el?.closest?.(QUESTION);
  if (!box) { el?.focus?.(); return; }
  el.focus?.({ preventScroll: true });
  if (box.closest?.('dialog, .pl-page')) { revealBox(box); return; }
  const doc = el.ownerDocument;
  const win = doc?.defaultView;
  const at = box.getBoundingClientRect?.();
  if (!win || !at) return;
  const floor = win.innerHeight - (doc.getElementById('set-bar')?.offsetHeight ?? 0); // the Save bar of Settings sticks over the bottom
  const by = Math.min(at.top, Math.max(0, at.bottom - floor)); // no further than its top; a box above the screen comes down to its top
  if (by) win.scrollBy({ top: by, behavior: 'instant' });
}
