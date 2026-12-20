// "Pacing hints" switch (settings.aiEdit.pacingHints) in Settings > AI, beside "Suggest edits" (ai.suggest.js, same pattern). Own card
// outside the route save form, so toggling writes only { aiEdit: { pacingHints } } at once. It never calls an AI, so it has no link to
// the AI choice.
import { html } from '../../core/dom.js';
import { switchControl, toggleSwitch } from '../../ui/switch.js';
import { STRINGS } from '../../strings/en.js';
import { saveSettings } from './ai.api.js';
import { card, done, problem, errorText } from './settings-a.parts.js';

const T = STRINGS.settingsA;

/** Pure switch state: on only when the setting is exactly true (an old settings file has no key = off). */
export function pacingState(settings) {
  return { checked: settings?.aiEdit?.pacingHints === true, disabled: false };
}

/** The Pacing hints card HTML for Settings > AI. */
export function pacingHtml(settings, { readOnly = false } = {}) {
  const A = T.ai.pacing;
  const st = pacingState(settings);
  return card({
    id: 'ai-pacing',
    title: A.title,
    body: html`<div class="pp-set-switch"><span class="pp-set-switch__text"><span class="field-label" id="ai-pacing-l">${A.label}</span><span class="hint" id="ai-pacing-hint">${A.help}</span></span>${switchControl({ id: 'ai-pacing-sw', labelledBy: 'ai-pacing-l', on: st.checked, describedBy: 'ai-pacing-hint', disabled: readOnly })}</div>${readOnly ? html`<p class="pp-set-meta">${T.readOnly.short}</p>` : ''}`,
  });
}

/** Wires instant save on click inside the [data-slot="pacing"] host. */
export function wirePacing(slot, { onSaved, readOnly = false } = {}, deps = {}) {
  if (!slot || readOnly) return () => {};
  const save = deps.saveSettings ?? saveSettings;
  const say = deps.done ?? done;
  const show = deps.problem ?? problem;
  const A = T.ai.pacing;
  const onClick = async (ev) => {
    const sw = ev.target?.closest?.('#ai-pacing-sw');
    if (!sw || sw.getAttribute('aria-disabled') === 'true' || sw.getAttribute('aria-busy') === 'true') return;
    const want = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-busy', 'true');
    try {
      await save({ aiEdit: { pacingHints: want } });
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
