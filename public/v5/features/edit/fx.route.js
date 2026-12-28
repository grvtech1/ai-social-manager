// The effects panel of Edit: choose an effect for the chosen words, adjust it, copy it, and see it live in the player.
// Every change is an editor command sent through edit.route.js's own queue (`send`). Browser only.
//   createEffects({ root, api, state(), send(command, after, refused(text)), onNotes(), signal }) -> { draw, click, key, openRange,
//     openLine, notes, flush, unsaved, playerPressed }
import { html } from '../../core/html.js';
import { insertSpan } from './clock.model.js';
import { FX, fill } from '../../strings/en.effects.js';
import { addCommand, changeCommand, resetCommand, moveCommand, removeCommand, lineTarget, targetOf, shifted, noteFor, mergeNotes, nameOf, stampWord, sceneOfWord } from './fx.model.js';
import { createCards } from './fx.cards.js';
import { CANDIDATE, addOf, offeredLooks, pagesUp, pressOf, withLocal } from './fx.library.model.js';
import { ownPage, pageOfEffect } from './fx.page.from.js';
import { createPageForm } from './fx.page.form.js';
import { ownPageView, pageName } from './fx.page.form.view.js';
import { keepAround } from './fx.keep.js';
import { adjustView, copyView, libraryView, panelView, wordPicker, onWords } from './fx.panel.view.js';
import { changedOf, amountText, secondsText, lettersText } from './fx.controls.view.js';
import { createLive } from './fx.live.js';
import { createOutlines, createPages, looksApi } from './fx.data.js';
import { createThrottle } from './fx.send.js';
import { createSuggest } from './fx.suggest.js';
import { suggestButton } from './fx.suggest.view.js';
import { bringWhole } from './in-sight.js';

