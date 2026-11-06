// pp-player (plan 3.2): the preview player of the video page. Custom controls over a <video> (or any media element): a play/pause
// button, a position slider that moves in half seconds, SVG ticks for the steps (top) and for the checks (bottom), a button for every
// step and every check that jumps there, and a time read-out. The slider is a real <input type="range"> so a keyboard and a screen reader
// get it for free; its spoken value is "0:31, Step 2" (time, then the step that is playing). Space plays and pauses from anywhere in the
// player except on a button, where Space is that button's own click. A check that was accepted is drawn with a shorter tick and says so
// in words (never colour alone). No words of its own: every label comes from the caller (strings/en.js); step and check names are data.

export const STEP_SECONDS = 0.5;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** m:ss for whole seconds (never negative, never NaN). */
export function formatTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The step that is playing at time t (chapters sorted by `at`), or null before the first one. */
export function chapterAt(chapters, t) {
  let found = null;
  for (const c of chapters) if (c.at <= t) found = c;
  return found;
}

const set = (e, attrs) => {
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  return e;
};
const h = (doc, tag, attrs = {}, ...kids) => {
  const e = set(doc.createElement(tag), attrs);
  e.append(...kids);
  return e;
};
const svg = (doc, tag, attrs = {}) => set(doc.createElementNS(SVG_NS, tag), attrs);
const byTime = (a, b) => a.at - b.at;
const need = (labels, ...keys) => {
  for (const k of keys) if (typeof labels?.[k] !== 'string' || labels[k] === '') throw new TypeError(`pp-player needs the label "${k}"`);
};

/**
 * @param {object} o
 * @param {{src: string, poster?: string, duration?: number}} [o.video]  makes the <video>
 * @param {EventTarget} [o.media]     an existing media element instead (or a stand-in in tests)
 * @param {{at: number, label: string}[]} [o.chapters]
 * @param {{id: string, at: number, label: string, state: 'open'|'ok'}[]} [o.warnings]
 * @param {{play: string, pause: string, seek: string, chapters?: string, warnings?: string, accepted?: string}} o.labels
 * @returns {{ el: Element, media: EventTarget, play: Function, pause: Function, toggle: Function, seek: (t: number) => void,
 *   setWarnings: (list: object[]) => void, state: () => string, time: () => number, destroy: () => void }}
 */
