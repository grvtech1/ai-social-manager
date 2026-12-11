// App v5 P1D (PR D4): Play all, in the browser only: the voice (when there is a file) and the shots on its times. The frame is
// drawn only when the shot changes; the clock, the bar and the playhead move through the DOM. One tick loop at a time. While
// the preview is open, Tab stays inside it and Escape closes it, wherever the focus is (the page body too).
import { playSpans, playLength, shotAt } from './play.model.js';
import { playClockText, playPercent } from './play.view.js';

const PLAY_TICK_MS = 200;
const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'; // a[href]: an icon's <use href> is not a stop

/** The clock, the bar and the playhead (attributes only: strict CSP). */
function paint(ctx, index, t, total) {
  const clock = ctx.$('.mk-pclock');
  if (clock) clock.textContent = playClockText(ctx.state, index, t);
  ctx.$('.mk-pctl .fill')?.setAttribute('width', `${playPercent(ctx.state, t)}%`);
  const ph = ctx.$('#mk-ph');
  if (ph) { const x = `${total ? (t / total) * 100 : 0}%`; ph.setAttribute('x1', x); ph.setAttribute('x2', x); }
}

/** Tab and Shift+Tab go round the preview's buttons and never leave it (from the page body too). */
function trapTab(box, ev) {
  const items = [...(box?.querySelectorAll(FOCUSABLE) ?? [])];
  if (!items.length) { ev.preventDefault(); return; }
  const now = document.activeElement;
  const inside = items.includes(now);
  if (ev.shiftKey && (now === items[0] || !inside)) { ev.preventDefault(); items.at(-1).focus(); }
  else if (!ev.shiftKey && (now === items.at(-1) || !inside)) { ev.preventDefault(); items[0].focus(); }
}

/**
 * While the preview is open its keys listen on the whole document, so they work even when the focus is on the page body
 * (a click on the empty backdrop): Escape closes, Tab stays inside. off() on close; the screen's signal ends it on leave.
 */
function createKeys(ctx, close) {
  let open = null;
  const onKey = (ev) => {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); } else if (ev.key === 'Tab') trapTab(ctx.$('.mk-play'), ev);
  };
  return Object.freeze({
    on() {
      if (open) return;
      open = new AbortController();
      document.addEventListener('keydown', onKey, { signal: AbortSignal.any([open.signal, ctx.signal]) });
    },
    off() { open?.abort(); open = null; },
  });
}

/** Plays the voice from `offset`; failed() when the file will not play. */
function playAudio(audio, offset, failed) {
  audio.currentTime = offset;
  audio.play().catch(failed);
}

/** ctx = { state, ui, set, draw, here(), $, signal }. */
export function createPlayer(ctx) {
  let play = null; // { start, offset, audio, timer }
  const halt = () => { if (play) { clearTimeout(play.timer); play.audio?.pause(); } };

  function stop({ close = true } = {}) {
    halt();
    if (close) keys.off();
    ctx.set(close ? { playOpen: false, playing: false } : { playing: false });
    play = close || !play ? null : { ...play, offset: ctx.ui.playT, timer: null };
    ctx.draw();
    if (close) ctx.$('[data-act="play"]')?.focus();
  }

  function tick() {
    if (!play || !ctx.here()) return;
    const spans = playSpans(ctx.state);
    const total = playLength(spans);
    const t = play.audio ? play.audio.currentTime : play.offset + (performance.now() - play.start) / 1000;
    if (t >= total) { ctx.set({ playT: total, playIndex: spans.length - 1 }); stop({ close: false }); return; }
    const i = shotAt(spans, t);
    const index = i < 0 ? ctx.ui.playIndex : i;
    if (index !== ctx.ui.playIndex) { ctx.set({ playIndex: index, playMarkT: t }); ctx.draw(); }
    ctx.set({ playT: t });
    paint(ctx, index, t, total);
    play = { ...play, timer: setTimeout(tick, PLAY_TICK_MS) };
  }

  function start() {
    const resume = ctx.ui.playOpen && play && ctx.ui.playT < playLength(playSpans(ctx.state));
    if (play) clearTimeout(play.timer); // never a second tick loop
    if (play?.audio && !resume) play.audio.pause();
    const offset = resume ? play.offset : 0;
    const audio = resume ? play.audio : ctx.state.voice.audioUrl ? new Audio(ctx.state.voice.audioUrl) : null;
    play = { start: performance.now(), offset, audio, timer: null };
    // a file that will not play: the shots still move on the clock
    if (audio) playAudio(audio, offset, () => { if (play?.audio === audio) play = { ...play, audio: null, start: performance.now(), offset: ctx.ui.playT }; });
    ctx.set({ playOpen: true, playing: true, playT: offset, playMarkT: offset, playIndex: Math.max(0, shotAt(playSpans(ctx.state), offset)) });
    ctx.draw();
    keys.on();
    ctx.$('[data-act="play-toggle"]')?.focus();
    tick();
  }

  const keys = createKeys(ctx, () => stop());
  return Object.freeze({ start, stop, toggle: () => (ctx.ui.playing ? stop({ close: false }) : start()), dispose: () => { halt(); keys.off(); } });
}
