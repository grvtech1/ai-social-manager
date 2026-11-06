// R4-V2 P7-S1: "Main AI" chooser. Five cards (ChatGPT, Gemini, Claude, an AI on this PC, or no AI), the model list your own key offers (the server
// asks the provider; keys never reach the browser), the price of the chosen model, and one Save button. Radios are native, so arrow keys, the
// group and the checked state are the browser's. A slower list for an earlier click is dropped, so a provider is never saved with another one's models.
import { html } from '../../core/dom.js';
import { button, attr } from '../../ui/button.js';
import { optionCard } from '../../ui/option-card.js';
import { STRINGS } from '../../strings/en.js';
import { aiChoices, currentAiChoice, aiSavePatch, prettyModel, priceText } from './ai.model.js';
import { loadModels, saveSettings } from './ai.api.js';
import { card, chip, lockControls, done, problem, errorText } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const M = T.ai.main;

function keyLine(c) {
  const bits = [c.keySet === null ? M.noKeyNeeded : c.keySet ? M.keySaved : M.keyMissing];
  if (c.current) bits.push(M.inUse);
  return bits.join('. ');
}

function modelBox(choice, list, current) {
  if (choice.id === 'template') return html`<p class="pp-set-card__sub">${M.templateText}</p>`;
  const ids = list.models.map((m) => m.id);
  const missing = current && !ids.includes(current);
  const options = [...(missing ? [{ id: current, missing: true }] : []), ...list.models];
  const chosen = list.models.find((m) => m.id === current) ?? list.models[0];
  const shown = missing ? current : chosen?.id;
  const live = list.source === 'live';
  return html`<div class="field-box"><label class="field-label" for="ai-model">${M.model}</label><select class="input" id="ai-model" aria-describedby="ai-model-price">${options.map((m) => html`<option value="${m.id}"${attr('selected', m.id === shown ? true : null)}>${prettyModel(m.id)}${m.missing ? M.notInList : ''} (${m.id})</option>`)}</select>
<p class="hint" id="ai-model-price">${choice.id === 'local' ? M.localPrice : chosen ? priceText(chosen.price) : ''}</p></div>
<div class="pp-set-meta">${chip({ tone: live ? 'ok' : 'warn', word: live ? M.listLive : M.listSaved })} <span>${live ? M.listNote.live : M.listNote.saved}</span></div>
${missing ? html`<p class="err">${M.modelGone.replace('{model}', current)}</p>` : ''}${list.keySet === false && choice.id !== 'local' ? html`<p class="hint">${M.needKey}</p>` : ''}`;
}

/**
 * Mounts the chooser into `slot`. ctx = { settings(): saved settings, has(name), readOnly, onSaved() (reads the saved settings again), onKeys() }. Resolves { redraw }.
 * Draws once, then again on each pick; Save sends the provider and its model only.
 */
export async function mountChooser(slot, ctx, deps = {}) {
  const load = deps.loadModels ?? loadModels;
  const save = deps.saveSettings ?? saveSettings;
  const say = deps.done ?? done;
  const show = deps.problem ?? problem;
  let picked = currentAiChoice(ctx.settings().ai);
  let list = null;

  /** Draws the card. Resolves true when the list of models loaded (or none is needed), false when it did not: a caller says "updated" only for true. */
  async function draw(refresh = false) {
    const pick = picked;
    let fetched = null;
    let failure = null;
    if (pick.id !== 'template') {
      try { fetched = await load(pick.id, { refresh }); } catch (err) { failure = err; }
    }
    if (pick !== picked) return false; // a newer click took over
    list = fetched;
    const settings = ctx.settings();
    const current = pick.section ? settings.ai[pick.section]?.model : null;
    const choices = aiChoices(settings.ai, ctx.has);
    const cards = choices.map((c) => optionCard({ type: 'radio', name: 'ai-choice', value: c.id, title: c.label, sub: keyLine(c), checked: c.id === pick.id }));
    const body = failure
      ? html`<p class="err">${errorText(failure, M.listFailed)}</p>`
      : modelBox(pick, list ?? { models: [] }, current);
    const canSave = !failure && (pick.id === 'template' || (list?.models.length ?? 0) > 0);
    slot.innerHTML = String(card({
      id: 'ai-main', title: M.title, sub: M.sub,
      body: html`<fieldset class="pp-set-choices"><legend class="u-sr-only">${M.legend}</legend>${cards}</fieldset><div data-slot="model">${body}</div>
<div class="pp-set-actions">${button({ label: M.save, variant: 'neo', action: 'ai-save', disabledReason: ctx.readOnly ? T.readOnly.short : canSave ? undefined : M.cannotSave })}${pick.id !== 'template' ? button({ label: M.refresh, variant: 'quiet', action: 'ai-refresh', icon: 'refresh', disabledReason: ctx.readOnly ? T.readOnly.short : undefined }) : ''}${pick.keyName && ctx.has(pick.keyName) === false ? button({ label: M.addKey, variant: 'quiet', action: 'ai-keys' }) : ''}</div>`,
    }));
    if (ctx.readOnly) lockControls(slot);
    return !failure;
  }

  slot.addEventListener('change', (ev) => {
    const radio = ev.target?.closest?.('input[name="ai-choice"]');
    if (radio) {
      picked = aiChoices(ctx.settings().ai, ctx.has).find((c) => c.id === radio.value) ?? picked;
      draw().then(() => slot.querySelector(`input[name="ai-choice"][value="${picked.id}"]`)?.focus({ preventScroll: true }));
    }
    const select = ev.target?.closest?.('#ai-model');
    if (select) {
      const price = slot.querySelector('#ai-model-price');
      const m = list?.models.find((x) => x.id === select.value);
      if (price) price.textContent = picked.id === 'local' ? M.localPrice : m ? priceText(m.price) : M.notInList.trim();
    }
  });
  slot.addEventListener('click', async (ev) => {
    const el = ev.target?.closest?.('[data-action]');
    const name = el?.getAttribute('data-action');
    if (!el || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-busy') === 'true') return;
    try {
      if (name === 'ai-keys') ctx.onKeys();
      if (name === 'ai-refresh') { el.setAttribute('aria-busy', 'true'); if (await draw(true)) say(M.listUpdated); }
      if (name === 'ai-save') {
        el.setAttribute('aria-busy', 'true');
        await save(aiSavePatch(picked.id, slot.querySelector('#ai-model')?.value ?? null));
        await ctx.onSaved();
        await draw();
        say(M.saved);
      }
    } catch (err) { show(errorText(err), el); } finally { el.removeAttribute?.('aria-busy'); }
  });
  await draw();
  return { redraw: () => draw() }; // after a key was saved on the Keys tab
}
