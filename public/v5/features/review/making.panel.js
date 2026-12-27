// The card of Check while there is no finished video to check, on the page: it draws what making.controller.js says, writes the seconds into their
// places, takes his presses, and tells a screen reader each new step once.
import { focusInPlace } from '../../core/focus-in-place.js';
import { createRedraw } from '../../core/redraw.js';
import { MAKING as M } from '../../strings/en.making.js';
import { onPictureError } from '../../ui/video-picture.js';
import { makingController } from './making.controller.js';
import { READY_PAGE } from './making.model.js';
import { makingShell, makingView } from './making.view.js';

const SECOND = 1000;
const HEADING = '#mv-h';

/**
 * slot: the place of the card (review.view.js), or null when this page has none. data: the app's list of videos (it knows the picture). writing(): he is
 * typing on this page. The rest is for the controller. leave(detail): the video is there; while he is typing it waits for his press.
 */
export function mountMaking(slot, { data, writing, leave, timers = globalThis, ...ctx }) {
  if (!slot) return null;
  const doc = slot.ownerDocument;
  slot.innerHTML = String(makingShell());
  const heard = slot.querySelector('[data-mv-heard]');
  const body = slot.querySelector('[data-mv-body]');
  const draw = createRedraw(body, doc);
  const stop = new AbortController();
  const picture = () => data.store.get().snapshot?.videos.find((v) => v.id === ctx.detail.item.id) ?? null;
  const say = (text) => { heard.textContent = text; };
  let controller = null;
  let ready = null; // the finished video, while he is typing
  let ui = null;

  function clock() {
    const times = controller?.times();
    body.querySelectorAll('[data-mv]').forEach((el) => { el.textContent = times?.[el.dataset.mv] ?? ''; });
  }

  function paint(next) {
    ui = next;
    const held = body.contains(doc.activeElement);
    draw(String(makingView(ui.page, { ...ui, picture: picture() })));
    clock();
    if (next.focus && (held || doc.activeElement === doc.body)) focusInPlace(body.querySelector(next.focus)); // his own press led here
    else if (held && !body.contains(doc.activeElement)) body.querySelector(HEADING).focus(); // the control he was on is gone
  }

  controller = makingController({ ...ctx, paint, say, leave: (detail) => {
    if (!writing()) { leave(detail); return; }
    ready = detail;
    paint({ page: READY_PAGE });
    say(M.isReady);
  } });
  clock();

  body.addEventListener('click', (ev) => {
    const action = ev.target.closest('[data-mv-do]')?.dataset.mvDo;
    if (!action) return;
    if (ready) leave(ready);
    else controller.press(action);
  }, { signal: stop.signal });
  body.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !ui.ask) return;
    ev.preventDefault();
    controller.press('no');
  }, { signal: stop.signal });
  body.addEventListener('error', onPictureError, { capture: true, signal: stop.signal });
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') controller.look(); }, { signal: stop.signal });

  const offData = data.store.subscribe(() => paint({ ...ui, focus: null }));
  if (!data.store.get().snapshot) data.load();
  const ticking = timers.setInterval(clock, SECOND);
  return { cleanup() { stop.abort(); offData(); timers.clearInterval(ticking); controller.cleanup(); } };
}
