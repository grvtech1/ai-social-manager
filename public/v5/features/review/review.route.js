// App v5 W3.2 S4: the Review screen (#/review/<contentId>). Browser only: one GET, the pure view, and two buttons that only
// move the focus or load again. Slots (review.slots.js) are mounted after every drawing and cleaned before the next.
import { api } from '../../../v2/core/dom.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { loadReview } from './review.api.js';
import { reviewModel } from './review.model.js';
import { reviewView, plainPage } from './review.view.js';
import { SLOTS } from './review.slots.js';
import { slotHost } from './review.host.js';

const R = STRINGS.review;
const ID = /^[\w-]{1,80}$/;
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

export function mount(view, route) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) {
    view.innerHTML = String(plainPage(R.noId));
    view.removeAttribute('aria-busy');
    return () => {};
  }
  let alive = true;
  let model = null;
  const host = slotHost(SLOTS);
  const stop = new AbortController();

  function draw(detail) {
    host.cleanup();
    model = reviewModel(detail, { now: Date.now() });
    view.innerHTML = String(reviewView(model, { slots: SLOTS }));
    host.mount((i) => view.querySelector(`#rv-slot-${i}`), { detail, api, reload: load });
  }

  async function load() {
    try {
      const detail = await loadReview(api, id);
      if (alive) draw(detail);
    } catch (err) {
      if (!alive) return;
      host.cleanup();
      model = null;
      view.innerHTML = String(plainPage(fmt(R.loadFailed, { why: why(err) }), { retry: true }));
    } finally {
      if (alive) view.removeAttribute('aria-busy');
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
