// E1-A: editor keyboard map — the keys that work inside the editor workspace.
// createEditorKeys() attaches the editor-specific key bindings. The global keys module
// (core/keys.js) already skips the editor route (NO_KEYS_ROUTES has 'edit').
// Pure at import: no DOM references at module level. R4-V2 E1.

/** The rows the keys sheet shows for the editor. */
export const EDITOR_KEYS = Object.freeze([
  Object.freeze({ id: 'undo', keys: Object.freeze([Object.freeze(['Ctrl', 'Z'])]), label: 'Undo the last change' }),
  Object.freeze({ id: 'redo', keys: Object.freeze([Object.freeze(['Ctrl', 'Y']), Object.freeze(['Ctrl', 'Shift', 'Z'])]), label: 'Redo' }),
  Object.freeze({ id: 'apply', keys: Object.freeze([Object.freeze(['Ctrl', 'Enter'])]), label: 'Apply changes and queue a render' }),
  Object.freeze({ id: 'keys', keys: Object.freeze([Object.freeze(['?'])]), label: 'Show keyboard shortcuts' }),
  Object.freeze({ id: 'esc', keys: Object.freeze([Object.freeze(['Esc'])]), label: 'Deselect / close panel' }),
]);

/** True when the target is a text input or editable region. */
function isTyping(target) {
  if (!target) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return true;
  if (target.isContentEditable) return true;
  const ROLES = new Set(['textbox', 'combobox', 'searchbox']);
  return ROLES.has(target.getAttribute?.('role')) || Boolean(target.closest?.('[contenteditable=""], [contenteditable="true"]'));
}

/** True when any dialog or modal is open in the document. */
function dialogOpen(doc) {
  return Boolean(doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
}

/**
 * Wire the editor keyboard shortcuts to the given action callbacks.
 *
 * @param {object} deps
 * @param {Document} deps.doc
 * @param {{ undo: Function, redo: Function, apply: Function, keys: Function, deselect?: Function }} deps.actions
 * @returns {{ destroy: () => void }}
 */
export function createEditorKeys({ doc = document, actions }) {
  const onKey = (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey) return;
    if (isTyping(e.target) || dialogOpen(doc)) return;

    const key = String(e.key).toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;

    if (ctrl && key === 'z' && !shift) { e.preventDefault(); actions.undo(); return; }
    if (ctrl && key === 'z' && shift) { e.preventDefault(); actions.redo(); return; }
    if (ctrl && key === 'y') { e.preventDefault(); actions.redo(); return; }
    if (ctrl && key === 'enter') { e.preventDefault(); actions.apply(); return; }
    if (key === '?' && !ctrl) { e.preventDefault(); actions.keys(); return; }
    if (key === 'escape' && !ctrl && actions.deselect) { e.preventDefault(); actions.deselect(); return; }
  };

  doc.addEventListener('keydown', onKey);
  return Object.freeze({ destroy: () => doc.removeEventListener('keydown', onKey) });
}
