import { focusInPlace } from '../../core/focus-in-place.js';
import { REMAKE as T } from '../../strings/en.remake.js';
import { choices } from './remake.model.js';
import { remakeController } from './remake.controller.js';
import { remakeView } from './remake.view.js';

export function mountRemake(panel, { detail, api, reload, onFree = () => {} }) {
  if (!panel || !choices(detail).open) return null;
  const body = panel.querySelector('[data-remake-body]');
  const stop = new AbortController();
  let previous, lastMarkup, approving = false;
  const paint = (state) => {
    const active = body.ownerDocument.activeElement;
    const focused = body.contains(active);
    const back = previous?.phase === 'ask' && state.phase === 'idle';
    const target = state.phase === 'ask' ? 'back' : back ? previous.stage : active?.dataset?.remake;
    const freed = previous?.locked && !state.locked;
    previous = state;
    if (freed) onFree(); // the sentence that told him to wait is over
    // Under "Change something" (change.view.js): work on the video, or what came of it, is shown without a press.
    const more = panel.closest?.('[data-change-more]');
    if (more) {
      // After a make that failed, "make it again" is what the page speaks of: it shows without a press too.
      const broken = ['failed', 'cancelled'].includes(detail.render?.status) && choices(detail).render;
      more.dataset.busy = String(broken || !['idle', 'loading', 'reading'].includes(state.phase));
      more.hidden = !(more.dataset.busy === 'true' || more.dataset.open === 'true');
    }
    const markup = String(remakeView(state));
    if (lastMarkup === markup) return;
    lastMarkup = markup;
    body.innerHTML = markup;
    if (focused) focusInPlace((target && body.querySelector(`[data-remake="${target}"]`)) || body);
  };
  const controller = remakeController({ detail, api, reload, paint });
  body.addEventListener('click', (ev) => {
    const action = ev.target.closest('[data-remake]')?.dataset.remake;
    if (action && !approving) controller.press(action);
  }, { signal: stop.signal });
  body.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && previous?.phase === 'ask') {
      ev.preventDefault();
      ev.stopPropagation(); // the panel around it (change.controller.js) closes on Escape too
      controller.press('back');
    }
  }, { signal: stop.signal });
  panel.hidden = false;
  controller.refresh();
  return {
    blocked: () => previous?.locked ? T.blocked : '',
    onBusy(value) { approving = value; panel.inert = value; },
    cleanup() { stop.abort(); controller.cleanup(); },
  };
}
