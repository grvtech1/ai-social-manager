// UI3 step 9 (S4): the editor of one picture post. It holds what he is changing (the newest document, the exact text in each field, the undo history,
// the approved lock, the leave question) and hands the saving to picture.saver.js. No page here: the clock, the write, the read and the draft store
// are handed in, so it runs under node --test. onChange(kind) says what the page has to draw again:
//   'light'  the status line, the Undo and Redo buttons and the counter only (a key, a save) - never the fields, so typing is never disturbed;
//   'fields' the fields of the slide on show;   'full' the whole post (a mode change, an undo, a conflict, a question, another order).
// Two ways to change a post, one at a time: its text (open) and its slides (arranging: arrange.flow.js). Both are steps of one history and of one save queue.
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { LIMIT, docOf, draftName, editRules, fieldNamesOf, fieldsOf, isSlideName, sameDoc, samePlaces, setCaption, setField, setTags, tagsText, valueOf } from './picture.doc.model.js';
import { canRedo, canUndo, commit, redo, startHistory, undo } from './picture.history.model.js';
import { createSaver } from './picture.saver.js';
import { approveBlock, statusOf } from './picture.save.model.js';
import { fieldNotes, refusalOf } from './picture.refusal.model.js';
import { captionCounts, ownFile } from '../../../v2/features/posts/posts.api.js';
import { langOf } from '../../../v2/features/posts/posts.api.js';

/** The pictures the page can show (the same rule as the page's own strip); none while the post is drawn again. */
const pictureCount = (post) => (post?.job ? 0 : (Array.isArray(post?.slideFiles) ? post.slideFiles : []).filter((f) => [f?.jpg, f?.png].some(ownFile)).length);

/**
 * put({ doc, expectedHash, takeBackApproval }) -> { specHash, drawing }; check() -> { doc, hash }; keeper = picture.drafts.js.
 */
