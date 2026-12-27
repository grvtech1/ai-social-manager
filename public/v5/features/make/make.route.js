// App v5 P1D (PR D4): the Make screen (#/make/<contentId>). Browser only: loads the answers, then hands the work to small
// controllers: make.draw.js (slots), make.actions.js (changes, one at a time), make.play.js (Play all) and make.poll.js
// (polls while a shot is queued or making: stops on a 4xx, backs off on a 5xx, waits while the tab is hidden). Nothing is
// written just by opening the page. Only Next (make.actions.js) makes a version of the video, after it asked and he confirmed.
import { api } from '../../../v2/core/dom.js';
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { loadMake, makeApi, plainError } from './make.api.js';
import { fromMake, nextState } from './make.data.js';
import { hasActiveShot } from './board.model.js';
import { selectedLine, moveSelection, hintedSelection } from './shot.model.js';
import { loadingView, errorView } from './states.view.js';
import { createPoller, createRefresher, afterFailure } from './make.poll.js';
import { createDrawer } from './make.draw.js';
import { createActions } from './make.actions.js';
import { createPlayer } from './make.play.js';
import { createVoiceWords } from './voice-words.actions.js';
import { createWriteGuard } from '../../core/write-guard.js';
import { isOff } from './off.js';
import { createDrafts, browserStorage } from '../../core/drafts.js';
import { createDraftWriter } from '../../core/draft-writer.js';
import { createShotDrafts } from './shot-drafts.js';
import { chooseFiles } from './choose-files.js';
import { createStart } from './start.flow.js';
import { nothingStarted } from './choose.model.js';
import { createLineFile } from './line-file.actions.js';
import { createTries } from './tries.actions.js';
import { createClipWords } from './clip-words.actions.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const M = STRINGS.make;
const ID = /^[\w-]{1,80}$/;
const CLICKABLE = '[data-shot],[data-seg],[data-fix],[data-look],[data-mode],[data-one],[data-undo],[data-retry],[data-act],[data-shotdraft],[data-start],[data-startask],[data-lf],[data-tries],[data-cw]';
const START_FOCUS = Object.freeze({ safe: '[data-startask="no"]', opener: '[data-start="ask"]', status: '#ms-say', panel: '#ms-body' }); // where the start panel puts the focus
const FIRST_UI = Object.freeze({ selected: null, shotsOpen: false, peaks: null, oneOpen: false, note: null, busy: false, error: null, confirm: null, recapture: [], session: { changes: [], mixPickId: null }, remaking: null, wait: null, masterJobs: {}, savedNow: [], reuseFrom: {}, threeAction: {}, pollError: '', pollFix: '', playOpen: false, playing: false, playIndex: 0, playT: 0, playMarkT: 0 });
/** A card was pressed: its panel opens under all three, so it is scrolled to, once when it opens and once more when its words are in. */
function inSight(ctx, shown) {
  const { open, loading } = ctx.start.state();
  if (open && open !== shown) ctx.$('.mk-slip')?.scrollIntoView({ block: 'nearest' });
  return loading ? '' : open;
}
const plainPage = (text) => String(html`<div class="wrap make-page"><div class="board-state" role="alert"><span>${text}</span><a class="btn sm" href="#/videos">${M.back}</a></div></div>`);

/** A failed refresh: a 4xx stops the polling and says so with the server's words (a 401 tells him how to sign in again). */
function refreshFailed(ctx, err, verdict = afterFailure(err, 1)) {
  if (verdict.stop) ctx.poller.stop();
  const why = plainError(err);
  ctx.set(verdict.stop ? { pollError: fmt(M.pollStopped, { why }), pollFix: M.pollStoppedFix } : { pollError: fmt(M.pollFailed, { why }), pollFix: '' });
}

/** The read the polls and the changes share: the make answer and the estimates, newest first, never two at once. */
function wireRefresh(ctx, box) {
  ctx.refresher = createRefresher(async () => {
    const [make, estimates] = await Promise.all([ctx.calls.make(ctx.id), ctx.calls.estimates(ctx.id).catch(() => null)]);
    return { make, estimates };
  });
  ctx.refresh = async () => {
    const a = await ctx.refresher.refresh();
    if (a && box.alive) box.state = nextState(box.state, a.make, { estimates: a.estimates, preflight: box.preflight });
  };
  ctx.refreshAfterChange = async () => { // always one read after a change, even when polling had stopped on a 4xx
    try { await ctx.refresh(); ctx.set({ pollError: '', pollFix: '' }); } catch (err) { refreshFailed(ctx, err); }
  };
  ctx.poller = createPoller({
    tick: async () => { await ctx.refresh(); ctx.set({ pollError: '', pollFix: '' }); ctx.draw(); },
    active: () => box.alive && box.state !== null && hasActiveShot(box.state),
    hidden: () => document.hidden,
    onFail: (err, verdict) => { refreshFailed(ctx, err, verdict); ctx.draw(); },
  });
}

