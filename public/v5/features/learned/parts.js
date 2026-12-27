// What the app learned: one press that writes, and how a part is drawn. `page` is { slot(name), live(), say(text) }.
import { createRedraw } from '../../core/redraw.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { partError } from './learned.view.js';

export const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/**
 * A part of the page that reads for itself: read() loads and draws, draw() draws what it holds. `answer` is what its folded line
 * says while it is shut.
 */
export function createPart(page, name, { load, view, answer }) {
  const slot = page.slot(name);
  const redraw = createRedraw(slot, document);
  let data;
  // A fold he opened stays open through a redraw.
  const draw = () => {
    if (data === undefined || !page.live()) return;
    if (answer) page.answer(name, answer(data));
    const open = [...slot.querySelectorAll('details[data-fold][open]')].map((fold) => fold.dataset.fold);
    if (!redraw(String(view(data)))) return;
    for (const fold of slot.querySelectorAll('details[data-fold]')) if (open.includes(fold.dataset.fold)) fold.open = true;
  };
  async function read() {
    try {
      const next = await load();
      if (!page.live()) return;
      data = next;
      draw();
    } catch (err) {
      if (!page.live()) return;
      console.error(`What the app learned: ${name} could not be read`, err);
      redraw(String(partError(why(err), name)));
      if (answer) page.answer(name, L.folds.failed);
    }
  }
  return { read, draw, data: () => data };
}

/**
 * One press that writes: the button waits, `send` runs once, then the line says what happened and `after` reads again. A refusal is shown
 * with the server's own sentence and the button works again. The button that is gone after the redraw hands its focus to its part.
 */
export async function press(page, button, send, { done, after }) {
  if (button.getAttribute('aria-busy') === 'true') return;
  const slot = button.closest('[data-part]');
  button.setAttribute('aria-busy', 'true');
  button.disabled = true;
  page.say('');
  let result;
  try {
    result = await send();
  } catch (err) {
    if (!page.live()) return;
    button.removeAttribute('aria-busy');
    button.disabled = false;
    page.say(fill(L.failed, { why: why(err) }));
    return;
  }
  if (!page.live()) return;
  page.say(typeof done === 'function' ? done(result) : done);
  button.removeAttribute('aria-busy');
  button.disabled = false;
  await after?.(result);
  if (page.live() && (!document.activeElement || document.activeElement === document.body)) slot?.focus({ preventScroll: true });
}
