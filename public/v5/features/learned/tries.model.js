// What the app learned: the experiments, from /api/experiments (the rows, with the counts) and /api/experiments/live (which ones run
// themselves). Pure. The stored names are keys in Hinglish and are never shown. The topic test is never called answered: on 15 Dec his
// own numbers showed that how-to videos are sorted into the wrong side.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';

const T = L.tries;
const DOUBTED = 'topic_type';
const LIVE_MIN = 5;
const ORDER = Object.freeze(['youtube', 'instagram', 'facebook']);

const num = (x) => Number(x).toLocaleString('en-IN', { maximumFractionDigits: 1 });
const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : null);
/** A side in words. A length side carries its seconds: "under:35". */
export function sideName(variant) {
  const [kind, seconds] = String(variant).split(':');
  return seconds === undefined ? own(T.side, kind) ?? String(variant) : fill(own(T.side, kind) ?? String(variant), { n: seconds });
}
/** What was left out of a comparison and why (the videos with no number are said apart, with the hours). */
export const excludedText = (excluded) => Object.entries(T.excluded)
  .filter(([reason]) => excluded?.[reason] > 0)
  .map(([reason, text]) => (excluded[reason] === 1 ? text.one : fill(text.many, { n: excluded[reason] })))
  .join(' ');

/** The key of a question he asked his own videos ("own_length" is "length"), or null. */
const asked = (row) => (row.variable?.startsWith('own_') ? row.variable.slice(4) : null);

function measure(row) {
  if (asked(row) === 'opening') return fill(T.ownOpening, { h: row.compare_at_hours });
  if (asked(row)) return fill(T.measure.views, { h: row.compare_at_hours });
  const text = own(T.measure, row.primary_metric) ?? T.measure.other;
  return fill(text, { h: row.compare_at_hours, metric: row.primary_metric });
}

function platformLine([platform, result], need, doubted, hours) {
  const name = L.platform[platform] ?? platform;
  const arms = result.arms ?? [];
  const many = arms.length > 2;
  const missed = result.leftOut ? ` ${fill(result.leftOut === 1 ? T.leftOutOne : T.leftOut, { n: result.leftOut, h: hours })}` : '';
  const left = excludedText(result.excluded);
  const counted = fill(T.counted, { platform: name, sides: arms.map((a) => fill(many && Number.isFinite(a.median) ? T.haveMiddle : T.have, { side: sideName(a.variant), n: a.n, middle: num(a.median) })).join(', ') }) + missed + (left ? ` ${left}` : '');
  if (many) return { counted, state: fill(T.manySides, { n: arms.length }), answered: null };
  const missing = need - Math.min(...arms.map((a) => a.n));
  const label = result.verdict?.label;
  if (missing > 0) return { counted, state: missing === 1 ? T.needOne : fill(T.needMany, { n: missing }), answered: null };
  if (doubted) return { counted, state: '', answered: null };
  if (label === 'directional' && Number.isFinite(result.pBetter) && arms.length === 2) {
    const leader = result.pBetter >= 0.5 ? arms[1] : arms[0];
    return { counted, state: fill(T.ahead, { platform: name, side: sideName(leader.variant) }), answered: leader.variant };
  }
  if (label === 'no_clear_difference') return { counted, state: fill(T.same, { platform: name }), answered: null };
  return { counted, state: T.incomplete, answered: null };
}

function entry(row, live) {
  const doubted = row.variable === DOUBTED;
  const need = Math.max(row.min_posts_per_arm ?? 0, live ? LIVE_MIN : 0);
  const platforms = Object.entries(row.result?.platforms ?? {})
    .sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b))
    .map((p) => platformLine(p, need, doubted, row.compare_at_hours));
  const leaders = [...new Set(platforms.map((p) => p.answered).filter(Boolean))];
  const stopped = row.status === 'stopped';
  // `next` is the server's label of a side; its rule row carries the variant our own words are keyed by.
  const coming = live?.next ? (live.rules ?? []).find((r) => r.label === live.next) : null;
  return {
    id: row.id,
    question: (live && own(T.hypothesis, row.variable)) || own(L.ask.q, asked(row) ?? '') || row.hypothesis,
    own: Boolean(asked(row)),
    sides: (row.variants ?? []).map(sideName),
    measure: measure(row),
    platforms: platforms.map(({ counted, state }) => ({ counted, state })),
    empty: platforms.length ? '' : fill(T.needStart, { n: need }),
    stamp: leaders.length === 1 && !stopped ? 'likely' : 'early',
    doubt: doubted ? T.topicDoubt : '',
    next: coming && !stopped ? fill(T.next, { side: sideName(coming.variant) }) : '',
    stopped,
  };
}

/** Running ones first, stopped ones last; the doubted one after the others that run. */
export function triesModel(rows, live) {
  const byId = new Map((live ?? []).map((x) => [x.id, x]));
  const rank = (row) => (row.status === 'stopped' ? 2 : row.variable === DOUBTED ? 1 : 0);
  return [...(rows ?? [])].sort((a, b) => rank(a) - rank(b)).map((row) => entry(row, byId.get(row.id)));
}
