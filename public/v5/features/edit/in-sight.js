// What comes into sight by itself on Edit. Browser only.
//   bringInSight   the place in his words that plays while a panel stands open ("Ask for changes", "What changed")
//   bringUnder     what he has just opened over his words: whole in sight, or with its top right under the small player (one column)
//   bringWhole     a panel that he opens beside his words in a low window
const ONE_COLUMN = '(max-width: 1100px)';
const LOW = '(min-width: 1101px) and (max-height: 700px)'; // as in edit.css
const PLACE = 14; // px under the top of the window: where a panel stands beside his words (effects.css, edit-changes.css: sticky)

/** Sentence `k` comes to the middle of the window. In one column it comes right under the player, and word `word` of it is never behind the sheet (css: scroll-margin). */
export function bringInSight(select, win, { k, word }) {
  const line = select(`.ln[data-line="${k}"]`);
  if (!win.matchMedia?.(ONE_COLUMN).matches) { line?.scrollIntoView({ block: 'center' }); return; }
  line?.scrollIntoView({ block: 'start' });
  select(`.tx [data-w="${word}"]`)?.scrollIntoView({ block: 'nearest' });
}

export const bringUnder = (box, win) => box?.scrollIntoView({ block: win.matchMedia?.(ONE_COLUMN).matches ? 'start' : 'nearest' });

/**
 * The panel he has just opened (`box`: its place beside his words) is cut by the end of a low window: the page goes up until it is whole, and with it the player and
 * the start of his words. It is looked at again when it grows (a list comes from the server), until he does something himself. His press stops the page, so that
 * it lands on what he aimed at; and the second press of a double press, under which something else has come, does nothing: after it the page goes on.
 */
export function bringWhole(box, win) {
  if (!box || !win.matchMedia?.(LOW).matches) return;
  const calm = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let [frame, at] = [0, null]; // at: where this put the page
  const step = () => {
    const [left, was] = [box.getBoundingClientRect().top - PLACE, win.scrollY];
    frame = 0;
    if (left < 1 || !box.offsetHeight) return; // there, or closed on the way
    win.scrollBy({ top: calm ? left : Math.ceil(left / 4), behavior: 'instant' });
    at = win.scrollY;
    if (at !== was) frame = win.requestAnimationFrame(step); // else the page ends here
  };
  const grown = new win.ResizeObserver(() => {
    at ??= win.scrollY;
    const moved = Math.abs(win.scrollY - at) > 1; // by him, with the scroll bar of the page: no press comes from it
    if (!frame && !moved && box.getBoundingClientRect().bottom > win.innerHeight) step();
  });
  grown.observe(box);

  const his = new AbortController();
  const on = (type, fn) => win.addEventListener(type, fn, { capture: true, signal: his.signal });
  const stop = () => { grown.disconnect(); win.cancelAnimationFrame(frame); frame = 0; };
  on('pointerdown', stop);
  on('wheel', stop);
  on('keydown', () => grown.disconnect());
  on('mousedown', (ev) => { if (ev.detail > 1) ev.preventDefault(); }); // the focus stays too
  on('click', (ev) => {
    if (ev.detail > 1) { ev.preventDefault(); ev.stopImmediatePropagation(); grown.observe(box); } else if (ev.detail) his.abort();
  });
}
