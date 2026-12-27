// App v5 Settings: the line beside the page's name. It says what is true now, and names what waits for him, each with the way to it. Pure.
import { settings as W } from '../../strings/en.settings.js';
import { safety as S } from '../../strings/en.safety.js';
import { PAUSE_KEYS } from './safety.model.js';
import { fill } from './accounts.model.js';

const N = W.now;

function platformNote({ id, status, expiry }) {
  const name = N.names[id];
  const ended = status === 'needs' || expiry?.kind === 'ended';
  if (!ended && expiry?.kind !== 'soon') return null;
  return Object.freeze({ text: fill(ended ? N.signIn : N.soon, { name }), find: `part:accounts:${id}`, link: fill(N.openAccount, { name }) });
}

/**
 * `ops` = readOps(...) or null (not known), `platforms` = the cards of readAccounts(...) or null. Out: [{ text, find, link }], the stop first.
 * A line without `link` is good news. What is not known is not said; nothing known = no line at all.
 */
export function startLines({ ops = null, platforms = null } = {}) {
  const held = ops ? PAUSE_KEYS.filter((key) => ops.paused[key]).map((key) => S.pauses.names[key]) : [];
  const stop = ops?.stopped ? [{ text: N.stopped, find: 'part:group:estop', link: N.openStop }] : [];
  const pause = held.length ? [{ text: fill(N.paused, { list: held.join(', ') }), find: 'part:group:pauses', link: N.openStop }] : [];
  const waiting = [...stop, ...pause, ...(platforms ?? []).map(platformNote).filter(Boolean)];
  if (waiting.length) return Object.freeze(waiting);
  if (!ops) return Object.freeze([]);
  const signedIn = platforms?.some((p) => p.status === 'connected') && platforms.every((p) => p.status !== 'unknown');
  return Object.freeze([{ text: signedIn ? N.good : N.running }]);
}
