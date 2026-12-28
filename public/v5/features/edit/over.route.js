// "Show over these words" on the Edit screen: the wiring. He chooses words, then one of his files; it stands over the words at
// once and the player shows it (over.stage.js). Which part plays and where it stands are changed in the panel. Every change is
// an editor command in the page's own queue, one Undo each. Browser only; the rules are over.model.js, the markup over.view.js.
import { drawParts } from '../../core/draw-parts.js';
import { OVER } from '../../strings/en.over.js';
import { createAdder } from '../files/add.route.js';
import { filesApi } from '../files/files.api.js';
import { ONLY_SEEN } from '../files/add.model.js';
import { videoTime } from './clock.model.js';
import { noteLine } from './insert-note.model.js';
import { createOverFiles } from './over.data.js';
import { fewerWords, isOver, marksOf, offCommand, partOf, pictureOf, putCommands, quoteOf, secondsOn, setCommand, startIn, wordsFor, wordsOfLine } from './over.model.js';
import { createOverStage } from './over.stage.js';
import { captionEnds, keyOf, shownOver, sizeOf } from './over.stage.model.js';
import { adjustView, chooseView, lostView, waitView, wordsView } from './over.view.js';
import { createOverWeb } from './over.web.js';
import { bringWhole } from './in-sight.js';

const ONE_COLUMN = '(max-width: 1100px)';
const CALM = '(prefers-reduced-motion: reduce)';
const REST_MS = 400; // after the last arrow key: then the part is saved, so ten presses are one Undo
const READY_MS = 2000; // the words play even when the file cannot be seen by then
const INSIDE = 0.02; // s: inside the first word, not at its edge
const STEPS = Object.freeze({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 });
/** Where the keyboard lands in each state of the panel. */
const FIRST = Object.freeze({ choose: '[data-ov-find]', adjust: '[data-ov-do="play"]', words: 'h2' });
// mode: 'words' (he chooses words in the text), 'choose' (one of his files for `words`), 'adjust' (the one that stands there).
// at: the first word of the insert this is about: to adjust, to move, or to give its words to another file.
const SIDEWAYS = 6; // px: a finger that goes this far to the side drags, it does not scroll
const CLOSED = Object.freeze({ mode: null, at: null, words: null, say: '', why: '' });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * state() -> { s, doc, clock, range (the words selected in the text, or null) }; send(command or list, after, refused(text)):
 * one step in the page's queue, where refused answers false when nobody would read the text here any more; asked(command) -> the same command in the takes' own numbers, or it throws why not;
 * player: { video(), now(), seek(t), stop() }; only: play.only.js; onOpen(): the other panels close; onMarks(): the words and
 * the timeline are drawn anew; onBlack(): the black button came to the panel or left it (black()); onShown(): the player shows his files in another way; unselect(): the selection in the text goes away; stand(word): the one that begins at this word is the one he is at.
 */
