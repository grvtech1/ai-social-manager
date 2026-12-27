// Learning loop: turn published results into planning weights, conservatively.
//  - Each post gets a 0..1 score = its percentile WITHIN its platform (retention 60 %,
//    shares/saves per 1k 40 %) at the ~72 h snapshot. Platforms are never mixed raw.
//  - A series or hook angle only moves the plan once it has `minPosts` scored posts, and the
//    effect is shrunk toward neutral (n / (n + 5)), so a lucky post cannot take over.
//  - Weights bias which idea the calendar picks next; the content mix stays yours.
import { publishedPosts, upsertLearning } from './learning.js';
import { nowIso, parseJson } from '../core/util.js';

const STATE_KEY = 'learning_state';
const SHRINK = 5;
const MAX_UP = 1.5;
const MAX_DOWN = 0.6;

function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (v) => (sorted.length < 2 ? 0.5 : sorted.filter((x) => x < v).length / (sorted.length - 1));
}

/** Score every published post with 72 h data (percentile within its platform). */
export function scorePosts(posts) {
  const scored = [];
  for (const platform of ['youtube', 'instagram']) {
    const own = posts.filter((p) => p.platform === platform && !p.sample);
    const retention = own.map((p) => p.calc.avg_view_pct).filter(Number.isFinite);
    const spreadKey = platform === 'youtube' ? 'shares_per_1k_views' : 'saved_per_1k_reach';
    const spread = own.map((p) => (platform === 'youtube' ? p.calc[spreadKey] : (p.calc.saved_per_1k_reach ?? 0) + (p.calc.shares_per_1k_reach ?? 0))).filter(Number.isFinite);
    const pr = percentiles(retention);
    const ps = percentiles(spread);
    for (const p of own) {
      const r = Number.isFinite(p.calc.avg_view_pct) ? pr(p.calc.avg_view_pct) : null;
      const sv = platform === 'youtube' ? p.calc[spreadKey] : (p.calc.saved_per_1k_reach ?? NaN) + (p.calc.shares_per_1k_reach ?? 0);
      const s = Number.isFinite(sv) ? ps(sv) : null;
      if (r === null && s === null) continue;
      const score = r !== null && s !== null ? 0.6 * r + 0.4 * s : r ?? s;
      scored.push({ ...p, score });
    }
  }
  return scored;
}

function groupWeights(scored, key, minPosts) {
  const groups = {};
  for (const p of scored) if (p[key]) (groups[p[key]] ??= []).push(p.score);
  return Object.entries(groups).map(([name, xs]) => {
    const n = xs.length;
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const ready = n >= minPosts;
    const weight = ready ? Math.min(MAX_UP, Math.max(MAX_DOWN, 1 + (mean - 0.5) * 1.5 * (n / (n + SHRINK)))) : 1;
    return { name, n, mean: Math.round(mean * 100) / 100, weight: Math.round(weight * 100) / 100, ready };
  }).sort((a, b) => b.mean - a.mean);
}

export function computeLearning(db, settings) {
  const minPosts = settings.analytics.minPostsForComparison;
  const scored = scorePosts(publishedPosts(db, 72));
  const seriesNames = Object.fromEntries(settings.series.map((s) => [s.name, s.id]));
  const withIds = scored.map((p) => ({ ...p, seriesId: seriesNames[p.series] ?? p.series }));
  const series = groupWeights(withIds, 'seriesId', minPosts);
  const hooks = groupWeights(withIds, 'hookAngle', minPosts);
  const readyHooks = hooks.filter((h) => h.ready);
  const preferredHookAngle = readyHooks.length >= 2 && readyHooks[0].mean - readyHooks.at(-1).mean >= 0.15 ? readyHooks[0].name : null;
  return {
    computedAt: nowIso(),
    scoredPosts: scored.length,
    minPosts,
    seriesWeights: Object.fromEntries(series.filter((s) => s.ready).map((s) => [s.name, s.weight])),
    series,
    hooks,
    preferredHookAngle,
    method: 'Percentile within platform at ~72 h (60 % retention, 40 % shares/saves per 1k); weights shrunk by n/(n+5), capped 0.6–1.5×.',
  };
}

export function getLearningState(db) {
  return parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', STATE_KEY)?.value_json, null);
}

/** Recompute, store, and record clear patterns in the learning log as hypotheses. */
export function updateLearning(db, settings) {
  const state = computeLearning(db, settings);
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', STATE_KEY, JSON.stringify(state), nowIso());
  const notes = [];
  for (const s of state.series.filter((x) => x.ready && (x.weight >= 1.15 || x.weight <= 0.85))) {
    notes.push({ key: `series:${s.name}`, title: `Series "${s.name}" is ${s.weight > 1 ? 'above' : 'below'} your average`, pattern: `Across ${s.n} posts its mean within-platform score is ${s.mean} (0.5 = your average). The calendar now picks it ${s.weight}× as readily. Re-check after more posts.` });
  }
  if (state.preferredHookAngle) {
    const h = state.hooks.find((x) => x.name === state.preferredHookAngle);
    notes.push({ key: `hook:${h.name}`, title: `"${h.name}" hooks lead so far`, pattern: `${h.n} posts, mean score ${h.mean}. The calendar prefers this angle when an idea offers it (except during a hook experiment week).` });
  }
  const logged = db.all('SELECT id, status, evidence_json FROM learning_log');
  for (const n of notes) {
    const existing = logged.find((l) => parseJson(l.evidence_json, []).some((e) => e?.key === n.key));
    if (existing && existing.status !== 'hypothesis') continue; // your verdict (supported/refuted/retired) is never overwritten
    upsertLearning(db, { id: existing?.id ?? null, title: n.title, pattern: n.pattern, evidence: [{ key: n.key, at: state.computedAt, scoredPosts: state.scoredPosts }], status: 'hypothesis' });
  }
  db.audit('system', 'learning.update', null, { scoredPosts: state.scoredPosts, weights: state.seriesWeights, hook: state.preferredHookAngle });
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

