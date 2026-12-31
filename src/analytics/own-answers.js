// "Ask your own videos": the answer to each ready question (own-questions.js) with the same statistics as an experiment, and
// "Keep watching this", which stores one in the experiments table. Looking writes nothing.
import { pickSides } from './evidence.js';
import { analyzeExperiment, compareSides, publishedPosts } from './learning.js';
import { AT_HOURS, MIN_PER_SIDE, QUESTIONS, metricFor, sidesOf, valueOf, variableOf } from '../learning/own-questions.js';
import { loadSettings } from '../core/settings.js';
import { invalid } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';

const RUNNING = Object.freeze(['planned', 'running']);
const rowOf = (db, key) => db.get('SELECT * FROM experiments WHERE variable = ? ORDER BY created_at LIMIT 1', variableOf(key));

const mean = (xs) => (xs.length ? Math.round((xs.reduce((sum, x) => sum + x, 0) / xs.length) * 10) / 10 : null);

/** The measured seconds watched on average, under each platform's own name for it. */
const secondsOf = (post) => {
  if (post.platform === 'youtube') return post.raw?.averageViewDuration;
  const ms = post.platform === 'facebook' ? post.raw?.fb_reels_avg_watch_time : post.raw?.ig_reels_avg_watch_time;
  return Number.isFinite(ms) ? ms / 1000 : undefined;
};

/** One platform of an answer. Views are shown as the middle video's (what the statistics compare), a rate as the average. */
function platformAnswer(key, platform, result, posts) {
  const { metric, verdict } = result;
  // The videos the comparison used, no others.
  const used = pickSides(posts.filter((p) => p.platform === platform), { variants: result.arms.map((arm) => arm.variant), sideOf: (p) => p.experiment.variant, metric, valueOf: (p) => valueOf(p, metric) }).arms;
  const numbersOf = (variant, read) => (used.find((arm) => arm.variant === variant)?.posts ?? []).map(read).filter(Number.isFinite);
  // For the length question the seconds watched stand beside the views, when every side has them. They never judge.
  const seconds = key === 'length' ? result.arms.map((arm) => mean(numbersOf(arm.variant, secondsOf))) : [];
  const beside = seconds.every((s) => s !== null);
  const arms = result.arms.map((arm, i) => ({
    variant: arm.variant, n: arm.n,
    value: metric === 'views' ? arm.median : mean(numbersOf(arm.variant, (p) => valueOf(p, metric))),
    seconds: beside ? seconds[i] ?? null : null,
  }));
  const missing = Math.max(0, MIN_PER_SIDE - Math.min(...result.arms.map((arm) => arm.n)));
  const state = missing ? 'need' : ({ directional: 'ahead', no_clear_difference: 'same' })[verdict.label] ?? 'unseen';
  const leader = state === 'ahead' && Number.isFinite(result.pBetter) ? result.arms[result.pBetter >= 0.5 ? 1 : 0].variant : null;
  return { platform, metric, arms, state, missing, leader, without: result.leftOut, excluded: result.excluded };
}

/** The questions that can be asked now: a side with no video leaves its question out, unless he is watching it. */
export function ownAnswers(db) {
  const timeZone = loadSettings(db).settings.publishing.timezone;
  const all = publishedPosts(db, AT_HOURS);
  return Object.keys(QUESTIONS).flatMap((key) => {
    const row = rowOf(db, key);
    const watching = Boolean(row) && RUNNING.includes(row.status);
    const sides = sidesOf(all, key, { timeZone, variants: watching ? parseJson(row.variants_json, null) : null });
    if (!sides || (!watching && sides.videos.some((n) => !n))) return [];
    const results = compareSides(sides.posts, { variants: sides.variants, need: MIN_PER_SIDE, atHours: AT_HOURS, metricOn: (on) => metricFor(QUESTIONS[key], on, sides.variants) });
    return [{
      key, id: watching ? row.id : null, watching, variants: sides.variants,
      platforms: Object.entries(results).map(([platform, result]) => platformAnswer(key, platform, result, sides.posts)),
    }];
  });
}

/** Stores the question as an experiment with the sides he saw, or starts the one he stopped. Returns the row. */
export function keepQuestion(db, key) {
  const answer = ownAnswers(db).find((q) => q.key === key);
  if (!answer) throw invalid('This question cannot be asked yet. Each side needs a published video.');
  const id = rowOf(db, key)?.id ?? newId('exp');
  const variants = JSON.stringify(answer.variants);
  const { text, metrics } = QUESTIONS[key];
  if (rowOf(db, key)) db.run("UPDATE experiments SET status = 'running', variants_json = ?, updated_at = ? WHERE id = ?", variants, nowIso(), id);
  else {
    db.run(`INSERT INTO experiments (id, name, hypothesis, variable, variants_json, primary_metric, compare_at_hours, min_posts_per_arm, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`, id, text, text, variableOf(key), variants, metrics[0], AT_HOURS, MIN_PER_SIDE, nowIso(), nowIso());
  }
  analyzeExperiment(db, id);
  return db.get('SELECT * FROM experiments WHERE id = ?', id);
}

/** Counts the kept questions again, so their rows hold today's numbers. */
export function refreshOwn(db) {
  for (const key of Object.keys(QUESTIONS)) {
    const row = rowOf(db, key);
    if (row && RUNNING.includes(row.status)) analyzeExperiment(db, row.id);
  }
}
