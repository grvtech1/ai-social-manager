// App v5 (UI3 Settings slice B2): the live part of the AI group as markup. Pure: model in, markup out (core/html.js escapes every value). It holds what
// is not one of the 32 fields: the notes (a paused main AI, free AIs with no key), the main AI chooser and its model, the free AIs with their keys and
// today's numbers, and the three switches that save at once. The names, hints and prices are the older AI screen's own words; the money words and
// the sentences for what can go wrong are in strings/en.ai.js. Every paid choice says "Costs money" in words next to its name. A phone gets words only.
// Nothing here carries a style attribute (the CSP blocks it), and no key value is ever drawn (only "saved" or "missing").
import { html, raw } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { ai as A } from '../../strings/en.ai.js';
import { settings as W } from '../../strings/en.settings.js';
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { FREE_LEGS, prettyModel, priceText } from '../../../v2/features/settings/ai.model.js';
import { keyHref } from './settings.model.js';
import { aiChoiceName } from './ai.model.js';
import { switchWords } from './ai.words.js';

const M = V2.settingsA.ai.main;
const L = V2.settingsA.ai.legs;
const flag = (name, on) => (on ? raw(` ${name}`) : '');

const KEY_WORDS = Object.freeze({ saved: M.keySaved, missing: M.keyMissing, none: M.noKeyNeeded, unknown: A.main.unknownKey });
const messageText = (m, id) => {
  if (m.kind === 'saved') { const w = switchWords(id); return m.on ? w.savedOn : w.savedOff; }
  if (m.kind === 'refreshed') return A.said.refreshed;
  return A.errors[m.kind] ?? A.errors.other;
};
// A page that is out of date gets Reload page: trying again would meet the same refusal.
const reloadButton = html` <button type="button" class="btn sm" data-ai="reload">${A.reload}</button>`;
const messageView = (m, id, attrs = '') => (m ? html`<p class="ai-msg"${raw(attrs)} role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}">${messageText(m, id)}${m.kind === 'stale' ? reloadButton : ''}</p>` : '');

// ---------- the answer ----------
/** Which AI writes his scripts, is it free, does it work: one or two plain sentences. */
export function answerText(w) {
  const S = A.answer;
  if (w.kind === 'local') return S.local;
  if (!['main', 'free'].includes(w.kind)) return S[w.kind];
  const name = w.kind === 'free' ? FREE_LEGS.find((l) => l.id === w.leg).name : prettyModel(w.model) || aiChoiceName(w.id);
  if (w.works === null) return fmt(S.unchecked, { name });
  const first = w.spent ? fmt(S.spent, { name }) : fmt(w.paid ? S.paid : S.free, { name, works: S.works[w.works] });
  return w.instead ? `${first} ${fmt(S.instead, { main: aiChoiceName(w.instead) })}` : first;
}

function answerView(w, phone = false) {
  const go = phone || w.kind === 'closed' ? '' : ['stuck', 'noKey'].includes(w.kind) ? html` <a class="tlink" href="${keyHref('gemini_api_key')}">${A.keys.link}</a>`
    : w.instead ? html` <button type="button" class="tlink" data-find="ai.taskProviders.script">${A.answer.change}</button>` : '';
  return html`<p class="ai-answer" id="ai-answer" role="status"${['stuck', 'noKey', 'closed'].includes(w.kind) ? raw(' data-tone="warn"') : ''}>${answerText(w)}${go}</p>`;
}

// ---------- the notes ----------
function notesView(notes, writer) {
  const pause = notes.pause ? html`<p class="set-note" data-tone="warn" id="ai-pause">${fmt(A.pause, { model: prettyModel(notes.pause.model) })}</p>` : '';
  const warn = notes.warn && writer.kind !== 'stuck' ? html`<p class="set-note" data-tone="warn" id="ai-warn">${A.warn[notes.warn]}</p>` : '';
  const order = notes.closed?.order ? html`<p class="set-note" data-tone="warn" id="ai-closed-order">${notes.closed.order}</p>` : '';
  const main = notes.closed?.main ? html`<p class="set-note" data-tone="warn" id="ai-closed-main">${notes.closed.main}</p>` : '';
  return html`${order}${main}${pause}${warn}`;
}

/** Why AI calls failed lately: one line per service; nothing at all when none failed. */
const failuresView = (lines) => (lines.length ? html`<div class="set-note" id="ai-fails"><p>${A.failures.title}</p>${lines.map((line) => html`<p>${line}</p>`)}</div>` : '');

// ---------- the main AI ----------
function choiceView(c) {
  const describedBy = `ai-c-${c.id}-meta`;
  const chip = c.paid ? html`<span class="ai-chip" data-tone="paid">${A.main.costs}</span>` : html`<span class="ai-chip" data-tone="free">${A.main.free}</span>`;
  const use = c.saved ? html`<span class="ai-use">${M.inUse}</span>` : '';
  return html`<label class="set-opt ai-choice"><input type="radio" name="ai-choice" data-ai="choice" value="${c.id}"${flag('checked', c.shown)} aria-describedby="${describedBy}"><span class="ai-name">${c.label}</span><span class="ai-meta" id="${describedBy}">${chip}<span class="ai-key" data-state="${c.key}">${KEY_WORDS[c.key]}</span>${use}</span></label>`;
}

