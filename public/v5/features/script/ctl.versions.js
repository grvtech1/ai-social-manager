// UI3, Script screen: the controller's "Earlier versions" (ui.old, versions.model.js OLD_QUIET). Looking changes nothing. Bringing one back makes a
// new version (POST editor/restore), which takes the OK and a waiting post with it, and the server does not ask about that: so it is asked here,
// and the video is read again after his Yes. When it is no longer what the question said, nothing is sent and the question is asked anew.
// The restore goes through the Edit screen's draft: a draft with unsaved changes stops it (his work), a clean one that only fell behind a newer
// version is put on that version first (nothing of his is in it).
import { lostReply } from '../../core/write-guard.js';
import { fmt } from '../../strings/en.js';
import { OLD as O } from '../../strings/en.script-tries.js';
import { plainError } from './script.api.js';
import { selector } from './ctl.context.js';
import { backResult, oldScript, questionIsOld, rowById, shutReason } from './versions.model.js';

const SHEET = '[data-hold="oldv"]';
const PILE = '[data-old="toggle"]';

/** changed(): called when an older version is back in use. */
export function versionActions(ctx, changed = () => {}) {
  const old = () => ctx.ui.old;
  const set = (patch, more = {}) => ctx.update({ ...more, old: Object.freeze({ ...old(), ...patch }) });
  const idle = () => ctx.state !== null && old().busy === '';
  const closed = Object.freeze({ id: null, script: null, step: 'look', asked: null, error: '', toEdit: false });

  function toggle() {
    if (idle()) set({ ...closed, open: !old().open, message: '' });
  }

  const showAll = () => { if (idle()) set({ all: true }); };

  async function look(id) {
    if (!idle()) return;
    if (old().id === id) { close(); return; }
    const row = rowById(ctx.state, id);
    if (!row) return;
    set({ ...closed, id, busy: 'look', message: '' });
    try {
      const script = oldScript(await ctx.calls.version(ctx.id, id));
      ctx.focusSel = SHEET;
      set({ script, busy: '' });
    } catch (err) {
      set({ busy: '', error: fmt(O.openFailed, { n: row.no, why: plainError(err, { read: true }) }) });
    }
  }

  function close() {
    if (!idle()) return;
    ctx.focusSel = selector('data-old-look', old().id);
    set(closed);
  }

  /** The question, about the script, the OK and the post as they are on the screen now. */
  function ask() {
    if (!idle() || !old().script || !ctx.canWrite() || shutReason(ctx.state)) return;
    ctx.focusSel = '[data-hold="old"]';
    set({ step: 'warn', asked: Object.freeze({ versionId: ctx.state.versionId, approval: ctx.state.approval }), error: '', toEdit: false, message: '' });
  }

  function keep() {
    if (!idle()) return;
    ctx.focusSel = '[data-old="back"]';
    set({ step: 'look', asked: null, error: '', toEdit: false });
  }

  const stay = (error, more = {}) => set({ busy: '', error, ...more });

  /** The revision of an Edit draft that stands on the version in use, or null when it holds changes he has not saved. */
  async function draftRev() {
    const draft = await ctx.calls.draft(ctx.id);
    if (draft.dirty) return null;
    return draft.stale ? (await ctx.calls.draftReset(ctx.id, draft.rev)).rev : draft.rev;
  }

  function done(row, asked, answer) {
    ctx.focusSel = PILE;
    set({ ...closed, busy: '', message: backResult(answer, { no: row.no, asked, state: ctx.state }) }, { editMessage: '', hookMessage: '', noteMessage: '' });
    return changed();
  }

  async function fail(err, row, asked) {
    const before = ctx.state.versionId;
    const read = await ctx.reload(); // what is true now: a lost reply may have gone through, a refusal may be a job that just began
    if (!ctx.alive) return;
    if (lostReply(err) && read && ctx.state.versionId !== before) { await done(row, asked, null); return; }
    stay(err?.status === 409 && ctx.state.video?.working ? O.working : lostReply(err) ? plainError(err) : fmt(O.failed, { why: err?.message ? String(err.message).trim() : plainError(err) }));
  }

  async function confirm() {
    if (!idle() || old().step !== 'warn' || !ctx.canWrite()) return;
    const { asked, id } = old();
    set({ busy: 'back', error: '', toEdit: false });
    if (!(await ctx.reload())) { if (ctx.alive) stay(ctx.loadError); return; }
    const row = rowById(ctx.state, id);
    if (!row || id === ctx.state.versionId) { ctx.focusSel = PILE; set({ ...closed, busy: '', message: O.changedSince }); return; }
    if (questionIsOld(asked, ctx.state)) {
      stay(O.changed, { asked: Object.freeze({ versionId: ctx.state.versionId, approval: ctx.state.approval }) });
      return;
    }
    if (ctx.state.video.working) { stay(O.working); return; }
    try {
      const rev = await draftRev();
      if (rev === null) { stay(O.unsaved, { toEdit: true }); return; }
      const answer = await ctx.calls.restore(ctx.id, { rev, versionId: id });
      await ctx.reload();
      if (ctx.alive) await done(row, asked, answer);
    } catch (err) {
      if (ctx.alive) await fail(err, row, asked);
    }
  }

  return { toggle, showAll, look, close, ask, keep, confirm };
}
