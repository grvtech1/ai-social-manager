// "What it claims" on Check: read when he first opens it, not before. It changes nothing and holds nothing.
import { loadClaims } from './claims.api.js';
import { claimsModel } from './claims.model.js';
import { claimsView, claimsAgain } from './claims.view.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const T = CHECK_POST.claims;

/** box = the folded box (claims.view.js claimsPanel) or null; detail = what the page shows; reload() reads the page again. */
export function mountClaims(box, { id, api, detail, reload, lang = '', now = () => Date.now() }) {
  if (!box) return null;
  const stop = new AbortController();
  const say = box.querySelector('[data-claims-say]');
  const body = box.querySelector('[data-claims-body]');
  let state = ''; // '' not read yet, 'reading', 'read', 'failed'

  const show = (text, markup = '') => { say.textContent = text; body.innerHTML = String(markup); };

  async function read() {
    if (state === 'reading') return;
    const pressed = body.contains(box.ownerDocument.activeElement); // "Try again" goes away: its sentence takes the focus
    state = 'reading';
    show(T.reading);
    if (pressed) say.focus({ preventScroll: true });
    try {
      const m = claimsModel(await loadClaims(api, id), detail, { now: now() });
      if (stop.signal.aborted) return;
      state = 'read';
      if (m.changed) show(T.changed, claimsAgain('reload'));
      else show(m.summary, claimsView(m, { lang }));
    } catch {
      if (stop.signal.aborted) return;
      state = 'failed'; // one fixed sentence with a way to try again: the server logs what went wrong
      show(T.failed, claimsAgain('retry'));
    }
  }

  box.addEventListener('toggle', () => { if (box.open && !state) read(); }, { signal: stop.signal });
  box.addEventListener('click', (ev) => {
    const act = ev.target.closest('[data-claims-act]')?.dataset.claimsAct;
    if (act === 'retry') read();
    if (act === 'reload') reload();
  }, { signal: stop.signal });
  return { cleanup: () => stop.abort() };
}