export function createPlayer({ video = null, media = null, chapters = [], warnings = [], labels, doc = globalThis.document }) {
  need(labels, 'play', 'pause', 'seek', 'of');
  if (chapters.length > 0) need(labels, 'chapters');
  if (warnings.length > 0) need(labels, 'warnings', 'accepted');
  if (!video && !media) throw new TypeError('pp-player needs a video or a media element');

  const steps = Object.freeze([...chapters].sort(byTime));
  let checks = Object.freeze([...warnings].sort(byTime));
  const m = media ?? h(doc, 'video', { class: 'pp-player__video', src: video.src, poster: video.poster, preload: 'metadata', playsinline: true });
  const duration = () => (Number.isFinite(m.duration) && m.duration > 0 ? m.duration : (video?.duration ?? 0));
  const time = () => (Number.isFinite(m.currentTime) ? m.currentTime : 0);

  const stage = h(doc, 'div', { class: 'pp-player__stage' });
  if (m.nodeType) stage.append(m);
  const playBtn = h(doc, 'button', { type: 'button', class: 'pp-player__play', 'aria-label': labels.play });
  const timeEl = h(doc, 'span', { class: 'pp-player__time', 'aria-hidden': 'true' });
  const range = h(doc, 'input', { type: 'range', class: 'pp-player__range', min: '0', max: String(duration()), step: STEP_SECONDS, 'aria-label': labels.seek });
  const stepTicks = svg(doc, 'g');
  const checkTicks = svg(doc, 'g');
  const ticks = svg(doc, 'svg', { class: 'pp-player__ticks', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
  ticks.append(stepTicks, checkTicks);
  const stepList = h(doc, 'ul', { class: 'pp-player__chapters', 'aria-label': labels.chapters, hidden: steps.length === 0 });
  const checkList = h(doc, 'ul', { class: 'pp-player__warnings', 'aria-label': labels.warnings, hidden: checks.length === 0 });
  const root = h(doc, 'div', { class: 'pp-player', 'data-state': 'paused' }, stage,
    h(doc, 'div', { class: 'pp-player__bar' }, playBtn, timeEl, h(doc, 'div', { class: 'pp-player__track' }, range, ticks)), stepList, checkList);

  let state = 'paused';
  let stepButtons = [];

  function setState(next) {
    state = next;
    root.setAttribute('data-state', next);
    playBtn.setAttribute('aria-label', next === 'playing' ? labels.pause : labels.play);
  }

  // `t` is the time asked for when a seek has just been made: a video that has not loaded yet ignores the seek and still says 0, but the
  // slider must already be where the user put it. The next timeupdate or seeked event brings the media's own time back in.
  // `quiet` (a timeupdate while it plays and the slider has focus): the thumb and the read-out move, but the spoken value is left alone, or a
  // screen reader would read the slider every second; it is written again when the step changes, on a seek, and on pause.
  let spokenStep = null;
  function sync(t = time(), { quiet = false } = {}) {
    range.value = String(t);
    const step = chapterAt(steps, t);
    if (!quiet || step !== spokenStep) {
      const total = duration() > 0 ? ` ${labels.of} ${formatTime(duration())}` : '';
      range.setAttribute('aria-valuetext', `${formatTime(t)}${total}${step ? `, ${step.label}` : ''}`);
      spokenStep = step;
    }
    timeEl.textContent = `${formatTime(t)} / ${formatTime(duration())}`;
    stepButtons.forEach((b, i) => {
      if (steps[i] === step) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  }

  function seek(t) {
    if (!Number.isFinite(t)) return;
    const d = duration();
    const to = Math.max(0, d > 0 ? Math.min(t, d) : t);
    m.currentTime = to;
    sync(to);
  }

  const tick = (at, kind, y1, y2) => svg(doc, 'line', { class: `pp-player__tick pp-player__tick--${kind}`, x1: at, x2: at, y1, y2 });
  function drawTicks() {
    const d = duration();
    ticks.setAttribute('viewBox', `0 0 ${d || 1} 2`);
    const within = (at) => d > 0 && at >= 0 && at <= d;
    // steps hang from the top half, checks from the bottom half; an accepted check is the shorter tick
    stepTicks.replaceChildren(...steps.filter((c) => within(c.at)).map((c) => tick(c.at, 'step', 0, 1)));
    checkTicks.replaceChildren(...checks.filter((w) => within(w.at)).map((w) => tick(w.at, 'warning', w.state === 'ok' ? 1.5 : 1, 2)));
  }

  const stamp = (at) => h(doc, 'span', { class: 'pp-player__stamp' }, formatTime(at));
  function drawLists() {
    stepButtons = steps.map((c) => {
      const b = h(doc, 'button', { type: 'button', class: 'pp-player__chapter', 'data-at': c.at }, c.label, ' ', stamp(c.at));
      b.addEventListener('click', () => seek(c.at));
      return b;
    });
    stepList.replaceChildren(...stepButtons.map((b) => h(doc, 'li', {}, b)));
    checkList.replaceChildren(...checks.map((w) => {
      const b = h(doc, 'button', { type: 'button', class: 'pp-player__warning', 'data-id': w.id, 'data-state': w.state }, w.label, ' ', stamp(w.at),
        ...(w.state === 'ok' ? [' ', h(doc, 'span', { class: 'pp-player__accepted' }, labels.accepted)] : []));
      b.addEventListener('click', () => seek(w.at));
      return h(doc, 'li', {}, b);
    }));
    checkList.hidden = checks.length === 0;
  }

  function onDuration() {
    range.setAttribute('max', String(duration()));
    drawTicks();
    sync();
  }

  function play() {
    if (m.ended) m.currentTime = 0;
    // play() can be refused (autoplay rules) or interrupted by a pause: then the player simply shows what the media says
    Promise.resolve(m.play()).catch(() => setState(m.paused ? (m.ended ? 'ended' : 'paused') : 'playing'));
  }
  const pause = () => m.pause();
  const toggle = () => (m.paused || m.ended ? play() : pause());

  const listeners = [
    ['timeupdate', () => sync(undefined, { quiet: state === 'playing' && doc.activeElement === range })], ['seeked', () => sync()],
    ['play', () => setState('playing')], ['playing', () => setState('playing')],
    ['pause', () => { setState(m.ended ? 'ended' : 'paused'); sync(); }],
    ['ended', () => { setState('ended'); sync(); }],
    ['loadedmetadata', onDuration], ['durationchange', onDuration],
  ];
  for (const [type, fn] of listeners) m.addEventListener(type, fn);

  playBtn.addEventListener('click', toggle);
  range.addEventListener('input', () => seek(Number(range.value)));
  root.addEventListener('keydown', (ev) => {
    if (ev.key !== ' ' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.target.closest?.('button, a')) return; // Space on a button is that button's own click
    ev.preventDefault();
    toggle();
  });

  drawLists();
  drawTicks();
  sync();
  return Object.freeze({
    el: root, media: m, play, pause, toggle, seek, state: () => state, time,
    setWarnings(list) {
      if (list.length > 0) need(labels, 'warnings', 'accepted');
      checks = Object.freeze([...list].sort(byTime));
      drawLists();
      drawTicks();
      sync(); // drawLists made new step buttons: mark the playing one again
    },
    destroy() { for (const [type, fn] of listeners) m.removeEventListener(type, fn); },
  });
}