function modelBlock(chooser, refreshing) {
  const shown = chooser.choices.find((c) => c.shown);
  if (chooser.template) return html`<p class="set-hint ai-model-note">${M.templateText}</p>`;
  const m = chooser.model;
  if (m.loading) return html`<p class="set-hint ai-model-note" role="status">${A.main.loadingList}</p>`;
  const refresh = html`<button type="button" class="btn sm" data-ai="refresh"${flag('aria-disabled="true"', Boolean(refreshing))}${flag('aria-busy="true"', Boolean(refreshing))}>${M.refresh}</button>`;
  if (m.failed || m.options.length === 0) return html`<p class="set-hint ai-bad" role="alert">${A.errors[m.failed ? 'listFailed' : 'noModels']}</p><div class="ai-row">${refresh}</div>`;
  const options = m.options.map((o) => html`<option value="${o.id}"${flag('selected', o.id === m.shown)}>${o.notChosen ? A.main.notChosen : prettyModel(o.id)}${o.missing ? M.notInList : ''}</option>`);
  const price = shown.id === 'local' ? M.localPrice : priceText(m.price);
  const priceLine = m.notChosen ? '' : html`<p class="set-hint" id="ai-model-price">${price}</p>`; // nothing is chosen, so there is no price to show
  const described = [m.notChosen ? '' : 'ai-model-price', m.source && shown.id !== 'local' ? 'ai-model-src' : ''].filter(Boolean).join(' ');
  const source = shown.id === 'local' ? '' : html`<p class="set-hint" id="ai-model-src"><span class="ai-chip" data-tone="info">${m.source === 'live' ? M.listLive : M.listSaved}</span> ${M.listNote[m.source === 'live' ? 'live' : 'saved']}</p>`;
  const gone = m.missing ? html`<p class="set-hint ai-bad" role="alert">${fmt(M.modelGone, { model: prettyModel(m.current) })}</p>` : '';
  const newer = m.newer ? html`<div class="ai-row"><p class="set-note" data-tone="info">${fmt(A.main.newer, { model: prettyModel(m.newer) })}</p><button type="button" class="btn sm" data-ai="newer">${A.main.useNewer}</button></div>` : '';
  const needKey = m.keySet === false && shown.id !== 'local' ? html`<p class="set-hint">${M.needKey}</p>` : '';
  return html`<div class="ai-model"><label class="set-label" for="ai-model">${M.model}</label><select class="set-in" id="ai-model" data-ai="model"${described ? html` aria-describedby="${described}"` : ''}>${options}</select>${priceLine}${source}${gone}${needKey}${newer}<div class="ai-row">${refresh}</div></div>`;
}

function mainCard(view) {
  const { chooser } = view;
  const staged = chooser.staged ? html`<p class="set-note ai-staged" data-tone="info">${A.main.staged}</p>` : '';
  const keys = html`<p class="set-hint ai-keys">${A.keys.line} <a class="tlink" href="${keyHref('anthropic_api_key')}">${A.keys.link}</a></p>`;
  return html`<section class="set-card ai-card" aria-labelledby="ai-main-h"><h3 id="ai-main-h">${A.main.title}</h3><p class="set-hint set-card-sub" id="ai-main-sub">${A.main.sub}</p><fieldset class="set-seg ai-choices" aria-labelledby="ai-main-h" aria-describedby="ai-main-sub"><div class="ai-choice-list">${chooser.choices.map(choiceView)}</div></fieldset>${modelBlock(chooser, view.refreshing)}${staged}${messageView(view.message, null, ' id="ai-msg"')}${keys}</section>`;
}

// ---------- the free AIs ----------
function legView(row) {
  const status = row.status ? html`<span class="ai-key" data-state="${row.status.code}">${row.status.text}</span>` : html`<span class="ai-key" data-state="unknown">${A.main.unknownKey}</span>`;
  const place = row.place ? fmt(L.order, { n: row.place }) : L.notInOrder;
  const b = row.budget;
  const neurons = b && row.id === 'cloudflare' && b.neuronCap > 0 ? fmt(L.neurons, { used: b.neurons, cap: b.neuronCap }) : '';
  const today = b && b.callCap > 0 ? html`<span class="set-hint">${fmt(L.today, { calls: b.calls, cap: b.callCap, neurons })}</span>` : '';
  const limit = b?.limitReached ? html`<span class="ai-chip" data-tone="warn">${L.limitReached}</span>` : '';
  const pub = row.publicOnly ? html`<span class="ai-chip" data-tone="info">${L.publicOnly}</span>` : '';
  return html`<li class="ai-leg"><span class="ai-name">${row.name}</span><span class="ai-meta">${status}<span class="ai-key">${place}</span>${pub}${limit}</span><span class="set-hint">${row.note}</span>${today}</li>`;
}

