// UI3 step 9: the slides on the page (browser only). A press on a slide in the strip, the Earlier and Later buttons and the arrow keys change the
// slide on show in place: the picture, its alt text, the count and the strip are patched, nothing is drawn again and nothing is sent.
// Left, Right, Home and End work on the strip and on the picture; Up and Down only on the strip (on the picture they scroll the page).
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { slideKey } from './picture.model.js';

const EDITABLE = 'input, textarea, select, [contenteditable], dialog';

/**
 * `at()` = the slide on show, `slides()` = the model's slides, `set(i)` remembers the new one. Returns { go(i, { focus }) }.
 * Listeners are removed with `signal`.
 */
export function wireSlides({ view, at, slides, set, signal }) {
  function go(index, { focus = false } = {}) {
    const list = slides();
    if (!list.length) return;
    const i = Math.min(Math.max(0, index), list.length - 1);
    set(i);
    const s = list[i];
    const img = view.querySelector('.pic-img');
    if (img && img.getAttribute('src') !== s.src) { img.setAttribute('src', s.src); img.setAttribute('alt', s.alt); }
    else if (img) img.setAttribute('alt', s.alt);
    const count = view.querySelector('.pic-count');
    if (count) count.textContent = fmt(PIC.slide.label, { n: i + 1, total: list.length });
    for (const b of view.querySelectorAll('.pic-thumb')) {
      const here = Number(b.dataset.slide) === i;
      b.setAttribute('tabindex', here ? '0' : '-1');
      if (here) { b.setAttribute('aria-current', 'true'); if (focus) b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else b.removeAttribute('aria-current');
    }
    const prev = view.querySelector('[data-nav="prev"]');
    const next = view.querySelector('[data-nav="next"]');
    if (prev) prev.disabled = i === 0;
    if (next) next.disabled = i === list.length - 1;
  }
  view.addEventListener('click', (ev) => {
    const thumb = ev.target.closest?.('[data-slide]');
    if (thumb) { go(Number(thumb.dataset.slide)); return; }
    const nav = ev.target.closest?.('[data-nav]');
    if (nav && !nav.disabled) go(at() + (nav.dataset.nav === 'next' ? 1 : -1));
  }, { signal });
  view.addEventListener('keydown', (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.target.closest?.(EDITABLE)) return;
    const inStrip = Boolean(ev.target.closest?.('.pic-strip'));
    const vertical = ev.key === 'ArrowUp' || ev.key === 'ArrowDown';
    if (!(inStrip || ev.target.closest?.('.pic-stage')) || (vertical && !inStrip)) return;
    const to = slideKey(at(), ev.key, slides().length);
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) return;
    ev.preventDefault();
    if (to !== at()) go(to, { focus: inStrip });
  }, { signal });
  return Object.freeze({ go });
}
