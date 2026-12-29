// #/page/<video>/<line>: a real web page on one line of the video. He chooses the page, presses the words to mark, sees three small
// frames and puts it on the line. Opening the screen only reads. Browser only: the rules are in the *.model.js files.
import { api } from '../../../v2/core/dom.js';
import { setLeaveGuard } from '../../../v2/core/leave-guard.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { PAGECARD as W } from '../../strings/en.pagecard.js';
import { guardUnsaved } from '../record/leave.js';
import { pageApi } from './page.api.js';
import { createActions } from './page.actions.js';
import { wireEvents } from './page.events.js';
import { backOf, placesOf, screenOf, startDraft, unsaved } from './page.model.js';
import { blockView, chooseView, failedView, inkView, lineView, loadingView, printView, topView } from './page.view.js';
import { leaveView, sideView } from './page.side.view.js';

const LANG = Object.freeze({ en: 'en', hi: 'hi', hinglish: 'hi-Latn' });
const UI = Object.freeze({ busy: '', source: '', url: '', top: '', choosing: false, captureError: '', openError: '', shown: '', pageUrl: '', pickSaid: '', typed: '', pickShown: false, frames: null, framesError: '', putError: '', ask: null, big: false, leaving: false });
const PAGE = html`<div class="wrap pc-page"><div data-slot="top"></div><p class="sr" role="status" aria-live="polite" data-slot="live"></p><div data-slot="head"></div><div data-slot="leave"></div><div data-slot="state">${loadingView()}</div><div class="pc-desk" data-desk hidden><div class="pc-left"><div data-slot="choose"></div><div data-slot="print"></div><div data-slot="after"></div></div><aside class="pc-side" data-slot="side"></aside></div></div>`;