/** The screen's shared parts: the state, the ui, the calls, and the controllers that use them. */
function createContext(view, id, { call = api, shot = null } = {}) {
  const stop = new AbortController();
  const box = { alive: true, state: null, preflight: undefined, ui: FIRST_UI };
  let hint = shot; // the shot a return link named: used for the first screen only, then he is the one who chooses
  const ctx = {
    id, view, api: call, calls: makeApi(call), choose: chooseFiles, signal: stop.signal,
    get state() { return box.state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    alive: () => box.alive,
    go: (hash) => { window.location.hash = hash; },
    here: () => box.alive && view.querySelector('.make-page') !== null,
    $: (sel) => view.querySelector(sel),
    adopt: (state, preflight) => { box.state = state; box.preflight = preflight; box.ui = { ...FIRST_UI, selected: hintedSelection(state, hint), shotsOpen: state.lines.some((l) => l.lineId === hint) }; hint = null; },
  };
  wireRefresh(ctx, box);
  // W1.4: the words he types in "What the clip shows" are kept in the browser until the shot is sent.
  const drafts = createDrafts({ storage: browserStorage() });
  const writer = createDraftWriter({ drafts, timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) } });
  drafts.sweep();
  ctx.flushDrafts = () => writer.flush();
  ctx.shotDrafts = createShotDrafts({ drafts, writer, id });
  ctx.drafts = drafts; // also his choices in "Use my own file"
  ctx.drawer = createDrawer(view, ctx);
  ctx.lineFile = createLineFile(ctx);
  ctx.tries = createTries(ctx);
  ctx.clipWords = createClipWords(ctx);
  // After a draw, what the screen now needs and has not read yet is read (each once for a version of the video).
  ctx.draw = () => { ctx.drawer.draw(); ctx.clipWords.wanted(); ctx.tries.wanted(); };
  ctx.actions = createActions(ctx);
  ctx.player = createPlayer(ctx);
  ctx.voiceWords = createVoiceWords(ctx);
  let shown = ''; // the way whose panel under the three cards has been brought into sight
  ctx.start = createStart({
    id, call, showWords: () => ctx.voiceWords.show(), reload: () => ctx.refreshAfterChange(), alive: () => box.alive, blocked: () => box.ui.busy, hidden: () => document.hidden,
    onChange: (focus) => { ctx.draw(); const el = START_FOCUS[focus] ? ctx.$(START_FOCUS[focus]) : null; if (el) focusInPlace(el); shown = inSight(ctx, shown); },
  });
  ctx.dispose = () => { box.alive = false; writer.flush(); stop.abort(); ctx.poller.stop(); ctx.player.dispose(); ctx.start.dispose(); };
  return ctx;
}

async function loadWave(ctx) {
  const asset = ctx.state?.voice.assetId;
  if (!asset) return;
  try { const r = await ctx.calls.waveform(asset); if (ctx.alive()) { ctx.set({ peaks: Array.isArray(r?.peaks) ? r.peaks : null }); ctx.draw(); } } catch { /* the bars stay flat: the voice status still shows */ }
}

