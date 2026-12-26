// "Have I shown this before?" on Check: asks, draws the slip, then asks once more for the pictures it has to make. The screen
// never waits for it, and it changes nothing: no tick, no hold on the OK.
import { loadSeen } from './seen.api.js';
import { seenModel, picturesWanted, picturesFailed, picturesAgain } from './seen.model.js';
import { seenView, lookingView, failedView } from './seen.view.js';
import { SEEN as T } from '../../strings/en.seen.js';

const CONTROLS = 'a, button, summary';

/** `player`: does Check show a player for this video right now (a missing file takes it away after the slip was drawn). */
export function mountSeen(box, { id, api, now = () => Date.now(), player = () => true }) {
  if (!box) return null;
  const stop = new AbortController();
  const status = box.querySelector('[data-seen-status]');
  const body = box.querySelector('[data-seen-body]');
  let alive = true;
  let last = null;

  const paint = (answer) => {
    last = answer;
    // A control's place inside the slip, so a redraw (the pictures arrived) leaves the keyboard where it was.
    const at = [...body.querySelectorAll(CONTROLS)].indexOf(body.ownerDocument.activeElement);
    const open = [...body.querySelectorAll('details')].map((d) => d.open);
    const model = seenModel(answer, { contentId: id, now: now(), player: player() });
    body.innerHTML = String(seenView(model));
    body.querySelectorAll('details').forEach((d, i) => { d.open = Boolean(open[i]); });
    // He may have scrolled on while the pictures were made: the focus comes back, the page does not move.
    if (at >= 0) body.querySelectorAll(CONTROLS)[at]?.focus({ preventScroll: true });
    if (status.textContent !== model.summary) status.textContent = model.summary;
  };

  /** A press inside the slip replaces what it was on: the slip itself holds the keyboard meanwhile. */
  const hold = () => {
    const held = box.contains(box.ownerDocument.activeElement);
    if (held) box.focus({ preventScroll: true });
    return held;
  };

  async function pictures() {
    const asked = last;
    try {
      const full = await loadSeen(api, id, { pictures: true, signal: stop.signal });
      if (alive) paint(full);
    } catch {
      if (alive) paint(picturesFailed(asked));
    }
  }

  async function load() {
    const held = hold();
    box.hidden = false;
    status.textContent = ''; // emptied, so the same sentence is read aloud again
    body.innerHTML = String(lookingView());
    try {
      const answer = await loadSeen(api, id);
      if (!alive) return;
      paint(answer);
    } catch {
      if (!alive) return;
      // His screen says it in one fixed sentence with a way to try again; the server logs what went wrong.
      last = null;
      body.innerHTML = String(failedView());
      status.textContent = T.failed;
      if (held && box.ownerDocument.activeElement === box) body.querySelector('[data-seen-retry]')?.focus({ preventScroll: true });
      return;
    }
    if (picturesWanted(last)) await pictures();
  }

  box.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-seen-retry]')) { load(); return; }
    if (!ev.target.closest('[data-seen-pictures]') || !last) return;
    hold();
    paint(picturesAgain(last));
    pictures();
  }, { signal: stop.signal });
  load();
  return {
    repaint() { if (alive && last) paint(last); },
    cleanup() { alive = false; stop.abort(); },
  };
}
