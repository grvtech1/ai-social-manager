// What the app learned: the experiments, from /api/experiments (the rows, with the counts) and /api/experiments/live (which ones run
// themselves). Pure. The stored names are keys in Hinglish and are never shown. The topic test is never called answered: on 15 Dec his
// own numbers showed that how-to videos are sorted into the wrong side.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { CLAIM_PER_SIDE } from '../../core/claim.js';

const T = L.tries;
const DOUBTED = 'topic_type';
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

/** How many of the pairs of videos each side had, and the exact rank test: a description, never a chance of winning. */
function pairsLine(arms, description) {
  if (!description?.total) return '';
  const { first, second, total, rankP } = description;
  const test = rankP === null ? '' : fill(T.rankTest, { p: rankP < 0.001 ? '< 0.001' : `= ${rankP.toFixed(3)}` });
  if (first === second) return fill(T.pairsEven, { fav: first, total, test });
  return fill(T.pairs, { fav: Math.max(first, second), total, side: sideName(arms[first > second ? 0 : 1].variant), test });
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
  const pairs = pairsLine(arms, result.description);
  const said = (state, answered = null) => ({ counted, state, answered, ...(pairs ? { pairs } : {}) });
  if (label === 'directional' && Number.isFinite(result.pBetter) && arms.length === 2) {
    const leader = result.pBetter >= 0.5 ? arms[1] : arms[0];
    return said(fill(T.ahead, { platform: name, side: sideName(leader.variant) }), leader.variant);
  }
  if (label === 'no_clear_difference') return said(fill(T.same, { platform: name }));
  return said(result.verdict?.reason === 'unseen' ? fill(T.unseen, { platform: name }) : T.incomplete);
}

function entry(row, live) {
  const doubted = row.variable === DOUBTED;
  const need = Math.max(row.min_posts_per_arm ?? 0, CLAIM_PER_SIDE);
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
    platforms: platforms.map(({ answered, ...line }) => line),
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
