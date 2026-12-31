// Hook results: the choices on screen (platform, age, normal or trial reels) and which groups of the server's
// `outcomes` they show. Pure: no DOM. The server sends every group; this only picks and words them.
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { MIN_SAMPLE } from './results.model.js';

const T = STRINGS.results.hooks;

export { MIN_SAMPLE };
export const HOOK_WINDOWS = Object.freeze([24, 72, 168]);
export const HOOK_KINDS = Object.freeze(['normal', 'trial']);
const FIRST_WINDOW = 72;

// A group is drawn only when it has a known topic type and at least one read post. The server already leaves such groups out;
// this keeps the screen right if one still arrives.
const hasReading = group => Boolean(group.rows?.some(row => Object.values(row.cells ?? {}).some(cell => cell.nRead > 0)));
const drawable = group => Object.hasOwn(T.topics, group.topic) && hasReading(group);
const groupsOf = outcomes => (Array.isArray(outcomes?.groups) ? outcomes.groups.filter(drawable) : []);
const isTrial = group => Boolean(group.trial);
const postsOf = (groups, test) => groups.filter(test).reduce((total, group) => total + group.posts, 0);

const isRate = perThousand => Number.isFinite(perThousand) && perThousand > 0;
// Below 1 it says "less than 1" (0.6 is never rounded up to 1); from 1 up it is the nearest whole number.
const rateWord = perThousand => (perThousand < 1 ? T.rateBelowOne : String(Math.round(perThousand)));
// The noun after the number is singular when the printed rate is "less than 1" or "1".
const saveWord = perThousand => (perThousand < 1 || Math.round(perThousand) === 1 ? T.saveOne : T.saveMany);

/**
 * The rate sentence that can end the Saves line of ONE post: saves for every 1,000 people reached. `perThousand` is the
 * unrounded rate the server sends. No rate (or zero saves) gives null.
 */
export function savesRate(perThousand) {
  return isRate(perThousand) ? fmt(T.rate, { rate: rateWord(perThousand) }) : null;
}

/** The rate as its own line, naming the `k` posts it comes from (the posts that have both saves and reach). Null without a rate. */
export function savesTogether(perThousand, k) {
  if (!isRate(perThousand) || !Number.isInteger(k) || k < 1) return null;
  return fmt(k === 1 ? T.togetherOne : T.together, { k, rate: rateWord(perThousand), saves: saveWord(perThousand) });
}

/** The platforms that have any group, in the app's usual order. */
export function hookPlatforms(outcomes) {
  const found = new Set(groupsOf(outcomes).map(group => group.platform));
  return PLATFORMS.filter(platform => found.has(platform));
}

/** The first view: the platform with most posts at 3 days (then most posts at any age), the 3 day age, normal reels. */
export function defaultHookPick(outcomes) {
  const groups = groupsOf(outcomes);
  const weight = platform => [
    postsOf(groups, group => group.platform === platform && group.windowHours === FIRST_WINDOW),
    postsOf(groups, group => group.platform === platform),
  ];
  const outweighs = (a, b) => (b[0] !== a[0] ? b[0] > a[0] : b[1] > a[1]);
  const found = hookPlatforms(outcomes);
  const platform = found.reduce((top, next) => (outweighs(weight(top), weight(next)) ? next : top), found[0] ?? 'instagram');
  return { platform, age: FIRST_WINDOW, kind: 'normal' };
}

/**
 * The pick after one chip click: change is { platform } | { age } | { kind } (the age in hours: 24, 72 or 168). A new platform
 * goes back to normal reels. A value that is not one of the choices changes nothing (the same pick comes back).
 */
export function nextHookPick(pick, change) {
  if (PLATFORMS.includes(change.platform)) return { ...pick, platform: change.platform, kind: 'normal' };
  if (HOOK_WINDOWS.includes(Number(change.age))) return { ...pick, age: Number(change.age) };
  if (HOOK_KINDS.includes(change.kind)) return { ...pick, kind: change.kind };
  return pick;
}

/** True when this platform has trial reels at any age: only then are the normal and trial chips drawn. */
export const hasTrial = (outcomes, platform) => groupsOf(outcomes).some(group => group.platform === platform && isTrial(group));

/** The groups for one pick, in the server's order. */
export function hookGroups(outcomes, pick) {
  return groupsOf(outcomes).filter(group => group.platform === pick.platform && group.windowHours === pick.age
    && isTrial(group) === (pick.kind === 'trial'));
}

/** The biggest group when no group has enough posts to compare, else null. */
export function biggestWhenTooFew(groups) {
  if (!groups.length || groups.some(group => group.posts >= MIN_SAMPLE)) return null;
  return groups.reduce((top, next) => (next.posts > top.posts ? next : top));
}

/** Something to draw: a group, a post left out, or an image post. */
export const hasHookResults = outcomes => groupsOf(outcomes).length > 0 || ['leftOut', 'imagePosts', 'unknownAudience', 'bothArms'].some(key => outcomes?.[key] > 0);
