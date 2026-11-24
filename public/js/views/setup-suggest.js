// R5 P5b: the Settings switch "Suggest edits (beta)" (settings.aiEdit.proposals), shown under the AI choice in Settings > AI.
// It is a card of its own, outside the big settings form and without a name, so Save of that form never touches it: turning it
// on or off sends only { aiEdit: { proposals } } through the usual PUT /api/settings (the server validates it as for any setting).
import { api, html, raw, toast } from '../lib.js';
import { SUGGEST_SWITCH as W } from '../strings.js';
import { suggestPayload, suggestSwitchState } from '../setup-suggest-model.js';

/** The card for the settings as the server holds them now. */
export function suggestSwitchCard(settings) {
  const { checked, disabled, reason } = suggestSwitchState(settings);
  return html`<div class="card suggest-switch" data-suggest-switch>
    <label class="field check" for="suggest-switch">
      <input type="checkbox" id="suggest-switch" data-suggest-input aria-describedby="suggest-switch-help${reason ? ' suggest-switch-reason' : ''}" ${checked ? raw('checked') : ''} ${disabled ? raw('disabled') : ''}>
      <span>${W.label}<div class="help" id="suggest-switch-help">${W.help}</div></span>
    </label>
    ${reason ? html`<p class="small suggest-reason" id="suggest-switch-reason" data-suggest-reason>${reason}</p>` : ''}
  </div>`;
}

/** Save on change; a refused save puts the box back as it was and says so. */
export function wireSuggestSwitch(target) {
  const input = target.querySelector('[data-suggest-input]');
  if (!input) return;
  input.addEventListener('change', async () => {
    const want = input.checked;
    const hadFocus = document.activeElement === input;
    input.disabled = true;
    try {
      await api('PUT', '/api/settings', suggestPayload(want));
      window.dispatchEvent(new Event('app:settings-changed'));
      toast(want ? W.savedOn : W.savedOff);
    } catch (err) {
      input.checked = !want;
      toast(`${W.failed} ${err?.message ?? ''}`.trim(), 'bad');
    } finally {
      input.disabled = false;
      // disabling a focused box can drop the keyboard focus: give it back, unless he has moved on to something else
      if (hadFocus && (!document.activeElement || document.activeElement === document.body)) input.focus();
    }
  });
}
