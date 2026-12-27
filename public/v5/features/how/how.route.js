// #/how/<video>: how one video looks. The drawing follows every choice on the page before anything is made; "Use this for
// this video" is one new version and one render. Opening the screen only reads. The rules are in the *.model.js files.
import { api } from '../../../v2/core/dom.js';
import { setLeaveGuard } from '../../../v2/core/leave-guard.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { guardUnsaved } from '../record/leave.js';
import { howApi } from './how.api.js';
import { createPress } from './how.actions.js';
import { backOf, changed, choose, chooseLine, effective, screenOf, seeView, startDraft } from './how.model.js';
import { ownFrame, stillOf } from './how.still.js';
import { sketchView } from './how.sketch.js';
import { atTop, sketchOf } from './sketch.model.js';
import { HOW as W } from '../../strings/en.how.js';
import { blockView, cardsView, failedView, firstView, headView, himView, leaveView, linesView, loadingView, pressView, sayPress, standNote, standView, topView, whoView } from './how.view.js';

const LANG = Object.freeze({ en: 'en', hi: 'hi', hinglish: 'hi-Latn' });
const UI = Object.freeze({ check: null, checkError: '', saving: false, saveError: '', toEdit: false, asking: false, done: null, leaving: false });
const SLOTS = ['top', 'head', 'leave', 'state', 'sketch', 'caption', 'who', 'stand', 'standNote', 'him', 'lines', 'cards', 'first', 'press'];
const PAGE = html`<div class="wrap hw-page"><div data-slot="top"></div><p class="sr" role="status" aria-live="polite" data-slot="live"></p><div data-slot="head"></div><div data-slot="leave"></div><div data-slot="state">${loadingView()}</div><div class="hw-desk" data-desk hidden><figure class="hw-board"><span class="hw-tape">${W.drawing.tape}</span><div data-slot="sketch"></div><figcaption data-slot="caption"></figcaption></figure><div class="hw-choices"><div data-slot="who"></div><div data-slot="stand"></div><div data-slot="standNote"></div><div data-slot="him"></div><div data-slot="lines"></div><div data-slot="cards"></div><div data-slot="first"></div></div></div><div class="hw-press" data-slot="press"></div></div>`;

