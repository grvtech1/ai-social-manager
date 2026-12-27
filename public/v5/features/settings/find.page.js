// App v5 Settings: what the search box does. It only reads and moves the eye: no field moves, and nothing is saved from here.
import { INDEX } from './find.index.js';
import { search, waitsFor } from './find.model.js';
import { countLine, findView, quickView, resultsView } from './find.view.js';
import { fmt } from '../../strings/en.js';
import { find as T } from '../../strings/en.find.js';

const BY_ID = new Map(INDEX.map((e) => [e.id, e]));

/** deps: view, store, listen, say(text), open(entry): brings the entry into view and returns the box to mark, null (nothing to mark) or false (he chose to stay). */
export function mountFind({ view, store, listen, say, open }) {
  let query = '';
  let marked = null;
  const $ = (selector) => view.querySelector(selector);

  function results() {
    const found = search(INDEX, query);
    const out = $('#set-find-out');
    if (out) { out.innerHTML = String(resultsView(found, { query, store })); out.hidden = false; }
    const quick = $('#set-quick');
    if (quick) quick.hidden = query.trim() !== '';
    const count = $('#set-find-n');
    if (count) count.textContent = countLine(found, query);
    return found;
  }

  function jump(entry) {
    if (!entry) return;
    const waits = waitsFor(entry, store);
    // A hidden setting cannot be shown: the choice it waits on opens instead (the result said so). The main AI is a live part, not a field.
    const target = waits ? BY_ID.get(waits.path) ?? BY_ID.get('part:group:main') : entry;
    const box = open(target);
    if (box === false) return;
    marked?.classList.remove('set-found');
    marked = box;
    marked?.classList.add('set-found');
    say(fmt(T.found, target));
    const out = $('#set-find-out');
    if (out) out.hidden = true; // the list has done its work: it folds away, and comes back when he goes to the search box again
  }

  listen('input', (ev) => { if (ev.target.id === 'set-find-in') { query = ev.target.value; results(); } });
  listen('focusin', (ev) => { if (ev.target?.id === 'set-find-in' && $('#set-find-out')?.hidden) results(); });
  listen('click', (ev) => { const hit = ev.target.closest('[data-find]'); if (hit) jump(BY_ID.get(hit.dataset.find)); });
  listen('keydown', (ev) => {
    const box = ev.target;
    if (box?.id !== 'set-find-in') return;
    if (ev.key === 'Enter') { ev.preventDefault?.(); jump(search(INDEX, query)[0]); }
    if (ev.key === 'Escape' && query) { ev.preventDefault?.(); box.value = ''; query = ''; results(); }
  });

  return {
    /** The page was written again: the box comes back with what was typed. */
    redraw() {
      const slot = $('#set-find');
      if (!slot) return;
      slot.innerHTML = String(findView());
      this.values();
      const box = $('#set-find-in');
      if (box && query) { box.value = query; results(); }
    },
    /** Back at the start of the page: a list that was folded away is there again with what was typed. */
    show() { results(); },
    /** A value changed: the short cuts show the value now. */
    values() { const quick = $('#set-quick'); if (quick) quick.innerHTML = String(quickView(store)); },
  };
}
