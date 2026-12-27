// UI3 step 11 (D, E): the tools of the chosen scene, on the same sheet as its facts, and the questions before something goes
// (take out) or is planned again. Pure: model in, markup out. While a request runs every button is aria-disabled and keeps focus.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { PLAN } from '../../strings/en.plan.js';
import { PAGECARD } from '../../strings/en.pagecard.js';
import { listOf } from './plan.model.js';
import { splitPoints, toolsOf } from './plan.tools.model.js';
import { cardThumbView } from './plan.sketch.view.js';

const W = PLAN.tools;

const off = (yes) => (yes ? html` aria-disabled="true"` : '');
const tool = ({ act, value = '', label, id, disabled = false, on = null, extra = '' }) => html`<button type="button" class="btn sm ${extra}" data-tool="${act}" data-value="${value}" data-focus="${id}"${on === null ? '' : html` aria-pressed="${on ? 'true' : 'false'}"`}${off(disabled)}>${label}</button>`;

function placesView(places, scene, busy) {
  if (!places) return null;
  return html`<fieldset class="pl-places"><legend>${W.where}</legend><div class="pl-row">${places.options.map((p) => tool({ act: 'place', value: p.id, label: p.label, id: `place-${p.id}`, on: p.on, disabled: busy || p.off }))}</div>${places.why ? html`<p class="pl-why">${places.why}</p>` : null}</fieldset>`;
}

function picturesView(pictures, scene, busy) {
  const choice = (p) => html`<button type="button" class="pl-choice" data-tool="picture" data-value="${p.key}" data-focus="picture-${p.key}" aria-pressed="${p.on ? 'true' : 'false'}"${off(busy)}>${p.key === 'card' ? cardThumbView(scene) : p.url ? html`<img src="${p.url}" alt="" loading="lazy">` : null}<span>${p.label}</span></button>`;
  return html`<fieldset class="pl-pictures"><legend>${W.picture}</legend>${pictures.length ? html`<div class="pl-row">${pictures.map(choice)}</div>` : html`<p class="pl-why">${W.nothingElse}</p>`}</fieldset>`;
}

function wordsView(words, scene, draft, busy) {
  if (!words) return null;
  const box = (f) => html`<label class="pl-word"><span>${f.label}</span><input type="text" name="${f.name}" maxlength="${f.max}" value="${draft[f.name] ?? f.value}" data-word="${scene.id}" data-focus="word-${f.name}"${busy ? html` readonly` : ''}></label>`;
  return html`<fieldset class="pl-words"><legend>${words.title}</legend>${words.note ? html`<p class="pl-why">${words.note}</p>` : null}${words.fields.map(box)}${tool({ act: 'save', label: W.saveWords, id: 'save-words', disabled: busy })}</fieldset>`;
}

/** "Split in two" and "Say it again", for a video with an AI voice; an order without them is a recording's. */
const newLineTools = (order, busy) => (order.twice === undefined ? '' : html`${tool({ act: 'split', label: W.split, id: 'tool-split', disabled: busy || !order.split })}${tool({ act: 'twice', label: W.twice, id: 'tool-twice', disabled: busy || !order.twice })}`);

function orderView(order, busy) {
  return html`<fieldset class="pl-order"><legend>${W.order}</legend><div class="pl-row">${tool({ act: 'up', label: W.earlier, id: 'tool-up', disabled: busy || !order.earlier })}${tool({ act: 'down', label: W.later, id: 'tool-down', disabled: busy || !order.later })}${newLineTools(order, busy)}${tool({ act: 'out', label: W.takeOut, id: 'tool-out', disabled: busy || !order.takeOut, extra: 'pl-out' })}</div></fieldset>`;
}

/** A question: the safe answer first. Its buttons carry a focus name, so the focus lands on them and stays through a redraw. */
export function askBox(ask, { title, lines, keep, confirm, body = null, ready = true }) {
  const wait = ask.busy ? html` aria-disabled="true"` : '';
  const shown = lines.filter(Boolean);
  const about = shown.map((_line, i) => `pl-ask-${i}`).join(' '); // a screen reader hears what a yes starts
  const answer = (value, words, extra, held = false) => html`<button type="button" class="btn sm ${extra} pa-btn" data-plan-ask="${value}" data-focus="ask-${value}" aria-describedby="${about}"${held ? html` aria-disabled="true"` : wait}>${words}</button>`;
  return html`<section class="confirm pl-ask" role="group" aria-labelledby="pl-ask-h" aria-describedby="${about}"><b id="pl-ask-h">${title}</b>${shown.map((line, i) => html`<span id="pl-ask-${i}">${line}</span>`)}${body}<div class="acts">${answer('no', keep, '')}${answer('go', confirm, 'y', !ready)}</div></section>`;
}

