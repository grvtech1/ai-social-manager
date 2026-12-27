// UI3 "Your files": one screen recording from Start to Saved. No DOM: the browser's parts are handed in, so a test drives
// it with a stand-in and no real screen is ever asked for. The rule that matters: what was recorded stays here until the
// server says it has it. A failed upload keeps it; only his own "Throw it away" drops it.
import { BITS_PER_SECOND, MAX_BYTES, MAX_MS, pickType, uploadParams } from './record.model.js';

const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');
const IDLE = Object.freeze({ phase: 'idle', surface: '', startedAt: 0, type: '', blob: null, problem: null, atLimit: false });
const UNSAVED = new Set(['recording', 'stopping', 'ready', 'saving']);

/**
 * deps = { media (navigator.mediaDevices), Recorder (MediaRecorder), calls (files.api.js), onChange(state), now, timers }.
 * Phases: idle, asking, recording, stopping, ready, saving, saved.
 */
export function createScreenSession({ media, Recorder, calls, onChange = () => {}, now = () => Date.now(), timers = globalThis }) {
  let state = IDLE;
  let stream = null;
  let recorder = null;
  let chunks = [];
  let trackId = null;
  let limit = null;
  let turn = 0; // drop() and destroy() make every answer still on its way a late one
  let gone = false;

  const set = (change) => {
    state = Object.freeze({ ...state, ...change });
    if (!gone) onChange(state);
  };
  const release = () => {
    timers.clearTimeout(limit);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  };
  const stopTracking = () => {
    const id = trackId;
    trackId = null;
    if (id) calls.trackStop(id).catch(() => {}); // the laptop stops by itself after 10 minutes anyway
  };
  const giveUp = (code, reason = '') => {
    release();
    stopTracking();
    recorder = null;
    chunks = [];
    set({ ...IDLE, problem: Object.freeze({ code, why: reason }) });
  };

  function finish(mine) {
    // Only once: a second "stop" from the recorder must never replace what was kept with nothing.
    if (mine !== turn || (state.phase !== 'recording' && state.phase !== 'stopping')) return;
    release();
    recorder = null;
    const blob = new Blob(chunks, { type: state.type });
    if (!blob.size) { giveUp('empty'); return; }
    chunks = [];
    set({ phase: 'ready', blob });
  }

  function stop() {
    if (state.phase !== 'recording') return;
    set({ phase: 'stopping' });
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      finish(turn);
    }
    release();
  }

  async function start() {
    if (state.phase !== 'idle') return;
    const type = typeof Recorder === 'function' ? pickType((t) => Recorder.isTypeSupported(t)) : null;
    if (!type || typeof media?.getDisplayMedia !== 'function') { giveUp('unsupported'); return; }
    turn += 1;
    const mine = turn;
    set({ ...IDLE, phase: 'asking', type });
    let got;
    try {
      got = await media.getDisplayMedia({ video: { displaySurface: 'monitor', frameRate: 30 }, audio: false });
    } catch (err) {
      if (mine === turn) giveUp(err?.name === 'NotAllowedError' || err?.name === 'AbortError' ? 'cancelled' : 'failed', why(err));
      return;
    }
    if (mine !== turn) { got.getTracks().forEach((track) => track.stop()); return; }
    stream = got;
    const video = got.getVideoTracks()[0];
    const surface = video?.getSettings?.().displaySurface === 'monitor' ? 'monitor' : 'window';
    if (surface === 'monitor') {
      // A window's place on the screen is not known, so the mouse is noted for a whole screen only.
      let id = null;
      try { ({ trackId: id } = await calls.trackStart()); } catch { id = null; } // it records fine without
      if (mine !== turn) { if (id) calls.trackStop(id).catch(() => {}); return; }
      trackId = id;
    }
    if (video?.readyState === 'ended') { giveUp('cancelled'); return; }
    try {
      recorder = new Recorder(got, { mimeType: type, videoBitsPerSecond: BITS_PER_SECOND });
      chunks = [];
      recorder.ondataavailable = (ev) => { if (mine === turn && ev.data?.size) chunks.push(ev.data); };
      recorder.onstart = () => { if (mine === turn) set({ startedAt: now() }); }; // the clicks are timed from here
      recorder.onstop = () => finish(mine);
      recorder.onerror = () => { if (mine !== turn) return; set({ problem: Object.freeze({ code: 'broke', why: '' }) }); stop(); };
      video?.addEventListener?.('ended', () => { if (mine === turn) stop(); }); // the browser's own "Stop sharing"
      set({ phase: 'recording', surface, startedAt: now() });
      recorder.start(1000);
    } catch (err) {
      giveUp('failed', why(err));
      return;
    }
    limit = timers.setTimeout(() => { if (mine !== turn) return; set({ atLimit: true }); stop(); }, MAX_MS);
  }

  /** -> the saved row, or null (not saved: the recording is still here and state.problem says why). */
  async function save() {
    if (state.phase !== 'ready') return null;
    const { blob, type, startedAt, surface } = state;
    if (blob.size > MAX_BYTES) { set({ problem: Object.freeze({ code: 'tooBig', why: '', bytes: blob.size }) }); return null; }
    const mine = turn;
    set({ phase: 'saving', problem: null });
    try {
      const row = await calls.add(blob, uploadParams({ type, startedAt, trackId, surface }));
      if (mine !== turn) return row;
      trackId = null; // the upload stopped it
      set({ phase: 'saved' });
      return row;
    } catch (err) {
      if (mine === turn) set({ phase: 'ready', problem: Object.freeze({ code: 'upload', why: why(err) }) });
      return null;
    }
  }

  function reset() {
    turn += 1;
    if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* the stream is closed below */ } }
    recorder = null;
    release();
    stopTracking();
    chunks = [];
  }

  return Object.freeze({
    state: () => state,
    start,
    stop,
    save,
    /** His "Throw it away", or a saved one put away. Never while it is being sent. */
    drop() {
      if (state.phase === 'saving') return;
      reset();
      set(IDLE);
    },
    unsaved: () => (UNSAVED.has(state.phase) ? 1 : 0),
    destroy() {
      gone = true;
      if (state.phase === 'saving') return; // the upload goes on: it must not lose its mouse data half way
      reset();
      state = IDLE;
    },
  });
}
