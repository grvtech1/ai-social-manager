// R4-V2 P7-S1: Settings > AI. Two tabs (?tab=): AI (main AI, the free AIs and their keys, which AI does each task, spending limits, advanced) and Keys
// (add, replace or remove each key; a saved key is never shown). Contract of settings.route.js (P7-S2): render(bodyEl, rest, params, ctx) draws ONLY the
// body. The fields report to ctx.edits and the route's save bar saves them (one PUT with the changed fields). The main-AI chooser and the keys act at once
// (marked on screen). Every change is laptop only (src/web/http.js): on a phone (ctx.laptop is false) the page is read-only.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { FREE_LEGS, legStatus, freeKeyWarning, AI_FIELDS, ALL_AI_FIELDS } from './ai.model.js';
import { getPath } from './settings-a.values.js';
import { loadAi, loadSecrets } from './ai.api.js';
import { mountChooser } from './ai.chooser.js';
import { suggestHtml, wireSuggest } from './ai.suggest.js';
import { pacingHtml, wirePacing } from './ai.pacing.js';
import { designToolsHtml, wireDesignTools } from './ai.designtools.js';
import { secretsHtml, secretActions } from './ai.secrets.js';
import { mainClosed, orderClosed } from '../../../js/closed-ai.js';
import { control, bindSettingsForm } from './settings-a.form.js';
import { button } from '../../ui/button.js';
import { card, fold, isWide, chip, lockControls, bindActions, lazyTabs, problem, errorText } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const F = T.ai.fields;
const meta = (spec) => ({ label: F[spec.key].label, hint: F[spec.key].hint, options: spec.type === 'select' ? (F[spec.key].options ?? T.ai.taskOptions) : undefined });
const group = (specs, settings) => html`<div class="pp-set-fields">${specs.map((s) => control(s, settings, meta(s)))}</div>`;
// The Claude-only fields (ai.anthropic.*) apply only while Claude is the main AI; the rest of Advanced (Gemini free tier,
// prices, local AI, free AI models) applies to every main AI, so it always shows.
const advancedFor = (settings) => AI_FIELDS.advanced.filter((s) => settings.ai?.provider === 'anthropic' || !s.path.startsWith('ai.anthropic.'));
const fmt = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const hasKey = (secrets) => (name) => Boolean(secrets.groups.flatMap((g) => g.rows).find((r) => r.name === name)?.set);

function budgetText(b) {
  if (!b) return '';
  if (b.limitReached) return T.ai.legs.limitReached;
  const neurons = b.neuronCap ? fmt(T.ai.legs.neurons, { used: Math.round(b.neurons ?? 0), cap: Number(b.neuronCap).toLocaleString('en-US') }) : '';
  return fmt(T.ai.legs.today, { calls: b.calls, cap: b.callCap, neurons });
}

function legsHtml(settings, legBudgets, has) {
  const chain = settings.ai.fallbackChain ?? [];
  const rows = FREE_LEGS.map((leg) => {
    const st = legStatus(leg, has);
    const place = chain.indexOf(leg.id);
    return html`<li>${chip({ tone: st.tone, word: st.text })}<span><strong>${leg.name}</strong> <span class="pp-set-meta">${place >= 0 ? fmt(T.ai.legs.order, { n: place + 1 }) : T.ai.legs.notInOrder}${leg.publicOnly ? ` · ${T.ai.legs.publicOnly}` : ''}</span><span class="pp-set-meta">${getPath(settings, leg.modelPath) ?? ''} ${budgetText(legBudgets.find((b) => b.id === leg.id))}</span><span class="pp-set-meta">${leg.note}</span></span></li>`;
  });
  return html`<ul class="pp-set-list pp-set-legs">${rows}</ul>`;
}

const closedChoices = (ai) => [...(orderClosed(ai) ? ['order'] : []), ...(mainClosed(ai) ? ['main'] : [])];

