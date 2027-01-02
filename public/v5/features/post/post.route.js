// App v5 P1A (PR 2): the Post screen (#/post/<contentId>). Browser only: loads the existing API answers, draws the pure views and
// wires the clicks. Every message is set through textContent; every markup string comes from the escaping views.
import { api } from '../../../v2/core/dom.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { platformRows, repeatKey, togglePlatform, keepOff, offKeys, mainAction, doneText, whenLabel, slotOnClick, slotFor } from './post.model.js';
import { fromDetail, headLine } from './post.data.js';
import { homeDayNote, pickedFromHome } from './from-home.model.js';
import { postingDone, settled, rowLeads } from './states.model.js';
import { captionsOf, withCaption, captionChanged, changeStep, joinCaption, orphanTags } from './caption.model.js';
import { restoreDrafts, bringBack, forgetPlatform, forgetAll, heldFields } from './caption-drafts.js';
import { createDrafts, browserStorage } from '../../core/drafts.js';
import { createDraftWriter } from '../../core/draft-writer.js';
import { coverChoices, coverLine, coverUndo } from './cover.model.js';
import { createCoverMaker } from './cover-maker.js';
import { trialView, trialPick } from './trial.view.js';
import { newRunSince } from './cover-options.js';
import { drawOptions, readOptions } from './cover-box.js';
import { postHead, chooseRows, offLines } from './head.model.js';
import { liveFacts, liveIds } from './live.model.js';
import { postTopView, doneSteps, headView, platformsView, whenView, previewView, captionView, coverView } from './post.view.js';
import { goLine, goNotes, planRows, outLocks } from './plan.model.js';
import { goView } from './plan.view.js';
import { PLAN } from '../../strings/en.post-plan.js';
import { createPlanDraw } from './plan.draw.js';
import { PAGE_CLASS, plainPage, postPage } from './page.view.js';
import { loadPost, loadCovers, loadCoverPicks, loadViews, postApi } from './post.api.js';
import { createAfterWire } from './after-post.wire.js';
import { createDecideWire, stoppedLine, reasonNoOk } from './decide.wire.js';
import { anyInFlight, mayPress } from './post.gate.js';
import { createCatchUpWire } from './catch-up.wire.js';
import { createFbCutWire } from './fb-cut.wire.js';
import { createCoverWire } from './cover.wire.js';
import { createDetailsWire } from './details.wire.js';
import { createJump } from '../review/jump.js';
import { createLiveCoverWire } from './live-cover.wire.js';
import { createShapesWire } from './shapes.wire.js';
import { cancelLine, holdFor, sendsNow } from './details.model.js';
import { BG } from '../../strings/en.post-details.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { createWriteGuard, lostReply } from '../../core/write-guard.js';
import { WRITE } from '../../strings/en.write.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { createPostWatch, keepFocus } from './post.watch.js';

const P = STRINGS.post;
const C = STRINGS.caption;
const V = STRINGS.cover;
const ID = /^[\w-]{1,80}$/;
const EDITABLE = Object.freeze(['instagram', 'youtube']); // the caption tabs with their own words (Facebook uses Instagram's)
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