export function createEditor({ id, raw, put, check, timers, keeper, onChange = () => {}, onSaved = () => {} }) {
  let rules = editRules(raw);
  let rawState = String(raw?.state ?? '');
  let work = docOf(raw);
  let pictures = pictureCount(raw); // how many pictures the post shows (0 while it is drawn again: then no slide is missing, it is on its way)
  let saved = work; // the document the app holds, as far as this page knows
  let typedRaw = {}; // field name -> exactly what is in the field (the document holds it cleaned)
  let tagsError = '';
  let notice = '';
  let open = false;
  let arranging = false; // "Change the slides" is open
  let waiting = false; // it opens when the text he typed before is saved
  let waits = []; // who waits until nothing is on its way any more (saveNow)
  let unlocked = false;
  let index = 0;
  let ask = null;
  let wants = 'text'; // what an approved post is unlocked for: its text or its slides
  let leave = null; // { promise, resolve }
  let wasConflict = false;

  let history = work ? startHistory(work) : null;
  const say = (kind) => onChange(kind);

  const saver = createSaver({
    send: put,
    check,
    timers,
    approved: () => rules.locked && unlocked,
    onChange: (s) => {
      const conflicted = s.phase === 'conflict';
      const kind = conflicted !== wasConflict ? 'full' : 'light';
      wasConflict = conflicted;
      say(kind);
      endWaits();
    },
    onTake: (doc) => { if (history) { history = commit(history, doc); keeper.saveHistory(history); } },
    onSaved: (info) => { saved = info.doc; if (!saver.unsaved()) keeper.settle(info.doc); say('light'); onSaved(info); },
    onAdopt: (doc) => { work = doc; saved = doc; typedRaw = {}; tagsError = ''; history = commit(history, doc); keeper.saveHistory(history); keeper.settle(doc); say('full'); },
  });

  if (work) {
    saver.base({ hash: raw.specHash, doc: work });
    history = keeper.loadHistory(work) ?? history;
    if (rules.can && !(rules.locked)) {
      const back = keeper.restore(work);
      if (back.fields.length) {
        notice = PIC.edit.restored;
        open = true; // his text is on screen, not behind the Change the text button
        const firstSlide = back.fields.map((n) => /^slide-(\d)-/.exec(n)).find(Boolean);
        if (firstSlide) index = Number(firstSlide[1]); // the slide whose text came back
        work = back.doc;
        if (back.serverChanged) saver.conflictWith({ theirs: saved, theirsHash: raw.specHash, mine: work });
        else saver.change(work);
      }
    }
  }

  const editable = () => Boolean(work) && rules.can && (!rules.locked || unlocked);
  /** The text of a field (a draft name) in a document. */
  const textIn = (doc, name) => {
    const slide = /^slide-(\d)-(.+)$/.exec(name);
    if (slide) { const s = doc.slides[Number(slide[1])]; const f = s && fieldsOf(doc, Number(slide[1])).find((x) => x.key === slide[2]); return f && s ? valueOf(s, f) : ''; }
    return name === draftName.caption ? doc.caption : tagsText(doc);
  };
  const savedText = (name) => textIn(saved, name);
  const keep = (name, text) => { if (!isSlideName(name) || samePlaces(saved, work)) keeper.keep(name, text, savedText(name)); };

  const type = Object.freeze({
    field(i, key, text) {
      if (!editable()) return;
      const next = setField(work, i, key, text);
      typedRaw = { ...typedRaw, [draftName.slide(i, key)]: String(text ?? '') };
      keep(draftName.slide(i, key), String(text ?? ''));
      work = next;
      saver.change(work);
      say('light');
    },
    caption(text) {
      if (!editable()) return;
      typedRaw = { ...typedRaw, [draftName.caption]: String(text ?? '') };
      keep(draftName.caption, String(text ?? ''));
      work = setCaption(work, text);
      saver.change(work);
      say('light');
    },
    tags(text) {
      if (!editable()) return;
      typedRaw = { ...typedRaw, [draftName.tags]: String(text ?? '') };
      keep(draftName.tags, String(text ?? ''));
      const made = setTags(work, text);
      tagsError = made.error ?? '';
      work = made.doc;
      saver.change(work);
      say('light');
    },
  });

  /** A whole document in one step: the boxes show it, and what the browser keeps follows it. */
  function take(doc) {
    if (!samePlaces(saved, doc)) keeper.dropSlides(saved, work, doc);
    work = doc;
    typedRaw = {};
    tagsError = '';
    notice = '';
    index = Math.min(index, doc.slides.length - 1);
    keeper.saveHistory(history);
    for (const name of fieldNamesOf(doc)) keep(name, textIn(doc, name)); // a field that is the saved text again keeps no draft; one that is not keeps the undone-to text
    saver.change(doc);
  }

  function apply(doc) {
    take(doc);
    saver.blur(); // an undo or a redo is one normal save, now
    say('full');
  }

  /** Another order, a copy or a slide less (arrange.model.js): one step of the history, saved after the usual quiet. False when the post cannot be changed now. */
  function rearrange(doc) {
    if (!editable() || !arranging) return false;
    history = commit(commit(history, work), doc);
    take(doc);
    say('full');
    return true;
  }

  function endWaits(gone = false) {
    const { phase } = saver.state();
    if (!waits.length || (!gone && saver.unsaved() && phase !== 'failed' && phase !== 'conflict')) return; // still on its way
    const all = waits;
    waits = [];
    for (const answer of all) answer(!gone && !saver.unsaved());
  }

  /** Sends what waits, now. Resolves true once the app holds all of it, false when it could not be saved (the status says why) or the page is gone. */
  const saveNow = () => (saver.unsaved() ? new Promise((answer) => { waits = [...waits, answer]; saver.blur(); endWaits(); }) : Promise.resolve(true));

  /** "Change the slides": the text he typed goes out first, because the browser keeps it by slide number; then the slides open. */
  async function showSlides() {
    if (!editable() || arranging || waiting) return;
    open = false;
    if (saver.unsaved()) {
      waiting = true;
      say('full');
      const ok = await saveNow();
      waiting = false;
      if (saver.state().conflict) open = true; // the two versions stand where his text is
      if (!ok || open) { say('full'); return; } // not saved (the status says why), or he went back to the text meanwhile
    }
    arranging = editable();
    say('full');
  }

  function stepBack() {
    if (!editable()) return;
    history = commit(history, work); // what he typed and has not paused on is a step too
    if (!canUndo(history)) return;
    history = undo(history);
    apply(history.present);
  }

  function stepOn() {
    if (!editable()) return;
    history = commit(history, work);
    if (!canRedo(history)) return;
    history = redo(history);
    apply(history.present);
  }

  /** The page read the post. Unsaved text is never replaced; a post that changed while all was saved is taken in as one more step. */
  function sync(next) {
    rules = editRules(next);
    rawState = String(next?.state ?? '');
    pictures = pictureCount(next);
    if (rawState !== 'approved') unlocked = false;
    if (!editable()) arranging = false; // failed, posted, approved in another tab: they open again when he asks
    const base = docOf(next);
    if (!base) return;
    saver.base({ hash: next.specHash, doc: base });
    if (!next.job) saver.drawn();
    if (saver.unsaved()) return;
    saved = base;
    if (work && sameDoc(work, base)) return; // the same text to the app (it trims, it gives ids): what he typed stays in the box as he typed it
    work = base;
    typedRaw = {};
    history = commit(history ?? startHistory(base), base);
    keeper.saveHistory(history);
    say('full');
  }

  const slideAt = (i) => Math.max(0, Math.min(i, (work?.slides.length ?? 1) - 1));

  function view() {
    const live = editable() && open;
    const fields = live ? fieldsOf(work, index).map((f) => {
      const name = draftName.slide(index, f.key);
      const value = typedRaw[name] ?? f.value;
      return Object.freeze({ ...f, name, value, lang: langOf(value) });
    }) : [];
    const text = work ? (typedRaw[draftName.caption] ?? work.caption) : '';
    const tags = work ? (typedRaw[draftName.tags] ?? tagsText(work)) : '';
    const conflict = saver.state().conflict;
    const total = work?.slides.length ?? 0;
    const asked = saver.state();
    const notes = { ...fieldNotes(work, asked.refused ? refusalOf(asked.error, work) : null), ...(tagsError ? { [draftName.tags]: { text: fmt(PIC.edit.tagsBad, { why: tagsError }), bad: true } } : {}) };
    return Object.freeze({
      can: rules.can, locked: rules.locked && !unlocked, why: rules.why, open: live, arranging: editable() && arranging, waiting, ask, wants, notice,
      slide: Object.freeze({ index, total, walk: total > pictures, missing: pictures > 0 && total > pictures ? Object.freeze({ from: pictures + 1, to: total }) : null, fields: Object.freeze(fields) }),
      caption: Object.freeze({ text, tags, tagsError, counts: captionCounts({ caption: work?.caption ?? '', hashtags: work?.hashtags ?? [] }), limit: LIMIT }),
      notes: Object.freeze(notes),
      canUndo: Boolean(history) && editable() && canUndo(history), canRedo: Boolean(history) && editable() && canRedo(history),
      conflict: conflict ? Object.freeze({ changes: conflict.changes }) : null,
    });
  }

  function askLeave() {
    if (leave) return leave.promise;
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    leave = { promise, resolve };
    ask = 'leave';
    say('full');
    return promise;
  }

  function answerLeave(yes) {
    const q = leave;
    leave = null;
    if (ask === 'leave') ask = null;
    if (yes === true && work) { saver.stop(); keeper.settle(work); } // he chose to lose it: nothing is sent and nothing is kept
    q?.resolve(yes === true);
    say('full');
  }

  return Object.freeze({
    view, type, sync, undo: stepBack, redo: stepOn,
    state: saver.state, status: () => { const s = saver.state(); return statusOf(s.refused ? { ...s, refusal: refusalOf(s.error, work) } : s); }, unsaved: saver.unsaved,
    approveBlock: () => {
      const s = saver.state();
      const block = approveBlock(s, saver.unsaved(), s.refused ? refusalOf(s.error, work) : null);
      const counts = work ? captionCounts({ caption: work.caption, hashtags: work.hashtags }) : null;
      return block || (counts?.overInstagram ? fmt(PIC.edit.approveLong, { n: counts.withTags.toLocaleString('en-US') }) : '');
    },
    open() { if (editable() && !open) { open = true; arranging = false; say('full'); } },
    close() { if (open || arranging) { open = false; arranging = false; say('full'); saver.blur(); } }, // drawn first: the save's own signs change the bar he pressed Done in
    openSlides: showSlides, rearrange, saveNow,
    /** The version of the post his next change is made against. */
    hash: saver.hash,
    /** The document as he has it now. */
    doc: () => work,
    /** The slide the text panel is on (0-based). */
    slideOn: () => index,
    /** How many pictures the page shows right now (it keeps the last ones while the post is drawn again). */
    showing(n) { pictures = Math.max(0, Number(n) || 0); },
    show(i) { const at = slideAt(i); if (at !== index) { index = at; say('fields'); } },
    /** The slide the text panel opens on next; the page is about to be drawn, so nothing is said. */
    stand(i) { index = slideAt(i); },
    askUnlock(what = 'text') { if (rules.locked && !unlocked && !ask) { ask = 'unlock'; wants = what; say('full'); } },
    answerUnlock(yes) {
      if (ask !== 'unlock') return;
      ask = null;
      if (yes === true) { unlocked = true; if (wants === 'slides') { showSlides(); return; } open = true; }
      say('full');
    },
    askLeave, answerLeave,
    blur: saver.blur, retry: saver.retry, keepMine: saver.keepMine, useTheirs: saver.useTheirs,
    flush: () => { saver.blur(); keeper.flush(); },
    destroy() { saver.stop(); endWaits(true); if (leave) answerLeave(false); },
  });
}
