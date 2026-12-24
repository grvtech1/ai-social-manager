// App v5 P1D (PR D8): shots whose captured page is no longer on file. Next: Check found this out (the server names the lines), so the
// screen marks those Real screen shots as failed with a plain reason and a Fix ("Remake to capture again"): the card says it, the
// readout counts it as not ready and Next: Check stays off until the shot is made again. Pure: the state given is not changed.
import { STRINGS } from '../../strings/en.js';

const M = STRINGS.make;

/** `lineIds` = the lines to mark (ui.recapture). -> the same state when none, else a new state with those shots failed. */
export function withRecapture(state, lineIds) {
  const ids = new Set(Array.isArray(lineIds) ? lineIds : []);
  if (!ids.size) return state;
  const error = Object.freeze({ message: M.recapture.message, fix: M.recapture.fix });
  const shots = state.shots.map((s) => (ids.has(s.lineId) && s.look === 'screen'
    ? Object.freeze({ ...s, state: 'failed', progress: null, minutesLeft: null, position: null, ahead: Object.freeze([]), previewUrl: null, seconds: null, error })
    : s));
  return Object.freeze({ ...state, shots: Object.freeze(shots) });
}
