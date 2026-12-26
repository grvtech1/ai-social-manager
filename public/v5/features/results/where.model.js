// Results: "where viewers left". Pure: the line from the real readings, the three moments named from the video's own points, where the views
// came from, and why there is no line. The data is GET /api/analytics/posts/:id/retention and /api/analytics/observations/:postId.
import { STRINGS, fmt } from '../../strings/en.js';

const T = STRINGS.results.where;
const DROPS_SHOWN = 2; // with the opening: three moments
// What was on screen at a drop, the strongest first (the order of src/learning/retention-report.js).
const KINDS = ['hook_end', 'point', 'broll', 'cut', 'words'];
const GUESS = 'A guess to test:';
const PREFIX = 'traffic_';

export const clockOf = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const of100 = share => Math.round(share * 100);

/**
 * { points: [[x, y]] in percent of the drawing, top, start, end } from the real readings, or null with fewer than two. `top` is the share at
 * the top edge: 1, or more when YouTube counts replays. `start` and `end` are viewers out of 100.
 */
export function lineOf(raw) {
  const read = (Array.isArray(raw) ? raw : []).filter(p => Number.isFinite(p?.ratio) && Number.isFinite(p?.audienceWatchRatio))
    .toSorted((a, b) => a.ratio - b.ratio);
  if (read.length < 2) return null;
  const top = Math.max(1, Math.ceil(Math.max(...read.map(p => p.audienceWatchRatio)) * 4) / 4);
  const inside = x => Math.min(100, Math.max(0, x));
  return {
    points: read.map(p => [inside(p.ratio * 100), inside((1 - p.audienceWatchRatio / top) * 100)]),
    top, start: of100(read[0].audienceWatchRatio), end: of100(read.at(-1).audienceWatchRatio),
  };
}

/** The height of the line at x percent (straight between two readings). */
export function yAt({ points }, x) {
  const k = points.findIndex(p => p[0] >= x);
  if (k <= 0) return k === 0 ? points[0][1] : points.at(-1)[1];
  const [a, b] = [points[k - 1], points[k]];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / Math.max(1e-9, b[0] - a[0]);
}

function whatWas(near = []) {
  const found = KINDS.map(kind => near.find(e => e.kind === kind)).find(Boolean);
  if (!found) return '';
  return found.kind === 'words' ? fmt(T.said, { words: found.label }) : String(found.label).replace(/[.…]+$/, '');
}

/** [{ x (percent of the video), words, guess }]: the opening and the biggest drops, in the video's order. */
export function momentsOf(report) {
  if (!report || !(report.duration > 0)) return [];
  const at = seconds => (seconds / report.duration) * 100;
  const hook = report.hook ? [{
    x: at(report.hook.at), guess: '',
    words: report.hook.replays ? fmt(T.hookReplays, { time: clockOf(report.hook.at) }) : fmt(T.hook, { time: clockOf(report.hook.at), n: of100(report.hook.kept) }),
  }] : [];
  const drops = (report.drops ?? []).toSorted((a, b) => b.lost - a.lost).slice(0, DROPS_SHOWN).map(d => {
    const what = whatWas(d.near);
    const guess = String(d.guess ?? '');
    return {
      x: at(d.from),
      words: fmt(what ? T.drop : T.dropPlain, { time: clockOf(d.from), n: of100(d.lost), what }),
      guess: guess.includes(GUESS) ? guess.slice(guess.indexOf(GUESS)) : '',
    };
  });
  return [...hook, ...drops].toSorted((a, b) => a.x - b.x);
}

const sourceName = key => T.sources[key] ?? key.charAt(0) + key.slice(1).toLowerCase().replaceAll('_', ' ');

/** [{ name, views, of100 }] biggest first, from the observation rows (newest first): the newest reading of each place. */
export function trafficRows(raw) {
  const latest = new Map();
  for (const row of Array.isArray(raw) ? raw : []) {
    if (!String(row?.metric).startsWith(PREFIX) || !Number.isFinite(row.value)) continue;
    const key = row.metric.slice(PREFIX.length);
    if (!latest.has(key)) latest.set(key, row.value);
  }
  const total = [...latest.values()].reduce((sum, v) => sum + v, 0);
  if (!(total > 0)) return [];
  return [...latest].filter(([, views]) => views > 0).toSorted((a, b) => b[1] - a[1])
    .map(([key, views]) => ({ name: sourceName(key), views, of100: of100(views / total) }));
}

/** 'noAccount' | 'notSent' (YouTube was asked and had none) | 'notAsked'. */
export function whyNoLine({ connected, unavailable }) {
  if (!connected) return 'noAccount';
  return (Array.isArray(unavailable) ? unavailable : []).some(u => u.metric === 'retention_curve' || u.metric === '*') ? 'notSent' : 'notAsked';
}
