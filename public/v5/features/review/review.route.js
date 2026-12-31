// Review owns the player, approval slots and the lifetime of the work status reader.
import { mountRemake } from './remake.panel.js';
import { mountSources } from './sources.panel.js';
import { mountFacts } from './facts.panel.js';
import { mountSeen } from './seen.panel.js';
import { mountChange } from './change.controller.js';
import { api } from '../../../v2/core/dom.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { REMAKE } from '../../strings/en.remake.js';
import { loadReview } from './review.api.js';
import { reviewModel } from './review.model.js';
import { reviewView, plainPage } from './review.view.js';
import { loadingPage } from './loading.view.js';
import { mountDock } from './dock.js';
import { watchWarnings } from './warned.js';
import { createJump } from './jump.js';
import { mountClaims } from './claims.panel.js';
import { mountMaking } from './making.panel.js';
import { mountWaits } from './waits.panel.js';
import { getJobs } from '../../../v2/core/jobs.js';
import { getAppData } from '../../../v2/core/store.js';
import { SLOTS } from './review.slots.js';
import { slotHost } from './review.host.js';
import { createHolds } from './review.holds.js';
import { createVideoNotes } from './video-notes.panel.js';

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
  let remake;
  let sources;
  let facts;
  let change;
  let seen;
  let claims;
  let making;
  let waits;
  let dock;
  let warned = false; // what is wrong was on the screen: the phone's button goes on to his ticks
  let stopWatching = () => {};
  let notice = ''; // what he just did (the video was rejected), said once where the page is drawn again
  let confirmed = false; // he said a page still holds: said once after the redraw
  let factsChecked = false; // he checked his facts and the report changed: its sentence takes the focus after the redraw
  const jump = createJump({ find: () => view.querySelector('.review-video') });
  const notes = createVideoNotes({ view, id, api }); // one for the visit: what he is typing outlives a redraw
  function cleanup() {
    jump.forget();
    notes.unmount();
    host.cleanup();
    remake?.cleanup();
    remake = null;
    sources?.cleanup();
    sources = null;
    facts?.cleanup();
    facts = null;
    change?.cleanup();
    change = null;
    seen?.cleanup();
    seen = null;
    claims?.cleanup();
    claims = null;
    making?.cleanup();
    making = null;
    waits?.cleanup();
    waits = null;
    dock?.cleanup();
    dock = null;
    stopWatching();
  }
  const holds = createHolds({ host, remake: () => remake, sources: () => sources, change: () => change, facts: () => facts, waits: () => waits });
  const stop = new AbortController();

  /** ready: the video was made while he had this page open. */
  function draw(detail, { changed = false, ready = false } = {}) {
    const doc = globalThis.document;
    const hadFocus = view.contains(doc.activeElement) && doc.activeElement !== view;
    const elsewhere = !hadFocus && ![doc.body, view, null].includes(doc.activeElement); // the search box: the focus stays with him
    cleanup();
    model = reviewModel(detail, { now: Date.now() });
    view.innerHTML = String(reviewView(model, { slots: SLOTS, changed, notice, ready }));
    const ctx = { detail, api, reload: load };
    making = mountMaking(view.querySelector('[data-making]'), { detail, api, jobs: getJobs(), data: getAppData(), workshop: model.workshop, stays: (next) => Boolean(reviewModel(next).making),
      writing: () => Boolean(view.querySelector('[data-facts] input')?.value.trim()), leave: showReady });
    remake = mountRemake(view.querySelector('[data-remake-panel]'), { ...ctx, onFree: () => { host.unsay(REMAKE.blocked); sources?.unsay(); change?.settled(); } });
    sources = mountSources(view.querySelector('[data-sources-body]'), { ...ctx, done: confirmed, followed: Boolean(remake ?? making), blocked: () => remake?.blocked() ?? '', onBusy: (v) => remake?.onBusy(v), onDone: () => { confirmed = true; } });
    confirmed = false;
    facts = mountFacts(view.querySelector('[data-facts]'), { id, api, reload: load, lang: model.lang, done: factsChecked, onDone: () => { factsChecked = true; } });
    factsChecked = false;
    waits = mountWaits(view.querySelector('[data-waits-slot]'), { ...ctx, approved: model.kind === 'approved', blocked: holds.waits.blocked, onBusy: holds.waits.onBusy });
    host.mount((i) => view.querySelector(`#rv-slot-${i}`), { ...ctx, makeAgain: () => waits.start(), blocked: holds.first.blocked, onBusy: holds.first.onBusy });
    // The panel's Reject holds the other boxes while it is on its way; the OK on its way holds the panel.
    change = mountChange(view.querySelector('[data-change-panel]'), { ...ctx, model, onDone: (text) => { notice = text; }, blocked: holds.change.blocked, onBusy: holds.change.onBusy });
    seen = mountSeen(view.querySelector('[data-seen]'), { id, api, player: () => Boolean(view.querySelector('.review-video:not([hidden])')) });
    claims = mountClaims(view.querySelector('[data-claims]'), { ...ctx, id, lang: model.lang });
    dock = mountDock(view.querySelector('.rv-watch'));
    notes.mount(detail);
    showFirst();
    stopWatching = warned ? () => {} : watchWarnings(view.querySelector('.rv-problems'), seeWarnings);
    // Drawn again under his keyboard (after Approve, or a reload): the focus goes to the heading, not to the top of the page.
    if (hadFocus && !view.contains(doc.activeElement)) view.querySelector('.rv-head h2, #mv-h')?.focus();
    if ((notice || ready) && !elsewhere) view.querySelector('#rv-notice')?.focus(); // the change he made, or the finished video: the focus goes to its sentence, not to the page
    notice = '';
  }

  /** The finished video takes the place of the card by itself; an answer that was asked for before it is not drawn any more. */
  function showReady(detail) {
    asked += 1;
    draw(detail, { ready: true });
  }

  async function load(fresh) {
    const mine = ++asked;
    const current = () => alive && mine === asked;
    try {
      const detail = fresh ?? await loadReview(api, id);
      if (current()) draw(detail, { changed: Boolean(fresh) });
    } catch (err) {
      if (!current()) return;
      cleanup();
      model = null;
      view.innerHTML = String(plainPage(failedText(err), { retry: err?.status !== 404 }));
    } finally {
      if (current()) view.removeAttribute('aria-busy');
    }
  }

  /** Where "Go to the first check" leads: his first box not ticked, else the first open check in the list, else nowhere. */
  const firstTarget = () => host.focusTarget()
    ?? (model?.firstOpen ? view.querySelector(`[data-check="${CSS.escape(model.firstOpen)}"]`) : null);

  /** The button shows only while it leads somewhere (every box ticked: hidden; a box ticked off again: back), and counts what is left. */
  function showFirst() {
    const button = view.querySelector('[data-first]');
    if (!button) return;
    if (button.dataset?.see && !warned && view.querySelector('.rv-problems')) { button.hidden = false; button.textContent = button.dataset.see; return; }
    button.hidden = !firstTarget();
    const left = view.querySelectorAll?.('.rv-slot input[type="checkbox"]:not(:checked)').length;
    if (left) button.textContent = fmt(left === 1 ? R.tick.one : R.tick.many, { n: left });
    else if (button.textContent === button.dataset?.see) button.textContent = R.first;
  }

  /** What is wrong has been on the screen: from now the button counts his ticks. */
  function seeWarnings() {
    warned = true;
    showFirst();
  }

  /** A flagged screen's "Play from" button: the review video jumps there and plays, with the focus on it for the keyboard. */
  function playFrom(t) {
    const video = view.querySelector('.review-video');
    if (!video || video.hidden || !Number.isFinite(t) || t < 0) return;
    jump.forget(); // this one plays on: no two seconds
    video.currentTime = t;
    video.scrollIntoView({ block: 'nearest' }); // it stays in view beside the checks (or as the strip): the check he is at is not scrolled away
    video.focus();
    // A refused play (no sound allowed yet, or the file just went missing) leaves the video paused at that moment; the
    // missing-file sentence comes from the video's own error event.
    video.play()?.catch?.(() => {});
  }

  // A tick redraws the slot first (its own listener, lower down), then this one sees the new boxes.
  view.addEventListener('change', showFirst, { signal: stop.signal });

  view.addEventListener('click', (ev) => {
    const button = ev.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-retry')) { view.innerHTML = String(loadingPage()); view.focus?.(); load(); return; }
    if (button.hasAttribute('data-seek')) { playFrom(Number(button.dataset.seek)); return; }
    if (button.hasAttribute('data-play')) { jump.play(Number(button.dataset.play)); return; }
    if (!button.hasAttribute('data-first')) return;
    const wrong = button.dataset?.see && !warned ? view.querySelector('.rv-problems') : null;
    if (wrong) {
      wrong.tabIndex = -1;
      wrong.scrollIntoView({ block: 'start' });
      wrong.focus({ preventScroll: true });
      seeWarnings();
      return;
    }
    const target = firstTarget();
    target?.scrollIntoView({ block: 'center' });
    target?.focus();
  }, { signal: stop.signal });

  // A deleted file: the frame says so instead of staying empty (a media error does not bubble, so it is caught on the way down).
  view.addEventListener('error', (ev) => {
    if (!ev.target?.classList?.contains('review-video')) return;
    ev.target.hidden = true;
    ev.target.parentElement?.querySelector('.rv-missing')?.removeAttribute('hidden');
    seen?.repaint(); // its print of this video is no longer a button
  }, { capture: true, signal: stop.signal });

  view.innerHTML = String(loadingPage()); // the first read only: a later read keeps the page he is on
  load();
  return () => { alive = false; cleanup(); stop.abort(); };
}
