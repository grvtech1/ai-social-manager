// #/takes/<id>: his recordings of one video (UI3 parity 3.6, 3.9). Opening the page only reads: nothing is heard again, chosen
// or removed without his own press. Browser only.
import { api } from '../../../v2/core/dom.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { TAKES } from '../../strings/en.takes.js';
import { takesApi } from './takes.api.js';
import { EMPTY, createTakesReader } from './takes.data.js';
import { takesModel } from './takes.model.js';
import { bodyView, errorView, loadingView, topView } from './takes.view.js';
import { createTakesActions } from './takes.actions.js';
import { linesModel } from './lines.model.js';
import { createLinesActions } from './lines.actions.js';
import { markingSaid } from './strip.view.js';
import { createTakePlayer } from './takes.player.js';
import { retryFrame } from './takes.frames.js';
import { createAddSheet } from '../add/add.sheet.js';
import { guardUnsaved } from '../record/leave.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { makeReturn } from '../../core/return-target.js';

const POLL_RUNNING = 2500;
const POLL_WAITING = 10_000;
// video id -> what was left out before his first change after a choice of takes (takes.model.js). It lasts while the app is
// open, so leaving the screen and coming back still says the choice is old.
const changedAfter = new Map();

export async function mount(view, route, { apiCall = api } = {}) {
  const id = route?.rest?.[0];
  if (!id) { window.location.replace('#/videos'); return undefined; }
  const calls = takesApi(apiCall);
  const read = createTakesReader(calls, id);
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  let gone = false;
  let timer = null;
  let data = EMPTY;
  let model = null;
  let ui = Object.freeze({ id, open: undefined, ask: null, busy: false, marking: null, said: null, draft: null, draftFailed: '', choosing: null, lineSaid: null, adding: false });

  view.innerHTML = String(html`<div class="wrap tk-page"><div data-slot="top"></div><p class="sr" role="status" aria-live="polite" data-slot="live"></p><div data-slot="add"></div><div data-slot="body"></div></div>`);
  const slot = (name) => view.querySelector(`[data-slot="${name}"]`);
  const top = slot('top');
  const body = slot('body');
  const live = slot('live');
  body.innerHTML = loadingView();
  const redraw = createRedraw(body, document);
  const drawTop = createRedraw(top, document);
  const player = createTakePlayer({ doc: document, root: body, askProxy: calls.proxy });

  function draw() {
    if (gone || !model) return;
    model = { ...model, lines: linesModel({ answer: data.answer, strips: model.strips, draft: ui.draft, choosing: ui.choosing }) };
    drawTop(String(topView({ ...data.video, id, empty: model.strips.length === 0 })));
    const read = body.querySelector('.tk-paper')?.scrollTop ?? 0; // a press on a word far down does not throw the words back to the top
    redraw(String(bodyView(model, ui)));
    const paper = body.querySelector('.tk-paper');
    if (paper) paper.scrollTop = read;
    // The one player: beside the words he is choosing from, else in the open strip.
    const shown = model.lines?.chooser?.take?.id ?? ui.open;
    player.place(model.strips.find((s) => s.id === shown) ?? null);
    const marked = ui.marking ? markingSaid(model.strips.find((s) => s.id === ui.marking.take), ui.marking) : '';
    const said = ui.lineSaid?.text || (ui.choosing && model.lines?.chooser && [model.lines.chooser.verdict.text, ...model.lines.chooser.verdict.missing].join(' ')) || ui.said?.text || marked || model.work?.text || '';
    if (live.textContent !== said) live.textContent = said;
    view.removeAttribute('aria-busy');
  }
  const setUi = (patch) => { ui = Object.freeze({ ...ui, ...patch }); draw(); };
  const focus = (name) => { const el = body.querySelector(`[data-focus="${name}"]`); if (el) focusInPlace(el); };

  /** A new model from what was read; a question or a marking about something that is no longer so is dropped. */
  function rebuild(next) {
    const wordsChanged = data.key !== next.key;
    data = next;
    model = takesModel({ id, answer: data.answer, words: data.words, jobs: data.jobs, video: data.video, changed: changedAfter.get(id) ?? null, keepFirst: model?.first ?? null });
    const has = (takeId) => model.strips.some((s) => s.id === takeId);
    const open = ui.open === null || has(ui.open) ? ui.open : model.first;
    const asked = ui.ask?.take ? model.strips.find((s) => s.id === ui.ask.take) : null;
    const askGone = ui.ask && ((ui.ask.take && !asked) || (ui.ask.kind === 'remove' && !asked?.canRemove) || (ui.ask.kind === 'hear' && !asked?.canHear)
      || (ui.ask.kind === 'choose' && !model.choice) || (ui.ask.kind === 'join' && !model.notInVideo));
    const markGone = ui.marking && (wordsChanged || !has(ui.marking.take));
    // His two words are places in the words as they were: new words end the choosing.
    ui = Object.freeze({ ...ui, open, ask: askGone ? null : ui.ask, marking: markGone ? null : ui.marking, choosing: wordsChanged ? null : ui.choosing });
  }

  /** Reads and draws. false = it could not be read (the page says why; on a quiet read what is on screen stays). */
  async function load({ quiet = false } = {}) {
    clearTimeout(timer);
    try {
      const next = await read(data);
      if (gone || !next) return false;
      rebuild(next);
      draw();
      await lines.sync();
    } catch (err) {
      if (gone) return false;
      if (quiet && model) { wait(); return false; }
      body.innerHTML = String(errorView({ message: err?.status ? err.message : TAKES.errorLoad, fix: err?.hint || TAKES.errorFix }));
      model = null;
      view.removeAttribute('aria-busy');
      return false;
    }
    wait();
    return true;
  }
  /** While work waits or runs the page reads again by itself; a hidden tab waits. */
  function wait() {
    clearTimeout(timer);
    if (gone || !model?.busy) return;
    timer = setTimeout(() => { if (document.hidden) wait(); else load({ quiet: true }); }, model.work?.running ? POLL_RUNNING : POLL_WAITING);
  }

  const actions = createTakesActions({
    id, calls, focus, setUi,
    get: () => ({ model, ui }),
    load: () => load({ quiet: true }),
    changed: (was) => { if (changedAfter.get(id)?.planAt !== was.planAt) changedAfter.set(id, was); },
    seek: (seconds) => player.seek(seconds),
  });

  const lines = createLinesActions({
    id, calls, focus, setUi,
    get: () => ({ model, data, ui }),
    hear: (start, end) => player.seek(start, end),
  });

  // "Add files": the sheet stands above the takes, so the page below can go on reading while they come in.
  const adding = createAddSheet({
    slot: slot('add'), video: id, back: makeReturn({ route: 'takes', id }), close: TAKES.close,
    done: (last) => { setUi({ said: last && last.state !== 'queued' ? { text: last.text, tone: 'ok' } : null }); load({ quiet: true }); }, // queued: the line about the work says when
    moved: (open) => { if (gone) return; setUi({ adding: open, said: null }); if (!open) focus('add'); },
  });
  const unguard = guardUnsaved({ register: leaveGuard.set, count: adding.count, ask: adding.ask, win: window });

  view.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act === 'add') { adding.open(); return; }
    if (el.dataset.act === 'retry') { body.innerHTML = loadingView(); load(); return; }
    if (lines.has(el.dataset.act)) { lines.run(el.dataset.act, el.dataset); return; }
    actions.run(el.dataset.act, el.dataset);
  }, { signal: stop.signal });
  body.addEventListener('error', (ev) => retryFrame(ev.target), { capture: true, signal: stop.signal }); // an image error does not bubble
  view.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (ui.ask) actions.run('ask-no', {});
    else if (ui.choosing) lines.close();
    else if (ui.marking) actions.run('mark-stop', { take: ui.marking.take });
  }, { signal: stop.signal });

  await load();
  return () => {
    gone = true;
    clearTimeout(timer);
    unguard();
    adding.close();
    stop.abort();
    player.stop();
  };
}
