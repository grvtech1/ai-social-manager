/**
 * Setup → AI → "Choose main AI": pick ChatGPT, Gemini or Claude (or no AI) and the model, from the
 * list your own key offers (the server asks each provider live; keys never reach the browser).
 * The free Gemini fallback model is picked here too. All layout via CSS classes (CSP blocks
 * inline style="...").
 */
import { api, act, html, mount } from '../lib.js';
import { AI_CHOOSER } from '../strings.js';

const CHOICES = [
  { id: 'openai', provider: 'openai_compatible', label: 'ChatGPT (OpenAI)', key: 'openai_api_key', section: 'openaiCompatible' },
  { id: 'gemini', provider: 'gemini', label: 'Gemini (Google)', key: 'gemini_api_key', section: 'gemini' },
  { id: 'anthropic', provider: 'anthropic', label: 'Claude (Anthropic)', key: 'anthropic_api_key', section: 'anthropic' },
  { id: 'local', provider: 'local', label: 'Local AI (Ollama)', key: null, section: 'local' },
  { id: 'template', provider: 'template', label: AI_CHOOSER.noAiLabel, key: null, section: null },
];

const WORDS = { gpt: 'GPT', claude: 'Claude', gemini: 'Gemini', gemma: 'Gemma', pro: 'Pro', mini: 'Mini', nano: 'Nano', flash: 'Flash', lite: 'Lite', preview: 'Preview', latest: 'Latest', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable', codex: 'Codex', chat: 'Chat' };

/** gpt-5.5 → "GPT-5.5", claude-sonnet-5-5 → "Claude Sonnet 5.5", gemini-3.8-flash → "Gemini 3.8 Flash". */
export function prettyModel(id) {
  const word = (w) => WORDS[w] ?? (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w);
  const gpt = id.match(/^gpt-([\d.]+)(.*)$/);
  if (gpt) return `GPT-${gpt[1]}${gpt[2].replace(/-(\w+)/g, (m, w) => ` ${word(w)}`)}`;
  const claude = id.match(/^claude-([a-z]+)-(\d+)-(\d+)$/);
  if (claude) return `Claude ${WORDS[claude[1]] ?? claude[1]} ${claude[2]}.${claude[3]}`;
  return id.split('-').map(word).join(' ');
}

function priceText(p) {
  if (p?.freeTier) return AI_CHOOSER.freeTierNote;
  if (!p) return 'price not known: the app will not make paid calls with it until a price is added';
  if (p.yours) return p.inputPerMTok || p.outputPerMTok ? `your rates: $${p.inputPerMTok} in / $${p.outputPerMTok} out per million tokens` : 'rates 0 (free-tier key, or not set yet)';
  return `$${p.inputPerMTok} in / $${p.outputPerMTok} out per million tokens`;
}

const currentChoice = (ai) => CHOICES.find((c) => c.provider === ai.provider) ?? CHOICES.find((c) => c.id === 'template');

function modelBox(choice, list, current) {
  if (choice.id === 'template') return html`<p class="small">${AI_CHOOSER.templateDescription}</p>`;
  const ids = list.models.map((m) => m.id);
  const missing = current && !ids.includes(current);
  const options = [...(missing ? [{ id: current, missing: true }] : []), ...list.models];
  const chosen = list.models.find((m) => m.id === current) ?? list.models[0];
  const listBadge = choice.id === 'local'
    ? (list.source === 'live' ? AI_CHOOSER.listIsLiveLocal : AI_CHOOSER.listUnavailableLocal)
    : (list.source === 'live' ? AI_CHOOSER.listIsLive : AI_CHOOSER.listIsCached);
  return html`
    <div class="grid g2">
      <label class="field"><span>Model</span>
        <select id="ai-model">${options.map((m) => html`<option value="${m.id}" ${m.id === (missing ? current : chosen?.id) ? 'selected' : ''}>${prettyModel(m.id)}${m.missing ? AI_CHOOSER.modelOptionMissing : ''} (${m.id})</option>`)}</select>
        <div class="help" id="ai-model-price">${choice.id === 'local' ? '₹0 · installed local models only · CPU · no cloud fallback' : chosen ? priceText(chosen.price) : ''}</div>
      </label>
      <div class="ai-list-note">
        <span class="badge ${list.source === 'live' ? 'good' : 'warn'}">${listBadge}</span>
        <p class="small">${list.note}</p>
        <button class="btn sm" type="button" data-ai-refresh>${AI_CHOOSER.refreshList}</button>
      </div>
    </div>
    ${missing ? html`<div class="alert warn"><div><strong>${AI_CHOOSER.modelNotInList(current)}</strong> ${AI_CHOOSER.modelNotInListAction}</div></div>` : ''}
    ${choice.id === 'local' ? html`<p class="help">${AI_CHOOSER.localAiNote}</p>` : ''}
    ${choice.id === 'openai' ? html`<p class="help">${AI_CHOOSER.openAiRatesNote}</p>` : ''}
    ${!list.keySet ? html`<p class="help">${AI_CHOOSER.providerKeyMissing}</p>` : ''}`;
}

/** Mount the chooser into `slot`. `onSaved` re-renders the AI tab after a save. */
export async function mountAiChooser(slot, settings, onSaved) {
  const secretList = await api('GET', '/api/secrets').catch(() => []);
  const keySaved = (name) => Boolean(secretList.find((s) => s.name === name)?.configured);
  let picked = currentChoice(settings.ai);

  // Each draw works on its own pick: a slower list for an earlier click is dropped, so a provider is
  // never shown (or saved) with another provider's models.
  const draw = async (refresh = false) => {
    const pick = picked;
    const list = pick.id === 'template' ? null : await api('GET', `/api/ai/models?provider=${pick.id}${refresh ? '&refresh=1' : ''}`);
    const fallbacks = keySaved('gemini_api_key') ? await api('GET', '/api/ai/models?provider=gemini').catch(() => null) : null;
    if (pick !== picked) return;
    const current = pick.section ? settings.ai[pick.section]?.model : null;
    const fbCurrent = settings.ai.fallbackModels.gemini;
    mount(slot, html`<div class="card ai-chooser">
      <h3>${AI_CHOOSER.chooseMainAiHeading}</h3>
      <p class="small muted">${AI_CHOOSER.mainAiDescription}</p>
      <div class="ai-pick" role="radiogroup" aria-label="Main AI">
        ${CHOICES.map((c) => html`<button type="button" role="radio" aria-checked="${c.id === pick.id}" class="ai-opt ${c.id === pick.id ? 'on' : ''}" data-pick="${c.id}">
          <strong>${c.label}</strong><small>${c.key ? (keySaved(c.key) ? `✓ key saved` : `✗ ${AI_CHOOSER.keyNotSaved}`) : 'free'}${c.provider === settings.ai.provider ? ` · ${AI_CHOOSER.keyIsCurrent}` : ''}</small></button>`)}
      </div>
      <div id="ai-model-box">${modelBox(pick, list, current)}</div>
      <div class="ai-save-row"><button class="btn primary" type="button" data-ai-save ${pick.id === 'local' && !list.models.length ? 'disabled' : ''}>Save main AI</button></div>
      <div class="ai-sub">
        <h4>Free fallback: Gemini model</h4>
        ${fallbacks ? html`<div class="grid g2"><label class="field"><span>Model</span><select id="ai-fb-model">${[...(fallbacks.models.some((m) => m.id === fbCurrent) ? [] : [{ id: fbCurrent }]), ...fallbacks.models].map((m) => html`<option value="${m.id}" ${m.id === fbCurrent ? 'selected' : ''}>${prettyModel(m.id)} (${m.id})</option>`)}</select>
          <div class="help">${AI_CHOOSER.fallbackBusy(['gemini-3.7-flash', 'gemini-flash-latest', 'gemini-3.5-flash'])}</div></label>
          <div><button class="btn" type="button" data-fb-save>Save fallback</button></div></div>`
        : html`<p class="small">${AI_CHOOSER.geminiKeySaved}</p>`}
      </div>
      <p class="help"><strong>${AI_CHOOSER.apiNoteHeading}:</strong> ${AI_CHOOSER.apiNote}</p>
    </div>`);
    wire(list, pick);
  };

  const wire = (list, pick) => {
    slot.querySelectorAll('[data-pick]').forEach((b) => {
      b.onclick = () => {
        picked = CHOICES.find((c) => c.id === b.dataset.pick);
        draw().catch((err) => mount(slot, html`<div class="alert danger">${err.message}</div>`));
      };
    });
    slot.querySelector('[data-ai-refresh]')?.addEventListener('click', (e) => act(e.currentTarget, () => draw(true), 'List updated'));
    const select = slot.querySelector('#ai-model');
    select?.addEventListener('change', () => {
      const m = list?.models.find((x) => x.id === select.value);
      slot.querySelector('#ai-model-price').textContent = pick.id === 'local' ? '₹0 · installed local model · no cloud fallback' : m ? priceText(m.price) : 'not in the model list';
    });
    slot.querySelector('[data-ai-save]').onclick = (e) => act(e.currentTarget, async () => {
      const patch = { provider: pick.provider };
      if (pick.section) patch[pick.section] = { model: select.value };
      await api('PUT', '/api/settings', { ai: patch });
      window.dispatchEvent(new Event('app:settings-changed'));
      await onSaved();
    }, 'Main AI saved');
    slot.querySelector('[data-fb-save]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
      await api('PUT', '/api/settings', { ai: { fallbackModels: { gemini: slot.querySelector('#ai-fb-model').value } } });
      await onSaved();
    }, 'Fallback model saved'));
  };

  await draw();
}
