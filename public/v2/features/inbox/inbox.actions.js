// R4-V2 P6-B2: what Enter, X, L and U do in the Inbox. Optimistic: the comment leaves the queue at once (44 -> 43) and a toast offers Undo.
//  - SEND is public and cannot be called back, so it waits UNDO_MS before it reaches the server (approve, then send). U, or the toast's Undo,
//    inside that time cancels it with no request at all. Leaving the page sends what is still waiting (flush); closing the tab cancels it,
//    and the comment is simply still in the queue next time.
//  - DROP (the server hears "ignored") and COPY (an imported comment: copy the reply, approve it) can be reversed, so they go out at once
//    and Undo sends the old status back.
//  - LATER only moves the comment to the back of the queue; nothing is sent.
// Every request goes through ONE chain, so a drop and its undo reach the server in the order they were pressed. Only the newest action toast
// lives (pp-toast-region), so a drop or copy loses its Undo when the next action starts; a pending send keeps its place in the stack and its
// toast comes back when the newer one is undone. Pure of the page: the queue, server, toast, clock and screen-reader voice come in as deps.
import { STRINGS } from '../../strings/en.js';
import { current, take, untake, defer, patchItem } from '../../ui/pp-triage.js';
import { planOf, commentLang } from './inbox.model.js';

const T = STRINGS.inbox;
export const UNDO_MS = 8000; // the same time a plain toast stays (pp-toast-region TOAST_MS)

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const why = (err) => String(err?.message ?? err ?? '').trim();

/**
 * deps: getQueue() / setQueue(next) (the page's immutable queue), api { draft(id) -> { reply }, approve(id, text), send(id), setStatus(id, status) },
 * toast(message, { announce, undo: { label, onUndo } }) -> { dismiss }, say(kind, text), copy(text) -> Promise<boolean>,
 * setTimer(fn, ms) -> id, clearTimer(id), onChange() (repaint, badge), alive() (false once the page is closed).
 * Returns { keep({ text? }), drop(), later(), undo(), flush(), pending() }; the key handler calls these.
 */
export function createInboxActions(d) {
  let stack = []; // things U can undo, oldest first
  let chain = Promise.resolve();
  const drafting = new Set();

  const serial = (fn) => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };
  const changed = () => d.onChange();
  const remove = (entry) => { stack = stack.filter((e) => e !== entry); };
  const names = (item) => ({ name: item.author, platform: item.platformName });

  function toastFor(entry, message, said) {
    entry.handle = d.toast(message, { announce: said, undo: { label: T.action.undo, onUndo: () => undoEntry(entry) } });
  }

  function restore(entry, fields, message) {
    if (d.alive()) {
      const back = untake(d.getQueue(), entry.record);
      d.setQueue(Object.keys(fields).length ? patchItem(back, entry.item.id, fields) : back);
      changed();
    }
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
      d.say('assertive', fmt(T.said.draftFailed, { reason: why(err) }));
    } finally {
      drafting.delete(item.id);
    }
  }

  function showSend(entry) {
    toastFor(entry, fmt(T.said.sending, names(entry.item)), fmt(T.said.sendingSaid, names(entry.item)));
  }

  function queueSend(item, reply) {
    const taken = take(d.getQueue(), item.id);
    if (!taken) return;
    d.setQueue(taken.queue);
    const entry = { kind: 'send', item, reply, record: taken.record, state: 'pending', timer: null, handle: null };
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
    let approved = false;
    try {
      await serial(async () => {
        await d.api.approve(entry.item.id, entry.reply);
        approved = true;
        await d.api.send(entry.item.id);
      });
      d.say('polite', fmt(T.said.sent, names(entry.item)));
    } catch (err) {
      restore(entry, approved ? { draft: entry.reply, status: 'approved' } : {}, fmt(T.said.sendFailed, { name: entry.item.author, reason: why(err) }));
    }
  }

  async function copyOut(item, reply) {
    if (!(await d.copy(reply))) { d.say('assertive', T.said.copyFailed); return; }
    reversible(item, reply, 'copy');
  }

  /** Drop and copy: the comment leaves now, the server hears it now (not waited for: the next key must not stall), Undo sends the old status back. */
  function reversible(item, reply, kind) {
    const taken = take(d.getQueue(), item.id);
    if (!taken) return;
    d.setQueue(taken.queue);
    const entry = { kind, item, record: taken.record, prev: item.status, state: 'done', handle: null };
    stack = [...stack.filter((e) => e.kind === 'send'), entry];
    const copied = kind === 'copy';
    toastFor(entry, copied ? fmt(T.said.copied, names(item)) : T.said.dropped, copied ? T.said.copiedSaid : T.said.droppedSaid);
    changed();
    serial(() => (copied ? d.api.approve(item.id, reply) : d.api.setStatus(item.id, 'ignored'))).catch((err) => {
      if (!stack.includes(entry)) return; // already undone: nothing to put back
      remove(entry);
      entry.handle?.dismiss();
      restore(entry, {}, fmt(T.said.dropFailed, { reason: why(err) }));
    });
  }

  async function keep({ text } = {}) {
    const item = current(d.getQueue());
    if (!item) return;
    const editing = text !== undefined; // the reply box is open: its text is the reply, even when there was no draft
    const plan = editing && item.cat !== 'flagged' ? (item.canSend ? 'send' : 'copy') : planOf(item);
    if (plan === 'draft') return writeDraft(item);
    if (plan === 'drop') return drop();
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
      if (older?.kind === 'send') showSend(older); // the visible Undo is always the newest thing U would undo
      return;
    }
    serial(() => d.api.setStatus(entry.item.id, entry.prev)).catch((err) => {
      const again = take(d.getQueue(), entry.item.id); // the server still has it dropped: do not pretend otherwise
      if (again) d.setQueue(again.queue);
      changed();
      d.say('assertive', fmt(T.said.undoFailed, { reason: why(err) }));
    });
  }

  function undo() {
    const top = stack.at(-1);
    if (!top) { d.say('polite', T.said.nothingToUndo); return; }
    undoEntry(top);
  }

  const sends = () => stack.filter((e) => e.kind === 'send' && e.state === 'pending');

  return Object.freeze({ keep, drop, later, undo, flush: () => Promise.all(sends().map(commit)), pending: () => sends().length });
}
