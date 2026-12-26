// Results: the clicks of the list of all videos. Only the part that changed is drawn again, so the focus stays put. The comparison is compare.page.js.
import { allVideos, PAGE, picksFull, togglePick } from './all.model.js';
import { allView, pickBarView } from './all.view.js';
import { createCompare } from './compare.page.js';

/**
 * `draw` is the page's safe drawing: it returns null (and shows the failed page) when a value cannot be drawn. `api` is the app's request function;
 * `live()` is false once the page was left or drawn again. Returns the click handler: true when the click was for this block. Its
 * `update(posts)` draws the list again with newer numbers.
 */
export function createAllVideos({ view, posts, draw, api, live }) {
  let picked = [];
  let comparing = false; // the bar of the two picks is hidden while their comparison is open: it would lie over the numbers
  let shown = PAGE; // how many rows the list holds
  const put = (id, markup) => {
    const place = view.querySelector(id);
    if (markup === null || !place) return false; // the page was drawn again meanwhile: nothing to draw into
    place.innerHTML = markup;
    return true;
  };
  const comparison = createCompare({ view, posts, api, put, draw, live });

  function showPicks() {
    for (const box of view.querySelectorAll('[data-pick]')) {
      const on = picked.includes(box.dataset.pick);
      box.checked = on;
      box.disabled = !on && picksFull(picked);
    }
    put('#res-pick-bar', comparing ? '' : draw(() => pickBarView(picked)));
  }

  function pick(box) {
    picked = togglePick(picked, box.dataset.pick);
    comparing = false;
    comparison.close(); // the numbers on show were for the old pair, and an answer still on its way is for it too
    showPicks();
  }

  function clear() {
    picked = [];
    comparing = false;
    comparison.close();
    showPicks();
    view.querySelector('#res-all-title')?.focus();
  }

  function compare() {
    comparing = true;
    comparison.open(picked);
    showPicks();
  }

  /** Close: the comparison goes, the two picks stay and their bar comes back. */
  function closeCompare() {
    comparing = false;
    comparison.close();
    showPicks();
    view.querySelector('[data-compare]')?.focus();
  }

  function showAll() {
    shown = Infinity;
    if (!put('#res-list', draw(() => allView(allVideos(posts), { shown, picked })))) return;
    const box = view.querySelectorAll('[data-pick]')[PAGE];
    if (box && !box.disabled) { box.focus(); return; }
    const row = view.querySelectorAll('.res-video')[PAGE]; // two are picked, so the new boxes are closed: the row takes the focus
    row?.setAttribute('tabindex', '-1');
    row?.focus();
  }

  function click(target) {
    const box = target.closest('[data-pick]');
    if (box) pick(box);
    else if (target.closest('[data-compare]')) compare();
    else if (target.closest('[data-compare-close]')) closeCompare();
    else if (target.closest('[data-unpick]')) clear();
    else if (target.closest('[data-more]')) showAll();
    else return comparison.click(target);
    return true;
  }

  click.update = next => {
    posts = next;
    if (put('#res-list', draw(() => allView(allVideos(posts), { shown, picked })))) showPicks();
  };
  return click;
}
