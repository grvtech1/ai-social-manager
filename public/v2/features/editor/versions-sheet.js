// E1-A: versions sheet — the bottom sheet that lists saved versions and lets the user restore one.
// Opens as a <pp-dialog sheet> (native dialog). Restore is disabled when draft.dirty = true.
// No inline style; no unescaped data. R4-V2 E1.
import { html, raw } from '../../core/dom.js';
import { button, icon, attr } from '../../ui/button.js';
import { confirmDialog } from '../../ui/widgets.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor.versions;

/**
 * versionsSheetHtml(versions, { dirty, onRestore }) → safe html
 *
 * Renders the content of the versions sheet (inside a <pp-dialog sheet>).
 *
 * @param {Array<{ id: string, savedAt: string, label?: string }>} versions
 * @param {{ dirty: boolean, onRestore: (versionId: string) => void }} opts
 */
export function versionsSheetHtml(versions, { dirty, onRestore }) {
  if (!versions?.length) {
    return html`<div class="vs-empty"><p>${T.none}</p></div>`;
  }

  const rows = versions.map((v) => {
    const disabledReason = dirty ? T.restoreDisabledDirty : null;
    const restoreBtn = button({
      label: T.restore,
      variant: 'secondary',
      size: 'sm',
      disabled: dirty,
      ariaDisabled: dirty ? disabledReason : null,
      onClick: dirty ? null : () => onRestore(v.id),
    });
    return html`<li class="vs-row">
      <span class="vs-row__label">${v.label ?? T.version}</span>
      <span class="vs-row__date">${v.savedAt}</span>
      ${restoreBtn}
    </li>`;
  });

  return html`<div class="vs-sheet">
    <h2 class="vs-title">${T.title}</h2>
    ${dirty ? html`<p class="vs-dirty-notice" role="note">${T.dirtyNotice}</p>` : raw('')}
    <ul class="vs-list">${raw(rows.join(''))}</ul>
  </div>`;
}

/**
 * openVersionsSheet(dialog, versions, { dirty, onRestore }) — opens the dialog.
 * @param {HTMLElement} dialog - a <pp-dialog sheet> element
 * @param {Array} versions
 * @param {object} opts
 */
export function openVersionsSheet(dialog, versions, { dirty, onRestore }) {
  if (!dialog?.open) {
    // mount the content and show
    const content = dialog.querySelector('.pp-dialog-body') ?? dialog;
    // NOTE: mount() is called by the route that owns this element; we only build the inner html here.
    return { html: versionsSheetHtml(versions, { dirty, onRestore }) };
  }
}

/**
 * confirmRestore(restoreFn, versionId) — asks for confirmation before restoring.
 * Returns a promise<boolean> resolved when the user confirms or cancels.
 */
export async function confirmRestore(restoreFn, versionId) {
  const confirmed = await confirmDialog({
    title: T.confirmTitle,
    body: T.confirmBody,
    confirmLabel: T.confirmLabel,
    danger: false,
  });
  if (confirmed) await restoreFn(versionId);
  return confirmed;
}
