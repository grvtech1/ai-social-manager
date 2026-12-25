// App v5 Comments: what he can do with the comment on the desk. Each action asks the server at most once per press; a refusal is said in
// the server's own words and the comment comes back. Takes the controller's context (comments.ctl.js).
import { mainButton, nextAfter, replyProblem, plain } from './comments.model.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { WATCH_MS, WATCH_TRIES } from './send.flow.js';

const why = (err) => `${plain(err?.message ?? err).replace(/[.!?]+$/, '')}.`;

export function actionsFor(ctx) {
  const { api, session, clock, state, look, note, paint, leavePile, comeBack, patchRow } = ctx;
  let writes = Promise.resolve(); // one after the other, so an Undo never overtakes the change it undoes
  const serial = (fn) => { const run = writes.then(fn, fn); writes = run.catch(() => {}); return run; };
  const find = (id) => { const { parts } = look(); return parts.pile.concat(parts.later).find((i) => i.id === id) ?? null; };
  // A reply the server holds as "sending" is already stored there and takes no change: what is shown is what will be posted.
  const textOf = (item) => (item.status === 'sending' ? item.draft : session.drafts.get(item.id) ?? item.draft);
  const connected = (item) => (state.accounts?.[item.platform] ? state.accounts[item.platform].status === 'connected' : true);
  const free = (item) => Boolean(item) && !state.busy.has(item.id) && !session.flow.state(item.id);

  function setText(id, text) {
    session.drafts.set(id, text);
    session.standard.delete(id);
    session.unsure.delete(id);
  }

  async function draft(id) {
    const item = find(id);
    if (!free(item) || item.cat === 'flagged' || state.drafting.has(id)) return;
    state.drafting.add(id);
    paint();
    try {
      const run = api.draft(id);
      session.draftRuns.set(id, run.catch(() => {}));
      const made = await run;
      patchRow(id, { draft_reply: made.reply, status: 'drafted' });
      if ((session.drafts.get(id) ?? '').trim()) state.ready.set(id, made.reply); // he typed meanwhile: his words stay
      else {
        session.drafts.set(id, made.reply);
        if (made.method === 'template') session.standard.add(id);
        else if (made.needsHumanFacts) session.unsure.add(id);
      }
      ctx.say(COM.said.written);
    } catch (err) {
      note(fmt(COM.said.draftFailed, { why: why(err) }), { show: id });
    } finally {
      state.drafting.delete(id);
      session.draftRuns.delete(id);
      paint();
    }
  }

  function useReady(id) {
    const text = state.ready.get(id);
    if (text === undefined || session.flow.state(id)) return;
    state.ready.delete(id);
    session.drafts.set(id, text);
    paint();
  }

  /** `confirm`: he looked on the platform and the reply is not there. The 8 seconds run before anything is asked. */
  function send(id, { confirm = false } = {}) {
    const item = find(id);
    if (!free(item) || session.asking()) return false;
    if ((item.sendState === 'check') !== confirm) return false; // a check is answered only by its own button
    const text = textOf(item).trim();
    if (!text) { note(COM.said.writeFirst); paint(); return false; }
    if (replyProblem(text, item.replyLimit)) return false;
    if (confirm) session.uncertain.delete(id);
    session.drafts.set(id, text);
    state.id = id;
    session.flow.start(item, text, { confirm });
    paint();
    return true;
  }

  function undoSend(id) {
    const result = session.flow.undo(id);
    if (result === 'late') note(fmt(COM.said.tooLate, { name: session.flow.state(id)?.name ?? COM.viewer }));
    if (result === 'undone') state.id = id;
    paint();
  }

  /** A change that leaves the pile at once, can be undone, and puts the comment back when the server says no. */
  function setAside(item, { words, run, failed, undoable = true }) {
    const id = item.id;
    const before = item.status;
    state.busy.add(id);
    leavePile(id);
    const done = serial(run).then(() => true, (err) => {
      comeBack(id);
      note(fmt(failed, { why: why(err) }), { show: id });
      return false;
    }).finally(() => { state.busy.delete(id); paint(); });
    const undo = async () => {
      if (!(await done)) return;
      state.aside = null;
      try {
        await serial(() => api.setStatus(id, before));
        patchRow(id, { status: before });
        comeBack(id);
        state.id = id;
        note(fmt(COM.said.restored, { name: item.author }));
        ctx.read({ quiet: true });
      } catch (err) {
        note(fmt(COM.said.undoFailed, { why: why(err) }));
      }
      paint();
    };
    note(words, { undo: undoable ? undo : null });
    paint();
    return done;
  }

  function ignore(id) {
    const item = find(id);
    if (!free(item) || item.status === 'sending') return; // a reply that may be out accepts no change but the check
    session.uncertain.delete(id);
    setAside(item, { words: fmt(COM.said.ignored, { name: item.author }), run: () => api.setStatus(id, 'ignored'), failed: COM.said.ignoreFailed });
  }

  function markSent(id) {
    const item = find(id);
    if (!free(item) || item.sendState !== 'check') return;
    session.uncertain.delete(id);
    session.drafts.delete(id);
    setAside(item, { words: fmt(COM.said.marked, { name: item.author }), run: () => api.setStatus(id, 'sent'), failed: COM.said.markFailed, undoable: false });
  }

  async function copyReply(id) {
    const item = find(id);
    if (!free(item)) return;
    const text = textOf(item).trim();
    if (!text) { note(COM.said.writeFirst); paint(); return; }
    const platform = COM.platform[item.platform] ?? item.platformName;
    if (!(await ctx.copy(text))) { note(COM.said.copyFailed); paint(); return; }
    // A fetched comment stays in the pile (its platform is not connected): only a pasted one is closed by copying.
    if (item.canSend) { note(fmt(COM.said.copied, { platform })); paint(); return; }
    setAside(item, { words: fmt(COM.said.copied, { platform }), run: () => api.saveReply(id, text), failed: COM.said.copySaveFailed });
  }

  function later(id) {
    const item = find(id);
    if (!free(item)) return;
    const { shown } = look();
    const was = state.later.includes(id);
    const next = nextAfter(shown, id);
    ctx.saveLater(was ? state.later.filter((x) => x !== id) : [...state.later, id]);
    state.id = next === id ? null : next;
    if (!look().item) state.open = false;
    const undo = () => {
      ctx.saveLater(was ? [...state.later, id] : state.later.filter((x) => x !== id));
      state.id = id;
      state.aside = null;
      paint();
    };
    note(fmt(was ? COM.said.laterBack : COM.said.later, { name: item.author }), { undo });
    paint();
  }

  async function topic(id) {
    const item = find(id);
    if (!item || session.topics.has(id)) return;
    session.topics.add(id);
    paint();
    try {
      await api.topic(id);
      note(COM.said.topic, { link: '#/calendar' });
    } catch (err) {
      session.topics.delete(id);
      note(fmt(COM.said.topicFailed, { why: why(err) }));
    }
    paint();
  }

  /** The one main button. */
  /** `id`: the comment whose button was pressed; a press on a sheet that has since changed does nothing. */
  function main(id) {
    const { item } = look();
    if (!item || (id && item.id !== id) || clock.now() < state.settleUntil || session.flow.state(item.id)) return;
    const button = mainButton(item, { text: textOf(item), connected: connected(item), drafting: state.drafting.has(item.id) });
    if (!button || button.disabled) return;
    if (button.kind === 'draft') draft(item.id);
    else if (button.kind === 'send') send(item.id);
    else copyReply(item.id);
  }

  /** U: the newest reply still waiting is stopped, else the last step is undone. */
  function undo() {
    const waiting = session.flow.waiting().at(-1);
    if (waiting) { undoSend(waiting); return; }
    state.aside?.undo?.();
  }

  async function lookNow() {
    if (state.looking) return;
    Object.assign(state, { looking: true, lookNote: '' });
    paint();
    const sleep = () => new Promise((resolve) => clock.setTimeout(resolve, WATCH_MS));
    try {
      let job = await api.fetchNow();
      for (let i = 0; i < WATCH_TRIES && ctx.alive() && ['queued', 'running'].includes(job?.status); i += 1) {
        await sleep();
        try { job = await api.job(job.id); } catch { /* look again */ }
      }
      if (job?.status === 'failed' || job?.status === 'cancelled') state.lookNote = fmt(COM.empty.failed, { why: why({ message: job.last_error ?? '' }) });
      else if (job?.status === 'paused') state.lookNote = COM.empty.held;
      else if (job?.status === 'succeeded') {
        const added = Number(job.result?.added) || 0;
        const failed = Number(job.result?.failed) || 0;
        const found = added === 0 ? COM.empty.foundNone : fmt(added === 1 ? COM.empty.found.one : COM.empty.found.other, { n: added });
        state.lookNote = job.result?.skipped ? COM.empty.off : failed === 0 ? found
          : `${added ? `${found} ` : ''}${fmt(failed === 1 ? COM.empty.partial.one : COM.empty.partial.other, { n: failed })}`;
      } else state.lookNote = COM.empty.slow;
    } catch (err) {
      state.lookNote = fmt(COM.empty.failed, { why: why(err) });
    }
    state.looking = false;
    ctx.say(state.lookNote);
    await ctx.read({ quiet: true });
    paint();
  }

  /** A queued reply he does not want out: its send job is cancelled and the comment waits again. */
  async function doNotSend(id) {
    const held = look().held.find((h) => h.id === id);
    if (!held?.jobId || held.running || state.busy.has(id)) return;
    state.busy.add(id);
    paint();
    try {
      await api.cancelJob(held.jobId);
      comeBack(id);
      note(fmt(COM.said.stopped, { name: held.name }));
    } catch (err) {
      note(fmt(COM.said.stopFailed, { why: why(err) }));
    }
    state.busy.delete(id);
    await ctx.read({ quiet: true });
  }

  /** What left the pile and can still be brought back: ignored ones, and pasted ones he copied a reply for. */
  async function loadAside() {
    try {
      const [ignored, approved] = await Promise.all([api.listStatus('ignored'), api.listStatus('approved')]);
      const copied = approved.filter((r) => r.source !== 'api' || !r.remote_comment_id);
      state.ignored = [...ignored, ...copied];
    } catch (err) {
      state.ignored = null;
      state.asideOpen = false;
      note(fmt(COM.aside.failed, { why: why(err) }));
    }
    paint();
  }
  async function toggleAside() {
    state.asideOpen = !state.asideOpen;
    paint();
    if (state.asideOpen) await loadAside();
  }
  async function putBack(id) {
    const row = state.ignored?.find((r) => r.id === id);
    if (!row || state.busy.has(id)) return;
    state.busy.add(id);
    try {
      await serial(() => api.setStatus(id, row.status === 'approved' || row.draft_reply ? 'drafted' : 'new'));
      state.ignored = state.ignored.filter((r) => r.id !== id);
      comeBack(id);
      note(fmt(COM.said.restored, { name: String(row.author ?? '').trim() || COM.viewer }));
    } catch (err) {
      note(fmt(COM.said.undoFailed, { why: why(err) }));
    }
    state.busy.delete(id);
    await ctx.read({ quiet: true });
  }

  return { doNotSend, loadAside, toggleAside, putBack, setText, textOf, connected, draft, useReady, send, undoSend, ignore, markSent, copyReply, later, topic, main, undo, lookNow };
}
