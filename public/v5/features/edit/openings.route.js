// "Try another opening" on the Edit screen: the wiring. The server says how his video could start (GET .../editor/openings); he hears the first seconds of each in the
// page's own player, with the real cuts, or presses a sentence of his own; "Use this opening" is one change with one Undo. Until then nothing is saved. Browser only.
import { fmt } from '../../strings/en.js';
import { OPENINGS as O } from '../../strings/en.openings.js';
import { WRITE } from '../../strings/en.write.js';
import { lineTime } from './clock.model.js';
import { bringUnder, bringWhole } from './in-sight.js';
import { blackOf, captionStays, chosenOf, firstSeconds, partsBetween, placeLeft, stripsOf, withAnswer } from './openings.model.js';
import { nowLine, openingsView, wayIn } from './openings.view.js';
import { planClock } from './plan.model.js';

const KEY = 'opening:'; // the names of what is heard, in play.only.js
const CLOSED = Object.freeze({ phase: null, answer: null, rev: null, busy: false, failed: '', note: '', last: null, own: null, refused: null, getting: '', saving: '', done: '', skip: false });

/**
 * state() -> { s, doc, clock }; ask(rev, { line, plan, skip }): the server's answer, line: a sentence he would like first, plan: the opening (its key) that is to be heard, skip: without the greeting; run, send: the page's queue (edit.route.js); why(err): an error in words; only: play.only.js;
 * player: { now(), seek(t), stop() }; onOpen(): the panels beside the words close; onMarks(): the words are drawn anew; onChange(): the slip opened or closed;
 * onHeard(): another cut is heard now, or his video again.
 */
