// Results: the clicks of the list of all videos. Only the part that changed is drawn again, so the focus stays put.
import { allVideos, compareTwo, PAGE, picksFull, togglePick } from './all.model.js';
import { allView, compareView, pickBarView } from './all.view.js';

/** `draw` is the page's safe drawing: it returns null (and shows the failed page) when a value cannot be drawn. */
export function createAllVideos({ view, posts, draw }) {
  let picked = [];
  const put = (id, markup) => {
    if (markup === null) return false;
    view.querySelector(id).innerHTML = markup;
    return true;
  };

  function showPicks() {
    for (const box of view.querySelectorAll('[data-pick]')) {
      const on = picked.includes(box.dataset.pick);
      box.checked = on;
      box.disabled = !on && picksFull(picked);
    }
    put('#res-pick-bar', draw(() => pickBarView(picked)));
  }

  function pick(box) {
    picked = togglePick(picked, box.dataset.pick);
    put('#res-compare', ''); // the numbers on show were for the old pair
    showPicks();
  }

  function compare() {
    if (put('#res-compare', draw(() => compareView(compareTwo(posts, picked))))) view.querySelector('#res-compare-title')?.focus();
  }

  function clear() {
    picked = [];
    put('#res-compare', '');
    showPicks();
    view.querySelector('#res-all-title')?.focus();
  }

  function showAll() {
    if (!put('#res-list', draw(() => allView(allVideos(posts), { shown: Infinity, picked })))) return;
    const box = view.querySelectorAll('[data-pick]')[PAGE];
    if (box && !box.disabled) { box.focus(); return; }
    const row = view.querySelectorAll('.res-video')[PAGE]; // two are picked, so the new boxes are closed: the row takes the focus
    row?.setAttribute('tabindex', '-1');
    row?.focus();
  }

  /** True when the click was for this block. */
  return function click(target) {
    const box = target.closest('[data-pick]');
    if (box) pick(box);
    else if (target.closest('[data-compare]')) compare();
    else if (target.closest('[data-unpick]')) clear();
    else if (target.closest('[data-more]')) showAll();
    else return false;
    return true;
  };
}