export function createOver({ root, api, id, state, send, asked, player, only, onOpen = () => {}, onMarks = () => {}, onBlack = () => {}, onShown = () => {}, unselect = () => {}, stand = () => {}, signal, win = globalThis, now = () => Date.now(), makeAdder = createAdder, makeStage = createOverStage }) {
  const $ = (sel) => root.querySelector(sel);
  const page = win.document;
  let ui = CLOSED;
  let local = {}; // { [first word]: { start?, place? } }: what he changes right now, until the draft has it
  let plan = null; // what the player shows of his files
  let sent = {}; // { [first word]: file }: what is on its way to the draft
  let visit = 0; // which opening of the panel this is: an answer to a change made in an earlier one is not told here
  let pressed = null; // the first of his two presses on words
  let putting = false; // a file is on its way onto the words
  let leaving = null; // the first word of the one he is taking off: nothing more is changed of it
  let soon = 0; // it plays once as soon as the file can be seen, at the latest then
  let going = false; // the player goes to the words when they are drawn next
  let held = null; // the strip of the clip under his finger: { strip, grab }
  let timer = null;
  let adder = null; // "Bring in a new one", while he chooses
  let troubles = new Map(); // clips the player cannot show: 'still' (this browser does not play it) or 'unread'
  let marked = '';
  let dark = false; // the panel had the black button at the last drawing
  let focus = null;
  let drawn = { slot: null, markup: '', mode: null };
  const set = (patch) => { ui = { ...ui, ...patch }; };
  const files = createOverFiles({
    ask: (query) => api('GET', `/api/content/${encodeURIComponent(id)}/editor/over?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== ''))}`),
    changed: () => draw(), signal, timers: win, now,
  });
  const stage = makeStage({
    box: () => $('#e-preview .phone'), video: player.video, signal, win,
    onRead: (assetId, read) => files.learn(assetId, read), onReady: () => playSoon(),
    onTrouble: (assetId, what) => { if ((troubles.get(assetId) ?? '') === what) return; troubles = new Map([...troubles, [assetId, what]]); draw(); },
  });

  const web = createOverWeb({ api, id, signal, changed: () => draw(), words: () => (ui.mode === 'choose' ? ui.words : null), arrived: (assetId) => arrived(assetId),
    late: () => { set({ say: OVER.webThere }); if (ui.mode === 'choose') files.again(); } });

  // ---- what it is about ----
  const standing = (at) => (at === null ? null : state().doc.inserts.find((x) => x.fromWord === at) ?? null);
  const mine = () => { const ins = standing(ui.at); return isOver(ins) ? ins : null; };
  const fileOf = (ins) => ({ ...ins.file, ...local[ins.fromWord] });
  const itemOf = (ins) => files.item(ins.file.assetId);
  const partNow = (ins) => {
    const item = itemOf(ins);
    return item?.moving ? partOf({ seconds: item.seconds, need: secondsOn(state().doc, state().clock, ins), start: fileOf(ins).start }) : null;
  };
  /** He chooses words in the text: a press on a word is a choice then, not a cut. */
  const waits = () => ui.mode === 'words' || (ui.mode === 'choose' && Boolean(files.list().taken));
  /** ... for the one that is there, which goes to them when he says so. */
  const moving = () => ui.mode === 'words' && Boolean(mine());
  /** He has pressed one word so far, and the last one is still to come. */
  const halfWay = () => { const { range } = state(); return pressed !== null && range?.from === pressed && range.to === pressed; };
  /** The panel has the black button now. */
  const black = () => ui.mode === 'adjust' || moving() || (ui.mode === 'choose' && web.form().open);
  /** The words the open list of files is for: they are marked in the text. */
  const chosen = () => (ui.mode === 'choose' && ui.words ? Array.from({ length: ui.words.toWord - ui.words.fromWord + 1 }, (_, k) => ui.words.fromWord + k) : []);

  // ---- the panel ----
  const head = (words) => ({ say: ui.say, ...(words ? { on: quoteOf(state().doc, words), seconds: secondsOn(state().doc, state().clock, words) } : {}) });

  function adjusting(ins) {
    const { s, doc, clock } = state();
    const file = fileOf(ins);
    const item = itemOf(ins);
    const note = noteLine((s.draft.insertNotes ?? []).find((n) => n.takeId === ins.takeId && n.fromWord === ins.fromWord), ins);
    const need = secondsOn(doc, clock, ins);
    if (!need) return lostView(head(ins), note, { move: true });
    if (!item) return files.lost(ins.file.assetId) ? lostView(head(ins), OVER.deleted) : waitView(head(ins), files.trouble());
    if (!item.url) return lostView(head(ins), item.why);
    const part = partNow(ins);
    const at = Math.round(doc.words[ins.fromWord].start * 10) / 10;
    return adjustView({ ...head(ins), note }, {
      item, part, need, place: file.place, places: files.places(),
      drawn: { him: s.take.frame?.(at) ?? `/api/takes/${encodeURIComponent(s.take.id)}/frame?t=${at}`, file: pictureOf(item, ins.file.start), size: sizeOf(item), lay: files.lay(), whole: item.ai },
      fewer: Boolean(part?.short) && fewerWords(doc, clock, ins, item.seconds - part.start) !== null,
      playing: only.key() === 'over', canPlay: only.can(), trouble: troubles.get(item.id) ?? '',
    });
  }

  function view() {
    if (ui.mode === 'adjust') return adjusting(mine());
    if (ui.mode === 'words') {
      const { doc, range } = state();
      const found = range ? wordsFor(doc, range, standing(ui.at)) : null;
      const words = halfWay() && found?.error ? null : found; // too few words are no news before the last one is pressed
      return wordsView(head(words?.error ? null : words), { move: moving(), why: words?.error ?? ui.why });
    }
    const { taken, ...list } = files.list();
    if (taken) return wordsView(head(ui.words), { why: taken });
    return chooseView({ ...head(ui.words), ...(putting ? { say: OVER.choosing } : {}) }, { ...list, busy: putting ? 'putting' : list.busy }, { current: mine()?.file.assetId ?? null, web: web.form() });
  }

  /** The last message is about his last press: a new press takes it away, unless he has not seen it yet (nothing is drawn under his finger). */
  const hush = () => { if (ui.say === drawn.say) set({ say: '' }); };
  /** Said to a screen reader, a moment later so that it is heard. */
  const tell = (text) => { win.setTimeout(() => { const line = $('#e-ovsay'); if (line && line.textContent !== text) line.textContent = text; }, 30); };

  function drawPanel() {
    const slot = $('#e-ov');
    if (!slot) return;
    $('.edit-page')?.classList?.toggle('ovopen', Boolean(ui.mode));
    const had = slot.contains(page.activeElement);
    const markup = ui.mode ? String(view()) : '';
    if (slot !== drawn.slot || markup !== drawn.markup) {
      if (slot === drawn.slot && ui.mode && ui.mode === drawn.mode) drawParts(slot, markup); else slot.innerHTML = markup;
      drawn = { slot, markup, mode: ui.mode, say: ui.say };
    }
    if (!ui.mode) return;
    // the control he pressed is gone: the keyboard stays in the panel
    const to = focus ?? (had && !slot.contains(page.activeElement) ? 'h2' : null);
    const control = to && slot.querySelector(to);
    if (control) { control.focus({ preventScroll: true }); focus = null; }
    tell(ui.say);
  }

  // ---- the player ----
  function show() {
    const { doc, clock } = state();
    const lay = files.lay();
    plan = lay && doc.inserts.some(isOver) ? { list: shownOver(doc, clock, files.known(), local, lay.measured), lay, outputAt: videoTime(clock), end: clock.end } : null;
    stage.show(plan);
    onShown();
  }
  /** The player goes to these words, unless it is inside them. */
  function standIn(ins) {
    const { words } = state().doc;
    const [from, to, t] = [words[ins.fromWord].start, words[ins.toWord].end, player.now()];
    if (t < from || t > to) player.seek((words.slice(ins.fromWord, ins.toWord + 1).find((w) => w.kept)?.start ?? from) + INSIDE);
  }
  /** He sees what he has just done: the words play once. Without movement when he asked his computer for that. */
  function playOnce() {
    if (win.matchMedia?.(CALM).matches) return;
    soon = now() + READY_MS;
    win.setTimeout(playSoon, READY_MS);
  }
  function playSoon() {
    const ins = mine();
    if (!soon || !ins || (now() < soon && !stage.ready(keyOf(ins)))) return;
    soon = 0;
    only.start('over', ins);
  }

  /** Called after every redraw of the screen: the panel and the player follow the draft (Undo, Redo, a new version). */
  function draw() {
    const { doc } = state();
    if (signal.aborted || !doc) return;
    if (ui.mode && (ui.takeId !== doc.takeId || (ui.at !== null && !standing(ui.at)) || (ui.mode === 'adjust' && !mine()))) ui = CLOSED; // undone, or words of another recording
    const used = [...new Set(doc.inserts.filter(isOver).map((x) => x.file.assetId))];
    if (used.length) files.need(used);
    show();
    if (going && mine()) { going = false; standIn(mine()); }
    adding(ui.mode === 'choose' && !waits());
    drawPanel();
    playSoon();
    const seen = JSON.stringify([marksOf(doc, files.known()), chosen()]);
    if (seen !== marked) { marked = seen; onMarks(); }
    if (black() !== dark) { dark = black(); onBlack(); }
  }

  // ---- opening and closing ----
  function open(next, keyboard) {
    onOpen(); // one panel at a time
    save();
    player.stop();
    soon = 0;
    visit += 1;
    pressed = null;
    drawn = { slot: null, markup: '', mode: null }; // a panel for other words is a new one, its search box too
    ui = { ...CLOSED, takeId: state().doc.takeId, ...next };
    focus = keyboard ? FIRST[ui.mode] : 'h2';
    if (ui.mode === 'choose') read(); else draw();
    const word = ui.at ?? ui.words?.fromWord ?? null;
    if (word !== null) reveal(word);
    bringWhole($('#e-ov'), win);
  }
  /** One column: the words he works on are brought between the player and the sheet. */
  function reveal(word) {
    const [at, over] = [$(`.tx [data-w="${word}"]`), $('#e-preview')];
    if (at && over && win.matchMedia?.(ONE_COLUMN).matches) win.scrollBy(0, at.getBoundingClientRect().top - over.getBoundingClientRect().bottom - 10);
  }
  /** His files for the words he chose. Words of two takes cannot hold one file: that is said instead. */
  function read() {
    try {
      const { takeId, fromWord, toWord } = asked(setCommand(state().doc, ui.words, { assetId: 'any', start: 0, place: 'full' }));
      return files.open({ takeId, fromWord, toWord });
    } catch (err) {
      set({ mode: 'words', words: null, why: err.message });
      draw();
      return null;
    }
  }
  function close({ back = true } = {}) {
    const word = ui.at ?? ui.words?.toWord ?? null;
    save();
    if (only.key() === 'over') player.stop();
    [ui, soon, held] = [CLOSED, 0, null];
    draw();
    if (back) ($(`#e-doc .tag[data-over="${word}"]`) ?? $(`#e-doc [data-w="${word}"]`) ?? $('#e-doc [data-w]'))?.focus({ preventScroll: true });
  }

  /** `words`: where he wants one, or what is in the way ({ error }); `at`: the insert there whose words these are. */
  const openFor = (words, keyboard, at = null) => open(words.error ? { mode: 'words', at, why: words.error } : { mode: 'choose', at, words }, keyboard);
  const DOORS = {
    /** A whole sentence, from its row of tools. */
    line: (k, keyboard) => openFor(wordsOfLine(state().doc, k), keyboard),
    /** A card from before that was never drawn: a file of his on its words. */
    card: (n, keyboard) => {
      const old = state().doc.inserts[n - 1];
      if (old) openFor(wordsFor(state().doc, { from: old.fromWord, to: old.toWord }, old), keyboard, old.fromWord);
    },
    insert: (n, keyboard) => {
      const ins = state().doc.inserts[n - 1];
      if (!isOver(ins)) return;
      open({ mode: 'adjust', at: ins.fromWord }, keyboard);
      standIn(ins);
    },
  };

  // ---- a new file ----
  function adding(on) {
    if (on === Boolean(adder) || adder?.busy()) return;
    if (!on) { adder.destroy(); adder = null; return; }
    adder = makeAdder({ page: $('.edit-page'), dialog: $('#e-ovadd'), calls: filesApi(api), say: tell, only: ONLY_SEEN, doc: page, win, added: (assetId) => (assetId && !signal.aborted && ui.mode === 'choose' ? arrived(assetId) : null) });
  }
  /** A new file of his, for the words he chose: it stands over them at once. */
  async function arrived(assetId) {
    const { words } = ui;
    await read();
    if (!signal.aborted && ui.words === words) choose(assetId); // he may have gone on to other words
  }

  // ---- changes: one step each ----
  /** For `send`: a refusal is told in the panel it came from, or not here at all (false). */
  const sayHere = (then = visit) => (text) => { if (!ui.mode || visit !== then) return false; set({ say: text }); return true; };
  const change = (command, after) => {
    if (putting) return;
    putting = true;
    Promise.resolve(send(command, after, sayHere())).finally(() => { putting = false; leaving = null; draw(); });
  };
  const settled = (at, say) => { set({ mode: 'adjust', at, words: null, say, why: '' }); focus = FIRST.adjust; going = true; stand(at); playOnce(); };

  function choose(assetId) {
    const { words } = ui;
    if (!words || !files.item(assetId)?.url) return;
    const before = standing(ui.at);
    const keeps = isOver(before) && files.places().some((p) => p.key === fileOf(before).place && !p.why);
    const file = { assetId, start: 0, place: keeps ? fileOf(before).place : 'full' };
    change(putCommands(state().doc, before, words, file), () => settled(words.fromWord, OVER.chosen));
  }
  /** "Put it here": the one that is there goes to the words he has selected. */
  function putHere() {
    const ins = mine();
    const { doc, range } = state();
    pressed = null; // one word is enough when he says so
    const words = range ? wordsFor(doc, range, ins) : null;
    if (!words || words.error) { draw(); return; }
    change(putCommands(doc, ins, words, fileOf(ins)), () => { unselect(); settled(words.fromWord, OVER.moved); });
  }
  function takeOff() {
    const ins = standing(ui.at);
    local = without(ins.fromWord);
    if (!putting) leaving = ins.fromWord;
    change(offCommand(ins), () => {
      close({ back: false });
      tell(OVER.tookOff);
      win.setTimeout(() => $(`#e-doc [data-w="${ins.fromWord}"]`)?.focus({ preventScroll: true }), 0); // after the words are drawn again
    });
  }
  function useFewer() {
    const { doc, clock } = state();
    const ins = mine();
    const toWord = fewerWords(doc, clock, ins, itemOf(ins).seconds - partNow(ins).start);
    change(setCommand(doc, { fromWord: ins.fromWord, toWord }, fileOf(ins)), () => settled(ins.fromWord, OVER.fewerDone));
  }

  // ---- the part and the place: seen at once, saved when he lets go ----
  const without = (at) => Object.fromEntries(Object.entries(local).filter(([key]) => key !== String(at)));
  function save() {
    win.clearTimeout(timer);
    timer = null;
    const ins = mine();
    const moved = ins && local[ins.fromWord];
    if (!moved) return;
    const [at, file] = [ins.fromWord, fileOf(ins)];
    if (same(file, sent[at] ?? ins.file)) { if (!sent[at]) local = without(at); return; } // the draft has it, or gets it now
    sent = { ...sent, [at]: file };
    Promise.resolve(send(setCommand(state().doc, ins, file), undefined, sayHere())).finally(() => {
      if (sent[at] === file) sent = { ...sent, [at]: undefined };
      const now = standing(at);
      if (!isOver(now) || same(fileOf(now), file)) local = without(at); // unless he has moved on
      draw();
    });
  }
  function keep(patch) {
    const ins = mine();
    if (ins.fromWord === leaving) return;
    local = { ...local, [ins.fromWord]: { ...local[ins.fromWord], ...patch } };
    standIn(ins);
    show();
    drawPanel();
  }
  const startAt = (t) => keep({ start: startIn(partNow(mine()), t) });
  const shareAt = (strip, x) => { const { left, width } = strip.getBoundingClientRect(); return (x - left) / width; };
  const drag = (ev) => startAt((shareAt(held.strip, ev.clientX) - held.grab) * itemOf(mine()).seconds);
  /** A finger may still begin to scroll the page: it moves the part only when it goes sideways. */
  function begin() {
    held = { ...held, moves: true };
    hush();
    soon = 0;
    player.stop();
  }
  function letGo(ev) {
    if (!held || ev.pointerId !== held.id) return;
    if (!held.moves && !held.inside) { begin(); drag(ev); } // a tap beside the frame
    held = null;
    const ins = mine();
    if (ins && fileOf(ins).start !== ins.file.start) playOnce();
    save();
  }
  /** The browser took the finger for a scroll: as it was before. */
  function takenAway(ev) {
    if (!held || ev.pointerId !== held.id) return;
    const { moves, start } = held;
    held = null;
    if (moves && mine()) keep({ start });
    save();
  }
  const on = (type, handler) => root.addEventListener(type, handler, { signal });
  on('pointerdown', (ev) => {
    const strip = ev.target.closest?.('[data-ov-strip]');
    const part = strip && ev.button === 0 && ev.isPrimary !== false ? partNow(mine()) : null; // one finger at a time
    if (!part) return;
    const { x, w } = part.frame;
    const share = shareAt(strip, ev.clientX);
    const inside = share >= x && share <= x + w;
    held = { id: ev.pointerId, strip, inside, grab: inside ? share - x : w / 2, start: part.start, x: ev.clientX, moves: false }; // beside the frame: the frame comes to his finger
    strip.setPointerCapture?.(ev.pointerId);
    strip.focus({ preventScroll: true });
    if (ev.pointerType === 'touch') return;
    begin();
    if (!inside) drag(ev);
  });
  on('pointermove', (ev) => {
    if (!held || ev.pointerId !== held.id) return;
    if (!held.moves) { if (Math.abs(ev.clientX - held.x) < SIDEWAYS) return; begin(); }
    drag(ev);
  });
  on('pointerup', letGo);
  on('pointercancel', takenAway);
  on('input', (ev) => {
    const d = ev.target.dataset ?? {};
    if ('ovFind' in d) files.find(ev.target.value);
    else if (d.ovWeb) web.type(d.ovWeb, ev.target.value);
  });
  // a small picture that cannot be read leaves its empty paper, not the browser's broken mark
  root.addEventListener('error', ({ target }) => { if (target?.closest?.('.ovp, .ov-print')) target.remove(); }, { signal, capture: true });
  signal.addEventListener('abort', () => { save(); adder?.destroy(); }, { once: true });

  // ---- presses and keys ----
  const DOS = {
    close: () => close(),
    bring: () => adder?.choose(),
    web: () => { web.toggle(); if (web.form().open) focus = '#ov-weblink'; },
    getpage: () => { web.get(); },
    again: () => (ui.mode === 'adjust' ? files.retry() : files.again()),
    older: () => files.older(),
    back: () => { set({ mode: 'adjust', words: null }); focus = FIRST.adjust; },
    play: () => { soon = 0; if (only.key() === 'over') { player.stop(); return; } save(); only.start('over', mine()); },
    earlier: () => { startAt(partNow(mine()).latest); playOnce(); save(); },
    fewer: () => useFewer(),
    other: () => { save(); const { fromWord, toWord } = standing(ui.at); set({ mode: 'choose', words: { fromWord, toWord } }); focus = 'h2'; read(); },
    move: () => { save(); player.stop(); unselect(); set({ mode: 'words', why: '' }); focus = 'h2'; },
    stay: () => { unselect(); set({ mode: 'adjust' }); focus = FIRST.adjust; },
    here: () => putHere(),
    off: () => takeOff(),
  };

  /** True when the press was one of these. */
  function click(ev, t) {
    const d = t.dataset;
    if ('ovOpen' in d) { const [door, n] = d.ovOpen.split(' '); DOORS[door]?.(Number(n), ev.detail === 0); return true; }
    if (!('ovDo' in d || 'ovFile' in d || 'ovPlace' in d)) return false;
    if (t.getAttribute('aria-disabled') === 'true') return true;
    hush();
    focus = null;
    if ('ovFile' in d) choose(d.ovFile);
    else if ('ovPlace' in d) { keep({ place: d.ovPlace }); save(); } else DOS[d.ovDo]?.();
    draw();
    return true;
  }

  /** True when the key was one of these. */
  function key(ev) {
    if (!ui.mode) return false;
    if ($('#e-ovadd')?.open) return true; // the form of a new file has the keys
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (moving()) { DOS.stay(); draw(); } else close();
      return true;
    }
    if (ev.key === 'Enter' && ev.target.dataset?.ovWeb) { ev.preventDefault(); DOS.getpage(); draw(); return true; }
    if (!ev.target.closest?.('[data-ov-strip]') || ev.ctrlKey || ev.metaKey) return false;
    const part = partNow(mine());
    const to = { Home: 0, End: part?.latest }[ev.key] ?? (STEPS[ev.key] ? part?.start + STEPS[ev.key] * (ev.shiftKey ? 1 : 0.1) : null);
    if (!part || to === null) return false;
    ev.preventDefault();
    hush();
    startAt(to);
    win.clearTimeout(timer);
    timer = win.setTimeout(save, REST_MS);
    return true;
  }

  return Object.freeze({
    draw, click, key, waits, moving, chosen,
    /** The words he has selected in the text; on the way to other words: the one that is there goes to them. */
    openRange(range, keyboard) {
      if (moving()) { putHere(); return; }
      const at = waits() ? ui.at : null;
      openFor(wordsFor(state().doc, range, standing(at)), keyboard, at);
    },
    openInsert: DOORS.insert,
    /** The words of the one the panel is about, for "Preview this section"; else null. */
    words: () => (ui.mode === 'adjust' ? mine() : null),
    /** A press on a word while he chooses words: { from, to }, else null (the press is the text's own). The second press ends the choice; the same word twice is that word. */
    picking(i) {
      if (!waits()) return null;
      const one = halfWay() ? pressed : null;
      pressed = one === null ? i : null;
      return { from: Math.min(one ?? i, i), to: Math.max(one ?? i, i) };
    },
    /** Other words are selected: for a new one his files come at once; to move one he still says "Put it here". */
    ranged() {
      const { doc, range } = state();
      if (!waits()) return;
      if (halfWay()) { if (!mine()) set({ mode: 'words', words: null, why: '' }); draw(); return; }
      const words = range && !moving() ? wordsFor(doc, range, standing(ui.at)) : null;
      if (words?.error) set({ mode: 'words', words: null }); // the reason follows what he selects
      if (!words || words.error) { draw(); return; }
      set({ mode: 'choose', words, why: '', say: '' });
      unselect();
      read();
    },
    /** What the text and the timeline show of his files. */
    marks: () => marksOf(state().doc, files.known()),
    /** With every frame of the player, and when it starts or stops. */
    at: () => stage.paint(),
    playing() { stage.paint(); if (ui.mode === 'adjust') drawPanel(); },
    /** The ones that stand above him on the player, whose captions go between the two: [{ insert, bottom: the row a caption ends at, hold }]. */
    above() {
      const up = captionEnds(plan);
      return up.size ? state().doc.inserts.filter((ins) => isOver(ins) && up.has(keyOf(ins))).map((insert) => ({ insert, ...up.get(keyOf(insert)) })) : [];
    },
    /** What the app knows of his head has changed: where a file can stand is asked again. */
    faceKnown: () => { if (files.lay()) files.again(); },
    /** Another panel opens: this one goes away, and the focus stays where he pressed. */
    close: () => { if (ui.mode) close({ back: false }); },
    flush: save,
    unsaved: () => (timer === null ? 0 : 1) + (adder?.busy() ? 1 : 0) + (web.coming() ? 1 : 0),
    /** While something of his plays or is asked here, the black button of the screen is quiet. */
    black,
  });
}
