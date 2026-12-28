// "Hear them": the page's own player plays the lines of a question one after another, the line that plays is marked in
// the text with "Keep this one" (key K), and at the end what he did not keep leaves in one step. Stop, Escape, moving
// the player or leaving cuts nothing. The steps are first.hear.model.js; this file holds the session and the page.
import { FIRST as F } from '../../strings/en.first.js';
import { fmt } from '../../strings/en.js';
import { HEAR_RATE } from './first.model.js';
import { endsInCuts, goOn, hearAside, isAtEnd, isAway, keepAt, pieceOf, playedTo, progressOf, startHearing } from './first.hear.model.js';
import { keepBar, keptMark } from './first.text.view.js';

const LAST_CHANCE_MS = 1000; // after the last line he can still keep it

/**
 * player: { now(), play() (nothing when it plays), stop(), seek(t), ready() } the page's player; like(id): the line it says again { text, time, piece } or null;
 * draw(): the slip; drawText(): the text (an open place moved); select, say; ended(session, all): it is over (`all`: every line had its turn);
 * signal: the page goes away.
 */
export function createHear({ player, like, select, find, draw, drawText, say, ended, signal, timers = globalThis }) {
  let h = null; // the session (first.hear.model.js)
  let paused = false;
  let timer = null;
  const wait = () => { timers.clearTimeout(timer); timer = null; };
  signal.addEventListener?.('abort', () => { wait(); h = null; }, { once: true });

  function over(all) {
    const was = h;
    wait();
    h = null; paused = false;
    paint();
    ended(was, all);
  }
  /** After the last stretch or line: the time to go on from, or null. */
  function onEnd() {
    if (!h) return null;
    const next = goOn(h);
    if (next) { h = next; moved(); return pieceOf(h).from; }
    if (endsInCuts(h)) timer = timers.setTimeout(() => over(true), LAST_CHANCE_MS); else timer = timers.setTimeout(() => over(true), 0);
    return null;
  }
  function moved() {
    if (h.kind === 'out') drawText(); // the place of the line that plays stands open
    draw();
    paint();
  }
  const go = (next) => { wait(); h = next; moved(); player.seek(pieceOf(h).from); player.play(); };

  /** The mark in the text, put on and taken off in place: the text is not drawn again for each line. */
  function paint() {
    const bar = select('.fe-bar');
    const key = h ? `${h.pieces[h.at].id}|${h.kept.join(' ')}|${Boolean(h.aside)}` : '';
    if (bar && bar.dataset?.key === key) return;
    const had = bar?.contains?.(document.activeElement);
    for (const el of find('.playing, .fe-kept, .fe-bar')) { if (el.classList.contains('playing')) el.classList.remove('playing'); else el.remove(); }
    if (!h) return;
    for (const id of h.kept) if (id !== h.pieces[h.at].id) lineOf(id)?.insertAdjacentHTML?.('beforeend', String(keptMark()));
    const el = lineOf(h.pieces[h.at].id);
    if (!el) return;
    el.classList.add('playing');
    if (endsInCuts(h)) el.insertAdjacentHTML?.('afterend', String(keepBar({ key, kept: h.kept.includes(h.pieces[h.at].id), like: like(h.pieces[h.at].id), aside: Boolean(h.aside) })));
    el.scrollIntoView?.({ block: 'nearest' });
    if (had) select('[data-first="keepit"]')?.focus({ preventScroll: true });
  }
  const lineOf = (id) => select(`[data-lineid="${id}"]`);

  function stop() {
    const was = h;
    h = null; // the player's own stop is not a pause of this
    player.stop();
    h = was;
    over(false);
    if (endsInCuts(was)) say(F.stopped);
  }

  return Object.freeze({
    on: () => Boolean(h),
    stop,
    end: () => { if (h) stop(); },
    paint, onEnd,
    /** What the slip says while it plays. */
    slip: () => (h && h.kind !== 'one' ? { kind: h.kind, at: h.at + 1, n: h.pieces.length, kept: h.kept.length, cuts: endsInCuts(h), paused } : null),
    current: () => (h ? h.pieces[h.at].id : null),
    /** What the player plays now, for createPlayer's `spans`; null when nothing is being heard. */
    spans: () => (h ? [pieceOf(h)] : null),
    /** lines: [{ id, from, to }] in the order they play. */
    start(kind, lines) {
      if (!lines.length || !player.ready()) return;
      wait();
      paused = false;
      h = startHearing(kind, lines.map((l) => ({ ...l, rate: l.rate ?? HEAR_RATE })));
      moved();
      player.seek(pieceOf(h).from);
      player.play();
      if (endsInCuts(h)) say(fmt(globalThis.matchMedia?.('(hover: none) and (pointer: coarse)').matches ? F.hearSayTouch : F.hearSay, { n: lines.length }));
    },
    onTime(t) {
      if (!h) return;
      if (isAway(h, t)) { over(false); return; } // he moved the player himself
      h = playedTo(h, t);
      select('#e-firstbar')?.setAttribute('width', `${(progressOf(h, t) * 100).toFixed(1)}%`);
    },
    onState(playing) {
      if (!h) return;
      if (playing) wait();
      else if (timer !== null) return; // the last line has played
      else if (isAtEnd(h, player.now())) { // the file ended before the next frame was asked for
        const to = onEnd();
        if (to !== null) { player.seek(to); player.play(); }
        return;
      }
      if (paused === !playing) return;
      paused = !playing;
      draw();
    },
    pause() { if (paused) player.play(); else player.stop(); },
    next() {
      const next = goOn({ ...h, aside: null }, { ranOn: false });
      if (next) go(next); else { player.stop(); over(true); }
    },
    keep() { h = keepAt(h, player.now()); draw(); paint(); say(h.kept.length ? fmt(F.keptSay, { n: h.kept.length }) : F.keptNone); },
    like() { const x = like(h.pieces[h.at].id); if (x) go(hearAside(h, { ...x.piece, rate: HEAR_RATE })); },
    keeps: () => Boolean(h) && endsInCuts(h),
  });
}
