// Results, "What to do next" (UI3 review F12): one conclusion from the owner's own numbers. Pure.
// The rules are the app's own: numbers from about 72 hours after posting, one platform at a time, a video counted once
// by its newest version, 3 videos or more in a kind, and a strong sign only with 10 or more on both sides and middle
// halves that do not overlap (the old Stats page has the same rule). Trial reels and samples are never counted.
// The kind of a video is guessed from words in its title and cannot be corrected yet, so kinds never get past a hint.
import { FIRM_N, PLATFORMS, quartiles } from '../../../v2/features/stats/best-of.js';
import { MIN_SAMPLE, MIN_VIEWS, views } from './results.model.js';

const MIN_MEDIAN_VIEWS = 5; // as in src/analytics/learning.js: under this, nobody sees the platform
const STRENGTH = Object.freeze(['firm', 'hint', 'close', 'low', 'few']);
// A smaller gap than this between two typical numbers is a tie.
const GAP = Object.freeze({ views: 20, times: 1.25, skipPoints: 5 });

// A share of a handful of views says nothing.
const skipRate = post => Number.isFinite(post.calc?.skip_rate) && views(post) >= MIN_VIEWS ? post.calc.skip_rate : null;
const KINDS = Object.freeze({
  topic: Object.freeze({ label: post => post.topic, value: post => views(post), lower: false, firm: false,
    gap: (a, b) => a - b >= GAP.views && a >= b * GAP.times }),
  opening: Object.freeze({ label: post => post.opening, value: skipRate, lower: true, firm: true,
    gap: (a, b) => b - a >= GAP.skipPoints }),
});

function middle(sorted) {
  const at = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[at] : (sorted[at - 1] + sorted[at]) / 2;
}

const counts = post => !post.sample && !post.trial;
const distinct = posts => new Set(posts.map(p => p.contentId)).size;

/** One post per video: the newest version that has this number. */
function measured(posts, valueOf) {
  const newest = posts.filter(p => valueOf(p) !== null)
    .toSorted((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const byVideo = new Map(newest.toReversed().map(p => [p.contentId, p]));
  return newest.filter(p => byVideo.get(p.contentId) === p);
}

function groupOf(label, posts, valueOf) {
  const videos = posts.map(p => ({ id: p.contentId, title: p.title, value: valueOf(p) }));
  const sorted = videos.map(v => v.value).toSorted((a, b) => a - b);
  const half = quartiles(sorted);
  // Under 4 videos there is no middle half, so the whole range stands in when two kinds are held against each other.
  return { label, n: videos.length, median: middle(sorted), q1: half?.q1 ?? null, q3: half?.q3 ?? null,
    low: half?.q1 ?? sorted[0], high: half?.q3 ?? sorted.at(-1), videos };
}

const inside = (value, group) => value >= group.low && value <= group.high;

function verdictOf([a, b], by) {
  if (!b) return 'few';
  if (by === 'topic' && a.median < MIN_MEDIAN_VIEWS) return 'low';
  const { lower, firm, gap } = KINDS[by];
  if (inside(a.median, b) || inside(b.median, a) || !gap(a.median, b.median)) return 'close';
  const apart = lower ? a.high < b.low : a.low > b.high;
  return firm && apart && a.n >= FIRM_N && b.n >= FIRM_N ? 'firm' : 'hint';
}

/** How many more videos the two fullest kinds need before they can be compared. */
function needed(groups) {
  if (groups.length < 2) return [];
  return groups.toSorted((a, b) => b.n - a.n).slice(0, 2)
    .filter(g => g.n < MIN_SAMPLE).map(g => ({ label: g.label, n: MIN_SAMPLE - g.n }));
}

function compareKinds(posts, platform, by) {
  const { label, value, lower } = KINDS[by];
  const own = posts.filter(p => p.platform === platform && counts(p));
  const rows = measured(own, value);
  if (!rows.length) return null;
  const known = rows.filter(label);
  const groups = [...new Set(known.map(label))]
    .map(name => groupOf(name, known.filter(p => label(p) === name), value))
    .toSorted((a, b) => (b.n >= MIN_SAMPLE) - (a.n >= MIN_SAMPLE) || (lower ? a.median - b.median : b.median - a.median));
  const kind = verdictOf(groups.filter(g => g.n >= MIN_SAMPLE), by);
  const trials = distinct(posts.filter(p => p.platform === platform && p.trial));
  return { kind, by, platform, lower, groups, need: kind === 'few' ? needed(groups) : [],
    unknown: rows.length - known.length, unread: distinct(own) - rows.length, trials, n: rows.length };
}

const hasLeader = result => result?.kind === 'firm' || result?.kind === 'hint';

/**
 * { kind: 'firm'|'hint'|'close'|'low'|'few'|'waiting', by, platform, groups (best first), need, differs, unknown (no kind known), unread (no
 * number), trials, n }. The strongest answer wins; between equals a kind of video before an opening, then the platform with the most videos.
 */
export function nextStep(posts) {
  const byStrength = (a, b) => STRENGTH.indexOf(a.kind) - STRENGTH.indexOf(b.kind);
  const topics = PLATFORMS.map(platform => compareKinds(posts, platform, 'topic')).filter(Boolean)
    .toSorted((a, b) => byStrength(a, b) || b.n - a.n); // stable: a tie keeps the order of PLATFORMS
  const opening = compareKinds(posts, 'instagram', 'opening'); // only Instagram reports a skip rate
  const [best] = [topics[0], opening].filter(Boolean).toSorted(byStrength);
  if (!best) return { kind: 'waiting', groups: [], n: distinct(posts.filter(counts)) };
  const differs = best.by === 'topic' && hasLeader(best)
    ? topics.slice(1).filter(t => hasLeader(t) && t.groups[0].label !== best.groups[0].label)
      .map(t => ({ platform: t.platform, label: t.groups[0].label }))
    : [];
  return { ...best, differs };
}
