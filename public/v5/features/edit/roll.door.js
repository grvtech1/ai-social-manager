// The door to the server for a video made of several takes (roll.model.js): the reads that name a take and a second
// are asked in real takes, and their answers come back in screen numbers. Commands are turned back before they get here
// (roll.plan.model.js sendable, at the click that made them). With one take the page's requests pass untouched.
import { ROLL_ID } from './roll.model.js';

const BARS = 480; // of the sound curve put together; the timeline draws at most 160
const KEY = /^([^:]+):([^:]+):(\d+)-(\d+):(.*)$/s; // fx.suggest.model.js keyOf: take:effect:first-last:words

/** The takes' sound curves in the order of the video; null while one of them has none. */
function joinedPeaks(roll, byTake) {
  if (roll.takeIds.some((id) => !byTake.get(id)?.length)) return null;
  return Array.from({ length: BARS }, (_, n) => {
    const t = ((n + 0.5) / BARS) * roll.take.seconds;
    const p = roll.pieces[roll.pieceAt(t)];
    if (t - p.at > p.b - p.a) return 0; // between two pieces
    const { takeId, time } = roll.at(t);
    const list = byTake.get(takeId);
    return list[Math.min(list.length - 1, Math.floor((time / roll.secondsOf(takeId)) * list.length))] ?? 0;
  });
}

/** A left-out suggestion's key from the take's numbers to the screen's. */
function screenKey(roll, key) {
  const [, takeId, effect, first, last, words] = KEY.exec(key) ?? [];
  if (!roll.takeIds.includes(takeId)) return key;
  const at = roll.toWords(takeId, Number(first), Number(last));
  return at.length === last - first + 1 && at.at(-1) - at[0] === last - first ? `${ROLL_ID}:${effect}:${at[0]}-${at.at(-1)}:${words}` : key;
}

/** The same key back in the take's numbers. */
function takeKey(roll, key) {
  const [, takeId, effect, first, last, words] = KEY.exec(key) ?? [];
  if (takeId !== ROLL_ID) return key;
  const [a, b] = [roll.toTake(Number(first)), roll.toTake(Number(last))];
  return a && b && a.takeId === b.takeId ? `${a.takeId}:${effect}:${a.word}-${b.word}:${words}` : key;
}

/** api: v2's transport(method, path, body, opts); current(): the video of several takes, or null. -> the same transport. */
export function rollApi(api, current) {
  const curves = new Map(); // takeId -> its peaks, once read (a take's sound does not change)
  const curveOf = async (id) => {
    if (curves.has(id)) return curves.get(id);
    const { peaks = null } = await api('GET', `/api/assets/${encodeURIComponent(id)}/waveform`);
    if (peaks) curves.set(id, peaks);
    return peaks;
  };
  const curvesOf = async (ids) => {
    const all = [];
    for (const id of ids) all.push([id, await curveOf(id)]); // one at a time: the server answers 429 to a second one
    return new Map(all);
  };
  return (...args) => {
    const roll = current();
    if (!roll) return api(...args);
    const [method, path, body, ...rest] = args;
    if (path === `/api/assets/${ROLL_ID}/waveform`) {
      return curvesOf(roll.takeIds).then((all) => ({ peaks: joinedPeaks(roll, all) }));
    }
    if (path.includes('/editor/music-level?')) return api(method, path.replace(`takeId=${ROLL_ID}`, `takeId=${encodeURIComponent(roll.main)}`), ...args.slice(2));
    if (path.endsWith('/editor/effects/dismiss')) return api(method, path, { ...body, key: takeKey(roll, body.key) }, ...rest);
    if (path.endsWith('/editor/effects/suggest')) return api(...args).then((r) => ({ ...r, dismissed: (r.dismissed ?? []).map((key) => screenKey(roll, key)) }));
    return api(...args);
  };
}
