// #/captions/<video>?from=make|check: captions, tune and sounds of a video that speaks with the app's voice. Every press is one editor command on
// the server's draft, one after the other; the video changes only with Save. Browser only.
import { api } from '../../../v2/core/dom.js';
import { fmt } from '../../strings/en.js';
import { CD } from '../../strings/en.captions.js';
import { CS } from '../../strings/en.capsound.js';
import { sizeCommand, lookCommand } from '../edit/cap.model.js';
import { createMeasure } from '../edit/cap.stage.js';
import { focusKey, focusTarget, mixCommand, placeCommand } from '../edit/controls.model.js';
import { createKeep } from '../edit/keep.route.js';
import { fadeCommand, sfxCommand, tuneName, tuneRows, useCommand } from '../edit/sound.model.js';
import { createTune, HEAR_MS } from '../edit/sound.play.js';
import { readSettings, startWork } from '../review/remake.api.js';
import { warnings } from '../review/remake.model.js';
import { captionsApi } from './captions.api.js';
import { makesLine, postOnItsWay, saveCost, screenOf, timeLine } from './captions.model.js';
import { awayView, captionsSheet, errorView, headView, oldView, savedView, saveView, shellView, soundSheet, stillView, topView } from './captions.view.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');
const keyOf = (el) => (el?.dataset?.cs ? `[data-cs="${el.dataset.cs}"]` : focusKey(el));

