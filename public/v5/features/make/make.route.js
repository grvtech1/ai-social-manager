// App v5 P1D (PR D4): the Make screen (#/make/<contentId>). Browser only: loads the answers, draws the pure views into slots
// (a slot is written only when its markup changed, so a poll never flickers the frames), wires clicks and keys, and polls
// every 3 s only while a shot is queued or being made (it stops when the screen closes). Every change goes through one
// queue, one at a time. Nothing here makes a version of the video, so nothing takes an OK away.
import { api } from '../../../v2/core/dom.js';
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { createQueue } from '../edit/edit.queue.js';
import { loadMake, makeApi, errorParts, plainError } from './make.api.js';
import { fromMake, nextState } from './make.data.js';
import { hasActiveShot, heavyNotMade } from './board.model.js';
import { selectedLine, moveSelection, defaultSelection, sideButtons } from './shot.model.js';
import { playSpans, playLength, shotAt } from './play.model.js';
import { makeTopView, headView } from './make.view.js';
import { boardView } from './board.view.js';
import { looksBarView } from './looks-bar.view.js';
import { detailView } from './detail.view.js';
import { loadingView, errorView, stateView, bandsView } from './states.view.js';
import { playView, playClockText, playPercent } from './play.view.js';
import { isOff } from './off.js';

const M = STRINGS.make;
const ID = /^[\w-]{1,80}$/;
const POLL_MS = 3000;
const PLAY_TICK_MS = 200;
const SHELL = String(html`<div class="wrap make-page"><div id="mk-top"></div><div id="mk-head"></div><div id="mk-bands"></div><div id="mk-looks"></div><div id="mk-board"></div><div id="mk-sel"></div><p class="mk-keys">${M.keys}</p><div id="mk-play"></div></div>`);
const FOCUS_KEYS = ['shot', 'look', 'mode', 'one', 'act', 'undo', 'retry'];
const focusKey = (el) => { const d = el?.dataset ?? {}; const k = FOCUS_KEYS.find((x) => x in d); return k ? `[data-${k}="${d[k]}"]` : null; };
const plainPage = (text) => String(html`<div class="wrap make-page"><div class="board-state" role="alert"><span>${text}</span><a class="btn sm" href="#/home">${M.back}</a></div></div>`);

