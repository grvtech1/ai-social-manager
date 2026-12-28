// UI3: the shared part (add.part.js) on a sheet of its own, for a video that is there: Takes and Record open it by a press. It goes when his videos
// are saved, or when he closes it; with files on their way he is asked first. Browser only.
import { html } from '../../core/html.js';
import { ADD as A } from '../../strings/en.add.js';
import { createAddPart } from './add.part.js';

export const sheetView = (close) => html`<section class="box add-own" aria-labelledby="add-own-h"><header class="add-bar"><h2 id="add-own-h" tabindex="-1">${A.sheet}</h2><button type="button" class="btn sm" data-add-close>${close}</button></header><div data-part></div></section>`;

/**
 * slot = an empty element of the page; back = the place a setting's link comes back to; close = the words of the button that closes it;
 * done(last) = his videos are saved, or he closed it; last = what the app said about the last one saved here, or null. moved(open) = it came or went.
 * count() and ask(n) are the part's own (record/leave.js guardUnsaved).
 */
export function createAddSheet({ slot, video, back, close: words, done, moved = () => {}, make = createAddPart }) {
  let part = null;
  const count = () => part?.count() ?? 0;
  const ask = (n) => part.ask(n);

  function close() {
    if (!part) return;
    part.destroy();
    part = null;
    slot.textContent = '';
    moved(false);
  }
  function open() {
    if (part) return;
    slot.innerHTML = String(sheetView(words));
    part = make({ root: slot.querySelector('[data-part]'), video, back, done: ({ last }) => { close(); done(last); } });
    moved(true);
    slot.querySelector('h2').focus();
  }
  slot.addEventListener('click', async (ev) => {
    if (!ev.target.closest('[data-add-close]')) return;
    if (count() && !await ask(count())) return;
    const last = part.last();
    close();
    done(last);
  });
  return Object.freeze({ open, close, count, ask });
}
