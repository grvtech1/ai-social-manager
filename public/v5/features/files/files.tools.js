// UI3 "Your files": the four boxes beside the drawer (record the screen, private text, a free clip, replace a missing
// file) and what each tells the page when it is done. Browser only.
import { fmt } from '../../strings/en.js';
import { RECORDING, REPLACE } from '../../strings/en.files-more.js';
import { PRIVATE_DIALOG } from './private.view.js';
import { createPrivateSheet } from './private.route.js';
import { RECORD_DIALOG } from './record.view.js';
import { createRecorder } from './record.route.js';
import { REPLACE_DIALOG } from './replace.view.js';
import { createReplaceSheet } from './replace.route.js';
import { STOCK_DIALOG } from './stock.view.js';
import { createStockSheet } from './stock.route.js';
import { html } from '../../core/html.js';

export const TOOL_DIALOGS = html`${RECORD_DIALOG}${REPLACE_DIALOG}${PRIVATE_DIALOG}${STOCK_DIALOG}`;

/**
 * hooks = { showNew(kind, id, words): put a new file on screen, reload(), choose(): the file chooser,
 * privateClosed(), replaceClosed() }. Returns the presses the page needs.
 */
export function createTools({ container, calls, hooks }) {
  const $ = (id) => container.querySelector(`#${id}`);
  let replacing = null; // { contentId, kind } while the replace box is open: a file added then is that video's

  const recorder = createRecorder({ dialog: $('fl-recdlg'), calls, saved: (row) => hooks.showNew('screens', row.id, RECORDING.saved) });
  const sheet = createPrivateSheet({ dialog: $('fl-scandlg'), calls, closed: () => hooks.privateClosed() });
  const stock = createStockSheet({
    dialog: $('fl-stockdlg'),
    calls,
    closed({ added, contentId }) {
      if (!added.length) return;
      if (replace.isOpen() && contentId) replace.reload();
      hooks.reload();
    },
  });
  const replace = createReplaceSheet({
    dialog: $('fl-repdlg'),
    calls,
    add: (target) => { replacing = target; hooks.choose(); },
    clip: (target) => stock.open(target),
    closed: () => { replacing = null; hooks.replaceClosed(); },
  });

  return Object.freeze({
    record: () => recorder.open(),
    stock: () => stock.open(),
    private: (item) => sheet.open(item),
    replace: (ask) => { replacing = { contentId: ask.contentId }; replace.open(ask); },
    /** What a file he adds now is for: nothing, or the video whose missing file is being replaced. */
    target: () => (replace.isOpen() ? replacing : null),
    /** A file was added for that video. -> true when the replace box took it. */
    addedForReplace(name) {
      if (!replace.isOpen()) return false;
      replace.reload(fmt(REPLACE.added, { name }));
      return true;
    },
    unsaved: () => recorder.unsaved(),
    destroy() {
      recorder.destroy();
      sheet.destroy();
      stock.destroy();
      replace.destroy();
    },
  });
}
