// Hearing a tune under his own voice before he takes it. Browser only: the player plays his edit from where it stands, and the tune runs beside it at the level the
// render gives it (GET .../editor/music-level), lower while he speaks. It ends after a few seconds, with a pause of the player, or when he presses something else.
import { takeTime, videoTime } from './clock.model.js';
import { AT_END } from './play.model.js';
import { speaksAt } from './sound.model.js';

export const HEAR_MS = 8000;
const DOWN_S = 0.02; // src/media/audio-mix.js, the ducker: how fast the tune goes down under a word, and comes back after it
const UP_S = 0.4;
const gainOf = (db) => 10 ** (db / 20);

/** The sound machine: one <audio> through a level that can also go above the file's own. */
export function createTune({ win = globalThis } = {}) {
  let context = null;
  let audio = null;
  let level = null;
  return Object.freeze({
    /** Called inside his press, so the browser lets it play. */
    wake() {
      if (!context) {
        context = new win.AudioContext();
        audio = new win.Audio();
        audio.loop = true;
        level = context.createGain();
        context.createMediaElementSource(audio).connect(level).connect(context.destination);
      }
      context.resume();
    },
    load: (url) => new Promise((done, bad) => {
      audio.onloadedmetadata = done;
      audio.onerror = () => bad(new Error('The file could not be read'));
      audio.src = url;
    }),
    set(gain, seconds) { level.gain.setTargetAtTime(gain, context.currentTime, seconds / 3); },
    /** Plays from `at` seconds of the finished video (the tune starts again when it is shorter). */
    play(at) {
      if (audio.duration > 0 && Number.isFinite(audio.duration)) audio.currentTime = at % audio.duration;
      return audio.play();
    },
    stop() { audio?.pause(); },
    close() { audio?.pause(); context?.close(); context = null; },
  });
}

/**
 * ask(assetId) -> { gainDb, duckDb }; state() -> { doc, clock }; player: { now(), play(), stop(), seek(t) }; onState({ id, phase } | null, failed).
 * hear({ id, url }): plays it, or stops it when it is the one that plays. at(t): every frame of the player. playing(on): the player started or stopped, by itself or by him.
 */
export function createHearing({ ask, state, player, onState, tune = createTune(), timers = globalThis }) {
  let now = null; // { id, phase: 'loading' | 'playing', from, level, low }
  let timer = 0;
  const nothingLeft = (t) => { const { clock } = state(); return videoTime(clock)(t) >= clock.end - AT_END; };
  const apply = (low, seconds) => { now.low = low; tune.set(gainOf(now.level.gainDb + (low ? now.level.duckDb : 0)), seconds); };

  /** back: the player goes to where it stood, so the next tune is heard under the same words. */
  function stop({ back = false } = {}) {
    if (!now) return;
    const was = now;
    now = null;
    timers.clearTimeout(timer);
    tune.stop();
    if (was.phase === 'playing') {
      player.stop();
      if (back) player.seek(was.from);
    }
    onState(null);
  }
  async function hear(row) {
    const again = now?.id === row.id;
    stop({ back: true });
    if (again) return;
    const mine = { id: row.id, phase: 'loading' };
    now = mine;
    player.stop();
    onState(mine);
    try {
      tune.wake();
      const level = await ask(row.id);
      if (now !== mine) return;
      await tune.load(row.url);
      if (now !== mine) return;
      const { doc, clock } = state();
      mine.from = nothingLeft(player.now()) ? takeTime(clock)(0) : player.now(); // where he stands by now; at the end, where Play starts
      mine.level = level;
      apply(speaksAt(doc, mine.from), 0);
      await tune.play(videoTime(clock)(mine.from)); // the tune runs on the finished video's clock
      if (now !== mine) return;
      mine.phase = 'playing';
      player.play();
      timer = timers.setTimeout(() => stop({ back: true }), HEAR_MS);
      onState(mine);
    } catch (err) {
      if (now !== mine) return; // he pressed another one meanwhile
      stop();
      onState(null, { row, err });
    }
  }
  return Object.freeze({
    hear, stop,
    at(t) {
      if (now?.phase !== 'playing') return;
      const low = speaksAt(state().doc, t);
      if (low !== now.low) apply(low, low ? DOWN_S : UP_S);
    },
    playing(on) {
      if (on && now?.phase === 'loading') stop(); // his own Play while the tune is still read: he wants the video, not the tune
      if (!on && now?.phase === 'playing') stop({ back: nothingLeft(player.now()) }); // it ran out: back where he stood
    },
    /** The levels changed while it plays: he hears the new one at once. */
    async refresh() {
      const mine = now;
      if (mine?.phase !== 'playing') return;
      const level = await ask(mine.id).catch(() => null); // no answer: the level he hears stays
      if (level && now === mine) { mine.level = level; apply(mine.low, 0.1); }
    },
    close() { stop(); tune.close(); },
  });
}
