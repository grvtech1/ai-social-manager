// UI3 step 9 (S4): the autosave of a picture post's text. Not pure (it waits and sends), but it knows no page: the clock, the write and the read of the
// post are handed in, so it runs under node --test.
//  - about SAVE_WAIT_MS after the last change, or when he leaves the field, the newest document is sent; one request is on its way at a time;
//  - what he types while one is on its way waits for it, then goes out with the version the answer gave: the newest text always wins;
//  - a refusal keeps his text and shows the reason (nothing goes again by itself; new typing or Try again sends);
//  - a lost reply is never sent blind again: the app is asked what it holds first;
//  - a 409 because the post changed keeps his text, shows what the app holds, and waits for his choice.
// After every run the app holds his newest text, or `unsaved()` is true and the state says why.
import { lostReply } from '../../core/write-guard.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { PIC } from '../../strings/en.pictures.js';
import { changesBetween, sameDoc } from './picture.doc.model.js';

export const SAVE_WAIT_MS = 1200;
const SEEN = /changed since you opened/i;

/**
 * send({ doc, expectedHash, takeBackApproval }) -> { specHash, drawing }; check() -> { doc, hash } (the app's own reading; throws when it cannot be read);
 * timers = { set, clear }; approved() = he agreed to take approval back (read when a save goes out).
 */
