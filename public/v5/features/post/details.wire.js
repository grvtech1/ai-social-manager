// Post, "Before it goes out": the presses and typing of the slip, one save through the package call with its version check, the question
// before an approved video loses its OK, and the question before unsaved changes are left. It draws into #p-bg-body and speaks in
// #p-bg-say. state() = the screen's data, load() = read the video again, may() = the screen's one-request rule, captionDirty() = caption
// typed and not saved, changed() = draw the post bar again.
import { STRINGS, fmt } from '../../strings/en.js';
import { BG } from '../../strings/en.post-details.js';
import { WRITE } from '../../strings/en.write.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { lostReply } from '../../core/write-guard.js';
import { guardUnsaved } from '../record/leave.js';
import { changeStep } from './caption.model.js';
import { stoppedLine } from './decide.wire.js';
import { settled } from './states.model.js';
import { addTags, askLines, buildPackage, changes, conflicts, drafted, goesTo, keepMine, lockOf, partNote, platformsOf, savedDetails, sentKeys, tagDraft, useSaved, values } from './details.model.js';
import { paidLine, slipView, tagCount, tagListView } from './details.view.js';

export const NOTE = 'Before it goes out, edited on the Post screen';
const CLEAN = Object.freeze({ draft: Object.freeze({}), base: Object.freeze({}), tagText: '', tagSay: '', error: '', stale: false });

