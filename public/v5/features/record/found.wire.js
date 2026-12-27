// Wires the strip of found.view.js: when Record opens, old pieces go and the takes of this video that no page has are offered. "Keep it" hands
// the pieces as one file to the page; "Throw it away" asks once. Before either, the store is read again: another tab may have the take by now.
import { foundView, sayFound } from './found.view.js';
import { FOUND as F } from '../../strings/en.record.js';

/** box = the empty place in the page; keepTake(take, blob) -> '' or why not; busy() = a recording runs. -> { draw(), remove() } */
export function wireFound({ box, keep, video, keepTake, busy, say = () => {}, now = Date.now }) {
  let takes = [];
  let asking = '';
  let notes = Object.freeze({});
  let drawn = '';
  let working = false;
  let gone = false;

  function draw() {
    if (gone) return;
    const next = foundView({ takes, asking, busy: busy(), notes, now: now() });
    if (next !== drawn) { drawn = next; box.innerHTML = next; } // only when it changed: a redraw would lose the focus
  }
  const focus = (selector) => box.querySelector(selector)?.focus();
  const without = (id) => { takes = takes.filter((t) => t.id !== id); };
  /** False (and the strip goes) when another tab has the take now. */
  async function stillFree(id) {
    if ((await keep.found(video)).some((t) => t.id === id)) return true;
    without(id);
    say(F.elsewhere);
    return false;
  }

  const acts = {
    async keep(id) {
      const take = takes.find((t) => t.id === id);
      if (!take || busy() || !(await stillFree(id))) return;
      const blob = await keep.blobOf(id);
      if (busy()) return; // he pressed Record while it was being read
      const no = blob ? keepTake(take, blob) : F.broken;
      if (no) { notes = Object.freeze({ ...notes, [id]: no }); return; }
      without(id);
      say(F.kept);
    },
    throw(id) { asking = id; },
    'throw-cancel'() { asking = ''; },
    async 'throw-yes'(id) {
      asking = '';
      if (!(await stillFree(id))) return;
      await keep.drop(id);
      without(id);
      say(F.thrown);
    },
  };

  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-found]');
    if (!b || b.disabled || working) return;
    const { found, id } = b.dataset;
    working = true;
    try {
      await acts[found]?.(id);
      draw();
      if (found === 'throw') focus('[data-found="throw-cancel"]');
      if (found === 'throw-cancel') focus(`[data-found="throw"][data-id="${id}"]`);
    } catch (err) {
      console.error('Record: the kept take could not be handled', err);
    } finally {
      working = false;
    }
  });

  keep.sweep().then(() => keep.found(video)).then((list) => {
    takes = list;
    draw();
    if (takes.length && !gone) say(sayFound(takes[0], now()));
  }).catch((err) => console.error('Record: the kept takes could not be read', err));

  return Object.freeze({ draw, remove() { gone = true; } });
}
