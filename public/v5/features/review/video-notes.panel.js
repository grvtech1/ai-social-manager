// Notes on the finished video, each with its second: the button beside the video, the box he types in, the list, the brief.
// One of these lives for a visit to Check (review.route.js) and is mounted again on every drawing of the page, so what he is
// typing, which box is open and where the cursor stood outlive a redraw; his words are also kept in the browser until saved.
import { browserStorage } from '../../core/drafts.js';
import { createWriteGuard } from '../../core/write-guard.js';
import { fmt } from '../../strings/en.js';
import { NOTES as N } from '../../strings/en.video-notes.js';
import { videoNotesApi } from './video-notes.api.js';
import { noteDrafts } from './video-notes.draft.js';
import { MAX_NOTE, notesModel, secondAt, stamp, textProblem } from './video-notes.model.js';
import { addView, briefView, footView, formView, frameView, listView, loadFailedView, olderView, restView } from './video-notes.view.js';

const MAX_SENT = 5; // the server's own limit (src/web/api-video-notes.js)
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `press-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function createVideoNotes({ view, id, api, storage = browserStorage() }) {
  const server = videoNotesApi(api, id);
  const drafts = noteDrafts(id, storage);
  const answerOnce = createWriteGuard(); // a double press on "Fixed" must not mark the note that moves up under it
  let open = null; // the typing box: { noteId: null } for a new note, or { noteId, saved, second } for a change
  let caret = null; // [start, end] when the typing box had the keyboard as the page was drawn again
  let saving = false;
  let turn = 0; // only the newest request draws: an older answer never replaces a newer list
  let page = null; // the drawing on screen: its places, its video, its list
  let known = null; // the last list the server gave: shown at once on a redraw, so nothing jumps while it is read again

  const video = () => view.querySelector('.review-video');
  const part = (name) => page.box.querySelector(`[data-vn-${name}]`);
  const press = (name, noteId) => page.box.querySelector(`[data-vn-${name}="${CSS.escape(noteId)}"]`);
  const field = () => page.box.querySelector('[data-vn-text]');
  const stale = () => Boolean(page.current) && page.current !== page.shown.renderId;
  const player = () => {
    const found = video();
    return found && !found.hidden && page.shown.length ? found : null;
  };

  const addButton = () => (page.add ?? page.box).querySelector('[data-vn-new]');

  /** The paper shows only when it holds something; without it, it takes no row of the column. */
  function reveal() {
    const on = Boolean(open || page.touched || page.notes?.length || part('rest').firstElementChild);
    part('box').hidden = !on;
    page.box.classList.toggle('vn-quiet', !on);
  }

  /** undo = the note he has just marked as fixed: "Undo" stands beside those words, and goes with them. */
  function say(words, undo = null) {
    page.touched = true;
    page.undo = undo;
    reveal();
    part('say').textContent = '';
    part('say').textContent = words;
    part('undo').hidden = !undo;
  }

  function paintAdd() {
    const kept = open ? null : drafts.readNew();
    const label = kept?.text.trim() ? fmt(N.resume, { at: stamp(kept.second) }) : N.add;
    if (!page.add) part('rest').innerHTML = kept?.text.trim() ? String(restView(label)) : '';
    if (!page.add || !page.shown.length) return;
    const button = addButton();
    if (!button) page.add.innerHTML = String(addView(label));
    else if (button.textContent !== label) button.textContent = label;
  }

  function paintLists() {
    if (!page.notes) return;
    const model = notesModel(page.notes, page.shown.renderId);
    const unsaved = new Set(page.notes.filter((n) => drafts.readEdit(n.id, n.text) !== null).map((n) => n.id));
    part('list').innerHTML = String(listView(model.here, { asking: page.asking, unsaved, plays: Boolean(player()) }));
    part('older').innerHTML = String(olderView(stale() ? [] : model.older, { unsaved, plays: Boolean(player()) }));
  }

  /** The list as the server has it now: the lists, the brief's button and the OK's line. */
  function apply(answer) {
    known = answer;
    page.notes = answer.notes;
    page.current = answer.renderId;
    paintLists();
    part('foot').innerHTML = model().open ? String(footView()) : '';
    part('brief').innerHTML = ''; // a brief shown before no longer matches the list
    part('newer').hidden = !stale();
    if (page.ok) {
      const n = page.notes.length;
      page.ok.hidden = !n;
      page.ok.textContent = n ? fmt(n === 1 ? N.okLine.one : N.okLine.many, { n }) : '';
    }
    reveal();
  }
  const model = () => notesModel(page.notes ?? [], page.shown.renderId);

  async function load() {
    const mine = ++turn;
    try {
      const answer = await server.list();
      if (!page || mine !== turn) return;
      // the same list as already drawn (a redraw of the page): leave it, so the keyboard keeps its place
      if (!page.notes || JSON.stringify(answer) !== JSON.stringify(known)) apply(answer);
    } catch {
      if (!page || mine !== turn) return;
      page.notes = null;
      part('list').innerHTML = String(loadFailedView());
      for (const name of ['older', 'foot', 'brief']) part(name).innerHTML = ''; // of a list that may no longer be true
      page.touched = true;
      reveal();
    }
  }

  /** A change on the server. When something newer was asked meanwhile (another change, a redraw), the list is read again. */
  async function send(request) {
    const mine = ++turn;
    const answer = await request();
    if (page && mine === turn) apply(answer);
    else if (page) load();
    return answer;
  }

  const title = (draft) => {
    if (open.noteId) return fmt(N.changeAt, { at: stamp(open.second) });
    return fmt(draft.renderId === page.shown.renderId ? N.newAt : N.newAtEarlier, { at: stamp(draft.second) });
  };

  /** The second the video stands at, on the file on screen. */
  const here = (at) => ({ versionId: page.shown.versionId, renderId: page.shown.renderId, second: secondAt(at.currentTime, page.shown.length) });

  /** "Use 0:05 instead": only for a new note whose second is not where the video stands now. */
  function paintUse() {
    const button = page.box.querySelector('[data-vn-use]');
    const draft = open && !open.noteId ? drafts.readNew() : null;
    const at = player();
    if (!button) return;
    // not for a player he has not moved: one drawn again stands at 0:00, which is no choice of his
    const now = draft && at?.paused && at.currentTime > 0 ? stamp(secondAt(at.currentTime, page.shown.length)) : null;
    button.hidden = !now || (draft.renderId === page.shown.renderId && now === stamp(draft.second));
    if (!button.hidden) button.textContent = fmt(N.useSecond, { at: now });
  }

  function paintForm({ focus = false, select = null } = {}) {
    const holder = part('form');
    const draft = open && !open.noteId ? drafts.readNew() : null;
    if (!open || (!open.noteId && !draft)) {
      open = null;
      holder.innerHTML = '';
      return;
    }
    holder.innerHTML = String(formView({ title: title(draft) }));
    const box = field();
    box.value = open.noteId ? drafts.readEdit(open.noteId, open.saved) ?? open.saved : draft.text;
    paintUse();
    reveal();
    if (!focus) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(...(select ?? [box.value.length, box.value.length]));
  }

  function openBox(next) {
    open = next;
    paintForm({ focus: true });
    paintAdd();
    reveal();
    part('form').scrollIntoView({ block: 'nearest' });
  }

  /** "Add a note": the video stops and the note keeps that second. A note he has started keeps its own, and needs no player. */
  function startNew() {
    const at = player();
    const read = drafts.readNew();
    const kept = read?.text.trim() ? read : null;
    if (saving || (!at && !kept)) return;
    at?.pause();
    // written also when it was already kept: from here this tab holds it, whatever another tab saves or clears
    drafts.writeNew(kept ?? { key: newKey(), ...here(at), text: '' });
    openBox({ noteId: null });
  }

  function startChange(noteId) {
    const note = page.notes.find((n) => n.id === noteId);
    if (!note || saving) return;
    const kept = drafts.readEdit(noteId, note.text);
    if (kept !== null) drafts.writeEdit(noteId, kept, note.text); // held in this tab too from here on
    openBox({ noteId, saved: note.text, second: note.second });
  }

  function useNow() {
    const at = player();
    const draft = drafts.readNew();
    if (!at || !draft || saving) return;
    const moved = { ...draft, ...here(at) };
    drafts.writeNew(moved);
    page.box.querySelector('.vn-label').textContent = title(moved);
    paintUse();
    field().focus({ preventScroll: true });
  }

  function typed(words) {
    if (open.noteId) drafts.writeEdit(open.noteId, words, open.saved);
    else drafts.writeNew({ ...drafts.readNew(), text: words });
  }

  /** Esc or Close: the box goes, his words stay (an empty new note is nothing). */
  function close() {
    const was = open;
    if (!was || saving) return;
    if (!was.noteId && !field().value.trim()) drafts.clearNew();
    open = null;
    paintForm();
    paintAdd();
    paintLists();
    reveal();
    (was.noteId ? press('change', was.noteId) : addButton())?.focus({ preventScroll: true });
  }

  function busy(on) {
    saving = on;
    const box = page && field();
    if (!box) return;
    box.readOnly = on;
    const button = part('save');
    button.textContent = on ? N.saving : N.save;
    button.setAttribute('aria-disabled', String(on));
  }

  async function save() {
    if (saving || !open) return;
    const words = field().value.trim();
    const problem = textProblem(words);
    if (problem) {
      say(problem === 'empty' ? N.empty : fmt(N.long, { max: MAX_NOTE, n: words.length }));
      return;
    }
    const was = open;
    const draft = was.noteId ? null : drafts.readNew();
    // his words of this try are kept with it: when its answer is lost, the next try finds that note by them
    if (draft) drafts.writeNew({ ...draft, sent: [...new Set([...(draft.sent ?? []), words])].slice(-MAX_SENT) });
    busy(true);
    try {
      await send(() => (was.noteId ? server.change(was.noteId, words)
        : server.add({ versionId: draft.versionId, renderId: draft.renderId, second: draft.second, text: words, key: draft.key, ...(draft.sent ? { sent: draft.sent } : {}) })));
      // saved: only now do his words leave the browser
      if (was.noteId) drafts.clearEdit(was.noteId);
      else drafts.clearNew();
      saving = false;
      const same = open === was;
      if (same) open = null;
      if (!page || !same) return;
      paintForm();
      paintAdd();
      paintLists();
      say(was.noteId ? fmt(N.changed, { at: stamp(was.second) }) : fmt(N.saved, { at: stamp(draft.second) }));
      (was.noteId ? press('change', was.noteId) ?? press('fixed', was.noteId) : video())?.focus({ preventScroll: true });
    } catch (err) {
      busy(false);
      if (page) say(whyNot(err, was.noteId));
    }
  }

  /** Why a Save did not go through. Trying again helps only when nothing is gone. */
  function whyNot(err, noteId) {
    if (err?.code === 'notes_full') return N.full;
    if (err?.status !== 404 && err?.status !== 409) return N.failed;
    return noteId ? N.noteGone : N.videoGone;
  }

  function question(noteId, back = null) {
    page.asking = noteId;
    paintLists();
    (noteId ? press('no', noteId) : press('remove', back))?.focus({ preventScroll: true });
  }

  async function remove(noteId) {
    try {
      page.asking = null;
      if (open?.noteId === noteId) {
        open = null;
        paintForm();
      }
      const at = model().here.findIndex((n) => n.id === noteId);
      await send(() => server.remove(noteId));
      drafts.clearEdit(noteId);
      if (!page) return;
      say(N.removed);
      const next = model().here[Math.min(at, model().here.length - 1)];
      (next ? press('change', next.id) : addButton())?.focus({ preventScroll: true });
    } catch {
      if (!page) return;
      paintLists();
      say(N.notDone);
    }
  }

  /** "Fixed" or "Still there" on a note of an earlier video. "Still there" takes the second the video stands at. */
  async function answer(noteId, choice) {
    const note = page.notes.find((n) => n.id === noteId);
    if (!note) return;
    if (drafts.readEdit(noteId, note.text) !== null) { // answering now would leave the change he typed behind
      say(N.unsaved);
      (open?.noteId === noteId ? field() : press('change', noteId))?.focus();
      return;
    }
    const at = choice === 'still' ? player() : null;
    if (choice === 'still' && !at) return say(N.noPlayer);
    if (at && at.currentTime === 0 && note.second >= 1) return say(N.playFirst); // a player he has not moved: 0:00 is no choice of his
    if (!answerOnce(choice)) return; // a double tap lands on the same kind of button
    at?.pause();
    if (open?.noteId === noteId) {
      open = null;
      paintForm();
    }
    const second = at ? here(at).second : undefined;
    const index = model().older.findIndex((n) => n.id === noteId);
    try {
      const { versionId, renderId } = page.shown;
      await send(() => server.answer(noteId, { answer: choice, versionId, renderId, ...(at ? { second } : {}) }));
      if (!page) return;
      if (at) say(fmt(N.kept, { at: stamp(second) }));
      else say(N.markedFixed, noteId);
      const next = model().older[Math.min(index, model().older.length - 1)];
      (next ? press('fixed', next.id) : part('copy') ?? addButton() ?? part('undo'))?.focus({ preventScroll: true });
    } catch (err) {
      if (!page) return;
      if (err?.code === 'version_stale') part('newer').hidden = false;
      say(N.notDone);
    }
  }

  /** "Undo" after "Fixed": the note is open again. */
  async function undo() {
    const noteId = page.undo;
    if (!noteId || !answerOnce('fixed')) return; // the second tap on "Fixed" is no Undo
    try {
      const { versionId, renderId } = page.shown;
      await send(() => server.answer(noteId, { answer: 'undo', versionId, renderId }));
      if (!page) return;
      say(N.undone);
      press('fixed', noteId)?.focus({ preventScroll: true });
    } catch {
      if (page) say(N.notDone, noteId);
    }
  }

  async function copy() {
    const mine = page;
    try {
      const { text } = await server.brief();
      const copied = await Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => true, () => false);
      if (page !== mine) return;
      const holder = part('brief');
      holder.innerHTML = String(briefView({ text }));
      const shown = holder.querySelector('textarea');
      shown.value = text;
      if (!copied) {
        shown.focus({ preventScroll: true });
        shown.select();
      }
      say(copied ? N.copied : N.byHand);
      holder.scrollIntoView({ block: 'nearest' });
    } catch {
      if (page === mine) say(N.briefFailed);
    }
  }

  function hideBrief() {
    part('brief').innerHTML = '';
    part('copy')?.focus({ preventScroll: true });
  }

  const presses = (button) => {
    const d = button.dataset;
    if ('vnNew' in d) startNew();
    else if ('vnClose' in d) close();
    else if ('vnUse' in d) useNow();
    else if (d.vnChange) startChange(d.vnChange);
    else if (d.vnRemove) question(d.vnRemove);
    else if (d.vnNo) question(null, d.vnNo);
    else if (d.vnYes) remove(d.vnYes);
    else if (d.vnFixed) answer(d.vnFixed, 'fixed');
    else if (d.vnStill) answer(d.vnStill, 'still');
    else if ('vnUndo' in d) undo();
    else if ('vnCopy' in d) copy();
    else if ('vnHide' in d) hideBrief();
    else if ('vnRetry' in d) load();
  };

  function listen() {
    const { add, box, stop: { signal } } = page;
    const on = (el, event, fn) => el.addEventListener(event, fn, { signal });
    if (add) on(add, 'click', (ev) => { if (ev.target.closest('[data-vn-new]')) startNew(); });
    on(box, 'click', (ev) => { const button = ev.target.closest('button'); if (button) presses(button); });
    on(box, 'submit', (ev) => { ev.preventDefault(); save(); });
    on(box, 'input', (ev) => { if (ev.target.matches('[data-vn-text]') && open) typed(ev.target.value); });
    on(box, 'keydown', (ev) => {
      if (ev.key === 'Escape' && page.asking) { ev.preventDefault(); question(null, page.asking); return; }
      if (!ev.target.matches('[data-vn-text]') || (ev.key !== 'Escape' && ev.key !== 'Enter')) return;
      if (ev.key === 'Enter' && (ev.shiftKey || ev.isComposing)) return; // Shift+Enter: a new line in his note
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Enter') save();
      else close();
    });
    const at = video();
    if (at) for (const event of ['seeked', 'pause', 'play']) on(at, event, paintUse);
    if (at) on(at, 'error', paintLists); // the file is gone (the screen has hidden the player): a note is then plain words
  }

  function unmount() {
    if (!page) return;
    const box = field();
    caret = box && box === box.ownerDocument.activeElement ? [box.selectionStart, box.selectionEnd] : null;
    page.stop.abort();
    page = null;
  }

  /** The page was drawn for `detail`: take its places. No box on it (a video being made): no notes there. No player (a posted video): no new ones. */
  function mount(detail) {
    unmount();
    const add = view.querySelector('[data-notes-add]');
    const box = view.querySelector('[data-notes]');
    if (!box) return;
    const length = detail.render?.duration_s > 0 ? detail.render.duration_s : 0;
    page = {
      add, box, ok: view.querySelector('[data-notes-ok]'), stop: new AbortController(), notes: null, current: null, asking: null, undo: null, touched: false,
      shown: Object.freeze({ versionId: detail.render?.version_id ?? detail.version?.id, renderId: detail.render?.id ?? null, length }),
    };
    box.innerHTML = String(frameView());
    listen();
    paintAdd();
    if (known) apply({ ...known, renderId: page.shown.renderId }); // whether a newer video has come is for the list being read now
    if (open) paintForm({ focus: Boolean(caret), select: caret });
    busy(saving);
    reveal();
    load();
  }

  return Object.freeze({ mount, unmount });
}
