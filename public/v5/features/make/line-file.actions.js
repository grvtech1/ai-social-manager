// UI3, "Use my own file": opening the dialog, what he chooses in it, and the one send at the end. ui.file holds what he has
// chosen; nothing is written before "Use this file". The video's OK ends with a new file, so on an approved or scheduled
// video he is asked first: the video is read again before that is decided. Changes on Edit that are not saved stop the send (edit-draft.js). What he set is kept in the browser
// until he closes the dialog or the file is sent: "Add a file" leaves the screen.
import { fmt } from '../../strings/en.js';
import { OWN_FILE as O } from '../../strings/en.make-files.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { errorParts, plainError } from './make.api.js';
import { keepingEdit } from '../script/edit-draft.js';
import { lineApi } from './line.api.js';
import { FITS, NO_OK, believesOf, costsOk, isPosted, takesNoClip, clipsBody, filesFor, filesOf, firstName, packageWith, problemOf, routeOf, sceneOf } from './line-file.model.js';

const EMPTY = Object.freeze({ phase: 'loading', scene: null, files: Object.freeze([]), assetId: null, name: '', fit: 'speed', start: '', end: '', duration: null, error: '', fix: '', toEdit: null, ask: false, busy: false });
const stale = () => Object.assign(new Error(O.stale), { hint: O.staleFix });
const sentence = (answer) => (answer?.unchanged ? O.same : typeof answer?.waitingFor === 'string' && answer.waitingFor ? fmt(O.held, { what: answer.waitingFor }) : O.saved);

const keptField = (lineId) => `ownfile-${lineId}`;

