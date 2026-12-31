// Captions and sound on the Edit screen: the wiring. Browser only. The two slips under the player, the one panel that stands beside his words (a sheet at the
// bottom of a phone), the "On screen" row of a sentence, and the caption over the player. Every change is an editor command in the page's own queue.
//   createCapSound({ root, api, id, state(), change(make, after), openSentence(k), player, onOpen(), above(), signal }) -> { start, draw, paint, dock, slips, written, typing, at, playing, click, key, close, flush, reordered, unsaved }
// player: the page's player { now(), play(), stop(), seek(t) }.
// saved(id): the caption of this sentence is saved.
// above(): his files that stand above him on the player, the row their captions end at and how long none stands there (over.route.js).
// change(make, after): make() works the command out in the queue's turn, on the newest draft (null = nothing to send); after() runs once it is saved.
import { CS } from '../../strings/en.capsound.js';
import { fmt } from '../../strings/en.js';
import { html } from '../../core/html.js';
import { focusKey, focusTarget } from './controls.model.js';
import { lostSheetView } from './selection.view.js';
import { captionRows, captionStyle, hideCommand, lineCommand, shiftCommand, shiftWords, sizeCommand, slipsOf } from './cap.model.js';
import { captionCues, onSeam } from './cap.cues.js';
import { insertSpans, takeTime, videoTime } from './clock.model.js';
import { captionsLine, captionsPanel, onScreenView } from './cap.view.js';
import { captionSpot } from './cap.sample.js';
import { LOOKS } from './capfx/index.js';
import { crowds } from './capfx/preview.js';
import { createCaptionStage, createMeasure } from './cap.stage.js';
import { createSound } from './sound.route.js';
import { createKeep } from './keep.route.js';
import { linesOf, renamed } from './line-names.model.js';
import { bringWhole } from './in-sight.js';

const ONE_COLUMN = '(max-width: 1100px)';
const FONT = '800 60px Caption';
const keyOf = (el) => (el?.dataset?.cs ? `[data-cs="${el.dataset.cs}"]` : focusKey(el));

/** The two paper slips under the player, each with what is set now. A press opens its panel. offer: the look he kept, first on a video with none of its own. */
export const slipsView = ({ open = null, captions = '', sound = '', offer = '' }) => html`<div class="cs-slips">${offer}${[['captions', CS.captions, captions], ['sound', CS.sound, sound]].map(([key, name, line]) => html`<button type="button" class="cs-slip" data-cs="open:${key}" aria-expanded="${open === key ? 'true' : 'false'}"><b>${name}</b><span>${line}</span></button>`)}</div>`;

