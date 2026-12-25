// "Have I shown this before?" on Check: asks, draws the slip, then asks once more for the pictures it has to make. The screen
// never waits for it, and it changes nothing: no tick, no hold on the OK.
import { loadSeen } from './seen.api.js';
import { seenModel, picturesWanted, picturesFailed } from './seen.model.js';
import { seenView, lookingView, failedView } from './seen.view.js';

/** A control's own address inside the slip, so a redraw (the pictures arrived) leaves the keyboard where it was. */
const pathOf = (body, el) => {
  const all = [...body.querySelectorAll('a, button, summary')];
  return all.indexOf(el);
};

export function mountSeen(box, { id, api, now = () => Date.now() }) {
  if (!box) return null;
  const stop = new AbortController();
  const status = box.querySelector('[data-seen-status]');
  const body = box.querySelector('[data-seen-body]');
  let alive = true;

  const paint = (answer) => {
    const at = pathOf(body, body.ownerDocument.activeElement);
    const open = [...body.querySelectorAll('details')].map((d) => d.open);
    const model = seenModel(answer, { contentId: id, now: now() });
    body.innerHTML = String(seenView(model));
    body.querySelectorAll('details').forEach((d, i) => { d.open = Boolean(open[i]); });
    // The pictures arrive while he may have scrolled on: the focus comes back, the page does not move.
    if (at >= 0) body.querySelectorAll('a, button, summary')[at]?.focus({ preventScroll: true });
    if (status.textContent !== model.summary) status.textContent = model.summary;
  };

  async function load() {
    box.hidden = false;
    body.innerHTML = String(lookingView());
    let answer;
    try {
      answer = await loadSeen(api, id);
      if (!alive) return;
      paint(answer);
    } catch {
      // His screen says it in one fixed sentence with a way to try again; the server logs what went wrong.
      if (alive) body.innerHTML = String(failedView());
      return;
    }
    if (!picturesWanted(answer)) return;
    try {
      const full = await loadSeen(api, id, { pictures: true });
      if (alive) paint(full);
    } catch {
      if (alive) paint(picturesFailed(answer));
    }
  }

  box.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-seen-retry]')) load();
  }, { signal: stop.signal });
  load();
  return { cleanup() { alive = false; stop.abort(); } };
}
