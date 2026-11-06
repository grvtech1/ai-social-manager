// R4-V2 P3-B1: on/off switch. role=switch + aria-checked, and the word On / Off is visible (not colour alone).
import { html } from '../core/dom.js';
import { attr, safeId } from './button.js';

const WORD = Object.freeze({ on: 'On', off: 'Off' });

/**
 * switchControl({ id, labelledBy, on, describedBy?, disabled? }): describedBy = the id of a visible line about the switch (a reason, a hint);
 * disabled = unavailable (aria-disabled; the page's click handler ignores it and the line says why).
 */
export function switchControl({ id, labelledBy, on = false, describedBy = null, disabled = false } = {}) {
  return html`<button class="switch" type="button" role="switch" id="${safeId(id, 'switchControl')}" aria-checked="${on ? 'true' : 'false'}" aria-labelledby="${safeId(labelledBy, 'switchControl labelledBy')}"${attr('aria-describedby', describedBy ? safeId(describedBy, 'switchControl describedBy') : null)}${attr('aria-disabled', disabled ? 'true' : null)}><span class="track" aria-hidden="true"></span><span class="sw-word" aria-hidden="true">${on ? WORD.on : WORD.off}</span></button>`;
}

/** Flips one switch element (aria-checked and the word). Returns the new state. */
export function toggleSwitch(el) {
  const next = el.getAttribute('aria-checked') !== 'true';
  el.setAttribute('aria-checked', next ? 'true' : 'false');
  const word = el.querySelector('.sw-word');
  if (word) word.textContent = next ? WORD.on : WORD.off;
  return next;
}

/** One delegated click listener on `root`; `onChange(el, state)` lets the caller mark the page dirty. */
export function bindSwitches(root, onChange = () => {}) {
  root.addEventListener('click', (ev) => {
    const el = ev.target?.closest?.('button.switch[role="switch"]');
    if (el) onChange(el, toggleSwitch(el));
  });
}
