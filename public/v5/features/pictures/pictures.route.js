// UI3 step 9: Picture posts. #/pictures is the list, #/pictures/new starts one (new.route.js), #/pictures/<id> is one post (picture.route.js). Browser only.
// Opening reads with GET and sends nothing. While a post is being made the list reads itself again, so he sees it arrive.
import { api } from '../../../v2/core/dom.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { loadList, loadOptions } from './pictures.api.js';
import { saveDaily } from './more.api.js';
import { createDaily, dailyView } from './daily.js';
import { listModel, listPollMs } from './pictures.list.model.js';
import { sayWaiting } from './pictures.waiting.js';
import { listError, listLoading, listView } from './pictures.list.view.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

async function mountList(view) {
  let gone = false;
  let timer = null;
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  const draw = createRedraw(view, document); // an unchanged list is not written again, and the button that has the focus keeps it
  const still = () => !gone && parseHash(window.location.hash)?.name === 'pictures' && parseHash(window.location.hash).rest.length === 0;

  let shown = null; // the rows on screen
  const show = () => { if (shown && still()) draw(String(listView(listModel(shown), dailyView(daily.state())))); };
  const daily = createDaily({ load: () => loadOptions(api), save: (imagePosts) => saveDaily(api, imagePosts), onChange: show });
  view.addEventListener('toggle', (ev) => { if (ev.target.classList?.contains('pic-daily')) daily.open(ev.target.open); }, { capture: true, signal: stop.signal });
  view.addEventListener('change', (ev) => {
    const { dataset } = ev.target;
    if (dataset.dailyPick) daily.pick(dataset.dailyPick, ev.target.value);
    else if (dataset.dailyTick) daily.pick(dataset.dailyTick, ev.target.checked);
  }, { signal: stop.signal });
  view.addEventListener('click', (ev) => {
    const act = ev.target.closest?.('[data-daily]')?.dataset.daily;
    if (act === 'save') daily.save(); else if (act === 'retry') daily.retry();
  }, { signal: stop.signal });

  async function read() {
    const rows = await loadList(api);
    if (!still()) return;
    shown = rows;
    sayWaiting(rows);
    show();
    schedule(rows);
  }

  /** Asks again only while a post is being made, and never from a tab he is not looking at. */
  function schedule(rows) {
    clearTimeout(timer);
    const wait = listPollMs(rows);
    if (wait === null || !still()) return;
    timer = setTimeout(() => {
      if (document.visibilityState !== 'visible') { schedule(rows); return; }
      read().catch(() => schedule(rows)); // the last list stays; it asks again
    }, wait);
  }

  /** The search leads to the slip of the morning drafts (#/pictures?daily=1): open, in view, and the keyboard stands on it. */
  async function showDaily() {
    await daily.open(true);
    if (still()) view.querySelector('.pic-daily > summary')?.focus();
  }

  async function run() {
    clearTimeout(timer);
    view.setAttribute('aria-busy', 'true');
    draw(String(listLoading()));
    try { await read(); } catch (err) { if (still()) draw(String(listError(why(err)))); }
    if (still()) view.removeAttribute('aria-busy');
    if (shown && still() && parseHash(window.location.hash).params.daily) showDaily();
  }
  view.addEventListener('click', (ev) => { if (ev.target.closest('[data-act="retry"]')) run(); }, { signal: stop.signal });
  // A picture whose file is gone shows the plain tile instead of a broken image.
  view.addEventListener('error', (ev) => {
    if (ev.target.tagName !== 'IMG') return;
    const box = ev.target.closest('.pic-thumb-box');
    if (box) box.innerHTML = String(html`<span class="pic-thumb-none"></span>`);
  }, { capture: true, signal: stop.signal });
  await run();
  return () => { gone = true; clearTimeout(timer); stop.abort(); };
}

export async function mount(view, route) {
  const id = route?.rest?.[0];
  if (id === undefined) return mountList(view);
  if (id === 'new') {
    const { mountNew } = await import('./new.route.js');
    return mountNew(view);
  }
  const { mountPicture } = await import('./picture.route.js');
  return mountPicture(view, id);
}
