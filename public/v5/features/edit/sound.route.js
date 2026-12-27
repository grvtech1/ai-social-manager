// The Sound panel's wiring: his tunes, hearing one under his voice, and the presses of the panel. Browser only; the panel itself is drawn by capsound.route.js.
//   createSound({ api, id, state(), press(key, make, done), player, redraw(), tell(text), signal }) -> { panel, line, opened, closed, drawn, playing, at, DO }
import { fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { CHANGES } from '../../strings/en.edit-changes.js';
import { fadeCommand, fadesOf, pauseCommand, pausesNow, sfxCommand, soundLine, speedRows, speedSetCommand, tuneName, tuneNow, tuneRows, useCommand } from './sound.model.js';
import { soundPanel } from './sound.view.js';
import { createHearing } from './sound.play.js';

/** The length of a file (s), read from its head only; undefined when it cannot be read. */
const lengthOf = (url, win) => new Promise((done) => {
  const audio = new win.Audio();
  audio.preload = 'metadata';
  audio.onloadedmetadata = () => done(audio.duration);
  audio.onerror = () => done(undefined);
  audio.src = url;
});

export function createSound({ api, id, state, press, player, redraw, tell, signal, win = globalThis, hearing = null }) {
  const path = `/api/content/${encodeURIComponent(id)}/editor/music-level`;
  let tunes = null; // the library, or null until it is read
  let failed = false;
  let lengths = {};
  let playing = null; // the id of the tune he hears
  let say = '';
  let mix = null; // the levels as last drawn
  const settings = () => state().s.raw.settings;
  const now = () => tuneNow(state().s.pkg, settings(), state().s.sound);
  const nameOf = (tuneId) => tuneName(tunes?.find((t) => t.id === tuneId)?.name);
  const rows = () => tunes && tuneRows(tunes, { now: now(), lengths });

  const hear = hearing ?? createHearing({
    ask: (assetId) => api('GET', `${path}?${new URLSearchParams({ assetId, takeId: state().s.take.id })}`),
    state, player,
    onState: (on, bad) => {
      if (signal.aborted) return;
      playing = on?.id ?? null;
      say = bad ? fmt(CS.hearFailed, { name: nameOf(bad.row.id) }) : on ? fmt(on.phase === 'loading' ? CS.loadingTune : CS.hearing, { name: nameOf(on.id) }) : '';
      if (say) tell(say);
      redraw();
    },
  });
  signal.addEventListener('abort', () => hear.close());

  async function read() {
    failed = false;
    try {
      tunes = await api('GET', `/api/editor/media?${new URLSearchParams({ contentId: id, kind: 'music' })}`);
    } catch { failed = true; } // the panel says so, with "Try again"
    if (!signal.aborted) redraw();
  }
  /** The lengths are read when he opens the panel, one file after the other. */
  let measuring = false;
  async function measure() {
    if (measuring) return;
    measuring = true;
    for (const { id: tuneId, url } of rows() ?? []) {
      if (signal.aborted) return;
      if (!url || tuneId in lengths) continue;
      lengths = { ...lengths, [tuneId]: await lengthOf(url, win) };
    }
    measuring = false;
    if (!signal.aborted) redraw();
  }

  const DO = Object.freeze({
    tunes: () => read().then(measure),
    hear(tuneId) {
      const row = rows()?.find((r) => r.id === tuneId);
      if (!row?.url) return undefined;
      if (!state().doc.words.some((w) => w.kept)) { say = CS.noVoice; tell(say); redraw(); return undefined; }
      return hear.hear(row);
    },
    use: (tuneId) => press(`use ${tuneId}`, () => useCommand(tuneId, now()), () => tell(tuneId ? fmt(CS.used, { name: nameOf(tuneId) }) : CS.musicOff)),
    fade: (what) => { const [side, name] = what.split(':'); return press(`fade ${what}`, () => fadeCommand(side, name, fadesOf(state().s.pkg, settings()))); },
    sfx: (want) => press(`sfx ${want}`, () => sfxCommand(want, state().s.sound)),
    speed: (name) => press(`speed ${name}`, () => speedSetCommand(name, state().s.speed), () => tell(fmt(CHANGES.speedSet, { length: speedRows({ ...state().s, doc: state().doc })?.find((r) => r.on)?.length ?? '' }))),
    pause: (what) => { const [kind, name] = what.split(':'); return press(`pause ${what}`, () => pauseCommand(kind, name, state().s.pkg, settings())); },
  });

  return Object.freeze({
    DO,
    start: read,
    panel: ({ more, keep }) => soundPanel({
      tunes: rows(), failed, hearing: playing, say, locked: state().s.draft.stale, mix: state().s.mix, on: state().s.sound,
      fades: fadesOf(state().s.pkg, settings()), pauses: pausesNow(state().s.pkg, settings()), speeds: speedRows({ ...state().s, doc: state().doc }), more, keep,
    }),
    line: () => { const { sound: on, mix: levels } = state().s; const at = now(); return soundLine({ on, mix: levels, tune: at && tunes ? rows().find((r) => r.id === at).name : '' }); },
    opened: () => { say = ''; return tunes ? measure() : undefined; },
    closed: () => hear.stop({ back: true }),
    /** After every redraw of the screen: a level he moves while a tune plays is heard at once. */
    drawn() {
      const next = JSON.stringify(state().s.mix);
      if (mix !== null && mix !== next) hear.refresh();
      mix = next;
    },
    playing: hear.playing,
    at: hear.at,
  });
}
