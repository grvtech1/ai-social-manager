// UI3 "Before the voice is made", point 1: plays the plan on the page. The prints change at the plan's own times, the words with them, and the voice
// leads when it speaks these words; a voice that will not play is dropped and the clock goes on. Nothing is asked of the server and nothing is made.
// The stage is drawn once: while it plays only the print, the words, the lines under the small prints and the clock change, so no button is replaced
// under his finger. With "less motion" on, nothing moves by itself: each press shows the next scene (and says it, when there is a voice).
import { WATCH as W } from '../../strings/en.plan-watch.js';
import { momentAt, seenAt } from './watch.model.js';
import { clockText, mainLabel, printView, sceneText, stageView, wordsNow } from './watch.view.js';

const NATIVE = 'button, a[href], input, textarea, select, [contenteditable]'; // these have their own use of the space key

/**
 * slot = the place of the stage; hide = the plan under it; say(text) = the page's one polite line; onClose(sceneId | null, quick) after it closed (a scene:
 * he pressed Change this scene; quick: he wants the quick video). The rest is given by tests: Sound, now() in ms, frame/drop (the drawing clock), less(), doc.
 */
export function createWatch({ slot, hide, say = () => {}, onClose = () => {}, Sound = globalThis.Audio, now = () => performance.now(), frame = (fn) => requestAnimationFrame(fn), drop = (h) => cancelAnimationFrame(h), less = () => matchMedia('(prefers-reduced-motion: reduce)').matches, doc = globalThis.document }) {
  let show = null; // { film, lang, step, t, playing, from: { t, at }, sound, index, phrase, seen, keys }
  let handle = null;
  const at = (name) => slot.querySelector(`[data-pw="${name}"]`);
  const put = (patch) => { show = { ...show, ...patch }; };
  const last = () => show.index === show.film.shots.length - 1;
  const stateNow = () => (show.step ? (last() ? 'steps-ended' : 'step') : show.playing ? 'playing' : show.t >= show.film.total ? 'ended' : 'stopped');
  const drawMain = () => { const state = stateNow(); if (state !== show.main) { at('main').innerHTML = String(mainLabel(state)); put({ main: state }); } };

  /** The small print of the scene that is on stays in view, without moving the page. */
  function follow(index) {
    const sheet = at('sheet');
    [...sheet.querySelectorAll('.pw-small')].forEach((b, i) => { if (i === index) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    const item = sheet.children[index];
    if (sheet.scrollWidth > sheet.clientWidth) sheet.scrollLeft = item.offsetLeft - (sheet.clientWidth - item.offsetWidth) / 2;
  }
  /** Draws the moment `t`: only what changed since the last one. */
  function paint(t) {
    const { film, step } = show;
    const moment = momentAt(film, t);
    if (moment.index !== show.index) {
      at('print').innerHTML = String(printView(film, moment.index));
      at('scene').textContent = sceneText(film, moment.index);
      follow(moment.index);
      if (!show.sound) say(`${sceneText(film, moment.index)}. ${film.shots[moment.index].scene.line}`); // with the voice on he hears it
    }
    if (moment.index !== show.index || moment.phrase !== show.phrase) at('words').textContent = wordsNow(film, moment, step);
    const clock = clockText(film, Math.min(t, film.total));
    if (at('clock').textContent !== clock) at('clock').textContent = clock;
    const seen = seenAt(film, step && !show.sound ? film.shots[moment.index].end : t); // one press, one whole scene
    seen.forEach((percent, i) => { if (percent !== show.seen[i]) slot.querySelectorAll('.pw-seen')[i].setAttribute('width', `${percent}%`); });
    put({ t, index: moment.index, phrase: moment.phrase, seen });
    drawMain();
  }

  const timeNow = () => (show.sound ? show.sound.currentTime : show.from.t + (now() - show.from.at) / 1000);
  function halt() {
    drop(handle);
    show.sound?.pause();
    put({ playing: false });
  }
  function tick() {
    if (!show?.playing) return;
    const t = timeNow();
    const end = show.step ? show.film.shots[show.index].end : show.film.total;
    if (t >= end || show.sound?.ended) { // the times of a plan are rounded: the sound may end a moment before it
      halt();
      if (!show.step) paint(show.film.total);
      return;
    }
    paint(t);
    handle = frame(tick);
  }
  /** The voice cannot be played: the prints go on by the clock from here, and the page says so. */
  function soundLost(sound, err) {
    if (!sound || show?.sound !== sound || err?.name === 'AbortError') return; // a pause right after a play is no failure
    put({ sound: null, from: { t: show.t, at: now() } });
    at('about').textContent = W.silent;
  }
  function play(from) {
    halt();
    put({ playing: true, from: { t: from, at: now() } });
    const { sound } = show;
    if (sound) { sound.currentTime = from; Promise.resolve(sound.play()).catch((err) => soundLost(sound, err)); }
    if (from < show.t || momentAt(show.film, from).index !== show.index) paint(from); else drawMain();
    handle = frame(tick);
  }
  /** One scene on by a press: it is shown at once; its voice is played to its end when there is one. */
  function step(index) {
    halt();
    paint(show.film.shots[index].start);
    if (show.sound) play(show.film.shots[index].start);
  }
  function main() {
    if (show.step) { step(last() ? 0 : show.index + 1); return; }
    if (show.playing) { halt(); drawMain(); return; }
    play(show.t >= show.film.total ? 0 : show.t);
  }
  function jump(index) {
    const i = Math.max(0, Math.min(show.film.shots.length - 1, index));
    if (show.step) { step(i); return; }
    const { start } = show.film.shots[i];
    if (show.playing) play(start); else paint(start);
  }

  function onKey(ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const control = ev.target.closest?.(NATIVE);
    if (control && !slot.contains(control)) return; // a control of the page around the stage
    const act = { Escape: () => close(), ArrowRight: () => jump(show.index + 1), ArrowLeft: () => jump(show.index - 1), ' ': control ? null : main }[ev.key];
    if (!act) return;
    ev.preventDefault();
    act();
  }
  function open(film, { lang = '', canChange = false, canQuick = false } = {}) {
    if (!film || show) return;
    const step = less();
    show = { film, lang, step, t: 0, playing: false, from: { t: 0, at: now() }, sound: film.sound ? new Sound(film.sound) : null, index: 0, phrase: 0, seen: film.shots.map(() => 0), main: null, keys: new AbortController() };
    slot.innerHTML = String(stageView(film, { state: 'stopped', lang, less: step, canChange, canQuick }));
    hide.hidden = true;
    slot.hidden = false;
    const { sound } = show;
    sound?.addEventListener('error', () => soundLost(sound, null));
    doc.addEventListener('keydown', onKey, { signal: show.keys.signal });
    doc.addEventListener('visibilitychange', () => { if (doc.hidden && show?.playing) { halt(); drawMain(); } }, { signal: show.keys.signal });
    drawMain();
    if (at('sheet').getBoundingClientRect().bottom > doc.documentElement.clientHeight) slot.scrollIntoView({ block: 'start' }); // a phone: the print, Pause and the small prints together
    at('main').focus({ preventScroll: true });
    if (!step || sound) play(0); else paint(0);
  }
  function close(sceneId = null, quick = false) {
    if (!show) return;
    halt();
    show.keys.abort();
    show = null;
    slot.hidden = true;
    slot.innerHTML = '';
    hide.hidden = false;
    onClose(sceneId, quick);
  }
  /** A click inside the stage. true = it was the stage's. After a press by hand on a small print the space key belongs to Pause again. */
  function click(ev) {
    const button = show ? ev.target.closest('[data-watch]') : null;
    if (!button || !slot.contains(button)) return false;
    const act = button.dataset.watch;
    if (act === 'main') main();
    else if (act === 'close') close();
    else if (act === 'change') close(show.film.shots[show.index].scene.id);
    else if (act === 'quick') close(null, true);
    else if (act === 'jump') { jump(Number(button.dataset.n)); if (ev.detail > 0) at('main').focus({ preventScroll: true }); }
    return true;
  }
  return Object.freeze({ open, close, click, on: () => show !== null, dispose: () => { if (show) { halt(); show.keys.abort(); show = null; } } });
}
