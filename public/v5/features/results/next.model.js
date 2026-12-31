// Results, "What to do next" (UI3 review F12): one conclusion from the owner's own numbers. Pure.
// The rules are the app's own: numbers from about 72 hours after posting, one platform at a time, a video counted once
// by its newest version, 8 videos or more in each of two kinds (core/claim.js). Trial reels and samples are never counted.
// The kind of a video and its opening are guessed by word rules and cannot be corrected yet, so no answer gets past a hint.
import { PLATFORMS, quartiles } from '../../../v2/features/stats/best-of.js';
import { claim, CLAIM_PER_SIDE } from '../../core/claim.js';
import { ordinary, shareSeen, views } from './results.model.js';

const MIN_MEDIAN_VIEWS = 5; // as in src/analytics/learning.js: under this, nobody sees the platform
const STRENGTH = Object.freeze(['hint', 'close', 'low', 'few']);
// A smaller gap than this between two typical numbers is a tie.
const GAP = Object.freeze({ views: 20, times: 1.25, skipPoints: 5 });

// A share of a handful of views says nothing.
const skipRate = post => Number.isFinite(post.calc?.skip_rate) && shareSeen(post, 'skip_rate') ? post.calc.skip_rate : null;
const KINDS = Object.freeze({
  topic: Object.freeze({ label: post => post.topic, value: post => views(post), lower: false,
    gap: (a, b) => a - b >= GAP.views && a >= b * GAP.times }),
  opening: Object.freeze({ label: post => post.opening, value: skipRate, lower: true,
    gap: (a, b) => b - a >= GAP.skipPoints }),
});

function middle(sorted) {
  const at = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[at] : (sorted[at - 1] + sorted[at]) / 2;
}

const counts = post => !post.sample && ordinary(post);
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
  if (inside(a.median, b) || inside(b.median, a) || !KINDS[by].gap(a.median, b.median)) return 'close';
  // Said only when the numbers can bear it: the same test as every other screen (core/claim.js).
  const [first, second] = [a, b].map(group => group.videos.map(v => v.value));
  return claim(second, first, { lower: KINDS[by].lower }).leader === 1 ? 'hint' : 'close';
}

/** How many more videos the two fullest kinds need before they can be compared. */
function needed(groups) {
  if (groups.length < 2) return [];
  return groups.toSorted((a, b) => b.n - a.n).slice(0, 2)
    .filter(g => g.n < CLAIM_PER_SIDE).map(g => ({ label: g.label, n: CLAIM_PER_SIDE - g.n }));
}

function compareKinds(posts, platform, by) {
  const { label, value, lower } = KINDS[by];
  const own = posts.filter(p => p.platform === platform && counts(p));
  const rows = measured(own, value);
  if (!rows.length) return null;
  const known = rows.filter(label);
  const groups = [...new Set(known.map(label))]
    .map(name => groupOf(name, known.filter(p => label(p) === name), value))
    .toSorted((a, b) => (b.n >= CLAIM_PER_SIDE) - (a.n >= CLAIM_PER_SIDE) || (lower ? a.median - b.median : b.median - a.median));
  const kind = verdictOf(groups.filter(g => g.n >= CLAIM_PER_SIDE), by);
  const trials = distinct(posts.filter(p => p.platform === platform && p.trial));
  return { kind, by, platform, lower, groups, need: kind === 'few' ? needed(groups) : [],
    unknown: rows.length - known.length, unread: distinct(own) - rows.length, trials, n: rows.length };
}

/**
 * { kind: 'hint'|'close'|'low'|'few'|'waiting', by, platform, groups (best first), need, differs, unknown (no kind known), unread (no
 * number), trials, n }. The strongest answer wins; between equals a kind of video before an opening, then the platform with the most videos.
 */
export function nextStep(posts) {
  const byStrength = (a, b) => STRENGTH.indexOf(a.kind) - STRENGTH.indexOf(b.kind);
  const topics = PLATFORMS.map(platform => compareKinds(posts, platform, 'topic')).filter(Boolean)
    .toSorted((a, b) => byStrength(a, b) || b.n - a.n); // stable: a tie keeps the order of PLATFORMS
  const opening = compareKinds(posts, 'instagram', 'opening'); // only Instagram reports a skip rate
  const [best] = [topics[0], opening].filter(Boolean).toSorted(byStrength);
  if (!best) return { kind: 'waiting', groups: [], n: distinct(posts.filter(counts)) };
  const differs = best.by === 'topic' && best.kind === 'hint'
    ? topics.slice(1).filter(t => t.kind === 'hint' && t.groups[0].label !== best.groups[0].label)
      .map(t => ({ platform: t.platform, label: t.groups[0].label }))
    : [];
  return { ...best, differs };
}
