// The Editor card on the video page (28 Oct 2026, his ask "ye section bahar hona chahiye, andar hai"): the editing
// tabs moved out of the page into the full-screen editor (#/editor/<id>), and this card is the way in. Each step chip
// opens that step directly (?step=<key>); the card says when a saved draft is still waiting for Apply.
import { api, html } from '../lib.js';
import { editorHref as baseEditorHref } from '../app-links.js';
import { icon } from '../icons.js';
import { STEPS } from './editor-workspace-step.js';
import { EDITOR_ENTRY } from '../strings.js';
import { canEditVideo } from '../can-do.js';

// A published or uploading video is never edited in place: the card stays, so he sees why, but nothing links.
const LOCKED = new Set(['uploading', 'published']);
const GUARDED = new Set(['approved', 'scheduled']);
const editorHref = (id, step) => baseEditorHref(id, step ? `step=${step}` : '');

// urls = the detail payload's urls (urls.video is set only when a full render exists). The content_items row itself
// has no urls, so callers must pass them; a missing urls means "no render yet".
export function editorEntryCard(item, urls = {}) {
  const locked = LOCKED.has(item.state);
  const guard = !locked ? canEditVideo({ urls }) : null;
  const noRender = Boolean(guard && !guard.ok);
  const chip = (s, i) => {
    const inner = html`<span class="ee-num" aria-hidden="true">${i + 1}</span><span class="ee-text"><strong>${s.label}</strong><small>${s.hint}</small></span>`;
    if (locked || noRender) return html`<li><span class="ee-step" aria-disabled="true">${inner}</span></li>`;
    return html`<li><a class="ee-step" href="${editorHref(item.id, s.key)}" data-ee-step="${s.key}">${inner}</a></li>`;
  };
  const openBtn = noRender
    ? html`<span class="can-do-wrap"><button class="btn primary ee-open" type="button" aria-disabled="true" aria-describedby="ee-norender">${EDITOR_ENTRY.openBtn}</button><span class="can-do-reason" id="ee-norender" role="note">${EDITOR_ENTRY.noRenderReason} <button class="btn sm" type="button" data-next="render">${EDITOR_ENTRY.renderBtn}</button></span></span>`
    : html`<a class="btn primary ee-open" href="${editorHref(item.id)}">${EDITOR_ENTRY.openBtn}</a>`;
  return html`<section class="card editor-entry${locked ? ' locked' : ''}" aria-labelledby="ee-title">
    <div class="ee-head">
      <span class="ee-icon">${icon(locked ? 'lock' : 'film')}</span>
      <div class="ee-intro">
        <h3 id="ee-title">${EDITOR_ENTRY.heading}</h3>
        <p class="help">${locked ? (item.state === 'published' ? EDITOR_ENTRY.lockedPublished : EDITOR_ENTRY.lockedUploading) : EDITOR_ENTRY.normalDesc}</p>
      </div>
      ${locked ? '' : html`<span class="ee-draft small" data-ee-draft aria-live="polite"></span>${openBtn}`}
    </div>
    <ol class="ee-steps" aria-label="Editor steps">${STEPS.map(chip)}</ol>
    ${GUARDED.has(item.state) ? html`<p class="help ee-guard">${item.state === 'scheduled' ? EDITOR_ENTRY.guardScheduled : EDITOR_ENTRY.guardApproved}</p>` : ''}
  </section>`;
}

// The video page redraws every 5 s while a job runs: the draft state is read at most every 30 s per video
// (one request in flight), and every redraw paints the last known state at once.
const DRAFT_TTL_MS = 30_000;
const drafts = new Map();              // contentId → { at, dirty, pending }

function paint(chip, dirty) {
  chip.textContent = dirty ? EDITOR_ENTRY.draftPending : '';
  chip.classList.toggle('pending', Boolean(dirty));
}

/**
 * Fills the draft chip from the editor draft; `current()` is false when the page moved on. `fresh` (the page was
 * just opened, e.g. back from the editor) always reads the draft again; a polling redraw reuses the last read.
 */
export function wireEditorEntry(box, item, current, { fresh = false } = {}) {
  const chip = box.querySelector('[data-ee-draft]');
  if (!chip) return;
  const known = drafts.get(item.id);
  if (known && !fresh) paint(chip, known.dirty);
  if (known?.pending || (!fresh && known && Date.now() - known.at < DRAFT_TTL_MS)) return;
  const pending = api('GET', `/api/content/${encodeURIComponent(item.id)}/editor`)
    .then((draft) => { drafts.set(item.id, { at: Date.now(), dirty: Boolean(draft.dirty) }); return Boolean(draft.dirty); })
    .catch(() => { drafts.delete(item.id); return null; });  // a hint only; the editor itself shows load errors
  drafts.set(item.id, { ...known, at: known?.at ?? 0, pending });
  pending.then((dirty) => {
    // the page may have redrawn meanwhile: paint whichever chip is on it now
    const live = box.querySelector('[data-ee-draft]');
    if (dirty !== null && current() && live) paint(live, dirty);
  });
}