export async function mount(view, route) {
  const [id] = route?.rest ?? [];
  if (!id) { window.location.replace('#/videos'); return undefined; }
  const calls = howApi(api);
  const back = backOf(route.params?.from, id);
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  let gone = false;
  let answerLeave = null;
  let state = Object.freeze({ screen: null, draft: null, ui: UI, stills: Object.freeze({}), frame: null, video: { title: '', lang: '' } });
  let frameAsked = false;

  view.innerHTML = String(PAGE);
  const slot = (name) => view.querySelector(`[data-slot="${name}"]`);
  const desk = view.querySelector('[data-desk]');
  const draws = Object.fromEntries(SLOTS.map((name) => [name, createRedraw(slot(name), document)]));
  const put = (name, markup) => draws[name](markup === null ? '' : String(markup));
  const focus = (name) => view.querySelector(`[data-focus="${name}"]`)?.focus({ preventScroll: true });
  const somethingChanged = () => Boolean(state.screen && state.draft && changed(state.screen, state.draft));

  function draw() {
    if (gone) return;
    const { screen, draft, ui, stills, video } = state;
    put('top', topView({ back, id, ...video }));
    if (!screen) return;
    view.removeAttribute('aria-busy');
    put('head', headView());
    put('leave', ui.leaving ? leaveView() : null);
    put('state', screen.block ? blockView(screen.block) : null);
    desk.hidden = Boolean(screen.block);
    slot('press').hidden = Boolean(screen.block);
    if (screen.block) return;
    const key = stillKey(screen, draft.mode);
    // The video's own frame shows who is in it now: it stands in for his file, or is the whole drawing when nobody is in it.
    const frame = draft.mode === screen.mode ? state.frame : null;
    const still = stills[key] ?? (draft.mode === 'none' ? null : frame);
    const scene = draft.mode === 'none' && draft.view === startDraft(screen).view ? frame : null;
    const sketch = sketchOf(screen, draft, still);
    const now = effective(screen, draft);
    put('sketch', sketchView(sketch, still, scene));
    put('caption', html`<p>${sketch.sentence}</p>${!still && sketch.him && stills[key] === null ? html`<p class="hw-note">${W.drawing.noStill}</p>` : null}`);
    put('who', whoView(screen, draft));
    put('stand', standView(screen, draft));
    const slider = slot('stand').querySelector('input[name="focusY"]');
    if (slider && slider.value !== String(now.focusY)) slider.value = String(now.focusY);
    put('standNote', standNote(draft, atTop(screen, draft, still), sketch.studio && now.faceFirst));
    put('him', himView(screen, draft));
    put('lines', linesView(screen, draft, video.lang));
    put('cards', cardsView(screen, draft));
    put('first', firstView(screen, draft));
    const moved = somethingChanged();
    put('press', pressView(screen, draft, ui, moved));
    const said = [sketch.sentence, ...(moved || ui.done ? sayPress(screen, draft, ui, moved) : []), ui.saveError].filter(Boolean).join(' ');
    if (slot('live').textContent !== said) slot('live').textContent = said;
  }

  const set = (patch) => { state = Object.freeze({ ...state, ...patch }); draw(); };
  const setUi = (patch) => set({ ui: Object.freeze({ ...state.ui, ...patch }) });

  // One still for each file: after a save another clip may stand behind the same choice.
  const stillKey = (screen, mode) => screen.files[mode]?.id ?? mode;

  /** His picture from the file of the chosen presenter, read once; null = there is none to draw. */
  async function needStill() {
    const { screen, draft, stills } = state;
    const { mode } = draft;
    const key = stillKey(screen, mode);
    if (mode === 'none' || Object.hasOwn(stills, key)) return;
    set({ stills: Object.freeze({ ...stills, [key]: undefined }) });
    const still = await stillOf(screen, mode, document).catch((err) => { console.warn('The still could not be read', err); return null; });
    if (!gone) set({ stills: Object.freeze({ ...state.stills, [key]: still }) });
  }

  /** This video's own first frame, read once, when the presenter it has now has no file to draw from (or there is none). */
  async function needFrame() {
    const { screen } = state;
    if (frameAsked || (screen.mode !== 'none' && screen.files[screen.mode])) return;
    frameAsked = true;
    const frame = await ownFrame(await detailAsked, () => calls.takes(id), document).catch((err) => { console.warn('The frame could not be read', err); return null; });
    if (!gone) set({ frame });
  }

  async function load({ done = null } = {}) {
    try {
      const [presenter, plan, cold] = await Promise.all([calls.presenter(id), calls.storyboard(id), calls.coldOpen(id)]);
      if (gone) return;
      const screen = screenOf(id, { presenter, plan, cold });
      const draft = startDraft(screen);
      set({ screen, draft: state.draft ? seeView(draft, state.draft.view) : draft, ui: Object.freeze({ ...UI, done }) });
      press.recheck();
      if (!screen.block) { await needStill(); await needFrame(); }
    } catch (err) {
      if (gone) return;
      view.removeAttribute('aria-busy');
      desk.hidden = true;
      slot('press').hidden = true;
      put('state', failedView({ message: err?.message || W.generic, fix: err?.hint ?? '', final: err?.status === 409 || err?.status === 404 }));
    }
  }

  const press = createPress({ id, calls, gone: () => gone, get: () => state, setUi, somethingChanged, reload: load });

  /** A new draft: what was said about the last press no longer stands, and the server is asked again. */
  function draftTo(draft) {
    set({ draft, ui: Object.freeze({ ...state.ui, saveError: '', toEdit: false, asking: false, done: null }) });
    press.recheck();
    needStill();
  }

  const on = (type, fn) => view.addEventListener(type, fn, { signal: stop.signal });
  const pick = (target) => {
    const { screen, draft } = state;
    const { name, value } = target;
    if (!screen || !draft || state.ui.saving) return;
    if (name.startsWith('line:')) draftTo(chooseLine(draft, name.slice(5), value));
    else if (name === 'focusY') draftTo(choose(screen, draft, name, Number(value)));
    else if (name === 'coldOpen') draftTo(choose(screen, draft, name, value === 'off' ? null : value));
    else if (['mode', 'background', 'look', 'splitOrder', 'cardStyle'].includes(name)) draftTo(choose(screen, draft, name, value));
  };
  on('change', (ev) => pick(ev.target));
  on('input', (ev) => { if (ev.target.name === 'focusY') pick(ev.target); }); // the drawing moves while he drags

  const acts = {
    see: (el) => draftTo(seeView(state.draft, `line:${el.dataset.line}`)),
    reset: () => { draftTo(seeView(startDraft(state.screen), state.draft.view)); focus(`mode-${state.screen.mode}`); },
    use: async () => { await press.use(); if (state.ui.asking) focus('back'); },
    anyway: async () => { await press.save(); if (state.ui.asking) focus('back'); },
    back: () => { setUi({ asking: false }); focus('use'); },
    reload: () => { put('state', loadingView()); load(); },
    'leave-yes': () => answerLeave?.(true),
    'leave-no': () => answerLeave?.(false),
  };
  on('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (el && view.contains(el) && el.getAttribute('aria-disabled') !== 'true') acts[el.dataset.act]?.(el);
  });

  const stopGuard = guardUnsaved({
    register: setLeaveGuard,
    count: () => (!state.ui.saving && somethingChanged() && !state.screen.block ? 1 : 0),
    ask: () => new Promise((resolve) => {
      answerLeave = (yes) => { answerLeave = null; setUi({ leaving: false }); resolve(yes); };
      setUi({ leaving: true });
      focus('leave-no');
    }),
    win: window,
  });

  draw();
  const detailAsked = calls.video(id).catch((err) => { console.warn('The name of the video could not be read', err); return null; });
  detailAsked.then((detail) => {
    if (gone || !detail) return;
    set({ video: Object.freeze({ title: detail.item?.title ?? '', lang: LANG[detail.version?.package?.language] ?? '' }) });
  });
  await load();
  return () => { gone = true; press.stop(); stopGuard(); stop.abort(); };
}
