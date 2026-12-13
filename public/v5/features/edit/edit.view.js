// App v5 P1C (PR C4): the Edit screen's frame. Pure: the top row (back, title, stages, Saved), the head ("Your edit is
// ready", the summary, and the three visible buttons: Undo AI edit, Play, Next: Post with its "needs a new OK" step),
// the notice bands (words changed, older version, edit exists, renders paused) and the pages for the states before
// an edit exists (no take, waiting for the transcription, not split into sentences). No style attribute.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { stageTrackView } from '../post/post.view.js';

const E = STRINGS.edit;
const EDIT_STAGE = 2; // Script, Make or Record, Edit, Post
const UPLOAD_TYPES = 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm'; // what the server takes for a take_video

/** The head's sentence: the AI's when its first pass is in the edit, his own otherwise. */
export function summaryText({ cuts, seconds, inserts }, ai) {
  const c = cuts === 1 ? E.cutsOne : fmt(E.cutsMany, { n: cuts });
  const n = inserts === 1 ? E.insertsOne : fmt(E.insertsMany, { n: inserts });
  const template = ai ? (inserts ? E.aiSummary : E.aiSummaryCuts) : (inserts ? E.ownSummary : E.ownSummaryCuts);
  return `${fmt(template, { cuts: c, seconds, inserts: n })} ${E.howTo}`;
}

/** Back to My videos, the title, the stage track (Edit now), and whether the draft is saved. */
export const editTopView = ({ title, lang = '', saving = false }) => html`<div class="ptop etop"><a class="back" href="#/home">${icon('back', { small: true })}${E.back}</a><h2 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h2>${stageTrackView(EDIT_STAGE)}<span class="saved" role="status" aria-live="polite">${saving ? E.saving : html`${icon('check', { small: true })}${E.saved}`}</span></div>`;

const confirmView = (scheduled) => html`<div class="confirm" role="alert"><b>${scheduled ? E.warnScheduled : E.warn}</b><div class="acts"><button type="button" class="btn sm k" data-next="confirm">${E.confirm}</button><button type="button" class="btn sm" data-next="cancel">${E.cancel}</button></div></div>`;

/**
 * The head. ai = { applied, gone, busy, canRun }; play = { label, playing, off }; next = { step: 'edit' | 'warn', scheduled, busy, off }.
 * Undo AI edit is always shown: off (with why) when there is nothing to undo or the AI edit is too old. When the AI
 * pass can run (after his Reset it does not run by itself) a visible "Run AI edit" button sits under the row.
 * stale = the draft was made on an older version: Undo AI edit and Next: Post are off with "Reset the edit first".
 */
export function editHeadView({ summary, ai = {}, play = {}, next = {}, error = '', stale = false }) {
  const aiOff = !ai.applied || ai.busy || stale;
  const canRun = !ai.applied && ai.canRun && !stale;
  // A draft made on an older version cannot be changed or saved until Reset: Undo AI edit and Next: Post wait.
  const aiWhy = stale ? E.resetFirst : ai.gone ? E.aiGone : !ai.applied && !canRun ? E.noAiEdit : '';
  const runBtn = canRun ? html`<p class="why"><button type="button" class="btn sm" id="e-run-ai"${ai.busy ? html` disabled` : ''}>${ai.busy ? E.runningAi : E.runAi}</button></p>` : '';
  const undo = html`<button type="button" class="btn" id="e-undo-ai"${aiOff ? html` disabled` : ''}${aiWhy ? html` aria-describedby="e-ai-why"` : ''}>${icon('undo', { small: true })}${ai.busy ? E.undoingAi : E.undoAi}</button>`;
  const playBtn = html`<button type="button" class="btn" id="e-play"${play.off ? html` disabled` : ''}>${icon(play.playing ? 'pause' : 'play', { small: true })}${play.playing ? E.pause : play.label}</button>`;
  const nextBtn = html`<button type="button" class="btn k" id="e-next"${next.busy || next.off || stale ? html` disabled` : ''}>${next.busy ? E.saving : E.next}${icon('arrow', { small: true })}</button>`;
  return html`<section class="phead ehead"><div class="hl"><h1>${E.heading}</h1><p class="line">${summary}</p></div>
<div class="acts"><div class="row">${undo}${playBtn}${nextBtn}</div>${aiWhy ? html`<p class="why" id="e-ai-why">${aiWhy}</p>` : ''}${runBtn}${next.step === 'warn' ? confirmView(next.scheduled) : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}</div></section>`;
}

/** A reason from the server ends with a full stop before the next sentence ("…3.0 GB free" has none). */
const sentence = (s) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** The notices above the edit; nothing when none applies. */
export function bandsView({ staleWords = false, staleVersion = false, editExists = false, renderBlock = '', resetBusy = false } = {}) {
  const reset = html`<button type="button" class="btn sm" data-reset${resetBusy ? html` disabled` : ''}>${resetBusy ? E.resetting : E.reset}</button>`;
  const rows = [
    staleWords ? html`<div class="band-row block">${icon('warn', { small: true })}<span><b>${E.staleWords}</b></span>${reset}</div>` : '',
    !staleWords && staleVersion ? html`<div class="band-row block">${icon('warn', { small: true })}<span><b>${E.staleVersion}</b></span>${reset}</div>` : '',
    editExists ? html`<div class="band-row warn">${icon('warn', { small: true })}<span><b>${E.editExists}</b></span></div>` : '',
    renderBlock ? html`<div class="band-row warn">${icon('warn', { small: true })}<span><b>${fmt(E.renderBlocked, { why: sentence(renderBlock) })}</b></span></div>` : '',
  ].filter((r) => r !== '');
  return rows.length ? html`<section class="band eband" role="status">${rows}</section>` : html``;
}

/** The page for a state with no edit yet: a plain message and one visible action. */
export function statePageView({ mode, reason = '', busy = false, say = '', bad = false, consent = false }) {
  const note = say ? html`<p class="say${bad ? ' bad' : ''}" role="status" aria-live="polite">${say}</p>` : '';
  if (mode === 'noTake') {
    // The upload stays off until he ticks that the face and voice are his (or that he has written consent).
    const off = busy || !consent;
    const tick = html`<label class="consent"><input type="checkbox" id="e-consent" required${consent ? html` checked` : ''}${busy ? html` disabled` : ''}>${E.consent}</label>`;
    return html`<div class="board-state estate"><span>${E.noTake}</span>${tick}<label class="btn k up${off ? ' off' : ''}">${icon('upload', { small: true })}${busy ? E.uploading : E.upload}<input type="file" id="e-file" accept="${UPLOAD_TYPES}"${off ? html` disabled` : ''}></label>${note}</div>`;
  }
  if (mode === 'waiting') {
    return html`<div class="board-state estate"><span>${reason || E.waiting}</span><button type="button" class="btn sm" data-check>${E.checkAgain}</button>${note}</div>`;
  }
  return html`<div class="board-state estate"><span>${E.notLines}</span><a class="btn sm" href="#/home">${E.back}</a></div>`;
}
