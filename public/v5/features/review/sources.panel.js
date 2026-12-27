import { focusInPlace } from '../../core/focus-in-place.js';
import { REMAKE } from '../../strings/en.remake.js';
import { sourcesController } from './sources.controller.js';
import { sourcesView } from './sources.view.js';

/** Fills the box of the sources (sources.view.js sourcesPanel); null when the page has none. */
export function mountSources(body, options) {
  if (!body) return null;
  const stop = new AbortController();
  let previous;
  const paint = (state) => {
    const focused = body.contains(body.ownerDocument.activeElement);
    const back = previous?.phase === 'ask' && state.phase === 'idle';
    const target = state.phase === 'ask' ? '[data-source-act="back"]' : back ? `[data-source="${CSS.escape(previous.id)}"]` : '[data-source-act]';
    previous = state;
    // A question, an answer on its way or "marked as checked" is never left inside a folded line.
    if (state.done || state.say || state.phase !== 'idle') body.closest?.('details')?.setAttribute('open', '');
    body.innerHTML = String(sourcesView(state));
    if (focused) focusInPlace(body.querySelector(target) ?? body);
  };
  const controller = sourcesController({ ...options, paint });
  body.addEventListener('click', (ev) => {
    const button = ev.target.closest('[data-source-act]');
    if (button) controller.press(button.dataset.sourceAct, button.dataset.source);
  }, { signal: stop.signal });
  body.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || previous.phase !== 'ask') return;
    ev.preventDefault();
    controller.press('back');
  }, { signal: stop.signal });
  return {
    blocked: () => (controller.sending() ? REMAKE.blocked : ''),
    unsay: controller.unsay,
    onBusy(value) { body.inert = value; }, // while his approval is being sent
    cleanup() { stop.abort(); controller.cleanup(); },
  };
}
