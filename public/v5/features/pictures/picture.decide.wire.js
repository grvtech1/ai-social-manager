// UI3 step 9 (S2): the presses of the decision (browser only). A press goes to the flow (picture.flow.js); nothing is sent from here by itself, never on
// load, typing, a change of place or Enter (the link field is not in a form). One press of a button that sends is let through once (core/write-guard.js).
import { createWriteGuard } from '../../core/write-guard.js';

const OPENS = new Set(['approve', 'anyway', 'export', 'post', 'reject', 'again', 'rewrite', 'redraw']);
const SENDS = new Set([...OPENS, 'confirm', 'mark']);

/** ui = { markOpen, markPlatform, markUrl }: what he did in the "I posted it myself" box, kept across redraws. Returns { opener() }. */
export function wireDecide({ view, flow, ui, signal }) {
  const allow = createWriteGuard();
  let opener = '';
  view.addEventListener('click', (ev) => {
    const button = ev.target.closest?.('[data-pic]');
    if (!button || button.disabled) return;
    const act = button.dataset.pic;
    if (SENDS.has(act) && !allow(act)) return;
    if (OPENS.has(act)) { opener = act; flow.press(act); }
    else if (act === 'toggle') flow.toggle(button.dataset.place);
    else if (act === 'looks') flow.looks();
    else if (act === 'cancel') flow.cancel();
    else if (act === 'confirm') flow.confirm();
    else if (act === 'mark') flow.mark({ platform: view.querySelector('input[name="pic-place"]:checked')?.value ?? '', url: view.querySelector('#pic-link')?.value ?? '' });
  }, { signal });
  view.addEventListener('input', (ev) => {
    if (ev.target.id === 'pic-reason' || ev.target.id === 'pic-again') flow.typed(ev.target.value);
    else if (ev.target.id === 'pic-link') ui.markUrl = ev.target.value;
  }, { signal });
  view.addEventListener('change', (ev) => {
    if (ev.target.name === 'pic-place') ui.markPlatform = ev.target.value;
    else if (ev.target.name === 'pic-again-look') flow.look(ev.target.value);
  }, { signal });
  view.addEventListener('toggle', (ev) => { if (ev.target.classList?.contains('pic-mark')) ui.markOpen = ev.target.open; }, { capture: true, signal });
  // Esc closes a modal dialog by itself; it is answered "not now" instead, so the page and the flow agree.
  view.addEventListener('cancel', (ev) => { if (ev.target.id === 'pic-dialog') { ev.preventDefault(); flow.cancel(); } }, { capture: true, signal });
  return Object.freeze({ opener: () => opener });
}

/** After a draw: open the question as a modal (the browser keeps Tab inside it), and put the focus where the state asks. */
export function afterPaint(view, st, opener) {
  const dialog = view.querySelector('#pic-dialog');
  const field = dialog?.querySelector('#pic-reason');
  if (dialog && !dialog.open) {
    dialog.showModal();
    (field ?? dialog.querySelector('[data-pic="cancel"]'))?.focus();
  }
  if (st.focus === 'status' || st.focus === 'error') view.querySelector('#pic-say')?.focus({ preventScroll: true });
  else if (st.focus === 'field') field?.focus();
  else if (st.focus === 'opener') view.querySelector(`[data-pic="${opener}"]`)?.focus({ preventScroll: true });
}
