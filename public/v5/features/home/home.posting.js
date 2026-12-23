// App v5 Home: the posting line in the page. The reading and the stop are the Safety screen's own controller (safety.ctl.js): it asks first, sends
// one request however often the button is pressed, and reads the state again after it. Home never asks it to release a stop. Browser only.
import { createSafetyController } from '../settings/safety.ctl.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { postingState } from './status.model.js';
import { postingView } from './posting.view.js';

const at = (name) => `[data-posting="${name}"]`;

/** deps: slot, doc, request(method, path, body), facts() (what else postingState() needs: { mode, signIn, offline }), onChange() (the state read from the app changed). */
export function mountPosting({ slot, doc, request, facts, onChange }) {
  const ctl = createSafetyController({ request });
  let last = '';
  let asked = false;
  let again = false; // a new reading was asked for while a question was open or a request ran: it runs afterwards
  let kept = null; // how a stop ended, when it did not work: a new reading must not take that line away
  let wanted = false; // Stop was pressed while the state was being read: the question opens as soon as it is

  function paint() {
    const state = ctl.state();
    const markup = String(postingView(postingState(state, facts()), { ...state, message: state.message ?? kept }));
    if (markup === last) return;
    const active = slot.contains(doc.activeElement) ? doc.activeElement.dataset.posting : null;
    slot.innerHTML = markup;
    last = markup;
    const opened = Boolean(state.confirm) && !asked;
    asked = Boolean(state.confirm);
    if (opened) focusInPlace(slot.querySelector(at('cancel')));
    else if (active) focusInPlace(slot.querySelector(at(active)) ?? slot.querySelector(at('stop')) ?? slot.querySelector(at('safety')));
  }
  function read() {
    const { message, ops } = ctl.state();
    again = false;
    kept = ops?.stopped ? null : message ?? kept;
    ctl.load();
  }
  function ask() {
    kept = null;
    const { busy, ops } = ctl.state();
    wanted = busy === 'read';
    if (!busy && !ops?.stopped) ctl.askStop(); // never when it is stopped: that would ask to release the stop
  }
  const stopListening = ctl.subscribe((state) => {
    paint();
    if (state.busy) return;
    onChange();
    if (wanted) ask();
    else if (again && !state.confirm) read();
  });

  const onClick = (ev) => {
    const name = ev.target.closest('[data-posting]')?.dataset.posting;
    if (name === 'stop' && ctl.state().confirm) focusInPlace(slot.querySelector(at('cancel')));
    else if (name === 'stop') ask();
    else if (name === 'cancel') ctl.cancelConfirm();
    else if (name === 'confirm') ctl.confirmStop();
  };
  const onKey = (ev) => {
    if (ev.key !== 'Escape' || !ctl.state().confirm) return;
    ev.preventDefault();
    ctl.cancelConfirm();
  };
  slot.addEventListener('click', onClick);
  slot.addEventListener('keydown', onKey);
  paint();

  return Object.freeze({
    paint,
    ops: () => ctl.state().ops,
    /** Reads the state (again); in the middle of a stop it does so when that is over. */
    refresh() {
      if (ctl.state().busy || ctl.state().confirm) again = true;
      else read();
    },
    destroy() {
      stopListening();
      ctl.destroy();
      slot.removeEventListener('click', onClick);
      slot.removeEventListener('keydown', onKey);
    },
  });
}