export function createSaver({ send, check, timers, approved = () => false, wait = SAVE_WAIT_MS, onChange = () => {}, onTake = () => {}, onSaved = () => {}, onAdopt = () => {} }) {
  let hash = null; // the version the next save is made against
  let acked = null; // the document the app holds, as far as this page knows
  let pending = null; // the newest document that is not on its way yet
  let inflight = null;
  let phase = 'idle';
  let error = '';
  let unknown = false;
  let refused = false; // the app answered that this text cannot be taken (422): the words say which line
  let attempted = null; // the document of a request whose reply was lost
  let checking = false;
  let conflict = null;
  let timer = null;
  let due = false;
  let dead = false;

  const snapshot = () => Object.freeze({ phase, error, unknown, refused: refused && phase === 'failed', conflict, inflight: inflight !== null });
  const emit = () => onChange(snapshot());
  const set = (next) => { phase = next; emit(); };
  const disarm = () => { if (timer !== null) { timers.clear(timer); timer = null; } };
  const arm = () => { if (dead) return; disarm(); timer = timers.set(() => { timer = null; due = true; run(); }, wait); };
  const newest = (sent) => pending ?? sent;
  const conflictOf = (theirs, theirsHash, mine) => Object.freeze({ theirs, theirsHash, mine, changes: Object.freeze(changesBetween(theirs, mine)) });

  /** The app's own reading, or null when it cannot be read. */
  const look = async () => { try { return await check(); } catch { return null; } };

  // The failed request stays `inflight` until the app has been asked, so what he types meanwhile is kept as newer than it and never dropped.
  async function afterFailure(err, sent) {
    pending = newest(sent);
    if (lostReply(err)) { unknown = true; attempted = sent; await reconcile(sent); return; }
    if (err?.status === 409) {
      const server = await look();
      inflight = null;
      if (server && server.hash !== hash && SEEN.test(String(err.message ?? ''))) {
        conflict = conflictOf(server.doc, server.hash, pending);
        error = '';
        set('conflict');
        return;
      }
    }
    inflight = null;
    error = whyText(err);
    refused = err?.status === 422;
    set('failed');
  }

  /** After a lost reply: ask the app. His text there: saved, nothing is sent again. Not there: Not saved. The app changed meanwhile: a conflict. Cannot ask: say so. */
  async function reconcile(sent) {
    checking = true;
    set('checking');
    const server = await look();
    checking = false;
    inflight = null;
    if (!server) { error = PIC.edit.status.failedUnknown; refused = false; set('failed'); return; }
    unknown = false;
    attempted = null;
    if (sameDoc(server.doc, sent)) {
      hash = server.hash;
      acked = server.doc;
      if (pending && sameDoc(pending, sent)) pending = null;
      error = '';
      set(pending ? 'waiting' : 'saved');
      onSaved({ doc: sent, hash, drawing: false });
      if (pending && due) run();
      return;
    }
    if (server.hash !== hash) {
      conflict = conflictOf(server.doc, server.hash, pending ?? sent);
      error = '';
      set('conflict');
      return;
    }
    error = PIC.edit.status.notSent;
    refused = false;
    set('failed');
  }

  async function run() {
    if (dead || inflight || checking || conflict || !pending) return;
    if (unknown) { await reconcile(attempted); if (inflight || checking || conflict || !pending || phase === 'failed') return; }
    const doc = pending;
    pending = null;
    due = false;
    disarm();
    onTake(doc);
    inflight = { doc };
    error = '';
    set('saving');
    let res;
    try {
      res = await send({ doc, expectedHash: hash, takeBackApproval: approved() === true });
    } catch (err) {
      await afterFailure(err ?? new Error(''), doc);
      return;
    }
    inflight = null;
    hash = res?.specHash ?? hash;
    acked = doc;
    set(pending ? 'waiting' : res?.drawing ? 'drawing' : 'saved');
    onSaved({ doc, hash, drawing: Boolean(res?.drawing) });
    if (pending && due) run();
  }

  /** The newest document he has now (every key). A document equal to the one the app holds is nothing to save. */
  function change(doc) {
    if (conflict) { pending = doc; conflict = conflictOf(conflict.theirs, conflict.theirsHash, doc); emit(); return; }
    const held = inflight ? inflight.doc : acked;
    pending = checking ? doc : inflight ? (sameDoc(doc, held) ? null : doc) : (sameDoc(doc, acked) ? null : doc);
    if (pending === null) {
      disarm();
      if (!inflight && ['waiting', 'failed'].includes(phase)) { unknown = false; error = ''; set('idle'); }
      return;
    }
    if (!inflight && !checking) { error = ''; set('waiting'); }
    arm();
  }

  function blur() {
    if (!pending || conflict) return;
    due = true;
    disarm();
    run();
  }

  function retry() {
    if (!pending || conflict) return;
    due = true;
    run();
  }

  function keepMine() {
    if (!conflict) return;
    hash = conflict.theirsHash;
    acked = conflict.theirs;
    pending = conflict.mine;
    conflict = null;
    due = true;
    run();
  }

  function useTheirs() {
    if (!conflict) return;
    const { theirs, theirsHash } = conflict;
    hash = theirsHash;
    acked = theirs;
    pending = null;
    conflict = null;
    error = '';
    disarm();
    set('idle');
    onAdopt(theirs, theirsHash);
  }

  /** The page read the post: its version and document, unless he has text that is not saved (his save is made against the version he saw). */
  function base({ hash: h, doc }) {
    if (inflight || pending || conflict || checking) return;
    hash = h;
    acked = doc;
  }

  /** Text he typed before a reload is back, and the app's text moved on meanwhile: the same choice as after a 409, made without sending anything. */
  function conflictWith({ theirs, theirsHash, mine }) {
    hash = theirsHash;
    acked = theirs;
    pending = mine;
    conflict = conflictOf(theirs, theirsHash, mine);
    disarm();
    set('conflict');
  }

  /** The pictures are drawn: "Drawing" is over. */
  function drawn() { if (phase === 'drawing') set('saved'); }

  /** The page is gone: nothing more is waited for or sent. */
  function stop() { dead = true; disarm(); }

  const unsaved = () => pending !== null || inflight !== null || conflict !== null || checking || phase === 'failed';

  return Object.freeze({ state: snapshot, change, blur, retry, keepMine, useTheirs, conflictWith, base, drawn, unsaved, stop, hash: () => hash });
}
