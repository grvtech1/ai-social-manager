// Learning loop: turn published results into planning weights, conservatively.
//  - Each post gets a 0..1 score = its place WITHIN its platform (retention 60 %,
//    shares/saves per 1k 40 %) at the ~72 h snapshot. Each number (watched, saves, shares) is ranked by itself among all
//    posts that have it; saves and shares count as the middle of their places. A number a post does not have, or that
//    fewer than MIN_RANKED posts have, is left out of its score; 0.5 when nothing is left.
//    Platforms are never mixed raw; Trial Reels, shown to people who do not follow him, are left out.
//  - A series only moves the plan once it has 8 (or `minPosts`, if more) scored videos that stand clearly apart from the
//    other videos of the same platform (core/claim.js), and the effect is shrunk toward neutral (n / (n + 5)).
//  - Hook angles are counted and shown, and nothing follows them: with so few posts the best of them is mostly luck.
//  - Weights bias which idea the calendar picks next; the content mix stays yours.
import { dataMark, publishedPosts, upsertLearning } from './learning.js';
import { isOrdinary, oncePerVideo, seenEnough } from './evidence.js';
import { CLAIM_METHOD, CLAIM_PER_SIDE, claim } from '../../public/v5/core/claim.js';
import { nowIso, parseJson } from '../core/util.js';

const STATE_KEY = 'learning_state';
const SHRINK = 5;
const MAX_UP = 1.5;
const MAX_DOWN = 0.6;

const SPREAD = Object.freeze({ youtube: ['shares_per_1k_views'], instagram: ['saved_per_1k_reach', 'shares_per_1k_reach'] });

const MIN_RANKED = 4; // a number that fewer posts have says nothing

/** Where v stands among the values (it is one of them), 0 to 1: equal ones share the middle of their places. */
function placeOf(v, values) {
  const below = values.filter((x) => x < v).length;
  const same = values.filter((x) => x === v).length;
  return (below + same / 2) / values.length;
}

/** What may be scored: his ordinary posts, each video once, without the rates that too few people were seen behind. */
export function scorable(posts) {
  const names = ['avg_view_pct', ...Object.values(SPREAD).flat()];
  const seen = posts.filter((p) => !p.sample && isOrdinary(p)).map((p) => ({ ...p, calc: Object.fromEntries(Object.entries(p.calc).filter(([k]) => seenEnough(p, k))) }));
  return oncePerVideo(seen.filter((p) => names.some((k) => Number.isFinite(p.calc[k]))));
}

/** Score every published post with 72 h data: each of its numbers by its place among all posts of the platform that have that number. */
export function scorePosts(posts) {
  return Object.entries(SPREAD).flatMap(([platform, spreadKeys]) => {
    const keys = ['avg_view_pct', ...spreadKeys];
    const read = posts.filter((p) => p.platform === platform && !p.sample && !p.trial && keys.some((k) => Number.isFinite(p.calc[k])));
    const all = Object.fromEntries(keys.map((k) => [k, read.map((p) => p.calc[k]).filter(Number.isFinite)]));
    return read.map((p) => {
      const placesOf = (names) => names.filter((k) => Number.isFinite(p.calc[k]) && all[k].length >= MIN_RANKED).map((k) => placeOf(p.calc[k], all[k]));
      const [watched] = placesOf(['avg_view_pct']);
      const spread = placesOf(spreadKeys);
      const s = spread.length ? spread.reduce((sum, x) => sum + x, 0) / spread.length : undefined;
      return { ...p, score: watched !== undefined && s !== undefined ? 0.6 * watched + 0.4 * s : watched ?? s ?? 0.5 };
    });
  });
}

/** Clearly better (or worse) than his other videos on one platform, and not clearly the opposite on the other. */
function standsApart(scored, key, name, up) {
  const leaders = Object.keys(SPREAD).map((platform) => {
    const here = scored.filter((p) => p.platform === platform);
    const [rest, mine] = [false, true].map((own) => here.filter((p) => (p[key] === name) === own).map((p) => p.score));
    return claim(rest, mine, { decimals: 2 }).leader; // 1 = these videos, 0 = the others
  });
  return leaders.includes(up ? 1 : 0) && !leaders.includes(up ? 0 : 1);
}

function groupWeights(scored, key, minPosts) {
  const groups = {};
  for (const p of scored) if (p[key]) (groups[p[key]] ??= []).push(p.score);
  return Object.entries(groups).map(([name, xs]) => {
    const n = xs.length;
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const ready = n >= minPosts;
    const weight = ready && standsApart(scored, key, name, mean > 0.5) ? Math.min(MAX_UP, Math.max(MAX_DOWN, 1 + (mean - 0.5) * 1.5 * (n / (n + SHRINK)))) : 1;
    return { name, n, mean: Math.round(mean * 100) / 100, weight: Math.round(weight * 100) / 100, ready };
  }).sort((a, b) => b.mean - a.mean);
}

