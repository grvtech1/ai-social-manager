// Drawing the row of prints again (browser only): it keeps its scroll, the picked print is in view, and a print that has another place now slides there from
// where it lay, so he sees what changed. Not when he asked his computer for less motion.
const MOVE = Object.freeze({ duration: 220, easing: 'cubic-bezier(.2, .7, .2, 1)' });
const calm = (win) => win.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rowOf = (view) => view.querySelector('#pic-row-prints');
const lefts = (row) => new Map([...row.querySelectorAll('.pic-pr')].map((el) => [el.id, el.getBoundingClientRect().left + row.scrollLeft]));

/** Brings the picked print into the row's own window, without moving the page. */
function showPicked(row) {
  const el = row.querySelector('[aria-selected="true"]');
  if (!el) return;
  const [box, r] = [row.getBoundingClientRect(), el.getBoundingClientRect()];
  if (r.left < box.left) row.scrollLeft += r.left - box.left - 16;
  else if (r.right > box.right) row.scrollLeft += r.right - box.right + 16;
}

/** A print that was let go where it cannot lie, or that made room for one, goes back to its place. */
export function slideBack(el, win = window) {
  const from = el.style.translate;
  el.removeAttribute('style');
  if (from && !calm(win)) el.animate([{ translate: from }, { translate: '0 0' }], MOVE);
}

export function aroundRow(view, draw) {
  const old = rowOf(view);
  const scroll = old?.scrollLeft ?? 0;
  const before = old ? lefts(old) : null;
  for (const el of old?.querySelectorAll('.pic-pr') ?? []) for (const a of el.getAnimations()) a.cancel(); // a second press while prints still slide: they go on from where they are
  draw();
  const row = rowOf(view);
  if (!row) return;
  if (row !== old) row.scrollLeft = scroll;
  const after = lefts(row);
  showPicked(row);
  if (!before || calm(window)) return;
  for (const el of row.querySelectorAll('.pic-pr')) {
    const from = before.get(el.id);
    const by = from === undefined ? 0 : from - after.get(el.id);
    if (Math.abs(by) > 1) el.animate([{ translate: `${by}px 0` }, { translate: '0 0' }], MOVE);
  }
}
