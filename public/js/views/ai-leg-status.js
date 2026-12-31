// Setup → AI → "Free AI keys": one row per free AI (Gemini, OpenRouter, Groq, Cloudflare) with its key status, its model,
// its place in the free order, who it may work for and, for Groq and Cloudflare, today's use against the app's own daily
// limit. Pure (tests render it without a browser); the keys never reach the page, only whether each Secrets slot is saved.
// The order itself is edited in the field above (ai.fallbackChain). Also the small notes Setup → AI shows around it.
import { html } from '../lib.js';
import { mainClosed, orderClosed } from '../closed-ai.js';
import { AI_LEGS } from './ai-provider-fields.js';

const DEFAULT_ORDER = Object.freeze(['gemini', 'openrouter']);
// A key for these can get any work; a key for Groq or Cloudflare only gets public work.
const ANY_WORK_KEYS = Object.freeze(['gemini_api_key', 'openrouter_api_key']);
const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

/** The key status of one AI: saved, no key, or (Cloudflare) the token saved but not the account ID. */
export function legKeyStatus(leg, has) {
  const saved = leg.secrets.map((name) => has(name));
  if (saved.every(Boolean)) return { code: 'saved', text: 'key saved', tone: 'good' };
  if (saved[0] && leg.secrets.length > 1) return { code: 'half', text: 'account ID missing', tone: 'warn' };
  return { code: 'none', text: 'no key', tone: 'warn' };
}

/** "00:00 UTC" for an ISO time. */
const utcTime = (iso) => `${new Date(iso).toISOString().slice(11, 16)} UTC`;

function budgetHtml(budget) {
  if (!budget) return '';
  if (budget.limitReached) return html`<span class="badge warn">Daily limit reached (resets ${utcTime(budget.resetAt)})</span>`;
  const neurons = budget.neuronCap ? `, ${Math.round(budget.neurons ?? 0)} of ${Number(budget.neuronCap).toLocaleString('en-US')} Neurons` : '';
  return html`<span class="small muted">Today: ${budget.calls} of ${budget.callCap} calls${neurons}</span>`;
}

function rowHtml(leg, settings, has, budgets) {
  const status = legKeyStatus(leg, has);
  const chain = settings.ai.fallbackChain ?? DEFAULT_ORDER;
  const place = chain.indexOf(leg.id);
  return html`<li class="ai-leg" data-leg="${leg.id}">
    <strong>${leg.name}</strong>
    <span class="badge ${status.tone}">${status.text}</span>
    <span class="small muted">${place >= 0 ? `Order: ${place + 1}` : 'Not in the order'}</span>
    <span class="small">Model: <code>${get(settings, leg.modelPath) ?? ''}</code></span>
    ${leg.publicOnly ? html`<span class="badge">Public work only</span>` : ''}
    ${budgetHtml(budgets.find((b) => b.id === leg.id))}
    <p class="help">${leg.note}</p></li>`;
}

/**
 * The card for Setup → AI. `has(name)` says whether a Secrets slot is saved (the same flow the tab already uses); `budgets` is
 * `legs` from GET /api/ai/health (the app's own daily limit per Groq / Cloudflare), empty when it could not be loaded.
 */
export function legRowsHtml({ settings, has, budgets = [] }) {
  return html`<div class="card ai-legs"><h3>Free AI keys</h3>
    <p class="small">Each free AI needs its own key in the Secrets tab. Gemini and OpenRouter can get any work. Groq and Cloudflare get public work only (news, ideas, hooks, titles, scripts from public facts), never your requests or viewers' comments. Once a key is saved, Groq and Cloudflare can be used in three ways: add them to the free order above, pick them for a public task, or take part in AI compare. Nothing changes until you do one of these.</p>
    <ul class="ai-leg-list">${AI_LEGS.map((leg) => rowHtml(leg, settings, has, budgets))}</ul></div>`;
}

/**
 * What to warn about when free fallbacks are on: 'none' = no usable key at all; 'public_only' = only Groq / Cloudflare keys,
 * which never get private work (comments, his requests, AI Edit); null = nothing to say. A Cloudflare token alone is not a key.
 */
export function freeKeyWarning({ freeFallbacks, has }) {
  if (!freeFallbacks || ANY_WORK_KEYS.some((name) => has(name))) return null;
  const publicOnly = has('groq_api_key') || (has('cloudflare_api_token') && has('cloudflare_account_id'));
  return publicOnly ? 'public_only' : 'none';
}

/** What to say when the AI chosen in Settings is closed (GitHub Models): no sentence, one or two. */
export function closedNotes(settings) {
  return [
    ...(orderClosed(settings?.ai) ? ['GitHub closed GitHub Models, the only AI in your free order. The app added no other AI in its place. The AI set for each task is still used. Change the free order.'] : []),
    ...(mainClosed(settings?.ai) ? ['GitHub closed GitHub Models, your main AI. Nothing is sent to it. Choose another main AI.'] : []),
  ];
}

/** A note when the main AI (OpenAI-compatible) points at api.groq.com: it gets private work, unlike the Groq leg. Else null. */
export function mainAiGroqNote(settings) {
  if (settings?.ai?.provider !== 'openai_compatible') return null;
  let host = null;
  try { host = new URL(settings.ai.openaiCompatible?.baseUrl).hostname; } catch { return null; }
  return host === 'api.groq.com'
    ? 'Groq as main AI can get private work (your requests and viewers\' comments). The Groq leg itself, in the free order, is public work only.'
    : null;
}
