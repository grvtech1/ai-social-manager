// UI3 step 8 S4: drag over words with the mouse or a pen to select them. Browser glue; the choices (which words, what the bar says) are in selection.model.js. A press
// and release on one word is a plain click (the word toggles as before); a drag shows the range while it moves, keeps it on release, and swallows the click that ends it.
// A touch drag is left to scrolling (a finger on the words must still scroll the page); Shift+click and the right button start nothing here.
const inWord = (target) => { const b = target?.closest?.('[data-w]'); return b ? Number(b.dataset.w) : null; };
const wordUnder = (x, y) => inWord(globalThis.document?.elementFromPoint?.(x, y));

/** root: the element that gets the events; wordAt(x, y) / wordOf(target) -> word number | null; onMove(range) while dragging; onDone(range) on release. Returns { cancel }. */
export function createPointerSelect({ root, wordAt = wordUnder, wordOf = inWord, onMove, onDone, signal }) {
  let from = null;
  let to = null;
  let dragging = false;
  let swallow = false;
  const reset = () => { from = null; to = null; dragging = false; };
  const finish = () => {
    if (from !== null && dragging) { swallow = true; onDone({ from, to }); }
    reset();
  };
  root.addEventListener('pointerdown', (ev) => {
    reset();
    swallow = false; // a click that never came for the last drag must not eat the click of this new press
    if (ev.button !== 0 || ev.shiftKey || ev.pointerType === 'touch') return;
    from = wordOf(ev.target);
    to = from;
  }, { signal });
  root.addEventListener('pointermove', (ev) => {
    if (from === null) return;
    if (!(ev.buttons & 1)) { finish(); return; } // the button was let go where this page could not hear it (outside the window)
    const now = wordAt(ev.clientX, ev.clientY);
    if (now === null || now === to) return;
    to = now;
    if (to !== from) { dragging = true; onMove({ from, to }); }
  }, { signal });
  root.addEventListener('pointerup', finish, { signal });
  // The click that follows a drag must not toggle the word under the pointer.
  root.addEventListener('click', (ev) => {
    if (!swallow) return;
    swallow = false;
    if (ev.detail === 0) return; // Enter or Space on a word is a click too, but not the end of the drag
    ev.preventDefault();
    ev.stopPropagation();
  }, { capture: true, signal });
  return { cancel: reset };
}
