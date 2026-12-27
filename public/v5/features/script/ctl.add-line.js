// UI3, Script screen: the controller's new line for something he shows (ui.addLine, ui.addMessage). The words, the file, its
// name and a short note are collected, then sent once as the whole script (PUT /package) on the version the screen shows.
// Changes on Edit that are not saved stop it first (edit-draft.js); on an approved or scheduled video he is asked first.
// The words and the note are kept in the browser until he adds the line or keeps the script: "Add a file" leaves the screen.
import { fmt } from '../../strings/en.js';
import { ADD_LINE as A } from '../../strings/en.make-files.js';
import { NO_OK, believesOf, costsOk, filesOf, isPosted } from '../make/line-file.model.js';
import { plainError } from './script.api.js';
import { keepingEdit } from './edit-draft.js';
import { checkLine, isFull, mayAddLine, packageWithLine } from './add-line.model.js';

const EMPTY = Object.freeze({ phase: 'loading', files: Object.freeze([]), words: '', assetId: '', name: '', note: '', ask: false, busy: false, error: '', toEdit: null });

/** changed(lineId): called when the script has a new line. */
export function addLineActions(ctx, changed = () => {}) {
  const now = () => ctx.ui.addLine;
  const set = (patch) => { if (now()) ctx.update({ addLine: Object.freeze({ ...now(), ...patch }) }); };

  const kept = (name) => ctx.drafts?.read(ctx.id, `newline-${name}`, '')?.text ?? '';
  const forget = () => ['words', 'note'].forEach((name) => ctx.drafts?.clear(ctx.id, `newline-${name}`));

  async function load() {
    try {
      const [assets, detail] = await Promise.all([ctx.calls.files(ctx.id), ctx.calls.detail(ctx.id)]);
      if (ctx.alive) set({ phase: isPosted(detail?.item?.state) ? 'closed' : 'ready', files: filesOf(assets), error: '' });
    } catch (err) {
      if (ctx.alive) set({ phase: 'failed', error: fmt(A.failed, { why: plainError(err, { read: true }) }) });
    }
  }
  function open() {
    if (!ctx.state || !mayAddLine(ctx.state) || isFull(ctx.state) || now()) return undefined;
    ctx.focusSel = '#al-words';
    ctx.update({ addLine: Object.freeze({ ...EMPTY, words: kept('words'), note: kept('note') }), addMessage: '' });
    return load();
  }
  const again = () => { set({ phase: 'loading', error: '' }); return load(); };
  function close() {
    if (!now() || now().busy) return;
    ctx.focusSel = '[data-al="open"]';
    forget();
    ctx.update({ addLine: null });
  }
  /** A box he types in: no redraw, the caret stays. */
  function type(name, value) {
    if (!now() || !['words', 'note'].includes(name)) return;
    ctx.ui = Object.freeze({ ...ctx.ui, addLine: Object.freeze({ ...now(), [name]: String(value) }) });
    ctx.drafts?.save(ctx.id, `newline-${name}`, String(value), '');
  }
  const choose = (name, value) => {
    if (name === 'file') set({ assetId: String(value), name: '', error: '', ask: false });
    if (name === 'name') set({ name: String(value), error: '', ask: false });
  };
  const keep = () => { ctx.focusSel = '[data-al="save"]'; set({ ask: false }); };

  const ask = () => {
    ctx.focusSel = '[data-hold="al"]'; // the question, not a button: a second Enter does not send
    set({ busy: false, ask: true, error: '', toEdit: null });
  };
  async function write(versionId, form, yes) {
    const detail = await ctx.calls.detail(ctx.id);
    if (detail?.version?.id !== versionId) throw Object.assign(new Error(A.stale), { code: 'version_stale' });
    if (isPosted(detail.item?.state)) throw new Error(A.posted);
    const believes = believesOf(detail);
    if (!yes && costsOk(believes)) throw Object.assign(new Error(A.ask), { code: 'approval_changed' });
    const note = now().note.trim() || A.noteDefault;
    return ctx.calls.savePackage(ctx.id, packageWithLine(detail.version.package, form), versionId, note, yes ? believes : NO_OK);
  }
  async function save(yes = false) {
    const add = now();
    if (!add || add.phase !== 'ready' || add.busy || !ctx.canWrite()) return;
    const file = add.files.find((f) => f.id === add.assetId) ?? null;
    const checked = checkLine({ words: add.words, file, name: add.name });
    if (!checked.ok) { set({ error: checked.error, ask: false, toEdit: null }); return; }
    const versionId = ctx.state.versionId; // what he was looking at
    set({ busy: true, ask: false, error: '', toEdit: null });
    const read = await ctx.reload(); // an OK or a post made on the phone or in another tab meanwhile
    if (!ctx.alive) return;
    if (!read) { set({ busy: false, error: fmt(A.notRead, { why: ctx.loadError }) }); return; }
    if (ctx.state.versionId !== versionId) { set({ busy: false, error: A.stale }); return; }
    if (!yes && (ctx.state.approval.approved || ctx.state.approval.scheduled)) { ask(); return; }
    let done;
    try {
      done = await keepingEdit(ctx, () => write(versionId, { words: checked.words, file, name: checked.name }, yes));
    } catch (err) {
      if (!ctx.alive) return;
      if (err?.code === 'approval_changed') { ask(); return; }
      await ctx.reload(); // another version, or a lost reply: what is there now is shown, his words stay in the boxes
      if (ctx.alive) set({ busy: false, error: err?.code === 'version_stale' ? A.stale : plainError(err) });
      return;
    }
    if (!ctx.alive) return;
    if (done.stop) { set({ busy: false, error: done.stop, toEdit: done.toEdit ?? null }); return; }
    forget();
    await ctx.reload();
    if (!ctx.alive) return;
    const what = done.answer?.waitingFor;
    ctx.focusSel = '[data-al="open"]';
    ctx.update({ addLine: null, addMessage: typeof what === 'string' && what ? fmt(A.held, { what }) : A.done });
    await changed();
  }
  return { open, close, again, type, choose, keep, save };
}