export async function mount(view, route, { apiCall = api, win = window, tune = createTune({ win }) } = {}) {
  const id = route?.rest?.[0];
  if (!id) { win.location.replace('#/videos'); return undefined; }
  const from = route?.params?.from === 'check' ? 'check' : 'make';
  const calls = captionsApi(apiCall);
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  const page = globalThis.document;
  const measure = createMeasure(page);
  let gone = false;
  let data = null; // { detail, editor, settings, preview }
  let still = null;
  let stillFailed = '';
  let stillTurn = 0;
  let tunes = null;
  let tunesFailed = false;
  let ui = Object.freeze({ saving: false, asking: null, error: '', said: '', saved: null, full: Object.freeze({ state: 'no' }), old: false, oldAsk: false, throwing: false, throwAsk: null, playing: null, say: '', more: false });
  let chain = Promise.resolve(); // one change after the other: each needs the rev the one before it got
  let busy = new Set();
  // The steps made on this screen since it opened (or since the last save or reset), and the revision the last of them left.
  // They can be taken back one by one only while nothing else has written to the draft in between (sure).
  let made = Object.freeze({ steps: 0, rev: 0, sure: true });
  let wantFocus = null;
  let timer = 0;

  view.innerHTML = String(shellView());
  const slot = (name) => view.querySelector(`[data-slot="${name}"]`);
  const set = (patch) => { ui = Object.freeze({ ...ui, ...patch }); };
  const screen = () => screenOf(data);
  const startOver = (rev) => { made = Object.freeze({ steps: 0, rev, sure: true }); };
  const stepByStep = () => made.sure && data.editor.rev === made.rev;
  const notSaved = () => (data.editor.history ?? []).filter((h) => h.applied).length;
  const tell = (text) => { win.setTimeout(() => { const line = view.querySelector('#cd-say'); if (line && !gone) line.textContent = text; }, 30); };

  // ---- drawing ----
  let written = {};
  function into(name, markup) {
    const el = slot(name);
    const text = String(markup);
    if (!el || written[name] === text) return;
    const active = el.contains(page?.activeElement) ? page.activeElement : null;
    const key = active && keyOf(active);
    const typed = el.querySelector?.('#e-keep-name');
    const name0 = typed && [typed.value, typed.selectionStart];
    el.innerHTML = text;
    written = { ...written, [name]: text };
    const next = el.querySelector?.('#e-keep-name');
    if (next && name0) { next.value = name0[0]; next.setSelectionRange?.(name0[1], name0[1]); }
    if (key) focusTarget(el, key)?.focus({ preventScroll: true });
  }

  function draw() {
    if (gone || !data) return;
    const s = screen();
    into('top', `${topView({ ...s, from })}${s.page === 'ready' ? headView() : ''}`);
    into('away', s.page === 'ready' ? '' : awayView(s));
    slot('desk').hidden = s.page !== 'ready';
    if (s.page !== 'ready') return;
    set({ more: view.querySelector('.cd-more')?.open ?? ui.more });
    into('old', s.stale || (ui.old && s.dirty) ? oldView({ stale: s.stale, ask: ui.oldAsk ? notSaved() : null }) : '');
    const look = { ...s.look, crowded: still?.crowded ?? [] }; // from the server, which knows where his face stands
    into('still', stillView({ still, failed: stillFailed, look, measure }));
    into('captions', captionsSheet({ look, place: s.place, still, measure }));
    into('sound', soundSheet({ tunes: tunes && tuneRows(tunes, { now: s.tune }), failed: tunesFailed, playing: ui.playing, say: ui.say, mix: s.mix, on: s.sound, fades: s.fades, more: ui.more }));
    into('keep', `${keep.offer()}${keep.view()}`);
    into('save', ui.saved && !s.dirty
      ? savedView({ saved: ui.saved, full: ui.full, id })
      : saveView({ dirty: s.dirty, mine: made.steps > 0, throwAsk: ui.throwAsk, saving: ui.saving, makes: makesLine(data), asking: ui.asking, blocked: postOnItsWay(data.detail) ? CD.blocked : '', error: ui.error, said: ui.said }));
    if (wantFocus) {
      const el = view.querySelector(wantFocus);
      if (el) {
        el.focus({ preventScroll: true });
        el.closest?.('.cd-ask')?.scrollIntoView({ block: 'nearest' }); // the question stands under the button he pressed: it may be under the window
        wantFocus = null;
      }
    }
  }

  // ---- reading ----
  async function readStill() {
    stillTurn += 1;
    const mine = stillTurn;
    try {
      const answer = await calls.still(id);
      if (mine !== stillTurn) return; // a later change asked again
      still = answer;
      stillFailed = '';
    } catch (err) {
      if (mine !== stillTurn) return;
      stillFailed = why(err);
    }
    draw();
  }
  async function readTunes() {
    tunesFailed = false;
    try { tunes = await calls.tunes(id); } catch { tunesFailed = true; } // the sheet says so, with "Try again"
    draw();
  }
  async function load() {
    const [detail, editor, settings, preview] = await Promise.all([calls.detail(id), calls.editor(id), calls.settings(), calls.preview(id)]);
    if (gone) return;
    data = Object.freeze({ detail, editor, settings, preview });
    if (screen().page === 'ready') await freshen();
    if (gone) return;
    startOver(data.editor.rev);
    set({ old: Boolean(data.editor.dirty || data.editor.stale) }); // there before he touched anything: from another screen or visit
    draw();
    if (screen().page !== 'ready') return;
    await Promise.all([readStill(), readTunes(), keep.start()]);
  }
  const merge = (draft) => { data = Object.freeze({ ...data, editor: { ...data.editor, ...draft } }); };

  /** A draft of an older version that holds no change has nothing to lose: it is made new without a word. */
  async function freshen() {
    if (!data.editor.stale || data.editor.dirty) return false;
    merge(await calls.reset(id, data.editor.rev));
    data = Object.freeze({ ...data, detail: await calls.detail(id) });
    startOver(data.editor.rev);
    return true;
  }
  /** After a refused change: was it only that a newer version came, and the draft held nothing? Then it is new now. */
  async function renewed() {
    const editor = await calls.editor(id);
    if (!editor.stale || editor.dirty) return false;
    merge(editor);
    return freshen();
  }
  async function send(command) {
    const sent = data.editor.rev;
    const answer = await calls.command(id, sent, command);
    if (answer.rev !== sent) made = Object.freeze({ steps: made.steps + 1, rev: answer.rev, sure: made.steps === 0 || (made.sure && sent === made.rev) });
    return answer;
  }

  /** A change that failed: the draft is read again, so the page shows what the server holds. */
  async function failed(err) {
    if (gone) return;
    const before = data.editor.rev;
    const [editor, detail] = await Promise.all([calls.editor(id), calls.detail(id)]).catch(() => [null, null]);
    if (editor) data = Object.freeze({ ...data, editor, detail });
    const moved = editor && editor.rev !== before;
    set({ error: moved ? CD.moved : fmt(CD.changeFailed, { why: why(err) }) });
    tell(ui.error);
    draw();
    if (moved) await readStill();
  }

  // ---- changes ----
  /** make() works the command out in its turn, on the newest draft (null: nothing to send). key: the same press again waits for nothing (null: it counts). */
  function press(key, make, done) {
    if (ui.saving || ui.throwing || (key && busy.has(key))) return Promise.resolve();
    if (key) busy = new Set([...busy, key]);
    chain = chain.then(async () => {
      await freshen();
      let command = screen().stale ? null : make();
      if (!command || gone) return;
      let answer;
      try { answer = await send(command); } catch (err) {
        if (!(await renewed())) throw err;
        command = make(); // on the new version
        if (!command || gone) { draw(); return; }
        answer = await send(command);
      }
      if (gone) return;
      merge(answer);
      set({ error: '', said: '', saved: null, asking: null, oldAsk: false, throwAsk: null });
      done?.();
      draw();
      await readStill();
    }).catch(failed).finally(() => { busy = new Set([...busy].filter((k) => k !== key)); });
    return chain;
  }

  // ---- throwing away ----
  /** One at a time, after the presses before it. */
  async function alone(work) {
    if (ui.saving || ui.throwing) return;
    set({ throwing: true });
    await chain;
    try { await work(); } catch (err) { await failed(err); }
    set({ throwing: false });
    draw();
  }
  async function thrown(said) {
    startOver(data.editor.rev);
    set({ oldAsk: false, throwAsk: null, saved: null, asking: null, error: '', said });
    tell(said);
    wantFocus = '.cd-head h2';
    draw();
    await readStill();
  }
  /** Everything that is not saved, also what was made on Edit: only after the question that says so. */
  const throwAll = () => alone(async () => {
    merge(await calls.reset(id, data.editor.rev));
    await thrown(CD.thrown);
  });
  /** "Throw away my changes": the steps made here, one by one. When that is not safe, the question instead. */
  const takeBack = () => alone(async () => {
    if (!stepByStep()) {
      set({ throwAsk: notSaved() });
      wantFocus = '[data-cs="throw:no"]';
      return;
    }
    for (let left = made.steps; left > 0; left -= 1) merge(await calls.undo(id, data.editor.rev));
    await thrown(data.editor.dirty ? CD.thrownMine : CD.thrown);
  });

  // ---- hearing a tune, by itself ----
  function quiet() {
    win.clearTimeout(timer);
    tune.stop();
    if (ui.playing) set({ playing: null, say: '' });
  }
  async function hear(tuneId) {
    const row = tunes && tuneRows(tunes, { now: screen().tune }).find((r) => r.id === tuneId);
    if (!row?.url) return;
    const again = ui.playing === tuneId;
    quiet();
    if (again) { draw(); return; }
    const name = tuneName(tunes.find((t) => t.id === tuneId)?.name);
    try {
      tune.wake(); // inside his press, so the browser lets it play
      set({ playing: tuneId, say: fmt(CS.loadingTune, { name }) });
      draw();
      await tune.load(row.url);
      if (gone || ui.playing !== tuneId) return;
      await tune.play(0);
      if (gone || ui.playing !== tuneId) return;
      set({ say: fmt(CD.hearing, { name }) });
      timer = win.setTimeout(() => { quiet(); draw(); }, HEAR_MS);
    } catch {
      if (gone || ui.playing !== tuneId) return;
      set({ playing: null, say: fmt(CS.hearFailed, { name }) });
    }
    tell(ui.say);
    draw();
  }

  // ---- save ----
  /** confirmed: he pressed "Yes, save" on the question. What it costs is read again now: an OK or a post may have come since the page opened. */
  async function save(confirmed) {
    if (ui.saving || ui.throwing || !screen().dirty) return;
    quiet();
    const asked = ui.asking;
    set({ saving: true, error: '' });
    draw();
    await chain; // the presses before it
    try {
      const detail = await calls.detail(id);
      if (gone) return;
      data = Object.freeze({ ...data, detail });
      if (postOnItsWay(detail)) { set({ asking: null }); return; } // the slip says why
      const cost = saveCost(detail);
      const agreed = confirmed && (!cost.scheduled || asked?.scheduled); // a post scheduled after the question: asked again, with that in it
      if (cost.asks && !agreed) { set({ asking: cost }); wantFocus = '[data-cs="save:no"]'; return; } // never the yes: a second Enter must not save
      const answer = await calls.apply(id, data.editor.rev);
      merge(answer.draft);
      startOver(data.editor.rev);
      const [next, preview] = await Promise.all([calls.detail(id).catch(() => detail), calls.preview(id)]);
      data = Object.freeze({ ...data, detail: next, preview });
      const saved = answer.unchanged ? null : Object.freeze({ waitingFor: answer.waitingFor ?? '', previewable: preview?.allowed !== false, time: timeLine({ preview, detail }) });
      set({ asking: null, old: false, saved, full: Object.freeze({ state: 'no' }), said: '' });
      wantFocus = saved ? '#cd-saved' : null;
      if (saved) tell(CD.savedTitle);
    } catch (err) {
      set({ asking: null });
      await failed(err);
    } finally {
      set({ saving: false });
      draw();
    }
  }

  /** The full video, by the same call as Check's "Make the video again". It asks first when it can cost money or post by itself after. */
  async function makeFull(confirmed) {
    if (['sending', 'made'].includes(ui.full.state)) return;
    set({ full: Object.freeze({ state: 'sending' }) });
    draw();
    try {
      if (!confirmed) {
        const warn = warnings(data.detail, await readSettings(apiCall), 'render');
        if (warn.paid || warn.auto) {
          set({ full: Object.freeze({ state: 'ask', warn }) });
          wantFocus = '[data-cs="full:no"]';
          draw();
          return;
        }
      }
      await startWork(apiCall, id, 'render');
      set({ full: Object.freeze({ state: 'made' }) });
      tell(CD.makingFull);
    } catch (err) {
      set({ full: Object.freeze({ state: 'no', error: why(err) }) });
    }
    draw();
  }

  const keep = createKeep({
    api: apiCall, press, redraw: () => draw(), tell, signal: stop.signal,
    state: () => { const s = screen(); return { s: { pkg: s.pkg, draft: { stale: s.stale } } }; },
    name: () => view.querySelector('#e-keep-name')?.value ?? '',
    focus: (sel) => { wantFocus = sel; },
  });

  const DO = Object.freeze({
    reload: () => load().catch(cannot),
    tunes: () => readTunes(),
    hear,
    use: (tuneId) => press(`use ${tuneId}`, () => useCommand(tuneId, screen().tune)),
    size: (name) => press(`size ${name}`, () => sizeCommand(name, screen().look, data.settings)),
    fade: (what) => { const [side, name] = what.split(':'); return press(`fade ${what}`, () => fadeCommand(side, name, screen().fades)); },
    sfx: (want) => press(`sfx ${want}`, () => sfxCommand(want, screen().sound)),
    keep: (what) => keep.DO.keep(what),
    kept: (presetId) => keep.DO.kept(presetId),
    save: (answer) => {
      if (answer === 'no') { set({ asking: null }); wantFocus = '#cd-save'; draw(); return undefined; }
      return save(answer === 'yes');
    },
    full: (answer) => {
      if (answer === 'no') { set({ full: Object.freeze({ state: 'no' }) }); wantFocus = '[data-cs="full"]'; draw(); return undefined; }
      return makeFull(answer === 'yes');
    },
    old: (what) => {
      if (what === 'yes') return throwAll();
      if (what === 'throw') { set({ oldAsk: true }); wantFocus = '[data-cs="old:no"]'; }
      else if (what === 'no') { set({ oldAsk: false }); wantFocus = '[data-cs="old:throw"]'; }
      else { set({ old: false }); wantFocus = '.cd-head h2'; }
      draw();
      return undefined;
    },
    throw: (answer) => {
      if (answer === 'yes') return throwAll();
      if (answer !== 'no') return takeBack();
      set({ throwAsk: null });
      wantFocus = '#cd-save';
      draw();
      return undefined;
    },
  });

  view.addEventListener('click', (ev) => {
    const t = ev.target?.closest?.('button');
    if (!t || t.disabled) return;
    const d = t.dataset;
    if ('cap' in d) {
      press(`look ${d.cap}`, () => {
        const { look } = screen();
        const command = lookCommand(d.cap, look);
        // With the marked word switched off in Settings, a look that marks one has to switch it on for this video.
        return command && d.cap !== 'clean' && look.style === 'none' ? { ...command, highlightWord: true } : command;
      });
    } else if ('place' in d) press(`place ${d.place}`, () => placeCommand(d.place, screen().place));
    else if ('mix' in d) { const [channel, dir] = d.mix.split('-'); press(null, () => mixCommand(screen().mix, channel, dir)); }
    else if (d.cs) {
      const [what, ...rest] = d.cs.split(':');
      DO[what]?.(rest.join(':'));
    }
  }, { signal: stop.signal });
  view.addEventListener('keydown', (ev) => {
    if (keep.key(ev)) return;
    if (ev.key !== 'Escape' || ui.saving || ui.throwing) return;
    const open = ui.asking ? DO.save : ui.throwAsk !== null ? DO.throw : ui.oldAsk ? DO.old : null; // Escape is "no" to the open question
    if (open) { ev.preventDefault(); open('no'); }
  }, { signal: stop.signal });

  function cannot(err) {
    if (gone) return;
    slot('desk').hidden = true;
    written = {};
    into('away', errorView(why(err)));
  }
  await load().catch(cannot);
  view.removeAttribute('aria-busy');
  // The letters of the video: without them the same words stand, a little wider or narrower.
  page?.fonts?.load?.('800 60px Caption').then(() => { written = {}; draw(); }).catch(() => {});

  return () => {
    gone = true;
    stop.abort();
    win.clearTimeout(timer);
    tune.close();
  };
}
