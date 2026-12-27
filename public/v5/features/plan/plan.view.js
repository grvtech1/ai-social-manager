// UI3 step 11 (B2): the picture plan page. A strip of storyboard prints on the paper desk: scene 1 large with its check, the
// rest in reading order, the chosen one's sheet right after it, and at the bottom the line that says what approving starts,
// directly above the one main button. Pure: model and screen state in, markup out.
import { html } from '../../core/html.js';
import { PLAN } from '../../strings/en.plan.js';
import { icon } from '../../ui/icons.js';
import { stageTrackView } from '../post/post.view.js';
import { sceneView, sheetView, scenePictureView, lengthStep } from './plan.scene.view.js';
import { againView, askBox, toolsView } from './plan.tools.view.js';
import { quickOf, quickView } from './quick.view.js';
import { readerOf, sayOf } from './say.model.js';
import { sayView } from './say.view.js';
import { watchButtonView } from './watch.view.js';
import { HOW } from '../../strings/en.how.js';

export { lengthStep, scenePictureView };

const W = PLAN.screen;
const enc = encodeURIComponent;
const makeHref = (id) => `#/make/${enc(id)}`;

export const planTopView = ({ id, title = '', lang = '' }) => html`<div class="ptop"><a class="back" href="${makeHref(id)}">${icon('back', { small: true })}${W.back}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1>${stageTrackView(1, { links: { 0: `#/script/${enc(id)}` } })}</div>`;

export const planLoadingView = () => html`<div class="board-state" role="status"><span>${W.loading}</span></div>`;

/** A read that failed: what happened, what to do, and the way on. */
export const planErrorView = (problem) => html`<div class="board-state" role="alert"><b>${problem.message}</b><span>${problem.fix}</span>${problem.state === 'blocked' ? html`<a class="btn" href="#/videos">${W.videos}</a>` : html`<button type="button" class="btn" data-plan="again" data-focus="again">${W.again}</button>`}</div>`;

const stampView = (model) => (model.state === 'approved' ? html`<p class="pl-stamp"><b>${W.approved}</b>${model.approvedOn ? html` <span>${model.approvedOn}</span>` : null}</p>` : null);

const headView = (model, ui) => html`<section class="pl-head"><div class="pl-htext"><div class="pw-start"><h2>${PLAN.title}</h2>${watchButtonView(ui.film)}<a class="btn sm" href="#/how/${enc(ui.id)}?from=plan">${HOW.link}</a></div><p class="pl-note">${model.note}</p>${model.warn ? html`<p class="pl-said attention">${model.warn}</p>` : null}${ui.said?.text ? html`<p class="pl-said ${ui.said.tone}">${ui.said.text}</p>` : null}${againView(model, ui)}</div>${stampView(model)}</section>`;

/** The three-second check of scene 1: a ruled slip, one line per check, what to change under a line that needs it. */
export function checkView(first) {
  if (!first) return null;
  return html`<section class="pl-check" aria-labelledby="pl-check-h"><h3 id="pl-check-h">${PLAN.first.title}</h3><ul>${first.checks.map((c) => html`<li class="${c.ok ? 'ok' : 'look'}"><span class="pl-what">${c.label}</span><span class="pl-mk">${c.status}</span>${c.fix ? html`<span class="pl-fix">${c.fix}</span>` : null}</li>`)}</ul>${first.notes.map((n) => html`<p class="pl-fix">${n}</p>`)}<p class="pl-advice">${first.advice}</p></section>`;
}

const printOpts = (ui, s) => ({ open: ui.open === s.id, lang: ui.lang, busy: ui.busy });
const openSheet = (model, ui, s) => (s && ui.open === s.id ? sheetView(s, { lang: ui.lang, tools: toolsView(s, model, ui) }) : null);
const restView = (rest, ui, sheet) => (rest.length ? html`<section class="pl-rest" aria-labelledby="pl-rest-h"><h3 id="pl-rest-h">${W.others}</h3><ol class="pl-strip">${rest.map((s) => html`${sceneView(s, printOpts(ui, s))}${sheet(s)}`)}</ol></section>` : null);

const boxView = (model, ui) => (ui.say ? sayView(model, ui, sayOf(ui.chat), readerOf(ui.ai)) : null);
const quickSlip = (model, ui) => quickView(quickOf(ui.voice, ui.quickVideo), { canMake: model.tools.on, busy: ui.busy, error: ui.quick?.error });

