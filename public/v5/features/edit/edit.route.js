// App v5 P1C (PR C4): the Edit screen (#/edit/<contentId>). Browser only: loads the existing API answers, draws the pure
// views and wires clicks and keys. Every change goes to the server's editor draft one at a time (in order, each with the
// newest rev); Next applies the draft as a new version and opens Check (Post, when nothing changed and it was approved already). No style attribute is ever
// written: timeline positions are SVG attributes made by the views.
import { api } from '../../../v2/core/dom.js';
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { platformRows } from '../post/post.model.js';
import { loadEdit, editApi } from './edit.api.js';
import { screenState, withDraft, applyStep, nextTarget, readiness } from './edit.data.js';
import { buildDoc, toggleWord, rangeCommand, lookCommand, summaryOf, visibleLines } from './doc.model.js';
import { outputClock, clockText, lengthText } from './clock.model.js';
import { playSpans } from './play.model.js';
import { speedCommand } from './speed.model.js';
import { createPlayer } from './edit.player.js';
import { createLineActions } from './edit.line-actions.js';
import { watchProxy, swapSource } from './edit.proxy.js';
import { WRITE } from '../../strings/en.write.js';
import { createWriteGuard, lostReply } from '../../core/write-guard.js';
import { LEAVE_WAIT_MS, createQueue, editPresses, pressWatch } from './edit.queue.js';
import { createLoose } from './loose.route.js';
import { entryOf, addPending, dropPending, hasPending, replay } from './pending.model.js';
import { diffDocView, applyOps } from './doc.patch.js';
import { leaveDialogView } from './leave-dialog.view.js';
import { guardUnsaved } from '../record/leave.js';
import { askLeave } from '../calendar/draft.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { docView } from './doc.view.js';
import { timelineView } from './timeline.view.js';
import { dockView, dockLine } from './dock.view.js';
import { selectionOf, selectionCommand, stepRange } from './selection.model.js';
import { selectionBarView } from './selection.view.js';
import { createPointerSelect } from './pointer-select.js';
import { previewView, previewMetaView, sideView, vplayParts, vzoomParts } from './preview.view.js';
import { IDLE, startHint } from './window.model.js';
import { windowParts } from './window.view.js';
import { askWindow } from './edit.window.js';
import { editTopView, editHeadView, bandsView, statePageView, unreadablePageView, summaryText, editSkeleton } from './edit.view.js';
import { chipOf, failureOf, afterDismiss } from './status.model.js';
import { paintStatus } from './status.view.js';
import { resetDialogView } from './reset-dialog.view.js';
import { pacingView } from './pacing.view.js';
import { keepFailure, seekTimeFor } from './pacing.model.js';
import { focusKey, focusTarget, mixCommand, placeCommand } from './controls.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { createUploadPart } from './edit.upload.route.js';
import { createEffects } from './fx.route.js';
import { createCapSound } from './capsound.route.js';
import { rollApi } from './roll.door.js';
import { createRollPart, rollWait } from './roll.route.js';
import { captionStyle, lookCommand as captionLook } from './cap.model.js';
import { effectsHead } from './fx.tags.view.js';
import { createChanges } from './changes.route.js';