export function createOpenings({ root, state, ask, run, send, why, only, player, onOpen, onMarks, onChange, onHeard, signal, win = globalThis }) {
  const $ = (sel) => root.querySelector(sel);
  const page = globalThis.document;
  let ui = CLOSED;
  let trial = null; // the clock of the opening he hears
  let back = null; // where his video stood before
  let turn = null; // the question about the openings that is on its way
  let making = null; // the question for one plan that is on its way ({ key }): he can hear an opening while his sentence is looked at
  let starts = null; // the second at which what he hears starts: when it ends there by itself, the browser did not let it play
  let shut = null; // the edit (its rev) that can have no other opening: his first edit is not made
  let drawn = { slot: null, markup: '' };

  const rev = () => state().s.draft.rev;
  const playing = () => { const key = only.key(); return typeof key === 'string' && key.startsWith(KEY) ? key.slice(KEY.length) : ''; };
  const found = (key) => ui.answer?.openings.find((o) => o.key === key);
  const opening = (key) => chosenOf(found(key), ui.skip); // as he would take it
  /** The strips; the one of a sentence he chose before goes as soon as he chooses another. */
  const strips = () => (ui.answer ? stripsOf(ui.answer, ui.skip).filter((x) => x.key !== 'own' || opening('own').lineId === ui.own?.lineId) : []);
  const textOf = (line) => line.words.map((i) => state().doc.words[i].text).join(' ');
  /** The sentence he chose, while it stands in his video as it did. */
  const chosen = () => (ui.own ? state().doc.lines.find((l) => l.id === ui.own.lineId && l.kind === 'kept' && textOf(l) === ui.own.text) : undefined);
  const shown = () => { const list = strips(); return { ...ui, strips: list, trying: ui.busy && ui.own && !list.some((x) => x.key === 'own') ? { words: ui.own.text } : ui.refused, playing: playing(), none: ui.answer && !list.some((x) => x.use) ? ui.answer.refused?.message ?? O.none : '' }; };
  const tell = (text) => { win.setTimeout(() => { const line = $('#e-opsay'); if (line && !signal.aborted) line.textContent = text; }, 30); };
  const focus = (what) => $(`#e-opening [data-opening="${what}"]`)?.focus({ preventScroll: true });

  function draw() {
    const slot = $('#e-opening');
    if (!slot || !state().doc) return;
    if (ui.phase && (state().s.draft.stale || !only.can() || (ui.phase === 'done' && ui.rev !== rev()))) leave();
    if (['open', 'pick'].includes(ui.phase) && ui.rev !== rev() && !ui.busy && !ui.saving) look();
    const markup = ui.phase ? String(openingsView({ ...shown(), black: blackOf(strips(), ui.last), lang: state().s.lang })) : '';
    if (slot === drawn.slot && markup === drawn.markup) return;
    const had = slot.contains?.(page.activeElement) ? page.activeElement.dataset?.opening ?? '' : null;
    slot.innerHTML = markup;
    drawn = { slot, markup };
    if (had !== null && ui.phase) (slot.querySelector(`[data-opening="${had}"]`) ?? slot.querySelector('h2, button'))?.focus({ preventScroll: true });
  }
  const set = (patch) => { ui = { ...ui, ...patch }; draw(); };
  /** The slip opens, he chooses a sentence, or it closes: his words and the head follow. */
  function enter(next) {
    set(next);
    $('.edit-page')?.classList?.toggle('oppick', ui.phase === 'pick');
    onMarks();
    onChange();
  }
  const quiet = () => { starts = null; if (playing()) { player.stop(); only.release(); } };
  function leave() { quiet(); turn = making = null; ui = CLOSED; $('.edit-page')?.classList?.toggle('oppick', false); }

  /** The openings of the draft as it stands, once his changes before this are saved. */
  async function look({ moved = false } = {}) {
    quiet();
    const mine = {};
    turn = mine;
    making = null;
    ui = { ...ui, busy: true, refused: null, failed: '', getting: '' };
    const line = chosen();
    let [got, err, asked] = [null, null, null];
    await run(async () => {
      asked = rev();
      try { got = await ask(asked, { line: line?.id }); } catch (e) { err = e; if (e?.status === 409) throw e; } // the page reads the edit again then
    }, { readOnly: true });
    if (turn !== mine || signal.aborted) return;
    if (err?.status === 409 && rev() !== asked) { await look({ moved: true }); return; }
    if (got?.refused?.code === 'firstEdit') {
      shut = asked;
      enter({ ...CLOSED, phase: 'done', done: got.refused.message, rev: asked });
      tell(ui.done);
      $('#e-op-done')?.focus({ preventScroll: true });
      return;
    }
    const own = got?.openings.some((o) => o.key === 'own') ? ui.own : null;
    const refused = line && !own && got ? { words: ui.own.text, why: got.refused?.message ?? '' } : null;
    const note = moved ? O.moved : ui.note === O.trying ? '' : ui.note;
    const same = asked === ui.rev; // an edit that changed: he chooses and hears again
    if (!same) quiet();
    set({ busy: false, rev: asked, answer: err ? null : got, own, refused, note, skip: ui.skip && same, last: same ? ui.last : null, failed: err ? fmt(O.failed, { why: why(err) }) : '' });
    onMarks();
    onChange();
    tell(ui.failed || refused?.why || ui.note || strips().filter((x) => x.use).map((x) => `${x.name}: ${x.words}`).join(' ') || nowLine(shown()));
  }

  function open() {
    onOpen();
    ui = { ...CLOSED, phase: 'open' };
    look();
    enter({});
    bringUnder($('#e-opening'), win);
    $('#e-op-h')?.focus({ preventScroll: true });
    bringWhole($('#e-opening'), win);
  }
  function close() { leave(); enter({}); ($('#e-op-open') ?? $('#e-part button'))?.focus({ preventScroll: true }); }

  /** The plan of one opening, when the answer came without it: it is made for the one he wants to hear. */
  async function getPlan(key) {
    const mine = { key };
    making = mine;
    const skip = Boolean(opening(key).command?.skipGreeting);
    set({ getting: key, note: '' });
    tell(O.getting);
    let [got, err] = [null, null];
    await run(async () => {
      try { got = await ask(ui.rev, key === 'own' ? { line: ui.own.lineId } : { plan: key, skip }); } catch (e) { err = e; if (e?.status === 409) throw e; }
    }, { readOnly: true });
    if (making !== mine || signal.aborted) return;
    const sent = got?.openings.find((o) => o.key === key);
    const full = sent && withAnswer(found(key), sent);
    if (full) ui = { ...ui, answer: { ...ui.answer, openings: ui.answer.openings.map((o) => (o.key === key ? full : o)) } };
    if (skip ? full?.greeting?.plan : full?.plan) { ui = { ...ui, getting: '' }; hear(key); return; }
    set({ getting: '', note: fmt(O.notHeard, { why: err ? why(err) : got?.refused?.message ?? sent?.greeting?.why ?? '' }) });
    tell(ui.note);
  }

  /** name: the opening ('result'), or the place its sentence leaves ('result:left'). */
  function hear(name) {
    if (playing() === name) { quiet(); return; }
    if (ui.getting === name) return;
    const [key, place] = name.split(':');
    const { s, doc } = state();
    const { plan, left, until } = opening(key);
    if (!plan) { quiet(); getPlan(key); return; }
    const clock = Object.freeze({ ...planClock(plan, doc, s.take.roll ?? null), trial: true });
    const at = place ? placeLeft(clock, left) : firstSeconds(clock, until);
    quiet(); // one at a time: his video stands where it was before the next one starts
    back = player.now();
    trial = clock;
    making = null;
    ui = { ...ui, last: key, note: '', getting: '' };
    const parts = partsBetween(clock.pieces, at.from, at.to);
    starts = parts[0]?.from ?? null;
    only.startParts(KEY + name, parts);
    tell(nowLine(shown()));
  }

  function pick(k) {
    const { doc, clock } = state();
    const said = doc.lines.filter((l) => l.kind === 'kept' && lineTime(doc, clock, l) !== null);
    const line = said.find((l) => l.k === k);
    const first = said.toSorted((a, b) => lineTime(doc, clock, a) - lineTime(doc, clock, b))[0];
    if (!line || line === first) { set({ note: line ? O.first : O.out }); tell(ui.note); return; }
    ui = { ...ui, phase: 'open', own: { lineId: line.id, text: textOf(line) }, last: null, note: O.trying };
    look().then(() => { if (ui.phase === 'open' && !playing() && !ui.getting) focus(ui.own ? 'hear:own' : 'pick'); });
    enter({});
    bringUnder($('#e-opening'), win);
  }

  function use(key) {
    quiet();
    const refused = (text) => {
      if (signal.aborted || !ui.phase) return false;
      set({ saving: '', note: text === WRITE.unknown ? text : fmt(O.notUsed, { why: text }) });
      tell(ui.note);
      return true;
    };
    turn = making = null;
    const { command } = opening(key);
    const said = command.skipGreeting ? O.usedSkip : O.used;
    const done = captionStays(state().s) ? `${said} ${O.caption}` : said;
    set({ saving: key, busy: false, note: '', getting: '' });
    const sent = send(command, () => { ui = { ...CLOSED, phase: 'done', done, rev: rev() }; }, refused, { rev: ui.rev, other: O.changedSince });
    if (!sent) { set({ saving: '' }); return; }
    sent.then(() => { if (signal.aborted || ui.phase !== 'done') return; enter({}); tell(done); $('#e-op-open')?.focus({ preventScroll: true }); });
  }

  const DO = Object.freeze({
    open: () => (ui.phase && ui.phase !== 'done' ? close() : open()),
    close, hear, use,
    /** "Skip the greeting too": what plays, or is on its way, is of the other video. */
    skip: (key) => {
      if (!found(key)?.greeting?.command) return;
      if (playing().split(':')[0] === key) quiet();
      if (making?.key === key) making = null;
      set({ skip: !ui.skip, last: null, note: '', getting: ui.getting === key ? '' : ui.getting });
    },
    left: (key) => hear(`${key}:left`),
    pick: () => { quiet(); enter({ phase: 'pick', note: '' }); tell(O.pick); focus('cancel'); },
    cancel: () => { enter({ phase: 'open', note: '' }); focus('pick'); },
    again: () => { look(); draw(); $('#e-op-h')?.focus({ preventScroll: true }); },
  });

  return Object.freeze({
    draw,
    /** The button beside "Play a part". */
    wayIn: () => (state().s.draft.stale || shut === rev() ? '' : wayIn(['open', 'pick'].includes(ui.phase))),
    close: () => { if (ui.phase) { leave(); enter({}); } },
    /** What is heard is another cut of his recording: its clock; null: it is his video. */
    clock: () => (playing() ? trial : null),
    on: () => Boolean(playing()),
    /** The next step is on the slip: not when there is nothing to choose. */
    black: () => ui.phase === 'pick' || (ui.phase === 'open' && ui.answer?.openings.length !== 0),
    /** Something plays or stops (play.only.js). After an opening his video is there again, where it stood. */
    playing() {
      if (!trial) return;
      const t = back;
      const silent = !playing() && starts !== null && Math.abs(player.now() - starts) < 0.05;
      if (!playing()) [trial, back] = [null, null];
      onHeard();
      if (!trial) { starts = null; player.seek(t); }
      if (silent) { ui = { ...ui, note: O.ready, last: null }; tell(O.ready); }
      draw();
    },
    /** A press on the slip or its way in, or on a sentence while he chooses one: true when it was used. */
    click(d) {
      if (d.opening) { const [what, key] = d.opening.split(':'); if (!ui.saving || what === 'close') DO[what]?.(key); return true; }
      if (ui.phase !== 'pick' || !('w' in d || 'goline' in d)) return false;
      pick('w' in d ? state().doc.words[Number(d.w)]?.line : Number(d.goline));
      return true;
    },
    key(ev) {
      if (!ui.phase || ev.key !== 'Escape') return false;
      ev.preventDefault();
      if (ui.phase === 'pick') DO.cancel(); else close();
      return true;
    },
    /** The sentence he chose stands marked in his words. */
    marked: () => (ui.phase === 'open' ? chosen()?.words ?? [] : []),
  });
}