/** ctx = the Make screen's (make.route.js): { id, api, state, ui, set, draw, $, alive, refresher, refreshAfterChange, poller, refresh, drafts }. */
export function createLineFile(ctx) {
  const calls = lineApi(ctx.api);
  let turn = 0; // the answers of an older opening are dropped
  const set = (patch) => { if (ctx.ui.file) ctx.set({ file: { ...ctx.ui.file, ...patch } }); };
  const dialog = () => ctx.$('#lf-dlg');
  const shut = () => { const d = dialog(); if (d?.open) d.close(); };
  const chosen = () => { const f = ctx.ui.file; return f?.phase === 'ready' ? filesFor(f.files, f.scene).find((x) => x.id === f.assetId) ?? null : null; };

  // What he set is tied to the words of the line: other words under the same id are another line.
  const wordsOf = (lineId) => ctx.state.lines.find((l) => l.lineId === lineId)?.text ?? '';
  const forget = (lineId) => ctx.drafts?.clear(ctx.id, keptField(lineId));
  function remember() {
    const f = ctx.ui.file;
    if (!f?.assetId) return;
    const { assetId, name, fit, start, end } = f;
    ctx.drafts?.save(ctx.id, keptField(f.lineId), JSON.stringify({ assetId, name, fit, start, end }), wordsOf(f.lineId));
  }
  /** What was kept for this line, when its file may still go there; else nothing. */
  function recall(lineId, files) {
    const got = ctx.drafts?.read(ctx.id, keptField(lineId), wordsOf(lineId));
    if (!got || got.serverChanged) return {};
    let kept;
    try { kept = JSON.parse(got.text); } catch { return {}; }
    if (!files.some((x) => x.id === kept?.assetId)) return {};
    return { assetId: kept.assetId, name: String(kept.name ?? ''), fit: FITS.includes(kept.fit) ? kept.fit : 'speed', start: String(kept.start ?? ''), end: String(kept.end ?? '') };
  }

  async function load() {
    const mine = ++turn;
    const lineId = ctx.ui.file?.lineId;
    try {
      const [presenter, assets] = await Promise.all([calls.presenter(ctx.id), calls.files(ctx.id)]);
      if (mine !== turn || !ctx.alive()) return;
      const scene = sceneOf(presenter, lineId);
      if (!scene) throw stale();
      const files = filesOf(assets);
      set({ phase: 'ready', scene, files, error: '', fix: '', ...recall(lineId, filesFor(files, scene)) });
    } catch (err) {
      if (mine !== turn || !ctx.alive()) return;
      set({ phase: 'failed', error: fmt(O.failed, { why: plainError(err) }) });
    }
    ctx.draw();
  }
  const show = () => { const d = dialog(); if (d && !d.open) d.showModal(); };
  function open(lineId) {
    if (!ctx.state.canWrite) return;
    if (ctx.ui.file?.busy) { show(); return; } // shut while it saves: the same dialog comes back
    ctx.set({ file: { ...EMPTY, lineId, versionId: ctx.state.versionId }, fileDone: null });
    ctx.draw();
    show();
    load();
  }
  function close() {
    if (ctx.ui.file?.busy) return; // it is being saved: the answer closes it
    turn += 1;
    if (ctx.ui.file) forget(ctx.ui.file.lineId);
    ctx.set({ file: null });
    shut();
    ctx.draw();
    ctx.$('[data-lf="open"]')?.focus();
  }
  /** The browser shut the dialog by itself (a second Escape): the screen forgets what was chosen. A save under way goes on. */
  function closed() {
    const f = ctx.ui.file;
    if (!f || f.busy || dialog()?.open) return;
    turn += 1;
    forget(f.lineId);
    ctx.set({ file: null });
    ctx.draw();
  }
  const pick = (assetId) => { set({ assetId, name: '', fit: 'speed', start: '', end: '', duration: null, error: '', fix: '', toEdit: null, ask: false }); remember(); ctx.draw(); };
  /** A box or a list of the form. No redraw: the control already shows what he chose. */
  const field = (name, value) => { if (['name', 'fit', 'start', 'end'].includes(name)) { set({ [name]: String(value ?? '') }); remember(); } };
  const measured = (seconds) => { if (Number.isFinite(seconds) && seconds > 0) { set({ duration: seconds }); ctx.draw(); } };
  /** "Start where the player is" / "End where the player is". */
  function atPlayer(which) {
    const video = ctx.$('#lf-see video');
    if (!video) return;
    const value = String(Math.round(video.currentTime * 10) / 10);
    set({ [which]: value, error: '', fix: '' });
    remember();
    const box = ctx.$(`#lf-${which}`);
    if (box) box.value = value;
    ctx.draw();
  }
  const keep = () => { set({ ask: false }); ctx.draw(); focusInPlace(ctx.$('[data-lf="send"]')); };

  const asksFirst = (form) => (ctx.state.approval.approved || ctx.state.approval.scheduled)
    && !(routeOf(form.scene, form.file) === 'clips' && takesNoClip(ctx.state.itemState));
  function ask() {
    set({ busy: false, ask: true, error: '', fix: '' });
    ctx.draw();
    show();
    focusInPlace(ctx.$('[data-lf="cancel"]')); // never the yes: a second Enter must not send
  }
  async function deliver(form, versionId, yes) {
    if (routeOf(form.scene, form.file) === 'clips') return calls.clips(ctx.id, clipsBody(form, versionId));
    const detail = await calls.detail(ctx.id);
    if (detail?.version?.id !== versionId) throw stale();
    const n = ctx.state.lines.find((l) => l.lineId === form.scene.id)?.n ?? form.scene.index + 1;
    const believes = believesOf(detail);
    if (!yes && costsOk(believes)) throw Object.assign(new Error(O.ask), { code: 'approval_changed' });
    return calls.savePackage(ctx.id, packageWith(detail.version.package, form), versionId, fmt(O.noteClip, { n }), yes ? believes : NO_OK);
  }
  /** A send that did not happen is said where he can see it, also when he shut the dialog while it ran. */
  const refused = (patch) => { set({ busy: false, ...patch }); ctx.draw(); show(); };
  async function send(yes = false) {
    const f = ctx.ui.file;
    if (!f || f.phase !== 'ready' || f.busy) return;
    const file = chosen();
    const form = { scene: f.scene, file, name: f.name || (file ? firstName(f.scene, file) : ''), fit: f.fit, start: f.start, end: f.end };
    const wrong = problemOf(form, f.duration);
    if (wrong) { set({ error: wrong, fix: '', toEdit: null, ask: false }); ctx.draw(); return; }
    set({ busy: true, ask: false, error: '', fix: '', toEdit: null });
    ctx.draw();
    try {
      await ctx.refresh(); // an OK or a post made on the phone or in another tab meanwhile
    } catch (err) {
      if (ctx.alive()) refused({ error: fmt(O.notRead, { why: plainError(err) }) });
      return;
    }
    if (!ctx.alive()) return;
    if (ctx.state.versionId !== f.versionId) { refused({ error: `${O.stale} ${O.staleFix}` }); return; }
    if (isPosted(ctx.state.itemState)) { refused({ error: O.posted }); return; }
    if (!yes && asksFirst(form)) { ask(); return; }
    let done;
    try {
      done = await keepingEdit({ id: ctx.id, calls }, () => deliver(form, f.versionId, yes));
    } catch (err) {
      if (!ctx.alive()) return;
      if (err?.code === 'approval_changed') { ask(); return; }
      const parts = errorParts(err);
      refused({ error: parts.message, fix: parts.fix });
      return;
    }
    if (!ctx.alive()) return;
    if (done.stop) { refused({ error: done.stop, toEdit: done.toEdit ?? null }); return; }
    const answer = done.answer;
    forget(f.lineId);
    ctx.set({ file: null, fileDone: { lineId: f.lineId, text: sentence(answer) } });
    shut();
    ctx.refresher.wrote();
    ctx.poller.resume();
    await ctx.refreshAfterChange();
    ctx.draw();
    ctx.poller.kick();
    ctx.$('[data-lf="open"]')?.focus();
  }
  return Object.freeze({ open, close, closed, pick, field, measured, atPlayer, keep, send, again: () => { set({ phase: 'loading', error: '' }); ctx.draw(); load(); } });
}
