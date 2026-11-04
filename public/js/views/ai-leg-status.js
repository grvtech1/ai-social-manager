// Setup → AI → "Free AI keys": one row per free AI (Gemini, OpenRouter, Groq, Cloudflare) with its key status, its model
// and its place in the free order, plus who it may work for. Pure (tests render it without a browser); the keys never
// reach the page, only whether each Secrets slot is saved. The order itself is edited in the field above (ai.fallbackChain).
import { html } from '../lib.js';
import { AI_LEGS } from './ai-provider-fields.js';

const DEFAULT_ORDER = Object.freeze(['gemini', 'openrouter']);
const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

/** The key status of one AI: saved, no key, or (Cloudflare) the token saved but not the account ID. */
export function legKeyStatus(leg, has) {
  const saved = leg.secrets.map((name) => has(name));
  if (saved.every(Boolean)) return { code: 'saved', text: 'key saved', tone: 'good' };
  if (saved[0] && leg.secrets.length > 1) return { code: 'half', text: 'account ID missing', tone: 'warn' };
  return { code: 'none', text: 'no key', tone: 'warn' };
}

function rowHtml(leg, settings, has) {
  const status = legKeyStatus(leg, has);
  const chain = settings.ai.fallbackChain ?? DEFAULT_ORDER;
  const place = chain.indexOf(leg.id);
  return html`<li class="ai-leg" data-leg="${leg.id}">
    <strong>${leg.name}</strong>
    <span class="badge ${status.tone}">${status.text}</span>
    <span class="small muted">${place >= 0 ? `Order: ${place + 1}` : 'Not in the order'}</span>
    <span class="small">Model: <code>${get(settings, leg.modelPath) ?? ''}</code></span>
    ${leg.publicOnly ? html`<span class="badge">Public work only</span>` : ''}
    <p class="help">${leg.note}</p></li>`;
}

/** The card for Setup → AI. `has(name)` says whether a Secrets slot is saved (the same flow the tab already uses). */
export function legRowsHtml({ settings, has }) {
  return html`<div class="card ai-legs"><h3>Free AI keys</h3>
    <p class="small">Each free AI needs its own key in the Secrets tab. Gemini and OpenRouter can get any work. Groq and Cloudflare get public work only (news, ideas, hooks, titles, scripts from public facts), never your requests or viewers' comments. They run only after you add them to the free order above.</p>
    <ul class="ai-leg-list">${AI_LEGS.map((leg) => rowHtml(leg, settings, has))}</ul></div>`;
}
