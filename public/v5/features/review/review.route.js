// App v5 W3.2 S4: the Review screen (#/review/<contentId>). Browser only: one GET, the pure view, and two buttons that only
// move the focus or load again. Slots (review.slots.js) are mounted after every drawing and cleaned before the next.
import { api } from '../../../v2/core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { loadReview } from './review.api.js';
import { reviewModel } from './review.model.js';
import { reviewView, plainPage } from './review.view.js';
import { SLOTS } from './review.slots.js';
import { slotHost } from './review.host.js';

const R = STRINGS.review;
const ID = /^[\w-]{1,80}$/;
// A failed load says one fixed sentence: never the server's message or hint, never a script error.
const failedText = (err) => (err?.status === 404 ? R.notFound : R.loadFailed);

export function mount(view, route) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) {
    view.innerHTML = String(plainPage(R.noId));
    view.removeAttribute('aria-busy');
    return () => {};
  }
  let alive = true;
  let model = null;
  let asked = 0; // only the newest load may draw: a slow older answer is dropped
  const host = slotHost(SLOTS);
  const stop = new AbortController();

  function draw(detail) {
    const doc = globalThis.document;
    const hadFocus = view.contains(doc.activeElement) && doc.activeElement !== view;
    host.cleanup();
    model = reviewModel(detail, { now: Date.now() });
    view.innerHTML = String(reviewView(model, { slots: SLOTS }));
    host.mount((i) => view.querySelector(`#rv-slot-${i}`), { detail, api, reload: load });
    // Drawn again under his keyboard (after Approve, or a reload): the focus goes to the heading, not to the top of the page.
    if (hadFocus && !view.contains(doc.activeElement)) view.querySelector('.rv-head h2')?.focus();
  }

  async function load() {
    const mine = ++asked;
    const current = () => alive && mine === asked;
    try {
      const detail = await loadReview(api, id);
      if (current()) draw(detail);
    } catch (err) {
      if (!current()) return;
      host.cleanup();
      model = null;
      view.innerHTML = String(plainPage(failedText(err), { retry: err?.status !== 404 }));
    } finally {
      if (current()) view.removeAttribute('aria-busy');
    }
  }

  view.addEventListener('click', (ev) => {
    const button = ev.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-retry')) { load(); return; }
    if (!button.hasAttribute('data-first')) return;
    const own = model?.firstOpen ? view.querySelector(`[data-check="${CSS.escape(model.firstOpen)}"]`) : null;
    const target = host.focusTarget() ?? own;
    target?.scrollIntoView({ block: 'center' });
    target?.focus();
  }, { signal: stop.signal });

  // A deleted file: the frame says so instead of staying empty (a media error does not bubble, so it is caught on the way down).
  view.addEventListener('error', (ev) => {
    if (!ev.target?.classList?.contains('review-video')) return;
    ev.target.hidden = true;
    ev.target.parentElement?.querySelector('.rv-missing')?.removeAttribute('hidden');
  }, { capture: true, signal: stop.signal });

  load();
  return () => { alive = false; host.cleanup(); stop.abort(); };
}
