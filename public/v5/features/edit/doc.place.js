// A whole redraw of the text puts new rows on the page, and a row that was never painted stands at a guessed height
// (edit.css `.tx .ln`, content-visibility). Far down a long text the sentence he is at would jump. So each row takes its
// old height along, a changed row above him is laid out for real, and the page moves by what is really new above him.
const rowsOf = (slot) => [...(slot.querySelectorAll?.('.tx .ln') ?? [])];
const topOf = (row) => row.getBoundingClientRect().top;
const inView = (row) => { const r = row.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; };
const same = (a, b) => a.className === b.className && a.textContent === b.textContent;

/** The row with the focus, or the one whose tools have it. */
function rowInUse(focus) {
  let at = focus?.closest('.tx > *') ?? null;
  while (at && !at.matches('.ln')) at = at.previousElementSibling;
  return at;
}

/**
 * Runs `draw`, which draws the text in `slot` anew from the document `to` (`from`: what stands there now), and leaves the
 * sentence he is at where it is: the one with the focus, else the first one in view. A press on the tabs over the text
 * asks for another text: then nothing is held.
 */
export function keepPlace(slot, { from, to, draw }) {
  const idOf = (doc) => (row) => doc.lines[Number(row.dataset.line)]?.id ?? row.textContent;
  const old = rowsOf(slot).map((row) => ({ id: idOf(from)(row), row, height: row.getBoundingClientRect().height }));
  const focus = slot.contains?.(document.activeElement) ? document.activeElement : null;
  const used = rowInUse(focus);
  const seen = focus && !focus.closest('.tx') ? [] : old.filter((x) => inView(x.row));
  const places = [...seen.filter((x) => x.row === used), ...seen].map((x) => ({ id: x.id, top: topOf(x.row) }));
  draw();
  if (!old.length) return;
  const was = new Map(old.map((x) => [x.id, x]));
  const now = rowsOf(slot).map((row) => ({ id: idOf(to)(row), row }));
  for (const { id, row } of now) if (was.has(id)) row.style.containIntrinsicHeight = `auto ${was.get(id).height}px`;
  const place = places.find((p) => now.some((x) => x.id === p.id));
  if (!place) return;
  const at = now.findIndex((x) => x.id === place.id);
  for (const { id, row } of now.slice(0, at)) if (!was.has(id) || !same(was.get(id).row, row)) row.style.contentVisibility = 'visible';
  const by = topOf(now[at].row) - place.top;
  if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: 'instant' });
}