/** One column (narrow): the check under scene 1, and the open scene's sheet right after its own print. */
function boardView(model, ui) {
  const [first, ...rest] = model.scenes;
  if (!first) return null;
  const firstSheet = openSheet(model, ui, first);
  return html`<div class="pl-open"><ol class="pl-one">${sceneView(first, { ...printOpts(ui, first), first: true })}</ol>${checkView(model.first)}${firstSheet ? html`<ol class="pl-one wide">${firstSheet}</ol>` : null}</div>
${restView(rest, ui, (s) => openSheet(model, ui, s))}${boxView(model, ui)}${quickSlip(model, ui)}`;
}

/** Two columns (wide): every print on the left; on the right the check or the open scene, with the main button under it. */
function deskView(model, ui) {
  const [first, ...rest] = model.scenes;
  const open = openSheet(model, ui, model.scenes.find((s) => s.id === ui.open));
  return html`<div class="pl-main">${headView(model, ui)}<div class="pl-board"><ol class="pl-one">${sceneView(first, { ...printOpts(ui, first), first: true })}</ol>${restView(rest, ui, () => null)}</div>${quickSlip(model, ui)}</div>
<aside class="pl-side"><div class="pl-panel">${open ? html`<ol class="pl-one">${open}</ol>` : checkView(model.first)}</div>${dockView(model, ui)}${open ? null : boxView(model, ui)}</aside>`;
}

/** True when a yes on the main button starts something, so the line above it says what. */
const startsSomething = (model) => !model.button.go && ['ready', 'changed'].includes(model.state) && Boolean(model.start);

/** The main button by itself: a link when its step is another screen, off with its reason, or the one press. */
function buttonView(model, ui) {
  const b = model.button;
  // one black button: while a question of a scene or of the whole plan is open, its yes is the black one
  const asked = Boolean(ui.ask) && (ui.ask.kind === 'again' || (ui.ask.kind !== 'approve' && ui.ask.sceneId === ui.open));
  const tone = asked ? '' : ' y';
  if (b.go === 'make') return html`<a class="btn${tone}" data-focus="main" href="${makeHref(ui.id)}">${b.label}</a>`;
  const act = ['none', 'failed'].includes(model.state) ? 'make' : 'approve';
  const off = !b.on || ui.busy;
  const about = !b.on && b.why ? 'pl-why' : b.on && startsSomething(model) ? 'pl-start' : '';
  return html`<button type="button" class="btn${tone}" data-plan="${act}" data-focus="main"${off ? html` aria-disabled="true"` : ''}${ui.busy ? html` aria-busy="true"` : ''}${about ? html` aria-describedby="${about}"` : ''}>${b.label}</button>`;
}

function dockView(model, ui) {
  if (ui.ask?.kind === 'approve') return html`<section class="pl-dock asking">${askBox(ui.ask, { title: PLAN.ask.title, lines: model.ask?.lines ?? [], keep: PLAN.ask.no, confirm: PLAN.ask.yes })}</section>`;
  const b = model.button;
  // Above the button: why it is off, else what it starts.
  const why = !b.on && b.why && b.why !== model.note ? b.why : '';
  const line = why || (b.on && startsSomething(model) ? model.start : '');
  return html`<section class="pl-dock">${line ? html`<p class="pl-start" id="${why ? 'pl-why' : 'pl-start'}">${line}</p>` : html`<span class="sr" id="pl-why">${b.why}</span>`}${buttonView(model, ui)}</section>`;
}

/**
 * The page under the top line. ui = { id, lang, wide (two columns), open (scene id), ask ({ kind: 'approve'|'again'|'out', busy }, the open
 * question), busy, said ({ tone, text } of the last answer), drafts (scene id -> typed card words), film (watch.model.js filmOf, or null),
 * say ({ text, sent, error } of the box), chat (his last order), ai, voice, quickVideo (GET preview), quick ({ error }) }.
 */
export function planBodyView(model, ui) {
  if (ui.wide && model.scenes.length) return html`<div class="pl-body pl-two" data-state="${model.state}">${deskView(model, ui)}</div>`;
  return html`<div class="pl-body" data-state="${model.state}">${headView(model, ui)}${boardView(model, ui)}${dockView(model, ui)}</div>`;
}
