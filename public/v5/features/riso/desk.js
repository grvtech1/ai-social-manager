// #/riso/<episode id>: one reel on one sheet. Opening the page only reads. Each stage has its own slot, so the video and what he has
// unfolded stay as they are while the page reads again. Browser only.
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { browserStorage } from '../../core/drafts.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { isBusy, nextStep, reelFacts, sheetRows, warningOf } from './step.model.js';
import { noteView, rowView, slipsView } from './step.view.js';
import { askModel } from './voice.ask.js';
import { takesModel } from './takes.view.js';
import { createRisoActions } from './riso.actions.js';
import { createDeskReader, plainError } from './riso.data.js';
import { enablePictures, restOf, reviewPictures } from './pictures.js';

const POLL = 4000;
const POLL_VOICE = 10_000; // a Kaggle run takes many minutes
const choicesKey = (id) => `asm.v5.riso.takes.${id}`;

/** His take choices, kept for the voice they were made on: a new voice starts clean. */
function choiceStore(storage, id) {
  return Object.freeze({
    read(voiceId) {
      try {
        const kept = JSON.parse(storage?.getItem(choicesKey(id)) ?? 'null');
        return kept?.voiceId === voiceId ? kept.choices : {};
      } catch { return {}; }
    },
    save(voiceId, choices) {
      try { storage?.setItem(choicesKey(id), JSON.stringify({ voiceId, choices })); } catch { /* the choices then last only while the page is open */ }
    },
  });
}

