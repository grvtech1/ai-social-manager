// UI3 step 4 (F3): the "Change something" panel of the Review screen. It opens and closes, keeps the focus right, and runs Reject through the
// Post screen's own flow (features/post/decide.flow.js: reason box, off while jobs run, one request, then a new reading). Nothing is sent
// until a row is chosen; the words and the pictures are links. model = reviewModel(detail): { id, workshop }.
// onDone(text) = the video was rejected: the sentence to show where the page is drawn again (with the note about copies already sent).
// blocked() = the sentence of another change on the screen that is on its way, or ''; onBusy(on) = this panel's request started or ended.
import { focusInPlace } from '../../core/focus-in-place.js';
import { decide as D } from '../../strings/en.decide.js';
import { createDecide } from '../post/decide.flow.js';
import { decideApi } from '../post/decide.api.js';
import { videoChoices } from '../post/decide.model.js';
import { loadReview } from './review.api.js';
import { changeBody } from './change.view.js';
import { madeKind } from './change.model.js';

const FOCUS = Object.freeze({ confirm: '[data-pd="no"]', field: '#pd-why', error: '#pd-err' });

export function mountChange(panel, { detail: first, model, api, reload, onDone = () => {}, blocked = () => '', onBusy = () => {} }) {
  if (!panel) return null;
  const body = panel.querySelector('[data-change-body]');
  const opener = panel.querySelector('[data-change="open"]');
  const more = panel.querySelector('[data-change-more]'); // "Check again" (remake.panel.js sets data-busy while it has something to say)
  const showMore = () => { if (more) { more.dataset.open = String(open); more.hidden = !(open || more.dataset.busy === 'true'); } };
  if (!body || !opener) return null;
  const stop = new AbortController();
  let detail = first;
  let open = false;
  let approving = false; // the OK is on its way: this panel waits
  let sending = false;

  const makeFlow = () => createDecide({
    calls: decideApi(api, model.id),
    contentId: model.id,
    reload: async () => { detail = await loadReview(api, model.id); },
    detail: () => detail,
    blocked: () => approving || Boolean(blocked()),
    onChange: (s) => {
      if (s.busy !== sending) { sending = s.busy; onBusy(sending); }
      draw();
      if (s.done) { onDone(s.done); reload(); return; } // rejected: the screen is drawn again from the new reading, with this sentence
      focusFor(s);
    },
    onJobs: () => draw(),
  });

  let flow = makeFlow();

  const markup = () => String(changeBody({ id: model.id, workshop: model.workshop, made: madeKind(detail, model.workshop), choices: videoChoices(detail), state: flow.state() }));

  /** What holds the focus, as a selector that finds it again after a redraw. */
  function held() {
    const active = body.ownerDocument?.activeElement;
    if (!active || !body.contains(active)) return '';
    if (active.id) return `#${active.id}`;
    const { pd, change, row } = active.dataset ?? {};
    return pd ? `[data-pd="${pd}"]` : change ? `[data-change="${change}"]` : row ? `[data-row="${row}"]` : '';
  }

  function draw() {
    if (!open) return;
    const keep = held();
    body.innerHTML = markup();
    if (keep) focusInPlace(body.querySelector(keep) ?? body.querySelector(`[data-pd="${flow.state().opener}"]`) ?? body);
  }

  function focusFor(s) {
    const target = s.focus === 'opener' ? `[data-pd="${s.opener}"]` : FOCUS[s.focus];
    if (!open || !target) return;
    const el = body.querySelector(target);
    focusInPlace(el && !el.disabled ? el : body.querySelector('#pd-err') ?? body);
  }

  function show() {
    if (!flow.state().stale) flow = makeFlow(); // an old error or reason does not come back; a page that could not be read stays held
    open = true;
    opener.setAttribute('aria-expanded', 'true');
    body.hidden = false;
    body.innerHTML = markup();
    showMore();
    focusInPlace(body.querySelector('.rv-ch-row') ?? body);
    flow.checkJobs(); // the Reject row waits for this reading
  }

  function close() {
    if (sending) return;
    flow.cancel();
    open = false;
    opener.setAttribute('aria-expanded', 'false');
    body.hidden = true;
    body.innerHTML = '';
    showMore();
    focusInPlace(opener);
  }

  panel.addEventListener('click', (ev) => {
    const t = ev.target?.closest?.('[data-change], [data-pd]');
    if (!t) return;
    const { change, pd } = t.dataset;
    if (change === 'open') return open ? close() : show();
    if (change === 'close') return close();
    if (pd === 'no') return flow.cancel();
    if (pd === 'go') return flow.submit(body.querySelector('#pd-why')?.value);
    if (flow.state().step) return focusInPlace(body.querySelector('[data-pd="no"]')); // a second press while the question is open
    return flow.press(pd);
  }, { signal: stop.signal });

  panel.addEventListener('input', (ev) => {
    if (ev.target?.id === 'pd-why') flow.typed(ev.target.value);
  }, { signal: stop.signal });

  // Escape closes the open question first, then the panel; while a request is on its way it does nothing.
  panel.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !open || sending) return;
    ev.preventDefault();
    if (flow.state().step) flow.cancel();
    else close();
  }, { signal: stop.signal });

  panel.hidden = false;
  return Object.freeze({
    blocked: () => (sending ? D.busyElsewhere : ''),
    settled: () => { flow.settled(); },
    onBusy(on) { approving = on; panel.inert = on; },
    cleanup() { stop.abort(); },
  });
}