const ONE_COLUMN = '(max-width: 1100px)';
const NUDGE = 0.05;
const AIM_KEYS = Object.freeze({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' });
const STEPS = Object.freeze({ left: [-NUDGE, 0], right: [NUDGE, 0], up: [0, -NUDGE], down: [0, NUDGE] });
const CLOSED = Object.freeze({ mode: null, id: null, target: null, line: null, run: null, say: '', naming: false, lookName: '', replace: null, fine: false, asks: null, given: null, another: false });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (v) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;

/** Where a keyboard press lands in each mode of the panel. */
const FIRST_CONTROL = Object.freeze({ adjust: '[data-fx-do="play"]', choose: '[data-fx-lib]:not([aria-disabled])', suggest: '[data-fx-slip="see"]' });

/** His outline is asked, and remembered, by the take and second the server knows (roll.route.js place). */
const outlinesAt = (ask, place) => (takeId, time) => ask(...place(takeId, time));

/** A selector that finds the same control again after the panel is drawn anew. */
const keyOf = (el) => (el.tagName === 'SUMMARY' || el.tagName === 'H2' ? el.tagName.toLowerCase() : [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${a.value}"]`).join(''));

export function createEffects({ root, api, contentId, state, send: save, onNotes = () => {}, onOpen = () => {}, onPlace = () => {}, signal, win = globalThis, load, video, place = (takeId, time) => [takeId, time] }) {
  const $ = (sel) => root.querySelector(sel);
  let ui = CLOSED;
  let local = {}; // values he is moving, not yet answered by the server
  let hover = null; // the library effect being tried
  let wantLoop = null;
  let wantFocus = null;
  let held = false; // a slider is under the pointer
  let adding = false; // an add is on its way
  let looks = [];
  let looksAsked = false;
  let drawn = { slot: null, markup: '' };
  let leftOut = ''; // which effects the planner leaves out, as the screen last showed it
  let stands = null; // his place in the live picture
  const set = (patch) => { ui = { ...ui, ...patch }; };
  const gone = () => signal.aborted;
  /** A change that is refused is told in the panel he pressed in; without one, the page tells it in his text. */
  const send = (command, after) => save(command, after, ui.mode ? (text) => { if (!ui.mode) return false; set({ say: text }); drawPanel(); return true; } : undefined);
  const pages = createPages({ api, win, onLoaded: () => { if (!gone()) draw(); } });
  const savedLooks = looksApi(api);
  const pageForm = createPageForm({ api, contentId, pages, redraw: () => { if (!gone()) drawPanel(); } });
  const suggest = createSuggest({
    api, state, send, input: () => input(), stored: () => stored(),
    redraw: (say) => { if (gone()) return; if (say !== undefined) set({ say }); draw(); },
  });
  /** An approved video, or a draft of an older version, gets no suggestions. */
  const canSuggest = () => !state().s.approved && !state().s.draft.stale;
  const cards = createCards({ win });
  let warming = false; // the cards are still being worked out: the panel says it is loading
  /** The words the open library is for, as the draft has them now. */
  const chosen = () => (ui.target ? targetOfItem({ fromWord: ui.target.firstWord, toWord: ui.target.lastWord }) : null);
  const live = createLive({
    host: () => $('#e-preview .phone'), video: video ?? (() => $('#e-video')), signal, win, load,
    outline: outlinesAt(createOutlines({ api, contentId, win }), place), onFound: () => draw(),
    // two tasks, not one long one: the cards first, then the live picture (it compiles the drawing programs)
    onReady: () => { warming = true; cards.warm(
      () => (!gone() && ui.mode === 'choose' && chosen() ? { engine: live.engine(), input: input(), effects: stored(), target: chosen() } : null),
      () => { warming = false; if (gone()) return; drawPanel(); win.setTimeout(() => draw(), 0); },
    ); },
    onFail: () => drawPanel(),
    onTrouble: (kind) => { if (kind === 'slow') set({ say: FX.still }); drawPanel(); }, // no graphics is a line that stays
  });

  const pkg = () => state().s.pkg;
  const stored = () => (pkg()?.editSettings?.effects ?? []).filter((e) => e.anchor?.takeId === state().doc.takeId);
  const itemOf = (id) => state().doc.effects.find((e) => e.id === id) ?? null;
  const recipeOf = (item) => {
    const recipe = item && live.engine()?.recipes[item.effect];
    return recipe && !(item.v > recipe.v) ? recipe : null;
  };
  const valuesOf = (item) => ({ ...item.params, ...local[item.id] });
  const targetOfItem = (item) => {
    const target = targetOf(state().doc, pkg(), { from: item.fromWord, to: item.toWord });
    return target.error ? null : target;
  };
  const lineOf = (target) => (target ? state().doc.words[target.firstWord].line : null);
  const input = () => {
    const { s, doc, clock } = state();
    return { doc, clock, pkg: s.pkg, settings: s.raw?.settings, place: s.raw?.editor?.hisPlace ?? null, pageData: pages.get(), pageFailed: pages.failed() };
  };
  const notes = () => mergeNotes(state().s.draft.effectNotes, live.notes());

  // ---- the live picture ----
  function aim() {
    const item = ui.mode === 'adjust' ? itemOf(ui.id) : null;
    const recipe = recipeOf(item);
    const name = recipe && Object.keys(recipe.controls).find((n) => recipe.controls[n].kind === 'point');
    const value = name ? valuesOf(item)[name] : null;
    if (!value || value === 'face') { live.aim(null); return; }
    live.aim({ ...value, label: FX.spot }, (point, done) => { change(item.id, { [name]: point }); if (done) throttle.flush(); });
  }

  function drawLive() {
    const effects = withLocal(stored(), local);
    const engine = live.engine();
    if (!effects.length && !ui.mode && !engine) return; // nothing is loaded for a video without effects
    pages.want(pkg());
    if (!engine) { live.ensure(); return; }
    const pointed = hover && ui.mode === 'choose' && ui.target ? pressOf(engine, input(), effects, hover, ui.target).made : null;
    const tried = ui.mode === 'suggest' ? suggest.tried(engine) : pointed;
    const loopId = wantLoop;
    wantLoop = null;
    live.show(input(), effects, { tried, loopId, pages: pages.get() });
    aim();
    if (!same(live.place(), stands)) { stands = live.place(); onPlace(); }
    // the tags and the head say what the video leaves out; they are drawn by edit.route.js
    const left = JSON.stringify(live.notes().filter((n) => !n.drawn));
    if (left !== leftOut) { leftOut = left; onNotes(); }
  }

  // ---- the panel ----
  /** What the panel says for as long as it is so. */
  const lasting = () => ({ say: ui.say, off: state().s.raw?.settings?.production?.footageEffects === false, live: live.trouble() ? FX.noGraphics : '' });
  const waitingBody = () => (live.failed()
    ? html`<p class="fxp-help">${FX.loadFailed}</p><button type="button" class="btn sm" data-fx-do="retry">${FX.tryAgain}</button>`
    : html`<p class="fxp-help">${FX.loading}</p>`);

  /** The page a close-up on these words already has: a line or a circle there marks words on the same picture. */
  const pickFor = (effect, target) => {
    const up = effect === 'marker' || effect === 'circle' ? pagesUp(stored(), target)[0] : null;
    return up ? `pic:${up.assetId}` : '';
  };
  const isMark = (effect) => effect === 'marker' || effect === 'circle';
  /** The same words of the same effect keep what he typed; other words start empty. */
  const formKey = () => (ui.mode === 'page' ? `add:${ui.asks}:${ui.target.firstWord}-${ui.target.lastWord}` : `set:${ui.id}`);
  const formFor = (effect, target) => pageForm.view(formKey(), { marks: isMark(effect), pick: target ? pickFor(effect, target) : '' });

  /** The web page of an effect that can have one: what it has now, and the form. */
  function pageOf(item, recipe, note) {
    if (!recipe?.controls.from) return '';
    const own = valuesOf(item).from ?? null;
    const kept = stored().find((e) => e.id === item.id);
    const need = note?.drawn === false && !own && Boolean(kept) && !pageOfEffect(kept, pkg());
    return ownPageView({ own, name: own ? pageName(pages.get()[own.assetId]) : '', need, open: ui.another, form: formFor(item.effect, targetOfItem(item)) });
  }

  function adjusting(item) {
    const { s, doc, clock } = state();
    const span = insertSpan(doc, clock, item);
    const recipe = recipeOf(item);
    // a new stamp or wall word starts with the word he said, so that is what "Reset" brings back
    const auto = recipe?.controls.word ? stampWord(doc, { firstWord: item.fromWord, lastWord: item.toWord }) : null;
    const shown = auto === null ? recipe : { ...recipe, controls: { ...recipe.controls, word: { ...recipe.controls.word, start: auto } } };
    const note = noteFor(notes(), item.id);
    const mine = stored().find((e) => e.id === item.id);
    const sheet = mine && ['page', 'wallpage', 'marker', 'circle'].includes(item.effect) ? pageOfEffect(mine, s.pkg)?.assetId : null;
    return panelView({
      title: nameOf(item.effect),
      on: onWords(doc, { firstWord: item.fromWord, lastWord: item.toWord }),
      body: live.engine() ? adjustView({
        e: item, recipe: shown, values: valuesOf(item), note: note?.message ?? '', left: note?.drawn === false,
        section: Boolean(sheet) && !pages.get()[sheet], page: pageOf(item, recipe, note),
        siblings: doc.effects.filter((e) => e.fromWord <= item.toWord && e.toWord >= item.fromWord),
        playing: live.looping() === item.id, fine: ui.fine,
        wordsSeconds: span ? span.to - span.from : undefined,
        naming: ui.naming, lookName: ui.lookName,
        noLive: Boolean(live.trouble()), oneStill: live.oneStill(item.id), rough: live.rough(item.id), moves: item.effect === 'stamp' || item.effect === 'tag',
        canEarlier: Boolean(shifted(doc, s.pkg, item, -1)), canLater: Boolean(shifted(doc, s.pkg, item, 1)),
      }) : waitingBody(),
      sameLabel: FX.sameLabel,
      ...lasting(),
    });
  }

  function view() {
    const { doc } = state();
    if (ui.mode === 'adjust') return adjusting(itemOf(ui.id));
    if (ui.mode === 'page') {
      const body = html`<button type="button" class="btn sm fxp-back" data-fx-do="nopage">${FX.back}</button>${formFor(ui.asks, ui.target)}<button type="button" class="link" data-fx-do="nopage">${FX.cancel}</button>`;
      return panelView({ title: nameOf(ui.asks), on: onWords(doc, chosen()), body, ...lasting() });
    }
    if (ui.mode === 'suggest') {
      const body = live.engine() ? suggest.view(live.engine(), Boolean(live.trouble())) : waitingBody();
      return panelView({ title: FX.suggest, body, sameLabel: FX.sameLabel, ...lasting() });
    }
    // the words may have been cut since the panel opened
    const target = chosen();
    const head = { title: FX.addTitle, on: onWords(doc, target), ...lasting() };
    const engine = live.engine();
    if (!engine || (warming && ui.mode === 'choose')) return panelView({ ...head, body: waitingBody() });
    if (ui.mode === 'copy') return panelView({ ...head, title: FX.copy, body: copyView(doc, ui.run, Boolean(target)) });
    const picker = ui.line === null || !doc.lines[ui.line] ? ''
      : wordPicker(doc, [doc.lines[ui.line]], target && { from: target.firstWord, to: target.lastWord }, FX.chooseWords);
    const body = html`${canSuggest() ? suggestButton() : ''}${libraryView(cards.items(engine, input(), stored(), target), offeredLooks(looks, engine, input().settings))}`;
    return panelView({ ...head, picker, body, sameLabel: FX.sameLabel });
  }

  function announce() {
    const region = $('#e-fxsay');
    const text = ui.mode ? ui.say || pageForm.said() : '';
    // written a moment later, so a screen reader hears it
    if (region && region.textContent !== text) win.setTimeout(() => { region.textContent = text; }, 30);
  }

  /** While he types in a text field of the panel, it is drawn anew around that field. */
  function keptTyping(slot, active, key, markup) {
    if (active?.type !== 'text' || !key) return false;
    const box = root.ownerDocument.createElement('template');
    box.innerHTML = markup;
    const fresh = box.content.querySelector(key);
    return Boolean(fresh) && keepAround(slot, active, fresh);
  }

  function drawPanel() {
    const slot = $('#e-fx');
    if (!slot) return;
    $('.edit-page')?.classList?.toggle('fxopen', Boolean(ui.mode));
    if (!ui.mode) { if (drawn.markup) slot.innerHTML = ''; drawn = { slot, markup: '' }; announce(); return; }
    if (held) return; // drawn again when he lets the slider go
    const markup = String(view());
    if (slot !== drawn.slot || markup !== drawn.markup) {
      const at = root.ownerDocument.activeElement;
      const active = slot.contains(at) ? at : null;
      const [key, caret, scrolled] = [active && keyOf(active), active?.type === 'text' ? active.selectionStart : null, drawn.mode === ui.mode ? slot.querySelector('.fxp')?.scrollTop ?? 0 : 0];
      if (!keptTyping(slot, active, key, markup)) slot.innerHTML = markup;
      drawn = { slot, markup, mode: ui.mode };
      slot.querySelector('.fxp').scrollTop = scrolled;
      const again = key ? slot.querySelector(key) : null;
      // the control he pressed is gone (Save, Cancel, Copy, Reset all): the focus stays in the panel
      (again ?? (active ? slot.querySelector('h2') : null))?.focus({ preventScroll: true });
      if (again && again !== active && caret !== null) again.setSelectionRange(caret, caret);
    }
    if (wantFocus) {
      const to = slot.querySelector(wantFocus);
      if (to) { to.focus({ preventScroll: true }); wantFocus = null; }
    }
    announce();
  }

  /** Called after every redraw of the screen: the panel follows the draft (Undo, Redo, a new version). */
  function draw() {
    if (gone() || !state().doc) return;
    // undone, reset or removed; or a new recording, whose word numbers name other words
    if (ui.mode && (ui.takeId !== state().doc.takeId || (['adjust', 'copy'].includes(ui.mode) && !itemOf(ui.id)))) ui = CLOSED;
    if (ui.mode === 'suggest' && !canSuggest()) ui = CLOSED;
    drawLive();
    drawPanel();
  }

  /** One column: the word he works on is brought between the player and the sheet. */
  function reveal(word) {
    if (!win.matchMedia?.(ONE_COLUMN).matches) return;
    const at = $(`.tx [data-w="${word}"]`);
    const player = $('#e-preview');
    if (at && player) win.scrollBy(0, at.getBoundingClientRect().top - player.getBoundingClientRect().bottom - 10);
  }

  function open(patch, keyboard) {
    onOpen(); // one panel at a time
    pageForm.reset();
    throttle.flush();
    live.stopLoop();
    ui = { ...CLOSED, takeId: state().doc.takeId, ...patch };
    hover = null;
    if (live.failed()) live.retry();
    pages.retry();
    // words that take no effect have no card to focus: a pending focus would jump to one while he picks other words
    wantFocus = keyboard && !(ui.mode === 'choose' && !ui.target) ? FIRST_CONTROL[ui.mode] : 'h2';
    if (!looksAsked) {
      looksAsked = true;
      savedLooks.list().then((list) => { looks = list; draw(); }).catch(() => { looksAsked = false; });
    }
    draw();
    if (ui.target) reveal(ui.target.firstWord);
    bringWhole($('#e-fx'), win);
  }

  function openSuggest(keyboard) {
    suggest.open();
    open({ mode: 'suggest' }, keyboard);
  }

  function close({ focus = true } = {}) {
    throttle.flush();
    const { id, target, mode } = ui;
    ui = CLOSED;
    pageForm.reset();
    hover = null;
    held = false;
    live.stopLoop();
    draw();
    const back = mode === 'suggest' ? $('#e-doc [data-fx-suggest]') : $(`#e-doc [data-fx="${id}"]`) ?? (target && $(`#e-doc [data-w="${target.lastWord}"]`));
    if (focus) (back ?? $('#e-doc [data-w]'))?.focus({ preventScroll: true });
  }

  const openRange = (range, keyboard) => {
    const { doc } = state();
    const target = range ? targetOf(doc, pkg(), range) : { error: FX.pick };
    const line = doc.words[range?.from]?.line ?? null;
    open(target.error ? { mode: 'choose', line, say: target.error } : { mode: 'choose', target }, keyboard);
  };
  const openLine = (k, keyboard) => {
    const target = lineTarget(state().doc, pkg(), k);
    open({ mode: 'choose', line: k, target: target.error ? null : target, say: target.error ?? '' }, keyboard);
  };
  const openEffect = (id, keyboard) => {
    const item = itemOf(id);
    if (!item) return;
    wantLoop = id;
    open({ mode: 'adjust', id, target: targetOfItem(item) }, keyboard);
  };

  // ---- changes ----
  const throttle = createThrottle(({ id, params }) => {
    Promise.resolve(send(changeCommand(id, params))).finally(() => {
      // answered (or refused): what the server holds now counts, unless he has moved on
      const left = Object.fromEntries(Object.entries(local[id] ?? {}).filter(([name, v]) => !same(v, params[name])));
      const { [id]: _old, ...others } = local;
      local = Object.keys(left).length ? { ...others, [id]: left } : others;
      draw();
    });
  }, { timers: win });

  function change(id, params) {
    local = { ...local, [id]: { ...local[id], ...params } };
    throttle.push({ id, params });
    drawLive();
  }

  /** The command that puts `e` on the words: the effect he chose, or the close-up that comes with a line (pressOf). */
  const commandFor = (e, target, params) => addCommand(state().doc, e.effect, target, e.id === CANDIDATE ? params : params?.from ? { from: params.from } : null);

  function add(effect, target, params = null) {
    if (!target) { set({ say: FX.pick }); drawPanel(); return; }
    if (adding) return; // a double press is one effect
    const engine = live.engine();
    const { made: puts, why, asks } = engine ? addOf(engine, input(), stored(), effect, target, params) : { made: [{ id: CANDIDATE, effect }], why: '', asks: false };
    if (asks) { set({ target }); askPage(effect, params); return; }
    if (why) { set({ say: why }); drawPanel(); return; }
    adding = true;
    const before = new Set(state().doc.effects.map((e) => e.id));
    const commands = puts.map((e) => commandFor(e, target, params));
    Promise.resolve(send(commands.length > 1 ? commands : commands[0], () => {
      const made = state().doc.effects.find((e) => !before.has(e.id) && e.effect === effect);
      if (!made) return;
      hover = null;
      set({ mode: 'adjust', id: made.id, target, line: null, run: null, say: FX.added, naming: false });
      wantLoop = made.id;
      wantFocus = '[data-fx-do="play"]';
      win.setTimeout(() => reveal(target.firstWord), 0); // after the words are drawn again with the new tag
    })).finally(() => { adding = false; });
  }

  /** `params`: what the effect has already (a saved look, or a copy). */
  function askPage(effect, params = null) {
    pageForm.reset();
    set({ mode: 'page', asks: effect, given: params, say: isMark(effect) ? FX.web.which : '' });
    wantFocus = '[data-fx-page="url"]';
  }

  /** The page of an effect that is in the draft already; for a line with no close-up on its words, the close-up as well. */
  function putPage(id, from) {
    const item = itemOf(id);
    const [engine, target] = [live.engine(), targetOfItem(item)];
    const puts = engine && target ? addOf(engine, input(), stored().filter((e) => e.id !== id), item.effect, target, { ...valuesOf(item), from }).made : [];
    if (puts.length > 1) { throttle.flush(); send([changeCommand(id, { from }), commandFor(puts[0], target, { from })]); return; }
    change(id, { from });
    throttle.flush();
  }

  /** "Get the page": the capture, then one step, so one Undo takes it back. */
  function getPage() {
    const { mode, id, asks, given, target, takeId } = ui;
    const still = () => !gone() && ui.mode === mode && ui.takeId === takeId && ui.id === id && ui.asks === asks && same(ui.target, target);
    pageForm.submit(still, (from) => {
      if (mode === 'page') { add(asks, target, { ...given, from }); return; }
      set({ another: false, say: '' });
      pageForm.reset();
      putPage(id, from);
      wantLoop = id;
      draw();
    });
  }

  function move(id, dir) {
    const item = itemOf(id);
    const target = item && shifted(state().doc, pkg(), item, dir);
    if (!target) return;
    throttle.flush();
    send(moveCommand(id, target), () => { if (ui.id === id) set({ target, say: FX.moved }); });
  }

  function remove(id) {
    const item = itemOf(id);
    if (!item) return;
    const target = targetOfItem(item);
    const fromPanel = ui.id === id && Boolean($('#e-fx')?.contains(root.ownerDocument?.activeElement));
    throttle.flush();
    send(removeCommand(id), () => {
      if (ui.id === id) set({ mode: 'choose', id: null, target, line: lineOf(target), say: FX.removed });
      if (fromPanel) wantFocus = 'h2';
      else win.setTimeout(() => $(`#e-doc [data-w="${item.toWord}"]`)?.focus({ preventScroll: true }), 0);
    });
  }

  function reset(name) {
    const item = itemOf(ui.id);
    const recipe = recipeOf(item);
    if (!recipe) return;
    throttle.flush();
    const names = name === '*' ? changedOf(recipe, valuesOf(item)) : [name];
    const texts = names.filter((n) => recipe.controls[n].kind === 'text');
    const rest = names.filter((n) => !texts.includes(n));
    const word = stampWord(state().doc, { firstWord: item.fromWord, lastWord: item.toWord });
    if (rest.length) send(resetCommand(item.id, rest));
    if (texts.length) send(changeCommand(item.id, Object.fromEntries(texts.map((n) => [n, word]))));
  }

  function press(name, value) {
    const item = itemOf(ui.id);
    const control = recipeOf(item)?.controls[name];
    if (!control) return;
    if (control.kind === 'point' && value === 'face') { reset(name); return; }
    const spot = valuesOf(item)[name];
    if (control.kind === 'point' && spot && spot !== 'face') return; // his dragged spot stays
    change(item.id, { [name]: control.kind === 'point' ? { x: 0.5, y: 0.4 } : value });
    throttle.flush();
    wantLoop = item.id;
  }

  function nudge(way) {
    const item = itemOf(ui.id);
    const recipe = recipeOf(item);
    const name = recipe && Object.keys(recipe.controls).find((n) => recipe.controls[n].kind === 'point');
    const at = name && valuesOf(item)[name];
    if (!at || at === 'face') return;
    change(item.id, { [name]: { x: clamp(at.x + STEPS[way][0]), y: clamp(at.y + STEPS[way][1]) } });
  }

  function pickWord(i) {
    const { doc } = state();
    const { run } = ui;
    // the second press ends the run when both words are of one point (it may hold several sentences)
    const second = run && run.from === run.to && run.from !== i && sceneOfWord(doc, pkg(), run.from) === sceneOfWord(doc, pkg(), i);
    const next = second ? { from: Math.min(run.from, i), to: Math.max(run.from, i) } : { from: i, to: i };
    const target = targetOf(doc, pkg(), next);
    set({ run: next, target: target.error ? null : target, say: target.error ?? '' });
  }

  function saveLook() {
    const item = itemOf(ui.id);
    if (!item) return;
    const taken = (name) => looks.some((l) => l.name === name);
    const typed = ui.lookName.trim();
    let name = typed || nameOf(item.effect);
    // a name the app gives is numbered; one he typed replaces an older look only on a second Save
    for (let n = 2; !typed && taken(name); n += 1) name = `${nameOf(item.effect)} ${n}`;
    if (typed && taken(typed) && ui.replace !== typed) { set({ replace: typed, say: fill(FX.lookTaken, { name }) }); draw(); return; }
    savedLooks.save({ name, effect: item.effect, params: valuesOf(item) })
      .then((list) => { looks = list; set({ naming: false, lookName: '', replace: null, say: FX.lookSaved }); draw(); })
      .catch((err) => { set({ say: err?.status === 422 ? err.message : FX.lookFailed }); draw(); });
  }

  const DOS = {
    close: () => close(),
    retry: () => live.retry(),
    section: () => { live.stopLoop(); $('#e-winbtn')?.click(); },
    another: () => { const target = targetOfItem(itemOf(ui.id)); open({ mode: 'choose', target, line: lineOf(target) }, false); },
    play: () => { if (live.looping() === ui.id) live.stopLoop(); else wantLoop = ui.id; },
    copy: () => { throttle.flush(); live.stopLoop(); set({ mode: 'copy', run: null, target: null, say: '' }); },
    back: () => { set({ mode: 'adjust', run: null, target: null, say: '' }); },
    getpage: () => getPage(),
    nopage: () => { pageForm.reset(); set({ mode: 'choose', asks: null, say: '' }); },
    copyhere: () => { const item = itemOf(ui.id); if (item && ui.target) add(item.effect, ui.target, item.params); },
    name: () => { set({ naming: true, lookName: '', replace: null }); wantFocus = '[data-fx-lookname]'; },
    nosave: () => set({ naming: false }),
    save: () => saveLook(),
    suggestretry: () => suggest.open(),
    remove: () => remove(ui.id),
  };

  /** True when the press was one of the effects'. */
  function click(ev, t) {
    const d = t.dataset;
    // every control of the effects carries a data-fx... name; the rest of the screen is edit.route.js's
    if (!Object.keys(d).some((name) => name.startsWith('fx'))) return false;
    const keyboard = ev.detail === 0;
    if ('fxline' in d) { openLine(Number(d.fxline), keyboard); return true; }
    if ('fxSuggest' in d) { if (canSuggest()) openSuggest(keyboard); return true; }
    if ('fxremove' in d) { // an effect of another recording, listed above Next
      throttle.flush();
      send(removeCommand(d.fxremove), () => win.setTimeout(() => ($('#e-doc [data-fxremove]') ?? $('#e-doc [data-w]'))?.focus({ preventScroll: true }), 0));
      return true;
    }
    const inPanel = Boolean(t.closest?.('#e-fx'));
    if ('fx' in d && !inPanel) { openEffect(d.fx, keyboard); return true; }
    if (!inPanel) return false;
    wantFocus = null; // he acts: a focus still on its way to a card is off
    if (t.getAttribute('aria-disabled') === 'true' && !('fxLib' in d)) return true;
    set({ say: '' }); // the last message is about the last press
    if ('fx' in d) openEffect(d.fx, keyboard);
    else if ('fxDo' in d) DOS[d.fxDo]?.();
    else if ('fxSlip' in d) { live.stopLoop(); suggest.press(d, live.engine()); }
    else if ('fxWord' in d) pickWord(Number(d.fxWord));
    else if ('fxLib' in d) {
      if (t.getAttribute('aria-disabled') === 'true') set({ say: t.closest('li')?.querySelector('.fxc-why')?.textContent ?? '' });
      else if ('fxAsks' in d) askPage(d.fxLib);
      else add(d.fxLib, ui.target);
    } else if ('fxPlace' in d) {
      const target = targetOf(state().doc, pkg(), { from: Number(d.fxPlace), to: Number(d.fxPlace) });
      add(t.closest('li').querySelector('[data-fx-lib]').dataset.fxLib, target.error ? null : target);
    } else if ('fxLook' in d) {
      const look = looks.find((l) => l.id === d.fxLook);
      if (look) add(look.effect, ui.target, look.params);
    } else if ('fxUnlook' in d) {
      savedLooks.remove(d.fxUnlook).then((list) => { looks = list; draw(); }).catch(() => { set({ say: FX.lookFailed }); draw(); });
    } else if ('fxSet' in d) press(d.fxSet, d.v);
    else if ('fxReset' in d) reset(d.fxReset);
    else if ('fxNudge' in d) nudge(d.fxNudge);
    else if ('fxMove' in d) move(ui.id, Number(d.fxMove));
    else return true;
    draw();
    return true;
  }

  /** True when the key was one of the effects'. */
  function key(ev) {
    if (ev.key === 'Escape') {
      if (!ui.mode) return false;
      ev.preventDefault();
      if (ui.naming) set({ naming: false }); else if (ui.mode === 'copy') DOS.back(); else if (ui.mode === 'page') DOS.nopage(); else { close(); return true; }
      draw();
      return true;
    }
    if (ev.target.closest?.('.fx-aim') && AIM_KEYS[ev.key]) { ev.preventDefault(); nudge(AIM_KEYS[ev.key]); return true; }
    if (ev.key === 'Enter' && ev.target.matches?.('[data-fx-lookname]')) { ev.preventDefault(); saveLook(); return true; }
    if (ev.key === 'Enter' && ev.target.matches?.('input[data-fx-page]')) { ev.preventDefault(); getPage(); return true; }
    const tag = ev.target.closest?.('[data-fx]');
    if (!tag || tag.closest('#e-fx') || ev.shiftKey || ev.ctrlKey || ev.metaKey) return false;
    if (ev.key === 'Delete' || ev.key === 'Backspace') remove(tag.dataset.fx);
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') move(tag.dataset.fx, ev.key === 'ArrowRight' ? 1 : -1);
    else if ((ev.key === 'Enter' || ev.key === ' ') && tag.tagName.toLowerCase() !== 'button') openEffect(tag.dataset.fx, true);
    else return false;
    ev.preventDefault();
    return true;
  }

  // ---- what only the panel listens for ----
  const on = (type, handler, extra) => root.addEventListener(type, handler, { signal, ...extra });
  on('input', (ev) => {
    const d = ev.target.dataset ?? {};
    if ('fxLookname' in d) { set({ lookName: ev.target.value }); return; }
    if (d.fxPage) { if (d.fxPage !== 'pick') pageForm.type(d.fxPage, ev.target.value); return; }
    const name = d.fxRange ?? d.fxText;
    const item = name && itemOf(ui.id);
    const control = recipeOf(item)?.controls[name];
    if (!control) return;
    const value = 'fxRange' in d ? Number(ev.target.value) : ev.target.value;
    const out = $(`#e-fx [data-fx-out="${name}"]`);
    const said = control.kind === 'text' ? lettersText(control, value) : control.kind === 'seconds' ? secondsText(value) : amountText(value);
    if (out) out.textContent = said;
    if ('fxRange' in d) ev.target.setAttribute('aria-valuetext', said); // it overrides the value for a screen reader
    change(item.id, { [name]: value });
  });
  on('change', (ev) => {
    if (ev.target.dataset?.fxPage === 'pick') { pageForm.type('pick', ev.target.value); drawPanel(); return; }
    const name = ev.target.dataset?.fxCheck;
    if (!name || !itemOf(ui.id)) return;
    change(ui.id, { [name]: ev.target.checked });
    throttle.flush();
    wantLoop = ui.id;
    draw();
  });
  on('pointerdown', (ev) => { if (ev.target.dataset?.fxRange) held = true; });
  const letGo = () => { if (!held) return; held = false; throttle.flush(); drawPanel(); };
  win.addEventListener?.('pointerup', letGo, { signal });
  win.addEventListener?.('pointercancel', letGo, { signal });
  on('toggle', (ev) => {
    if (ev.target.classList?.contains('fxp-fine')) set({ fine: ev.target.open === true });
    if (ev.target.classList?.contains('fxp-another')) set({ another: ev.target.open === true });
  }, { capture: true });

  // pointing at an effect (or focusing it) plays it on his words; nothing is saved
  const cardOf = (el) => el?.closest?.('#e-fx [data-fx-lib]') ?? null;
  const tryOn = (card) => {
    const id = card && card.getAttribute('aria-disabled') !== 'true' ? card.dataset.fxLib : null;
    if (id === hover) return;
    hover = id;
    if (ui.mode === 'choose') drawLive();
  };
  on('pointerover', (ev) => { if (ev.pointerType === 'mouse' && cardOf(ev.target)) tryOn(cardOf(ev.target)); });
  on('pointerout', (ev) => { const from = cardOf(ev.target); if (ev.pointerType === 'mouse' && from && !from.contains(ev.relatedTarget)) tryOn(null); });
  // in its own task: the focus the panel gives its first card must not draw on his words in the task that drew the cards
  on('focusin', (ev) => { const card = cardOf(ev.target); if (card) win.setTimeout(() => { if (!gone() && root.ownerDocument.activeElement === card) tryOn(card); }, 0); });
  on('focusout', (ev) => { if (cardOf(ev.target) && !cardOf(ev.relatedTarget)) tryOn(null); });
  signal.addEventListener('abort', () => throttle.flush(), { once: true });

  return Object.freeze({
    draw, click, key, openRange, openLine, notes, stands: () => stands,
    /** Another panel opens: this one goes away, and the focus stays where he pressed. */
    close: () => { if (ui.mode) close({ focus: false }); },
    flush: () => throttle.flush(),
    unsaved: () => throttle.pending() + (pageForm.busy() ? 1 : 0),
    /** He pressed Play, or sought: the player is his again. */
    playerPressed: () => { if (!live.looping()) return; suggest.stopSeeing(); live.stopLoop({ pause: false }); drawPanel(); },
  });
}
