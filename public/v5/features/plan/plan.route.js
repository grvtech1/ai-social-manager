// UI3 step 11 (B2): #/plan/<id>. Reads the plan, draws it, keeps reading while it is being made, and opens one scene at a time.
// Opening the page only reads: nothing is made, sent or spent without his own press. Browser only.
import { api } from '../../../v2/core/dom.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { focusInPlace, revealBox } from '../../core/focus-in-place.js';
import { planApi } from './plan.api.js';
import { keptSaid, liveDrafts, planOf, planError } from './plan.model.js';
import { placeSheet } from './plan.place.js';
import { planBodyView, planErrorView, planLoadingView, planTopView } from './plan.view.js';
import { createPlanActions, newPlanWords } from './plan.actions.js';
import { createSay, NO_SAY } from './say.actions.js';
import { sayOf } from './say.model.js';
import { createWatch } from './watch.actions.js';
import { filmOf } from './watch.model.js';

const POLL_MS = 2500;
const WIDE = '(min-width: 1000px)'; // two columns: the prints, and beside them the check or the open scene
const LANG = Object.freeze({ en: 'en', hi: 'hi', hinglish: 'hi-Latn' });

export async function mount(view, route) {
  const id = route?.rest?.[0];
  if (!id) { window.location.replace('#/videos'); return undefined; }
  const calls = planApi(api);
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  let gone = false;
  let timer = null;
  const wide = window.matchMedia(WIDE);
  let state = Object.freeze({ answer: null, model: null, video: { title: '', lang: '' }, ui: Object.freeze({ wide: wide.matches, open: null, ask: null, busy: false, said: null, drafts: Object.freeze({}), say: NO_SAY, quick: Object.freeze({ error: '' }) }), quickVideo: null });

  view.innerHTML = String(html`<div class="wrap pl-page"><div data-slot="top"></div><p class="sr" role="status" aria-live="polite" data-slot="live"></p><div data-slot="watch" hidden></div><div data-slot="body">${planLoadingView()}</div></div>`);
  const slot = (name) => view.querySelector(`[data-slot="${name}"]`);
  const top = slot('top');
  const body = slot('body');
  const live = slot('live');
  const redraw = createRedraw(body, document);
  const drawTop = () => { top.innerHTML = String(planTopView({ id, ...state.video })); };

  const film = () => filmOf(state.model, state.answer?.voice);
  const extras = () => ({ film: film(), chat: state.answer?.chat, ai: state.answer?.ai, voice: state.answer?.voice, quickVideo: state.quickVideo });
  /** Watch the plan: its stage takes the place of the plan, and gives it back (`scene`: he wants to change the scene that was on). */
  const watch = createWatch({ slot: slot('watch'), hide: body, say: (text) => { live.textContent = text; }, onClose: (scene, quick) => {
    placeSheet(body);
    if (!scene) {
      focus(quick ? 'quick-h' : 'watch');
      if (quick) body.querySelector('.pw-quick')?.scrollIntoView({ block: 'center' });
      return;
    }
    openScene(scene);
    if (!state.ui.wide) focus(`scene-${scene}`); // on a phone the sheet stands right after its print
    body.querySelector('[data-tools]')?.scrollIntoView({ block: 'nearest' });
  } });

  function draw() {
    if (gone || !state.model) return;
    const { model, ui, video } = state;
    // The side column scrolls by itself: a redraw keeps its place while the same scene stays open.
    const at = body.querySelector('.pl-panel')?.scrollTop ?? 0;
    const was = body.querySelector('.pl-panel [data-tools]')?.dataset.tools ?? null;
    if (redraw(String(planBodyView(model, { ...ui, id, lang: video.lang, ...extras() })))) {
      const panel = body.querySelector('.pl-panel');
      if (panel && was === ui.open) panel.scrollTop = at;
      placeSheet(body);
    }
    const order = ui.say.sent ? sayOf(state.answer.chat)?.text : ''; // what became of the order he sent is read out too
    const said = ui.said?.text || order || model.warn || model.note;
    if (live.textContent !== said && !watch.on()) live.textContent = said;
    view.removeAttribute('aria-busy');
  }
  const set = (patch) => { state = Object.freeze({ ...state, ...patch }); };
  const setUi = (patch) => { set({ ui: Object.freeze({ ...state.ui, ...patch }) }); draw(); };
  /** Opens one scene's sheet (null: none). A question about a scene that is no longer open is gone with it. */
  const openScene = (open) => {
    setUi({ open, ask: state.ui.ask?.kind === 'out' ? null : state.ui.ask });
    if (open && state.ui.wide) focus('close'); // the sheet is beside the prints: the keyboard goes there with it
  };
  const focus = (name) => { const el = body.querySelector(`[data-focus="${name}"]`); if (el) focusInPlace(el); };

  /** Reads the plan and draws it. false = it could not be read (the page says why; the plan already on screen stays). */
  async function load({ quiet = false } = {}) {
    clearTimeout(timer);
    try {
      const answer = await calls.read(id);
      const quickVideo = answer.voice?.matches ? await calls.quick(id).catch((err) => { console.warn('The quick video could not be read', err); return null; }) : null; // it needs a voice that speaks these words
      if (gone) return false;
      const before = state.model;
      const model = planOf(answer);
      // An old line never stays over a new state, and typed words never come back over another card.
      set({ answer, model, quickVideo, ui: Object.freeze({ ...state.ui, said: keptSaid(state.ui.said, before, model), drafts: Object.freeze(liveDrafts(state.ui.drafts, model)) }) });
      // A plan that was being made has arrived: say so, and that his own picks stayed.
      if (before?.state === 'making' && !['making', 'failed'].includes(state.model.state) && state.model.ownPicks) set({ ui: Object.freeze({ ...state.ui, said: newPlanWords(state.model.ownPicks) }) });
      draw();
    } catch (err) {
      if (gone) return false;
      if (quiet && state.model) { wait(); return false; }
      set({ model: null });
      body.innerHTML = String(planErrorView(planError(err)));
      view.removeAttribute('aria-busy');
      return false;
    }
    wait();
    return true;
  }
  /** While the plan or a video is being made the page reads again by itself; a hidden tab waits. */
  function wait() {
    clearTimeout(timer);
    // `video.working`: an approved plan whose voice, clips or render is still running reads again too.
    if (gone || !(state.model?.state === 'making' || state.answer?.video?.working)) return;
    timer = setTimeout(() => { if (document.hidden) wait(); else load({ quiet: true }); }, POLL_MS);
  }

  const reveal = () => revealBox(body.querySelector('.pl-ask'));
  const parts = { id, calls, load, setUi, focus, reveal, get: () => state, gone: () => gone };
  const actions = createPlanActions(parts);
  const say = createSay(parts);

  view.addEventListener('click', (ev) => {
    if (watch.click(ev) || say.click(ev)) return;
    if (ev.target.closest('[data-watch="open"]')) {
      body.querySelector('.pw-film')?.pause(); // the plan goes out of sight: never two sounds
      watch.open(film(), { lang: state.video.lang, canChange: state.model.tools.on, canQuick: body.querySelector('.pw-quick') !== null });
      return;
    }
    const print = ev.target.closest('[data-scene]');
    if (print) {
      openScene(state.ui.open === print.dataset.scene ? null : print.dataset.scene);
      return;
    }
    const act = ev.target.closest('[data-plan]')?.dataset.plan;
    if (act === 'close') {
      const was = state.ui.open;
      openScene(null);
      focus(`scene-${was}`);
    } else if (act === 'again') {
      body.innerHTML = String(planLoadingView());
      load();
    } else {
      actions.click(ev);
    }
  }, { signal: stop.signal });
  // His typing on a card is kept while the page redraws (a refused or lost save must not lose it).
  view.addEventListener('input', (ev) => {
    if (ev.target.matches('[data-say]')) { set({ ui: Object.freeze({ ...state.ui, say: Object.freeze({ ...state.ui.say, text: ev.target.value }) }) }); return; }
    const box = ev.target.closest('input[data-word]');
    if (!box) return;
    const scene = box.dataset.word;
    const card = JSON.stringify(state.model?.scenes.find((s) => s.id === scene)?.motion ?? null);
    const drafts = Object.freeze({ ...state.ui.drafts, [scene]: Object.freeze({ ...state.ui.drafts[scene], '#card': card, [box.name]: box.value }) });
    set({ ui: Object.freeze({ ...state.ui, drafts }) }); // no redraw: the box already shows it
  }, { signal: stop.signal });
  view.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.target.matches?.('[data-say]')) { ev.preventDefault(); say.submit(); return; }
    if (ev.key === 'Enter' && ev.target.matches?.('input[data-word]')) { body.querySelector('[data-tool="save"]')?.click(); return; }
    if (ev.key !== 'Escape' || !state.model || watch.on()) return;
    if (state.ui.ask) { actions.cancel(); return; }
    if (state.ui.open) {
      const was = state.ui.open;
      openScene(null);
      focus(`scene-${was}`);
    }
  }, { signal: stop.signal });
  window.addEventListener('resize', () => placeSheet(body), { signal: stop.signal });
  wide.addEventListener('change', (ev) => setUi({ wide: ev.matches }), { signal: stop.signal });

  drawTop();
  calls.video(id).then((detail) => {
    if (gone) return;
    set({ video: { title: detail?.item?.title ?? '', lang: LANG[detail?.version?.package?.language] ?? '' } });
    drawTop();
    draw();
  }).catch((err) => console.warn('The name of the video could not be read', err));
  await load();
  return () => { gone = true; clearTimeout(timer); watch.dispose(); stop.abort(); };
}
