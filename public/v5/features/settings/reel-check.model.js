// Settings, the check card of the 3D engine (under its switch): GET /api/engine-reels/status read into a state and one line per thing the
// engine needs. The state rules are the older Reel engine tab's (v2 reel.model.js). The server sends ids, never a path of this PC. Pure.
import { reelState } from '../../../v2/features/settings/reel.model.js';

export const REEL_STATUS_PATH = '/api/engine-reels/status';
/** The reels folder, then the programs of src/reels/engine-setup.js, in its order. */
export const CHECK_IDS = Object.freeze(['reels', 'chrome', 'puppeteer', 'python', 'rhubarb', 'rig']);

/** { state, rows: [{ id, ok: true | false | null }] }. null = not known (the tools file could not be read). No rows when nothing could be asked. */
export function readReel(status) {
  const { state } = reelState({ laptop: true, status });
  if (state === 'unchecked') return Object.freeze({ state, rows: Object.freeze([]) });
  const tools = Array.isArray(status.missingTools) ? status.missingTools : null;
  const okOf = (id) => (id === 'reels' ? status.rootReady !== false : tools === null ? null : !tools.includes(id));
  return Object.freeze({ state, rows: Object.freeze(CHECK_IDS.map((id) => Object.freeze({ id, ok: okOf(id) }))) });
}
