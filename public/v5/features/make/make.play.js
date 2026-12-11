// App v5 P1D (PR D4): Play all, in the browser only: the voice (when there is a file) and the shots on its times. The frame is
// drawn only when the shot changes; the clock, the bar and the playhead move through the DOM. One tick loop at a time. While
// the preview is open, Tab stays inside it and Escape closes it from wherever the focus is in it.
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

/** Tab and Shift+Tab go round the preview's buttons and never leave it. */
function trapTab(box, ev) {
  const items = [...(box?.querySelectorAll(FOCUSABLE) ?? [])];
  if (!items.length) return;
  const now = document.activeElement;
  const inside = items.includes(now);
  if (ev.shiftKey && (now === items[0] || !inside)) { ev.preventDefault(); items.at(-1).focus(); }
  else if (!ev.shiftKey && (now === items.at(-1) || !inside)) { ev.preventDefault(); items[0].focus(); }
}

/** ctx = { state, ui, set, draw, here(), $ }. */
export function createPlayer(ctx) {
  let play = null; // { start, offset, audio, timer }
  const halt = () => { if (play) { clearTimeout(play.timer); play.audio?.pause(); } };

  function stop({ close = true } = {}) {
    halt();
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
    if (audio) { // a file that will not play: the shots still move on the clock
      audio.currentTime = offset;
      audio.play().catch(() => { if (play?.audio === audio) play = { ...play, audio: null, start: performance.now(), offset: ctx.ui.playT }; });
    }
    ctx.set({ playOpen: true, playing: true, playT: offset, playMarkT: offset, playIndex: Math.max(0, shotAt(playSpans(ctx.state), offset)) });
    ctx.draw();
    ctx.$('[data-act="play-toggle"]')?.focus();
    tick();
  }

  /** True when the key was the preview's (Escape closes, Tab stays inside). */
  function onKey(ev) {
    if (!ctx.ui.playOpen) return false;
    if (ev.key === 'Escape') { ev.preventDefault(); stop(); return true; }
    if (ev.key === 'Tab') { trapTab(ctx.$('.mk-play'), ev); return true; }
    return false;
  }

  return Object.freeze({ start, stop, toggle: () => (ctx.ui.playing ? stop({ close: false }) : start()), onKey, dispose: halt });
}