function notesHtml(data, has) {
  const out = [];
  const gone = closedChoices(data.settings.ai);
  for (const id of gone) out.push(html`<div class="pp-set-note" data-tone="warn"><p>${T.ai.closed[id]}</p></div>`);
  if (data.aiPause) out.push(html`<div class="pp-set-note" data-tone="info"><p>${fmt(T.ai.pause, { model: data.aiPause.model, reason: data.aiPause.reason })}</p></div>`);
  const warn = freeKeyWarning({ freeFallbacks: data.settings.ai.freeFallbacks, has });
  if (warn) out.push(html`<div class="pp-set-note" data-tone="warn"><p>${T.ai.warn[warn]}</p>${button({ label: T.ai.addKey, variant: 'quiet', size: 'sm', action: 'to-keys' })}</div>`);
  if (data.problems?.length) out.push(html`<div class="pp-set-note" data-tone="warn"><div><p><strong>${T.ai.problems}</strong></p><ul class="pp-set-list">${data.problems.map((p) => html`<li>${p.path || T.ai.allSettings}: ${p.message}</li>`)}</ul></div></div>`);
  return out;
}

function toolsHtml(tools) {
  if (!tools) return html`<p class="pp-set-card__sub">${T.ai.tools.unavailable}</p>`;
  const row = (label, t, key) => html`<li>${chip({ tone: t.ready ? 'ok' : 'warn', word: t.ready ? T.ai.tools.ready : T.ai.tools.setup })}<span><strong>${label}</strong> <span class="pp-set-meta">${T.ai.tools.notes[key][t.ready ? 'ready' : 'setup']}</span></span></li>`;
  return html`<ul class="pp-set-list">${row(T.ai.tools.localAi, tools.localAi, 'localAi')}${row(T.ai.tools.speech, tools.speech, 'speech')}${row(T.ai.tools.ffmpeg, tools.ffmpeg, 'ffmpeg')}</ul><p class="pp-set-meta">${T.ai.tools.note}</p>`;
}

/** The AI tab's markup. data = { settings (saved), aiPause, problems, secrets, legBudgets, tools }. The chooser mounts into [data-slot="chooser"]. */
export function aiHtml(data, { open = true, readOnly = false } = {}) {
  const has = hasKey(data.secrets);
  const A = T.ai;
  const toolsReady = data.tools && ['localAi', 'speech', 'ffmpeg'].every((k) => data.tools[k]?.ready);
  const spend = data.settings.budget?.dailyUsd;
  return html`<div data-slot="notes">${notesHtml(data, has)}</div><div data-slot="chooser"></div><div data-slot="suggest">${suggestHtml(data.settings, { readOnly })}</div><div data-slot="pacing">${pacingHtml(data.settings, { readOnly })}</div><div data-slot="design-tools">${designToolsHtml(data.settings, { readOnly })}</div><div data-slot="form" class="pp-set-formroot">
${fold({ open, id: 'ai-free', title: A.free.title, state: data.settings.ai.freeFallbacks ? T.common.on : T.common.off, sub: A.free.sub, body: html`${group(AI_FIELDS.free.slice(0, 1), data.settings)}<div data-slot="legs">${legsHtml(data.settings, data.legBudgets, has)}</div>${group(AI_FIELDS.free.slice(1), data.settings)}` })}
${fold({ open, id: 'ai-tasks', title: A.tasks.title, sub: A.tasks.sub, body: group(AI_FIELDS.tasks, data.settings) })}
${fold({ open, id: 'ai-spend', title: A.spend.title, state: spend === undefined ? undefined : fmt(A.fold.daily, { n: spend }), sub: A.spend.sub, body: group(AI_FIELDS.spending, data.settings) })}
<details class="pp-set-details pp-set-adv"><summary>${A.advanced.title}</summary><p class="pp-set-card__sub">${A.advanced.sub}</p>${group(advancedFor(data.settings), data.settings)}</details>
</div>
${fold({ open, id: 'ai-tools', title: A.tools.title, state: data.tools ? (toolsReady ? A.tools.ready : A.tools.setup) : undefined, body: toolsHtml(data.tools) })}`;
}