export function createCapSound({ root, api, id, state, change, openSentence, player, onOpen = () => {}, above = () => ({ inserts: [] }), saved = () => {}, retell = () => {}, signal, win = globalThis, hearing }) {
  const $ = (sel) => root.querySelector(sel);
  const page = globalThis.document;
  let mode = null; // the open panel: 'captions', 'sound'
  let typed = {}; // { sentence id: what he typed and has not saved }
  let typedIn = {}; // { sentence id: the lines of his edit when he typed it }
  let backs = []; // the lines whose cleared caption is back, as the message says
  let shownThen = {}; // { sentence id: the caption it showed while he typed }
  let mine = []; // what he typed that is put away, while the message says it: [{ text, line, was }]
  let copied = ''; // what the copy button says since it was pressed
  let busy = new Set(); // presses that wait for their answer: the same press again does nothing
  let asked = {}; // { sentence id: { text } }: his words on their way to being saved, the newest press
  let panelFocus = null; // where the focus goes after the next drawing of the panel
  let drawing = false; // the words are being drawn again: the field that goes away is not a change of his
  let drawn = { slot: null, markup: '', mode: null };
  let more = false; // "More" in the Sound panel is open
  let still = true; // the player stands: the caption that comes next stands on it, to be read and pressed
  let known = { doc: null, editor: null }; // what the last draw worked out
  const measure = createMeasure(page);
  const stage = createCaptionStage({ slot: () => $('#e-cap'), say: () => $('#e-capsay'), measure });

  // ---- what the draft says ----
  const pkg = () => state().s.pkg;
  const settings = () => state().s.raw.settings;
  function now() {
    const { s, doc, clock } = state();
    const up = above();
    const seam = up.map(({ insert, bottom, hold }) => [insert.fromWord, insert.toWord, bottom, hold]).join();
    if (known.doc === doc && known.clock === clock && known.editor === s.raw.editor && known.seam === seam) return known;
    const look = captionStyle(s.pkg, settings());
    const heard = s.pkg?.language === 'en' && settings()?.production?.captions?.source === 'spoken';
    const rows = captionRows(doc, s.captionLines, { heard });
    const spot = captionSpot(s.pkg, settings(), s.raw.editor?.captionFace);
    const letters = { width: (text) => measure(text, look.size), room: spot.room };
    const spoken = captionCues(doc, rows, look, { clock, ...letters });
    const spans = up.flatMap(({ insert, bottom, hold = [0, 0] }) => insertSpans(doc, clock, insert).map(({ from, to }, i, all) => [from, to, bottom, [i ? 0 : hold[0], i < all.length - 1 ? 0 : hold[1]]]));
    const cues = spans.length ? onSeam(spoken, spans, { look, ...letters }) : spoken;
    const crowded = Object.keys(LOOKS).filter((style) => crowds(cues, { ...look, style }, spot, measure)); // the video has the plain look for these
    known = { doc, clock, editor: s.raw.editor, seam, look: { ...look, crowded }, rows, unused: s.captionLines?.unused ?? [], cues, inVideo: videoTime(clock), spot };
    return known;
  }
  const rowAt = (k) => now().rows.find((r) => r.k === k);
  const rowOf = (id) => now().rows.find((r) => r.id === id);
  const dockRow = () => rowAt(state().dock);

  /** Said to a screen reader, a moment later so that it is heard. */
  const tell = (text) => { win.setTimeout(() => { const line = $('#e-cssay'); if (line && !signal.aborted) line.textContent = text; }, 30); };

  // ---- the "On screen" row ----
  const dock = (k) => String(onScreenView(rowAt(k), { hand: now().look.hand, locked: state().s.draft.stale }));
  const slips = () => (now().look.hand ? {} : slipsOf(now().rows));
  /** The caption he wrote for sentence k himself; '' when it shows what he says. */
  const written = (k) => { const row = now().look.hand ? null : rowAt(k); return row && (row.check || row.mark !== undefined) ? row.text : ''; };

  /** Draws the words again (`draw`) and gives the field back what he was typing, with the caret. */
  function typing(draw) {
    const field = $('#e-cap-text');
    const caret = field && page.activeElement === field ? [field.selectionStart, field.selectionEnd] : null;
    drawing = true;
    try { draw(); } finally { drawing = false; }
    const next = $('#e-cap-text');
    if (next && next !== field) {
      const text = typed[next.dataset.capRow];
      if (text !== undefined) next.value = text;
      if (caret && field.dataset.capRow === next.dataset.capRow) { next.focus({ preventScroll: true }); next.setSelectionRange(...caret); }
    }
    paintSave();
  }

  /** "Save" stands there only while there is something to save. */
  function paintSave() {
    const [field, button] = [$('#e-cap-text'), $('#e-cap-save')];
    const row = field && rowOf(field.dataset.capRow);
    if (!button || !row) return;
    const off = !row.check && typed[row.id] === undefined;
    if (off) handOn(button);
    button.hidden = off;
  }
  /** A button that goes away hands the keyboard on to the field. Not after a tap or a click: the field would open the keyboard of a phone. */
  const handOn = (button) => { if (button && button === page.activeElement && button.matches?.(':focus-visible')) $('#e-cap-text')?.focus({ preventScroll: true }); };

  const help = (text) => { const p = $('#e-cap-help'); if (p) { p.textContent = text; p.classList.add('warn'); } tell(text); };

  function press(key, make, done) {
    if (busy.has(key)) return;
    busy = new Set([...busy, key]);
    return Promise.resolve(change(make, done)).finally(() => { busy = new Set([...busy].filter((x) => x !== key)); });
  }

  /** Saves what he typed in the field; with nothing new it only puts the typed text away. */
  function save(id) {
    const row = rowOf(id);
    const text = typed[id] ?? (row?.check ? row.text : undefined);
    if (!row || text === undefined || asked[id]?.text === text) return undefined;
    if (!text.trim()) return help(CS.empty);
    if (!asked[id] && !lineCommand(row, text)) { typed = without(typed, id); paintSave(); return undefined; }
    const mine = { text };
    asked = { ...asked, [id]: mine };
    const kept = () => { if (typed[id] === text) typed = without(typed, id); paintSave(); tell(CS.saved); saved(id); };
    return Promise.resolve(change(() => lineCommand(rowOf(id), text), kept)).finally(() => { if (asked[id] === mine) asked = without(asked, id); tidy(id); paintSave(); });
  }
  const without = (list, id) => Object.fromEntries(Object.entries(list).filter(([k]) => k !== id));
  /** What he typed is put away once it is what stands there. While a save is on its way it is kept: he may have changed his mind. */
  const tidy = (id) => { if (!asked[id] && typed[id] === rowOf(id)?.text) typed = without(typed, id); };

  /** What he typed and did not save yet is saved now (before Undo, Next, or leaving). */
  const flush = () => { for (const id of Object.keys(typed)) if (typed[id].trim()) save(id); };
  /** The sentences may have other names now: what he typed for one that has, or that is cut, is put away, or it would be saved for the sentence that has its name. Returns what to tell him, with his text ('' when there was none); why is said once, in the message that stands already. */
  function reordered() {
    const gone = Object.keys(typed).filter((id) => !rowOf(id) || renamed(typedIn[id], linesOf(state().s), [{ lineId: id }]));
    const texts = gone.map((id) => typed[id].trim());
    if (gone.length) backs = [...(state().lost ? backs : []), ...gone.filter((id) => !typed[id].trim()).map((id) => typedIn[id].find((l) => l.id === id))];
    const put = gone.filter((id) => typed[id].trim()).map((id) => ({ text: typed[id].trim(), line: typedIn[id].find((l) => l.id === id), was: shownThen[id] }));
    if (gone.length) [mine, copied] = [[...(state().lost ? mine : []), ...put], ''];
    gone.forEach((id) => { typed = without(typed, id); });
    const field = $('#e-cap-text');
    if (gone.includes(field?.dataset?.capRow)) field.value = rowOf(field.dataset.capRow)?.text ?? '';
    paintSave();
    return gone.length ? [...(state().lost ? [] : [CS.orderChanged]), ...texts.map((text) => (text ? fmt(CS.captionLost, { text }) : CS.captionBack))].join(' ') : '';
  }
  /** How many captions he typed and no save has taken: the page asks before it is left. */
  const unsaved = () => Object.entries(typed).filter(([id, text]) => asked[id]?.text !== text && lineCommand(rowOf(id), text)).length;

  const back = (row) => {
    typed = without(typed, row.id);
    return press(`back ${row.id}`, () => ({ type: 'caption.line', lineId: row.id, text: null }), () => { handOn($('#e-cap-back')); tell(CS.isBack); });
  };
  /** He hid the caption that was back: that is no longer said. */
  function hiddenAgain(id) {
    const line = linesOf(state().s).find((l) => l.id === id);
    const left = backs.filter((b) => b.takeId !== line?.takeId || b.start !== line.start);
    if (left.length === backs.length || !state().lost) return;
    backs = left;
    const text = state().lost.text.replace(` ${CS.captionBack}`, '');
    retell(text === CS.orderChanged ? null : text);
  }
  const hide = (row) => {
    if (typed[row.id]?.trim() === '') typed = without(typed, row.id); // emptied, then hidden: his words come back with Show caption
    return press(`hide ${row.id}`, () => hideCommand(row), () => { tell(row.hide ? CS.nowShown : CS.nowHidden); if (!row.hide) hiddenAgain(row.id); });
  };

  /** "Earlier" (-1) or "Later" (1) beside the caption of the sentence: each press is saved at once, from where it then stands. */
  const move = (row, step) => press(`move ${row.id}`, () => shiftCommand(rowOf(row.id), step), () => tell(fmt(CS.movedTo, { how: shiftWords(rowOf(row.id)?.shift) })));

  // ---- what he typed and could not be saved, in the sheet ----
  /** The caption a put-away text can go back to: its sentence stands as it was (same take, same seconds), with the caption it had when he typed. */
  function targetOf({ text, line, was }) {
    const there = linesOf(state().s).filter((l) => line?.takeId && l.takeId === line.takeId && l.start === line.start && l.end === line.end);
    const row = there.length === 1 ? rowOf(there[0].id) : null;
    return row && row.text === was && row.text !== text ? row : null;
  }
  /** Named at his press, as every change is: when the sentences are renamed before its turn the page sends nothing and says so (line-names.model.js). */
  function putAgain(lost) {
    const target = lost && targetOf(lost);
    if (!target) return undefined;
    return press(`again ${target.id}`, () => lineCommand(rowOf(target.id), lost.text), () => {
      mine = mine.filter((x) => x !== lost);
      tell(CS.saved);
      if (!state().lost) return;
      const text = state().lost.text.replace(` ${fmt(CS.captionLost, { text: lost.text })}`, '');
      retell(text === CS.orderChanged ? null : text);
    });
  }
  async function copyLost() {
    try { await win.navigator.clipboard.writeText(mine.map((x) => x.text).join('\n')); copied = CS.copied; } catch { copied = CS.copyFailed; } // no clipboard: the words stand in the message, to be selected
    tell(copied);
    draw();
  }
  const lostActs = () => ({
    copy: mine.length ? copied || CS.copyMine : null,
    back: mine.map((x, n) => (targetOf(x) ? { n, label: mine.length > 1 ? fmt(CS.putOneBack, { text: x.text }) : CS.putItBack } : null)).filter(Boolean),
  });

  // ---- the panel ----
  /** Two words of the sentence he is on, over a picture of that moment, for the prints. */
  function sample() {
    const { cues, spot } = now();
    const { s, clock, dock: k } = state();
    const cue = cues.find((c) => c.words.length > 1 && c.words[0].k === k) ?? cues.find((c) => c.words.length > 1);
    const at = cue && takeTime(clock)(cue.from);
    return { words: cue?.words.slice(0, 2) ?? [{ text: CS.captions }], spot, measure, his: s.raw?.editor?.hisPlace, still: cue ? (s.take.frame?.(at) ?? `/api/takes/${encodeURIComponent(s.take.id)}/frame?t=${Math.round(at * 10) / 10}`) : null };
  }
  const sound = createSound({ api, id, state, press, player, redraw: () => draw(), tell, signal, win, hearing });
  const keep = createKeep({ api, state, press, redraw: () => draw(), tell, name: () => $('#e-keep-name')?.value ?? '', focus: (sel) => { panelFocus = sel; }, signal });
  const NAMES = Object.freeze({ captions: CS.captions, sound: CS.sound });
  const BODY = Object.freeze({ captions: () => captionsPanel({ look: now().look, place: state().s.place, rows: now().rows, unused: now().unused, sample: sample(), keep: keep.view() }), sound: () => sound.panel({ more, keep: keep.view() }) });
  const panel = () => html`<section class="fxp cs-panel" aria-labelledby="e-cs-title"><div class="fxp-head"><h2 tabindex="-1" id="e-cs-title">${NAMES[mode]}</h2><button type="button" class="btn sm" data-cs="close">${CS.closePanel}</button></div>${state().lost ? html`<div class="cs-lost">${lostSheetView(state().lost, lostActs())}</div>` : ''}${BODY[mode]()}</section>`;

  function drawPanel() {
    const slot = $('#e-cs');
    if (!slot) return;
    $('.edit-page')?.classList?.toggle('csopen', Boolean(mode));
    more = slot.querySelector('.cs-more')?.open ?? more;
    const markup = mode ? String(panel()) : '';
    if (slot === drawn.slot && markup === drawn.markup) return;
    const active = slot.contains(page.activeElement) ? page.activeElement : null;
    const key = active && keyOf(active);
    const { lost } = state();
    const typing = active?.matches?.('input, textarea, select');
    const scrolled = drawn.mode === mode && (typing || !lost || lost === drawn.lost) ? slot.querySelector('.fxp')?.scrollTop ?? 0 : 0;
    const name = slot.querySelector('#e-keep-name');
    const typedName = name && [name.value, name.selectionStart];
    slot.innerHTML = markup;
    drawn = { slot, markup, mode, lost }; // a message that is new is at the top, in sight, unless he types here
    const box = slot.querySelector('.fxp');
    if (!box) return;
    const nameNow = slot.querySelector('#e-keep-name');
    if (nameNow && typedName) { nameNow.value = typedName[0]; nameNow.setSelectionRange(typedName[1], typedName[1]); }
    box.scrollTop = scrolled;
    const to = panelFocus && slot.querySelector(panelFocus);
    if (to || active) (to || (key && focusTarget(slot, key)) || slot.querySelector('h2'))?.focus({ preventScroll: true });
    panelFocus = null;
  }

  const bar = () => {
    const slot = $('#e-fold');
    if (!slot) return;
    const key = slot.contains(page.activeElement) ? keyOf(page.activeElement) : null;
    slot.innerHTML = String(slipsView({ open: mode, captions: captionsLine(now().look, state().s.place), sound: sound.line(), offer: keep.offer() }));
    if (key) slot.querySelector(key)?.focus({ preventScroll: true });
  };

  /** The caption on the player, as it stands now: also after his files over the words are shown in another way. */
  function paint() {
    if (signal.aborted || !state().doc) return;
    const { cues, inVideo, look, spot } = now();
    stage.show({ cues, inVideo, look, spot, near: still || mode === 'captions' });
  }

  /** Called after every redraw of the screen. */
  function draw() {
    if (signal.aborted || !state().doc) return;
    bar();
    paint();
    drawPanel();
    sound.drawn();
  }

  function open(next) {
    if (mode === next) return close();
    onOpen(); // one panel at a time
    if (mode) { sound.closed(); keep.closed(); }
    mode = next;
    if (mode === 'sound') sound.opened();
    draw();
    $('#e-cs-title')?.focus({ preventScroll: true });
    bringWhole($('#e-cs'), win);
  }
  function close({ focus = true } = {}) {
    if (!mode) return;
    const was = mode;
    sound.closed();
    keep.closed();
    mode = null;
    draw();
    if (focus) $(`[data-cs="open:${was}"]`)?.focus({ preventScroll: true });
  }

  // ---- presses and keys ----
  const DO = Object.freeze({
    ...sound.DO,
    ...keep.DO,
    open: (what) => open(what),
    close: () => close(),
    save: () => save($('#e-cap-text')?.dataset.capRow),
    back: () => { const row = dockRow(); return row && back(row); },
    hide: () => { const row = dockRow(); return row && hide(row); },
    earlier: () => { const row = dockRow(); return row && move(row, -1); },
    later: () => { const row = dockRow(); return row && move(row, 1); },
    size: (name) => press(`size ${name}`, () => sizeCommand(name, now().look, settings())),
    drop: (lineId) => press(`drop ${lineId}`, () => ({ type: 'caption.line', lineId, text: null })),
    voice: () => press('voice', () => (now().look.hand ? { type: 'captions.set', cues: null } : null)),
    copylost: () => copyLost(),
    again: (n) => putAgain(mine[Number(n)]),
  });
  function click(ev, t) {
    const d = t.dataset;
    if ('capline' in d) {
      player.stop();
      if (mode && win.matchMedia?.(ONE_COLUMN).matches) close({ focus: false }); // the sheet stands over his words there
      openSentence(Number(d.capline));
      ($('#e-cap-text') ?? $('#e-cap-hide'))?.focus({ preventScroll: true });
      return true;
    }
    if (!d.cs) return false;
    const [what, ...rest] = d.cs.split(':');
    DO[what]?.(rest.join(':'));
    return true;
  }
  function key(ev) {
    if (keep.key(ev)) return true;
    const field = ev.target?.closest?.('#e-cap-text');
    if (field && ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); save(field.dataset.capRow); return true; }
    if (ev.key !== 'Escape') return false;
    const id = field?.dataset.capRow;
    if (id && typed[id] !== undefined) { // first Escape: what he typed goes, the saved words stand there again
      ev.preventDefault();
      typed = without(typed, id);
      field.value = rowOf(id)?.text ?? '';
      paintSave();
      return true;
    }
    if (!mode) return false;
    ev.preventDefault();
    close();
    return true;
  }
  root.addEventListener('input', (ev) => {
    const id = ev.target?.dataset?.capRow;
    if (!id) return;
    typed = { ...typed, [id]: ev.target.value };
    typedIn = { ...typedIn, [id]: linesOf(state().s) };
    shownThen = { ...shownThen, [id]: rowOf(id)?.text };
    tidy(id);
    paintSave();
  }, { signal });
  // Leaving the field saves what he typed (`change` does not come for words a redraw put back into it); Undo takes it back. When he leaves it by
  // pressing something, the save waits for his click and goes just before it: an answer in the middle of a press draws the button again under his
  // finger, and the press is lost.
  let down = false;
  let left = null; // the sentence he left with a press that is not over yet
  const settle = () => { const id = left; left = null; if (typed[id] !== undefined) save(id); };
  root.addEventListener('focusout', (ev) => {
    const id = ev.target?.dataset?.capRow;
    if (typed[id] === undefined || drawing) return;
    if (down) left = id; else save(id);
  }, { signal });
  page.addEventListener('pointerdown', () => { down = true; }, { capture: true, signal });
  page.addEventListener('click', settle, { capture: true, signal });
  for (const end of ['pointerup', 'pointercancel']) page.addEventListener(end, () => { down = false; win.setTimeout(settle, 0); }, { capture: true, signal });

  page.fonts?.load?.(FONT).then(() => { if (!signal.aborted && state().doc) { known = {}; drawn = { ...drawn, markup: null }; draw(); } }).catch(() => {}); // without it: the same letters, a little bolder
  return Object.freeze({ draw, paint, dock, slips, written, typing, start: () => { sound.start(); keep.start(); }, at: (t) => { stage.at(t); sound.at(t); }, playing: (on) => { still = !on; stage.show({ near: still || mode === 'captions' }); sound.playing(on); }, click, key, close, flush, reordered, unsaved });
}
