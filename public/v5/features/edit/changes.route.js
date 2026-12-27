// The history of this edit on the Edit screen: Undo, Redo, and "What changed" with its way back. Browser only. Everything goes through the page's
// own queue, one call at a time, each with the newest rev.
//   createChanges({ root, api, calls, id, state(), run(task, opts), blocked(), apply(draft), readAgain(), flush(), mark(), failed(mark), skipped(),
//     travelled(), onOpen(), only, stopPlay, signal }) -> { travel, draw, click (own listener), key, close, isOpen }
// mark(): the last change queued and not saved yet; failed(mark): it was refused or its answer never came. skipped(): Undo did nothing because of
// that. travelled(): a step was taken or brought back, so what failed before is out of date. only (play.only.js), stopPlay(): the place of a step is heard.
import { fmt } from '../../strings/en.js';
import { CHANGES as C } from '../../strings/en.edit-changes.js';
import { detailOf, goBackCount, linesOfSpots, placeWords, rowsOf, stepKey } from './changes.model.js';
import { changesPanel } from './changes.view.js';
import { bringInSight, bringWhole } from './in-sight.js';

const BESIDE = 1; // s heard before and after the place

const why = (err) => (Number.isInteger(err?.status) ? [err.message, err.hint].filter(Boolean).join(' ') : C.noAnswer);