/** render(bodyEl, rest, params, ctx) -> { destroy } */
export async function render(bodyEl, rest, params = {}, ctx = {}, deps = {}) {
  const readOnly = ctx.laptop === false;
  const saved = () => ctx.edits.settings();
  let data = null;
  let chooser = null;
  let stopSuggest = () => {};
  let stopPacing = () => {};
  let stopDesign = () => {};
  let keysChanged = false;
  let formBinding = null;
  let tabs = null;
  bodyEl.setAttribute('data-screen', 'settings-ai');
  bodyEl.replaceChildren();
  const host = bodyEl.ownerDocument.createElement('div');
  bodyEl.append(host);

  const has = () => hasKey(data.secrets);
  const drawSuggest = () => {
    const slot = host.querySelector('[data-slot="suggest"]');
    if (!slot) return;
    stopSuggest();
    slot.innerHTML = String(suggestHtml(saved(), { readOnly }));
    stopSuggest = wireSuggest(slot, { onSaved: async () => { await ctx.refresh(); drawSuggest(); }, readOnly }, deps);
  };
  const drawPacing = () => {
    const slot = host.querySelector('[data-slot="pacing"]');
    if (!slot) return;
    stopPacing();
    slot.innerHTML = String(pacingHtml(saved(), { readOnly }));
    stopPacing = wirePacing(slot, { onSaved: async () => { await ctx.refresh(); drawPacing(); }, readOnly }, deps);
  };
  const drawDesign = () => {
    const slot = host.querySelector('[data-slot="design-tools"]');
    if (!slot) return;
    stopDesign();
    slot.innerHTML = String(designToolsHtml(saved(), { readOnly }));
    stopDesign = wireDesignTools(slot, { onSaved: async () => { await ctx.refresh(); drawDesign(); }, readOnly }, deps);
  };
  const chooserCtx = () => ({ settings: saved, has: (name) => has()(name), readOnly, onKeys: () => tabs.tabs.select('secrets', { focus: true }), onSaved: async () => { await ctx.refresh(); drawSuggest(); } });

  async function drawAi(panel) {
    data = { ...(await loadAi(deps)), settings: saved() };
    panel.innerHTML = String(aiHtml(data, { open: isWide(), readOnly }));
    chooser = mountChooser(panel.querySelector('[data-slot="chooser"]'), chooserCtx(), deps);
    chooser.catch((err) => problem(errorText(err), host)); // not awaited: the model list is a live call and the rest of the tab must not wait for it
    drawSuggest();
    drawPacing();
    drawDesign();
    const formRoot = panel.querySelector('[data-slot="form"]');
    if (readOnly) lockControls(formRoot);
    formBinding?.destroy();
    formBinding = bindSettingsForm(formRoot, { specs: ALL_AI_FIELDS, edits: ctx.edits, readOnly });
  }

  /** Back on the AI tab after a key changed: the key status, the warnings and the chooser are drawn again; what he typed in the fields stays. */
  async function refreshStatus() {
    const panel = host.querySelector('.pp-tabs__panel[data-tab="ai"]');
    if (!keysChanged || !panel || !data) return;
    keysChanged = false;
    data = { ...data, secrets: await loadSecrets(deps) };
    panel.querySelector('[data-slot="notes"]').innerHTML = String(notesHtml({ ...data, settings: saved() }, has()));
    panel.querySelector('[data-slot="legs"]').innerHTML = String(legsHtml(saved(), data.legBudgets, has()));
    (await chooser)?.redraw?.();
  }

  async function drawKeys(panel) {
    const redraw = async () => { panel.innerHTML = String(secretsHtml(await loadSecrets(deps), { readOnly })); if (readOnly) lockControls(panel); };
    await redraw();
    if (panel.dataset.bound) return; // the panel element lives on when the tab is drawn again: listen once
    panel.dataset.bound = 'yes';
    bindActions(panel, secretActions({ panel, redraw, changed: () => { keysChanged = true; } }), (err, el) => problem(errorText(err), el));
  }

  tabs = lazyTabs({
    host, label: T.ai.tabsLabel, selected: params.tab === 'secrets' ? 'secrets' : 'ai',
    tabs: [{ id: 'ai', label: T.ai.tabs.ai, load: drawAi }, { id: 'secrets', label: T.ai.tabs.secrets, load: drawKeys }],
    onShow: (id) => { if (id === 'ai') refreshStatus().catch((err) => problem(errorText(err), host)); },
  });
  const stop = bindActions(bodyEl, { 'to-keys': () => { tabs.tabs.select('secrets', { focus: true }); } }, (err, el) => problem(errorText(err), el));
  return { destroy() { stopSuggest(); stopPacing(); stopDesign(); stop(); tabs.destroy(); formBinding?.destroy(); } };
}