/** start(): the loading cards, then the screen, or the load error with Try again. A second start while one runs is dropped. */
function createLoader(ctx) {
  let starting = false;
  async function start() {
    if (starting) return;
    starting = true;
    ctx.view.innerHTML = String(loadingView());
    ctx.view.removeAttribute('aria-busy');
    try {
      const got = await loadMake(ctx.api, ctx.id);
      if (!ctx.alive()) return;
      const s = fromMake(got.make, got);
      if (!s.ok) throw new Error(M.answerBroken); // a null or garbled answer is a load error, never "no lines"
      ctx.adopt(s, got.preflight);
      ctx.set(ctx.shotDrafts.restore(s.lines)); // typing kept from before, with its notice
      ctx.drawer.mountShell();
      ctx.draw();
      // Opened on a shot a return link named (not the first one, or one under the three ways): bring its card into view, as choosing it by hand does.
      if (ctx.ui.selected && (ctx.ui.shotsOpen || ctx.ui.selected !== s.lines[0]?.lineId)) ctx.$(`[data-shot="${CSS.escape(ctx.ui.selected)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      ctx.poller.resume(); // Try again after a stop starts the polling over
      loadWave(ctx);
      ctx.voiceWords.load(); // W0.3: the words a ZONOS voice run stopped on (nothing when there are none)
      if (s.canWrite && nothingStarted(s)) ctx.start.peek(); // the three ways say what holds one back
    } catch (err) {
      if (ctx.alive()) ctx.view.innerHTML = String(errorView(fmt(M.loadFailed, { why: plainError(err) })));
    } finally {
      starting = false;
    }
  }
  return Object.freeze({ start });
}

/** Clicks and keys. Try again works before any state exists (a failed first load). */
export function createEvents(ctx, loader) {
  const { actions, player } = ctx;
  function select(lineId, { focus = false } = {}) {
    if (!ctx.state.lines.some((l) => l.lineId === lineId)) return;
    ctx.set({ selected: lineId, shotsOpen: true, wait: null, error: ctx.ui.error?.where === 'shot' ? null : ctx.ui.error });
    ctx.draw();
    const card = ctx.$(`[data-shot="${CSS.escape(lineId)}"]`);
    if (focus) card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const closeOne = () => { ctx.set({ oneOpen: false }); ctx.draw(); ctx.$('[data-mode="one"]')?.focus(); };
  const ACTS = Object.freeze({
    play: () => player.start(), 'play-close': () => player.stop(), 'play-toggle': () => player.toggle(),
    remake: () => actions.remake(selectedLine(ctx.state, ctx.ui.selected).lineId), undo: () => actions.sideUndo(),
    master: () => actions.master(selectedLine(ctx.state, ctx.ui.selected).lineId), promote: () => actions.promote(selectedLine(ctx.state, ctx.ui.selected).lineId),
    reuse: () => actions.reuse(selectedLine(ctx.state, ctx.ui.selected).lineId),
    'three-word': () => actions.pickAction('word'), 'three-repair': () => actions.pickAction('repair'), 'three-object': () => actions.pickAction('object'),
    rest: () => actions.makeRest(), plan: () => actions.plan(), 'one-cancel': closeOne,
    next: () => actions.next(), 'apply-confirm': () => actions.apply(true), 'apply-cancel': () => actions.cancelApply(),
    'vw-save': () => ctx.voiceWords.save(), 'vw-dismiss': () => ctx.voiceWords.dismiss(),
    shots: () => { ctx.set({ shotsOpen: !ctx.ui.shotsOpen }); ctx.draw(); },
  });
  function route(d) {
    if ('shot' in d) select(d.shot);
    else if ('seg' in d) select(d.seg, { focus: true });
    else if ('fix' in d) select(d.fix, { focus: true }); // Fix shot N in the head: the first line that cannot go in
    else if ('look' in d) actions.pickLook(d.look);
    else if (d.mode === 'mix') actions.mix();
    else if (d.mode === 'one') { ctx.set({ oneOpen: !ctx.ui.oneOpen }); ctx.draw(); }
    else if ('one' in d) actions.oneLook(d.one);
    else if ('undo' in d) actions.undoPick(d.undo);
    else if (d.shotdraft === 'discard') actions.discardShotDraft(selectedLine(ctx.state, ctx.ui.selected).lineId);
    else if ('retry' in d) actions.remake(d.retry);
    else ACTS[d.act]?.();
  }
  const FILE_ACTS = Object.freeze({
    open: () => ctx.lineFile.open(selectedLine(ctx.state, ctx.ui.selected).lineId), close: () => ctx.lineFile.close(), again: () => ctx.lineFile.again(),
    send: () => ctx.lineFile.send(), yes: () => ctx.lineFile.send(true), cancel: () => ctx.lineFile.keep(),
    'at-start': () => ctx.lineFile.atPlayer('start'), 'at-end': () => ctx.lineFile.atPlayer('end'),
  });
  const TRY_ACTS = Object.freeze({ show: () => ctx.tries.show(true), hide: () => ctx.tries.show(false), use: () => ctx.tries.use(), yes: () => ctx.tries.use(true), cancel: () => ctx.tries.keep() });
  const allow = createWriteGuard();
  function onClick(ev) {
    const el = ev.target.closest(CLICKABLE);
    if (!el || isOff(el)) return;
    if (el.dataset.act === 'reload') { loader.start(); return; }
    if (!ctx.state) return;
    const d = el.dataset;
    if (d.lf) { FILE_ACTS[d.lf]?.(); return; }
    if (d.tries) { TRY_ACTS[d.tries]?.(); return; }
    if (d.cw) { if (d.cw === 'again') ctx.clipWords.again(); else ctx.clipWords.copy(); return; }
    if (d.startask) { if (d.startask !== 'go' || allow('start')) ctx.start.answer(d.startask); return; }
    if (d.start) { ctx.start.act(d.start); return; }
    const line = selectedLine(ctx.state, ctx.ui.selected)?.lineId;
    const action = d.retry ? 'remake' : d.mode === 'mix' ? 'mix' : d.act;
    if (['remake', 'master', 'promote', 'rest', 'plan', 'mix', 'next', 'vw-save', 'undo'].includes(action)
        && !allow(action + ':' + (d.retry ?? line))) return;
    route(d);
  }
  function onKey(ev) {
    if (!ctx.state || ctx.ui.playOpen) return; // the preview's own keys listen on the document (make.play.js)
    if (ev.target.closest?.('dialog')) return; // the file dialog closes itself on Escape (its cancel event)
    if (ev.key === 'Escape' && ev.target.closest?.('.ms-ask') && ctx.start.escape()) { ev.preventDefault(); return; }
    if (ev.key === 'Escape' && ctx.ui.oneOpen) { ev.preventDefault(); closeOne(); return; }
    if (ev.key === 'Escape' && ctx.ui.confirm) { ev.preventDefault(); actions.cancelApply(); return; }
    if (!ev.target.closest?.('[data-shot]') || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const next = moveSelection(ctx.state.lines.map((l) => l.lineId), ctx.ui.selected, ev.key);
    if (!next) return;
    ev.preventDefault();
    select(next, { focus: true });
  }
  return Object.freeze({ onClick, onKey });
}

/** mount(view, route, deps?) -> cleanup. deps (tests): api. #/make/<id>?shot=<line id> opens with that shot selected (when the video has it). */
export async function mount(view, route, deps = {}) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) { view.innerHTML = plainPage(M.noId); view.removeAttribute('aria-busy'); return () => {}; }
  const ctx = createContext(view, id, { call: deps.api ?? api, shot: typeof route.params?.shot === 'string' ? route.params.shot : null });
  const loader = createLoader(ctx);
  const events = createEvents(ctx, loader);
  view.addEventListener('click', events.onClick, { signal: ctx.signal });
  view.addEventListener('keydown', events.onKey, { signal: ctx.signal });
  view.addEventListener('input', (ev) => { // what he types in "What the clip shows" is kept for its line (no redraw)
    const box = ev.target.closest?.('[data-shottext]');
    if (box && ctx.state) ctx.actions.typeShot(box.dataset.shottext, box.value);
    const from = ev.target.closest?.('[data-reusefrom]'); // the second of his reel a clip starts at (no redraw)
    if (from && ctx.state) ctx.actions.typeFrom(from.dataset.reusefrom, from.value);
    const word = ev.target.closest?.('[data-vw]'); // the spelling of a word the voice stopped on
    if (word && ctx.state) ctx.voiceWords.type(word.dataset.vw, word.value);
    const own = ev.target.closest?.('input[data-lffield]'); // where his file starts and ends (no redraw)
    if (own && ctx.state) ctx.lineFile.field(own.dataset.lffield, own.value);
  }, { signal: ctx.signal });
  view.addEventListener('change', (ev) => {
    const d = ev.target.dataset ?? {};
    if (!ctx.state) return;
    if (d.startvoice) ctx.start.pick(d.startvoice);
    else if (d.startclips) ctx.start.pickClips(d.startclips);
    else if (d.lfpick) ctx.lineFile.pick(d.lfpick);
    else if (d.trypick) ctx.tries.pick(d.trypick, ev.target.value);
    else if (d.lffield === 'name' || d.lffield === 'fit') { ctx.lineFile.field(d.lffield, ev.target.value); ctx.draw(); }
  }, { signal: ctx.signal });
  // These three do not bubble, so they are caught on the way down: the player's length, and Escape or a close of the dialog.
  const caught = { capture: true, signal: ctx.signal };
  view.addEventListener('loadedmetadata', (ev) => { if (ev.target.matches?.('.lf-video')) ctx.lineFile.measured(ev.target.duration); }, caught);
  view.addEventListener('cancel', (ev) => { if (ev.target.id === 'lf-dlg') { ev.preventDefault(); ctx.lineFile.close(); } }, caught);
  view.addEventListener('close', (ev) => { if (ev.target.id === 'lf-dlg') ctx.lineFile.closed(); }, caught);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ctx.poller.kick(); }, { signal: ctx.signal });
  window.addEventListener('pagehide', () => ctx.flushDrafts(), { signal: ctx.signal }); // the page is closing: keep the last words now
  loader.start();
  return () => ctx.dispose();
}
