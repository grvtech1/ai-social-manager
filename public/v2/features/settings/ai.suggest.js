// "Suggest edits (beta)" switch (settings.aiEdit.proposals) in Settings > AI (v2 parity with v1 setup-suggest.js).
// Own card outside the route save form so toggling writes only { aiEdit: { proposals } } immediately.
import { html } from '../../core/dom.js';
import { switchControl, toggleSwitch } from '../../ui/switch.js';
import { STRINGS } from '../../strings/en.js';
import { saveSettings } from './ai.api.js';
import { card, done, problem, errorText } from './settings-a.parts.js';

const T = STRINGS.settingsA;

/** Pure switch state matching setup-suggest-model: cannot turn ON while AI Edit uses Main AI. */
export function suggestState(settings) {
  const ai = settings?.aiEdit;
  const checked = ai?.proposals === true;
  const main = ai?.ai === 'main';
  return { checked, disabled: main && !checked, reason: main ? T.ai.suggest.needsFree : '' };
}

/** Renders the Suggest edits card HTML for Settings > AI. */
export function suggestHtml(settings, { readOnly = false } = {}) {
  const A = T.ai.suggest;
  const st = suggestState(settings);
  const note = st.reason || A.help;
  return card({
    id: 'ai-suggest',
    title: A.title,
    sub: A.sub,
    body: html`<div class="pp-set-switch"><span class="pp-set-switch__text"><span class="field-label" id="ai-suggest-l">${A.label}</span><span class="hint" id="ai-suggest-hint">${note}</span></span>${switchControl({ id: 'ai-suggest-sw', labelledBy: 'ai-suggest-l', on: st.checked, describedBy: 'ai-suggest-hint', disabled: readOnly || st.disabled })}</div>${readOnly ? html`<p class="pp-set-meta">${T.readOnly.short}</p>` : ''}`,
  });
}

/** Wires instant save on click inside the [data-slot="suggest"] host. */
export function wireSuggest(slot, { onSaved, readOnly = false } = {}, deps = {}) {
  if (!slot || readOnly) return () => {};
  const save = deps.saveSettings ?? saveSettings;
  const say = deps.done ?? done;
  const show = deps.problem ?? problem;
  const A = T.ai.suggest;
  const onClick = async (ev) => {
    const sw = ev.target?.closest?.('#ai-suggest-sw');
    if (!sw || sw.getAttribute('aria-disabled') === 'true' || sw.getAttribute('aria-busy') === 'true') return;
    const want = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-busy', 'true');
    try {
      await save({ aiEdit: { proposals: want } });
      toggleSwitch(sw);
      await onSaved?.();
      say(want ? A.savedOn : A.savedOff);
    } catch (err) {
      if (err?.name !== 'AbortError') show(errorText(err, A.failed), sw);
    } finally {
      sw.removeAttribute('aria-busy');
    }
  };
  slot.addEventListener('click', onClick);
  return () => slot.removeEventListener('click', onClick);
}
