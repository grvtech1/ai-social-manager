// App v5 P1C (PR C4): the Edit screen's frame. Pure: the top row (back, title, stages, Saved), the head ("Your edit is
// ready", the summary, and the visible buttons: Clean up or Undo clean up, Play, Next: Post with its "needs a new OK" step),
// the notice bands (words changed, older version, edit exists, renders paused) and the pages for the states before
// an edit exists (no take, waiting for the transcription, not split into sentences). No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { ENTRY } from '../../strings/en.record.js';
import { UP } from '../../strings/en.edit.upload.js';
import { STEPS, WAIT } from '../../strings/en.edit.wait.js';
import { linked } from '../../ui/text-links.js';
import { makeReturn } from '../../core/return-target.js';
import { CHANGES } from '../../strings/en.edit-changes.js';
import { stageTrackView } from '../post/post.view.js';
import { chipOf } from './status.model.js';
import { statusView } from './status.view.js';
import { pageOf } from './kind.model.js';
import { captionsLink } from '../captions/way-in.view.js';
import { moreView } from './more.view.js';
import { HOW } from '../../strings/en.how.js';
import { MAKING } from '../../strings/en.making.js';

const E = STRINGS.edit;
const EDIT_STAGE = 2; // Script, Make or Record, Edit, Check, Post

/** The head's sentence: what is true now, whoever made the cuts (the AI pass, or him): how many cuts, how much shorter, and the inserts. */
export function summaryText({ cuts, left = 0, seconds, inserts }) {
  const cutText = cuts === 1 ? E.cutsOne : fmt(E.cutsMany, { n: cuts });
  const leftText = left === 1 ? E.leftOne : fmt(E.leftMany, { n: left });
  const c = !left ? cutText : cuts ? `${cutText}, ${leftText}` : leftText;
  const n = inserts === 1 ? E.insertsOne : fmt(E.insertsMany, { n: inserts });
  const none = cuts === 0 && left === 0 && !seconds;
  const template = none ? (inserts ? E.summaryNoneInserts : E.summaryNone) : (inserts ? E.summaryCutsInserts : E.summaryCuts);
  return `${fmt(template, { cuts: c, seconds, inserts: n })} ${E.howTo}`;
}

/** Back to My videos, the title, the stage track (Edit now), and the status chip (`status` = chipOf(); without it, saving or saved). */
export const editTopView = ({ title, lang = '', saving = false, status = chipOf({ saving }) }) => html`<div class="ptop etop"><a class="back" href="#/videos">${icon('back', { small: true })}${E.back}</a><h2 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h2>${stageTrackView(EDIT_STAGE)}${statusView(status)}</div>`;

/** The one question before Next (next.model.js nextPlan): every sentence it has to say, and a yes that says what it does. */
const confirmView = ({ asks, yes }) => html`<div class="confirm" role="alert">${asks.map((text) => html`<b>${text}</b>`)}<div class="acts"><button type="button" class="btn sm k" data-next="confirm">${yes}</button><button type="button" class="btn sm" data-next="cancel">${E.cancel}</button></div></div>`;

function cleanupWhy(step) {
  if (step.applied) return step.canUndo ? '' : E.undoLater;
  return step.canRun ? '' : E.keepSentence;
}

function cleanupText({ wordsCut, pausesShortened, partsLevelled }) {
  const changes = [];
  if (wordsCut) changes.push(fmt(E.cleanupCuts, { words: wordsCut === 1 ? E.oneWord : fmt(E.wordCount, { n: wordsCut }) }));
  if (pausesShortened) changes.push(fmt(E.cleanupPauses, { pauses: pausesShortened === 1 ? E.onePause : fmt(E.pauseCount, { n: pausesShortened }) }));
  if (partsLevelled) changes.push(fmt(E.cleanupSound, { parts: partsLevelled === 1 ? E.onePart : fmt(E.partCount, { n: partsLevelled }) }));
  if (!changes.length) changes.push(E.cleanupEmpty);
  if (!pausesShortened && !partsLevelled) changes.push(E.cleanupHandled);
  return changes.join(' ');
}
function cleanupButton(step, stale, reason) {
  const label = step.applied ? (step.busy ? E.undoingCleanup : E.undoCleanup) : (step.busy ? E.cleaning : E.cleanup);
  return html`<button type="button" class="btn" id="e-cleanup"${stale || reason || step.busy ? html` disabled` : ''}${reason ? html` aria-describedby="e-cleanup-why"` : ''}>${step.applied ? icon('undo', { small: true }) : ''}${label}</button>`;
}

