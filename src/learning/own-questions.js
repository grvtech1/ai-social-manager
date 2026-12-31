// The ready questions he can ask his own published videos ("Ask your own videos" in What the app learned). Each has two sides the
// app reads by itself from every published video, so he types no name, no variable and no metric. Pure.
import { localTime } from '../core/util.js';
import { pickSides } from '../analytics/evidence.js';
import { speakerOf } from '../analytics/why-views.js';
import { CLAIM_PER_SIDE } from '../../public/v5/core/claim.js';

const PREFIX = 'own_';
export const MIN_PER_SIDE = CLAIM_PER_SIDE; // different videos on each side before anything is claimed
export const AT_HOURS = 72; // the same post age on both sides

const DAY_FROM = 5;
const EVENING_FROM = 17;
/** The first sentence of the first line, up to its stop: "1.05x" is not one. */
const FIRST_SENTENCE = /^.*?(?:[.!?।？](?=\s|$)|$)/su;

/** His middle length in whole seconds, each video counted once; null when no length is known. */
function middleLength(posts) {
  const lengths = [...new Map(posts.filter((p) => p.durationSeconds > 0).map((p) => [p.contentId, p.durationSeconds])).values()].sort((a, b) => a - b);
  if (!lengths.length) return null;
  const middle = Math.floor(lengths.length / 2);
  return Math.round(lengths.length % 2 ? lengths[middle] : (lengths[middle - 1] + lengths[middle]) / 2);
}

export const QUESTIONS = Object.freeze({
  length: Object.freeze({
    key: 'length',
    text: 'Shorter or longer?',
    // Never the share watched: a longer video always loses a larger share, so that answer would be "shorter" for ever.
    metrics: Object.freeze(['views']),
    sides(posts) {
      const middle = middleLength(posts);
      return middle ? [`under:${middle}`, `from:${middle}`] : null;
    },
    // The stored sides carry the length he saw, so a kept question does not move its videos from side to side.
    sideOf(post, [under, from]) {
      if (!(post.durationSeconds > 0)) return null;
      return post.durationSeconds < Number(under.split(':')[1]) ? under : from;
    },
  }),
  time: Object.freeze({
    key: 'time',
    text: 'Evening or daytime?',
    metrics: Object.freeze(['views']), // the hour decides how many see it, not how long they stay
    sides: () => ['day', 'evening'],
    sideOf(post, sides, { timeZone }) {
      if (!post.publishedAt) return null;
      const hour = Number(localTime(new Date(post.publishedAt), timeZone).slice(0, 2));
      return hour >= DAY_FROM && hour < EVENING_FROM ? 'day' : 'evening';
    },
  }),
  title: Object.freeze({
    key: 'title',
    text: 'Does a number in the title help?',
    metrics: Object.freeze(['views']),
    sides: () => ['number', 'plain'],
    // Only YouTube shows the title.
    sideOf: (post) => (post.platform === 'youtube' && post.ytTitle ? (/\p{Nd}/u.test(post.ytTitle) ? 'number' : 'plain') : null),
  }),
  opening: Object.freeze({
    key: 'opening',
    text: 'Does a question in the first line help?',
    // Who left at once: Instagram's skip rate, YouTube's "stayed to watch" when he typed it, else the share watched.
    metrics: Object.freeze(['skip_rate', 'stayedToWatchPct', 'avg_view_pct', 'views']),
    sides: () => ['asks', 'tells'],
    sideOf(post) {
      const said = String(post.firstLine ?? '').trim();
      return said ? (/[?？]$/.test(said.match(FIRST_SENTENCE)[0]) ? 'asks' : 'tells') : null;
    },
  }),
  speaker: Object.freeze({
    key: 'speaker',
    text: 'Your own camera, or a made voice?',
    metrics: Object.freeze(['views']), // not the share watched: it falls with the length
    sides: () => ['face', 'ai'],
    // Who spoke (why-views.js): a recorded voice, an avatar and a video with no render count on neither side.
    sideOf(post) {
      const who = speakerOf({ presenter: { mode: post.presenterMode } }, { tts_provider: post.ttsProvider });
      return who === 'face' || who === 'ai' ? who : null;
    },
  }),
});

export const variableOf = (key) => `${PREFIX}${key}`;

/** The question an experiment row asks, or null (a row of another kind). */
export function questionOf(variable) {
  const key = String(variable ?? '').startsWith(PREFIX) ? variable.slice(PREFIX.length) : '';
  return Object.hasOwn(QUESTIONS, key) ? QUESTIONS[key] : null;
}

/**
 * The posts that take a side in question `key`, each carrying it as `experiment.variant`, and how many videos each side has.
 * `variants` are the stored sides of a kept question; without them the sides are read from the posts. null: no sides to read.
 */
export function sidesOf(posts, key, { timeZone, variants = null }) {
  const spec = QUESTIONS[key];
  const real = posts.filter((p) => !p.sample);
  const sides = variants ?? spec.sides(real);
  if (!sides) return null;
  const sided = real.flatMap((p) => {
    const variant = spec.sideOf(p, sides, { timeZone });
    return variant ? [{ ...p, experiment: { variant } }] : [];
  });
  return { variants: sides, posts: sided, videos: sides.map((v) => new Set(sided.filter((p) => p.experiment.variant === v).map((p) => p.contentId)).size) };
}

export const valueOf = (post, metric) => post.calc?.[metric] ?? post.raw?.[metric];

/**
 * The number that fits the question on one platform: the one closest to answering (the most videos that may stand on the side
 * that has the fewest, up to what an answer needs; then the most with any number), in the order above. One hand-typed number
 * does not win, and views never stand in for a number about staying once any video has one.
 */
export function metricFor(spec, posts, variants) {
  const sideOf = (p) => p.experiment.variant;
  const numbered = (metric) => variants.map((v) => posts.filter((p) => sideOf(p) === v && Number.isFinite(valueOf(p, metric))).length);
  const read = spec.metrics.filter((m) => numbered(m).some(Boolean));
  if (!read.length) return spec.metrics[0];
  const candidates = read.some((m) => m !== 'views') ? read.filter((m) => m !== 'views') : read;
  const fewest = (counts) => Math.min(MIN_PER_SIDE, ...counts);
  const score = new Map(candidates.map((metric) => [metric, [
    fewest(pickSides(posts, { variants, sideOf, metric, valueOf: (p) => valueOf(p, metric) }).arms.map((arm) => arm.posts.length)),
    fewest(numbered(metric)),
  ]]));
  return candidates.toSorted((a, b) => score.get(b)[0] - score.get(a)[0] || score.get(b)[1] - score.get(a)[1])[0];
}
