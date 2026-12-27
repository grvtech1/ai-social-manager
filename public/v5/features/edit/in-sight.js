// The place in his words that plays while a panel stands open ("Ask for changes", "What changed"). Browser only.
const ONE_COLUMN = '(max-width: 1100px)';

/** Sentence `k` comes to the middle of the window. In one column it comes right under the player, and word `word` of it is never behind the sheet (css: scroll-margin). */
export function bringInSight(select, win, { k, word }) {
  const line = select(`.ln[data-line="${k}"]`);
  if (!win.matchMedia?.(ONE_COLUMN).matches) { line?.scrollIntoView({ block: 'center' }); return; }
  line?.scrollIntoView({ block: 'start' });
  select(`.tx [data-w="${word}"]`)?.scrollIntoView({ block: 'nearest' });
}
