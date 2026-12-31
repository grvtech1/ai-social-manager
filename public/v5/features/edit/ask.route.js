// "Ask for changes" on the Edit screen: the wiring. He writes what should be different; the server asks the free AI (a job), and the answer comes back as a
// list. He hears each place, ticks what he wants, and "Do these" puts it into his draft as one step of the page's own queue (one Undo). Browser only; the
// rules are ask.model.js, the markup ask.view.js, the waiting ask.watch.js.
import { drawParts } from '../../core/draw-parts.js';
import { makeReturn, withReturn } from '../../core/return-target.js';
import { lostReply } from '../../core/write-guard.js';
import { ASK as A } from '../../strings/en.ask.js';
import { SUGGEST_LIMITS, checkRequest } from '../../../js/editor-suggest-model.js';
import { loadKeys, readSettings, saveSwitch } from '../settings/ai.api.js';
import { keySetOf, switchPatch, switchState } from '../settings/ai.model.js';
import { askItems, errorText, failedText, firstTicks, hinder, leftOver, misfitsOf, offerOf, phaseOf, replyOf, wishesFor } from './ask.model.js';
import { askLine, askPanel } from './ask.view.js';
import { createWatch } from './ask.watch.js';
import { bringInSight, bringWhole } from './in-sight.js';

const MOST_TRIES = 20; // the server's "try again" count
const BESIDE = 1; // s heard before and after a place
const OPEN = Object.freeze({ list: 'h2', form: '#e-ask-text' });

/**
 * state() -> { s, doc, clock }; run(task, opts): the page's queue; blocked(): the draft is of an older version; apply(draft); readAgain(): the draft is read from the server; only: play.only.js; laptop: this page may change a setting (the phone may not); touched(): the
 * words of the last change; undo(); quiet(): another question has the black button; onOpen(): the other panels close; onMarks(): the words are drawn anew;
 * onHead(): the head is drawn anew (which button is black).
 */
