// App v5 W3.2 S7: the Approve box as a slot of the Review screen (review.slots.js, contract in review.host.js). Browser only.
// His ticks live in the host's memo (one visit to the page): a redraw keeps them, leaving the page drops them, and
// freshTicks drops them when the video, its file, its checks or its latest approval changed. After an approve the ticks are
// cleared and the screen loads again (it then shows the approved layout). memo = { ticks, note, minutes }: minutes is what
// he wrote in the box that may stay empty (not a tick, so a changed video keeps it); note says how the last
// press ended when the screen had to load again ('refused' or 'unknown'), shown once on the next drawing.
// With a change of his that waits in Edit (detail.editWaits) both screens ask once: "Approve it as it is?". makeAgain() = "Make it again first" (Check).
// The Post screen (UI3 D1b) also gives ask (a question before anything is sent; the Review screen sends on the one press, as before),
// blocked() (the sentence why nothing may be sent now, or '') and onBusy(true/false) around the request and the reading after it.
//   refused: the app said no (409, 422, any 4xx). The screen loads again; if that dropped his ticks the video changed under
//            him, else the reason Approve is grey (or the refusal sentence) is what to read.
//   unknown: no answer, or the app failed (offline, timeout, 5xx): it may have been approved, so the screen loads again to show it.
import { STRINGS } from '../../strings/en.js';
import { MINUTES } from '../../strings/en.results-draw.js';
import { postApprove } from './approve.api.js';
import { EMPTY_TICKS, approveModel, freshTicks, minutesOf, tickAccept, tickBox, tickScreen } from './approve.model.js';
import { approveView } from './approve.view.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const A = STRINGS.approve;
const unknownEnd = (err) => err?.code === 'offline' || err?.code === 'timeout' || !(err?.status >= 400 && err?.status < 500);

/** The selector of the control that has the focus, so the focus comes back to it after a redraw. */
function handleOf(el) {
  if (!el?.hasAttribute) return '';
  for (const a of ['data-box', 'data-screen']) if (el.hasAttribute(a)) return `[${a}="${CSS.escape(el.getAttribute(a))}"]`;
  for (const a of ['data-accept', 'data-ask', 'data-again', 'data-q', 'data-yes', 'data-go', 'data-minutes']) if (el.hasAttribute(a)) return `[${a}]`;
  return '';
}

export const approveSlot = Object.freeze({
  mount(el, { detail, api, reload, memo, ask = false, makeAgain = null, blocked = () => '', onBusy = () => {} }) {
    const stop = new AbortController();
    let alive = true;
    let busy = false;
    const { editWaits } = detail;
    const was = memo.get();
    let ticks = freshTicks(detail, was?.ticks ?? EMPTY_TICKS);
    let minutes = was?.minutes ?? '';
    // A note belongs to the press that made it: still the same ticks (nothing changed), or for 'refused' ticks just dropped.
    const same = ticks === was?.ticks;
    let say = was?.note === 'unknown' ? (same ? A.unknown : '') : was?.note === 'refused' ? (same ? was.why || A.refused : A.changed) : was?.note === 'editWaits' && !same ? A.changed : '';
    let asking = same && was.note === 'editWaits' && Boolean(editWaits); // he changed something in Edit while this page was open: asked now
    const keep = (next) => { ticks = next; memo.set(Object.freeze({ ticks, note: '', minutes })); };
    keep(ticks);

    function draw() {
      const active = globalThis.document.activeElement;
      const handle = el.contains(active) ? handleOf(active) : '';
      el.innerHTML = String(approveView(approveModel(detail, ticks), { busy, say, asking, minutes, id: detail.item.id, makes: Boolean(makeAgain) }));
      if (handle) focusInPlace(el.querySelector(handle));
    }

    // Kept as he types; nothing is drawn again, so the cursor stays where it is.
    el.addEventListener('input', (ev) => {
      if (busy || !ev.target.hasAttribute?.('data-minutes')) return;
      minutes = ev.target.value;
      keep(ticks);
      if (say !== MINUTES.bad) return;
      say = '';
      el.querySelector('.ap-say')?.remove();
    }, { signal: stop.signal });

    el.addEventListener('change', (ev) => {
      const box = ev.target;
      if (busy || box?.type !== 'checkbox') return;
      if (box.hasAttribute('data-box')) keep(tickBox(detail, ticks, box.dataset.box, box.checked));
      else if (box.hasAttribute('data-screen')) keep(tickScreen(detail, ticks, box.dataset.screen, box.checked));
      else if (box.hasAttribute('data-accept')) keep(tickAccept(detail, ticks, box.checked));
      say = '';
      asking = false; // the question was about the ticks as they were
      draw();
    }, { signal: stop.signal });

    const toQuestion = () => focusInPlace(el.querySelector(editWaits ? '[data-q]' : '[data-ask]')); // never on a yes: a second Enter must not send it

    /** The question closes and the focus goes back to Approve. */
    const keepBack = () => {
      asking = false;
      draw();
      el.querySelector('[data-go]')?.focus();
    };

    el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !asking || busy) return;
      ev.preventDefault();
      keepBack();
    }, { signal: stop.signal });

    el.addEventListener('click', async (ev) => {
      if (busy) return;
      if (asking && ev.target.closest('[data-ask]')) { keepBack(); return; }
      if (asking && ev.target.closest('[data-go]')) { toQuestion(); return; }
      if (asking && ev.target.closest('[data-again]')) { asking = false; draw(); makeAgain(); return; }
      const yes = asking && Boolean(ev.target.closest('[data-yes]'));
      if (!yes && (asking || !ev.target.closest('[data-go]'))) return;
      const ready = approveModel(detail, ticks)?.body;
      if (!ready) return;
      // A number that cannot be kept is said before anything is sent: it must not be dropped without a word.
      const took = minutesOf(minutes);
      if (!took.ok) { say = MINUTES.bad; asking = false; draw(); el.querySelector('[data-minutes]')?.focus(); return; }
      const body = { ...ready, ...(took.minutes === null ? {} : { minutesSpent: took.minutes }), ...(editWaits ? { withoutEdits: editWaits.rev } : {}) };
      const why = blocked();
      if (why) { say = why; asking = false; draw(); el.querySelector('[data-go]')?.focus(); return; }
      say = '';
      if ((ask || editWaits) && !yes) {
        asking = true;
        draw();
        toQuestion();
        return;
      }
      busy = true;
      onBusy(true);
      draw();
      try {
        await postApprove(api, detail.item.id, body);
        minutes = '';
        keep(EMPTY_TICKS);
        if (alive) await reload();
      } catch (err) {
        if (!alive) return;
        busy = false;
        // A hidden copy that still waits greys nothing out, so the server's own sentence is what says why (screen-hold.js).
        const why = err?.code === 'screen_waiting' ? err.message : '';
        memo.set(Object.freeze({ ticks, note: err?.code === 'edit_waiting' ? 'editWaits' : unknownEnd(err) ? 'unknown' : 'refused', why, minutes }));
        await reload();
      } finally {
        onBusy(false);
      }
    }, { signal: stop.signal });

    draw();
    if (asking) toQuestion();
    return Object.freeze({
      cleanup: () => { alive = false; stop.abort(); },
      /** Takes this sentence off the box when it is the one shown: what it said is over. */
      unsay: (sentence) => {
        if (say !== sentence) return;
        say = '';
        draw();
      },
      /** His first box not yet ticked, or null. */
      focusTarget: () => el.querySelector('input[type="checkbox"]:not(:checked)'),
    });
  },
});
