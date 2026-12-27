// App v5 (UI3 parity, slice A): the small DOM helpers of the Settings screen (read a control, flip a switch, show an error, bring a field
// into view). Browser only; the rules they use are in settings.model.js and the words in settings.view.js.
import { settings as W } from '../../strings/en.settings.js';
import { defOf, valueNow, isShown, formatControl } from './settings.model.js';
import { errorText } from './settings.view.js';
import { fmt } from '../../strings/en.js';

export const FIELD = 'input:not([type="radio"]):not([type="checkbox"]), textarea, select';
export const CONTROLS = '.set-ctl, .set-ro';

/** What a control holds now, before it is parsed: a string, a boolean (switch) or a list (many choices). */
export function rawOf(ctl, def) {
  if (def.kind === 'seg') return ctl.querySelector('input[type="radio"]:checked')?.value ?? '';
  if (def.kind === 'switch') return ctl.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true';
  if (def.kind === 'multi') return [...ctl.querySelectorAll('input[type="checkbox"]:checked')].map((i) => i.value);
  return ctl.querySelector(FIELD)?.value ?? '';
}

/** Flips a switch button (state, look and its word) and returns the new state. */
export function flipSwitch(button) {
  const on = button.getAttribute('aria-checked') !== 'true';
  button.setAttribute('aria-checked', on ? 'true' : 'false');
  button.classList.toggle('on', on);
  const word = button.querySelector('.tg-w');
  if (word) word.textContent = on ? W.on : W.off;
  return on;
}

/** Fills or clears the error line of a field and ties it to the control (aria-invalid, aria-describedby). */
export function showError(ctl, def, code) {
  const slot = ctl.querySelector('.set-err');
  const input = ctl.querySelector(FIELD);
  if (slot) { slot.textContent = code ? errorText(code, def) : ''; slot.hidden = !code; }
  if (!input) return;
  const ids = new Set((input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean));
  if (code) { if (slot?.id) ids.add(slot.id); input.setAttribute('aria-invalid', 'true'); } else { if (slot?.id) ids.delete(slot.id); input.removeAttribute('aria-invalid'); }
  if (ids.size) input.setAttribute('aria-describedby', [...ids].join(' ')); else input.removeAttribute('aria-describedby');
}

/** Puts a field's box back to a saved value (text and number boxes) and clears its error, for a field that was hidden with a wrong value in it. */
export function resetBox(ctl, def, value) {
  const input = ctl.querySelector(FIELD);
  if (input) input.value = formatControl(def.kind, value);
  showError(ctl, def, null);
}

/** After a change: a field that waits on another choice shows or hides at once, and so do the "more" fold and the "all wait" note of its card. */
export function syncShown(root, store) {
  const valueOf = (p) => valueNow(store, p);
  for (const box of root.querySelectorAll(CONTROLS)) {
    const def = defOf(box.dataset.path);
    if (def?.showIf) box.hidden = !isShown(def, valueOf);
  }
  for (const fold of root.querySelectorAll('details.set-more')) {
    const shown = [...fold.querySelectorAll(CONTROLS)].filter((b) => !b.hidden).length;
    fold.hidden = shown === 0;
    const label = fold.querySelector('summary');
    if (label) label.textContent = fmt(W.more, { n: shown });
  }
  for (const note of root.querySelectorAll('.set-note[data-when-empty]')) {
    note.hidden = [...(note.parentElement?.querySelectorAll(CONTROLS) ?? [])].some((b) => !b.hidden);
  }
}

/** The box of one field. Looked up by comparing the name, never by building a selector from it. */
export const boxOf = (root, path) => [...root.querySelectorAll(CONTROLS)].find((b) => b.dataset.path === path) ?? null;

/**
 * Opens the folds around a field, shows its group with `showGroup(id)`, and puts focus on its control. Returns whether focus is now on it:
 * false for an unknown field and for a hidden one (it waits on another choice; its group and fold are open, but nobody can see a hidden box),
 * so the caller can put focus somewhere else.
 */
export function reveal(root, path, showGroup) {
  const box = boxOf(root, path);
  if (!box) return false;
  const panel = box.closest('.set-panel');
  if (panel?.hidden) showGroup(panel.id.replace(/^set-p-/, ''));
  for (let fold = box.closest('details'); fold; fold = fold.parentElement?.closest('details')) fold.open = true;
  if (box.hidden) return false;
  const field = box.querySelector(`${FIELD}, [role="switch"], input[type="radio"]:checked, input[type="radio"], input[type="checkbox"]`);
  if (field) { field.focus(); box.scrollIntoView?.({ block: 'nearest' }); } // the whole field with its help line, not only the box he types in
  else box.scrollIntoView?.({ block: 'center' }); // shown as words only (set on the laptop): nothing to focus, so it is brought into view
  return true;
}
