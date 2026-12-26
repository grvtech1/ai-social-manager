// A new picture post (#/pictures/new). Browser only: it draws the pure views and hands his presses to the flow (new.flow.js). Opening reads the choices and
// sends nothing. Picking and typing never draw the boxes again: only the looks and the bar are written, each in its own place.
import { api } from '../../../v2/core/dom.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { browserStorage, createDrafts } from '../../core/drafts.js';
import { createPost, loadOptions } from './pictures.api.js';
import { createNewFlow } from './new.flow.js';
import { createKept } from './new.kept.js';
import { lookPart, newBar, newView } from './new.view.js';
import { wireNew } from './new.wire.js';
import { patch } from './picture.edit.paint.js';

export async function mountNew(view) {
  const stop = new AbortController();
  const still = () => !stop.signal.aborted && parseHash(window.location.hash)?.name === 'pictures' && parseHash(window.location.hash).rest[0] === 'new';
  const problem = () => view.querySelector('#pic-say')?.focus({ preventScroll: true });

  function paint(part, st) {
    if (!still()) return;
    if (part === 'page') {
      view.innerHTML = String(newView(st));
      if (st.phase === 'loading') view.setAttribute('aria-busy', 'true'); else view.removeAttribute('aria-busy');
      if (st.error) problem();
      return;
    }
    if (part === 'looks') {
      const opened = st.looksOpen && !view.querySelector('.pic-lks');
      patch(view, '#pn-look', lookPart(st));
      if (opened) view.querySelector('#pn-look input:checked')?.focus();
    }
    const own = view.querySelector('input[name="pic-about"][value="own"]');
    if (own && st.about === 'own') own.checked = true; // he typed in his own words: that is his pick
    patch(view, '#pn-bar', newBar(st));
    if (st.hold || st.error) problem();
  }

  // The new post opens only when he is still on this page; when he left, Home and the list show it being made.
  const kept = createKept(createDrafts({ storage: browserStorage() }));
  const flow = createNewFlow({ words: kept.words(), keep: kept.keep, load: () => loadOptions(api), create: (body) => createPost(api, body), go: (id) => { if (still()) window.location.hash = `#/pictures/${id}`; }, onChange: paint });
  wireNew({ view, flow, signal: stop.signal });
  view.addEventListener('error', (ev) => { if (ev.target.tagName === 'IMG') ev.target.classList.add('pic-broken'); }, { capture: true, signal: stop.signal }); // a cover that could not be drawn: its name stays
  await flow.open();
  return () => stop.abort();
}