export async function mount(view, route) {
  const id = route.rest[0];
  const openAt = /^\d{1,5}$/.test(route.params?.at ?? '') ? Number(route.params.at) : null; // "Open that video" from Check
  if (!id || !ID.test(id)) {
    view.innerHTML = String(plainPage(P.noId));
    view.removeAttribute('aria-busy');
    return () => {};
  }
  const calls = postApi(api);
  const allow = createWriteGuard();
  let postHold = '';
  // Don't steal focus if the user moved on while waiting for the reply.
  const restore = (sel) => {
    if (here() && (!document.activeElement || document.activeElement === document.body)) $(sel)?.focus({ preventScroll: true });
  };
  const stop = new AbortController(); // the listeners sit on the shared #view: they go when this screen closes
  let alive = true;
  let root = null; // this screen's top element: gone from the view = another screen is shown, so nothing more is drawn
  const here = () => alive && Boolean(root) && view.contains(root);
  // open = the decision he pressed Change on (a row that needs him is open as well, plan.model.js)
  let st = { raw: null, data: null, rows: [], choice: 'slot', picked: { date: '', time: '' }, homeDay: '', homeFrom: '', busy: false, done: '', error: '', fbBusy: false,
    covers: null, coverPick: null, canWrite: null, coverStep: 'edit', coverPending: null, coverBusy: false, coverError: '', coverMaking: false,
    tab: 'instagram', trial: '', repeatFor: '', typed: null, capStep: 'edit', capBusy: false, capError: '', notice: null, open: '', off: [], lost: false }; // off = the platforms he turned off here, repeatFor = the repeat on YouTube he said yes to (repeatKey)
  const set = (patch) => { st = { ...st, ...patch }; };
  // W1.4: unsaved caption typing is kept in the browser and comes back when this video is opened again.
  const drafts = createDrafts({ storage: browserStorage() });
  const writer = createDraftWriter({ drafts, timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) } });
  drafts.sweep();
  const $ = (sel) => view.querySelector(sel);

  // ---- drawing ----
  const changed = () => EDITABLE.some((k) => captionChanged(st.data.pkg, k, st.typed[k])); // any tab typed but not saved
  const slot = () => slotFor(st.data, st.rows); // a platform at its limit moves the offered time while it is on
  const action = () => holdFor(mainAction({ rows: st.rows, choice: st.choice, slot: slot(), picked: st.picked, tz: st.data.tz, now: Date.now(), approvalId: st.data.approvalId, captionDirty: changed(), noOk: reasonNoOk(st.raw?.detail), trial: trialPick(st.raw?.accounts ?? null, st.trial) }), slip.dirty());
  const done = () => postingDone(st.rows, st.data.states, st.data.closed);
  const allOut = () => settled(st.rows, st.data.states, st.data.closed);
  const chosen = () => ({ rows: st.rows, choice: st.choice, waits: st.data.waits, slot: slot(), picked: st.picked, tz: st.data.tz, now: Date.now(), trial: trialPick(st.raw?.accounts ?? null, st.trial), rules: st.data.rules, localTz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const promise = () => ({ line: goLine(chosen()), notes: goNotes(chosen()) }); // the sentence and its notes, as true at this moment
  let promised = ''; // the ones on the screen
  const rowsOnPage = createPlanDraw($);
  // A cover is made from the finished video: without one there is nothing to make or choose, and the row says so.
  const noVideo = () => !coverChoices(st.covers).items.length && (st.noVideo || !st.data.renderId || !st.data.videoUrl);
  const locks = (detail, data, rows) => outLocks(detail?.item?.state ?? '', data.states, rows);
  const drawPlan = () => rowsOnPage(planRows({ ...chosen(), locked: locks(st.raw?.detail, st.data, st.rows), noVideo: noVideo(), covers: st.covers, coverMaking: st.coverMaking, coverNeeds: st.coverStep === 'warn' || Boolean(st.coverError),
    typed: st.typed, lang: st.data.lang, unsaved: changed(), captionNeeds: st.capStep === 'warn' || st.capBusy || Boolean(st.capError || st.notice), open: st.open }));
  const headNow = () => postHead({ states: st.data.states, posts: st.raw?.detail?.posts ?? [], rows: st.rows, detail: st.raw?.detail, approvalId: st.data.approvalId, contentId: id, tz: st.data.tz, now: Date.now() });
  function drawHead() {
    unsayHeld(); // saved or undone: the "save first" lines beside the posts go
    const stopped = stoppedLine(st.raw?.detail); // rejected or cancelled: no post button, nothing to set up
    const over = done() || Boolean(stopped);
    const state = headNow();
    // The bar is there only while this video can be scheduled from here: an OK and a connected account are got elsewhere.
    const canSend = st.rows.some((r) => r.canPost);
    const bar = !over && canSend && Boolean(st.data.approvalId);
    $('#p-head').innerHTML = String(headView({ line: headLine(chooseRows(st.rows, st.data.states)), off: stopped ? [] : offLines(st.rows, st.data.states), action: action(), done: done(), stopped, state, bar, note: homeDayNote({ day: st.homeDay, choice: st.choice, picked: st.picked, from: st.homeFrom }) }));
    const now = promise();
    promised = JSON.stringify(now);
    $('#p-go').innerHTML = bar ? String(goView({ ...now, action: action(), busy: st.busy, held: Boolean(postHold), quiet: rowLeads(st.data.states, st.rows), id })) : '';
    drawPlan();
    $('#p-when-box').hidden = over || !canSend;
    $('#p-edit').hidden = allOut() || Boolean(stopped);
    $('#p-cover-box').hidden = (allOut() && !liveWire.offered()) || Boolean(stopped); // a live post can still take another cover
    $('#p-where').hidden = Boolean(stopped) || !chooseRows(st.rows, st.data.states).length;
    const msg = $('#post-done');
    const bad = st.error || (st.lost ? P.lost : '');
    msg.textContent = postHold || (st.lost ? '' : st.done) || bad;
    msg.className = postHold ? 'say bad' : st.done && !st.lost ? 'chip ok' : bad ? 'say bad' : '';
  }
  const igOn = () => st.rows.some((r) => r.key === 'instagram' && r.on && r.canPost);
  const platsText = () => String(platformsView(chooseRows(st.rows, st.data.states), { fbBusy: st.fbBusy })) + (igOn() ? String(trialView({ accounts: st.raw?.accounts ?? null, value: st.trial })) : '');
  const drawPlats = () => { $('#p-plats').innerHTML = platsText(); };
  const whenText = () => String(whenView({ choice: st.choice, slotLabel: whenLabel(slot(), { tz: st.data.tz }), planned: slot().planned, after: slot().after, picked: st.picked }));
  const drawWhen = () => { $('#p-when').innerHTML = whenText(); };
  const drawCover = () => {
    $('#p-cover').innerHTML = String(coverView(coverChoices(st.covers), { step: st.coverStep, error: st.coverError, canMake: Boolean(st.data.renderId && !st.data.gone), making: st.coverMaking, busy: st.coverBusy, pickId: st.coverPick?.pickId ?? null, canUndo: st.canWrite !== false }));
    const undo = $('#p-cover [data-undo]');
    if (undo) undo.disabled = st.coverBusy;
    drawOptions($('#p-cover-opts'), { renderId: st.data.gone ? null : st.data.renderId, latest: latestRun(), line: coverLine(st.data.pkg, st.data.title), making: st.coverMaking });
    drawPlan();
  };
  const latestRun = () => st.covers?.runs?.[0] ?? null;
  /** His press of Make covers in the options box: the form is read and checked here; nothing starts unless it is fine. */
  function makeWithOptions() {
    const run = latestRun();
    const asked = readOptions($('#p-cover-opts'), run);
    if (!asked.ok) { set({ coverError: asked.error }); drawCover(); return undefined; }
    set({ coverError: '' });
    if (coverMaker.making || !allow('makeCovers')) return undefined;
    coverBase = run?.run ?? null;
    return coverMaker.click(asked.body);
  }
  const dirty = () => st.tab !== 'facebook' && captionChanged(st.data.pkg, st.tab, st.typed[st.tab]);
  const capLocked = () => st.capBusy || st.busy; // a caption save or a publish is on its way: no caption change now
  /** Save and Cancel on or off without redrawing the fields (the caret stays where he types). */
  const syncCapButtons = () => {
    const save = $('[data-cap="save"]');
    if (save) save.disabled = !dirty() || capLocked();
    const undo = $('#p-cap .ft [data-cap="cancel"]');
    if (undo) undo.disabled = !changed() || capLocked();
  };
  const captionText = () => String(captionView({ tab: st.tab, fields: st.typed, step: st.capStep, dirty: dirty(), changed: changed(), busy: st.capBusy, error: st.capError, lang: st.data.lang, notice: st.notice, waiting: cancelLine(st.raw?.detail?.posts), orphans: orphanTags(st.data.pkg, st.typed.instagram) }));
  const drawCaption = () => { $('#p-cap').innerHTML = captionText(); syncCapButtons(); drawPlan(); };
  const drawAll = () => {
    root.className = PAGE_CLASS; // read: the loading sentence goes, the page is shown
    $('#p-load').innerHTML = '';
    $('#p-top').innerHTML = String(postTopView({ title: st.data.title, lang: st.data.lang, id, make: st.data.madeFromScript, done: doneSteps({ made: Boolean(st.data.renderId), approved: Boolean(st.data.approvalId) }) }));
    $('#p-preview').innerHTML = String(previewView({ videoUrl: st.data.videoUrl, posterUrl: st.data.posterUrl, at: openAt, gone: st.data.gone, tz: st.data.tz }));
    drawPosts(); drawPlats(); drawWhen(); drawCover(); drawCaption();
  };
  /** The posts and what hangs on where they stand. */
  function drawPosts({ look = false } = {}) {
    wire.afterLoad();
    catchWire.afterLoad();
    if (look) liveWire.afterLook(); else liveWire.afterLoad();
    shapesWire.afterLoad();
    fbWire.afterLoad();
    decideWire.afterLoad({ look });
    slip.afterLoad(); // before the head: its post button is off while the slip has changes
    drawHead();
  }

  // ---- After Post: Change time, Try again, I posted it myself, Not on my account, Cancel this post, Export (after-post.flow.js) ----
  const wire = createAfterWire({ id, api, $, here, state: () => st, load: () => load(), ended: () => settle(), offered: () => catchWire.offered() }); // after-post.wire.js: the flow, its drawing and its focus
  // ---- This video: Approve, Reject, Cancel video (decide.wire.js). One request at a time on the whole screen (post.gate.js) ----
  const others = () => ({ publish: st.busy, caption: st.capBusy, cover: st.coverBusy, afterPost: wire.flow.state().busy, catchUp: catchWire.busy(), fbCut: fbWire.busy(), liveCover: liveWire.busy(), slip: slip.busy() });
  const decideWire = createDecideWire({ id, api, $, here, state: () => st, load: () => load(), blocked: () => anyInFlight(others()), captionDirty: () => changed(), unsaved: () => (slip.dirty() ? BG.holdPost : '') });
  // ---- Post it now (a missed post) and the Facebook cut's OK: a question first, one request at a time with the rest ----
  const asks = { id, api, $, here, state: () => st, load: () => load(), blocked: () => anyInFlight({ ...others(), ...decideWire.flags() }), ended: () => settle() };
  const catchWire = createCatchUpWire({ ...asks, onOffers: () => wire.offersChanged() });
  const fbWire = createFbCutWire({ ...asks, onAnswer: () => showWhere() });
  // ---- A new cover on a post that is live (live-cover.wire.js) ----
  const liveWire = createLiveCoverWire({ ...asks, pick: () => { set({ open: 'cover' }); drawPlan(); ($('#p-cover .cv') ?? $('[data-plan="cover"]'))?.focus(); } });
  const shapesWire = createShapesWire({ id, api, $, here, state: () => st, allow, restore, signal: stop.signal }); // a square or wide copy, a file for him
  // A change ended, done or failed: once nothing is on its way, a sentence that said to wait for it goes.
  const settle = () => { if (!anyInFlight({ ...others(), ...decideWire.flags() })) decideWire.settled(); };
  const ended = (patch) => { set(patch); settle(); };
  const may = (press) => mayPress(press, { ...others(), ...decideWire.flags() });
  const cover = createCoverWire({ id, api, calls, $, here, state: () => st, set, draw: () => drawCover(), may, allow, ended, restore, readPicks: (covers) => readPicks(covers), why, posted: () => allOut(), onPosted: () => liveWire.chosen() });
  const jump = createJump({ find: () => $('#p-preview video') }); // "Play it" at a check of the Approve box
  /** A flagged screen's "Play from" button of the Approve box: the preview jumps there and plays. */
  function playFrom(t) {
    const video = $('#p-preview video');
    if (!video || !Number.isFinite(t) || t < 0) return;
    jump.forget(); // this one plays on: no two seconds
    video.currentTime = t;
    video.scrollIntoView({ block: 'center' });
    video.focus();
    video.play()?.catch?.(() => {}); // a refused play leaves it paused at that moment
  }

  // ---- Before it goes out: the slip under the caption (details.wire.js) ----
  const slip = createDetailsWire({
    id, view, calls, $, here, state: () => st, set, load: () => load(), may, allow, ended, why, register: leaveGuard.set, signal: stop.signal,
    captionDirty: () => changed(), took: (pkg) => { set({ typed: captionsOf(pkg) }); drawCaption(); }, changed: () => drawHead(),
  });

  // ---- data ----
  const rowsOf = (data) => keepOff(platformRows({ ...data.rowsInput, repeatOk: st.repeatFor === repeatKey(data) }), st.off);
  /** { coverPick, canWrite } from the one ai-picks request: the phone (false) gets no Undo; unknown (null) keeps the cover's own clear Undo. */
  async function readPicks(covers) {
    const { picks, canWrite } = await loadCoverPicks(api, id);
    return { coverPick: canWrite === false ? null : coverUndo(picks, covers), canWrite };
  }
  async function load() {
    const got = await loadPost(api, id);
    const data = fromDetail({ ...got, now: Date.now() });
    // 409 = the render has no finished video (src/media/cover-choice.js): a normal state, not a fault to report.
    set({ noVideo: false });
    const covers = await loadCovers(api, data.renderId).catch((err) => { set(err?.status === 409 ? { noVideo: true } : { coverError: fmt(V.loadFailed, { why: why(err) }) }); return null; });
    const picked = await readPicks(covers);
    const posts = got.detail?.posts ?? [];
    const live = liveFacts(posts, await loadViews(api, liveIds(posts)));
    if (!here()) return;
    writer.flush(); // typing still waiting for its 500 ms is kept now, so the fresh read below does not show the old words
    // Locked words show what is saved: unsaved typing could never be saved now, and would hold "Try again" for good.
    const rows = rowsOf(data);
    const { typed, notice } = locks(got.detail, data, rows) ? { typed: captionsOf(data.pkg), notice: null } : restoreDrafts(drafts, id, data.pkg);
    const fromHome = st.data ? null : pickedFromHome(route.params?.day, data.usualTime, { tz: data.tz, now: Date.now(), from: route.params?.from }); // the free day he pressed on Home: the first load only
    set({ raw: got, lost: false, data, live, rows, covers, ...picked, typed, notice, choice: data.slot.date ? st.choice : 'pick',
      ...(fromHome ? { choice: 'pick', picked: fromHome, homeDay: fromHome.date, homeFrom: route.params?.from === 'calendar' ? 'calendar' : '' } : {}) });
    drawAll();
    watch.follow();
  }

  // ---- while a post is on its way (post.watch.js) ----
  /** What the posts part is drawn from: the same = nothing to draw. */
  const factsOf = (detail, data) => JSON.stringify([detail?.item?.state, data.approvalId, data.states]);
  /** Asks for the video once. Changed: only the parts about the posts are drawn; the preview plays on and his typing stays. */
  async function lookAgain() {
    const before = st.raw;
    const free = () => here() && st.raw === before && !anyInFlight({ ...others(), ...decideWire.flags() }); // a press of his reads the video itself
    if (!free()) return false;
    const detail = await api('GET', `/api/content/${encodeURIComponent(id)}`);
    if (!free()) return false;
    const raw = { ...before, detail };
    const data = fromDetail({ ...raw, now: Date.now() });
    if (factsOf(detail, data) === factsOf(before.detail, st.data)) return false;
    if (data.versionId !== st.data.versionId || data.renderId !== st.data.renderId) { await load(); return true; } // another version: everything is new
    const live = liveFacts(detail.posts ?? [], await loadViews(api, liveIds(detail.posts ?? [])));
    if (!free()) return false;
    writer.flush();
    const rows = rowsOf(data);
    const fields = [[platsText, drawPlats], [whenText, drawWhen], [captionText, drawCaption]].map(([text, draw]) => ({ text, draw, was: text() }));
    const wordsClosed = locks(detail, data, rows) && !locks(before.detail, st.data, st.rows);
    set({ raw, data, live, rows, done: '', ...(wordsClosed ? { typed: captionsOf(data.pkg), notice: null } : {}) });
    // Fields that would read the same are not drawn: a date half typed and a long caption's place in it stay.
    keepFocus(view, () => { drawPosts({ look: true }); for (const f of fields) if (f.text() !== f.was) f.draw(); syncCapButtons(); });
    const head = headNow();
    $('#p-now').textContent = [head?.title, head?.line].filter(Boolean).join('. '); // read out: nobody pressed anything
    return true;
  }
  const watch = createPostWatch({
    read: lookAgain, facts: () => (st.data ? { states: st.data.states, posts: st.raw?.detail?.posts ?? [] } : {}), page: document, signal: stop.signal,
    lost: (lost) => { set({ lost }); if (here()) drawHead(); },
    timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t), now: () => Date.now() },
  });

  // ---- Make covers (a video with none): one job, then a look every 5 s for at most 3 minutes ----
  let coverBase = null; // the newest covers when he pressed: new covers are another set than this one
  const coverMaker = createCoverMaker({
    request: (options) => calls.makeCovers(st.data.renderId, coverLine(st.data.pkg, st.data.title), options),
    found: async () => {
      const answer = await loadCovers(api, st.data.renderId);
      const has = newRunSince(answer, coverBase);
      if (has && here()) set({ covers: answer });
      return has;
    },
    onChange: ({ making, error }) => { set({ coverMaking: making, coverError: error }); if (here()) drawCover(); },
    timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id), now: () => Date.now() },
  });

  // What is on the screen is not what would go out: why, or ''.
  const unsavedWhy = () => (slip.dirty() ? BG.holdPost : changed() ? P.saveCaptionFirst : '');
  const sayHeld = (selector, why) => { const line = $(selector); if (line) { line.className = 'say bad'; line.textContent = why; } };
  /** Saved or undone: the "save or undo first" lines go. */
  const unsayHeld = () => ['#p-after-say', '#p-catch-say'].forEach((selector) => {
    const line = $(selector);
    if ((line?.textContent === BG.holdPost && !slip.dirty()) || (line?.textContent === P.saveCaptionFirst && !changed())) line.textContent = '';
  });

  // ---- Where ----
  view.addEventListener('click', (ev) => {
    const t = ev.target.closest('button');
    if (t && t.dataset.reload !== undefined) return start();
    if (!t || t.disabled || !st.data) return;
    if (!t.dataset.catch) catchWire.leave(); // any other press drops the open "Post it now" question first
    if (!t.dataset.live) liveWire.leave();
    // Unsaved words in the slip or the caption boxes: "Post it now" and "Try again" wait for Save or Undo, and say so beside the button.
    if ((t.dataset.catch || t.dataset.after) && unsavedWhy() && sendsNow({ catchKind: t.dataset.catch, afterKind: t.dataset.after, open: wire.flow.state().action?.kind })) {
      return sayHeld(t.dataset.catch ? '#p-catch-say' : '#p-after-say', unsavedWhy());
    }
    if (t.dataset.go) return goFix(t.dataset.go, t.dataset.key);
    if (t.dataset.after) return may(t.dataset.after === 'no' ? 'afterKeep' : 'after') ? wire.onClick(t) : undefined;
    if (t.dataset.pd) return decideWire.onClick(t);
    if (t.dataset.catch) return catchWire.onClick(t);
    if (t.dataset.live) return liveWire.onClick(t);
    if (t.dataset.shape) return shapesWire.onClick(t);
    if (t.dataset.fbok) { set({ open: 'where' }); return fbWire.onClick(t); } // the row stays open: he reads there what came of it
    if (t.dataset.seek) return playFrom(Number(t.dataset.seek));
    if (t.dataset.play) return jump.play(Number(t.dataset.play));
    if (t.dataset.pf) { const rows = togglePlatform(st.rows, t.dataset.pf); set({ rows, off: offKeys(rows, st.off), done: '', error: '', open: 'where' }); drawPlats(); drawWhen(); drawHead(); slip.draw(); $(`[data-pf="${t.dataset.pf}"]`)?.focus(); return; }
    if (t.dataset.repeat) return sendToo();
    if (t.dataset.fbfix === 'make') return makeFb();
    if (t.dataset.when) { set({ choice: t.dataset.when, done: '', error: '', open: 'when' }); drawWhen(); drawHead(); $(`[data-when="${t.dataset.when}"]`)?.focus(); return; }
    if (t.dataset.plan) { set({ open: st.open === t.dataset.plan ? '' : t.dataset.plan }); drawPlan(); $(`[data-plan="${t.dataset.plan}"]`)?.focus(); return; }
    if (t.id === 'post-go') return go();
    if (t.dataset.tab) { set({ tab: t.dataset.tab, capStep: 'edit', capError: '' }); drawCaption(); $(`[data-tab="${t.dataset.tab}"]`)?.focus(); return; }
    if (t.dataset.cap) return captionAction(t.dataset.cap);
    if (t.dataset.draft) return draftAction(t.dataset.draft);
    if (t.classList.contains('cv') && !t.classList.contains('on')) return cover.change({ run: t.dataset.run, id: t.dataset.id });
    if (t.dataset.undo && st.canWrite === false) return undefined; // the phone cannot undo: the button is not drawn, and a click that got here is ignored
    if (t.dataset.undo === 'cover') return cover.change('clear');
    if (t.dataset.undo && t.dataset.undo === st.coverPick?.pickId) return cover.change({ undoPick: t.dataset.undo });
    if (t.dataset.cv === 'make') { coverBase = latestRun()?.run ?? null; return !coverMaker.making && allow('makeCovers') && coverMaker.click(); }
    if (t.dataset.cv === 'make-opts') return makeWithOptions();
    if (t.dataset.cv) return cover.act(t.dataset.cv);
  }, { signal: stop.signal });

  const showWhere = () => { set({ open: 'where' }); drawPlan(); }; // an answer about Facebook came: its row is open, whatever he opened meanwhile
  /** "Send it to YouTube too": its title or its file is there already, and he wants it there all the same. Nothing is sent before the main button. */
  function sendToo() {
    set({ repeatFor: repeatKey(st.data), off: st.off.filter((k) => k !== 'youtube'), done: '', error: '', open: 'where' });
    set({ rows: rowsOf(st.data) });
    drawPlats(); drawWhen(); drawHead(); slip.draw();
    $('[data-pf="youtube"]')?.focus();
  }

  async function makeFb() {
    if (st.fbBusy || !allow('fb')) return;
    set({ fbBusy: true }); showWhere(); drawPlats();
    const say = $('#p-plats-say');
    try {
      await calls.makeFbVersion(id);
      if (!here()) return;
      showWhere();
      say.className = 'say'; say.textContent = P.fbStarted;
    } catch (err) {
      if (!here()) return;
      set({ fbBusy: false }); showWhere(); drawPlats();
      say.className = 'say bad'; say.textContent = lostReply(err) ? WRITE.unknown : fmt(P.fbFailed, { why: why(err) });
    }
    restore('#p-plats-say');
  }

  async function go() {
    if (!may('post') || postHold) return;
    if (!allow('publish')) return; // first: a press that only shows the next slot counts too, so its second tap sends nothing
    // The slot shown may have passed while the page stayed open: offer the next free one (worked out now) instead of doing nothing.
    const now = Date.now();
    const fresh = st.choice === 'slot' ? slotFor(fromDetail({ ...st.raw, now }), st.rows) : null;
    const check = slotOnClick({ choice: st.choice, slot: slot(), fresh, tz: st.data.tz, now });
    if (check.step !== 'send') {
      set({ data: check.slot ? Object.freeze({ ...st.data, [slot() === st.data.later ? 'later' : 'slot']: check.slot }) : st.data, choice: check.step === 'pick' ? 'pick' : st.choice, done: '', error: check.note });
      drawWhen(); drawHead(); $('#post-go')?.focus();
      return;
    }
    if (JSON.stringify(promise()) !== promised) { // "tomorrow" became "today" at midnight: he reads the new sentence first
      set({ done: '', error: PLAN.lineChanged });
      drawWhen(); drawHead(); $('#post-go')?.focus();
      return;
    }
    const a = action();
    if (a.disabled) { drawHead(); return; } // the button was drawn on before something changed: show why it is off
    const when = a.mode === 'now' ? '' : whenLabel(st.choice === 'slot' ? slot() : st.picked, { tz: st.data.tz });
    set({ busy: true, done: '', error: '' }); drawHead(); syncCapButtons();
    let asks = false; // the other video went out on YouTube after this page was read: it is read again, and Where asks him
    try {
      await calls.publish(id, a.body);
      if (!here()) return;
      set({ repeatFor: '' }); // his yes to a repeat on YouTube was for this press
      try {
        await load();
        set({ done: doneText({ platforms: a.body.platforms, mode: a.mode, when, trial: a.body.instagramTrial ?? null }) });
      } catch {
        postHold = WRITE.postSaved;
      }
    } catch (err) {
      if (!here()) return;
      if (lostReply(err)) {
        postHold = WRITE.postUnknown;
        await load().catch(() => {});
      } else {
        asks = err?.code === 'youtube_repeat' && await load().then(() => true, () => false);
        set({ error: fmt(P.failed, { why: asks ? `${PLAN.ytWaits}.` : why(err) }) });
      }
    } finally {
      if (here()) {
        ended({ busy: false });
        drawHead(); syncCapButtons();
        restore('#post-done');
        if (done()) $('#post-done').scrollIntoView({ block: 'center' }); // the bar he pressed is gone: what happened is said at the top
        if (asks) $('[data-repeat]')?.scrollIntoView({ block: 'center' });
      }
    }
  }

  view.addEventListener('keydown', (ev) => { if (st.data && !wire.onKey(ev) && !decideWire.onKey(ev) && !catchWire.onKey(ev) && !fbWire.onKey(ev) && !liveWire.onKey(ev)) closeQuestion(ev); }, { signal: stop.signal }); // Escape closes an open question

  /** Escape closes the cover or the caption question: nothing is sent, and his typing stays in the box. */
  function closeQuestion(ev) {
    if (ev.key !== 'Escape') return;
    if (st.coverStep === 'warn') cover.act('cancel');
    else if (st.capStep === 'warn') { set({ capStep: 'edit' }); drawCaption(); $('[data-cap="save"]')?.focus(); }
    else return;
    ev.preventDefault();
  }

  // ---- When: the picked day and time ----
  view.addEventListener('input', (ev) => {
    if (!st.data) return;
    const el = ev.target;
    if (wire.onInput(el) || decideWire.onInput(el)) return; // a field of an open form or question: kept by its flow
    if (el.name === 'same') { const frames = $('#cvo-frames'); if (frames) frames.disabled = el.checked; return; } // the same frames: the number of frames does not apply
    if (el.name === 'p-trial') { set({ trial: el.value, done: '', error: '' }); drawHead(); return; }
    if (el.id === 'pick-date' || el.id === 'pick-time') {
      set({ picked: { ...st.picked, [el.id === 'pick-date' ? 'date' : 'time']: el.value }, done: '', error: '', open: 'when' });
      drawHead();
      return;
    }
    const field = { 'cap-text': ['instagram', 'caption'], 'cap-tags': ['instagram', 'hashtags'], 'cap-title': ['youtube', 'title'], 'cap-desc': ['youtube', 'description'] }[el.id];
    if (!field) return;
    const [key, name] = field;
    set({ typed: { ...st.typed, [key]: { ...st.typed[key], [name]: el.value } }, capStep: 'edit', capError: '', open: 'caption' });
    const fields = st.typed[key];
    writer.write(id, name, el.value, captionsOf(st.data.pkg)[key][name]); // kept after 500 ms of no typing
    $('#cap-count').textContent = fmt(C.count, { n: [...(key === 'instagram' ? joinCaption(fields.caption, fields.hashtags) : fields.title)].length, max: key === 'instagram' ? 2200 : 100 });
    syncCapButtons();
    drawHead(); // an unsaved caption holds the main button (the head is outside the caption: the focus stays in the field)
  }, { signal: stop.signal });

  /** A failed post's "Change the caption / the tags": takes him to the place where that is changed. */
  function goFix(what, key) {
    if (what === 'tags') {
      const toggle = $('#p-before [data-bg="toggle"]');
      if (toggle?.getAttribute('aria-expanded') !== 'true') toggle?.click();
      return (toggle?.hidden ? $('#bg-tag') : toggle)?.focus(); // a slip with unsaved changes stands open and has no button to close it
    }
    set({ open: 'caption', tab: key === 'youtube' ? 'youtube' : 'instagram', capStep: 'edit', capError: '' });
    drawPlan(); drawCaption(); $(`[data-tab="${st.tab}"]`)?.focus();
  }

  // ---- Caption ----
  async function captionAction(kind) {
    if (capLocked() || !may(kind === 'cancel' ? 'captionCancel' : 'captionSave')) return; // no save while anything is on its way
    set({ open: 'caption' }); // the row stays open: he reads here what came of it
    if (kind === 'add-tags') return addStoredTags();
    if (kind === 'cancel') { forgetAll(drafts, writer, id); set({ capStep: 'edit', capError: '', typed: captionsOf(st.data.pkg), notice: null }); drawCaption(); drawHead(); $(`[data-tab="${st.tab}"]`)?.focus(); return; }
    const checked = withCaption(st.data.pkg, st.tab, st.typed[st.tab]);
    if (checked.error) { set({ capError: checked.error }); drawCaption(); return; }
    if (changeStep({ approved: Boolean(st.data.believes.approvalId), confirmed: kind === 'confirm' }) === 'warn') {
      set({ capStep: 'warn' }); drawCaption(); focusInPlace($('#p-cap [data-hold="cap"]')); return; // the question, not a button: a second Enter does nothing
    }
    if (!allow('caption:' + st.tab)) return;
    const savedTab = st.tab; // he may switch tabs while it saves
    const heldKept = heldFields(st.notice, savedTab, st.typed, captionsOf(st.data.pkg)); // typing held because the saved words changed stays kept
    set({ capStep: 'edit', capBusy: true }); drawCaption();
    let saved;
    try {
      saved = await calls.savePackage(id, checked.pkg, st.data.versionId, undefined, st.data.believes);
    } catch (err) {
      if (!here()) return;
      if (err?.code === 'approval_changed') { await askCaptionAgain(savedTab); return; }
      ended({ capBusy: false, capError: err?.code === 'version_stale' ? C.changedElsewhere : lostReply(err) ? WRITE.unknown : fmt(C.failed, { why: why(err) }) }); drawCaption();
      restore('[data-cap="save"]');
      return;
    }
    forgetPlatform(drafts, writer, id, savedTab, heldKept); // saved: the kept typing of these fields is no longer needed
    set({ done: '', error: '' }); // "Scheduled for ..." is no longer so: a new version cancels the waiting posts
    try {
      await load();
    } catch {
      // Saved, but the fresh copy did not come: show the saved words as saved (no second version by accident) and no OK (a new version has none).
      if (!here()) return;
      set({ data: Object.freeze({ ...st.data, pkg: checked.pkg, versionId: saved?.versionId ?? null, approvalId: null, believes: Object.freeze({ approvalId: null, waitingPostIds: [] }) }), capError: C.savedNoRefresh });
      drawHead();
      return;
    } finally {
      if (here()) {
        ended({ capBusy: false }); drawCaption();
        restore(`[data-tab="${st.tab}"]`);
      }
    }
    if (here()) $('#p-cap .say').textContent = C.saved;
  }

  /** The OK or the waiting posts changed elsewhere: nothing was saved. The video is read again, his words stay and he is asked with what is true now. */
  async function askCaptionAgain(tab) {
    const { typed, data } = st;
    let read = true;
    try { await load(); } catch { read = false; }
    if (!here()) return;
    // posted or stopped meanwhile: the caption part is not shown, so the words stand at the top
    const gone = settled(st.rows, st.data.states, st.data.closed) || Boolean(stoppedLine(st.raw?.detail));
    const warn = read && !gone && Boolean(st.data.believes.approvalId);
    // the tab he saved comes back: the question and its "yes" are about that one
    ended({ tab, capBusy: false, capStep: warn ? 'warn' : 'edit', capError: BG.changed, ...(gone ? { done: '', error: BG.changed } : {}), ...(st.data.versionId === data.versionId ? { typed } : {}) });
    drawCaption(); drawHead();
    if (warn) focusInPlace($('#p-cap [data-hold="cap"]'));
    else restore('[data-cap="save"]');
  }

  /** "Add them": the stored tags that are not in the caption go into the Hashtags box. Only the box: Save caption posts them. */
  function addStoredTags() {
    const ig = st.typed.instagram;
    const hashtags = [ig.hashtags, ...orphanTags(st.data.pkg, ig)].filter(Boolean).join(' ');
    set({ typed: { ...st.typed, instagram: { ...ig, hashtags } }, capStep: 'edit', capError: '' });
    writer.write(id, 'hashtags', hashtags, captionsOf(st.data.pkg).instagram.hashtags);
    drawCaption(); drawHead();
    $('#cap-tags')?.focus();
  }

  /** The notice's two buttons: put the saved words back for good, or bring back the typing that waited because the saved words changed. */
  function draftAction(kind) {
    if (capLocked()) return;
    set({ open: 'caption' });
    if (kind === 'discard') { forgetAll(drafts, writer, id); set({ capStep: 'edit', capError: '', typed: captionsOf(st.data.pkg), notice: null }); }
    else if (kind === 'keep' && st.notice) set({ typed: bringBack(drafts, id, st.data.pkg, st.typed, st.notice.held), notice: null, capStep: 'edit', capError: '' });
    else return;
    drawCaption(); drawHead();
  }

  window.addEventListener('pagehide', () => writer.flush(), { signal: stop.signal }); // the page is closing: keep the last words now
  // The cleanup goes back at once and the video loads after: leaving mid-load must not draw into (or replace) the next screen.
  function start() {
    view.setAttribute?.('aria-busy', 'true');
    view.innerHTML = String(postPage());
    root = view.firstElementChild;
    load().catch((err) => {
      if (here()) view.innerHTML = String(plainPage(fmt(P.loadFailed, { why: why(err) }), { retry: true }));
    }).finally(() => {
      if (alive) view.removeAttribute('aria-busy');
    });
  }
  start();
  return () => { alive = false; jump.forget(); shapesWire.stop(); writer.flush(); coverMaker.stop(); decideWire.stop(); slip.stop(); stop.abort(); };
}
