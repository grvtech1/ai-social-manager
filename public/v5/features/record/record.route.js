// UI3 step 6: the Record screen (#/record/<contentId>). Browser only: it builds the real devices, draws the pure views and hands clicks and keys
// to the controller (record.controller.js). Everything he sees comes through the escaping views; no inline style or script.
// The recording is sent nowhere until he presses Use this take; its pieces are also kept in this browser (keep.browser.js) until then, so a
// crash does not lose it. Leaving with a take that is not saved asks first (leave.js).
import { api } from '../../../v2/core/dom.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { RECORD as R, CAPTURE as K } from '../../strings/en.record.js';
import { createSession } from './capture.session.js';
import { createPrompterRun } from './prompter.run.js';
import { createWake } from './wake.js';
import { createRecordController } from './record.controller.js';
import { guardUnsaved } from './leave.js';
import { createAddSheet } from '../add/add.sheet.js';
import { makeReturn } from '../../core/return-target.js';
import { useTake } from './upload.flow.js';
import { lineCues, savePlace, presetSource } from './read.model.js';
import { lineIndex } from './before.model.js';
import { wireBefore } from './before.wire.js';
import { wireFound } from './found.wire.js';
import { createKeep } from './keep.browser.js';
import { recordView, scriptPart, sidePart, plainPage, loadingPage, failedPage } from './record.view.js';
import { clockText, warnText } from './capture.view.js';
import { recordApi } from './record.api.js';
import * as real from './adapters.browser.js';

const ID = /^[\w-]{1,80}$/;
const MODES = Object.freeze(['lines', 'prompter']);
const message = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/** The selector that finds the control again after a redraw: its id, or its action (and its take), so the focus stays on the very same control. */
const selectorOf = (el) => (el.id ? `#${el.id}` : el.dataset?.take ? `[data-act="${el.dataset.act}"][data-take="${el.dataset.take}"]` : el.dataset?.act ? `[data-act="${el.dataset.act}"]` : '');

/** The part of the page (script or recorder) is drawn again; the control in use keeps the focus and the prompter keeps its place. */
function repaint(view, ctl, prompter, parts) {
  const active = document.activeElement;
  const keep = view.contains(active) ? selectorOf(active) : '';
  const args = ctl.args();
  if (parts.includes('script')) view.querySelector('#rec-script').innerHTML = String(scriptPart(args));
  if (parts.includes('side')) view.querySelector('#rec-side').innerHTML = String(sidePart(args));
  // The leave question is a native <dialog> opened with showModal(): the browser keeps Tab inside it and makes the page behind it inert.
  const dialog = view.querySelector('#rec-dialog');
  if (dialog && !dialog.open) dialog.showModal();
  const box = view.querySelector('#rec-ptext');
  if (box) box.scrollTop = prompter.state().pos;
  const phase = args.st.phase;
  const want = args.ui.leave ? '[data-act="leaveStay"]' : phase === 'counting' ? '[data-act="cancel"]' : phase === 'recording' ? '[data-act="stop"]' : keep;
  const el = want ? view.querySelector(want) : null;
  if (el && el !== document.activeElement) el.focus({ preventScroll: true });
}

/** The take he has just stopped is brought into sight (on a phone it stands above the words, and he is at the bottom bar). */
function showTake(view, was, phase) {
  if (was === 'recording' && phase === 'ready') view.querySelector('.rec-review')?.scrollIntoView({ block: 'nearest' });
  return phase;
}

/** The meter, the level sentence and the clock change many times a second: only their text moves, nothing is drawn again. */
function patchLive(view, st) {
  const m = view.querySelector('#rec-meter');
  if (m) m.value = Math.round(st.level * 100);
  const say = view.querySelector('#rec-levelsay');
  if (say) say.textContent = st.level < 0.04 ? K.quiet : K.levelOk;
  const c = view.querySelector('#rec-clock');
  if (c) c.textContent = clockText(st);
  const w = view.querySelector('#rec-warn');
  if (w) w.textContent = warnText(st);
}

function wireEvents(view, ctl, prompter, signal) {
  view.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-act]');
    if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
    ctl.gesture();
    Promise.resolve(ctl.act(b.dataset.act, { ...b.dataset })).catch((err) => console.error('Record action failed', err));
  }, { signal });
  view.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.id === 'rec-consent') ctl.setConsent(t.checked);
    else if (t.matches?.('input[name="rec-source"]')) ctl.act('source', { source: t.value });
    else if (t.matches?.('select[data-device]')) ctl.act('device', { device: t.dataset.device === 'cam' ? 'cam' : 'mic', value: t.value });
  }, { signal });
  // Esc closes a modal dialog by itself; the question is answered "Stay" instead, so the page and the controller agree.
  view.addEventListener('cancel', (ev) => { if (ev.target.id === 'rec-dialog') { ev.preventDefault(); ctl.act('leaveStay'); } }, { signal, capture: true });
  view.addEventListener('scroll', (ev) => { if (ev.target.id === 'rec-ptext') prompter.onScroll(); }, { signal, capture: true });
  document.addEventListener('keydown', (ev) => { ctl.gesture(); if (!view.querySelector('#rec-side').hidden) ctl.key(ev); }, { signal }); // while he adds files the recorder's keys rest
  document.addEventListener('fullscreenchange', () => ctl.prompterChanged(), { signal });
}

