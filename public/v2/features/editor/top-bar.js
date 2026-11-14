// E1-A: editor top bar — the bar across the top of the editor workspace.
// Shows: back link (← Videos), video title, dirty indicator, Undo, Redo, Versions, Apply.
// No inline style; no unescaped data. R4-V2 E1.
import { html, raw } from '../../core/dom.js';
import { button, icon, attr } from '../../ui/button.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor.topBar;

/**
 * topBarHtml(state, videoTitle, callbacks) → safe html
 *
 * @param {{ status: string, draft: object|null, inflight: boolean }} state
 * @param {string} videoTitle
 * @param {{ onBack, onUndo, onRedo, onVersions, onApply }} callbacks
 */
export function topBarHtml(state, videoTitle, { onBack, onUndo, onRedo, onVersions, onApply }) {
  const { draft, inflight, status } = state;
  const applying = status === 'applying' || inflight;
  const canUndo = draft?.canUndo === true && !applying;
  const canRedo = draft?.canRedo === true && !applying;
  const dirty = draft?.dirty === true;
  const draftCount = draft ? (draft.history?.filter((h) => h.applied)?.length ?? 0) : 0;

  const applyLabel = draftCount > 0 ? T.applyN(draftCount) : T.apply;
  const applyDisabled = !dirty || applying || !draft;

  return html`<header class="ed-top-bar" data-testid="editor-top-bar">
    <a class="ed-top-bar__back" href="#/videos" aria-label="${T.backLabel}">${icon('left')}${T.back}</a>
    <div class="ed-top-bar__title" aria-label="${T.titleLabel}">
      <span class="ed-top-bar__video-name">${videoTitle}</span>
      ${dirty ? html`<span class="ed-top-bar__dirty" aria-label="${T.unsavedLabel}" title="${T.unsavedLabel}">*</span>` : raw('')}
    </div>
    <div class="ed-top-bar__actions">
      ${button({ label: T.undo, variant: 'icon', icon: 'undo', disabled: !canUndo, onClick: canUndo ? onUndo : null, ariaLabel: T.undo })}
      ${button({ label: T.redo, variant: 'icon', icon: 'redo', disabled: !canRedo, onClick: canRedo ? onRedo : null, ariaLabel: T.redo })}
      ${button({ label: T.versions, variant: 'secondary', size: 'sm', onClick: onVersions, ariaLabel: T.versionsLabel })}
      ${button({ label: applyLabel, variant: 'primary', size: 'sm', disabled: applyDisabled, onClick: !applyDisabled ? onApply : null })}
    </div>
  </header>`;
}
