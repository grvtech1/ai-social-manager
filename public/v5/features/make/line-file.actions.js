// UI3, "Use my own file": opening the dialog, what he chooses in it, and the one send at the end. ui.file holds what he has
// chosen; nothing is written before "Use this file". The video's OK ends with a new file, so on an approved or scheduled
// video he is asked first.
import { fmt } from '../../strings/en.js';
import { OWN_FILE as O } from '../../strings/en.make-files.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { errorParts, plainError } from './make.api.js';
import { lineApi } from './line.api.js';
import { clipsBody, filesFor, filesOf, firstName, packageWith, problemOf, routeOf, sceneOf } from './line-file.model.js';

const EMPTY = Object.freeze({ phase: 'loading', scene: null, files: Object.freeze([]), assetId: null, name: '', fit: 'speed', start: '', end: '', duration: null, error: '', fix: '', ask: false, busy: false });
const stale = () => Object.assign(new Error(O.stale), { hint: O.staleFix });
const sentence = (answer) => (answer?.unchanged ? O.same : typeof answer?.waitingFor === 'string' && answer.waitingFor ? fmt(O.held, { what: answer.waitingFor }) : O.saved);

/** ctx = the Make screen's (make.route.js): { id, api, state, ui, set, draw, $, alive, refresher, refreshAfterChange, poller }. */
export function createLineFile(ctx) {
  const calls = lineApi(ctx.api);
  let turn = 0; // the answers of an older opening are dropped
  const set = (patch) => { if (ctx.ui.file) ctx.set({ file: { ...ctx.ui.file, ...patch } }); };
  const dialog = () => ctx.$('#lf-dlg');
  const shut = () => { const d = dialog(); if (d?.open) d.close(); };
  const chosen = () => { const f = ctx.ui.file; return f?.phase === 'ready' ? filesFor(f.files, f.scene).find((x) => x.id === f.assetId) ?? null : null; };

  async function load() {
    const mine = ++turn;
    const lineId = ctx.ui.file?.lineId;
    try {
      const [presenter, assets] = await Promise.all([calls.presenter(ctx.id), calls.files(ctx.id)]);
      if (mine !== turn || !ctx.alive()) return;
      const scene = sceneOf(presenter, lineId);
      if (!scene) throw stale();
      set({ phase: 'ready', scene, files: filesOf(assets), error: '', fix: '' });
    } catch (err) {
      if (mine !== turn || !ctx.alive()) return;
      set({ phase: 'failed', error: fmt(O.failed, { why: plainError(err) }) });
    }
    ctx.draw();
  }
  function open(lineId) {
    if (!ctx.state.canWrite) return;
    ctx.set({ file: { ...EMPTY, lineId, versionId: ctx.state.versionId }, fileDone: null });
    ctx.draw();
    const d = dialog();
    if (d && !d.open) d.showModal();
    load();
  }
  function close() {
    if (ctx.ui.file?.busy) return; // it is being saved: the answer closes it
    turn += 1;
    ctx.set({ file: null });
    shut();
    ctx.draw();
    ctx.$('[data-lf="open"]')?.focus();
  }
  /** The browser shut the dialog by itself (a second Escape): the screen forgets what was chosen. A save under way goes on. */
  const closed = () => { if (ctx.ui.file && !ctx.ui.file.busy && !dialog()?.open) { turn += 1; ctx.set({ file: null }); ctx.draw(); } };
  const pick = (assetId) => { set({ assetId, name: '', fit: 'speed', start: '', end: '', duration: null, error: '', fix: '', ask: false }); ctx.draw(); };
  /** A box or a list of the form. No redraw: the control already shows what he chose. */
  const field = (name, value) => { if (['name', 'fit', 'start', 'end'].includes(name)) set({ [name]: String(value ?? '') }); };
  const measured = (seconds) => { if (Number.isFinite(seconds) && seconds > 0) { set({ duration: seconds }); ctx.draw(); } };
  /** "Start where the player is" / "End where the player is". */
  function atPlayer(which) {
    const video = ctx.$('#lf-see video');
    if (!video) return;
    const value = String(Math.round(video.currentTime * 10) / 10);
    set({ [which]: value, error: '', fix: '' });
    const box = ctx.$(`#lf-${which}`);
    if (box) box.value = value;
    ctx.draw();
  }
  const keep = () => { set({ ask: false }); ctx.draw(); focusInPlace(ctx.$('[data-lf="send"]')); };

  async function deliver(form, versionId) {
    if (routeOf(form.scene, form.file) === 'clips') return calls.clips(ctx.id, clipsBody(form, versionId));
    const detail = await calls.detail(ctx.id);
    if (detail?.version?.id !== versionId) throw stale();
    const n = ctx.state.lines.find((l) => l.lineId === form.scene.id)?.n ?? form.scene.index + 1;
    return calls.savePackage(ctx.id, packageWith(detail.version.package, form), versionId, fmt(O.noteClip, { n }));
  }
  async function send(yes = false) {
    const f = ctx.ui.file;
    if (!f || f.phase !== 'ready' || f.busy) return;
    const file = chosen();
    const form = { scene: f.scene, file, name: f.name || (file ? firstName(f.scene, file) : ''), fit: f.fit, start: f.start, end: f.end };
    const wrong = ctx.state.versionId !== f.versionId ? `${O.stale} ${O.staleFix}` : problemOf(form, f.duration);
    if (wrong) { set({ error: wrong, fix: '', ask: false }); ctx.draw(); return; }
    if (!yes && (ctx.state.approval.approved || ctx.state.approval.scheduled)) {
      set({ ask: true, error: '', fix: '' });
      ctx.draw();
      focusInPlace(ctx.$('[data-lf="cancel"]')); // never the yes: a second Enter must not send
      return;
    }
    set({ busy: true, ask: false, error: '', fix: '' });
    ctx.draw();
    let answer;
    try {
      answer = await deliver(form, f.versionId);
    } catch (err) {
      if (!ctx.alive()) return;
      const parts = errorParts(err);
      set({ busy: false, error: parts.message, fix: parts.fix });
      ctx.draw();
      return;
    }
    if (!ctx.alive()) return;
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
