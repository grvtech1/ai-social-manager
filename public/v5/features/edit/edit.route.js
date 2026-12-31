// App v5 P1C (PR C4): the Edit screen (#/edit/<contentId>). Browser only: loads the existing API answers, draws the pure
// views and wires clicks and keys. Every change goes to the server's editor draft one at a time (in order, each with the
// newest rev); Next applies the draft as a new version and opens Check (Post, when nothing changed and it was approved already). No style attribute is ever
// written: timeline positions are SVG attributes made by the views.
import { api } from '../../../v2/core/dom.js';
import { getJobs } from '../../../v2/core/jobs.js';
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { platformRows } from '../post/post.model.js';
import { loadEdit, editApi } from './edit.api.js';
import { screenState, withDraft, nextTarget, readiness } from './edit.data.js';
import { nextAsk } from './next.model.js';
import { createMaking } from './making.route.js';
import { buildDoc, lookCommand, summaryOf } from './doc.model.js';
import { lengthText, promiseText } from './clock.model.js';
import { createClock } from './clock.route.js';
import { speedCommand } from './speed.model.js';
import { createLineActions } from './edit.line-actions.js';
import { WRITE } from '../../strings/en.write.js';
import { FIRST } from '../../strings/en.first.js';
import { createWriteGuard, lostReply } from '../../core/write-guard.js';
import { createQueue, editPresses, pressWatch } from './edit.queue.js';
import { createLoose } from './loose.route.js';
import { redraw } from './doc.redraw.js';
import { linesOf, renamed } from './line-names.model.js';
import { entryOf, addPending, dropPending, hasPending, replay } from './pending.model.js';
import { diffDocView, applyOps } from './doc.patch.js';
import { createQuestions } from './edit.questions.js';
import { createFirst } from './first.route.js';
import { guardUnsaved } from '../record/leave.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { isLaptopHost } from '../../../v2/shared/laptop-host.js';
import { docView } from './doc.view.js';
import { timelineView } from './timeline.view.js';
import { dockView, dockLine } from './dock.view.js';
import { createCut, sentenceAt } from './cut.route.js';
import { shotsOf } from './cut.model.js';
import { previewMetaView, sideView, vzoomParts } from './preview.view.js';
import { createPlayerPart } from './player.route.js';
import { windowParts } from './window.view.js';
import { createSection } from './window.route.js';
import { editTopView, editHeadView, bandsView, statePageView, summaryText, editSkeleton } from './edit.view.js';
import { chipOf, failureOf, afterDismiss } from './status.model.js';
import { setsOf, stillLost, whatOf } from './lost.model.js';
import { paintStatus } from './status.view.js';
import { pacingView } from './pacing.view.js';
import { keepFailure, seekTimeFor } from './pacing.model.js';
import { focusKey, focusTarget, mixCommand, placeCommand } from './controls.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { createUploadPart } from './edit.upload.route.js';
import { createNoWords } from './nowords.route.js';
import { createAddPart } from '../add/add.part.js';
import { createEffects } from './fx.route.js';
import { createCapSound } from './capsound.route.js';
import { rollApi } from './roll.door.js';
import { createFaceLook } from './edit.face.js';
import { createRollPart, rollWait } from './roll.route.js';
import { mostAtOnce } from './roll.plan.model.js';
import { captionStyle, lookCommand as captionLook } from './cap.model.js';
import { effectsHead } from './fx.tags.view.js';
import { createChanges } from './changes.route.js';
import { createOver } from './over.route.js';
import { createHisStage } from './his.stage.js';
import { createAsk } from './ask.route.js';
import { askEntry } from './ask.view.js';
import { isOver } from './over.model.js';
import { createPlayOnly } from './play.only.js';
import { createPlayPart } from './play-part.route.js';
import { createOpenings } from './openings.route.js';
import { createArrival } from './at.route.js';
import { touchedWords } from './touched.model.js';
import { createWords } from './words.route.js';
import { isQuiet } from './words.model.js';