export async function mount(view, route) {
  const [id, lineId] = route?.rest ?? [];
  if (!id || !lineId) { window.location.replace('#/videos'); return undefined; }
  const calls = pageApi(api);
  const back = backOf(route.params?.from, id, lineId);
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  let gone = false;
  let answerLeave = null;
  let state = Object.freeze({ screen: null, draft: null, picture: null, places: null, ui: UI, video: { title: '', lang: '' }, done: false, blockedAtStart: false });

  view.innerHTML = String(PAGE);
  const slot = (name) => view.querySelector(`[data-slot="${name}"]`);
  const desk = view.querySelector('[data-desk]');
  const draws = Object.fromEntries(['top', 'head', 'leave', 'state', 'choose', 'print', 'after', 'side'].map((name) => [name, createRedraw(slot(name), document)]));
  const put = (name, markup) => draws[name](markup === null ? '' : String(markup));
  const focus = (name) => view.querySelector(`[data-focus="${name}"]`)?.focus({ preventScroll: true });

  function draw() {
    if (gone) return;
    const { screen, draft, picture, places, ui, video } = state;
    put('top', topView({ back, ...video }));
    if (!screen) return;
    view.removeAttribute('aria-busy');
    put('head', lineView(screen, video.lang));
    put('leave', ui.leaving ? leaveView() : null);
    put('state', state.blockedAtStart ? blockView(screen.block, back) : null);
    desk.hidden = state.blockedAtStart;
    if (state.blockedAtStart) return;
    desk.classList.toggle('has-picture', Boolean(draft.asset));
    const chosen = Boolean(draft.asset) && !ui.choosing; // the two ways to another page are rare: they lie under the print
    put('choose', chosen ? null : chooseView(screen, draft, ui));
    put('print', printView(draft, picture, ui));
    put('after', chosen ? chooseView(screen, draft, ui) : null);
    put('side', sideView(screen, draft, picture, places, ui, route.params?.from));
    const ink = slot('print').querySelector('[data-ink]');
    if (ink && picture) ink.innerHTML = String(inkView(picture, draft, places ?? []));
    const scroll = slot('print').querySelector('[data-scroll]');
    scroll?.classList.toggle('big', ui.big);
    const zoom = slot('print').querySelector('[data-act="zoom"]');
    if (zoom) { zoom.textContent = ui.big ? W.fit : W.bigger; zoom.setAttribute('aria-pressed', String(ui.big)); }
    const said = ui.captureError || ui.putError || ui.framesError || ui.openError || (ui.busy === 'take' ? W.taking : ui.busy === 'frames' ? W.looking : ui.busy === 'put' ? W.putting : ui.pickSaid);
    if (slot('live').textContent !== said) slot('live').textContent = said;
  }

  /** New state. Where the marks stand is worked out again, and only while the picture of this draft is open. */
  const set = (patch) => {
    const next = { ...state, ...patch };
    const open = next.picture && next.draft?.asset?.id === next.picture.asset.id && next.ui.shown === next.picture.asset.id;
    state = Object.freeze({ ...next, places: open ? placesOf(next.draft, next.picture.words) : null });
    draw();
  };
  const setUi = (patch) => set({ ui: Object.freeze({ ...state.ui, ...patch }) });
  const keep = (patch) => { state = Object.freeze({ ...state, ...patch }); }; // typing: kept without a redraw, so the caret stays
  /** The three frames come in under the fold of the slip: bring them into sight, above the put box that stays at its foot. */
  function reveal() {
    const side = slot('side');
    const frames = side.querySelector('.pc-frames');
    if (!frames) return;
    if (side.scrollHeight <= side.clientHeight) { frames.scrollIntoView({ block: 'nearest' }); return; }
    const hidden = frames.getBoundingClientRect().bottom + 34 - side.querySelector('.pc-put').getBoundingClientRect().top;
    if (hidden > 0) side.scrollTop += hidden;
  }
  const handle = {
    reveal,
    calls,
    from: route.params?.from,
    gone: () => gone,
    get: () => state,
    set,
    setUi,
    keep,
    done: () => { set({ done: true }); window.location.hash = back.href; },
  };
  const actions = createActions(handle);

  const stopGuard = guardUnsaved({
    register: setLeaveGuard,
    count: () => (!state.done && state.draft && unsaved(state.screen, state.draft) ? 1 : 0),
    ask: () => new Promise((resolve) => {
      answerLeave = (yes) => { answerLeave = null; setUi({ leaving: false }); resolve(yes); };
      setUi({ leaving: true });
      focus('leave-no');
    }),
    win: window,
  });

  async function load() {
    try {
      const [presenter, plan] = await Promise.all([calls.presenter(id), calls.storyboard(id)]);
      if (gone) return;
      const screen = screenOf(id, lineId, presenter, plan);
      const draft = startDraft(screen);
      const source = screen.sources.some((s) => s.id === draft.sourceId) ? draft.sourceId : screen.sources[0]?.id ?? 'url';
      set({ screen, draft, blockedAtStart: Boolean(screen.block), ui: Object.freeze({ ...UI, source }) });
      if (!screen.block) await actions.open();
    } catch (err) {
      if (gone) return;
      view.removeAttribute('aria-busy');
      desk.hidden = true;
      put('state', failedView({ message: err?.message || W.errors.generic, fix: err?.hint ?? '', final: err?.status === 409 || err?.status === 404 }));
    }
  }

  wireEvents(view, {
    ...handle,
    actions,
    focus,
    signal: stop.signal,
    reload: () => { put('state', loadingView()); load(); },
    answerLeave: (yes) => answerLeave?.(yes),
  });

  draw();
  calls.video(id).then((detail) => {
    if (gone) return;
    set({ video: Object.freeze({ title: detail?.item?.title ?? '', lang: LANG[detail?.version?.package?.language] ?? '' }) });
  }).catch((err) => console.warn('The name of the video could not be read', err));
  await load();
  return () => { gone = true; stopGuard(); stop.abort(); };
}