export async function mount(view, route) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) {
    view.innerHTML = plainPage({ text: R.noId });
    view.removeAttribute('aria-busy');
    return () => {};
  }
  let current = () => {};
  let gone = false;
  const still = () => !gone && window.location.hash.startsWith(`#/record/${id}`); // the page he asked for is still the one on screen
  const reload = async () => { current = await run(); };

  async function run() {
    view.innerHTML = loadingPage();
    let detail;
    let truth = null;
    try {
      detail = await api('GET', `/api/content/${encodeURIComponent(id)}`);
    } catch (err) {
      if (!still()) return () => {};
      view.innerHTML = failedPage(message(err), id);
      view.removeAttribute('aria-busy');
      view.querySelector('[data-act="reload"]')?.addEventListener('click', reload);
      return () => {};
    }
    truth = await recordApi(api).truth(id); // null when it cannot be read: the page then says so
    if (!still()) return () => {}; // he went somewhere else while it loaded: the page is not drawn over his new one
    view.removeAttribute('aria-busy');
    const model = lineCues(detail);
    if (!model.lines.length) {
      view.innerHTML = plainPage({ text: R.empty, id });
      return () => {};
    }
    return start(model, detail, truth);
  }

  function start(model, detail, truth) {
    const stop = new AbortController();
    const live = (fn) => (...args) => { if (!stop.signal.aborted) fn(...args); }; // nothing is drawn after the page is left
    let ctl;
    const keep = createKeep();
    const storage = (() => { try { return window.localStorage; } catch { return null; } })();
    const session = createSession({ ...real, keep, video: id, source: presetSource(detail, storage), scriptVersion: detail.version?.id ?? null, makeUrl: (b) => URL.createObjectURL(b), revokeUrl: (u) => URL.revokeObjectURL(u), makeId: () => crypto.randomUUID(), now: () => performance.now(), onChange: live(() => ctl.sessionChanged()) });
    const prompter = createPrompterRun({ box: () => view.querySelector('#rec-ptext'), raf: (fn) => requestAnimationFrame(fn), caf: (n) => cancelAnimationFrame(n), now: () => performance.now(), reduced: real.prefersLessMotion(), onChange: live(() => ctl.prompterChanged()) });
    const wake = createWake({ request: real.wakeRequest, doc: document, onChange: live((s) => ctl.setWake(s)) });
    const calls = recordApi(api);
    const refreshTruth = async () => { const next = await calls.truth(id); if (!stop.signal.aborted) ctl.setTruth(next); };
    // Another screen can ask for a line (Takes, "Record it again"): it becomes the saved place.
    const asked = lineIndex(detail, route.params?.line);
    if (asked >= 0) savePlace(storage, id, asked, model.lines);
    let before = null;
    let found = null;
    let adding = null;
    let was = '';
    ctl = createRecordController({
      id, truth, recheck: refreshTruth, model, storage, session, prompter, wake, fullscreen: real.fullscreen,
      upload: async (line, takeId) => {
        const out = await useTake({ session, calls, id, line, takeId, consent: true, readVersion: detail.version?.id ?? null, truth: { keys: () => ctl.truthNow()?.keys ?? null, refresh: async () => { await refreshTruth(); return ctl.truthNow()?.keys ?? null; } }, makeFile: (blob, name, type) => new File([blob], name, { type }) });
        if (out.key === 'changed' && !out.refreshed) await refreshTruth(); // the server said a setting changed: read it again, so the new sentence is under the take
        return out;
      },
      paint: live((parts) => { repaint(view, ctl, prompter, parts); before?.draw(); found?.draw(); was = showTake(view, was, ctl.args().st.phase); }),
      live: live((st) => patchLive(view, st)),
      say: live((text) => { const el = view.querySelector('#rec-say'); if (el) el.textContent = text; }),
      box: () => view.querySelector('#rec-script'), // full screen is taken on the box a redraw never replaces
      addFiles: () => adding.open(),
    });
    view.innerHTML = recordView(ctl.args());
    before = wireBefore({ box: view.querySelector('#rec-before'), sheetBox: view.querySelector('#rec-sheet'), id, detail, api, recorded: () => Object.keys(session.state().takes).length > 0 || ctl.args().ui.added !== '' });
    found = wireFound({ box: view.querySelector('#rec-found'), keep, video: id, keepTake: ctl.keepFound, busy: ctl.busy, say: live((text) => { const el = view.querySelector('#rec-say'); if (el) el.textContent = text; }) });
    // "Add the files": the recorder, and a take found from an earlier visit, wait behind the sheet that stands in their place.
    adding = createAddSheet({
      slot: view.querySelector('#rec-add'), video: id, back: makeReturn({ route: 'record', id }), close: K.toRecorder,
      done: (last) => { if (last) ctl.setAdded(last.text); },
      moved: live((open) => { for (const box of ['#rec-side', '#rec-found', '#rec-before']) view.querySelector(box).hidden = open; if (!open) view.querySelector('[data-act="addFiles"]')?.focus(); }),
    });
    wireEvents(view, ctl, prompter, stop.signal);
    const unguard = guardUnsaved({ register: leaveGuard.set, count: () => adding.count() || ctl.unsavedCount(), ask: (n) => (adding.count() ? adding.ask(n) : ctl.askLeave(n)), win: window });
    if (MODES.includes(route.params?.mode)) ctl.act('mode', { mode: route.params.mode });
    wake.hold();
    document.addEventListener('visibilitychange', () => { ctl.hidden(document.hidden); if (!document.hidden) refreshTruth(); }, { signal: stop.signal }); // back from another tab: a setting may have changed there
    window.addEventListener('pagehide', () => ctl.pageHide(), { signal: stop.signal });
    return () => {
      stop.abort();
      adding.close();
      before.remove();
      found.remove();
      unguard();
      prompter.stop();
      session.close();
      wake.release();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }

  current = await run();
  return () => { gone = true; current(); };
}
