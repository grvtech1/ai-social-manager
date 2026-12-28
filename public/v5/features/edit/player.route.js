// The player of the Edit screen on its page: the picture and its one Play button, the time ("0:12 / 1:16": the video's own), the playheads, and the word that is spoken
// (spoken.js). What plays, and in which order, is edit.player.js. Browser only.
import { clockText, lengthSaid, takeTime, videoTime } from './clock.model.js';
import { createPlayer } from './edit.player.js';
import { swapSource, watchProxy } from './edit.proxy.js';
import { previewView, vplayParts } from './preview.view.js';
import { rollWait } from './roll.route.js';
import { createSpoken } from './spoken.js';

/**
 * select(css), into(slot, markup): the page; state() -> { s, doc, clock }; rolls: roll.route.js; parts(): what is played now, edit.player.js; hearing(): something else
 * than his video is heard; proxy(takeId): asks for the light copy; light(takeId, url): it is there; at(t): the player stands at second t of the recording; onEnd, onState: as in edit.player.js.
 */
export function createPlayerPart({ select, into, win, state, rolls, parts, hearing, proxy, light, at, onEnd, onState }) {
  let player = null;
  let bound = null; // { takeId, stop: AbortController }
  let playing = false;
  let clocked = {}; // { clock, video: videoTime(clock) }: asked for on each frame
  const spoken = createSpoken({ select, win, state, busy: hearing });
  const now = () => rolls.video()?.currentTime ?? 0;

  function inVideo(t) {
    const { clock } = state();
    if (clocked.clock !== clock) clocked = { clock, video: videoTime(clock) };
    return clocked.video(t);
  }
  /** The time beside Play, and how much of the video has played. */
  function drawTime(t = now()) {
    const { clock } = state();
    const label = select('#e-vt');
    if (label) label.textContent = `${clockText(Math.min(inVideo(t), clock.end))} / ${lengthSaid(clock)}`;
    select('#e-pg')?.setAttribute('width', `${clock.end > 0 ? Math.min(100, (inVideo(t) / clock.end) * 100) : 0}%`);
  }
  /** The black line on the timeline. */
  function drawPlace(t = now()) {
    const { seconds } = state().s.take;
    const pct = seconds > 0 ? `${Math.min(100, (t / seconds) * 100)}%` : '0%'; // the timeline shows the whole recording
    select('#e-ph')?.setAttribute('x1', pct);
    select('#e-ph')?.setAttribute('x2', pct);
  }
  function stands(t) {
    drawPlace(t);
    drawTime(t);
    spoken.at(inVideo(t));
    at(t);
  }
  function drawButton() {
    const button = select('#e-vplay');
    if (!button) return;
    const { label, icon } = vplayParts(playing);
    button.setAttribute('aria-label', label);
    button.innerHTML = String(icon);
  }
  function release() {
    player?.stop();
    bound?.stop.abort();
    playing = false;
  }

  return Object.freeze({
    draw() {
      const { s: { take }, clock } = state();
      const first = takeTime(clock)(0);
      const poster = take.seconds > 0 ? (take.frame?.(first) ?? `/api/takes/${encodeURIComponent(take.id)}/frame?t=${Math.round(first * 10) / 10}`) : null;
      into('#e-preview', previewView({ url: take.proxyUrl ?? take.url, poster, playing: false, wait: rollWait(take) }));
      drawTime(0);
    },
    /** Takes the video element that stands on the page now. */
    bind() {
      release();
      const { take } = state().s;
      const stop = new AbortController();
      bound = { takeId: take.id, stop };
      const element = select('#e-video');
      const video = element && rolls.bind(element, stop.signal);
      player = video ? createPlayer({ video, parts, onEnd, onTime: stands, signal: stop.signal, onState: (on) => { playing = on; spoken.playing(on); onState(on); drawButton(); } }) : null;
      // Seeking his phone's originals is slow: the light copy takes over once the server has made it.
      const id = take.roll?.main ?? take.id;
      const use = (url) => { light(id, url); if (!take.roll) swapSource(video, url, stop.signal); }; // the roll's face takes it with the next jump (roll.video.js)
      if (video && !take.proxyUrl) watchProxy({ takeId: id, ask: proxy, use, signal: stop.signal });
    },
    release, now, drawTime, drawPlace,
    /** The words were drawn, or the times moved. */
    drawn: () => { spoken.drawn(); },
    /** The take the player was bound to. */
    takeId: () => bound?.takeId ?? null,
    ready: () => Boolean(player),
    toggle: () => player?.toggle(),
    start: () => { if (rolls.video()?.paused) player?.toggle(); },
    stop: () => player?.stop(),
    seek: (t) => player?.seek(t),
  });
}
