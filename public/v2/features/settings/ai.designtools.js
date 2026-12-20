// "Design tools for image posts" switch (settings.imagePosts.designTools) in Settings > AI, drawn like the Suggest edits card (ai.suggest.js).
// Own card outside the route save form so toggling writes only { imagePosts: { designTools } } immediately. Off by default.
import { html } from '../../core/dom.js';
import { switchControl, toggleSwitch } from '../../ui/switch.js';
import { STRINGS } from '../../strings/en.js';
import { saveSettings } from './ai.api.js';
import { card, done, problem, errorText } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const W = STRINGS.posts.design.settings;

/** The switch state: on only when the setting is exactly true. */
export const designToolsState = (settings) => ({ checked: settings?.imagePosts?.designTools === true });

/** Renders the card HTML for Settings > AI. */
export function designToolsHtml(settings, { readOnly = false } = {}) {
  const st = designToolsState(settings);
  return card({
    id: 'ai-design-tools',
    title: W.title,
    sub: W.sub,
    body: html`<div class="pp-set-switch"><span class="pp-set-switch__text"><span class="field-label" id="ai-design-tools-l">${W.label}</span><span class="hint" id="ai-design-tools-hint">${W.help}</span></span>${switchControl({ id: 'ai-design-tools-sw', labelledBy: 'ai-design-tools-l', on: st.checked, describedBy: 'ai-design-tools-hint', disabled: readOnly })}</div>${readOnly ? html`<p class="pp-set-meta">${T.readOnly.short}</p>` : ''}`,
  });
}

/** Wires instant save on click inside the [data-slot="design-tools"] host. */
export function wireDesignTools(slot, { onSaved, readOnly = false } = {}, deps = {}) {
  if (!slot || readOnly) return () => {};
  const save = deps.saveSettings ?? saveSettings;
  const say = deps.done ?? done;
  const show = deps.problem ?? problem;
  const onClick = async (ev) => {
    const sw = ev.target?.closest?.('#ai-design-tools-sw');
    if (!sw || sw.getAttribute('aria-disabled') === 'true' || sw.getAttribute('aria-busy') === 'true') return;
    const want = sw.getAttribute('aria-checked') !== 'true';
    const focused = sw.ownerDocument?.activeElement === sw;
    sw.setAttribute('aria-busy', 'true');
    try {
      await save({ imagePosts: { designTools: want } });
      toggleSwitch(sw);
      await onSaved?.();
      if (focused) slot.querySelector('#ai-design-tools-sw')?.focus(); // the card was drawn again: the new switch takes the focus back
      say(want ? W.savedOn : W.savedOff);
    } catch (err) {
      if (err?.name !== 'AbortError') show(errorText(err, W.failed), sw);
    } finally {
      sw.removeAttribute('aria-busy');
    }
  };
  slot.addEventListener('click', onClick);
  return () => slot.removeEventListener('click', onClick);
}
