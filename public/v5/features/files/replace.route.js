// UI3 "Your files": the wiring of the replace <dialog>. Browser only. One press writes one asset.relink into the video's
// Edit work; the video itself changes only when he saves it in Edit.
import { REPLACE as R } from '../../strings/en.files-more.js';
import { fmt } from '../../strings/en.js';
import { createRedraw } from '../../core/redraw.js';
import { replaceBodyView } from './replace.view.js';

const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');
const fresh = () => ({ busy: '', problem: '', done: '', failed: '', note: '' });

/**
 * deps = { dialog (REPLACE_DIALOG in the page), calls, add(target), clip(target), closed(), doc }.
 * target = { contentId, title, kind }. Returns { open(ask), reload(note), isOpen(), destroy() }.
 */
export function createReplaceSheet({ dialog, calls, add, clip, closed, doc = document }) {
  const $ = (id) => dialog.querySelector(`#${id}`);
  const body = createRedraw($('fl-repbody'), doc);
  let ask = null; // { assetId, contentId }
  let data = null;
  let ui = fresh();
  let turn = 0;

  const say = (text) => { $('fl-repsay').textContent = text; };
  const patch = (change) => { ui = { ...ui, ...change }; body(String(replaceBodyView(data, ui))); };
  const target = () => ({ contentId: data.video.id, title: data.video.title, kind: data.missing.kind });

  async function load() {
    turn += 1;
    const mine = turn;
    try {
      const next = await calls.choices(ask.assetId, ask.contentId);
      if (mine !== turn) return;
      data = next;
      patch({ failed: '' });
    } catch (err) {
      if (mine !== turn) return;
      data = null;
      patch({ failed: why(err) });
    }
  }

  async function use(id) {
    if (ui.busy) return;
    const chosen = data.choices.find((c) => c.id === id && !c.why);
    if (!chosen) return;
    const mine = turn;
    patch({ busy: id, problem: '', note: '' });
    try {
      const draft = await calls.draft(data.video.id);
      if (mine !== turn) return;
      if (draft.stale) { patch({ busy: '', problem: R.stale }); say(R.stale); return; }
      await calls.relink(data.video.id, draft.rev, data.missing.id, id);
      if (mine !== turn) return;
      patch({ busy: '', done: chosen.name });
      say(fmt(R.done, { new: chosen.name, old: data.missing.name }));
      dialog.querySelector('.fl-rep-done')?.focus();
    } catch (err) {
      if (mine !== turn) return;
      const problem = fmt(R.failed, { why: why(err) });
      patch({ busy: '', problem });
      say(problem);
    }
  }

  function close() {
    turn += 1;
    ask = null;
    data = null;
    if (dialog.open) dialog.close();
  }
  const leave = () => { close(); closed(); };

  function open(next) {
    close();
    ask = next;
    ui = fresh();
    say('');
    patch({});
    dialog.showModal();
    dialog.querySelector('[data-rep="close"]').focus();
    load();
  }

  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog || ev.target.closest('[data-rep="close"]')) { leave(); return; }
    // A way to another screen: the box must not stay over it.
    if (ev.target.closest('a[href^="#/"]')) { close(); return; }
    const chosen = ev.target.closest('[data-use]');
    if (chosen) { if (chosen.getAttribute('aria-disabled') !== 'true') use(chosen.dataset.use); return; }
    const act = ev.target.closest('[data-rep]')?.dataset.rep;
    if (act === 'add') add(target());
    else if (act === 'clip') clip(target());
    else if (act === 'retry') { patch({ failed: '' }); load(); }
  });
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); leave(); });

  return Object.freeze({
    open,
    /** After a file was added for this video: read the choices again. */
    async reload(note = '') {
      if (!ask) return;
      ui = { ...ui, note, problem: '' };
      await load();
      if (note) say(note);
    },
    isOpen: () => ask !== null,
    destroy: close,
  });
}