// aria-disabled, never disabled: a button that turns off under the focus (the last Undo) would drop the focus to the page.
const travelButton = (step, label, name, off) => html`<button type="button" class="btn" id="e-${step}" data-travel="${step}"${off ? html` aria-disabled="true"` : ''}>${icon(name, { small: true })}<span>${label}</span></button>`;

/**
 * `ask`: the way to Ask for changes in More (ask.view.js); `first`: the entry of a first edit there (first.view.js); `next.quiet`: its question has the black button.
 * Undo, Redo, What changed (the list of his changes, changes.route.js), the one main button (Next) and More (a recording's cleanup action, with its reason). No-op feedback is local to the current revision.
 */
export function editHeadView({ summary, cleanup, next = {}, error = '', stale = false, finishedVideo = false, canUndo = false, canRedo = false, moreOpen = false, effects = '', changesOpen = false, videoId = '', first = '', ask = '', heading = E.heading }) {
  const reason = stale ? E.resetFirst : cleanup ? cleanupWhy(cleanup) : '';
  const action = cleanup ? cleanupButton(cleanup, stale, reason) : '';
  const howLink = videoId ? html`<a class="btn" href="#/how/${encodeURIComponent(videoId)}?from=edit">${HOW.link}</a>` : null;
  const result = cleanup?.unchanged ? {} : cleanup?.canUndo ? cleanup.summary : null;
  const quiet = next.quiet || next.step === 'warn'; // the yes of its question is the black one then
  const nextBtn = html`<button type="button" class="btn${quiet ? '' : ' k'}" id="e-next"${finishedVideo ? html` aria-describedby="e-finished"` : ''}${next.busy || next.off || stale ? html` disabled` : ''}>${next.busy ? E.saving : next.to === 'post' ? E.nextPost : E.next}${icon('arrow', { small: true })}</button>`;
  return html`<section class="phead ehead"><div class="hl"><h1>${heading}</h1><p class="line" role="status">${result ? cleanupText(result) : summary}</p>${effects ? html`<div class="fx-listed">${effects}</div>` : ''}</div>
<div class="acts"><div class="row"><div class="etools">${travelButton('undo', E.undo, 'undo', stale || !canUndo)}${travelButton('redo', E.redo, 'redo', stale || !canRedo)}<button type="button" class="btn" id="e-chg-open" data-chg="toggle" aria-expanded="${changesOpen ? 'true' : 'false'}"${stale ? html` aria-disabled="true"` : ''}>${CHANGES.open}</button>${moreView({ open: moreOpen, items: [ask || null, howLink, action || null, first || null].filter(Boolean), note: reason ? html`<p class="why" id="e-cleanup-why">${reason}</p>` : '' })}</div>${nextBtn}</div>${finishedVideo ? html`<p class="why" id="e-finished">${E.finishedVideo}</p>` : ''}${next.step === 'warn' ? confirmView(next) : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}</div></section>`;
}

/** A reason from the server ends with a full stop before the next sentence ("…3.0 GB free" has none). */
const sentence = (s) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

const NAMES = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
/** The server's names of what both changed (draft-follow.js), as one sentence. */
function bothChanged(names) {
  const list = NAMES.format(names);
  return fmt(E.staleBoth, { what: `${list[0].toUpperCase()}${list.slice(1)}` });
}
/** What another screen changed while his changes here were kept. */
const keptLine = (keys) => (keys.every((k) => k === 'platforms') ? E.carriedCaption : E.carriedOther);