export async function mountDesk(view, { id, calls, switched, laptop }) {
  const stop = new AbortController();
  const read = createDeskReader(calls, id);
  const store = choiceStore(browserStorage(), id);
  const audio = new Audio();
  let gone = false;
  let timer = null;
  let data = Object.freeze({ status: null, video: null, takes: null, pickId: null, detail: null, jobs: [] });
  let ui = Object.freeze({ busy: false, error: null, ask: null, account: null, stopAsk: false, showTakes: false, open: new Set(), choices: {}, voiceId: null });

  view.innerHTML = String(html`<div class="wrap rd-page"><p class="rd-back"><a class="back" href="#/riso">${R.allReels}</a></p>
<div class="rd-title"><h1 data-title>${R.title}</h1><p class="rd-kind">${R.title}</p></div>
<p class="sr" role="status" aria-live="polite" data-live></p><div data-slips></div>
<div class="rd-sheet-wrap"><ol class="rd-sheet" data-sheet><li class="rd-wait">${R.loading}</li></ol><div data-note></div></div></div>`);
  const $ = (sel) => view.querySelector(sel);
  const slips = createRedraw($('[data-slips]'), document);
  const sheet = $('[data-sheet]');
  let viewer = null;
  sheet.addEventListener('load', (ev) => {
    if (ev.target.matches('.rd-proof img')) enablePictures(ev.target);
  }, { capture: true, signal: stop.signal });
  let rows = null; // key -> { li, draw }

  function slotsFor(keys) {
    sheet.innerHTML = keys.map((key) => `<li class="rd-row" data-row="${key}"></li>`).join('');
    rows = new Map(keys.map((key) => {
      const li = sheet.querySelector(`[data-row="${key}"]`);
      return [key, { li, draw: createRedraw(li, document) }];
    }));
  }

  function draw() {
    if (gone || !data.detail || !sheet.isConnected) return; // moved on while it loaded: the sheet is not on the screen any more
    const { detail, jobs } = data;
    const next = nextStep(detail, jobs);
    const facts = reelFacts(detail, jobs);
    const list = sheetRows(detail, jobs);
    const ask = ui.ask ? askModel({ lines: detail.readiness?.unitCount ?? 0, takes: switched.seeds, accounts: ui.ask.accounts, week: ui.ask.week, account: ui.account }) : null;
    const ctx = { next, facts, video: data.video, progress: data.progress, laptop, takes: data.takes ? takesModel(data.takes, ui.choices) : null, ui: { ...ui, ask } };
    $('[data-title]').textContent = detail.episode.title;
    const contentId = detail.video?.contentId ?? null;
    slips(String(slipsView({ laptop, status: data.status, warning: warningOf(detail, next), code: detail.video?.refusal?.code, contentId, error: ui.error })));
    if (!rows || [...rows.keys()].join() !== list.map((r) => r.key).join()) slotsFor(list.map((r) => r.key));
    for (const row of list) {
      const slot = rows.get(row.key);
      slot.li.className = `rd-row is-${row.state}`;
      if (row.state === 'now') slot.li.setAttribute('aria-current', 'step');
      else slot.li.removeAttribute('aria-current');
      // A fold he opened stays open when its stage is drawn again.
      const opened = [...slot.li.querySelectorAll('details[open]')].map((d) => d.dataset.fold);
      if (slot.draw(String(rowView(row, ctx)))) for (const d of slot.li.querySelectorAll('details')) d.open = opened.includes(d.dataset.fold);
    }
    if (viewer && !viewer.button.isConnected) { viewer.close(); viewer = null; }
    const note = $('[data-note]');
    const wantsNote = laptop && Boolean(facts.pictures || facts.guess);
    if (wantsNote && !note.firstElementChild) note.innerHTML = String(noteView());
    else if (!wantsNote && note.firstElementChild && !$('#rd-note')?.value) note.innerHTML = '';
    const said = `${R.rows[next.key]}. ${next.sentence}`;
    if ($('[data-live]').textContent !== said) $('[data-live]').textContent = said;
    view.removeAttribute('aria-busy');
  }
  const setUi = (patch) => { ui = Object.freeze({ ...ui, ...patch }); draw(); };

  const focus = (name) => {
    const el = name === 'error' ? $('[data-slips] [role="alert"]')
      : $(`[data-sheet] [data-focus="${name}"]`) ?? $('[data-sheet] [aria-current="step"] .rd-say');
    if (!el) return;
    if (!el.matches('button, a, select, input')) el.setAttribute('tabindex', '-1');
    focusInPlace(el);
  };

  async function load() {
    clearTimeout(timer);
    try {
      const fresh = await read(data);
      if (gone) return;
      data = fresh;
      const voiceId = reelFacts(data.detail, data.jobs).voiceDone?.id ?? null;
      if (voiceId !== ui.voiceId) ui = Object.freeze({ ...ui, voiceId, choices: voiceId ? store.read(voiceId) : {} });
      draw();
    } catch (err) {
      if (gone) return;
      if (data.detail) { wait(); return; } // a quiet read that failed keeps what is on the page
      sheet.innerHTML = String(html`<li class="rd-wait" role="alert"><p>${R.errorLoad} ${plainError(err) || R.errorFix}</p><button type="button" class="btn" data-act="retry">${R.retry}</button></li>`);
      view.removeAttribute('aria-busy');
      return;
    }
    wait();
  }

  /** While something waits or runs the page reads again by itself; a hidden tab waits. */
  function wait() {
    clearTimeout(timer);
    if (gone || !data.detail || !isBusy(data.detail, data.jobs)) return;
    timer = setTimeout(() => { if (document.hidden) wait(); else load(); }, reelFacts(data.detail, data.jobs).voiceRunning ? POLL_VOICE : POLL);
  }

  const actions = createRisoActions({
    id, calls, setUi, load, focus,
    get: () => ({ data, ui, seeds: switched.seeds }),
    saveChoices: (choices) => store.save(ui.voiceId, choices),
    local: () => $('[data-local]')?.value ?? '',
    play: (url) => {
      audio.src = url;
      audio.play().catch(() => setUi({ error: R.takes.none }));
    },
  });

  async function saveNote(button) {
    const box = $('#rd-note');
    const said = $('[data-note-said]');
    const before = box.value;
    const text = before.trim();
    if (!text) { said.textContent = R.note.empty; return; }
    button.disabled = true;
    try {
      await calls.note(id, text);
      box.value = restOf(box.value, before);
      said.textContent = box.value ? R.picturesReview.unsaved : R.note.saved;
    } catch (err) {
      said.textContent = plainError(err);
    }
    button.disabled = false;
  }

  view.addEventListener('input', (ev) => {
    if (ev.target.id === 'rd-note') $('[data-note-said]').textContent = '';
  }, { signal: stop.signal });
  view.addEventListener('click', (ev) => {
    const browse = ev.target.closest('[data-browse]');
    if (browse) { viewer = reviewPictures(browse, $('#rd-note'), stop.signal); return; }
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act === 'retry') { load(); return; }
    if (el.dataset.act === 'note') { saveNote(el); return; }
    actions.run(el.dataset.act, el.dataset);
  }, { signal: stop.signal });
  view.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-account]')) setUi({ account: ev.target.value || null });
  }, { signal: stop.signal });
  view.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (ui.ask) actions.run('voice-no', {});
    else if (ui.stopAsk) actions.run('stop-no', {});
  }, { signal: stop.signal });

  await load();
  return () => {
    gone = true;
    clearTimeout(timer);
    stop.abort();
    audio.pause();
  };
}