export function createChanges({ root, api, calls, id, state, run, blocked, apply, readAgain, flush, mark, failed, skipped, travelled, onOpen = () => {}, only = { key: () => null, can: () => false }, stopPlay = () => {}, signal, win = globalThis, now = Date.now }) {
  const $ = (sel) => root.querySelector(sel);
  let shown = false;
  let open = null; // { index, key } of the opened line
  let asked = null; // the line he last pressed open: an answer for any other is not shown
  let detail = null; // the answer of the opened line, or { failed }
  let say = null; // { text, bad, rev }: what the last press did, shown until the edit moves on
  let busy = false; // "Go back" is at work
  let seen = null; // the rev the opened line was read at
  let drawn = { slot: null, markup: '' };
  let wanted = null; // where the focus goes after the next drawing

  const draft = () => state().s.draft;
  const stillThere = (at) => stepKey(draft().history[at.index]) === at.key;
  const tell = (text) => { win.setTimeout(() => { const line = $('#e-chgsay'); if (line && !signal?.aborted) line.textContent = text; }, 30); };
  const report = (text, bad = false) => { say = { text, bad, rev: draft().rev }; tell(text); };

  const playing = () => { const key = only.key(); return typeof key === 'string' && key.startsWith('change:') ? Number(key.slice(7)) : null; };
  /** The place of a step, as the video is now, with a second of it before and after. A second press stops it. */
  function play(index) {
    if (playing() === index) { stopPlay(); only.release(); return; }
    const { s, doc } = state();
    const spots = draft().history[index]?.spots;
    const words = placeWords(spots, doc, s.take.roll);
    if (!words) return;
    bringInSight($, win, { k: linesOfSpots(spots, doc, s.take.roll)[0], word: words.fromWord });
    only.start(`change:${index}`, words, { beside: BESIDE });
  }

  function markup() {
    const { s, doc } = state();
    const rows = rowsOf({ history: s.draft.history, doc, roll: s.take.roll, now: now() }).map((r) => (only.can() ? r : { ...r, play: null }));
    const item = open && s.draft.history[open.index];
    const words = item && detail ? (detail.failed === undefined ? detailOf(detail, { doc, roll: s.take.roll, applied: item.applied }) : detail) : null;
    return String(changesPanel({ rows, open: open?.index ?? null, detail: words, say: say?.rev === s.draft.rev ? say : null, busy, locked: s.draft.stale, playing: playing() }));
  }

  /** Called after every redraw of the screen. Written only when something differs, so the focus and the scroll stay. */
  function draw() {
    const slot = $('#e-changes');
    if (!slot || !state().doc) return;
    $('.edit-page')?.classList?.toggle('chgopen', shown);
    $('#e-chg-open')?.setAttribute('aria-expanded', String(shown));
    if (seen !== draft().rev) { seen = draft().rev; open = null; detail = null; } // the list moved on: an opened line would be about something else
    const next = shown ? markup() : '';
    if (slot === drawn.slot && next === drawn.markup) return;
    const active = slot.contains(globalThis.document.activeElement) ? globalThis.document.activeElement : null;
    const key = active?.dataset?.chg;
    const scrolled = slot.querySelector('.fxp')?.scrollTop ?? 0;
    slot.innerHTML = next;
    drawn = { slot, markup: next };
    const box = slot.querySelector('.fxp');
    if (!box) return;
    box.scrollTop = scrolled;
    const to = (wanted && slot.querySelector(wanted)) || (active && ((key && slot.querySelector(`[data-chg="${key}"]`)) || slot.querySelector('#e-chg-title')));
    to?.focus({ preventScroll: true });
    wanted = null;
  }

  function show() {
    if (shown) return close();
    onOpen(); // one panel beside his words at a time
    shown = true;
    say = null;
    draw();
    $('#e-chg-title')?.focus({ preventScroll: true });
    bringWhole($('#e-changes'), win);
    return undefined;
  }
  function close({ focus = false } = {}) {
    if (!shown) return;
    shown = false;
    open = null;
    asked = null;
    detail = null;
    if (playing() !== null) { stopPlay(); only.release(); }
    draw();
    if (focus) $('#e-chg-open')?.focus({ preventScroll: true });
  }

  /** Opens a line (a second press closes it) and reads its words, in the queue's turn so that the rev is the newest. */
  function openLine(index) {
    if (open?.index === index) { open = null; asked = null; detail = null; draw(); return undefined; }
    const at = { index, key: stepKey(draft().history[index]) };
    open = at;
    asked = at;
    detail = null;
    draw();
    return run(async () => {
      if (asked !== at || !stillThere(at)) return;
      open = at; // a change that was saved in front of this read had closed the line
      const rev = draft().rev;
      try {
        const answer = await api('GET', `/api/content/${encodeURIComponent(id)}/editor/history/${index}?rev=${rev}`);
        if (asked === at) detail = answer;
      } catch (err) {
        if (err?.status === 409) { await readAgain(); report(C.fresh); } else if (asked === at) detail = { failed: why(err) };
      }
      draw();
    }, { readOnly: true });
  }

  // Undo and Redo follow the change that waits in front of them: if it is refused or its answer never comes, they do nothing (they would undo
  // something older). They get no Retry: they are order dependent.
  function travel(step) {
    if (blocked()) return undefined;
    flush(); // a value he is moving, or a caption he is typing, is saved first, so this step takes it back too
    const after = mark();
    return run(async () => {
      if (after && failed(after)) { skipped(); return; }
      if (!(step === 'undo' ? draft().canUndo : draft().canRedo)) return;
      apply(await calls[step](id, draft().rev));
      travelled();
    }, { retry: false, track: false });
  }

  /** "Go back to before this": Undo as many times as that takes. It stops at the first failure, reads the edit again and says how far it got. */
  function goBack(index) {
    if (busy || blocked()) return undefined;
    const at = { index, key: stepKey(draft().history[index]) };
    flush();
    const after = mark();
    busy = true;
    say = null;
    draw();
    return run(async () => {
      if (after && failed(after)) { skipped(); return; }
      const total = stillThere(at) ? goBackCount(draft().history, index) : 0;
      if (!total) { report(C.moved, true); return; }
      let done = 0;
      try {
        while (done < total) {
          apply(await calls.undo(id, draft().rev));
          travelled();
          done += 1;
        }
        report(total === 1 ? C.tookOne : fmt(C.tookMany, { n: total }));
      } catch (err) {
        await readAgain(); // a lost answer may have been saved: the list says how far it got
        const reached = Math.max(done, total - goBackCount(draft().history, index));
        report(fmt(C.stopped, { done: reached, n: total, why: why(err) }), true);
      }
      open = null;
      detail = null;
      seen = draft().rev;
      wanted = '#e-chg-title';
    }, { retry: false, track: false }).finally(() => { busy = false; draw(); });
  }

  const DO = Object.freeze({ toggle: () => show(), close: () => close({ focus: true }), open: (n) => openLine(Number(n)), back: (n) => goBack(Number(n)), play: (n) => play(Number(n)) });
  root.addEventListener('click', (ev) => {
    const t = ev.target.closest?.('button');
    const want = t?.dataset?.chg;
    if (!want || t.disabled || t.getAttribute('aria-disabled') === 'true') return;
    const [what, arg] = want.split(':');
    DO[what]?.(arg);
  }, { signal });

  /** Escape puts the panel away; true when the key was used. */
  function key(ev) {
    if (!shown || ev.key !== 'Escape') return false;
    ev.preventDefault();
    close({ focus: true });
    return true;
  }

  return Object.freeze({ travel, draw, key, close: () => close(), isOpen: () => shown });
}
