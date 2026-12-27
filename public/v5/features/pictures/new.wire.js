// The presses and keys of a new picture post (#/pictures/new), handed to the flow (new.flow.js). Nothing is sent by picking or typing; Enter sends nothing (no
// form); one press of "Make it" is let through once (core/write-guard.js).
import { createWriteGuard } from '../../core/write-guard.js';

/** The presses and keys of the page, on any element that has listeners (the browser's, or the test's). */
export function wireNew({ view, flow, signal, allow = createWriteGuard() }) {
  view.addEventListener('click', (ev) => {
    const button = ev.target.closest?.('[data-new]');
    if (!button || button.disabled) return;
    const act = button.dataset.new;
    if (act === 'retry') flow.open();
    else if (act === 'looks') flow.looks(true);
    else if (act === 'make' && allow('make')) flow.make();
  }, { signal });
  let pressed = false; // the last thing he did was a press, not a key
  view.addEventListener('pointerdown', () => { pressed = true; }, { signal });
  view.addEventListener('keydown', () => { pressed = false; }, { signal });
  view.addEventListener('change', (ev) => {
    const { name, value } = ev.target;
    if (name === 'pic-about') { flow.pick(value); if (value === 'own' && pressed) view.querySelector('#pn-own')?.focus(); } // the arrow keys walk over the choices: they stay there
    else if (name === 'pic-own-kind') flow.ownKind(value);
    else if (name === 'pic-shape') flow.shape(value);
    else if (name === 'pic-look') flow.look(value);
  }, { signal });
  view.addEventListener('input', (ev) => {
    if (ev.target.id === 'pn-own') flow.own(ev.target.value);
    else if (ev.target.id === 'pn-note') flow.note(ev.target.value);
  }, { signal });
}