export function createDetailsWire({ id, view, calls, $, here, state, set, load, may, allow, ended, why, captionDirty, took, changed, register, signal }) {
  let ui = Object.freeze({ ...CLEAN, open: false, step: 'edit', busy: false });
  let version = null; // the version on the screen: another one ends an old message
  let leaving = null; // { promise, answer } while he is asked whether to leave
  const put = (patch) => { ui = Object.freeze({ ...ui, ...patch }); };
  const data = () => state().data;
  const detail = () => state().raw?.detail;
  const lock = () => lockOf({
    posts: detail()?.posts ?? [], itemState: detail()?.item?.state ?? '', stopped: Boolean(stoppedLine(detail())),
    settled: settled(state().rows, data().states, data().closed),
    left: data().states.some((s) => !s.sent) || state().rows.some((r) => r.canPost),
  });
  const current = () => values(data().pkg, ui.draft);
  const torn = () => conflicts(data().pkg, ui).length > 0; // a saved value moved under his: he chooses before anything is saved
  // A slip that is not on the page holds nothing: there is nothing to see, to save or to lose there.
  const dirty = () => here() && Boolean(data()?.pkg) && !lock() && (changes(data().pkg, ui.draft).length > 0 || ui.tagText.trim() !== '');
  /** The one live line. quiet = heard only: what is said already stands on the screen beside the field. */
  const say = (words, { quiet = false } = {}) => {
    const el = $('#p-bg-say');
    if (!el) return;
    el.className = quiet ? 'say sr' : 'say';
    el.textContent = words;
  };
  const focus = (selector) => { $(selector)?.focus?.(); };
  /** He has not moved on to something outside the slip (a redraw alone leaves the focus on the page's body). */
  const stillHere = () => {
    const at = globalThis.document?.activeElement;
    return !at || at === globalThis.document.body || Boolean(at.closest?.('#p-before'));
  };

  function draw() {
    const box = $('#p-before');
    if (box) box.hidden = !data()?.pkg;
    if (!data()?.pkg) return;
    const locked = lock();
    // Every platform has it: each post there is was sent, and no platform can still take one.
    const states = data().states;
    const out = locked === BG.lock.posted && states.length > 0 && states.every((s) => s.sent) && !state().rows.some((r) => r.canPost);
    $('#p-bg-body').innerHTML = String(slipView({
      ...ui, pkg: data().pkg, on: platformsOf(data().rowsInput), lock: locked, partly: partNote(data().states), sent: sentKeys(data().states), goes: goesTo(data().states, state().rows), out, exportOnly: Boolean(data().rules?.exportOnly),
      finished: Boolean(detail()?.keepsFinishedReel),
      ask: ui.step === 'warn' ? askLines({ changed: changes(data().pkg, ui.draft), posts: detail()?.posts ?? [] }) : [],
    }));
  }

  /** After a press that changes what is shown: the slip, then the post bar, which is off while changes wait. */
  const redraw = (selector) => { draw(); changed(); if (selector) focus(selector); };

  /** While he types nothing is drawn again (the caret and a half-typed letter stay): only what depends on "changed or not". */
  function sync() {
    const is = dirty();
    const show = (selector, on) => { const el = $(selector); if (el) el.hidden = !on; };
    const save = $('#p-before [data-bg="save"]');
    if (save) save.disabled = !is || ui.busy || torn();
    show('#p-before [data-bg="undo"]', is);
    show('#p-before .bg-unsaved', is);
    show('#p-before [data-bg="toggle"]', !is);
    changed();
  }

  /** A question is open: the fields wait for its answer (the view makes them inert as well). */
  const asking = () => ui.step !== 'edit';

  /** The leave question has no point any more (the changes are saved, or the video is read again): that is "stay". */
  function stay() {
    if (!leaving) return;
    const { answer } = leaving;
    leaving = null;
    answer(false);
  }

  /** A change of one field: kept, and the old message about the last save goes. */
  function edit(patch, extra = {}) {
    put({ ...drafted(data().pkg, ui, patch), open: true, step: 'edit', error: '', stale: false, ...extra });
    say('');
  }

  /** The tag list and its count are drawn alone: the box he types in stays where it is. */
  function drawTags() {
    const tags = current().tags;
    const list = $('#bg-tag-list');
    if (list) list.innerHTML = String(tagListView(tags, { busy: ui.busy }));
    const count = $('#bg-tag-count');
    if (count) count.textContent = tagCount(tags);
    const box = $('#bg-tag');
    if (box) box.value = ui.tagText;
    const said = $('#bg-tag-say');
    if (said) said.textContent = ui.tagSay;
  }

  function commitTags(text) {
    const got = addTags(current().tags, text);
    edit(got.added.length ? { tags: tagDraft(savedDetails(data().pkg).tags, got.tags) } : {}, { tagText: got.left, tagSay: got.problem });
    drawTags();
    if (got.added.length || got.problem) say([got.added.length ? fmt(BG.tags.added, { tags: got.added.join(', ') }) : '', got.problem].filter(Boolean).join(' '), { quiet: true });
    sync();
    return got.problem === '' || got.left === '';
  }

  function untag(index) {
    const tags = current().tags;
    if (!(index >= 0 && index < tags.length)) return;
    edit({ tags: tagDraft(savedDetails(data().pkg).tags, tags.filter((_, i) => i !== index)) }, { tagSay: '' });
    drawTags();
    say(fmt(BG.tags.removed, { tag: tags[index] }), { quiet: true });
    sync();
  }

  async function save(confirmed) {
    if (ui.busy || !may('slip') || lock() || torn()) return;
    if (ui.tagText.trim() && !commitTags(ui.tagText)) { focus('#bg-tag'); return; }
    const { pkg, error } = buildPackage(data().pkg, ui.draft);
    const caption = pkg && changes(data().pkg, ui.draft).includes('partner') && captionDirty();
    if (error || caption) { put({ error: error || BG.paid.captionFirst, step: 'edit' }); redraw('#p-before [data-bg="save"]'); return; }
    if (!pkg) return;
    if (changeStep({ approved: Boolean(data().believes.approvalId), confirmed }) === 'warn') {
      put({ step: 'warn' }); draw(); focusInPlace($('#p-before [data-hold="bg"]')); return; // the question, not a button: a second Enter does nothing
    }
    if (!allow('slip')) return;
    put({ busy: true, step: 'edit', error: '', stale: false });
    redraw();
    let saved;
    try {
      saved = await calls.savePackage(id, pkg, data().versionId, NOTE, data().believes);
    } catch (err) {
      if (!here()) return;
      if (err?.code === 'approval_changed') { await askAgain(); return; }
      const stale = err?.code === 'version_stale';
      const unknown = !stale && lostReply(err);
      const mine = stillHere();
      put({ busy: false, stale: stale || unknown, error: stale ? BG.stale : unknown ? WRITE.unknown : fmt(BG.failed, { why: why(err) }) });
      ended({});
      redraw(mine ? '#p-before [data-bg="save"]' : '');
      return;
    }
    stay();
    put({ ...CLEAN, step: 'edit' });
    set({ done: '', error: '' }); // "Scheduled for ..." is no longer so: a new version cancels the waiting posts
    let read = true;
    try {
      await load();
    } catch {
      // Saved, but the fresh copy did not come: show what was saved (no second version by accident) and no OK (a new version has none).
      read = false;
      if (!here()) return;
      const typing = captionDirty();
      set({ data: Object.freeze({ ...data(), pkg, versionId: saved?.versionId ?? null, approvalId: null, believes: Object.freeze({ approvalId: null, waitingPostIds: [] }) }) });
      if (!typing) took(pkg); // the caption box shows the saved words: its own save must not write the old ones back
    }
    if (!here()) return;
    const mine = stillHere();
    put({ busy: false, open: false }); // folded again: the one sentence now says what will go out
    ended({});
    redraw(mine ? '#p-before [data-bg="toggle"]' : '');
    say(read ? BG.saved : BG.savedNoRefresh);
  }

  /** The OK or the waiting posts changed elsewhere: nothing was saved. The video is read again (his changes stay) and he is asked with what is true now. */
  async function askAgain() {
    let read = true;
    try { await load(); } catch { read = false; }
    if (!here()) return;
    stay();
    const locked = Boolean(lock()); // posted or being sent meanwhile: there is no footer, the words stand by the reason
    const warn = read && !locked && Boolean(data().believes.approvalId) && !torn();
    put({ busy: false, open: true, step: warn ? 'warn' : 'edit', stale: !read, error: BG.changed });
    ended({});
    redraw(warn ? '' : '#p-before [data-bg="save"]');
    if (locked) say(BG.changed, { quiet: true });
    if (warn) focusInPlace($('#p-before [data-hold="bg"]'));
  }

  /** The leave guard's question: in the slip, keep first. true = leave and lose the changes. */
  function askLeave() {
    if (leaving) return leaving.promise;
    let answer;
    const promise = new Promise((resolve) => { answer = resolve; });
    leaving = { promise, answer };
    put({ step: 'leave', open: true });
    draw();
    focusInPlace($('#p-before [data-hold="bg"]'));
    return promise;
  }

  function answerLeave(yes) {
    if (!leaving) return;
    const { answer } = leaving;
    leaving = null;
    put(yes ? { ...CLEAN, step: 'edit' } : { step: 'edit' });
    redraw(yes ? '' : '#p-before [data-bg="save"]');
    answer(yes);
  }

  /** His choice between the saved value and his own, for one field. */
  function choose(field, mine) {
    put({ ...(mine ? keepMine(data().pkg, ui, field) : useSaved(ui, field)), open: true, error: '' });
    redraw(torn() ? '#p-before [data-bg="keep-mine"]' : dirty() ? '#p-before [data-bg="save"]' : '#p-before [data-bg="toggle"]');
  }

  /**
   * His Reload: the video is read again on the same page. A whole new page would leave the parts around the slip empty (they draw
   * only what changed), and a failed read would take his changes off the screen.
   */
  async function reload() {
    if (ui.busy) return;
    put({ busy: true });
    draw();
    let read = true;
    try { await load(); } catch { read = false; }
    if (!here()) return;
    put(read ? { busy: false, stale: false, error: '' } : { busy: false, stale: true, error: BG.reloadFailed });
    ended({});
    redraw(!read ? '#p-before [data-bg="reload"]' : dirty() ? '#p-before [data-bg="save"]' : '#p-before [data-bg="toggle"]');
  }

  const PRESS = {
    reload,
    'keep-mine': (el) => choose(el.dataset.f, true),
    'use-saved': (el) => choose(el.dataset.f, false),
    toggle: () => { put({ open: !ui.open }); draw(); focus('#p-before [data-bg="toggle"]'); },
    yt: () => { edit({ yt: !current().yt }); redraw('#p-before [data-bg="yt"]'); },
    meta: () => { edit({ meta: !current().meta }); redraw('#p-before [data-bg="meta"]'); },
    paid: () => { const paid = !current().paid; edit({ paid }); redraw(paid ? '#bg-partner' : '#p-before [data-bg="paid"]'); },
    'write-line': () => { edit({ writeLine: true }); redraw('#p-before [data-bg="save"]'); },
    untag: (el) => { const i = Number(el.dataset.i); untag(i); focus(current().tags.length ? `#p-before [data-bg="untag"][data-i="${Math.min(i, current().tags.length - 1)}"]` : '#bg-tag'); },
    undo: () => { put({ ...CLEAN, open: true, step: 'edit' }); say(''); redraw('#p-before [data-bg="toggle"]'); },
    save: () => save(false),
    confirm: () => save(true),
    'save-cancel': () => { put({ step: 'edit' }); redraw('#p-before [data-bg="save"]'); },
    'leave-cancel': () => answerLeave(false),
    'leave-go': () => answerLeave(true),
  };
  const LOCAL = new Set(['toggle', 'reload', 'save-cancel', 'leave-cancel', 'leave-go']); // these change nothing that is saved
  const ANSWERS = new Set(['confirm', 'save-cancel', 'leave-cancel', 'leave-go']); // the only presses while a question is open

  view.addEventListener('click', (ev) => {
    const el = ev.target.closest?.('button');
    const name = el?.dataset?.bg;
    if (!name || el.disabled || !data()?.pkg || !PRESS[name] || (asking() && !ANSWERS.has(name))) return;
    if (!LOCAL.has(name) && (ui.busy || lock())) return;
    PRESS[name](el);
  }, { signal });

  view.addEventListener('input', (ev) => {
    const { field } = ev.target.dataset ?? {};
    if (!field || !String(ev.target.id).startsWith('bg-') || !data()?.pkg || ui.busy || lock() || asking()) return;
    const { value } = ev.target;
    if (field === 'tagText') {
      if (/[,\n]/.test(value)) { commitTags(value); return; }
      put({ tagText: value, tagSay: '', open: true });
      const said = $('#bg-tag-say');
      if (said) said.textContent = '';
      sync();
      return;
    }
    edit({ [field]: value });
    const see = field === 'partner' ? $('#bg-paid-see') : null;
    if (see) see.textContent = paidLine({ pkg: data().pkg, on: platformsOf(data().rowsInput), sent: sentKeys(data().states), v: current() });
    sync();
  }, { signal });

  view.addEventListener('paste', (ev) => {
    const el = ev.target;
    if (el.dataset?.field !== 'tagText' || ui.busy || lock() || asking()) return;
    const text = ev.clipboardData?.getData('text') ?? '';
    if (!/[,\n]/.test(text)) return; // one tag: it lands in the box like any paste
    ev.preventDefault();
    const at = el.selectionStart ?? el.value.length;
    commitTags(`${el.value.slice(0, at)}${text}${el.value.slice(el.selectionEnd ?? at)}`);
  }, { signal });

  view.addEventListener('keydown', (ev) => {
    if (ev.isComposing || !ev.target.closest?.('#p-before')) return;
    if (ev.key === 'Escape' && asking()) {
      ev.preventDefault();
      PRESS[ui.step === 'leave' ? 'leave-cancel' : 'save-cancel']();
      return;
    }
    if (ev.target.dataset?.field !== 'tagText' || ui.busy || lock() || asking()) return;
    if (ev.key === 'Enter' || ev.key === ',') {
      ev.preventDefault();
      put({ tagText: ev.target.value });
      commitTags(ev.target.value);
    } else if (ev.key === 'Backspace' && ev.target.value === '' && current().tags.length) {
      ev.preventDefault();
      untag(current().tags.length - 1);
    }
  }, { signal });

  const unguard = guardUnsaved({ register, count: () => (dirty() ? 1 : 0), ask: askLeave, win: window });

  return Object.freeze({
    /** The video was read (again): another version ends the old message and question; what he changed stays. */
    afterLoad() {
      if (data().pkg) put(drafted(data().pkg, ui)); // what is now the saved value is no change of his any more
      if (version !== data().versionId) put({ error: '', stale: false, step: leaving ? 'leave' : 'edit' });
      version = data().versionId;
      draw();
    },
    draw, // a platform was switched under Where: the slip names the ones it goes to
    dirty,
    busy: () => ui.busy,
    stop: () => { unguard(); leaving?.answer(false); leaving = null; },
  });
}
