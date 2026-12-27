// UI3 step 9 (S4): puts the editing parts on the post page (browser only): makes the editor with the page's own clock, write, read and draft store, wires
// its presses and keys, guards leaving with text that is not saved, and says which part of the page each change needs drawn again.
import { api } from '../../../v2/core/dom.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { createDrafts, browserStorage } from '../../core/drafts.js';
import { createDraftWriter } from '../../core/draft-writer.js';
import { guardUnsaved } from '../record/leave.js';
import { saveDocument } from './pictures.api.js';
import { docOf } from './picture.doc.model.js';
import { createEditor } from './picture.editor.js';
import { createPictureDrafts } from './picture.drafts.js';
import { captionEditView, editAskView, editBarView, editView } from './picture.edit.view.js';
import { canMakeOne } from './single.js';
import { fillFields, fillLight, focusKeyIn, keepCaret, openEditDialog, restoreFocus } from './picture.edit.paint.js';
import { wireEdit } from './picture.edit.wire.js';
import { whileAlive } from './picture.alive.js';

const timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) };

/**
 * raw = the post as first read; read() reads it again (throws when it cannot); repaint() draws the whole page; patchBar() draws the bar again (Approve waits
 * while text is not saved); onSaved(info) = a save is done (the page reads the post and shows the pictures being drawn).
 */
export function mountEditing({ view, id, raw, read, getRaw, repaint, patchBar, onSaved, signal }) {
  const drafts = createDrafts({ storage: browserStorage() });
  const keeper = createPictureDrafts({ id, drafts, writer: createDraftWriter({ drafts, timers }) });
  let editor = null;
  let showedConflict = false;
  let heldFocus = null; // the focus key of the button that had the focus before the page was drawn again
  const onChange = whileAlive(signal, (kind) => {
    if (!editor) return;
    if (kind === 'full') { repaint(); return; }
    if (kind === 'fields') fillFields(view, editor);
    fillLight(view, editor, patchBar);
  });
  editor = createEditor({
    id, raw, timers, keeper, onChange, onSaved: whileAlive(signal, onSaved),
    put: ({ doc, expectedHash, takeBackApproval }) => saveDocument(api, id, { doc, expectedHash, takeBackApproval }),
    check: async () => { await read(); const now = getRaw(); return { doc: docOf(now), hash: now.specHash }; },
  });
  const wire = wireEdit({ view, doc: document, win: window, editor, signal });
  const unguard = guardUnsaved({ register: leaveGuard.set, count: () => (editor.unsaved() ? 1 : 0), ask: () => editor.askLeave(), win: window });
  signal.addEventListener('abort', () => { unguard(); editor.destroy(); }, { once: true });

  return Object.freeze({
    editor,
    block: () => editor.approveBlock(),
    /** Is the bar the editing bar (status, Undo, Redo, Done)? Then the usual bar is not drawn over it. */
    barOpen: () => editBarView(editor.view()) !== null,
    sync: (next) => editor.sync(next),
    show: (i) => editor.show(i),
    slideOn: () => editor.slideOn(),
    showing: (n) => editor.showing(n),
    /** The editing parts for pictureView, in the post's own slots. */
    parts() {
      const v = editor.view();
      return { section: editView({ ...v, single: getRaw()?.spec?.format === 'single' }), caption: v.open ? captionEditView(v) : null, ask: editAskView({ ...v, oneToo: canMakeOne(getRaw()) }), bar: editBarView(v), canWrite: v.can };
    },
    /** Draws the whole page without the fields that go counting as "he left the field", keeping the caret of the box he types in. */
    around: (draw) => { heldFocus = focusKeyIn(view); wire.quiet(() => keepCaret(view, draw)); },
    /** After a draw of the whole page: the question opens, the slots fill. */
    after(patchBarToo) {
      openEditDialog(view);
      fillLight(view, editor, patchBarToo);
      const box = view.querySelector('#pic-conflict');
      if (box && !showedConflict) box.focus(); // a changed post is the first thing he sees: at the top, in view, with the focus
      showedConflict = Boolean(box);
      restoreFocus(view, heldFocus); // the button he pressed (Undo, Redo, Keep my text) keeps the focus, or its pair, or the first box
      heldFocus = null;
    },
  });
}
