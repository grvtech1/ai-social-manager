// Draws the text of Edit again without moving it. A row that says what it said before stays the very same node: the browser
// knows how high a row is that was once on the screen, while a new one stands at a guess until it is painted (edit.css
// `.tx .ln`), and far down a long text those guesses moved everything. What is really new above the sentence he is at moves
// the page, not the sentence.
const topOf = (row) => row.getBoundingClientRect().top;
const inView = (row) => { const r = row.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; };

/** The sentences that may be held, the best one first: the one with the focus (or whose tools have it), then the others in view. */
function heldRows(slot, text) {
  const focus = slot.contains(document.activeElement) ? document.activeElement : null;
  if (focus && !text.contains(focus)) return []; // a press on the tabs over the text asks for another text
  let used = focus?.closest('.tx > *');
  while (used && !used.matches('.ln')) used = used.previousElementSibling;
  const seen = [...text.querySelectorAll('.ln')].filter(inView);
  return [...seen.filter((row) => row === used), ...seen];
}

/** Puts `markup` (docView of the document `to`) into `slot`, where the text of the document `from` stands. */
export function redraw(slot, markup, { from, to }) {
  const text = slot.querySelector('.tx');
  if (!text?.children) { slot.innerHTML = markup; return; }
  const next = document.createElement('template');
  next.innerHTML = markup;
  const lines = next.content.querySelector('.tx');
  const held = heldRows(slot, text).map((row) => ({ id: from.lines[row.dataset.line]?.id, top: topOf(row) })).filter((x) => x.id);

  while (text.previousSibling) text.previousSibling.remove();
  while (next.content.firstChild !== lines) text.before(next.content.firstChild);
  const same = new Map([...text.children].map((el) => [el.outerHTML, el]));
  const rows = [...lines.children].map((el) => { const old = same.get(el.outerHTML); same.delete(el.outerHTML); return old ?? el; });
  const fresh = new Set(rows.filter((el) => el.parentNode !== text));
  for (const el of [...text.childNodes]) if (!rows.includes(el)) el.remove();
  rows.forEach((el, i) => { if (text.children[i] !== el) text.insertBefore(el, text.children[i] ?? null); });

  const at = (id) => rows.findIndex((el) => el.matches('.ln') && to.lines[el.dataset.line]?.id === id);
  const place = held.find((x) => at(x.id) >= 0);
  if (!place) return;
  const above = rows.slice(0, at(place.id) + 1).filter((el) => fresh.has(el)); // and his sentence itself: what is under it stays too
  above.forEach((el) => el.classList.add('whole')); // at its real height at once
  const by = topOf(rows[at(place.id)]) - place.top;
  if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: 'instant' });
  if (above.length) requestAnimationFrame(() => requestAnimationFrame(() => above.forEach((el) => el.classList.remove('whole'))));
}
