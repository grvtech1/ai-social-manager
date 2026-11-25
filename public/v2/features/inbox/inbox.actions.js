// R4-V2 P6-B2: what Enter, X, L and U do in the Inbox. Optimistic: the comment leaves the queue at once (44 -> 43) and a toast offers Undo.
//  - SEND is public and cannot be called back, so it waits UNDO_MS before it reaches the server (approve, then send). U, or the toast's Undo,
//    inside that time cancels it with no request at all. Leaving the page sends what is still waiting (flush); closing the tab cancels it,
//    and the comment is simply still in the queue next time.
//  - DROP (the server hears "ignored") and COPY (an imported comment: copy the reply, approve it) can be reversed, so they go out at once
//    and Undo sends the old status back.
//  - LATER only moves the comment to the back of the queue; nothing is sent.
// Every request goes through ONE chain, so a drop and its undo reach the server in the order they were pressed. Only the newest action toast
// lives (pp-toast-region), so a drop or copy loses its Undo when the next action starts; a pending send keeps its place in the stack and its
// toast comes back when the newer one is undone; the page also lists every pending send with its own Undo (pendingList, undoSend), so no send loses
// its Undo while it waits. POST /send only QUEUES a job: after it the job is watched (WATCH_TRIES looks, WATCH_MS apart) and a job that fails puts
// the comment back with the server's reason. Pure of the page: the queue, server, toast, clock and screen-reader voice come in as deps.
import { STRINGS } from '../../strings/en.js';
import { current, take, untake, defer, patchItem } from '../../ui/pp-triage.js';
import { planOf, commentLang } from './inbox.model.js';
import { failText } from '../../core/request.js';

const T = STRINGS.inbox;
export const UNDO_MS = 8000; // the same time a plain toast stays (pp-toast-region TOAST_MS)
export const WATCH_TRIES = 10; // looks at the send job: 10 x 3 s = 30 s, then it is left to the server
const WATCH_MS = 3000;

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const why = (err) => String(err?.message ?? err ?? '').trim();

/**
 * deps: getQueue() / setQueue(next) (the page's immutable queue), api { draft(id) -> { reply }, approve(id, text), send(id), setStatus(id, status) },
 * and api.job(id) -> { status, last_error }, toast(message, { announce, undo: { label, onUndo } }) -> { dismiss }, say(kind, text) (the page speaks it AND writes it),
 * copy(text) -> Promise<boolean>, setTimer(fn, ms) -> id, clearTimer(id), wait(ms) -> Promise, onChange() (repaint, badge), alive() (false once the page is closed).
 * Returns { keep({ text? }), drop(), later(), undo(), undoSend(id), flush(), pending(), pendingList() }; the key handler and the page call these.
 */