/** The notices above the edit; nothing when none applies. */
export function bandsView({ files = '', staleWords = false, staleVersion = false, editExists = false, renderBlock = '', resetBusy = false, carried, conflicts, making = null } = {}) {
  const both = staleVersion && conflicts?.length ? bothChanged(conflicts) : '';
  const reset = html`<button type="button" class="btn sm" data-reset${resetBusy ? html` disabled` : ''}>${resetBusy ? E.resetting : E.reset}</button>`;
  const rows = [
    files, // his files without words (nowords.route.js)
    making ? html`<div class="band-row ${making.refused ? 'block' : 'warn'}">${icon(making.refused ? 'warn' : 'film', { small: true })}<span><b>${making.text}</b></span><a class="btn sm" href="${making.href}">${MAKING.edit.see}</a></div>` : '',
    carried?.length ? html`<div class="band-row"><span>${keptLine(carried)}</span></div>` : '',
    staleWords && !both ? html`<div class="band-row block">${icon('warn', { small: true })}<span><b>${E.staleWords}</b></span>${reset}</div>` : '',
    both || (!staleWords && staleVersion) ? html`<div class="band-row block">${icon('warn', { small: true })}<span><b>${both || E.staleVersion}</b></span>${reset}</div>` : '',
    editExists ? html`<div class="band-row warn">${icon('warn', { small: true })}<span><b>${E.editExists}</b></span></div>` : '',
    renderBlock ? html`<div class="band-row warn">${icon('warn', { small: true })}<span><b>${fmt(E.renderBlocked, { why: sentence(renderBlock) })}</b></span></div>` : '',
  ].filter((r) => String(r) !== '');
  return rows.length ? html`<section class="band eband" role="status">${rows}</section>` : html``;
}

/** The pages of the kinds that have nothing to edit here (kind.model.js pageOf): the reason and a button to the place that does the job. */
const KIND_PAGES = Object.freeze({
  aiVoice: { text: E.kindAiVoice, to: (id) => `#/script/${encodeURIComponent(id)}`, label: () => E.toScript },
  finishedReel: { text: E.kindFinished, to: (id, approved) => `#/${approved ? 'post' : 'review'}/${encodeURIComponent(id)}`, label: (approved) => (approved ? E.nextPost : E.next) },
  record: { text: E.kindLines, to: (id) => `#/record/${encodeURIComponent(id)}`, label: () => ENTRY.record },
  unknown: { text: E.kindUnknown, to: () => '#/videos', label: () => E.back },
});

/**
 * The page while his words are not there. `act`: 'start' (the app still waits for more files), 'find' (nothing hears his files: Find my words, with
 * where the sound and the words go then in `goes`; beside it the way to Your takes, for a file whose words are never found), 'make' (his words are there: Make my first edit), 'takes' (a video with a script: its button is on Your takes), or null. `files`: one line for each
 * file the last hearing found no words in. What starts on the laptop only has no button on another device, only the sentence.
 */
const STEP_MARK = Object.freeze({ done: 'check', stop: 'warn' });
/** The steps of edit.upload.model.js waitSteps. The minutes stand outside the live region: they change by themselves. */
const stepsView = (steps, back) => html`<ol class="es-steps" aria-label="${STEPS.label}">${steps.map((x) => html`<li class="is-${x.state}"${x.state === 'now' ? html` aria-current="step"` : ''}><span class="es-mark">${STEP_MARK[x.state] ? icon(STEP_MARK[x.state], { small: true }) : ''}</span><p>${x.state === 'now' || x.state === 'stop' ? html`<span role="status">${linked(x.text, { back })}</span>` : x.text}${x.left ?? ''}</p></li>`)}</ol>${steps.some((x) => x.state === 'now') ? html`<p class="rec-hint">${STEPS.close}</p>` : ''}`;

function waitingView({ reason, id, act, laptop, busy, files, goes, note, steps }) {
  const back = makeReturn({ route: 'edit', id });
  const press = (name, label) => (laptop ? html`<button type="button" class="btn k" data-${name}${busy ? html` aria-disabled="true" aria-busy="true"` : ''}>${busy ? UP.starting : label}</button>` : html`<p class="rec-hint">${WAIT.laptop}</p>`);
  const button = act === 'start' ? press('start', UP.start) : act === 'find' ? html`${press('find', WAIT.find)}<a class="btn" href="#/takes/${encodeURIComponent(id)}">${WAIT.takes}</a>` : act === 'make' ? press('make', WAIT.make) : act === 'takes' ? html`<a class="btn k" href="#/takes/${encodeURIComponent(id)}">${WAIT.takes}</a>` : '';
  return html`<section class="box estate estate-wait">${steps.length ? stepsView(steps, back) : html`<p role="status">${linked(reason, { back })}</p>`}${files.length ? html`<ul class="es-files" aria-label="${WAIT.files}">${files.map((f) => html`<li>${f}</li>`)}</ul>` : ''}${goes.length ? html`<div class="rec-sends">${goes.map((line) => html`<p class="rec-hint">${linked(line, { back })}</p>`)}</div>` : ''}<div class="es-acts">${button}<button type="button" class="btn" data-check>${E.checkAgain}</button></div>${note}</section>`;
}

