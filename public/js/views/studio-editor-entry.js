// The Editor card on the video page (28 Oct 2026, his ask "ye section bahar hona chahiye, andar hai"): the editing
// tabs moved out of the page into the full-screen editor (#/editor/<id>), and this card is the way in. Each step chip
// opens that step directly (?step=<key>); the card says when a saved draft is still waiting for Apply.
import { api, html } from '../lib.js';
import { icon } from '../icons.js';
import { STEPS } from './editor-workspace-step.js';

// A published or uploading video is never edited in place: the card stays, so he sees why, but nothing links.
const LOCKED = new Set(['uploading', 'published']);
const GUARDED = new Set(['approved', 'scheduled']);
const editorHref = (id, step) => `#/editor/${encodeURIComponent(id)}${step ? `?step=${step}` : ''}`;

export function editorEntryCard(item) {
  const locked = LOCKED.has(item.state);
  const chip = (s, i) => {
    const inner = html`<span class="ee-num" aria-hidden="true">${i + 1}</span><span class="ee-text"><strong>${s.label}</strong><small>${s.hint}</small></span>`;
    return locked
      ? html`<li><span class="ee-step" aria-disabled="true">${inner}</span></li>`
      : html`<li><a class="ee-step" href="${editorHref(item.id, s.key)}" data-ee-step="${s.key}">${inner}</a></li>`;
  };
  return html`<section class="card editor-entry${locked ? ' locked' : ''}" aria-labelledby="ee-title">
    <div class="ee-head">
      <span class="ee-icon">${icon(locked ? 'lock' : 'film')}</span>
      <div class="ee-intro">
        <h3 id="ee-title">Editor</h3>
        <p class="help">${locked ? 'Ye video ' + (item.state === 'published' ? 'publish ho chuki hai' : 'upload ho rahi hai') + ', isliye ab edit nahi hoti. Badlaav chahiye to nayi editable video banao.' : 'Sab editing ek badi screen par, step by step. Badlaav draft mein save hote hain; naya render sirf Apply par banta hai.'}</p>
      </div>
      ${locked ? '' : html`<span class="ee-draft small" data-ee-draft aria-live="polite"></span>
      <a class="btn primary ee-open" href="${editorHref(item.id)}">Editor kholo →</a>`}
    </div>
    <ol class="ee-steps" aria-label="Editor steps">${STEPS.map(chip)}</ol>
    ${GUARDED.has(item.state) ? html`<p class="help ee-guard">Ye video ${item.state === 'scheduled' ? 'scheduled' : 'approved'} hai: draft apply karne par approval${item.state === 'scheduled' ? ' aur schedule' : ''} hat jayega (editor do baar poochhega).</p>` : ''}
  </section>`;
}

// The video page redraws every 5 s while a job runs: the draft state is read at most every 30 s per video
// (one request in flight), and every redraw paints the last known state at once.
const DRAFT_TTL_MS = 30_000;
const drafts = new Map();              // contentId → { at, dirty, pending }

function paint(chip, dirty) {
  chip.textContent = dirty ? 'Draft mein badlaav hain: Apply baaki' : '';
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