const E = STRINGS.edit;
const ID = /^[\w-]{1,80}$/;
const WAIT_POLL_MS = 15_000;
const OWN_SPACE = 'button, summary, a, input, textarea, select, [role="button"], [contenteditable="true"]'; // Space belongs to these
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');
const plainPage = (text) => String(html`<div class="wrap edit-page"><div class="board-state" role="alert"><span>${text}</span><a class="btn sm" href="#/videos">${E.back}</a></div></div>`);
const STATE_PAGE = String(html`<div class="wrap edit-page"><div id="e-top"></div><div id="e-state"></div></div>`);
export async function mount(view, route) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) {
    view.innerHTML = plainPage(E.noId);
    view.removeAttribute('aria-busy');
    return () => {};
  }
  // A video of several takes: what names a take and a second is asked in real takes (roll.door.js).
  const door = rollApi(api, () => s?.take?.roll ?? null);
  const calls = editApi(door);
  // The upload before an edit exists (where the recording goes, the key, "a setting changed", what the server did): edit.upload.route.js.
  const upload = createUploadPart({ calls, id, redraw: () => { if (here() && s?.mode !== 'ready') showStatePage(); }, reload: () => load() });
  const stop = new AbortController();
  let alive = true;
  let root = null;
  const here = () => alive && Boolean(root) && view.contains(root);
  const $ = (sel) => view.querySelector(sel);
  let s = null; // screenState
  let truth = null; // the document of the server's draft
  let pending = []; // cuts clicked and not answered yet (pending.model.js); `doc` is `truth` with these predicted on top
  let doc = null; // what the screen shows
  let clock = null;
  let docDrawn = null; // what the transcript on the page was drawn from { slot, args }: the next draw changes only what differs (doc.patch.js)
  let waiting = 0; // changes asked for and not settled: the page asks before it is left while there is one
  let ui = { tab: 'all', sel: null, focusLine: null, anchor: null, offer: null, docError: '', headError: '', saving: false, cleanupBusy: false, unchanged: false,
    nextStep: 'edit', nextBusy: false, resetBusy: false, staleWords: false, peaks: null, playing: false, win: IDLE,
    fails: [], unsure: false, resetAsk: false, leaveAsk: false, damaged: null, damagedError: '', range: null, moreOpen: false, dockOpen: false };
  const set = (patch) => { ui = { ...ui, ...patch }; };
  // A step that throws (even while drawing) shows in the head and the steps after it still run.
  const queue = createQueue((err) => {
    if (!here()) return;
    set({ saving: false, headError: fmt(E.failed, { why: why(err) }) });
    drawTop(); drawHead();
  });
  let player = null;
  let playerTakeId = null;
  let playerStop = null;
  let poll = null;
  let pace = null; // P10 E2: the pacing hints answer ({ hints, hidden, canWrite }), only when the switch is on
  let paceState = { busyKey: null, error: '' };
  const rolls = createRollPart({ calls, id, state: () => s, select: (sel) => view.querySelector(sel), signal: stop.signal,
    apply: (takes) => takeIn(takes), fail: (err) => { if (here()) { set({ headError: fmt(E.failed, { why: why(err) }) }); drawHead(); } } });

  // ---- drawing ----
  const selected = () => {
    if (!ui.sel) return null;
    if (Number.isInteger(ui.sel.insertFrom)) {
      const ins = doc.inserts.find((x) => x.fromWord === ui.sel.insertFrom);
      if (ins) return { insert: ins.n };
      const k = doc.words[ui.sel.insertFrom]?.line;
      return Number.isInteger(k) && k >= 0 ? { line: k } : null;
    }
    return { line: ui.sel.line };
  };
  const into = (sel, markup) => {
    const slot = $(sel);
    if (!slot) return;
    const key = slot.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    slot.innerHTML = String(markup);
    if (key) focusTarget(slot, key)?.focus({ preventScroll: true }); // a level button gone off at its limit: its row's other button
  };
  // The top row (with the status chip's persistent nodes) is drawn once; after that only the chip's nodes that differ are written.
  const chip = () => chipOf({ saving: ui.saving, ...failureOf(ui.fails), unsure: ui.unsure, dirty: s.draft.dirty, stale: s.draft.stale });
  // More is a native <details>: when it is drawn again its open state is read from the page first. The `toggle` event of a press arrives a moment
  // after it, and a redraw in between (a cut that saves at once) would shut what he just opened.
  const syncOpen = () => {
    const more = $('.emore');
    if (typeof more?.open === 'boolean' && ui.moreOpen !== more.open) set({ moreOpen: more.open });
  };
  const drawTop = () => { if (!paintStatus(view, chip())) into('#e-top', editTopView({ title: s.title, lang: s.lang, status: chip() })); };
  const drawHead = () => { syncOpen(); into('#e-head', editHeadView({
    videoId: id,
    canUndo: s.draft.canUndo || pending.length > 0, // a cut waiting to be saved can be undone once it is
    canRedo: s.draft.canRedo && pending.length === 0, // a new change ends the redo
    cleanup: s.cleanup ? { ...s.cleanup, busy: ui.cleanupBusy, unchanged: ui.unchanged } : null,
    summary: summaryText(summaryOf(doc)),
    effects: effectsHead(doc, fx.notes(), { off: s.raw.settings?.production?.footageEffects === false }),
    next: { step: ui.nextStep, scheduled: s.scheduled, busy: ui.nextBusy, to: nextTarget({ dirty: s.draft.dirty || pending.length > 0, approved: s.approved }) },
    error: ui.headError,
    moreOpen: ui.moreOpen,
    changesOpen: past.isOpen(),
    stale: s.draft.stale,
    finishedVideo: s.draft.finishedVideo,
  })); };
  const drawBands = () => into('#e-bands', bandsView({ staleWords: ui.staleWords || doc.stale || Boolean(s.take.stale), staleVersion: s.draft.stale, carried: s.draft.carried, conflicts: s.draft.conflicts, editExists: s.editExists, renderBlock: s.renderBlock, resetBusy: ui.resetBusy }));
  // The Reset question is a native <dialog> opened with showModal(); it is drawn only when it opens or closes (drawing the page again would close it).
  const drawDialog = () => {
    into('#e-dialog', ui.leaveAsk ? leaveDialogView() : ui.resetAsk ? resetDialogView() : html``);
    const box = $('#e-leave-dialog') ?? $('#e-reset-dialog');
    if (box && !box.open) box.showModal?.();
  };
  // A saved draft the server cannot read: the page offers Reset (behind the same question) instead of a dead end.
  const drawDamaged = () => {
    view.innerHTML = String(unreadablePageView({ busy: ui.resetBusy, error: ui.damagedError, reloadOnly: Boolean(ui.damaged?.reset) }));
    root = view.firstElementChild;
  };
  const postHref = `#/post/${encodeURIComponent(id)}`;
  const chips = () => readiness(platformRows({ ...s.rowsInput, media: { ...s.rowsInput.media, durationS: clock.end } }));
  // The side of the player: the length and platform chips.
  const drawMeta = () => into('#e-pmeta', previewMetaView({ length: lengthText(s.take.seconds, clock.end), chips: chips(), postHref }));
  // The player's one Play button follows the state of the player.
  const drawPlay = () => {
    const b = $('#e-vplay');
    if (!b) return;
    const p = vplayParts(ui.playing);
    b.setAttribute('aria-label', p.label);
    b.innerHTML = String(p.icon);
  };
  // The transcript is drawn whole the first time and when more than cuts changed; a cut changes just its words, chips, times and counts (the focus, selection and scroll stay).
  const drawDoc = () => {
    const slot = $('#e-doc');
    if (!slot) return;
    const args = { doc, clock, tab: ui.tab, selected: selected(), focusLine: ui.focusLine, offer: ui.offer, error: ui.docError, locked: s.draft.stale, after: afterOf(), marked: ui.range ? selectionOf(doc, ui.range).words : [], fxNotes: fx.notes(), caps: cs.slips(), loose: loose.slips(), suggest: !s.approved && !s.draft.stale };
    const ops = docDrawn?.slot === slot ? diffDocView(docDrawn.args, args) : null;
    const patched = ops && applyOps(slot, ops);
    if (patched) { if (docDrawn.rev !== s.draft.rev) lineActions.draw(); } // the sentence tools keep their own history and lock: the draft moved on
    else {
      cs.typing(() => into('#e-doc', docView(doc, args)));
      const k = ui.dockOpen ? dockLine(doc, args.selected) : null;
      if (k !== null) lineActions.focusLine(doc.lines[k].id); // the sentence tools are the chosen sentence's
      lineActions.draw(); // the slot is new
    }
    docDrawn = { slot, args, rev: s.draft.rev };
  };
  // What sits right under a sentence: the dock of the chosen sentence, and the selection bar under the last selected word.
  const dockAt = () => (ui.dockOpen ? dockLine(doc, selected()) : null);
  const afterOf = () => {
    const k = dockAt();
    const out = k === null ? {} : { [k]: String(dockView({ doc, selected: selected(), notes: s.draft.insertNotes, fxNotes: fx.notes(), onScreen: cs.dock(k), video: { id: s.id, lines: s.pkg?.takePlan?.lines, unsaved: s.draft.dirty || pending.length > 0 } })) };
    const bar = ui.range ? selectionOf(doc, ui.range) : null;
    return bar?.mode ? { ...out, [bar.line]: `${selectionBarView(bar)}${out[bar.line] ?? ''}` } : out;
  };
  const drawTimeline = () => into('#e-tline', timelineView({ doc, seconds: s.take.seconds, takeId: s.take.id, peaks: ui.peaks, selected: selected(), frame: s.take.frame }));
  const drawPace = () => { if (pace) into('#e-pace', pacingView({ ...pace, ready: Boolean(player) && Boolean(s.take?.proxyUrl ?? s.take?.url), stale: s.draft.stale, ...paceState })); };
  const drawEdit = () => { drawTop(); drawHead(); drawBands(); drawPace(); drawMeta(); drawDoc(); drawTimeline(); fx.draw(); cs.draw(); past.draw(); };
  // Preview this section changes in parts: the same button (busy = aria-disabled, so it keeps the focus), the same status
  // line (only its words, so a screen reader reads each one) and the section, redrawn only when the section changes.
  let winDrawn = { box: null, key: '' };
  const drawWin = () => {
    const [btn, say, box] = ['#e-winbtn', '#e-winsay', '#e-winsection'].map($);
    if (!btn || !say || !box) return;
    const part = windowParts(ui.win);
    for (const name of ['aria-disabled', 'aria-busy']) { if (part.busy) btn.setAttribute(name, 'true'); else btn.removeAttribute(name); }
    if (say.textContent !== part.say) say.textContent = part.say;
    say.classList.toggle('bad', part.bad);
    if (box === winDrawn.box && part.key === winDrawn.key) return;
    box.innerHTML = String(part.section);
    winDrawn = { box, key: part.key };
  };
  // What the screen shows: the server's document with the cuts still waiting predicted on top, in the order they were clicked.
  const showPending = () => {
    doc = replay(truth, pending);
    clock = outputClock(doc, { rules: s.rules, speed: s.speed });
  };
  const rebuild = () => {
    truth = buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules });
    showPending();
  };
  // A cut, or a restore, shows at once; the page parts that depend on the cuts are drawn from the shown document.
  const drawShown = () => { drawHead(); drawMeta(); drawDoc(); drawTimeline(); fx.draw(); cs.draw(); past.draw(); };
  const playhead = (t) => {
    const pct = s.take.seconds > 0 ? `${Math.min(100, (t / s.take.seconds) * 100)}%` : '0%';
    $('#e-ph')?.setAttribute('x1', pct);
    $('#e-ph')?.setAttribute('x2', pct);
    $('#e-pg')?.setAttribute('width', pct);
    const label = $('#e-vt');
    if (label) label.textContent = clockText(t);
    cs.at(t);
  };

  // ---- data ----
  function showStatePage() {
    if (!$('#e-state')) { view.innerHTML = STATE_PAGE; root = view.firstElementChild; }
    drawTop();
    into('#e-state', statePageView({ mode: s.mode, kind: s.kind, approved: s.approved, id, ...upload.page(s) }));
    upload.ensure(s);
    if (s.mode === 'waiting' && !poll) poll = setInterval(() => { if (here()) load().catch(() => {}); }, WAIT_POLL_MS);
  }
  // Two columns: the side (chips, Preview this section, Captions and sound) is the second part of the left column. One column: it comes after the words, and so does
  // its place in the Tab order (CSS draws the same order without this).
  function keepSideInOrder() {
    const narrow = globalThis.matchMedia?.('(max-width: 1100px)');
    if (!narrow) return;
    const place = () => {
      const [side, left, words] = ['#e-side', '#e-left', '.edoc'].map($);
      if (side && left && words) { if (narrow.matches) words.after(side); else left.append(side); }
    };
    narrow.addEventListener?.('change', place, { signal: stop.signal });
    place();
  }
  function drawPlayer() {
    const first = doc.words.find((w) => w.kept);
    const at = first?.start ?? 0;
    const poster = s.take.seconds > 0 ? (s.take.frame?.(at) ?? `/api/takes/${encodeURIComponent(s.take.id)}/frame?t=${Math.round(at * 10) / 10}`) : null;
    into('#e-preview', previewView({ url: s.take.proxyUrl ?? s.take.url, poster, playing: false, wait: rollWait(s.take) }));
  }
  function showEdit() {
    if (poll) { clearInterval(poll); poll = null; }
    view.innerHTML = editSkeleton({ pace: s.pacingOn, id });
    root = view.firstElementChild;
    keepSideInOrder();
    rebuild();
    drawPlayer();
    into('#e-side', sideView({ length: lengthText(s.take.seconds, clock.end), chips: chips(), postHref }));
    drawWin();
    if (!ui.sel) {
      // The panel opens on the first insert, else the first sentence, so its look buttons are in view at once.
      const firstLine = doc.lines.find((l) => l.kind === 'kept');
      if (doc.inserts[0]) set({ sel: { insertFrom: doc.inserts[0].fromWord }, focusLine: doc.words[doc.inserts[0].fromWord].line });
      else if (firstLine) set({ sel: { line: firstLine.k }, focusLine: firstLine.k });
    }
    bindPlayer();
    drawEdit();
    loadWave(s.take.id, 0);
    cs.start();
    if (s.pacingOn) loadPace();
    rolls.check();
  }
  function bindPlayer() {
    const element = $('#e-video');
    player?.stop(); playerStop?.abort();
    playerTakeId = s.take.id;
    playerStop = new AbortController();
    const bindingSignal = playerStop.signal;
    const video = element && rolls.bind(element, bindingSignal);
    if (!video) player = null;
    if (video) {
      player = createPlayer({ video, spans: () => playSpans(doc, clock.pace), onTime: playhead, onState: (playing) => { set({ playing }); if (playing) lineActions.close(); cs.playing(playing); if (here()) drawPlay(); }, signal: playerStop.signal });
      // Seeking his phone's originals is slow: the light copy takes over once the server has made it.
      if (!s.take.proxyUrl) watchProxy({ takeId: s.take.id, ask: calls.proxy, use: (url) => swapSource(video, url, bindingSignal), signal: bindingSignal });
    }
  }
  async function load() {
    const got = await loadEdit(api, id);
    if (!alive) return;
    s = screenState(got);
    if (s.mode === 'ready') { if (!doc || !$('#e-doc')) showEdit(); else { rebuild(); drawEdit(); } } else showStatePage();
  }
  // The hints are read once the screen is up; a 404 means the switch was turned off meanwhile (no panel), any other failure is said in the head.
  function loadPace() {
    calls.pacing(id).then((answer) => { if (here()) { pace = answer; drawPace(); } }).catch((err) => {
      if (here() && err?.status !== 404) { set({ headError: fmt(E.failed, { why: why(err) }) }); drawHead(); }
    });
  }
  // "Keep as it is": one of three choices for one hint, saved on the server; the list is read again so the next hint fills it.
  async function keepHint(key, reason) {
    if (!pace?.canWrite || paceState.busyKey) return;
    paceState = { busyKey: key, error: '' }; drawPace();
    try {
      await calls.dismissPacing(id, key, reason);
      // saved: if the list cannot be read again, this hint just leaves it
      pace = await calls.pacing(id).catch(() => ({ ...pace, hints: pace.hints.filter((h) => h.key !== key) }));
      paceState = { busyKey: null, error: '' };
    } catch (err) {
      const failed = keepFailure(err); // a 404: the switch went off or the hint is gone, so read the list again
      if (failed.reread) pace = await calls.pacing(id).catch(() => pace);
      paceState = { busyKey: null, error: lostReply(err) ? WRITE.unknown : failed.error };
    }
    if (here()) drawPace();
  }
  function loadWave(takeId, tries) {
    calls.waveform(takeId).then((r) => { if (here() && s.take.id===takeId) { set({ peaks: r?.peaks ?? null }); drawTimeline(); } }).catch((err) => {
      if (err?.status === 429 && tries < 3 && here()) setTimeout(() => loadWave(takeId, tries + 1), 1500); // another clip is being read
    });
  }

  // ---- changes: one at a time, each with the newest rev ----
  /** The video of several takes changed: its order, its preview file, or whether it is one at all. */
  function rollMoved(before) {
    const [was, is] = [before?.roll, s.take?.roll];
    if (was?.sig !== is?.sig) {
      fx.close(); lineActions.close(); // their words were counted in the old order
      set({ sel: null, focusLine: null, anchor: null, range: null, offer: null, peaks: null, dockOpen: false });
    }
    const redraw = !was !== !is || was?.state !== is?.state || was?.url !== is?.url;
    if (redraw) { player?.stop(); playerStop?.abort(); set({ playing: false }); drawPlayer(); bindPlayer(); drawPlay(); }
    if (redraw || was?.sig !== is?.sig) loadWave(s.take.id, 0);
  }
  /** A new answer of GET .../takes (the preview of several takes is made, or could not be). */
  function takeIn(takes) {
    if (!here() || s.mode !== 'ready' || JSON.stringify(takes?.roll) === JSON.stringify(s.raw.takes?.roll)) return; // the same answer: nothing to draw
    const before = s.take;
    s = screenState({ ...s.raw, takes });
    if (s.mode !== 'ready') { showStatePage(); return; }
    rebuild();
    if (before.roll || s.take.roll) rollMoved(before);
    drawEdit();
  }
  const applyDraft = (draft, unchanged = false) => {
    set({ unchanged });
    const before = s.take;
    s = withDraft(s, draft);
    rebuild();
    rolls.check();
    if (s.take && (before?.roll || s.take.roll)) return rollMoved(before);
    if (s.take && playerTakeId && playerTakeId !== s.take.id) {
      player?.stop(); playerStop?.abort();
      const video = $('#e-video');
      set({sel:null,focusLine:null,anchor:null,peaks:null,dockOpen:false});
      if (video) {
        const source = s.take.proxyUrl ?? s.take.url;
        if (ownFile(source)) { video.src = source; video.removeAttribute('poster'); }
        else { video.removeAttribute('src'); video.load(); }
        bindPlayer(); loadWave(s.take.id,0);
      }
    }
  };
  // A failure stays in `ui.fails` ({ task, step }) until it is dealt with: Retry sends the tasks again on the newest rev, Dismiss puts it away, a Reset or a
  // reload brings the server's truth. A later change that is saved never wipes it. `task` is null when sending again would be wrong (`retry: false`: Reset asks
  // first; a refusal because his words changed; a step that is not a change); `step` marks what is not a change (Next: Post, cleanup).
  const fail = (f) => set({ fails: [...ui.fails, f] });
  const readAgain = () => calls.editor(id).then(applyDraft).catch(() => {});
  const pressing = pressWatch(document, stop.signal);
  // `mark` names the change for Undo: the last change queued in front of it (`lastMark`), and whether it failed (`failedMarks`). Retry sends the same mark again.
  const failedMarks = new WeakSet();
  let lastMark = null;
  // `readOnly`: it asks and changes nothing (Compare, Suggest): its failure is told where it was asked, never counted as a lost change, and Undo ignores it.
  function run(task, { onError, retry = true, words = null, mark = {}, track = true, readOnly = false } = {}) {
    if (!readOnly) waiting += 1; // a question is not a change of his: leaving does not wait for it
    if (track && !readOnly) lastMark = mark;
    return queue.add(async () => {
      failedMarks.delete(mark); // sent again by Retry: it may be saved by now
      // The page may be gone (he chose Leave anyway): the change is still sent; only the drawing and the messages need the page.
      if (here() && !readOnly) { set({ saving: true, docError: '', headError: '' }); drawTop(); } // a question saves nothing: no "Saving" over what the chip says
      try {
        await task();
      } catch (err) {
        if (readOnly) { if (here() && err?.status === 409) await readAgain(); return; } // the edit moved on: the screen shows what the server holds
        failedMarks.add(mark);
        if (!here()) return;
        // The server answered (an integer status) only when it really refused. Anything else (a lost reply, a throw while drawing after the save)
        // may have been saved: the draft is read again, and nothing is ever sent again by itself.
        const answered = Number.isInteger(err?.status);
        const wordsChanged = err?.message === E.staleWords;
        if (wordsChanged) set({ staleWords: true });
        // Another screen saved a version (draft-follow.js): the step counted with what the video held before, so it is not offered again.
        const elsewhere = err?.status === 409 && /changed on another screen/i.test(err?.message ?? '');
        if (!answered || lostReply(err) || elsewhere || (err?.status === 409 && /changed in another window|revision/i.test(err?.message ?? ''))) await readAgain();
        if (!here()) return;
        if (!answered || lostReply(err)) {
          set({ unsure: true });
          if (onError) set({ headError: WRITE.unknown });
          else set({ docError: WRITE.unknown });
          return;
        }
        if (onError?.(err)) { fail({ task: null, step: true, notChange: true }); return; }
        set({ docError: fmt(E.failed, { why: why(err) }) });
        fail({ task: retry && !wordsChanged && !elsewhere ? task : null, step: wordsChanged, words, mark });
      } finally {
        if (lastMark === mark) lastMark = null;
        if (pressing()) await pressing(); // never draws a button away under his finger
        if (here()) { set({ saving: false }); drawEdit(); }
      }
    }).finally(() => { if (!readOnly) waiting -= 1; });
  }
  // The server refuses every change on a draft made on an older version, so none is sent: only Reset works (the buttons are off too).
  const presses = editPresses();
  const allow = createWriteGuard();
  const blocked = () => {
    if (!s?.draft.stale) return false;
    set({ headError: E.resetFirst }); drawHead();
    return true;
  };
  const lineActions = createLineActions({getState:()=>s,select:$,request:(step,body)=>calls.lineAction(id,step,body),
    save:(draft)=>applyDraft(draft),queue:(task,opts)=>run(task,opts),stopMain:()=>{ fx.playerPressed(); player?.stop(); },signal:stop.signal,root:view});
  // A fixed command (a look, a speed, a caption style) sent again later could undo a newer choice: no Retry for it.
  // The command in the takes' own numbers, worked out at the click: a later change of the video's order cannot shift it.
  const wire = (command) => {
    try { return rolls.wire(command); } catch (err) { set({ docError: err.message, offer: null }); drawDoc(); return null; }
  };
  const send = (command, after) => {
    const list = blocked() ? null : wire(command);
    return list ? run(async () => { applyDraft(await calls.commands(id, s.draft.rev, list)); after?.(); }, { retry: false }) : undefined;
  };
  // Effects on his footage (words -> effect -> adjust, seen live in the player): fx.route.js, saved through `send`.
  const fx = createEffects({ root: view, api: door, video: rolls.video, place: rolls.place, contentId: id, signal: stop.signal, state: () => ({ s, doc, clock }), send, onNotes: () => { drawHead(); drawDoc(); }, onOpen: () => { cs.close({ focus: false }); past.close(); } });
  // Captions and sound: the two slips under the player, their panel, the "On screen" row and the caption on the player (capsound.route.js). `make` works the
  // command out in the queue's turn, on the newest draft.
  const change = (make, after) => blocked() || run(async () => { const c = make(); if (!c) return; applyDraft(await calls.command(id, s.draft.rev, c)); after?.(); }, { retry: false });
  const cs = createCapSound({ root: view, api: door, id, signal: stop.signal, state: () => ({ s, doc, clock, dock: doc && dockAt() }), change,
    player: { now: () => rolls.video()?.currentTime ?? 0, play: () => { if (!ui.playing) player?.toggle(); }, stop: () => { fx.playerPressed(); player?.stop(); }, seek: (t) => player?.seek(t) },
    openSentence: (k) => { if (!ui.dockOpen || ui.focusLine !== k) { set({ dockOpen: false }); chooseLine(k, { open: true }); } $(`.ln[data-line="${k}"]`)?.scrollIntoView({ block: 'nearest' }); }, onOpen: () => { fx.close(); past.close(); } });
  const loose = createLoose({ state: () => ({ s, doc }), keep: (lineId) => calls.looseFine(id, lineId), send, draw: () => { if (here()) drawDoc(); }, time: (k) => $(`.ln[data-line="${k}"] [data-goline]`), why: (err) => (lostReply(err) ? WRITE.unknown : fmt(E.failed, { why: why(err) })) }); // the slip under a sentence that leans on a cut one
  // Undo, Redo and "What changed" with its way back.
  const past = createChanges({ root: view, api: door, calls, id, signal: stop.signal, state: () => ({ s, doc }), run, blocked, apply: applyDraft, readAgain, flush: () => { fx.flush(); cs.flush(); }, mark: () => lastMark, failed: (m) => failedMarks.has(m),
    skipped: () => set({ headError: E.undoSkipped }), travelled: () => set({ fails: ui.fails.map((f) => ({ ...f, task: null })) }), onOpen: () => { fx.close(); cs.close({ focus: false }); } });
  // A word click is worked out at once on what the screen shows (the server's document and the cuts waiting). A cut or a restore shows at once and is sent in its
  // turn on the newest rev; its answer replaces the prediction. Refused, or no reply: only its own prediction goes, and the screen is what the server holds.
  function sendCut(command) {
    const list = wire(command);
    if (!list) return undefined;
    const entry = entryOf(command);
    const words = new Set(command.ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k)));
    set({ offer: null, docError: '' });
    pending = addPending(pending, entry); showPending(); drawShown();
    return run(async () => {
      if (!hasPending(pending, entry)) { pending = addPending(pending, entry); showPending(); drawShown(); } // sent again by Retry: shown again
      try {
        const draft = await calls.commands(id, s.draft.rev, list);
        pending = dropPending(pending, entry);
        applyDraft(draft);
        // saved: an older failure on the same words is out of date now, and Retry must never put it back over this one
        set({ fails: ui.fails.filter((f) => !f.words || ![...f.words].some((i) => words.has(i))) });
      } catch (err) {
        pending = dropPending(pending, entry); showPending();
        throw err;
      }
    }, { words, mark: entry });
  }
  const wordStep = (pick) => {
    if (blocked()) return;
    const r = pick();
    if (r?.command) return r.command.type === 'words.cut' ? sendCut(r.command) : send(r.command); // only a cut or a restore of words is shown at once and queued; a sentence left out or put back waits for the server
    if (r?.offer) set({ offer: r.offer, docError: '' });
    if (r?.error) set({ docError: r.error, offer: null });
    drawDoc();
  };
  const cleanup = () => {
    if (blocked() || ui.cleanupBusy || !s.cleanup) return;
    const undo = s.cleanup.applied;
    if (undo ? !s.cleanup.canUndo : !s.cleanup.canRun) return;
    set({ cleanupBusy: true }); drawHead();
    return run(async () => {
      const result = await (undo ? calls.undoCleanup : calls.cleanup)(id, s.draft.rev);
      applyDraft(result.draft, result.unchanged === true);
    }, { onError: (err) => { set({ headError: why(err) }); return true; } })
      .finally(() => { if (here()) { set({ cleanupBusy: false }); drawHead(); } });
  };
  // Reset takes away the draft's changes and its undo history, so it asks first (a native dialog that names the loss). Cancel is the default and sends nothing.
  const askReset = () => { if (ui.resetBusy) return; set({ resetAsk: true }); drawDialog(); };
  const stayReset = () => { set({ resetAsk: false }); drawDialog(); $('[data-reset]')?.focus(); };
  // The answer is yes. resetBusy is cleared inside the task, so the redraw after it (done or failed) gives the button back.
  const reset = () => {
    if (ui.resetBusy) return;
    set({ resetAsk: false, resetBusy: true }); drawDialog();
    if (ui.damaged) return resetDamaged();
    drawBands();
    return run(async () => {
      try { applyDraft(await calls.reset(id, s.draft.rev)); set({ staleWords: false, offer: null, fails: [], unsure: false }); } finally { set({ resetBusy: false }); }
    }, { retry: false }).finally(() => { if (here()) sensibleFocus(); }); // the yes button and the Reset band are gone
  };
  // The draft cannot be read, so there is no screen yet: reset it with the revision the server named, then open the edit. `damaged` is cleared only once
  // the edit has opened. When the reset worked but the opening failed, the page offers Reload (never a second Reset: the old rev is gone).
  async function resetDamaged() {
    set({ damagedError: '' }); drawDamaged();
    try {
      if (!ui.damaged.reset) { await calls.reset(id, ui.damaged.rev); set({ damaged: { ...ui.damaged, reset: true } }); }
      await load();
      set({ damaged: null, resetBusy: false });
      if (here()) sensibleFocus();
    } catch (err) {
      if (!here()) return;
      set({ resetBusy: false, damagedError: lostReply(err) ? WRITE.unknown : fmt(E.failed, { why: why(err) }) });
      drawDamaged();
    }
  }
  const reloadDamaged = () => { if (ui.resetBusy || !ui.damaged) return; set({ resetBusy: true }); return resetDamaged(); };
  // The question when he leaves with a change not saved (the router's leave guard asks it). Stay keeps the page; Leave anyway goes, and what was queued is still sent.
  const asker = askLeave();
  // Only a change of his counts: a refused Next or Clean up changed nothing in the draft (`notChange`).
  const lostChanges = () => ui.fails.filter((f) => !f.notChange).length + (ui.unsure ? 1 : 0);
  const unsaved = () => waiting + lostChanges() + fx.unsaved() + cs.unsaved();
  // A save that is only on its way is waited for first: when it lands within LEAVE_WAIT_MS there is nothing to ask.
  const mayLeave = async () => {
    fx.flush(); cs.flush();
    if (lostChanges() === 0) await Promise.race([queue.add(async () => {}), new Promise((done) => { setTimeout(done, LEAVE_WAIT_MS); })]);
    if (!here() || unsaved() === 0) return true;
    set({ leaveAsk: true, resetAsk: false });
    drawDialog();
    return asker.ask('leave');
  };
  const answerLeave = (yes) => { asker.answer(yes); set({ leaveAsk: false }); if (here()) drawDialog(); };
  const resetClick = (d) => {
    if ('reset' in d) askReset();
    else if (d.resetDo === 'cancel') stayReset();
    else if (d.resetDo === 'go') { if (allow('reset')) reset(); }
    else if ('reload' in d) { if (allow('reload')) reloadDamaged(); }
    else if ('leaveDo' in d) answerLeave(d.leaveDo === 'go');
    else return false;
    return true;
  };
  // The real control the focus goes to when a button that had it goes away (Retry, Dismiss, the yes of the Reset question): the focused sentence's first word, else Play.
  const sensibleFocus = () => ($(`.ln[data-line="${ui.focusLine}"] [data-w]`) ?? $('#e-vplay'))?.focus({ preventScroll: true });
  const retryFailed = (button) => {
    const retried = ui.fails.filter((f) => f.task);
    if (!retried.length) return;
    const had = button && document.activeElement === button;
    set({ fails: ui.fails.filter((f) => !f.task) }); drawTop(); // at once: a second press finds nothing to send again
    if (had) sensibleFocus();
    return Promise.all(retried.map((f) => run(f.task, { words: f.words, mark: f.mark })));
  };
  const dismissFailed = (button) => {
    const had = button && document.activeElement === button;
    set(afterDismiss(chip().key, ui)); drawTop(); // only the message that shows goes; the next one (if there is one) shows now
    if (had) sensibleFocus();
  };
  // Preview this section: a few seconds of his edit from the focused sentence, asked in the queue's turn (after every
  // earlier click is saved, so the newest rev). The last good section stays in view while the new one is made.
  const previewSection = () => {
    if (ui.win.phase === 'making' || blocked()) return;
    fx.playerPressed(); player?.stop(); // an effect playing round and round would talk over the section
    const from = startHint(doc, clock, ui.focusLine);
    const kept = ui.win.preview;
    set({ win: { ...ui.win, phase: 'making', from, why: '' } }); drawWin();
    queue.add(() => (here() ? askWindow({
      ask: () => calls.windowPreview(id, s.draft.rev, from), job: calls.job, from, kept, signal: stop.signal,
      onState: (win) => { set({ win }); if (here()) drawWin(); },
    }) : undefined));
  };
  // Next decides when its turn in the queue comes, after every click and a running AI pass are saved, so a change
  // made just before never skips the "needs a new OK" step on an approved or scheduled video.
  function next(confirmed) {
    if (ui.nextBusy || blocked()) return;
    set({ nextStep: 'edit', nextBusy: true }); drawHead();
    fx.flush(); cs.flush(); fx.playerPressed(); player?.stop(); lineActions.close();
    run(async () => {
      // A change before this that failed, or whose answer never came, is not in the draft: nothing is applied over it. The chip keeps Retry and Dismiss.
      if (lostChanges()) { set({ headError: chip().retry ? E.nextBlocked : E.nextBlockedDismiss }); return; }
      if (applyStep({ dirty: s.draft.dirty, approved: s.approved, scheduled: s.scheduled, confirmed }) === 'warn') { set({ nextStep: 'warn' }); return; }
      const to = nextTarget({ dirty: s.draft.dirty, approved: s.approved }); // before the apply: after it the draft is clean
      await calls.apply(id, s.draft.rev);
      if (here()) window.location.hash = `#/${to === 'post' ? 'post' : 'review'}/${encodeURIComponent(id)}`;
    }, { onError: (err) => { set({ headError: why(err) }); return true; } }).finally(() => {
      set({ nextBusy: false });
      if (!here()) return;
      drawHead();
      if (ui.nextStep === 'warn') focusInPlace($('[data-next="cancel"]')); // never the yes: a second Enter must not apply
    });
  }

  /** The question of Next is put away: nothing is sent, the focus goes back to Next. */
  const keepEditing = () => { set({ nextStep: 'edit' }); drawHead(); $('#e-next')?.focus(); };

  // ---- clicks ----
  const result = (r) => {
    if (!r) return;
    if (r.command) { set({ offer: null }); return send(r.command); }
    if (r.offer) set({ offer: r.offer, docError: '' });
    if (r.error) set({ docError: r.error, offer: null });
    drawDoc();
  };
  // The arrow keys move between sentences without opening the dock; a press on a sentence's time opens it there, and a second press on the same one closes it.
  const chooseLine = (k, { open = false } = {}) => {
    const line = doc.lines[k];
    if (!line) return;
    const ins = line.inserts[0] ? doc.inserts[line.inserts[0] - 1] : null;
    set({ focusLine: k, sel: ins ? { insertFrom: ins.fromWord } : { line: k }, dockOpen: open ? !(ui.dockOpen && ui.focusLine === k) : ui.dockOpen });
    lineActions.focusLine(line.id);
    drawDoc(); drawTimeline();
  };
  // On a small screen the player is a thumbnail that stays in view; a press on it makes it large (to judge a cut) and a second press puts it back. The page keeps the state in the DOM only.
  const zoomPlayer = (btn) => {
    const big = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(big));
    const p = vzoomParts(big);
    btn.setAttribute('aria-label', p.label);
    btn.innerHTML = String(p.icon);
    $('#e-preview')?.classList?.toggle('big', big);
  };
  const closeDock = () => {
    const k = ui.focusLine;
    set({ dockOpen: false });
    lineActions.close();
    drawDoc(); drawTimeline();
    $(`.ln[data-line="${k}"] [data-goline]`)?.focus({ preventScroll: true }); // the focus goes back to the sentence that had the dock
  };
  // Keep independent words and ranges usable while a change saves. Louder and Quieter are never locked: each press is one step.
  view.addEventListener('click', (ev) => {
    const own = ev.target.closest('button');
    if (own && !own.disabled && resetClick(own.dataset)) return;
    if (!s || s.mode !== 'ready' || !doc) return clickState(ev);
    const t = ev.target.closest('button, [data-ins], [data-seek], [data-fx], [data-capline]');
    if (!t || t.disabled) return;
    if ('travel' in t.dataset && t.getAttribute('aria-disabled') === 'true') return; // Undo or Redo that is off (aria-disabled keeps the focus)
    const d = t.dataset;
    const key = focusKey(t);
    if (key && ('w' in d || d.place || d.look || d.speed || d.cap || d.undo === 'ins' || d.offer === 'drop' || d.looseback || d.loosefine)) {
      const target = d.look || d.speed || d.undo === 'ins' ? JSON.stringify(ui.sel) : '';
      const lock = key + target;
      if (!('w' in d) && !allow(lock)) return;
      const focused = document.activeElement === t;
      return presses.run(lock, 'w' in d ? null : t, () => clickEdit(ev, t)).then(() => { // a word's button is not switched off: it keeps the focus
        if (focused && here() && document.activeElement === document.body) focusTarget(view, key)?.focus({ preventScroll: true });
      });
    }
    if ((t.id === 'e-cleanup' || t.id === 'e-next' || d.pdismiss)
        && !allow(t.id || d.pdismiss)) return;
    return clickEdit(ev, t);
  }, { signal: stop.signal });

  // The bar over a drag's words: Cut / Keep sends ONE command for all of them (so one Undo takes it back); Clear puts the selection away.
  function selectionPress(what) {
    const range = ui.range;
    set({ range: null });
    if (what === 'apply' && range) wordStep(() => selectionCommand(doc, range)); else drawDoc();
    if (range) $(`[data-w="${range.to}"]`)?.focus({ preventScroll: true });
  }
  const select = (range) => { set({ range, anchor: range?.from ?? ui.anchor }); drawDoc(); if (range) $(`[data-w="${range.to}"]`)?.focus({ preventScroll: true }); };
  const dragging = createPointerSelect({
    root: view,
    onMove: (range) => { for (const w of view.querySelectorAll?.('.tx .w.sel') ?? []) w.classList.remove('sel'); for (const i of selectionOf(doc, range).words) $(`.tx [data-w="${i}"]`)?.classList.add('sel'); },
    onDone: (range) => select(selectionOf(doc, range).mode ? range : null),
    signal: stop.signal,
  });

  function clickEdit(ev, t) {
    const d = t.dataset;
    if (fx.click(ev, t) || cs.click(ev, t) || lineActions.click(d)) return;
    if ('pseek' in d) {
      fx.playerPressed();
      const hint = pace?.hints.find((h) => h.key === d.pseek);
      const at = hint ? seekTimeFor(doc, clock, hint) : null;
      if (at === null) { paceState = { busyKey: null, error: STRINGS.pacing.notInVideo }; drawPace(); } else player?.seek(at);
      return;
    }
    if ('pdismiss' in d) return keepHint(d.pdismiss, d.reason);
    if (d.sel === 'fx') { const range = ui.range; set({ range: null }); drawDoc(); return fx.openRange(range, ev.detail === 0); }
    if (d.sel) return selectionPress(d.sel);
    if ('w' in d) {
      const i = Number(d.w);
      if (ui.range) set({ range: null });
      const anchor = ui.anchor;
      const range = ev.shiftKey && anchor !== null;
      set({ focusLine: doc.words[i]?.line ?? ui.focusLine, anchor: range ? anchor : i });
      return wordStep(() => (range ? rangeCommand(doc, anchor, i) : toggleWord(doc, i)));
    }
    if (d.looseback || d.loosefine) return loose.press(d);
    if (d.offer) { const offer = ui.offer; set({ offer: null }); if (d.offer === 'drop' && offer) return send(offer.command); else drawDoc(); return; }
    if ('ins' in d) { const ins = doc.inserts[Number(d.ins) - 1]; if (ins) { set({ sel: { insertFrom: ins.fromWord }, focusLine: doc.words[ins.fromWord]?.line ?? null, dockOpen: true }); drawDoc(); drawTimeline(); } return; }
    if ('goline' in d) return chooseLine(Number(d.goline), { open: true });
    if (d.dock === 'close') return closeDock();
    if (d.tab) { set({ tab: d.tab }); drawDoc(); $(`[data-tab="${d.tab}"]`)?.focus(); return; }
    if (d.look) {
      const r = lookCommand(doc, selected(), d.look);
      if (r?.command?.type === 'insert.set') { return send(r.command, () => set({ sel: { insertFrom: r.command.fromWord } })); }
      if (r?.command) { const k = doc.words[r.command.fromWord]?.line; return send(r.command, () => set({ sel: { line: k } })); }
      if (r?.error) { set({ docError: r.error }); drawDoc(); }
      return;
    }
    if (d.speed) {
      const r = speedCommand(doc, selected(), d.speed === 'normal' ? null : Number(d.speed));
      if (r?.command) return send(r.command);
      else if (r?.error) { set({ docError: r.error }); drawDoc(); }
      return;
    }
    if (d.undo === 'ins') { const sel = selected(); const ins = sel?.insert && doc.inserts[sel.insert - 1]; if (ins) return result(lookCommand(doc, sel, 'none')); return; }
    if (d.cap) return change(() => captionLook(d.cap, captionStyle(s.pkg, s.raw.settings)));
    // Editor 3a + 3b: caption place and sound levels, each worked out in the queue's turn (on the newest draft).
    if (d.place) return blocked() || run(async () => { const c = placeCommand(d.place, s.place); if (c) applyDraft(await calls.command(id, s.draft.rev, c)); }, { retry: false });
    if (d.mix) { const [ch, dir] = d.mix.split('-'); return blocked() || run(async () => { const c = mixCommand(s.mix, ch, dir); if (c) applyDraft(await calls.command(id, s.draft.rev, c)); }, { retry: false }); }
    if ('seek' in d) { fx.playerPressed(); const box = t.getBoundingClientRect(); player?.seek(((ev.clientX - box.left) / box.width) * s.take.seconds); return; }
    if (d.travel) return past.travel(d.travel);
    if ('retry' in d) return retryFailed(t);
    if ('dismiss' in d) return dismissFailed(t);
    if (d.next) { if (d.next === 'confirm') next(true); else keepEditing(); return; }
    if (t.id === 'e-cleanup') {
      set({ moreOpen: false }); // pressing an entry puts the menu away; the focus goes to its title (the entry is hidden now)
      $('.emore')?.removeAttribute('open');
      return cleanup()?.finally(() => {
        if (here() && document.activeElement === document.body) $('#e-more')?.focus({ preventScroll: true });
      });
    }
    if (t.id === 'e-vzoom') return zoomPlayer(t);
    if (t.id === 'e-play' || t.id === 'e-vplay') { lineActions.close(); fx.playerPressed(); return player?.toggle(); }
    if (t.id === 'e-next') return next(false);
    if (t.id === 'e-winbtn') return previewSection();
  }

  function clickState(ev) {
    if (upload.click(ev)) return;
    if (ev.target.closest('[data-check]')) load().catch((err) => { if (here()) upload.fail(fmt(E.loadFailed, { why: why(err) })); });
  }
  view.addEventListener('change', async (ev) => {
    // His tick ("This is me, or I have the person's written consent") is the only source of voice_consent.
    if (ev.target.id === 'e-action-line') { lineActions.focusLine(ev.target.value); return; }
    upload.change(ev);
  }, { signal: stop.signal });

  // `toggle` does not bubble: the head is drawn again with every cut, so the page remembers whether More is open.
  view.addEventListener('toggle', (ev) => { if (ev.target?.classList?.contains('emore')) set({ moreOpen: ev.target.open === true }); }, { signal: stop.signal, capture: true });

  // Esc closes a modal dialog by itself; the question is answered "Cancel" instead, so the page and the dialog agree (as on the Record screen).
  view.addEventListener('cancel', (ev) => {
    if (ev.target.id === 'e-reset-dialog') { ev.preventDefault(); stayReset(); }
    if (ev.target.id === 'e-leave-dialog') { ev.preventDefault(); answerLeave(false); }
  }, { signal: stop.signal, capture: true });

  // ---- keys: Up/Down move between sentences, Space plays (unless a word or button has focus), Ctrl+Z undo, Ctrl+Shift+Z redo ----
  document.addEventListener('keydown', (ev) => {
    if (!here() || !doc || ev.isComposing || ev.altKey || ui.resetAsk || ui.leaveAsk) return; // behind the open Reset question no key acts
    if (ev.key === 'Escape' && ui.nextStep === 'warn') { ev.preventDefault(); keepEditing(); return; }
    if (ev.key === 'Escape' && ui.range) { ev.preventDefault(); dragging.cancel(); select(null); return; }
    if (fx.key(ev) || cs.key(ev) || past.key(ev)) return;
    if (ev.key === 'Escape' && ui.dockOpen && !$('.emore[open]')) { ev.preventDefault(); closeDock(); return; }
    if (ev.key === 'Escape') { const open = $('.emore[open]'); if (open) { ev.preventDefault(); open.removeAttribute('open'); open.querySelector('summary')?.focus(); return; } }
    if (ev.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const ctrl = ev.ctrlKey || ev.metaKey;
    if (ctrl && (ev.key === 'z' || ev.key === 'Z')) { ev.preventDefault(); if (!ev.repeat) past.travel(ev.shiftKey ? 'redo' : 'undo'); return; }
    if (ctrl) return;
    if (ev.key === ' ') {
      if (ev.target.closest?.(OWN_SPACE)) return; // a focused word or button: Space presses it (Tab + Space cuts a word)
      ev.preventDefault(); lineActions.close(); fx.playerPressed(); player?.toggle(); return;
    }
    if (ev.shiftKey && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft')) {
      const here0 = ev.target.closest?.('[data-w]');
      const start = ui.range ?? (here0 ? { from: Number(here0.dataset.w), to: Number(here0.dataset.w) } : null);
      if (!start) return;
      ev.preventDefault();
      const moved = stepRange(doc, start, ev.key === 'ArrowRight' ? 1 : -1);
      select(selectionOf(doc, moved).mode ? moved : null);
      return;
    }
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !ev.target.closest?.('#e-fx, #e-cs, #e-changes')) {
      const lines = visibleLines(doc, ui.tab).filter((l) => l.kind !== 'retake');
      if (!lines.length) return;
      ev.preventDefault();
      const at = lines.findIndex((l) => l.k === ui.focusLine);
      const nextLine = at < 0 ? lines[0] : lines[Math.max(0, Math.min(lines.length - 1, at + (ev.key === 'ArrowDown' ? 1 : -1)))];
      chooseLine(nextLine.k);
      $(`.ln[data-line="${nextLine.k}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }, { signal: stop.signal });

  // The page asks before it is left (in the app: the router's leave question; closing the tab: the browser's) while a change is on its way, failed, or not confirmed.
  const unguard = guardUnsaved({ register: leaveGuard.set, count: unsaved, ask: mayLeave, win: window });

  // The cleanup goes back at once and the edit loads after: leaving mid-load must not draw into the next screen.
  view.innerHTML = STATE_PAGE;
  root = view.firstElementChild;
  load().catch((err) => {
    if (!alive || !view.contains(root)) return;
    // A saved draft the server cannot read (409 with details { rev, resettable }): Reset is on offer, not a dead end.
    const rev = err?.status === 409 && err.details?.resettable === true ? err.details.rev : null;
    if (Number.isSafeInteger(rev)) { set({ damaged: { rev } }); drawDamaged(); return; }
    view.innerHTML = plainPage(fmt(E.loadFailed, { why: why(err) }));
  }).finally(() => {
    if (alive) view.removeAttribute('aria-busy');
  });
  return () => { alive = false; asker.answer(false); unguard(); player?.stop(); playerStop?.abort(); if (poll) clearInterval(poll); stop.abort(); };
}
