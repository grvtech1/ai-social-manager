// App v5 W3.2 S7: the Approve box as a slot of the Review screen (review.slots.js, contract in review.host.js). Browser only.
// His ticks live in the host's memo (one visit to the page): a redraw keeps them, leaving the page drops them, and
// freshTicks drops them when the video, its file, its checks or its latest approval changed. After an approve the ticks are
// cleared and the screen loads again (it then shows the approved layout). memo = { ticks, note }: note is a message for
// the next drawing (the video changed under him), shown once.
import { STRINGS } from '../../strings/en.js';
import { postApprove } from './approve.api.js';
import { EMPTY_TICKS, approveModel, freshTicks, tickAccept, tickBox, tickScreen } from './approve.model.js';
import { approveView } from './approve.view.js';

const A = STRINGS.approve;
const CHANGED = 409; // the video file or its checks changed since the page was loaded

/** The selector of the control that has the focus, so the focus comes back to it after a redraw. */
function handleOf(el) {
  if (!el?.hasAttribute) return '';
  for (const a of ['data-box', 'data-screen']) if (el.hasAttribute(a)) return `[${a}="${CSS.escape(el.getAttribute(a))}"]`;
  for (const a of ['data-accept', 'data-go']) if (el.hasAttribute(a)) return `[${a}]`;
  return '';
}

export const approveSlot = Object.freeze({
  mount(el, { detail, api, reload, memo }) {
    const stop = new AbortController();
    let alive = true;
    let busy = false;
    let say = memo.get()?.note ?? '';
    let ticks = freshTicks(detail, memo.get()?.ticks ?? EMPTY_TICKS);
    const keep = (next) => { ticks = next; memo.set(Object.freeze({ ticks, note: '' })); };
    keep(ticks);

    function draw() {
      const active = globalThis.document.activeElement;
      const handle = el.contains(active) ? handleOf(active) : '';
      el.innerHTML = String(approveView(approveModel(detail, ticks), { busy, say }));
      if (handle) el.querySelector(handle)?.focus();
    }

    el.addEventListener('change', (ev) => {
      const box = ev.target;
      if (busy || box?.type !== 'checkbox') return;
      if (box.hasAttribute('data-box')) keep(tickBox(detail, ticks, box.dataset.box, box.checked));
      else if (box.hasAttribute('data-screen')) keep(tickScreen(detail, ticks, box.dataset.screen, box.checked));
      else if (box.hasAttribute('data-accept')) keep(tickAccept(detail, ticks, box.checked));
      say = '';
      draw();
    }, { signal: stop.signal });

    el.addEventListener('click', async (ev) => {
      if (busy || !ev.target.closest('[data-go]')) return;
      const body = approveModel(detail, ticks)?.body;
      if (!body) return;
      busy = true;
      say = '';
      draw();
      try {
        await postApprove(api, detail.item.id, body);
        keep(EMPTY_TICKS);
        if (alive) await reload();
      } catch (err) {
        if (!alive) return;
        busy = false;
        if (err?.status === CHANGED) {
          memo.set(Object.freeze({ ticks: EMPTY_TICKS, note: A.changed }));
          await reload();
          return;
        }
        say = A.failed;
        draw();
      }
    }, { signal: stop.signal });

    draw();
    return Object.freeze({
      cleanup: () => { alive = false; stop.abort(); },
      /** His first box not yet ticked, or null. */
      focusTarget: () => el.querySelector('input[type="checkbox"]:not(:checked)'),
    });
  },
});