export function computeLearning(db, settings) {
  const minPosts = Math.max(settings.analytics.minPostsForComparison, CLAIM_PER_SIDE);
  const scored = scorePosts(scorable(publishedPosts(db, 72)));
  const seriesNames = Object.fromEntries(settings.series.map((s) => [s.name, s.id]));
  const withIds = scored.map((p) => ({ ...p, seriesId: seriesNames[p.series] ?? p.series }));
  const series = groupWeights(withIds, 'seriesId', minPosts);
  const hooks = groupWeights(withIds, 'hookAngle', minPosts);
  return {
    computedAt: nowIso(),
    rule: CLAIM_METHOD,
    mark: dataMark(db),
    scoredPosts: scored.length,
    minPosts,
    seriesWeights: Object.fromEntries(series.filter((s) => s.ready).map((s) => [s.name, s.weight])),
    series,
    hooks,
    method: 'Place within platform at ~72 h, each number among all posts that have it (60 % retention, 40 % shares/saves per 1k); equal posts share the middle place; Trial Reels and posts with an unknown audience left out; a series moves only with 8 videos and a clear difference; weights shrunk by n/(n+5), capped 0.6–1.5×.',
  };
}

export function getLearningState(db) {
  return parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', STATE_KEY)?.value_json, null);
}

/** The stored state while the method and the numbers are the same, else worked out now and not stored. */
export function currentLearning(db, settings) {
  const stored = getLearningState(db);
  if (!stored) return null;
  return stored.rule === CLAIM_METHOD && stored.mark === dataMark(db) ? stored : computeLearning(db, settings);
}

const moves = (s) => s.ready && (s.weight >= 1.15 || s.weight <= 0.85);

/** The learning log, without a guess about a series or a hook kind that today's numbers no longer bear out. His own verdicts stay. */
export function shownLog(rows, state) {
  const moved = (kind, list = []) => list.filter(moves).map((s) => `${kind}:${s.name}:${s.weight > 1}`);
  const holds = new Set([...moved('series', state?.series), ...moved('hook', state?.hooks)]);
  return rows.filter((row) => {
    const guess = row.status === 'hypothesis' && row.evidence.find((e) => /^(series|hook):/.test(e?.key));
    return !guess || holds.has(`${guess.key}:${guess.up}`);
  });
}

/** Recompute, store, and record clear patterns in the learning log as hypotheses. */
export function updateLearning(db, settings) {
  const state = computeLearning(db, settings);
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', STATE_KEY, JSON.stringify(state), nowIso());
  const notes = [];
  for (const s of state.series.filter(moves)) {
    notes.push({ key: `series:${s.name}`, up: s.weight > 1, title: `Series "${s.name}" is ${s.weight > 1 ? 'above' : 'below'} your average`, pattern: `Across ${s.n} posts its mean within-platform score is ${s.mean} (0.5 = your average). The calendar now picks it ${s.weight}× as readily. Re-check after more posts.` });
  }
  const logged = db.all('SELECT id, status, evidence_json FROM learning_log');
  for (const n of notes) {
    const existing = logged.find((l) => parseJson(l.evidence_json, []).some((e) => e?.key === n.key));
    if (existing && existing.status !== 'hypothesis') continue; // your verdict (supported/refuted/retired) is never overwritten
    upsertLearning(db, { id: existing?.id ?? null, title: n.title, pattern: n.pattern, evidence: [{ key: n.key, up: n.up, at: state.computedAt, scoredPosts: state.scoredPosts, method: CLAIM_METHOD }], status: 'hypothesis' });
  }
  db.audit('system', 'learning.update', null, { scoredPosts: state.scoredPosts, weights: state.seriesWeights });
  return state;
}

/** Time and money per video and per result (last `days` days). */
export function efficiency(db, { days = 30 } = {}) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const approvals = db.all("SELECT content_id, minutes_spent FROM approvals WHERE decision = 'approved' AND created_at >= ? ORDER BY created_at", since);
  // A video approved again after a change is still one video. Its minutes are the ones he wrote last.
  const written = new Map();
  for (const a of approvals) written.set(a.content_id, Number.isFinite(a.minutes_spent) ? a.minutes_spent : written.get(a.content_id) ?? null);
  const timed = [...written.values()].filter((m) => m !== null);
  const cost = db.get('SELECT COALESCE(SUM(COALESCE(actual_usd, estimated_usd)), 0) AS usd FROM cost_ledger WHERE at >= ?', since).usd;
  const views = db.all(
    `SELECT p.platform, MAX(o.value) AS v FROM posts p JOIN metric_observations o ON o.post_id = p.id AND o.metric = 'views'
     WHERE p.published_at >= ? GROUP BY p.id`, since
  );
  const byPlatform = Object.fromEntries(['youtube', 'instagram'].map((pl) => [pl, views.filter((v) => v.platform === pl).reduce((a, b) => a + b.v, 0)]));
  const minutes = timed.reduce((a, b) => a + b, 0);
  return {
    days,
    approvedVideos: written.size,
    timedVideos: timed.length,
    avgMinutesPerVideo: timed.length ? Math.round(minutes / timed.length) : null,
    totalMinutes: minutes,
    costUsd: Math.round(cost * 100) / 100,
    costPerVideo: written.size ? Math.round((cost / written.size) * 100) / 100 : null,
    views: byPlatform,
    minutesPer1kViews: Object.fromEntries(Object.entries(byPlatform).map(([pl, v]) => [pl, v && minutes ? Math.round((minutes / v) * 1000 * 10) / 10 : null])),
    note: 'Views are each platform\'s own definition and are never added together.',
  };
}