/** The words of the line, to press the one that starts the second line; then both lines, before he says yes. */
function splitBody(ask, line) {
  const words = line.match(/\S+/g) ?? [];
  const at = new Set(splitPoints(line));
  const word = (w, i) => (at.has(i)
    ? html`<button type="button" class="pl-split-word" data-tool="word" data-value="${i}" data-focus="word-at-${i}" aria-pressed="${ask.at === i ? 'true' : 'false'}">${w}</button>`
    : html`<span class="pl-split-word">${w}</span>`);
  const half = (name, text) => html`<dt>${name}</dt><dd>${text}</dd>`;
  return html`<p class="pl-split" role="group" aria-label="${PLAN.split.words}">${words.map(word)}</p>
    ${ask.at ? html`<dl class="pl-halves">${half(PLAN.split.first, words.slice(0, ask.at).join(' '))}${half(PLAN.split.second, words.slice(ask.at).join(' '))}</dl>` : ''}`;
}

const splitAskView = (ask, scene, again) => askBox(ask, {
  title: fmt(PLAN.split.title, { n: scene.n }), lines: [PLAN.split.how, PLAN.voiceAgain[again]], body: splitBody(ask, scene.line), ready: Boolean(ask.at),
  keep: PLAN.split.no, confirm: PLAN.split.yes,
});

const twiceAskView = (ask, scene, again) => askBox(ask, {
  title: fmt(PLAN.twice.title, { n: scene.n }), lines: [scene.role === 'cta' ? PLAN.twice.before : PLAN.twice.after, PLAN.voiceAgain[again]],
  keep: PLAN.twice.no, confirm: PLAN.twice.yes,
});

/** The question before a scene goes. */
export const outAskView = (ask, n) => askBox(ask, { title: fmt(PLAN.out.title, { n }), lines: [PLAN.out.lines, PLAN.again.later], keep: PLAN.out.no, confirm: PLAN.out.yes });

const picksLine = (scenes) => (scenes.length === 0 ? PLAN.again.none : fmt(scenes.length === 1 ? PLAN.again.one : PLAN.again.many, { n: listOf(scenes) }));

/** "Make the plan again": a small button that asks first, saying how many of his own picks stay. */
export function againView(model, ui) {
  const offered = model.tools.on && model.state !== 'none';
  if (ui.ask?.kind === 'again') return html`<div class="pl-again">${askBox(ui.ask, { title: PLAN.again.title, lines: [picksLine(model.ownScenes), PLAN.again.later], keep: PLAN.again.no, confirm: PLAN.again.yes })}</div>`;
  return offered ? html`<div class="pl-again"><button type="button" class="btn sm" data-plan="ask-again" data-focus="ask-again"${off(ui.busy)}>${PLAN.again.button}</button></div>` : null;
}

/** The way to a real web page for this scene. None for a scene that shows his own file without a recording: the server refuses it. */
const pageLink = (scene, videoId) => (scene.kind === 'own' && !scene.recordingId ? null : html`<p class="pl-web"><a class="btn sm" data-focus="web-page" href="#/page/${encodeURIComponent(videoId)}/${encodeURIComponent(scene.id)}?from=plan">${PAGECARD.title}</a></p>`);

/** The tools of one scene, or why there are none. */
export function toolsView(scene, model, ui) {
  if (!model.tools.on) return html`<p class="pl-why pl-toolsoff">${model.tools.why}</p>`;
  const tools = toolsOf(scene, model);
  const asks = { out: () => outAskView(ui.ask, scene.n), split: () => splitAskView(ui.ask, scene, model.lineTools.again), twice: () => twiceAskView(ui.ask, scene, model.lineTools.again) };
  // A new plan may take the offer back while a question is open: then the question goes too.
  const asking = ui.ask?.sceneId === scene.id && (ui.ask.kind === 'out' || Boolean(model.lineTools)) ? asks[ui.ask.kind] : undefined;
  return html`<div class="pl-tools"><h4 class="sr">${W.title}</h4>${placesView(tools.places, scene, ui.busy)}${picturesView(tools.pictures, scene, ui.busy)}${pageLink(scene, ui.id)}${wordsView(tools.words, scene, ui.drafts?.[scene.id] ?? {}, ui.busy)}${asking ? asking() : orderView(tools.order, ui.busy)}</div>`;
}