export function createAsk({ root, api, id, signal, state, run, blocked, apply, readAgain, only, laptop = true, stopPlay = () => {}, touched = () => null, undo = () => {}, quiet = () => false, onOpen = () => {}, onMarks = () => {}, onHead = () => {}, win = globalThis, now = Date.now }) {
  const $ = (sel) => root.querySelector(sel);
  const base = `/api/content/${encodeURIComponent(id)}/editor`;
  let shown = false;
  let on = null; // the switch, as the settings and then the server say; null: not looked at yet
  let keys; // while it is off: the names of his saved keys, which say who would read his words; null: they could not be read
  let view = null; // the server's last answer
  let gone = ''; // the list the server would not take any more, though it may still call it ready (his words were heard anew)
  let text = ''; // his wish, as it stands in the box
  let seen = ''; // the answer he looked at last, with where it stood
  let last = { wish: '', tries: 0 }; // the wish asked last on this page
  let busy = false;
  let late = false;
  let say = null;
  let done = null; // { n, rev }: what "Do these" put in, until the edit moves on
  let picked = { id: null, ticks: new Set(), misfits: new Map() };
  let marked = [];
  let drawn = { slot: null, markup: '', line: null, lineText: '' };

  const rev = () => state().s.draft.rev;
  const phase = () => { const is = phaseOf(view, rev()); return is === 'ready' && view.id === gone ? 'stale' : is; };
  const facts = () => { const { s, doc, clock } = state(); return { doc, clock, roll: s.take.roll, pkg: s.plan, settings: s.raw.settings, speed: s.speed }; };
  const items = () => (phase() === 'ready' ? askItems(view, facts()).map((it) => (only.can() ? it : { ...it, play: null })) : []);
  const answerNow = () => `${view?.id} ${phase()}`;
  const stops = () => hinder({ enabled: on, reader: view?.reader, canWrite: view?.canWrite });
  const offer = () => (on === false ? offerOf({ settings: state().s.raw.settings, keys, laptop }) : null);
  const tell = (words) => { win.setTimeout(() => { const line = $('#e-asksay'); if (line && !signal?.aborted) line.textContent = words; }, 30); };
  const report = (words, bad = false) => { say = { text: words, bad }; tell(words); };
  const playing = () => { const key = only.key(); return typeof key === 'string' && key.startsWith('ask:') ? Number(key.slice(4)) : null; };
  const watch = createWatch({ read: () => read(), late: () => { late = true; draw(); }, signal, win, now });

  // ---- the server ----
  /** The answer as it is now. The first read, each look while the AI works, and after a press that was refused. inTurn: it is asked from inside the queue. */
  async function read({ inTurn = false } = {}) {
    try {
      const answer = await api('GET', `${base}/proposal`);
      // Made for a newer edit than this page shows (he changed it in another window): the edit is read again, after what waits to be saved.
      const behind = () => !signal?.aborted && answer.state === 'ready' && answer.proposal?.draftRev !== rev();
      if (behind()) await (inTurn ? readAgain() : run(async () => { if (behind()) await readAgain(); }, { readOnly: true }));
      if (signal?.aborted) return;
      const was = view && phase();
      view = answer;
      on = true;
      if (phase() === 'asking') watch.next(); else { watch.stop(); late = false; if (was === 'asking') came(); }
    } catch (err) {
      if (signal?.aborted) return;
      if (err?.code === 'suggest_not_enabled') { watch.stop(); off(); } else if (view && phase() === 'asking') watch.next(); // one look got lost: the next one comes
      else if (shown) report(errorText(err), true);
    }
    draw();
  }
  /** The answer has just come: said once, and his list is ticked anew. */
  function came() {
    const is = phase();
    fillBox();
    if (is === 'failed') report(A.failed.replace('{why}', () => failedText(view.error)), true);
    else { say = null; const n = items().length; tell(is === 'ready' ? (n ? (n === 1 ? A.lineReadyOne : A.lineReadyMany.replace('{n}', String(n))) : A.empty) : is === 'stale' ? A.stale : ''); }
  }

  /** While the switch is off: his keys say which AI would read his words, so their names are read, as Settings does. */
  async function look() {
    if (keys !== undefined || !laptop) return;
    const list = await loadKeys(api);
    keys = list === null ? null : keySetOf(list);
    draw();
  }
  /** It was switched off somewhere else meanwhile. */
  function off() { on = false; if (shown) look(); }
  /** The switch, saved as Settings saves it: one small change, and then the app is asked what is true now. */
  async function turnOn() {
    if (busy) return;
    busy = true; say = null; draw();
    let why = A.notKept;
    try { await saveSwitch(api, switchPatch('suggest', true)); } catch (err) { why = errorText(err); }
    const now = await readSettings(api).catch(() => null);
    if (signal?.aborted) return;
    busy = false;
    on = switchState('suggest', now?.settings).on;
    if (on) { report(A.isOn); await read(); if (shown) bringWhole($('#e-ask'), win); toPanel(); } else { report(A.notOn.replace('{why}', () => (now ? why : A.noAnswer)), true); draw(); }
  }

  const wishNow = () => $('#e-ask-text')?.value ?? text;
  /** His wish goes to the server in the queue's turn, so that the AI reads the words as his last press left them. */
  function send() {
    text = wishNow();
    const asked = checkRequest(text);
    if (!asked.ok) { report(A.short, true); draw(); $('#e-ask-text')?.focus?.({ preventScroll: true }); return undefined; }
    if (busy || blocked()) return undefined;
    last = { wish: asked.text, tries: last.wish === asked.text ? Math.min(MOST_TRIES, last.tries + 1) : 1 };
    busy = true; say = null; done = null; draw();
    return run(async () => {
      try {
        const { jobId, status, alreadyRunning } = await api('POST', `${base}/propose`, { request: last.wish, attempt: last.tries, baseVersionId: state().s.raw.editor.baseVersionId, draftRev: rev(), ...(['google', 'here'].includes(view?.reader) ? { reader: view.reader, files: view.files, takes: view.takes } : {}) });
        if (alreadyRunning) { last = { ...last, tries: last.tries - 1 }; watch.stop(); await read({ inTurn: true }); return; } // another window's wish: that one is shown, his own stays in the box
        view = { ...view, id: jobId, status, request: last.wish, state: undefined, proposal: undefined, error: undefined };
        tell(A.working);
        watch.stop(); late = false; watch.next();
      } catch (err) {
        if (['suggest_files_changed', 'reader_changed'].includes(err?.code)) await read({ inTurn: true }); // the page says again who reads what
        if (err?.code === 'suggest_stale') await readAgain(); // the edit moved on in another window
        if (err?.code === 'suggest_not_enabled') off(); else report(errorText(err), true);
      }
    }, { readOnly: true }).finally(() => { busy = false; settle('h2'); });
  }

  /** Draws, and keeps the keyboard in the panel when the button he pressed is gone. Where the list was long, what comes after it starts at the top. */
  function settle(to) {
    if (signal?.aborted) return;
    const had = $('#e-ask')?.contains(win.document?.activeElement) === true;
    draw();
    const box = items().length ? null : $('#e-ask .fxp');
    if (box) box.scrollTop = 0;
    if (shown && (had || win.document?.activeElement === win.document?.body)) $(`#e-ask ${to}`)?.focus?.({ preventScroll: true });
  }

  /** "Do these" is saved: `n` changes stand in his edit. */
  function took(n) {
    view = { ...view, state: 'accepted' };
    text = ''; last = { wish: '', tries: 0 };
    done = { n, rev: rev() };
    tell(n === 1 ? A.doneOne : A.doneMany.replace('{n}', String(n)));
  }
  /** "Do these": the ticked ones become one step of his edit. */
  function use() {
    const pick = items().map((it) => it.index).filter((i) => ticksNow().has(i)).sort((a, b) => a - b);
    if (busy || !pick.length || blocked()) return undefined;
    const proposalId = view.id;
    leaveItem();
    busy = true; say = null; draw();
    return run(async () => {
      try {
        const { proposal, ...draft } = await api('POST', `${base}/proposal/accept`, { proposalId, pick });
        apply(draft);
        took(proposal.picked.length);
      } catch (err) {
        if (!(await refused(err, pick.length))) throw err;
      }
    }, { retry: false, onError: () => 'said', noReply: () => true }).finally(() => { busy = false; settle('h2'); });
  }
  /**
   * The server did not take them: what does not fit is unticked with its reason; else the answer is read again, for it may be used or out of date (so the
   * edit moved on elsewhere). True when only the reply got lost and the `n` changes are saved.
   */
  async function refused(err, n = 0) {
    const misfits = misfitsOf(err);
    if (misfits.size) { picked = { ...picked, misfits, ticks: new Set([...picked.ticks].filter((i) => !misfits.has(i))) }; say = null; tell([...misfits.values()][0]); return false; }
    if (err?.code === 'suggest_not_enabled') { off(); return false; }
    if (err?.code === 'suggest_stale') gone = view.id;
    if (['suggest_stale', 'suggest_used'].includes(err?.code)) await readAgain();
    await read({ inTurn: true });
    if (n && lostReply(err) && phase() === 'accepted') { await readAgain(); took(n); return true; }
    fillBox();
    report(errorText(err), true);
    return false;
  }

  /** "None of these": the list is put away, his edit stays as it is. */
  function none() {
    if (busy) return undefined;
    const proposalId = view.id;
    leaveItem();
    busy = true; draw();
    return run(async () => {
      try {
        await api('POST', `${base}/proposal/skip`, { proposalId });
        view = { ...view, state: 'skipped' };
        report(A.skipped);
      } catch (err) { await refused(err); }
    }, { readOnly: true }).finally(() => { busy = false; settle('h2'); });
  }

  // ---- the list ----
  function ticksNow() {
    if (picked.id !== view?.id) picked = { id: view?.id, ticks: new Set(firstTicks(items())), misfits: new Map() };
    return picked.ticks;
  }
  function tick(index, yes) {
    const ticks = new Set(ticksNow());
    if (yes) ticks.add(index); else ticks.delete(index);
    picked = { ...picked, ticks };
    draw();
  }
  /** The words of an item stand marked in the text while it plays, and come into view. */
  function mark(words) { marked = words; onMarks(); }
  function leaveItem() { if (playing() !== null) { stopPlay(); only.release(); } if (marked.length) mark([]); }
  function play(index) {
    if (playing() === index) { stopPlay(); only.release(); draw(); return; }
    const it = items().find((x) => x.index === index);
    if (!it?.play) return;
    mark(Array.from({ length: it.play.toWord - it.play.fromWord + 1 }, (_, n) => it.play.fromWord + n));
    bringInSight($, win, { k: it.k, word: it.play.fromWord });
    only.start(`ask:${index}`, it.play, { beside: BESIDE });
    draw();
  }

  // ---- drawing ----
  const cured = (why) => why && { ...why, href: withReturn(why.href, makeReturn({ route: 'edit', id })) };
  function markup() {
    const stop = stops();
    const is = phase();
    if (is === 'asking' && on) return askPanel({ wait: { wish: view.request, late }, say });
    const list = items();
    if (on === false && !list.length) return askPanel({ offer: { ...cured(offer()), main: !quiet(), busy }, say });
    if (stop && !list.length) return askPanel({ hinder: cured(stop) });
    if (list.length) return askPanel({ say, list: { items: list, ticks: ticksNow(), misfits: picked.misfits, playing: playing(), off: view.canWrite === false ? { text: A.phone, href: '' } : cured(stop), busy, main: !quiet(), left: leftOver(view) } });
    const old = say ? null : is === 'failed' ? { text: A.failed.replace('{why}', () => failedText(view.error)), bad: true } : is === 'stale' ? { text: A.stale, bad: false } : null;
    return askPanel({ say: say ?? old, done: done && done.rev === rev() ? { n: done.n, undo: true, play: Boolean(touched()) && only.can() } : null, empty: is === 'ready' ? { reply: replyOf(view), left: leftOver(view) } : null,
      form: { text, wishes: wishesFor(state().s.pkg), reader: view?.reader, again: ['failed', 'stale', 'ready'].includes(is), main: !quiet() && !(done && done.rev === rev()), busy } });
  }
  /** The wish he asked with stands in the box again when it got no answer he could use. */
  function fillBox() { if (!text && (['failed', 'stale'].includes(phase()) || (phase() === 'ready' && !items().length))) text = String(view.request ?? '').slice(0, SUGGEST_LIMITS.ASK_MAX); }

  function drawLine() {
    const slot = $('#e-askline');
    if (!slot) return;
    const is = phase();
    const n = items().length;
    const news = is === 'asking' || n > 0 || (last.wish !== '' && seen !== answerNow()); // no answer, or one he cannot use: told once, and not one of another day
    const lines = !shown && on && news ? String(askLine({ phase: is, n })) : '';
    if (slot === drawn.line && lines === drawn.lineText) return;
    slot.innerHTML = lines;
    drawn = { ...drawn, line: slot, lineText: lines };
  }
  /** Called after every redraw of the screen. Written only where something differs: what he types, the focus and the scroll stay. */
  function draw() {
    const slot = $('#e-ask');
    if (!slot || !state().doc || signal?.aborted) return;
    $('.edit-page')?.classList?.toggle('askopen', shown);
    drawLine();
    if (shown) seen = answerNow();
    const next = shown ? String(markup()) : '';
    if (slot === drawn.slot && next === drawn.markup) return;
    if (slot === drawn.slot && shown && drawn.markup) drawParts(slot, next); else slot.innerHTML = next;
    drawn = { ...drawn, slot, markup: next };
    for (const box of slot.querySelectorAll?.('[data-askpick]') ?? []) box.checked = picked.ticks.has(Number(box.dataset.askpick)); // what he ticked himself is not in the markup
    const box = $('#e-ask-text');
    if (box && box.value !== text) box.value = text; // nor what he typed: the box and his wish are one
    onHead();
  }

  function open() {
    if (!shown) {
      onOpen(); // one panel beside his words at a time
      shown = true;
      say = null;
      fillBox();
      draw();
      if (on === false) look(); else if (on === null || !view) read();
      bringWhole($('#e-ask'), win);
    }
    toPanel();
  }
  /** The keyboard goes to the box he writes in, or to the name of the panel when there is something else to read first. */
  function toPanel() { if (shown && !signal?.aborted) $(`#e-ask ${stops() || items().length || phase() === 'asking' ? OPEN.list : OPEN.form}`)?.focus?.({ preventScroll: true }); }
  function close({ focus = false } = {}) {
    if (!shown) return;
    text = wishNow();
    leaveItem();
    shown = false;
    say = null;
    draw();
    if (focus) ($('#e-askline button') ?? $('#e-more'))?.focus?.({ preventScroll: true });
  }
  function wish(key) {
    text = A.wishes[key] ?? '';
    draw();
    $('#e-ask-text')?.focus?.({ preventScroll: true });
  }

  const DO = Object.freeze({ open, show: open, close: () => close({ focus: true }), on: turnOn, send, wish, do: use, none, look: () => { late = false; read(); }, play: (n) => play(Number(n)), hear: () => { const words = touched(); if (words) only.start('changed', words, { beside: BESIDE }); }, undo: () => undo()?.then(() => { if (!$('#e-ask')?.contains(win.document?.activeElement)) settle('h2'); }) });
  root.addEventListener('click', (ev) => {
    const t = ev.target.closest?.('button');
    const want = t?.dataset?.askfor;
    if (!want || t.disabled || t.getAttribute('aria-disabled') === 'true') return;
    const [what, arg] = want.split(':');
    DO[what]?.(arg);
  }, { signal });
  root.addEventListener('input', (ev) => { if (ev.target.id === 'e-ask-text') text = ev.target.value; }, { signal });
  root.addEventListener('change', (ev) => { const n = ev.target.dataset?.askpick; if (n !== undefined) tick(Number(n), ev.target.checked === true); }, { signal });

  /** Escape puts the panel away; true when the key was used. */
  function key(ev) {
    if (!shown || ev.key !== 'Escape') return false;
    ev.preventDefault();
    close({ focus: true });
    return true;
  }

  return Object.freeze({
    draw, key, close: () => close(),
    /** The screen is up: an answer that waits, or is on its way, is found again. */
    start() { on = state().s.raw.settings?.aiEdit?.proposals === true; if (on) read(); },
    /** The player started or stopped, or something else plays now. */
    playing() { if (!shown) return; if (playing() === null && marked.length) mark([]); draw(); },
    marked: () => marked,
    /** While he asks or ticks here, the black button of the screen is quiet. */
    black: () => shown && (offer()?.can || !stops()) && phase() !== 'asking' && !(done && done.rev === rev()),
  });
}
