// The tab strip is wider than a phone: the open tab is brought into it. Only the strip moves, at once (nothing to animate, so nothing to turn
// off for reduced motion), never the page. Browser only, no state.
const EDGE = 40; // room for the neighbour's edge and for the "more tabs" mark at the right

export function revealTab(row) {
  const tab = row?.querySelector('[aria-current="page"]');
  if (!tab) return;
  const [strip, at] = [row.getBoundingClientRect(), tab.getBoundingClientRect()];
  if (at.left < strip.left) row.scrollLeft -= strip.left - at.left + EDGE;
  else if (at.right > strip.right - EDGE) row.scrollLeft += at.right - (strip.right - EDGE); // the browser stops at the strip's end
}