export function createInboxActions(d) {
  let stack = []; // things U can undo, oldest first
  let chain = Promise.resolve();
  const drafting = new Set();

  const serial = (fn) => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };
  const changed = () => { if (d.alive()) d.onChange(); }; // a page that is gone is not repainted
  const remove = (entry) => { stack = stack.filter((e) => e !== entry); };
  const names = (item) => ({ name: item.author, platform: item.platformName });

  function toastFor(entry, message, said) {
    entry.handle = d.toast(message, { announce: said, undo: { label: T.action.undo, onUndo: () => undoEntry(entry) } });
  }

  // The comment goes back in the queue and the reason is said, also when the page was left (the next visit loads it again from the server).
  function restore(entry, fields, message) {
    const back = untake(d.getQueue(), entry.record);
    d.setQueue(Object.keys(fields).length ? patchItem(back, entry.item.id, fields) : back);
    changed();
    d.say('assertive', message);
  }

  // ---------- keep: write a draft / send / copy / drop, whichever the card's one primary button says ----------
  async function writeDraft(item) {
    if (drafting.has(item.id)) return;
    drafting.add(item.id);
    try {
      const { reply } = await d.api.draft(item.id);
      if (!d.alive()) return;
      d.setQueue(patchItem(d.getQueue(), item.id, { draft: reply, draftLang: commentLang(reply), status: 'drafted' }));
      changed();
      d.say('polite', T.said.drafted);
    } catch (err) {
      d.say('assertive', failText(err, fmt(T.said.draftFailed, { reason: why(err) })));
    } finally {
      drafting.delete(item.id);
    }
  }

  function showSend(entry) {
    toastFor(entry, fmt(T.said.sending, names(entry.item)), fmt(T.said.sendingSaid, names(entry.item)));
  }

  // `confirm`: he checked the platform and the reply is not there, so the server may start another try (confirmNotPosted). Only sendAgain sets it.
  // The confirm carries the id of the try the card is about (item.lastSendJobId, from the list or from a refusal), so a page that is out of date cannot
  // confirm a newer try; with no id (no send job exists, or an older server) it is a plain true.
  function queueSend(item, reply, { confirm = false } = {}) {
    const taken = take(d.getQueue(), item.id);
    if (!taken) return;
    d.setQueue(taken.queue);
    const entry = { kind: 'send', item, reply, confirm, record: taken.record, state: 'pending', timer: null, handle: null };
    entry.timer = d.setTimer(() => commit(entry), UNDO_MS);
    stack = [...stack.filter((e) => e.kind === 'send'), entry];
    showSend(entry);
    changed();
  }

  async function commit(entry) {
    if (entry.state !== 'pending') return;
    entry.state = 'sent';
    d.clearTimer(entry.timer);
    remove(entry);
    entry.handle?.dismiss(); // there is nothing left to undo
    changed(); // its "Undo" row goes away
    let approved = false;
    let job = null;
    try {
      await serial(async () => {
        // A reply the server holds as "sending" (the app was interrupted) is already approved and accepts no change: the confirmed send itself puts it back.
        if (entry.item.status !== 'sending') await d.api.approve(entry.item.id, entry.reply);
        approved = true;
        job = await d.api.send(entry.item.id, entry.confirm ? { confirmNotPosted: entry.item.lastSendJobId ?? true } : undefined);
      });
      d.say('polite', fmt(T.said.sent, names(entry.item)));
      watchJob(entry, job);
    } catch (err) {
      if (err?.status === 409) { refused(entry, err); return; }
      restore(entry, approved ? { draft: entry.reply, status: 'approved' } : {}, failText(err, fmt(T.said.sendFailed, { name: entry.item.author, reason: why(err) })));
    }
  }

  // The server said 409 to a send: either the reply is already marked sent, or the last try may already be on the platform and he must check it first
  // (the server's own sentence goes on the card, word for word; nothing is sent again until he chooses). The refusal names the newest try (details.lastJobId):
  // the card keeps it, so the next confirm is about that try. A reply the server still holds as "sending" stays "sending" here (a refused send changed nothing).
  function refused(entry, err) {
    if (/already sent/i.test(why(err))) { d.say('polite', fmt(T.said.alreadySent, names(entry.item))); return; } // the comment stays out
    const status = entry.item.status === 'sending' ? 'sending' : 'approved';
    restore(entry, { draft: entry.reply, status, sendState: 'check', checkText: why(err), lastSendJobId: err?.details?.lastJobId ?? null }, fmt(T.said.checkFirst, names(entry.item)));
  }

  const sentence = (text) => { const t = why(text); return t ? `${t.replace(/[.!?]+$/, '')}.` : ''; };

  // The server only queued the send. A failed job says what the failure means (result.delivery, newer servers): "not_delivered" = nothing was posted, so he may
  // send again; "ambiguous" = it may be on the platform, so he checks first. With no such record (an older server, which also answers a second send with the OLD
  // failed job and starts nothing) the comment is back with the old rule: it cannot be sent again here, so the primary is Copy reply.
  function notSent(entry, job) {
    const fields = { draft: entry.reply, status: 'approved' };
    const delivery = job?.result?.delivery;
    if (delivery === 'not_delivered') return restore(entry, { ...fields, sendState: 'again', checkText: null }, fmt(T.said.sendAgain, { ...names(entry.item), reason: sentence(job.last_error) }).replace(/\s{2,}/g, ' '));
    if (delivery === 'ambiguous') return restore(entry, { ...fields, sendState: 'check', checkText: null, lastSendJobId: job.id ?? null }, fmt(T.said.checkFirst, names(entry.item)));
    return restore(entry, { ...fields, canSend: false, notSent: true }, fmt(T.said.notSent, { ...names(entry.item), reason: sentence(job?.last_error) }).replace(/\s{2,}/g, ' '));
  }

  async function watchJob(entry, job) {
    if (!job) return;
    if (job.status === 'failed' || job.status === 'cancelled') { notSent(entry, job); return; }
    for (let i = 0; i < WATCH_TRIES; i += 1) {
      await d.wait(WATCH_MS);
      let state = null;
      try { state = await d.api.job(job.id); } catch { continue; } // not knowing is not a failure: look again
      if (state?.status === 'succeeded') return;
      if (state?.status === 'failed' || state?.status === 'cancelled') { notSent(entry, state); return; }
      if (state?.status === 'paused') { d.say('polite', fmt(T.said.waiting, names(entry.item))); return; } // it goes out when he releases it
    }
  }

  async function copyOut(item, reply) {
    if (!(await d.copy(reply))) { d.say('assertive', T.said.copyFailed); return; }
    reversible(item, reply, 'copy');
  }

  // What each reversible action tells him, tells the server, and says when the server refuses.
  const REVERSIBLE = {
    drop: { words: () => [T.said.dropped, T.said.droppedSaid], run: (item) => d.api.setStatus(item.id, 'ignored'), failed: T.said.dropFailed },
    copy: { words: (item) => [fmt(T.said.copied, names(item)), T.said.copiedSaid], run: (item, reply) => d.api.approve(item.id, reply), failed: T.said.dropFailed },
    sent: { words: () => [T.said.markedSent, T.said.markedSentSaid], run: (item) => d.api.setStatus(item.id, 'sent'), failed: T.said.markFailed }, // "it is there": he found his reply on the platform
  };

  /** Drop, copy and mark as sent: the comment leaves now, the server hears it now (not waited for: the next key must not stall), Undo sends the old status back. */
  function reversible(item, reply, kind) {
    const taken = take(d.getQueue(), item.id);
    if (!taken) return;
    d.setQueue(taken.queue);
    const entry = { kind, item, record: taken.record, prev: item.status, state: 'done', handle: null };
    stack = [...stack.filter((e) => e.kind === 'send'), entry];
    const how = REVERSIBLE[kind];
    toastFor(entry, ...how.words(item));
    changed();
    serial(() => how.run(item, reply)).catch((err) => {
      if (!stack.includes(entry)) return; // already undone: nothing to put back
      remove(entry);
      entry.handle?.dismiss();
      restore(entry, {}, failText(err, fmt(how.failed, { reason: why(err) })));
    });
  }

  // The two choices of the check state. Each acts only on the comment in focus that is waiting for a choice and only on the id of the button that was
  // pressed, so a double click (the first press already moved the next card in) or a stale button changes nothing, and nothing is ever confirmed by Enter.
  const waitingToCheck = (id) => { const item = current(d.getQueue()); return item?.id === id && item.sendState === 'check' ? item : null; };

  /**
   * "I checked: it is not there, send again": the same Undo window as every send, then the server is told { confirmNotPosted: <the try he checked> }.
   * `text` is given when a reply box is open: what is in it is the reply, never silently the old draft. A reply the server holds as "sending" accepts no change,
   * so an edited text is refused there (the page does not open the box on a check card; this keeps the rule even if it ever does).
   */
  function sendAgain(id, { text } = {}) {
    const item = waitingToCheck(id);
    if (!item) return;
    const edited = text !== undefined;
    const reply = String(edited ? text : item.draft).trim();
    if (!reply) { d.say('assertive', T.said.writeFirst); return; }
    if (edited && item.status === 'sending' && reply !== item.draft.trim()) { d.say('assertive', fmt(T.said.checkNoEdit, names(item))); return; }
    queueSend(item, reply, { confirm: true });
  }

  /** "It is there: mark as sent": records it (status sent). Undo puts the status back. */
  function markSent(id) {
    const item = waitingToCheck(id);
    if (item) reversible(item, '', 'sent');
  }

  async function keep({ text } = {}) {
    const item = current(d.getQueue());
    if (!item) return;
    const editing = text !== undefined; // the reply box is open: its text is the reply, even when there was no draft
    const plan = editing && item.cat !== 'flagged' ? (item.canSend ? 'send' : 'copy') : planOf(item);
    if (plan === 'draft') return writeDraft(item);
    if (plan === 'drop') return drop();
    if (plan === 'check') { d.say('polite', fmt(T.said.checkReminder, names(item))); return; } // never a blind send: he opens the comment and chooses
    const reply = String(editing ? text : item.draft).trim();
    if (!reply) { d.say('assertive', T.said.writeFirst); return; }
    if (plan === 'send') return queueSend(item, reply);
    return copyOut(item, reply);
  }

  function drop() {
    const item = current(d.getQueue());
    if (item) reversible(item, '', 'drop');
  }

  function later() {
    const item = current(d.getQueue());
    if (!item) return;
    d.setQueue(defer(d.getQueue(), item.id));
    changed();
    d.say('polite', T.said.later);
  }

  // ---------- undo ----------
  function undoEntry(entry) {
    if (!stack.includes(entry)) return; // too late, or already undone
    const wasNewest = stack.at(-1) === entry;
    remove(entry);
    entry.handle?.dismiss();
    if (entry.kind === 'send') {
      entry.state = 'cancelled';
      d.clearTimer(entry.timer);
    }
    d.setQueue(untake(d.getQueue(), entry.record));
    changed();
    d.say('polite', T.said.undone);
    if (entry.kind === 'send') {
      const older = stack.at(-1);
      if (wasNewest && older?.kind === 'send') showSend(older); // the toast is always the newest thing U would undo
      return;
    }
    serial(() => d.api.setStatus(entry.item.id, entry.prev)).catch((err) => {
      const again = take(d.getQueue(), entry.item.id); // the server still has it dropped: do not pretend otherwise
      if (again) d.setQueue(again.queue);
      changed();
      d.say('assertive', failText(err, fmt(T.said.undoFailed, { reason: why(err) })));
    });
  }

  function undo() {
    const top = stack.at(-1);
    if (!top) { d.say('polite', T.said.nothingToUndo); return; }
    undoEntry(top);
  }

  const sends = () => stack.filter((e) => e.kind === 'send' && e.state === 'pending');

  const pendingList = () => sends().map((e) => ({ id: e.item.id, ...names(e.item) }));
  const undoSend = (id) => { const entry = sends().find((e) => e.item.id === id); if (entry) undoEntry(entry); };

  return Object.freeze({ keep, drop, later, undo, undoSend, sendAgain, markSent, flush: () => Promise.all(sends().map(commit)), pending: () => sends().length, pendingList });
}