function legsCard(view) {
  const unknown = view.legs.every((r) => !r.status) ? html`<p class="set-hint">${A.legs.empty}</p>` : '';
  return html`<section class="set-card ai-card" aria-labelledby="ai-legs-h"><h3 id="ai-legs-h">${A.legs.title}</h3>${unknown}<ul class="ai-legs">${view.legs.map(legView)}</ul></section>`;
}

// ---------- the three instant switches ----------
/** Under Ask for changes: who reads his words, or what is missing for it. */
function readerView(reader) {
  if (reader === 'main') return ''; // the switch itself says why it cannot be pressed
  const add = reader === 'noKey' ? html` <a class="tlink" href="${keyHref('gemini_api_key')}">${A.keys.link}</a>` : '';
  return html`<span class="set-hint" id="ai-sw-suggest-reader">${A.changes.reader[reader]}${add}</span>`;
}

function switchCard(id, sw, view) {
  const w = switchWords(id);
  const busy = view.busy !== null;
  const locked = busy || sw.disabled || view.saving;
  const why = [sw.needsFree ? w.needsFree : '', view.saving ? A.instant.saving : ''].filter(Boolean).join(' '); // the plain reasons it cannot be pressed
  const reason = why ? html`<span class="set-hint" id="ai-sw-${id}-why">${why}</span>` : '';
  const described = [`ai-sw-${id}-h`, id === 'suggest' && view.reader !== 'main' ? 'ai-sw-suggest-reader' : '', `ai-sw-${id}-mark`, why ? `ai-sw-${id}-why` : ''].filter(Boolean).join(' ');
  const message = view.switchMessage?.id === id ? messageView(view.switchMessage, id, ` id="ai-sw-${id}-msg"`) : '';
  return html`<section class="set-card ai-card ai-instant" aria-labelledby="ai-sw-${id}-t"><h3 id="ai-sw-${id}-t">${w.title}</h3><div class="set-sw"><div class="set-sw-text"><span class="set-label" id="ai-sw-${id}-l">${w.label}</span><span class="set-hint" id="ai-sw-${id}-h">${w.help}</span>${id === 'suggest' ? readerView(view.reader) : ''}<span class="set-hint ai-mark" id="ai-sw-${id}-mark">${A.instant.mark}</span>${reason}</div><button type="button" class="tg${sw.on ? ' on' : ''}" role="switch" id="ai-sw-${id}" data-ai="flip" data-id="${id}" aria-checked="${sw.on ? 'true' : 'false'}" aria-labelledby="ai-sw-${id}-l" aria-describedby="${described}"${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', view.busy === id)}><span class="trk" aria-hidden="true"></span><span class="tg-w">${sw.on ? W.on : W.off}</span></button></div>${message}</section>`;
}

// ---------- a phone: words only ----------
function phoneMain(view) {
  const { chooser } = view;
  const shown = chooser.choices.find((c) => c.shown);
  const model = chooser.template ? '' : html`<div class="ai-ro"><span class="set-ro-l">${M.model}</span><span class="set-ro-v">${chooser.model?.current ? prettyModel(chooser.model.current) : A.phone.none}</span></div>`;
  return html`<div class="ai-live ai-phone">${answerView(view.writer, true)}${notesView(view.notes, view.writer)}${failuresView(view.failures)}<section class="set-card" aria-labelledby="ai-main-h"><h3 id="ai-main-h">${A.phone.title}</h3><div class="ai-ro"><span class="set-ro-l">${M.legend}</span><span class="set-ro-v">${shown.label}</span></div>${model}</section></div>`;
}
function phoneMore(view) {
  const switches = ['suggest', 'pacing', 'design'].map((id) => html`<div class="ai-ro"><span class="set-ro-l">${switchWords(id).label}</span><span class="set-ro-v">${view.switches[id].on ? W.on : W.off}</span></div>`);
  return html`<div class="ai-live ai-phone"><section class="set-card" aria-labelledby="ai-sw-h"><h3 id="ai-sw-h">${A.phone.switches}</h3>${switches}</section></div>`;
}

const main = (view) => html`<div class="ai-live">${answerView(view.writer)}${notesView(view.notes, view.writer)}${failuresView(view.failures)}${mainCard(view)}</div>`;
const more = (view) => html`<div class="ai-live">${['suggest', 'pacing', 'design'].map((id) => switchCard(id, view.switches[id], view))}${legsCard(view)}</div>`;

/** The two live parts of the AI group from the controller's view model: 'main' (the answer and the choice) and 'more' (inside the fold). `phone` = words only. */
export const aiView = (view, { phone = false, part = null } = {}) => {
  const draw = { main: phone ? phoneMain : main, more: phone ? phoneMore : more };
  return part ? draw[part](view) : html`${draw.main(view)}${draw.more(view)}`;
};