export async function mount(view, route) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) { view.innerHTML = plainPage(M.noId); view.removeAttribute('aria-busy'); return () => {}; }
  const calls = makeApi(api);
  const stop = new AbortController();
  const drawn = new Map(); // slot -> the markup written last
  let alive = true;
  let state = null;
  let preflight;
  let pollTimer = null;
  let play = null; // { start, offset, audio, timer }
  let ui = { selected: null, peaks: null, oneOpen: false, note: null, busy: false, error: null, session: { changes: [], mixPickId: null }, remaking: null, pollError: '', playOpen: false, playing: false, playIndex: 0, playT: 0, playMarkT: 0 };
  const set = (patch) => { ui = { ...ui, ...patch }; };
  const here = () => alive && view.querySelector('.make-page') !== null;
  const $ = (sel) => view.querySelector(sel);

  // ---- drawing ----
  function into(sel, markup) {
    const slot = $(sel);
    const text = String(markup);
    if (!slot || drawn.get(sel) === text) return;
    const key = slot.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    const scroller = slot.querySelector('.mk-scroll');
    const left = scroller?.scrollLeft ?? 0;
    slot.innerHTML = text;
    drawn.set(sel, text);
    const again = slot.querySelector('.mk-scroll');
    if (again) again.scrollLeft = left;
    if (key) slot.querySelector(key)?.focus({ preventScroll: true });
  }
  function draw() {
    if (!here() || !state) return;
    const other = stateView(state);
    into('#mk-top', makeTopView(state));
    if (other) { into('#mk-head', other); ['#mk-bands', '#mk-looks', '#mk-board', '#mk-sel', '#mk-play'].forEach((s) => into(s, '')); return; }
    const line = selectedLine(state, ui.selected);
    into('#mk-head', headView(state, ui));
    into('#mk-bands', bandsView(state, ui));
    into('#mk-looks', looksBarView(state, ui));
    into('#mk-board', boardView(state, { selected: line?.lineId ?? null, peaks: ui.peaks, busy: ui.busy }));
    into('#mk-sel', detailView(state, line, ui));
    into('#mk-play', ui.playOpen ? playView(state, { index: ui.playIndex, t: ui.playMarkT, playing: ui.playing }) : '');
    $('.mk-tl')?.classList.toggle('playing', ui.playOpen);
  }
  const showError = (where) => (err) => { if (!here()) return; set({ busy: false, remaking: null, error: { where, ...errorParts(err) } }); draw(); };

  // ---- loading and polling ----
  async function refresh() {
    const [make, estimates] = await Promise.all([calls.make(id), calls.estimates(id).catch(() => null)]);
    if (!alive) return;
    state = nextState(state, make, { estimates, preflight });
  }
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = null;
    if (!alive || !state || !hasActiveShot(state)) return;
    pollTimer = setTimeout(async () => {
      try { await refresh(); set({ pollError: '' }); } catch (err) { set({ pollError: fmt(M.pollFailed, { why: plainError(err) }) }); }
      draw();
      schedulePoll();
    }, POLL_MS);
  }
  async function loadWave() {
    const asset = state?.voice.assetId;
    if (!asset) return;
    try { const r = await calls.waveform(asset); if (alive) { set({ peaks: Array.isArray(r?.peaks) ? r.peaks : null }); draw(); } } catch { /* the bars stay flat: the voice status still shows */ }
  }
  async function start() {
    view.innerHTML = String(loadingView());
    view.removeAttribute('aria-busy');
    try {
      let got = await loadMake(api, id);
      preflight = got.preflight;
      let s = fromMake(got.make, got);
      if (s.ok && s.state === 'ready' && s.unplanned > 0 && s.canWrite) { // lines with no look yet: plan them once, then load again
        view.querySelector('.mk-sr').textContent = M.planning;
        await calls.plan(id);
        got = await loadMake(api, id);
        preflight = got.preflight;
        s = fromMake(got.make, got);
      }
      if (!alive) return;
      state = s;
      set({ selected: defaultSelection(state) });
      view.innerHTML = SHELL;
      drawn.clear();
      draw();
      schedulePoll();
      loadWave();
    } catch (err) {
      if (alive) view.innerHTML = String(errorView(fmt(M.loadFailed, { why: plainError(err) })));
    }
  }

  // ---- changes (one at a time) ----
  const queue = createQueue(showError('shot'));
  const lineOf = (lineId) => state.lines.find((l) => l.lineId === lineId);
  const run = (where, task) => queue.add(async () => {
    set({ busy: true, error: null });
    draw();
    try { await task(); } catch (err) { showError(where)(err); return; }
    try { await refresh(); } catch (err) { set({ pollError: fmt(M.pollFailed, { why: plainError(err) }) }); }
    set({ busy: false, remaking: null });
    draw();
    schedulePoll();
  });
  const pickLook = (look) => {
    const line = selectedLine(state, ui.selected);
    if (!line || line.look === look) return;
    run('shot', async () => {
      await calls.setLook(id, line.lineId, look, line.rev);
      set({ session: { ...ui.session, changes: [...ui.session.changes, { lineId: line.lineId, from: line.look, to: look }] } });
    });
  };
  const remake = (lineId) => { set({ remaking: lineId }); run('shot', () => calls.remake(id, lineId)); };
  const makeRest = () => run('looks', async () => { for (const c of heavyNotMade(state)) await calls.remake(id, c.lineId); });
  const mix = () => run('looks', async () => {
    const a = await calls.mix(id, { mode: 'mix', lines: state.lines });
    const skipped = Array.isArray(a?.skipped) ? a.skipped.map((s) => String(s?.reason ?? '')).filter(Boolean) : [];
    const notes = Array.isArray(a?.notes) ? a.notes.map(String) : [];
    set({ oneOpen: false, note: { kind: 'mix', pickId: a?.pickId ?? null, text: M.mixReason, skipped, notes }, session: { ...ui.session, mixPickId: a?.pickId ?? null } });
  });
  const oneLook = (look) => run('looks', async () => {
    const a = await calls.mix(id, { mode: 'one', look, lines: state.lines });
    const label = state.looks.find((l) => l.key === look)?.label ?? look;
    set({ oneOpen: false, note: { kind: 'one', pickId: a?.pickId ?? null, text: fmt(M.oneDone, { look: label }) }, session: { ...ui.session, mixPickId: a?.pickId ?? null } });
  });
  const undoPick = (pickId) => run('looks', async () => {
    const a = await calls.undo(id, pickId);
    const kept = Number.isInteger(a?.kept) && a.kept > 0 ? (a.kept === 1 ? M.keptOne : fmt(M.keptMany, { n: a.kept })) : '';
    set({ note: { kind: 'done', text: `${M.undone}${kept}` }, session: { ...ui.session, mixPickId: null } });
  });
  const sideUndo = () => {
    const line = selectedLine(state, ui.selected);
    const b = sideButtons(state, line, ui.session).undo;
    if (b.kind === 'mix') { undoPick(b.pickId); return; }
    if (b.kind !== 'look') return;
    run('shot', async () => {
      await calls.setLook(id, line.lineId, b.change.from, line.rev);
      const at = ui.session.changes.lastIndexOf(b.change);
      set({ session: { ...ui.session, changes: ui.session.changes.filter((_, k) => k !== at) } });
    });
  };

  // ---- Play all (client only: the voice, if there is a file, and the shots on its times) ----
  function stopPlay({ close = true } = {}) {
    if (play) { clearTimeout(play.timer); play.audio?.pause(); }
    set(close ? { playOpen: false, playing: false } : { playing: false });
    play = close || !play ? null : { ...play, offset: ui.playT, timer: null };
    draw();
    if (close) $('[data-act="play"]')?.focus();
  }
  function tick() {
    if (!play || !here()) return;
    const spans = playSpans(state);
    const total = playLength(spans);
    const t = play.audio ? play.audio.currentTime : play.offset + (performance.now() - play.start) / 1000;
    if (t >= total) { set({ playT: total, playIndex: spans.length - 1 }); stopPlay({ close: false }); return; }
    const i = shotAt(spans, t);
    const index = i < 0 ? ui.playIndex : i;
    if (index !== ui.playIndex) { set({ playIndex: index, playMarkT: t }); draw(); } // the frame is drawn only when the shot changes
    set({ playT: t });
    const clock = $('.mk-pclock');
    if (clock) clock.textContent = playClockText(state, index, t);
    $('.mk-pctl .fill')?.setAttribute('width', `${playPercent(state, t)}%`);
    const ph = $('#mk-ph');
    if (ph) { const x = `${total ? (t / total) * 100 : 0}%`; ph.setAttribute('x1', x); ph.setAttribute('x2', x); }
    play = { ...play, timer: setTimeout(tick, PLAY_TICK_MS) };
  }
  function startPlay() {
    const resume = ui.playOpen && play && ui.playT < playLength(playSpans(state));
    const offset = resume ? play.offset : 0;
    const audio = resume ? play.audio : state.voice.audioUrl ? new Audio(state.voice.audioUrl) : null;
    play = { start: performance.now(), offset, audio, timer: null };
    if (audio) { // a file that will not play: the shots still move on the clock
      audio.currentTime = offset;
      audio.play().catch(() => { if (play?.audio === audio) play = { ...play, audio: null, start: performance.now(), offset: ui.playT }; });
    }
    set({ playOpen: true, playing: true, playT: offset, playMarkT: offset, playIndex: Math.max(0, shotAt(playSpans(state), offset)) });
    draw();
    $('[data-act="play-toggle"]')?.focus();
    tick();
  }

  // ---- clicks and keys ----
  const select = (lineId, { focus = false } = {}) => {
    if (!lineOf(lineId)) return;
    set({ selected: lineId, error: ui.error?.where === 'shot' ? null : ui.error });
    draw();
    const card = $(`[data-shot="${lineId}"]`);
    if (focus) card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const ACTS = Object.freeze({
    reload: () => start(), play: () => startPlay(), 'play-close': () => stopPlay(), 'play-toggle': () => (ui.playing ? stopPlay({ close: false }) : startPlay()),
    remake: () => remake(selectedLine(state, ui.selected).lineId), undo: () => sideUndo(), rest: () => makeRest(),
    'one-cancel': () => { set({ oneOpen: false }); draw(); $('[data-mode="one"]')?.focus(); },
  });
  function onClick(ev) {
    const t = ev.target;
    const el = t.closest('[data-shot],[data-seg],[data-look],[data-mode],[data-one],[data-undo],[data-retry],[data-act]');
    if (!el || isOff(el) || !state) return;
    const d = el.dataset;
    if ('shot' in d) select(d.shot);
    else if ('seg' in d) select(d.seg, { focus: true });
    else if ('look' in d) pickLook(d.look);
    else if (d.mode === 'mix') mix();
    else if (d.mode === 'one') { set({ oneOpen: !ui.oneOpen }); draw(); }
    else if ('one' in d) oneLook(d.one);
    else if ('undo' in d) undoPick(d.undo);
    else if ('retry' in d) remake(d.retry);
    else ACTS[d.act]?.();
  }
  function onKey(ev) {
    if (ev.key === 'Escape' && ui.playOpen) { ev.preventDefault(); stopPlay(); return; }
    if (ev.key === 'Escape' && ui.oneOpen) { ev.preventDefault(); ACTS['one-cancel'](); return; }
    if (!ev.target.closest?.('[data-shot]') || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const next = moveSelection(state.lines.map((l) => l.lineId), ui.selected, ev.key);
    if (!next) return;
    ev.preventDefault();
    select(next, { focus: true });
  }
  view.addEventListener('click', onClick, { signal: stop.signal });
  view.addEventListener('keydown', onKey, { signal: stop.signal });

  start();
  return () => {
    alive = false;
    stop.abort();
    clearTimeout(pollTimer);
    if (play) { clearTimeout(play.timer); play.audio?.pause(); }
  };
}