/** The page for a state with no edit yet: a plain message and one visible action. `kind` = kind.model.js kindOf (a recording when not given). */
export function statePageView({ mode, kind = 'recording', approved = false, reason = '', busy = false, say = '', bad = false, id = '', act = null, laptop = true, files = [], goes = [], steps = [] }) {
  const note = say ? html`<p class="say${bad ? ' bad' : ''}" role="status" aria-live="polite">${say}</p>` : '';
  const page = pageOf(kind, mode);
  const own = KIND_PAGES[page];
  if (own) return html`<div class="board-state estate"><span>${own.text}</span>${id || page === 'unknown' ? html`<a class="btn k" href="${own.to(id, approved)}">${own.label(approved)}</a>` : ''}${id && page === 'aiVoice' ? captionsLink(id, 'make') : ''}</div>`;
  // His videos are added by the shared part (features/add), which the route puts into #e-add.
  if (page === 'upload') return html`<section class="box add-own" aria-labelledby="e-addh"><header class="add-bar"><h2 id="e-addh">${E.noTake}</h2>${id ? html`<a class="btn" href="#/record/${encodeURIComponent(id)}">${ENTRY.edit}</a>` : ''}</header><div id="e-add"></div>${note}</section>`;
  if (mode === 'waiting') return waitingView({ reason, id, act, laptop, busy, files, goes, note, steps });
  return html`<div class="board-state estate"><span>${E.notLines}</span><a class="btn sm" href="#/videos">${E.back}</a></div>`;
}

/** The Edit screen's frame (the route fills each slot). With `pace` (the pacing switch is on) one more slot, #e-pace, sits right under the notice bands. */
export const editSkeleton = ({ pace = false } = {}) => String(html`<div class="wrap edit-page"><div id="e-top"></div><div id="e-head"></div><div id="e-bands"></div>${pace ? html`<div id="e-pace"></div>` : ''}
<div class="egrid"><div class="eleft" id="e-left"><aside class="epv" id="e-preview" aria-label="${E.preview}"></aside><div id="e-fold"></div>
<aside class="eside" id="e-side"></aside></div>
<section class="box edoc"><div id="e-opening"></div><p class="sr" id="e-opsay" role="status"></p><div id="e-first"></div><p class="sr" id="e-firstsay" role="status"></p><div id="e-words"></div><div id="e-askline"></div><div id="e-audition" hidden><video id="e-audition-video" class="screen" playsinline preload="none"></video></div><div id="e-doc"></div><div id="e-tline"></div><div id="e-fx"></div><p class="sr" id="e-fxsay" role="status"></p><div id="e-ov"></div><p class="sr" id="e-ovsay" role="status"></p><dialog class="fl-dlg fl-adddlg" id="e-ovadd" aria-labelledby="fl-ah"></dialog><div id="e-cs"></div><p class="sr" id="e-cssay" role="status"></p><div id="e-changes"></div><p class="sr" id="e-chgsay" role="status"></p><div id="e-ask"></div><p class="sr" id="e-asksay" role="status"></p></section></div><div id="e-dialog"></div></div>`);

/** A saved draft the server cannot read (409 with details { rev, resettable }): Reset is offered, behind the same question, never a dead end. */
export const unreadablePageView = ({ busy = false, error = '', reloadOnly = false } = {}) => html`<div class="wrap edit-page"><div class="board-state estate">${reloadOnly ? html`<span><b>${E.resetOpenFailed}</b></span><button type="button" class="btn k" data-reload${busy ? html` disabled` : ''}>${busy ? E.opening : E.reload}</button>` : html`<span><b>${E.unreadable}</b> ${E.unreadableWhy}</span><button type="button" class="btn k" data-reset${busy ? html` disabled` : ''}>${busy ? E.resetting : E.reset}</button>`}<a class="btn" href="#/videos">${E.back}</a>${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}</div><div id="e-dialog"></div></div>`;
