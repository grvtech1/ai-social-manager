// UI3 step 9: Picture posts. #/pictures is the list, #/pictures/<id> is one post (picture.route.js). Browser only. Opening reads with GET and sends nothing.
import { api } from '../../../v2/core/dom.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { html } from '../../core/html.js';
import { loadList } from './pictures.api.js';
import { listModel } from './pictures.list.model.js';
import { listError, listLoading, listView } from './pictures.list.view.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

async function mountList(view) {
  let gone = false;
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  const still = () => !gone && parseHash(window.location.hash)?.name === 'pictures' && parseHash(window.location.hash).rest.length === 0;
  async function run() {
    view.setAttribute('aria-busy', 'true');
    view.innerHTML = String(listLoading());
    try {
      const rows = await loadList(api);
      if (!still()) return;
      view.innerHTML = String(listView(listModel(rows)));
    } catch (err) {
      if (!still()) return;
      view.innerHTML = String(listError(why(err)));
    }
    view.removeAttribute('aria-busy');
  }
  view.addEventListener('click', (ev) => { if (ev.target.closest('[data-act="retry"]')) run(); }, { signal: stop.signal });
  // A picture whose file is gone shows the plain tile instead of a broken image.
  view.addEventListener('error', (ev) => {
    if (ev.target.tagName !== 'IMG') return;
    const box = ev.target.closest('.pic-thumb-box');
    if (box) box.innerHTML = String(html`<span class="pic-thumb-none"></span>`);
  }, { capture: true, signal: stop.signal });
  await run();
  return () => { gone = true; stop.abort(); };
}

export async function mount(view, route) {
  const id = route?.rest?.[0];
  if (id === undefined) return mountList(view);
  const { mountPicture } = await import('./picture.route.js');
  return mountPicture(view, id);
}
