// On a phone what is wrong stands under the black button, which says "See N warnings" until that was on the screen once;
// then it counts his ticks (review.route.js). "Seen" = the last line of the list was fully in view.

/** box = the "Warnings" / "To fix first" section (or null). Calls onSeen once. Returns the way to stop watching. */
export function watchWarnings(box, onSeen, win = globalThis) {
  const lines = box?.querySelectorAll('li');
  const last = lines?.[lines.length - 1];
  if (!last || !win.IntersectionObserver) return () => {};
  const watch = new win.IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.99)) return;
    watch.disconnect();
    onSeen();
  }, { threshold: 0.99 });
  watch.observe(last);
  return () => watch.disconnect();
}
