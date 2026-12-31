// Results: two posts compared at the same age (24 hours, 72 hours, 7 days). Pure: the server's answer goes in, rows for the page come out.
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { MIN_VIEWS } from './results.model.js';

export const CHECK_INS = Object.freeze([24, 72, 168]);
/** The server (src/analytics/post-comparison.js) compares only these two. */
const COMPARABLE = Object.freeze(['youtube', 'instagram']);
const MAX_AGE_GAP_HOURS = 1; // a reading this close to the age asked for is shown without its own age (same as Hook results)
const CLOSE = 0.02; // a gap under 2% of the larger number names nobody
const SAME_LENGTH_SECONDS = 1;
const SAME_AGE = 0.1; // two readings count as the same age when they are within a tenth of the check-in age of each other

// `length`: an average watch time in seconds, which only means the same thing between videos of the same length.
const line = (key, unit = 'count', { divisor = 1, lower = false, length = false } = {}) => Object.freeze({ key, unit, divisor, lower, length });
const ROWS = Object.freeze({
  youtube: [line('shownInFeed'), line('views'), line('stayedToWatchPct', 'percent'), line('averageViewPercentage', 'percent'),
    line('averageViewDuration', 'seconds', { length: true }), line('engagedViews'), line('shares')],
  instagram: [line('reach'), line('views'), line('reels_skip_rate', 'percent', { lower: true }),
    line('ig_reels_avg_watch_time', 'seconds', { divisor: 1000, length: true }), line('shares'), line('saved')],
});

const newest = (posts, contentId, platform) => posts.filter(p => p.contentId === contentId && p.platform === platform && !p.sample)
  .toSorted((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];

const lengthOf = post => (Number.isFinite(post.durationSeconds) && post.durationSeconds > 0 ? post.durationSeconds : null);

/**
 * { titles, shared: [{ platform, a, b }] post ids to ask the server about, unsupported: platforms both videos are on that cannot be compared at an age }.
 */
export function pairPlan(posts, [idA, idB]) {
  const on = PLATFORMS.map(platform => ({ platform, a: newest(posts, idA, platform), b: newest(posts, idB, platform) })).filter(p => p.a && p.b);
  return {
    titles: [idA, idB].map(id => posts.find(p => p.contentId === id)?.title ?? ''),
    shared: on.filter(p => COMPARABLE.includes(p.platform)).map(({ platform, a, b }) => ({ platform, a: a.id, b: b.id, lengths: [lengthOf(a), lengthOf(b)] })),
    unsupported: on.filter(p => !COMPARABLE.includes(p.platform)).map(p => p.platform),
  };
}

function cellOf(post, reading, hours) {
  if (reading) return { kind: 'read', value: reading.value, ageHours: reading.ageHours, typed: reading.source === 'manual_form', off: Math.abs(reading.ageHours - hours) > MAX_AGE_GAP_HOURS };
  return { kind: post.availableHours.includes(hours) ? 'none' : 'young' };
}

/** What the post is shown to: only when the app knows (a post followed from outside or posted by hand, and any YouTube post, has no trial setting we know). */
function audienceOf(post) {
  if (post.trial) return 'trial';
  return post.platform === 'instagram' && !post.tracked && post.audience !== 'unknown' ? 'normal' : null;
}

/** How many people a post had, and the number that says so: views, and where there are none the accounts reached or the times it was shown in the feed. */
function sizeOf(metrics) {
  const by = ['views', 'reach', 'shownInFeed'].find(key => Number.isFinite(metrics[key]?.value));
  return by ? { by, value: metrics[by].value } : null;
}
const sameAge = (a, b, hours) => Math.abs(a.ageHours - b.ageHours) <= hours * SAME_AGE;

const shownOf = n => Math.round(n * 10) / 10;

function aheadOf(line, a, b, { hours, blocked, sameLength }) {
  if (blocked || a.kind !== 'read' || b.kind !== 'read' || !sameAge(a, b, hours) || (line.length && !sameLength)) return null;
  const x = a.value / line.divisor;
  const y = b.value / line.divisor;
  if (shownOf(x) === shownOf(y) || Math.abs(x - y) < CLOSE * Math.max(Math.abs(x), Math.abs(y))) return null;
  return (x > y) !== line.lower ? 'a' : 'b';
}

/**
 * The server's answer for one platform at one check-in: { platform, hours, posts: [a, b], audiences, trialInPair, tooFew, mixedAge, anyReading,
 * fewBy: the numbers a post was found too small by, standIns: the numbers used in place of views where somebody is ahead,
 * rows: [{ key, unit, divisor, a, b, ahead }] }. A cell is { kind: 'read' | 'none' | 'young', ... }; 'none' is never shown as 0.
 */
export function atAge({ a: postA, b: postB, checkIns }, hours, lengths = [null, null]) {
  const at = checkIns.find(c => c.hours === hours) ?? { a: {}, b: {} };
  const trialInPair = Boolean(postA.trial || postB.trial);
  const sizes = [sizeOf(at.a), sizeOf(at.b)];
  const fewBy = [...new Set(sizes.filter(s => s && s.value < MIN_VIEWS).map(s => s.by))];
  const tooFew = fewBy.length > 0;
  const unknown = sizes.some(s => s === null); // nobody is ahead when it is not known how many people saw a post
  const blocked = trialInPair || tooFew || unknown;
  const sameLength = lengths.every(n => n !== null) && Math.abs(lengths[0] - lengths[1]) <= SAME_LENGTH_SECONDS;
  const all = ROWS[postA.platform].map(l => {
    const a = cellOf(postA, at.a[l.key], hours);
    const b = cellOf(postB, at.b[l.key], hours);
    return { ...l, a, b, ahead: aheadOf(l, a, b, { hours, blocked, sameLength }) };
  });
  const rows = all.filter(r => r.a.kind === 'read' || r.b.kind === 'read');
  const standIns = rows.some(r => r.ahead) ? [...new Set(sizes.map(s => s.by))].filter(by => by !== 'views') : [];
  const both = r => r.a.kind === 'read' && r.b.kind === 'read';
  const mixedAge = !blocked && rows.some(r => both(r) && r.a.value !== r.b.value && !sameAge(r.a, r.b, hours));
  return { platform: postA.platform, hours, posts: [postA, postB], audiences: [audienceOf(postA), audienceOf(postB)], trialInPair, tooFew, fewBy, standIns, mixedAge,
    unknownSize: unknown && rows.some(both), lengthNote: !blocked && !sameLength && rows.some(r => r.length && both(r)),
    anyReading: rows.length > 0, rows, readings: [at.a, at.b] };
}

/** The age to open at: the oldest one where a platform has a reading for both posts, else the oldest both posts are old enough for, else 24. */
export function defaultHours(answers) {
  const both = hours => answers.some(answer => { const t = atAge(answer, hours); return t.rows.some(r => r.a.kind === 'read' && r.b.kind === 'read'); });
  const old = hours => answers.some(({ a, b }) => a.availableHours.includes(hours) && b.availableHours.includes(hours));
  return CHECK_INS.toReversed().find(both) ?? CHECK_INS.toReversed().find(old) ?? CHECK_INS[0];
}
