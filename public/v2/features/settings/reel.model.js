// The Reel engine tab of Settings > Voice and video: the pure rules. No DOM, no network, no imports: this runs under node --test.
// reelState() turns what GET /api/engine-reels/status said (null when the call failed) into one state; describeReel() gives it words.
// States: ready (green), off (neutral), notSetUp (amber), unchecked (could not ask), laptopOnly (a phone: the route is laptop only).
// The server sends plain ids, never a path of this PC (src/reels/engine-setup.js); only ids this page knows become words.
export const REEL_PATH = 'engineReels.enabled';

// 'reels' = the reels folder (the status field rootReady); the others are missingTools of the status.
const KNOWN = Object.freeze(['reels', 'chrome', 'puppeteer', 'python', 'rhubarb', 'rig']);
const TONE = Object.freeze({ ready: 'ok', off: 'off', notSetUp: 'warn', unchecked: 'off', laptopOnly: 'off' });

const result = (state, missing = [], invalid = false) => Object.freeze({ state, tone: TONE[state], missing: Object.freeze([...missing]), invalid });
const isStatus = (s) => s !== null && typeof s === 'object' && !Array.isArray(s) && typeof s.enabled === 'boolean';

/** The state of the reel engine for the page. `status` is the data of GET /api/engine-reels/status, or null/undefined when the call failed. */
export function reelState({ laptop, status } = {}) {
  if (!laptop) return result('laptopOnly');
  if (!isStatus(status)) return result('unchecked');
  if (!status.enabled) return result('off');
  const tools = Array.isArray(status.missingTools) ? status.missingTools : [];
  const missing = [...(status.rootReady === false ? ['reels'] : []), ...tools.filter((id) => KNOWN.includes(id) && id !== 'reels')];
  const invalid = status.missingTools === null; // the server could not read a program name in the local-tools file
  return missing.length || invalid ? result('notSetUp', missing, invalid) : result('ready');
}

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const fill = (text, values) => Object.entries(values).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, v), text);

/** "the Chrome program", "the Chrome program and the lip-sync tool", "a, b and c". */
function listNames(ids, words) {
  const names = ids.map((id) => words.names[id]);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${words.and} ${names.at(-1)}`;
}

/** The words of a state: { word, tone, note, showWhere }. `words` is STRINGS.settingsB.reel. showWhere: say where programs are named (only for a program, not for the reels folder). */
export function describeReel(state, words) {
  const word = words.states[state.state];
  if (state.state !== 'notSetUp') return Object.freeze({ word, tone: state.tone, note: words.notes[state.state] ?? '', showWhere: false });
  const sentences = [];
  if (state.missing.length) sentences.push(capital(fill(words.notFound[state.missing.length === 1 ? 'one' : 'other'], { what: listNames(state.missing, words) })));
  if (state.invalid) sentences.push(words.notes.invalid);
  return Object.freeze({ word, tone: state.tone, note: sentences.join(' '), showWhere: state.invalid || state.missing.some((id) => id !== 'reels') });
}