const E = STRINGS.edit;
const ID = /^[\w-]{1,80}$/;
const WAIT_POLL_MS = 15_000;
const OWN_SPACE = 'button, summary, a, input, textarea, select, [role="button"], [contenteditable="true"]'; // Space belongs to these
const why = (err) => [String(err?.message ?? err).replace(/^Command \d+ of \d+ failed: /, ''), err?.hint].filter(Boolean).join(' '); // the place in a list of commands is nothing to him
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
  // The page before an edit exists (his videos are added there, or the app waits for his words): edit.upload.route.js.
  const laptop = isLaptopHost(window.location.hostname);
  const upload = createUploadPart({ calls, id, add: createAddPart, laptop, redraw: () => { if (here() && s?.mode !== 'ready') showStatePage(); }, reload: () => load() });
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
  let touched = null; // the words the last change was about: "Play what changed"
  let docDrawn = null; // what the transcript on the page was drawn from { slot, args }: the next draw changes only what differs (doc.patch.js)
  let waiting = 0; // changes asked for and not settled: the page asks before it is left while there is one
  let ui = { tab: 'all', sel: null, focusLine: null, anchor: null, offer: null, said: null, lost: null, headError: '', saving: false, cleanupBusy: false, unchanged: false,
    nextStep: 'edit', nextAsk: null, nextBusy: false, resetBusy: false, staleWords: false, peaks: null,
    fails: [], unsure: false, resetAsk: false, leaveAsk: false, damaged: null, damagedError: '', range: null, moreOpen: false, dockOpen: false };
  const set = (patch) => { ui = { ...ui, ...patch }; };
  // A step that throws (even while drawing) shows in the head and the steps after it still run.
  const queue = createQueue((err) => {
    if (!here()) return;
    set({ saving: false, headError: fmt(E.failed, { why: why(err) }) });
    drawTop(); drawHead();
  });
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
  const into = (sel, markup, put = (slot, text) => { slot.innerHTML = text; }) => {
    const slot = $(sel);
    if (!slot) return;
    const key = slot.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    put(slot, String(markup));
    if (key) focusTarget(slot, key)?.focus({ preventScroll: true }); // a level button gone off at its limit: its row's other button
  };
  // The top row (with the status chip's persistent nodes) is drawn once; after that only the chip's nodes that differ are written.
  const chip = () => chipOf({ saving: ui.saving, ...failureOf(ui.fails), what: ui.fails.find((f) => !f.step)?.what, unsure: ui.unsure, dirty: s.draft.dirty, stale: s.draft.stale });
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
    summary: first.from() || summaryText(summaryOf(doc)), // the slip of a first edit says what was cut
    first: first.entry(), ask: s.draft.stale ? '' : askEntry(),
    heading: first.model() ? FIRST.heading : undefined,
    effects: effectsHead(doc, fx.notes(), { off: s.raw.settings?.production?.footageEffects === false }),
    next: { step: ui.nextStep, ...ui.nextAsk, busy: ui.nextBusy, quiet: openings.black() || first.black() || ov.black() || ask.black() || spelt.black(), to: nextTarget({ dirty: s.draft.dirty || pending.length > 0, approved: s.approved }) },
    error: ui.headError,
    moreOpen: ui.moreOpen,
    changesOpen: past.isOpen(),
    stale: s.draft.stale,
    finishedVideo: s.draft.finishedVideo,
  })); };
  const drawBands = () => into('#e-bands', bandsView({ files: noWords.row(), staleWords: ui.staleWords || doc.stale || Boolean(s.take.stale), staleVersion: s.draft.stale, carried: s.draft.carried, conflicts: s.draft.conflicts, editExists: s.editExists, renderBlock: s.renderBlock, resetBusy: ui.resetBusy, making: making.line() }));
  const making = createMaking({ api, id, jobs: getJobs(), signal: stop.signal, changed: () => { if (here() && doc) drawBands(); } });
  const postHref = `#/post/${encodeURIComponent(id)}`;
  const chips = () => readiness(platformRows({ ...s.rowsInput, media: { ...s.rowsInput.media, durationS: clock.end } }));
  const lengthNow = () => (first.model() ? '' : lengthText(s.take.recorded ?? s.take.seconds, clock)); // the slip of a first edit says it
  // The side of the player: the length and platform chips.
  const drawMeta = () => { into('#e-pmeta', previewMetaView({ length: lengthNow(), promise: promiseText(s.pkg), chips: chips(), postHref })); player.drawTime(); part.draw(); };
  // The transcript is drawn whole the first time and when more than cuts changed; a cut changes just its words, chips, times and counts (the focus, selection and scroll stay).
  const drawDoc = () => {
    const slot = $('#e-doc');
    if (!slot) return;
    const args = { doc, clock, takes: id, tab: ui.tab, selected: selected(), focusLine: ui.focusLine, locked: s.draft.stale, after: afterOf(), marked: cut.marked() ?? (openings.marked().length ? openings.marked() : ask.marked().length ? ask.marked() : part.marked().length ? part.marked() : spelt.marked().length ? spelt.marked() : ov.chosen()), fxNotes: fx.notes(), over: ov.marks(), caps: cs.slips(), loose: first.asking() ? {} : loose.slips(), first: first.text(), hear: first.hearing(), suggest: !s.approved && !s.draft.stale };
    const ops = docDrawn?.slot === slot ? diffDocView(docDrawn.args, args) : null;
    const patched = ops && applyOps(slot, ops);
    if (patched) { if (docDrawn.rev !== s.draft.rev) lineActions.draw(); } // the sentence tools keep their own history and lock: the draft moved on
    else {
      cs.typing(() => into('#e-doc', docView(doc, args), (el, markup) => redraw(el, markup, { from: docDrawn?.args.doc ?? doc, to: doc })));
      const k = ui.dockOpen ? dockLine(doc, args.selected) : null;
      if (k !== null) lineActions.focusLine(doc.lines[k].id); // the sentence tools are the chosen sentence's
      lineActions.draw(); // the slot is new
    }
    docDrawn = { slot, args, rev: s.draft.rev };
    first.hear.paint(); player.drawn();
  };
  // What sits right under a sentence: the dock of the chosen sentence, and the strip of his cuts (cut.route.js).
  const dockAt = () => (ui.dockOpen ? dockLine(doc, selected()) : null);
  const afterOf = () => {
    const k = dockAt();
    const out = k === null ? {} : { [k]: String(dockView({ doc, selected: selected(), notes: s.draft.insertNotes, fxNotes: fx.notes(), over: { marks: ov.marks(), cards: s.raw.settings?.production?.editorCards === true }, onScreen: cs.dock(k), video: { id: s.id, lines: s.pkg?.takePlan?.lines } })) };
    return [spelt.strip(), cut.strip()].filter(Boolean).reduce((all, strip) => ({ ...all, [strip.k ?? 'top']: `${strip.markup}${all[strip.k ?? 'top'] ?? ''}` }), out);
  };
  const drawTimeline = () => { into('#e-tline', timelineView({ doc, seconds: s.take.seconds, takeId: s.take.id, peaks: ui.peaks, selected: selected(), frame: s.take.frame, over: ov.marks() })); player.drawPlace(); };
  const drawPace = () => { if (pace) into('#e-pace', pacingView({ ...pace, ready: player.ready() && Boolean(s.take?.proxyUrl ?? s.take?.url), stale: s.draft.stale, ...paceState })); };
  const drawEdit = () => { drawTop(); drawHead(); openings.draw(); first.draw(); spelt.draw(); drawBands(); drawPace(); drawMeta(); drawDoc(); drawTimeline(); fx.draw(); ov.draw(); cs.draw(); past.draw(); ask.draw(); his.draw(); };
  // What the screen shows: the server's document with the cuts still waiting predicted on top, in the order they were clicked.
  const showPending = () => {
    doc = replay(truth, pending);
    clock = times.of(doc);
  };
  // The times of the video are the join's own (clock.route.js); they are drawn when they come, never in the middle of a press.
  const times = createClock({ ask: () => calls.plan(id), state: () => ({ s, waiting: pending.length > 0 }), signal: stop.signal,
    changed: async () => { if (pressing()) await pressing(); if (here() && s.mode === 'ready') { showPending(); drawShown(); arrival.look(); } } });
  const rebuild = () => {
    truth = buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules, captionLines: s.captionLines, heardWords: isQuiet(s) ? null : s.heardWords });
    showPending();
  };
  // A cut, or a restore, shows at once; the page parts that depend on the cuts are drawn from the shown document.
  const drawShown = () => { drawHead(); first.draw(); spelt.draw(); drawMeta(); drawDoc(); drawTimeline(); fx.draw(); ov.draw(); cs.draw(); past.draw(); ask.draw(); };
  const heard = () => openings.clock() ?? clock; // the player, and what stands on it: an opening that he hears is another cut of the same recording
  const player = createPlayerPart({ select: $, into, win: window, state: () => ({ s, doc, clock: heard() }), rolls, parts: () => first.hear.parts() ?? only.parts() ?? clock.pieces, hearing: () => first.hear.on() || openings.on(), proxy: calls.proxy, light: (takeId, proxyUrl) => { const { takes } = s.raw; s = screenState({ ...s.raw, takes: { ...takes, takes: takes.takes.map((t) => (t.id === takeId ? { ...t, proxyUrl } : t)) } }); },
    at: (t) => { ov.at(t); cs.at(t); first.hear.onTime(t); }, onEnd: () => first.hear.onEnd(),
    onState: (playing) => { first.hear.onState(playing); only.playing(playing); if (playing) lineActions.close(); cs.playing(playing); ov.playing(); } });

  // ---- data ----
  function showStatePage() {
    if (!$('#e-state')) { view.innerHTML = STATE_PAGE; root = view.firstElementChild; }
    drawTop();
    into('#e-state', statePageView({ mode: s.mode, kind: s.kind, approved: s.approved, id, ...upload.page(s) }));
    upload.ensure(s, $('#e-add'));
    if (s.mode === 'waiting' && !poll) poll = setInterval(() => { if (here()) load().catch(() => {}); }, WAIT_POLL_MS);
  }
  // Two columns: the side (chips, Preview this section, Captions and sound) is the second part of the left column. One column: it comes after the words, and so does
  // its place in the Tab order (CSS draws the same order without this).
  let keepOrder = () => {};
  function keepSideInOrder() {
    const narrow = globalThis.matchMedia?.('(max-width: 1100px)');
    if (!narrow) return;
    const place = () => {
      const [side, left, words, fold] = ['#e-side', '#e-left', '.edoc', '#e-fold'].map($);
      if (!side || !left || !words || !fold) return;
      if (narrow.matches && words.nextElementSibling !== side) words.after(side);
      if (!narrow.matches && side.parentElement !== left) left.append(side);
      const later = narrow.matches && first.asking(); // a question of the first edit comes before captions and sound
      if (later !== (fold.parentElement !== left)) { fold.classList.toggle('later', later); if (later) side.before(fold); else $('#e-preview').after(fold); }
    };
    keepOrder = place;
    narrow.addEventListener?.('change', place, { signal: stop.signal });
    place();
  }
  function showEdit() {
    if (poll) { clearInterval(poll); poll = null; }
    upload.end();
    view.innerHTML = editSkeleton({ pace: s.pacingOn });
    root = view.firstElementChild;
    keepSideInOrder();
    rebuild();
    player.draw();
    into('#e-side', sideView({ length: lengthNow(), promise: promiseText(s.pkg), chips: chips(), postHref }));
    section.draw();
    if (!ui.sel) {
      // The panel opens on the first insert, else the first sentence, so its look buttons are in view at once.
      const firstLine = doc.lines.find((l) => l.kind === 'kept');
      if (doc.inserts[0]) set({ sel: { insertFrom: doc.inserts[0].fromWord }, focusLine: doc.words[doc.inserts[0].fromWord].line });
      else if (firstLine) set({ sel: { line: firstLine.k }, focusLine: firstLine.k });
    }
    bindPlayer();
    drawEdit();
    loadWave(s.take.id, 0);
    cs.start(); ask.start();
    if (s.pacingOn) loadPace();
    rolls.check();
    face.check();
  }
  const bindPlayer = () => { player.bind(); his.draw(); };
  async function load() {
    const got = await loadEdit(api, id);
    if (!alive) return;
    s = screenState(got);
    touched = null; part.forget(); times.forget(); // they name words of the edit before
    making.take(got.detail);
    if (s.mode === 'ready') { if (!doc || !$('#e-doc')) showEdit(); else { rebuild(); drawEdit(); } noWords.look(); } else showStatePage();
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
      fx.close(); ov.close(); lineActions.close(); part.forget(); touched = null; // their words were counted in the old order
      set({ sel: null, focusLine: null, anchor: null, range: null, offer: null, said: null, peaks: null, dockOpen: false });
    }
    const redraw = !was !== !is || was?.state !== is?.state || was?.url !== is?.url;
    if (redraw) { player.release(); player.draw(); bindPlayer(); }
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
    const [before, had] = [s.take, truth];
    first.changed(s.raw?.editor?.project?.package?.takePlan, draft.project?.package?.takePlan);
    s = withDraft(s, draft);
    rebuild();
    touched = touchedWords(had, truth);
    rolls.check();
    if (s.take && (before?.roll || s.take.roll)) return rollMoved(before);
    if (s.take && player.takeId() && player.takeId() !== s.take.id) {
      player.release();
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
  // reload brings the server's truth, a later save of the same thing takes its place (lost.model.js); any other save never wipes it. `task` is null when sending again would be wrong (`retry: false`: Reset asks
  // first; a refusal because his words changed; a step that is not a change); `step` marks what is not a change (Next: Post, cleanup).
  const fail = (f) => set({ fails: [...ui.fails, f] });
  const face = createFaceLook({ calls, id, face: () => s?.raw?.editor?.hisPlace?.face, again: () => readAgain().then(() => { if (here()) ov.faceKnown(); }), signal: stop.signal });
  /** The draft is read from the server. Another tab may have taken another opening: a caption he typed here is then put away and given back in a message. */
  const readAgain = () => calls.editor(id).then(applyDraft).catch(() => {}).then(() => putAway());
  const putAway = () => { const gone = cs.reordered(); if (gone) set({ lost: { k: ui.focusLine, text: [ui.lost?.text, gone].filter(Boolean).join(' ') } }); };
  const pressing = pressWatch(document, stop.signal);
  // `mark` names the change for Undo: the last change queued in front of it (`lastMark`), and whether it failed (`failedMarks`). Retry sends the same mark again.
  const failedMarks = new WeakSet();
  let lastMark = null;
  let place = null; // the sentence his last press was at, or whose tools it was on; null: it was somewhere else, and he is at ui.focusLine
  // `readOnly`: it asks and changes nothing (Compare, Suggest): its failure is told where it was asked, never counted as a lost change, and Undo ignores it.
  // A failure stands where he pressed, until he does the next thing: at the top for what is pressed there (`head`: Next, Clean up, Reset), in its own panel when that says
  // it (`onError` gives 'said' or 'lost', `noReply` gives true), else under his sentence (cut.route.js strip).
  /** Throws when a sentence these commands name has another name now: nothing is sent, it would be about another sentence. `at`: the lines at his press. */
  const stillNamed = (at, commands) => { if (renamed(at, linesOf(s), commands)) throw Object.assign(new Error(E.orderChanged), { status: 400 }); };
  function run(task, { onError, noReply, retry = true, words = null, mark = {}, track = true, readOnly = false, head = false, at = linesOf(s) } = {}) {
    if (!readOnly) { waiting += 1; set({ said: null }); } // a question is not a change of his: leaving does not wait for it
    if (track && !readOnly) lastMark = mark;
    const k = place ?? ui.focusLine;
    let sent = []; // the commands the task sends, as it names them
    const tell = (text, act = null) => set(head ? { headError: text } : { said: { text, k, act } });
    return queue.add(async () => {
      failedMarks.delete(mark); // sent again by Retry: it may be saved by now
      // The page may be gone (he chose Leave anyway): the change is still sent; only the drawing and the messages need the page.
      if (here() && !readOnly) { set({ saving: true, headError: '' }); drawTop(); } // a question saves nothing: no "Saving" over what the chip says
      try {
        await task((commands) => {
          sent = [commands].flat();
          stillNamed(at, sent);
          return commands;
        });
        if (!readOnly) set({ fails: stillLost(ui.fails, { sets: setsOf(sent), words: words ?? undefined }) });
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
          if (noReply?.(WRITE.unknown) !== true) tell(WRITE.unknown);
          return;
        }
        const told = onError?.(err); // its own panel says it: 'said': nothing of his is lost; 'lost': a change of his is
        if (told) { if (told !== 'said') fail(told === 'lost' ? { task: null, words, mark, sets: setsOf(sent), what: whatOf(sent) } : { task: null, step: true, notChange: true }); return; }
        const rule = err.details?.rule ?? err.details?.cause?.rule; // a rule of his video, not a change that got lost: there is nothing to send again
        if (rule) { tell(why(err), rule === 'onlyOfPoint' ? 'script' : null); return; }
        const again = retry && !wordsChanged && !elsewhere && err.message !== E.orderChanged;
        tell(fmt(E.failed, { why: why(err) }), again ? 'retry' : null);
        fail({ task: again ? task : null, at, step: wordsChanged, words, mark, sets: setsOf(sent), what: whatOf(sent) });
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
    save:(draft)=>applyDraft(draft),queue:(task,opts)=>run(task,{ ...opts, onError: () => 'lost', noReply: () => true }),stopMain:()=>{ wholeAgain(); player.stop(); },signal:stop.signal,root:view});
  // A fixed command (a look, a speed, a caption style) sent again later could undo a newer choice: no Retry for it.
  // The command in the takes' own numbers, worked out at the click: a later change of the video's order cannot shift it.
  const wire = (command, refused = (text) => cut.say(text, { k: place ?? ui.focusLine })) => {
    try {
      const list = [command].flat().flatMap((c) => rolls.wire(c));
      if (list.length > mostAtOnce(list)) throw new Error(E.tooManyParts);
      return list;
    } catch (err) { refused(err.message); return null; }
  };
  // Several commands are one step (one Undo). `refused(text)`: the panel that asked says why not, instead of the text. When that panel has gone (false), or Next
  // waits behind the change, it is a lost change like any other. `stop()`: asked at its turn, why it is not to be sent after all ('' = send it).
  const send = (command, after, refused, stop = () => '') => {
    const list = blocked() ? null : wire(command, refused);
    const go = () => { if (stop()) throw Object.assign(new Error(stop()), { status: 400 }); };
    return list ? run(async (sends) => { go(); applyDraft(await calls.commands(id, s.draft.rev, sends(list))); after?.(); }, { retry: false, noReply: refused, onError: refused && ((err) => (refused(why(err)) !== false && !ui.nextBusy ? 'said' : null)) }) : undefined;
  };
  // Only some of his words are played (play.only.js); wholeAgain(): he moves the player himself, so an effect going round and those words end.
  const only = createPlayOnly({ state: () => ({ doc, clock }), changed: () => { openings.playing(); ov.playing(); ask.playing(); past.draw(); part.draw(); }, player: { ready: player.ready, play: player.start,
    stop: () => { fx.playerPressed(); first.hear.end(); player.stop(); }, seek: player.seek, paused: () => rolls.video()?.paused !== false } });
  const wholeAgain = () => { fx.playerPressed(); only.release(); };
  // One of his files over his words: over.route.js.
  // where the finished video has him; what stands above him can change with every answer of the draft, and with a stamp that he tries on
  const his = createHisStage({ box: () => $('#e-preview .phone'), video: () => $('#e-video'), place: () => fx.stands() ?? s?.raw?.editor?.hisPlace ?? null, signal: stop.signal });
  const ov = createOver({ root: view, api: door, id, signal: stop.signal, state: () => ({ s, doc, clock: heard(), range: ui.range }), send, asked: (command) => rolls.wire(command)[0], only,
    player: { video: rolls.video, now: player.now, stop: () => { wholeAgain(); player.stop(); }, seek: player.seek }, unselect: () => set({ range: null }),
    stand: (word) => { set({ sel: { insertFrom: word }, focusLine: doc.words[word]?.line ?? null }); drawDoc(); drawTimeline(); },
    onOpen: () => { aside(); fx.close(); cs.close({ focus: false }); past.close(); ask.close(); lineActions.close(); }, onMarks: () => { drawDoc(); drawTimeline(); }, onBlack: () => drawHead(), onShown: () => cs.paint() });
  // Effects on his footage (words -> effect -> adjust, seen live in the player): fx.route.js, saved through `send`.
  const fx = createEffects({ root: view, api: door, video: rolls.video, place: rolls.place, contentId: id, signal: stop.signal, state: () => ({ s, doc, clock: heard() }), send, onPlace: () => his.draw(), onNotes: () => { drawHead(); drawDoc(); }, onOpen: () => { aside(); cs.close({ focus: false }); past.close(); ask.close(); ov.close(); } });
  // Captions and sound: the two slips under the player, their panel, the "On screen" row and the caption on the player (capsound.route.js). `make` works the
  // command out in the queue's turn, on the newest draft.
  const change = (make, after) => blocked() || run(async (sends) => { const c = make(); if (!c) return; applyDraft(await calls.command(id, s.draft.rev, sends(c))); after?.(); }, { retry: false });
  const cs = createCapSound({ root: view, api: door, id, signal: stop.signal, state: () => ({ s, doc, clock: heard(), dock: doc && dockAt(), lost: ui.lost }), change,
    player: { now: player.now, play: player.start, stop: () => { wholeAgain(); player.stop(); }, seek: player.seek }, above: () => ov.above(), saved: (lineId) => spelt.corrected(lineId),
    retell: (text) => { set({ lost: text && { ...ui.lost, text } }); drawDoc(); cs.draw(); },
    openSentence: (k) => openSentence(k), onOpen: () => { aside(); fx.close(); past.close(); ask.close(); ov.close(); } });
  const loose = createLoose({ state: () => ({ s, doc }), send,
    keep: (lineId, at = linesOf(s)) => new Promise((done, failed) => { queue.add(() => Promise.resolve().then(() => { stillNamed(at, [{ lineId }]); return calls.looseFine(id, lineId); }).then(done, failed)); }),
    draw: () => { if (here()) drawDoc(); }, time: (k) => $(`.ln[data-line="${k}"] [data-goline]`), why: (err) => (lostReply(err) ? WRITE.unknown : fmt(E.failed, { why: why(err) })) }); // the slip under a sentence that leans on a cut one
  // His heard words, spelled right: what the app corrected, what he should listen to, and the same word in other places.
  const spelt = createWords({ root: view, state: () => ({ s, doc, clock }), send, only, signal: stop.signal, black: () => first.black(), draw: () => { if (here()) drawDoc(); }, drawAll: () => { if (here()) { drawHead(); drawDoc(); } },
    fine: async (key) => { const { heardWords } = await calls.wordFine(id, key); s = { ...s, heardWords, raw: { ...s.raw, editor: { ...s.raw.editor, heardWords } } }; rebuild(); } });
  const closeMore = () => { set({ moreOpen: false }); $('.emore')?.removeAttribute('open'); };
  // The edit was made anew on the server: nothing of the old one is kept on the screen.
  const reopen = () => { doc = null; set({ sel: null, focusLine: null, anchor: null, range: null, offer: null, said: null, lost: null, dockOpen: false, peaks: null }); return load(); };
  // His files without words: nowords.route.js.
  const noWords = createNoWords({ calls, id, state: () => s, draw: () => { if (here() && s?.mode === 'ready') drawBands(); }, load: () => load(), reopen, signal: stop.signal });
  // The first edit's slip and its questions: first.route.js.
  const first = createFirst({ state: () => ({ s, doc, clock }), rate: times.options, into, select: $, find: (sel) => view.querySelectorAll?.(sel) ?? [], signal: stop.signal, openSentence: (k) => openSentence(k), keepInOrder: () => keepOrder(),
    make: { start: (ai, reader, takeIds, asks) => calls.makeFirst(id, ai, reader, takeIds, asks), job: calls.job, done: reopen }, heard: (counts) => { calls.firstHeard(id, counts).catch(() => {}); }, showAll: () => { if (ui.tab !== 'all') { set({ tab: 'all' }); drawDoc(); } },
    player: { now: player.now, play: player.start, stop: player.stop, seek: player.seek, ready: player.ready, wait: () => Boolean(rollWait(s.take)), begin: () => { lineActions.close(); wholeAgain(); } },
    closeMore, drawText: () => drawDoc(), draw: () => { if (here()) drawEdit(); }, undo: () => past.travel('undo'),
    send: (list, after) => blocked() || run(async (sends) => { applyDraft(await calls.commands(id, s.draft.rev, sends(list))); after(); }, { retry: false }) });
  /** A step was taken or brought back, or the video has another opening: nothing that failed before is sent again, and a question was about the text as it stood. */
  const outOfDate = () => { set({ fails: ui.fails.map((f) => ({ ...f, task: null })) }); if (ui.offer) cut.answer('cancel'); loose.renamed(); putAway(); };
  // Undo, Redo and "What changed" with its way back.
  const past = createChanges({ root: view, api: door, calls, id, signal: stop.signal, state: () => ({ s, doc }), run, blocked, apply: applyDraft, readAgain, flush: () => flush(), mark: () => lastMark, failed: (m) => failedMarks.has(m),
    skipped: () => set({ said: { k: ui.focusLine, act: null, ...ui.said, text: [ui.said?.text, E.undoSkipped].filter(Boolean).join(' ') } }), travelled: () => outOfDate(),
    onOpen: () => { aside(); fx.close(); cs.close({ focus: false }); ask.close(); ov.close(); }, only, stopPlay: () => player.stop() });
  // "Ask for changes": his wish in his own words, the answer as a list he ticks: ask.route.js.
  const ask = createAsk({ root: view, api: door, id, signal: stop.signal, state: () => ({ s, doc, clock }), run, blocked, apply: applyDraft, readAgain, only, laptop, stopPlay: () => player.stop(), touched: () => touched, undo: () => past.travel('undo'), quiet: () => first.black(),
    onOpen: () => { closeMore(); aside(); fx.close(); cs.close({ focus: false }); past.close(); ov.close(); lineActions.close(); }, onMarks: () => drawDoc(), onHead: () => drawHead() });
  /** Another panel opens: what he does under his video ends. */
  const aside = () => { part.close(); openings.close(); };
  // Under his video: a part of it alone, what the last change touched (play-part.route.js), and a few seconds of the real video (window.route.js).
  const part = createPlayPart({ root: view, signal: stop.signal, state: () => ({ doc, clock }), only, stopPlay: () => player.stop(), touched: () => touched, beside: () => openings.wayIn(), onOpen: () => { openings.close(); panelsOff(); }, onMarks: () => drawDoc() });
  const panelsOff = () => { fx.close(); cs.close({ focus: false }); past.close(); ov.close(); ask.close(); set({ range: null }); };
  // How his video starts: other openings, heard before one is taken (openings.route.js).
  const openings = createOpenings({ root: view, signal: stop.signal, state: () => ({ s, doc, clock }), ask: (rev, of) => calls.openings(id, rev, of), run, why,
    // `heard`: { rev, other } of what he heard. When another change of his got in before this one, he heard another video: nothing is taken. A caption he typed is
    // saved first (it is of a sentence by its old name), after that look, so it does not count.
    send: (command, after, refused, heard) => {
      let stopped = '';
      run(async () => { if (s.draft.rev !== heard.rev) stopped = heard.other; }, { readOnly: true });
      flush();
      return send(command, () => { outOfDate(); after(); }, refused, () => stopped);
    },
    only, player: { now: player.now, seek: player.seek, stop: player.stop },
    onOpen: () => { first.hear.end(); part.close(); panelsOff(); lineActions.close(); }, onMarks: () => drawDoc(), onChange: () => { drawHead(); part.draw(); }, onHeard: () => { fx.draw(); ov.draw(); cs.paint(); player.drawTime(); } });
  const section = createSection({ root: view, id, calls, queue, signal: stop.signal, state: () => ({ s, doc, clock, line: ui.focusLine }), blocked, here, quiet: () => { wholeAgain(); player.stop(); },
    words: () => (ui.range ? { fromWord: Math.min(ui.range.from, ui.range.to), toWord: Math.max(ui.range.from, ui.range.to) } : part.words() ?? ov.words()) });
  /** What a panel still holds back goes into the queue. */
  const flush = () => { fx.flush(); ov.flush(); cs.flush(); };
  // A word click is worked out at once on what the screen shows (the server's document and the cuts waiting). A cut or a restore shows at once and is sent in its
  // turn on the newest rev; its answer replaces the prediction. Refused, or no reply: only its own prediction goes, and the screen is what the server holds.
  function sendCut({ commands, changed }) {
    const list = wire(commands);
    if (!list) return undefined;
    const entry = entryOf(commands);
    const words = new Set(changed);
    pending = addPending(pending, entry); showPending(); drawShown();
    return run(async (sends) => {
      if (!hasPending(pending, entry)) { pending = addPending(pending, entry); showPending(); drawShown(); } // sent again by Retry: shown again
      try {
        const draft = await calls.commands(id, s.draft.rev, sends(list));
        pending = dropPending(pending, entry);
        applyDraft(draft);
      } catch (err) {
        pending = dropPending(pending, entry); showPending();
        throw err;
      }
    }, { words, mark: entry });
  }
  // Choosing, cutting and putting back in the text, and what is said there: cut.route.js.
  const cut = createCut({ root: view, id, state: () => ({ doc, ui, folded: Boolean(first.model()) }), set, send: sendCut, blocked, draw: () => drawDoc(), files: () => ov.marks(), captionOf: (k) => cs.written(k), shots: (step) => shotsOf(doc, s.pkg, step),
    bar: () => ({ over: ov.moving() ? 'move' : ov.waits() ? 'new' : null, play: only.can() }), picking: (i) => ov.picking(i), ranged: () => ov.ranged(), signal: stop.signal });
  const cleanup = () => {
    if (blocked() || ui.cleanupBusy || !s.cleanup) return;
    const undo = s.cleanup.applied;
    if (undo ? !s.cleanup.canUndo : !s.cleanup.canRun) return;
    set({ cleanupBusy: true }); drawHead();
    return run(async () => {
      const result = await (undo ? calls.undoCleanup : calls.cleanup)(id, s.draft.rev);
      applyDraft(result.draft, result.unchanged === true);
    }, { head: true, onError: (err) => { set({ headError: why(err) }); return true; } })
      .finally(() => { if (here()) { set({ cleanupBusy: false }); drawHead(); } });
  };
  // Only a change of his counts: a refused Next or Clean up changed nothing in the draft (`notChange`).
  const lostChanges = () => ui.fails.filter((f) => !f.notChange).length + (ui.unsure ? 1 : 0);
  const unsaved = () => waiting + lostChanges() + fx.unsaved() + ov.unsaved() + cs.unsaved() + spelt.unsaved();
  // The real control the focus goes to when a button that had it goes away (Retry, Dismiss, the yes of the Reset question): the focused sentence's first word, else Play.
  const sensibleFocus = () => ($(`.ln[data-line="${ui.focusLine}"] [data-w]`) ?? $('#e-vplay'))?.focus({ preventScroll: true });
  // Reset, leaving with unsaved changes, and the draft that cannot be read: edit.questions.js.
  const asking = createQuestions({ calls, id, ui: () => ui, set, rev: () => s.draft.rev, page: (markup) => { view.innerHTML = String(markup); root = view.firstElementChild; }, into, select: $, here, run, apply: applyDraft, load: () => load(), drawBands,
    sensibleFocus: () => sensibleFocus(), allow, why, lost: () => lostChanges(), unsaved: () => unsaved(), flush, settled: () => queue.add(async () => {}) });
  const retryFailed = (button) => {
    const retried = ui.fails.filter((f) => f.task);
    if (!retried.length) return;
    const had = button && document.activeElement === button;
    set({ fails: ui.fails.filter((f) => !f.task) }); drawTop(); // at once: a second press finds nothing to send again
    if (had) sensibleFocus();
    return Promise.all(retried.map((f) => run(f.task, { words: f.words, mark: f.mark, at: f.at })));
  };
  const dismissFailed = (button) => {
    const had = button && document.activeElement === button;
    set(afterDismiss(chip().key, ui)); drawTop(); // only the message that shows goes; the next one (if there is one) shows now
    if (had) sensibleFocus();
  };
  // Next decides when its turn in the queue comes, after every click and a running AI pass are saved, so a change
  // made just before never skips the question (next.model.js) on an approved or scheduled video.
  function next(confirmed) {
    if (ui.nextBusy || blocked()) return;
    set({ nextStep: 'edit', nextBusy: true }); drawHead();
    flush(); wholeAgain(); first.hear.end(); player.stop(); lineActions.close();
    run(async () => {
      // A change before this that failed, or whose answer never came, is not in the draft: nothing is applied over it. The chip keeps Retry and Dismiss.
      if (lostChanges()) { set({ headError: chip().retry ? E.nextBlocked : E.nextBlockedDismiss }); return; }
      const now = { dirty: s.draft.dirty, approved: s.approved, scheduled: s.scheduled }; // before the apply: after it the draft is clean
      const to = nextTarget(now);
      if (!confirmed && to === 'check') {
        const ask = nextAsk({ ...now, ...await calls.beforeNext(id) });
        if (ask.asks.length) { set({ nextStep: 'warn', nextAsk: ask }); return; }
      }
      await calls.apply(id, s.draft.rev);
      if (here()) window.location.hash = `#/${to === 'post' ? 'post' : 'review'}/${encodeURIComponent(id)}`;
    }, { head: true, onError: (err) => { if (making.refused(err)) return 'said'; set({ headError: why(err) }); return true; } }).finally(() => {
      set({ nextBusy: false });
      if (!here()) return;
      drawHead();
      if (ui.nextStep === 'warn') focusInPlace($('[data-next="cancel"]')); // never the yes: a second Enter must not apply
    });
  }

  /** The question of Next is put away: nothing is sent, the focus goes back to Next. */
  const keepEditing = () => { set({ nextStep: 'edit' }); drawHead(); $('#e-next')?.focus(); };

  // ---- clicks ----
  // The arrow keys move between sentences without opening the dock; a press on a sentence's time opens it there, and a second press on the same one closes it.
  const openSentence = (k) => { if (!ui.dockOpen || ui.focusLine !== k) { set({ dockOpen: false }); chooseLine(k, { open: true }); } $(`.ln[data-line="${k}"]`)?.scrollIntoView({ block: 'nearest' }); };
  // The way here from a line on Check: ?at= names a second of the video (at.route.js).
  const arrival = createArrival({ at: route.params?.at, now: () => ({ doc, clock }), open: openSentence, seek: (t) => player.seek(t) });
  const chooseLine = (k, { open = false } = {}) => {
    const line = doc.lines[k];
    if (!line) return;
    const ins = line.inserts[0] ? doc.inserts[line.inserts[0] - 1] : null;
    set({ focusLine: k, sel: ins ? { insertFrom: ins.fromWord } : { line: k }, dockOpen: open ? !(ui.dockOpen && ui.focusLine === k) : ui.dockOpen });
    lineActions.focusLine(line.id);
    drawDoc(); drawTimeline();
  };
  /** The player goes to the first word of the sentence that is heard; of a sentence that is out, to where he says it. */
  const seekLine = (k) => {
    const { words = [] } = doc.lines[k] ?? {};
    const at = words.find((i) => doc.words[i].kept) ?? words[0];
    if (at !== undefined) { wholeAgain(); player.seek(doc.words[at].start); }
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
    arrival.end();
    const own = ev.target.closest('button');
    if (own && !own.disabled && asking.click(own.dataset)) return;
    if (!s || s.mode !== 'ready' || !doc) return clickState(ev);
    const t = ev.target.closest('button, [data-ins], [data-seek], [data-fx], [data-capline]');
    if (!t || t.disabled) return;
    if ('travel' in t.dataset && t.getAttribute('aria-disabled') === 'true') return; // Undo or Redo that is off (aria-disabled keeps the focus)
    const d = t.dataset;
    const key = focusKey(t);
    place = sentenceAt(t);
    const old = ui.said; // what was said about his last press goes with this one
    if (old) Promise.resolve().then(() => { if (ui.said === old) set({ said: null }); if (!ui.said && here()) drawDoc(); });
    if (key && ('w' in d || d.place || d.look || d.speed || d.cap || d.undo === 'ins' || d.offer === 'drop')) {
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

  function clickEdit(ev, t) {
    const d = t.dataset;
    if (noWords.click(d) || spelt.click(d) || openings.click(d) || part.click(d) || first.click(d) || fx.click(ev, t) || ov.click(ev, t) || cs.click(ev, t) || lineActions.click(d)) return;
    if ('pseek' in d) {
      wholeAgain();
      const hint = pace?.hints.find((h) => h.key === d.pseek);
      const at = hint ? seekTimeFor(doc, clock, hint) : null;
      if (at === null) { paceState = { busyKey: null, error: STRINGS.pacing.notInVideo }; drawPace(); } else player.seek(at);
      return;
    }
    if ('pdismiss' in d) return keepHint(d.pdismiss, d.reason);
    if (d.sel === 'fx') { const range = ui.range; set({ range: null }); drawDoc(); return fx.openRange(range, ev.detail === 0); }
    if (d.sel === 'play') return only.start('words', { fromWord: Math.min(ui.range.from, ui.range.to), toWord: Math.max(ui.range.from, ui.range.to) });
    if (d.sel === 'over') { const range = ui.range; if (!ov.moving()) { set({ range: null }); drawDoc(); } return ov.openRange(range, ev.detail === 0); }
    if (d.sel) return cut.bar(d.sel);
    if ('w' in d) return cut.word(Number(d.w), ev.shiftKey, ev.detail);
    if (d.looseback || d.loosefine) return loose.press(d);
    if (d.offer) return cut.answer(d.offer);
    if ('ins' in d) { const ins = doc.inserts[Number(d.ins) - 1]; if (ins) { set({ sel: { insertFrom: ins.fromWord }, focusLine: doc.words[ins.fromWord]?.line ?? null, dockOpen: isOver(ins) ? ui.dockOpen : true }); drawDoc(); drawTimeline(); if (isOver(ins)) ov.openInsert(ins.n, ev.detail === 0); } return; }
    if ('goline' in d) { chooseLine(Number(d.goline), { open: true }); return seekLine(Number(d.goline)); }
    if (d.dock === 'close') return closeDock();
    if ('lostclose' in d) { const { k } = ui.lost; set({ lost: null }); drawDoc(); cs.draw(); if (document.activeElement === document.body) $(`.ln[data-line="${k}"] [data-goline]`)?.focus({ preventScroll: true }); return; }
    if (d.tab) { set({ tab: d.tab }); drawDoc(); $(`[data-tab="${d.tab}"]`)?.focus(); return; }
    if (d.look) {
      const r = lookCommand(doc, selected(), d.look);
      if (r?.command?.type === 'insert.set') { return send(r.command, () => set({ sel: { insertFrom: r.command.fromWord } })); }
      if (r?.command) { const k = doc.words[r.command.fromWord]?.line; return send(r.command, () => set({ sel: { line: k } })); }
      if (r?.error) cut.say(r.error, { k: place ?? ui.focusLine });
      return;
    }
    if (d.speed) {
      const r = speedCommand(doc, selected(), d.speed === 'normal' ? null : Number(d.speed));
      if (r?.command) return send(r.command);
      else if (r?.error) cut.say(r.error, { k: place ?? ui.focusLine });
      return;
    }
    if (d.undo === 'ins') { const sel = selected(); const ins = sel?.insert && doc.inserts[sel.insert - 1]; const r = ins && lookCommand(doc, sel, 'none'); if (r?.command) return send(r.command); return; }
    if (d.cap) return change(() => captionLook(d.cap, captionStyle(s.pkg, s.raw.settings)));
    // Editor 3a + 3b: caption place and sound levels, each worked out in the queue's turn (on the newest draft).
    if (d.place) return blocked() || run(async (sends) => { const c = placeCommand(d.place, s.place); if (c) applyDraft(await calls.command(id, s.draft.rev, sends(c))); }, { retry: false });
    if (d.mix) { const [ch, dir] = d.mix.split('-'); return blocked() || run(async (sends) => { const c = mixCommand(s.mix, ch, dir); if (c) applyDraft(await calls.command(id, s.draft.rev, sends(c))); }, { retry: false }); }
    if ('seek' in d) { wholeAgain(); const box = t.getBoundingClientRect(); player.seek(((ev.clientX - box.left) / box.width) * s.take.seconds); return; }
    if (d.travel) return past.travel(d.travel);
    if ('retry' in d) return retryFailed(t);
    if ('dismiss' in d) return dismissFailed(t);
    if (d.next) { if (d.next === 'confirm') next(true); else keepEditing(); return; }
    if (t.id === 'e-cleanup') {
      closeMore(); // pressing an entry puts the menu away; the focus goes to its title (the entry is hidden now)
      return cleanup()?.finally(() => {
        if (here() && document.activeElement === document.body) $('#e-more')?.focus({ preventScroll: true });
      });
    }
    if (t.id === 'e-vzoom') return zoomPlayer(t);
    if (t.id === 'e-play' || t.id === 'e-vplay') { lineActions.close(); wholeAgain(); return player.toggle(); }
    if (t.id === 'e-next') return next(false);
    if (t.id === 'e-winbtn') return section.preview();
  }

  function clickState(ev) {
    if (upload.click(ev)) return;
    if (ev.target.closest('[data-check]')) load().catch((err) => { if (here()) upload.fail(fmt(E.loadFailed, { why: why(err) })); });
  }
  view.addEventListener('change', (ev) => { if (ev.target.id === 'e-action-line') lineActions.focusLine(ev.target.value); }, { signal: stop.signal });

  // `toggle` does not bubble: the head is drawn again with every cut, so the page remembers whether More is open.
  view.addEventListener('toggle', (ev) => { if (ev.target?.classList?.contains('emore')) set({ moreOpen: ev.target.open === true }); }, { signal: stop.signal, capture: true });

  view.addEventListener('cancel', asking.cancel, { signal: stop.signal, capture: true });

  // ---- keys: Up/Down move between sentences, Space plays (unless a word or button has focus), Ctrl+Z undo, Ctrl+Shift+Z redo ----
  document.addEventListener('keydown', (ev) => {
    arrival.end();
    if (!here() || !doc || ev.isComposing || ev.altKey || ui.resetAsk || ui.leaveAsk) return; // behind the open Reset question no key acts
    if (ev.key === 'Escape' && ui.nextStep === 'warn') { ev.preventDefault(); keepEditing(); return; }
    if (ev.key === 'Escape' && cut.escape()) { ev.preventDefault(); return; }
    if (spelt.key(ev) || part.key(ev) || first.key(ev) || fx.key(ev) || ov.key(ev) || cs.key(ev) || past.key(ev) || ask.key(ev) || openings.key(ev)) return;
    if (ev.key === 'Escape' && ui.dockOpen && !$('.emore[open]')) { ev.preventDefault(); closeDock(); return; }
    if (ev.key === 'Escape') { const open = $('.emore[open]'); if (open) { ev.preventDefault(); open.removeAttribute('open'); open.querySelector('summary')?.focus(); return; } }
    if (ev.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const ctrl = ev.ctrlKey || ev.metaKey;
    place = sentenceAt(ev.target);
    if (ctrl && (ev.key === 'z' || ev.key === 'Z')) { ev.preventDefault(); if (!ev.repeat) past.travel(ev.shiftKey ? 'redo' : 'undo'); return; }
    if (ctrl) return;
    if (ev.key === ' ') {
      if (ev.target.closest?.(OWN_SPACE)) return; // a focused word or button: Space presses it (Tab + Space cuts a word)
      ev.preventDefault(); lineActions.close(); wholeAgain(); player.toggle(); return;
    }
    if (cut.key(ev)) return;
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !ev.target.closest?.('#e-fx, #e-ov, #e-cs, #e-changes, #e-ask')) {
      const lines = cut.rows();
      if (!lines.length) return;
      ev.preventDefault();
      const at = lines.findIndex((l) => l.k === ui.focusLine);
      const nextLine = at < 0 ? lines[0] : lines[Math.max(0, Math.min(lines.length - 1, at + (ev.key === 'ArrowDown' ? 1 : -1)))];
      chooseLine(nextLine.k);
      $(`.ln[data-line="${nextLine.k}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }, { signal: stop.signal });

  // The page asks before it is left (in the app: the router's leave question; closing the tab: the browser's) while a change is on its way, failed, or not confirmed. A message with
  // his caption in it is the only place where those words still are.
  const unguard = guardUnsaved({ register: leaveGuard.set, count: () => unsaved() + (ui.lost ? 1 : 0) + upload.onWay(), ask: (n) => (upload.onWay() ? upload.ask(n) : asking.mayLeave(n)), win: window });

  // The cleanup goes back at once and the edit loads after: leaving mid-load must not draw into the next screen.
  view.innerHTML = STATE_PAGE;
  root = view.firstElementChild;
  load().then(() => { if (here() && s?.mode === 'ready') arrival.look(); }).catch((err) => {
    if (!alive || !view.contains(root)) return;
    // A saved draft the server cannot read (409 with details { rev, resettable }): Reset is on offer, not a dead end.
    const rev = err?.status === 409 && err.details?.resettable === true ? err.details.rev : null;
    if (Number.isSafeInteger(rev)) { set({ damaged: { rev } }); asking.drawDamaged(); return; }
    view.innerHTML = plainPage(fmt(E.loadFailed, { why: why(err) }));
  }).finally(() => {
    if (alive) view.removeAttribute('aria-busy');
  });
  return () => { alive = false; asking.end(); unguard(); upload.end(); player.release(); if (poll) clearInterval(poll); stop.abort(); };
}
