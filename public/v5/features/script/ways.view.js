// UI3, Script screen: "Other ways" under a line: what should be different, who is asked and what it costs, and then each answer as a strip of
// paper under his line, with the words that are new marked. Pure: state + line + ui.ways (ways.model.js WAYS_QUIET) in, markup out; every value is
// escaped by core/html.js. Styles: css/script-tries.css.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { AIS as A, OLD as O, WAYS as W } from '../../strings/en.script-tries.js';
import { planWords, whyNot } from './compare.model.js';
import { ASK_MAX, fitsLine, mayAsk, takeQuestion, waysOf, WAYS_QUIET } from './ways.model.js';
import { confirmView } from './confirm.view.js';
import { doneView, partsView } from './versions.view.js';

const off = (on) => (on ? html` disabled` : '');
const button = (act, label, { main = false, busy = false } = {}) => html`<button type="button" class="btn sm${main ? ' k' : ''}" data-ways="${act}"${off(busy)}>${label}</button>`;
/** The way to Edit, when changes there that are not saved stopped a press. */
export const toEditView = ({ toEdit }) => (toEdit ? html` <a class="link" href="#/edit/${encodeURIComponent(toEdit)}">${O.toEdit}</a>` : '');
const settings = html`<a class="link" href="#/settings/ai">${A.settings}</a>`;

/** He says what should be different; the AIs and the cost stand right above the button. */
function readyView(ways) {
  const { who, n, cost } = planWords(ways.plan, W.sent);
  return html`<p class="ways-q" id="ways-q">${W.ask}</p>
<div class="ways-picks" role="group" aria-labelledby="ways-q">${W.picks.map((p) => html`<button type="button" class="ways-pick" data-ways-pick="${p.key}" aria-pressed="${ways.pick === p.key ? 'true' : 'false'}">${p.label}</button>`)}</div>
<label class="ways-own" for="ways-own">${W.own}<input type="text" id="ways-own" maxlength="${ASK_MAX}" autocomplete="off" value="${ways.own}"></label>
${ways.error ? html`<p class="say bad" role="alert">${ways.error}</p>` : ''}<p class="ways-cost">${fmt(W.who, { who })} ${cost}</p><div class="acts">${button('ask', fmt(W.start, { n }), { main: true })}</div>`;
}

const wayView = (state, ways, way) => html`<li class="ways-strip"><b class="ways-n">${fmt(W.way, { n: way.n })}</b>${way.error ? html`<p class="ways-gap">${way.error}</p>`
  : html`<p class="ways-words"${state.lang ? html` lang="${state.lang}"` : ''}>${partsView(way.parts)}</p>${way.same ? html`<p class="ways-gap">${W.same}</p>` : ''}${way.left.length ? html`<p class="ways-gap">${fmt(W.left, { words: way.left.join(' … ') })}</p>` : ''}
${way.facts.length && ways.take !== way.label ? html`<div class="ways-fact"><b>${W.facts}</b>${way.facts.map((f) => html`<p>${f}</p>`)}</div>` : ''}${way.notes.map((t) => html`<p class="ways-gap">${t}</p>`)}
${ways.take === way.label ? confirmView({ ...takeQuestion(state, way), attr: 'ways', hold: true, off: ways.busy })
    : way.same ? '' : html`<button type="button" class="btn sm" data-ways-take="${way.label}" aria-label="${fmt(W.takeAria, { n: way.n })}"${off(ways.busy)}>${W.take}</button>`}`}</li>`;

function resultsView(state, line, ways) {
  if (!fitsLine(ways.run, line)) return html`<p class="say">${W.old}</p><div class="acts">${button('more', W.more)}</div>`;
  const list = waysOf(ways.run, line);
  const has = (test) => list.some(test);
  return html`${has((w) => w.words && !w.same) ? html`<p class="ways-key"><mark>${W.key}</mark></p>` : ''}<ol class="ways-list">${list.map((way) => wayView(state, ways, way))}</ol>
${ways.error ? html`<p class="say bad" role="alert">${ways.error}${toEditView(ways)}</p>` : ''}${ways.busy ? html`<p class="say" role="status">${W.busy}</p>` : ''}${ways.take ? '' : html`<div class="acts">${button('more', W.more, { busy: ways.busy })}${button('close', W.keep, { busy: ways.busy })}</div>`}`;
}

const PHASES = Object.freeze({
  loading: () => html`<p class="say" role="status">${A.loading}</p>`,
  cannot: (s, l, ways) => html`<ul class="ways-why">${whyNot(ways.plan).map((t) => html`<li>${t}</li>`)}</ul><p>${settings}</p>`,
  ready: (s, l, ways) => readyView(ways),
  writing: () => html`<p class="ways-busy" role="status">${A.writing}</p>`,
  results: resultsView,
  slow: () => html`<p class="say" role="status">${A.slow}</p><div class="acts">${button('again', A.lookAgain)}</div>`,
  failed: (s, l, ways) => html`<p class="say bad" role="alert">${ways.error || A.failed}</p><div class="acts">${button('again', A.tryAgain)}</div>`,
  laptop: () => html`<p class="say">${STRINGS.script.laptop}</p>`,
});

const panelView = (state, line, ways) => html`<div class="ways" role="group" aria-labelledby="ways-title" tabindex="-1" data-hold="waysp"><div class="ways-top"><h4 id="ways-title">${fmt(W.title, { n: line.n })}</h4><button type="button" class="btn sm" data-ways="close"${off(ways.busy)}>${W.close}</button></div>${PHASES[ways.phase]?.(state, line, ways) ?? ''}</div>`;

const takenView = (state, ways) => html`<p class="ways-done" role="status" aria-live="polite"><span>${doneView(ways.done.message)}</span>${ways.done.undo ? html`<button type="button" class="btn sm" data-ways="undo"${off(ways.busy || !state.canWrite)}>${W.undo}</button>` : ''}</p>`;

/** The button beside "Edit words", the open panel, and what the last take did. Nothing on a line that no AI may write again. */
export function waysView(state, line, ways = WAYS_QUIET, { editing = false } = {}) {
  const may = mayAsk(state, line);
  const done = ways.done?.line === line.lineId && ways.done.versionId === state.versionId ? takenView(state, ways) : '';
  if (may === 'clip') return html`<small class="le-note">${W.ownClip}</small>`;
  if (may === 'no') return done;
  const open = ways.line === line.lineId && ways.phase !== '';
  const press = editing || open ? '' : html`<button type="button" class="btn sm ways-open" data-ways-open="${line.lineId}" aria-label="${fmt(W.openAria, { n: line.n })}"${off(ways.busy)}>${W.open}</button>`;
  return html`${press}${done}${open ? panelView(state, line, ways) : ''}`;
}
