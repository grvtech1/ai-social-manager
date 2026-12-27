// UI3 step 5b (F15): the video stays in view while he ticks the checks. On a wide screen the stylesheet does it (the left column is sticky).
// On a phone the video is first shown big; once it has scrolled away it becomes a small strip at the top edge ('is-docked', review.css).
// The box it left keeps its height, so nothing under his finger moves, and the player is the same element, so it plays on.
export const PHONE = '(max-width: 760px)';
// Scrolled away = this little of the box is left at the top: the checks stand close under the video, and a sliver of it is no help.
const GONE = 150;

/** box = the "Watch once with sound" section (or null). Returns { cleanup }. */
export function mountDock(box, win = globalThis) {
  const video = box?.querySelector('.review-video');
  if (!video || !win.IntersectionObserver || !win.matchMedia) return Object.freeze({ cleanup() {} });
  const phone = win.matchMedia(PHONE);
  const update = () => {
    const on = phone.matches && !video.hidden && box.getBoundingClientRect().bottom <= GONE;
    if (on === box.classList.contains('is-docked')) return;
    box.style.minHeight = on ? `${box.offsetHeight}px` : '';
    box.classList.toggle('is-docked', on);
  };
  const watch = new win.IntersectionObserver(update, { rootMargin: `-${GONE}px 0px 0px 0px` });
  watch.observe(box);
  phone.addEventListener('change', update);
  return Object.freeze({ cleanup() { watch.disconnect(); phone.removeEventListener('change', update); } });
}
