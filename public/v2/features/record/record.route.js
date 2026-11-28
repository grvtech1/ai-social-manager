// R4-V2 P6.5: the recording-mode route, #/record/<id>. render(pageEl, rest, params, deps?) -> { destroy }. The router hands a v2 page a DETACHED
// container (R4-V2 F2): everything is looked up on pageEl; the key listener sits on the document and is removed by destroy().
// It shows the script one line at a time: Space = next line, Left arrow = previous line, Esc = back to the video page; at the end the one
// primary button is "Add the takes". The screen is kept awake while the lines are shown (a phone would dim mid-take): the wake lock is asked for
// when the lines appear, asked again on the next key press or tap if it was refused (a user gesture), and again when the tab is visible after being
// hidden (the browser lets go of it then); a small note says "Screen stays on" or "Screen may turn off". It does not record
// by itself: the takes are recorded on the phone and added to the video.
//
// The ONE row the merge captain adds to ROUTES in public/v2/core/routes.js (the address #/record/<id> has no row today and falls back to Today):
//   { key: 'record', nav: 'videos', title: S.record.title, match: (p) => p.name === 'record' && p.rest.length === 1, kind: 'v2', load: () => import('../features/record/record.route.js') },
// and the one line in public/v2/css/v2.css (features layer):   @import url('./features/record.css') layer(features);
import { announce } from '../../core/a11y.js';
import { fmt } from '../../ui/button.js';
import { STRINGS as S } from '../../strings/en.js';
import { loadDetail } from '../videos/videos.api.js';
import { linesFrom, start, next, back, isDone, keyAction, DEFAULT_SIZE_STEP, clampStep, sizeUp, sizeDown } from './record.model.js';
import { recordHtml, loadingHtml, problemHtml } from './record.view.js';
import { failText } from '../../core/request.js';

const T = S.record;
const ID = /^[A-Za-z0-9][\w-]{0,79}$/;

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({
  key: 'record', nav: 'videos', title: T.title, kind: 'v2',
  match: (p) => p.name === 'record' && p.rest.length === 1,
  load: () => import('./record.route.js'),
});

const defaultPaint = (el, markup) => { el.innerHTML = String(markup); };
const defaultGo = (hash) => { globalThis.location.hash = hash; };
const defaultWake = () => globalThis.navigator?.wakeLock?.request?.('screen');

/** deps (tests): load(id) -> detail, say(kind, text), paint(el, markup), go(hash), wake() -> lock with release(). */
export async function render(pageEl, rest, params, deps = {}) {
  const doc = pageEl.ownerDocument;
  const say = deps.say ?? announce;
  const paint = deps.paint ?? defaultPaint;
  const go = deps.go ?? defaultGo;
  const load = deps.load ?? ((id) => loadDetail(id));
  const wake = deps.wake ?? defaultWake;

  const id = ID.test(String(rest?.[0] ?? '')) ? String(rest[0]) : null;
  let alive = true;
  let model = null;
  let st = null;
  let lock = null;
  let wakeState = null; // null = not asked yet (nothing is said), 'on' = the screen is held awake, 'off' = refused, unsupported or let go
  let asking = false;

  // Persist the size step in localStorage so the choice survives a page refresh; always try/catch (storage can throw).
  const LS_KEY = 'pp-rec-size-step';
  const readStep = () => { try { const v = globalThis.localStorage?.getItem(LS_KEY); return v !== null ? clampStep(Number(v)) : DEFAULT_SIZE_STEP; } catch { return DEFAULT_SIZE_STEP; } };
  const writeStep = (step) => { try { globalThis.localStorage?.setItem(LS_KEY, String(step)); } catch { /* ignore */ } };
  let sizeStep = readStep();

  const draw = () => {
    paint(pageEl, recordHtml(id, model, st, { wake: wakeState, sizeStep }));
    pageEl.querySelector('[data-action="next"], .pp-rec__actions a')?.focus?.({ preventScroll: true });
  };
  async function hold() {
    if (!alive || !model || asking || lock) return;
    asking = true;
    try {
      const got = await wake();
      if (!alive) got?.release?.().catch?.(() => {});
      else if (got) {
        lock = got;
        wakeState = 'on';
        got.addEventListener?.('release', () => { lock = null; if (alive) { wakeState = 'off'; draw(); } }); // the browser lets go when the tab is hidden
      } else wakeState = 'off'; // not supported here
    } catch {
      wakeState = 'off'; // refused (battery saver, or it wants a tap first): recording mode still works
    }
    asking = false;
    if (alive) draw();
  }
  function step(change) {
    if (!model?.lines.length) return;
    const moved = change(st);
    if (moved === st) return;
    st = moved;
    draw();
    hold(); // a key press or a tap is a user gesture: a refused request is tried again here (a held lock is left alone)
    say('polite', isDone(st) ? T.doneTitle : `${fmt(T.said, { n: st.index + 1, total: st.total })} ${model.lines[st.index]}`);
  }
  const onVisible = () => { if (doc.visibilityState === 'visible') hold(); }; // coming back to the tab: the lock was released while it was hidden

  async function open() {
    paint(pageEl, loadingHtml());
    try {
      const detail = await load(id);
      if (!alive) return;
      model = linesFrom(detail);
      st = start(model.lines.length);
      draw();
      hold();
    } catch (err) {
      if (!alive) return;
      const what = failText(err, T.loadFailed);
      paint(pageEl, problemHtml(what, true));
      say('assertive', what);
    }
  }

  const changeSize = (fn) => { sizeStep = fn(sizeStep); writeStep(sizeStep); if (model?.lines.length) draw(); };
  const actions = { next: () => step(next), back: () => step(back), leave: () => go(id ? `#/videos/${encodeURIComponent(id)}` : '#/videos'), retry: () => open(), sizeUp: () => changeSize(sizeUp), sizeDown: () => changeSize(sizeDown) };
  const onKey = (ev) => {
    const action = keyAction(ev);
    if (!action) return;
    ev.preventDefault();
    actions[action]();
  };
  const onClick = (ev) => {
    const name = ev.target?.closest?.('[data-action]')?.dataset?.action;
    if (Object.hasOwn(actions, name)) actions[name]();
  };

  pageEl.setAttribute('data-screen', 'record');
  pageEl.addEventListener('click', onClick);
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('visibilitychange', onVisible);
  if (id) await open();
  else paint(pageEl, problemHtml(T.badAddress));

  return {
    destroy() {
      if (!alive) return;
      alive = false;
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('visibilitychange', onVisible);
      pageEl.removeEventListener('click', onClick);
      lock?.release?.().catch?.(() => {});
      lock = null;
    },
  };
}
