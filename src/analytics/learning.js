// Experiments, dashboard summary and the weekly report. Comparisons are always within one
// platform, at the same post age, among ordinary posts, with explicit sample sizes and uncertainty; a side is called
// better only by the one rule of public/v5/core/claim.js.
import { calculated, CALCULATED_LABELS } from './metrics.js';
import { judge } from './verdict.js';
import { CLAIM_METHOD, CLAIM_PER_SIDE, claim, median } from '../../public/v5/core/claim.js';
import { snapshotsAt, unavailableForPublished } from './collect.js';
import { buildOutcomes } from './outcome-cohorts.js';
import { audienceOf, comparable, excludedLines, pickSides, trialType } from './evidence.js';
import { spendSummary } from '../core/costs.js';
import { detectedVariant, isDetected, minPerArm, VARIANT_LABELS } from '../learning/experiments-live.js';
import { metricFor, questionOf, sidesOf } from '../learning/own-questions.js';
import { loadSettings } from '../core/settings.js';
import { sideName } from '../../public/v5/features/learned/tries.model.js'; // pure: a side in words ("under:45" is "Under 45 s")
import { OPENING_LABELS, openingTypeOf } from '../learning/opening-type.js';
import { TOPIC_LABELS, topicTypeOf } from '../learning/topic-type.js';
import { addDaysToDateStr, localDate, localTime, localWeekday, newId, nowIso, parseJson } from '../core/util.js';
import { notFound, invalid } from '../core/errors.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { opensWithHook } from '../content/spoken-opening.js';

// Every platform he publishes to is read, each on its own (Facebook was left out until 19 Oct 2026).
const PLATFORMS = Object.freeze(['youtube', 'instagram', 'facebook']);
/** The hook angle a video chose, or null for a recording-first video (its hook angles are made up, not chosen). */
export const hookAngleOf = (pkg) => (isRecordingOrigin(pkg) || !opensWithHook(pkg) ? null : pkg?.hooks?.[pkg.recommendedHook]?.angle ?? null);
const HOOK_EXPERIMENTS = ['hook_angle', 'hook_style']; // about how it opens: void once it opens another way

// The package fields the post list reads, in the order of the array the query returns (broken JSON gives none, as {} did).
const USED_PACKAGE_PATHS = ['$.topic.series', '$.generation.method', '$.generation.provider', '$.recommendedHook', '$.hooks', '$.scenes[0].narration', '$.experiment', '$.hookChoice', '$.presenter.mode', '$.platforms.youtube.title', '$.takePlan.lines', '$.takePlan.wordCuts', '$.takePlan.takeExcludes'];
const usedPackage = (text) => {
  if (!text) return {};
  const [series, method, provider, recommendedHook, hooks, narration, experiment, hookChoice, presenterMode, ytTitle, takeLines, wordCuts, takeExcludes] = JSON.parse(text);
  return { topic: { series }, generation: { method, provider }, recommendedHook, hooks, scenes: [{ narration }], experiment, hookChoice, presenter: { mode: presenterMode }, platforms: { youtube: { title: ytTitle } }, takePlan: { wordCuts: wordCuts ?? undefined, takeExcludes: takeExcludes ?? undefined, lines: takeLines } };
};

/** Published posts with their package facts and a snapshot at `ageHours`. */
export function publishedPosts(db, ageHours = 72) {
  // The readings and the unavailable rows of every post come in one statement each, and only the used parts of each package.
  const snapshots = snapshotsAt(db, ageHours);
  const unavailable = unavailableForPublished(db);
  return db
    .all(
      `SELECT p.*, c.series, c.pillar, c.title, c.sample, r.duration_s, r.tts_provider,
         CASE WHEN json_valid(v.package_json) THEN json_extract(v.package_json, ${USED_PACKAGE_PATHS.map((x) => `'${x}'`).join(', ')}) END AS package_used
       FROM posts p JOIN content_items c ON c.id = p.content_id JOIN content_versions v ON v.id = p.version_id
       LEFT JOIN approvals a ON a.id = p.approval_id LEFT JOIN renders r ON r.id = a.render_id
       WHERE p.state = 'published' ORDER BY p.published_at DESC`
    )
    .map((p) => {
      const pkg = usedPackage(p.package_used);
      const snap = snapshots.get(p.id) ?? { values: {}, meta: {}, bottoms: {} };
      return {
        id: p.id, contentId: p.content_id, platform: p.platform, title: p.title, series: pkg.topic?.series ?? p.series, pillar: p.pillar,
        durationSeconds: p.duration_s, durationBucket: p.duration_s ? (p.duration_s < 30 ? '<30s' : p.duration_s < 45 ? '30–45s' : '45s+') : 'unknown',
        hookAngle: hookAngleOf(pkg), opening: OPENING_LABELS[openingTypeOf(pkg)],
        experiment: HOOK_EXPERIMENTS.includes(pkg.experiment?.variable) && !opensWithHook(pkg) ? null : pkg.experiment ?? null, mode: p.mode, url: p.remote_url,
        // E3 (outcome-cohorts.js): the hook record of the published version, and the Instagram trial label.
        hookChoice: opensWithHook(pkg) ? pkg.hookChoice ?? null : null, trial: p.platform === 'instagram' ? trialType(p.options_json) : null,
        // Whose audience it was (evidence.js): only 'ordinary' posts are held against each other.
        audience: audienceOf({ platform: p.platform, options: p.options_json, mode: p.mode }),
        // Who spoke (why-views.js speakerOf), for the experiments that read it from the video itself.
        presenterMode: pkg.presenter?.mode ?? null, ttsProvider: p.tts_provider ?? null,
        // What his own questions read (own-questions.js).
        // The first line he kept: a sentence he cut on Edit is not heard.
        firstLine: pkg.takePlan?.lines?.find((l) => l.status === 'kept')?.text ?? pkg.scenes?.[0]?.narration ?? null,
        ytTitle: pkg.platforms?.youtube?.title ?? null,
        publishedAt: p.published_at, raw: snap.values, rawMeta: snap.meta, bottoms: snap.bottoms, calc: calculated(p.platform, snap.values, p.duration_s, snap.bottoms), sample: Boolean(p.sample),
        unavailable: unavailable.get(p.id) ?? [],
      };
    });
}

const MIN_MEDIAN_VIEWS = 5;

function primaryValue(post, metric) {
  return post.calc[metric] ?? post.raw[metric];
}

/** Per platform: each side's videos and middle value, and what can be said. `posts` carry their side in `experiment.variant`. */
export function compareSides(posts, { variants, need, atHours, metricOn, nameOf = (v) => v }) {
  const byPlatform = {};
  for (const platform of PLATFORMS) {
    const on = posts.filter((p) => p.platform === platform);
    const metric = metricOn(on);
    if (!on.some((p) => Number.isFinite(primaryValue(p, metric)))) continue;
    // One list for all that is said here: the videos that may stand for each side (evidence.js), each once.
    const sides = pickSides(on, { variants, sideOf: (p) => p.experiment.variant, metric, valueOf: (p) => primaryValue(p, metric) });
    const arms = sides.arms.map(({ variant, posts: mine }) => {
      const values = mine.map((p) => primaryValue(p, metric));
      return { variant, n: mine.length, median: median(values), values };
    });
    const leftOut = sides.excluded.noNumber;
    const judged = judge(arms, metric, { need, nameOf });
    const { interval, pBetter, description } = judged;
    let { verdict } = judged;
    const missing = leftOut ? [`${leftOut === 1 ? '1 post is' : `${leftOut} posts are`} not counted: no number from about ${atHours} hours after posting.`] : [];
    verdict = { ...verdict, text: [verdict.text, ...missing, ...excludedLines(sides.excluded)].join(' ') };
    const seriesMix = arms.map((a) => `${nameOf(a.variant)}: ${[...new Set(on.filter((p) => p.experiment.variant === a.variant).map((p) => p.series))].join('/') || '—'}`);
    byPlatform[platform] = { metric, arms: arms.map(({ values, ...rest }) => rest), leftOut, excluded: sides.excluded, interval, pBetter, description, verdict, confounders: [`Series per variant — ${seriesMix.join('; ')}`, 'Posting day/time and the news cycle differ between posts.', 'Platform distribution changes over time; small samples swing easily.'] };
  }
  return byPlatform;
}

/** What the numbers change with: a reading added or taken away, a post published or changed. */
export const dataMark = (db) => Object.values(db.get(`SELECT (SELECT COALESCE(MAX(id), 0) FROM metric_observations) AS top, (SELECT COUNT(*) FROM metric_observations) AS readings,
  (SELECT COUNT(*) FROM posts WHERE state = 'published') AS published, (SELECT MAX(updated_at) FROM posts) AS changed`)).join(':');

/** An experiment's result worked out from today's numbers; nothing is written. `cache` shares the post lists between calls. */
function experimentResult(db, exp, cache = new Map()) {
  const variants = parseJson(exp.variants_json, []);
  // A detected experiment (src/learning/experiments-live.js) reads each published video's own variant (who spoke,
  // problem-fix or news); any other, the variant its script was given.
  const detected = isDetected(exp);
  // A question he asked his own videos (own-questions.js): its sides and its number are read per video and per platform.
  const own = questionOf(exp.variable);
  const all = cache.get(exp.compare_at_hours) ?? publishedPosts(db, exp.compare_at_hours);
  cache.set(exp.compare_at_hours, all);
  const posts = own
    ? sidesOf(all, own.key, { timeZone: loadSettings(db).settings.publishing.timezone, variants }).posts
    : all
      .map((p) => {
        if (!detected) return p;
        const variant = detectedVariant(exp, p);
        return { ...p, experiment: variant ? { id: exp.id, variable: exp.variable, variant } : null };
      })
      .filter((p) => p.experiment?.id === exp.id);
  const byPlatform = compareSides(posts, { variants, need: minPerArm(exp), atHours: exp.compare_at_hours, metricOn: own ? (on) => metricFor(own, on, variants) : () => exp.primary_metric, nameOf: own ? sideName : (v) => VARIANT_LABELS[v] ?? v });
  return { analyzedAt: nowIso(), metric: exp.primary_metric, atHours: exp.compare_at_hours, platforms: byPlatform, postsConsidered: posts.length, method: CLAIM_METHOD, mark: dataMark(db) };
}

export function analyzeExperiment(db, experimentId) {
  const exp = db.get('SELECT * FROM experiments WHERE id = ?', experimentId);
  if (!exp) throw notFound('Experiment');
  const result = experimentResult(db, exp);
  db.run("UPDATE experiments SET result_json = ?, status = CASE WHEN status = 'planned' AND ? > 0 THEN 'running' ELSE status END, updated_at = ? WHERE id = ?", JSON.stringify(result), result.postsConsidered, nowIso(), experimentId);
  return result;
}

/**
 * A stored result as it may be told: kept while the method and the numbers are the same, else worked out again (an older
 * method named leaders this one would not). The row stays as it is; an experiment never read stays without a result.
 */
export function currentResult(db, row, cache = new Map()) {
  const stored = parseJson(row.result_json, null);
  if (!stored) return null;
  if (!cache.has('mark')) cache.set('mark', dataMark(db));
  if (stored.method === CLAIM_METHOD && stored.mark === cache.get('mark')) return stored;
  try {
    return experimentResult(db, row, cache);
  } catch (err) {
    console.warn(`[results] experiment ${row.id} could not be worked out again: ${err.message}`);
    return null;
  }
}

export function createExperiment(db, input) {
  const { name, hypothesis, variable, variants: written, primary_metric: metric, compare_at_hours: at = 72, min_posts_per_arm: asked = 4 } = input ?? {};
  // At least two videos a side: one video has no spread. What is said needs 8 a side in any case (core/claim.js).
  const min = Math.max(2, Math.round(Number(asked) || 4));
  if (!name || !hypothesis || !variable) throw invalid('An experiment needs a name, a hypothesis written in advance and one variable');
  const variants = Array.isArray(written) ? written.map((v) => String(v).trim().slice(0, 40)) : [];
  if (variants.length !== 2 || variants.includes('') || variants[0] === variants[1]) throw invalid('An experiment compares exactly two different sides. Write two, with a comma between them.');
  if (!Object.keys(CALCULATED_LABELS).includes(metric) && !['views', 'reach', 'shares', 'saved', 'follows', 'subscribersGained', 'averageViewPercentage'].includes(metric)) throw invalid('Unknown primary metric');
  const id = newId('exp');
  db.run('INSERT INTO experiments (id, name, hypothesis, variable, variants_json, primary_metric, compare_at_hours, min_posts_per_arm, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, String(name).slice(0, 120), String(hypothesis).slice(0, 600), String(variable).slice(0, 60), JSON.stringify(variants), metric, Number(at), Number(min), 'planned', nowIso(), nowIso());
  return db.get('SELECT * FROM experiments WHERE id = ?', id);
}

/** The middle number of each group, over the posts that may stand in one (evidence.js comparable). */
function groupMedians(posts, key, metric) {
  const groups = {};
  for (const p of comparable(posts, metric)) {
    const k = `${p.platform} · ${p[key] ?? '—'}`;
    (groups[k] ??= []).push(primaryValue(p, metric));
  }
  return Object.entries(groups).map(([group, xs]) => ({ group, n: xs.length, median: median(xs) })).sort((a, b) => b.median - a.median);
}

/**
 * Latest views observation per post, in one query. For Facebook, `views` (fb_reels_total_plays) is
 * preferred; `plays` (blue_reels_play_count) is used as a fallback when `views` is absent.
 * Returns Map(postId → { value, at, source }), null entry omitted when no observation exists.
 */
function latestViewsMany(db, posts) {
  if (!posts.length) return new Map();
  const ids = posts.map((p) => p.id);
  const rows = db.all(
    `SELECT post_id, metric, value, collected_at, source FROM metric_observations
     WHERE post_id IN (${ids.map(() => '?').join(',')}) AND metric IN ('views', 'plays')
     ORDER BY collected_at DESC, id DESC`,
    ...ids
  );
  // Per post: prefer newest 'views'; keep newest 'plays' only as a fallback when no 'views' exists.
  const best = new Map();
  for (const r of rows) {
    const cur = best.get(r.post_id);
    if (!cur) {
      best.set(r.post_id, { value: r.value, at: r.collected_at, source: r.source, _hasViews: r.metric === 'views' });
    } else if (!cur._hasViews && r.metric === 'views') {
      // Upgrade from plays fallback to views even if the views row is older (views is preferred).
      best.set(r.post_id, { value: r.value, at: r.collected_at, source: r.source, _hasViews: true });
    }
  }
  return new Map([...best].map(([id, { _hasViews: _, ...rest }]) => [id, rest]));
}

export function dashboardSummary(db, settings) {
  const posts = publishedPosts(db, 72);
  const latestViews = latestViewsMany(db, posts);
  // Attach the newest views observation to every post (null when none exists).
  const postsWithLatest = posts.map((p) => ({ ...p, latest: latestViews.get(p.id) ?? null }));

  const withData = postsWithLatest.filter((p) => Object.keys(p.raw).length);
  const metric = 'avg_view_pct';
  const rankable = (platform) => comparable(withData.filter((p) => p.platform === platform), metric).sort((a, b) => b.calc[metric] - a.calc[metric]);
  const ranks = Object.fromEntries(PLATFORMS.map((pl) => {
    const r = rankable(pl);
    return [pl, r.length >= 4 ? { top: r.slice(0, 3), bottom: r.slice(-3).reverse() } : { top: [], bottom: [], note: `Need at least 4 ${pl} posts with 72h data to rank (have ${r.length}).` }];
  }));

  // Per-platform latest-views summary: counts, median, last collected and the highest-views post.
  // Platforms are never compared directly (each defines "views" differently).
  const viewsByPlatform = Object.fromEntries(PLATFORMS.map((pl) => {
    // One entry per video: a video published again as a new version counts once, by its newest version (publishedPosts is newest first).
    const seen = new Set();
    const plPosts = postsWithLatest.filter((p) => p.platform === pl && !seen.has(p.contentId) && seen.add(p.contentId));
    const withViews = plPosts.filter((p) => p.latest !== null && Number.isFinite(p.latest.value));
    const values = withViews.map((p) => p.latest.value);
    const sorted = [...withViews].sort((a, b) => b.latest.value - a.latest.value);
    const lastCollectedAt = withViews.length ? withViews.map((p) => p.latest.at).sort().at(-1) : null;
    return [pl, {
      posts: plPosts.length,
      withViews: withViews.length,
      median: median(values),
      lastCollectedAt,
      top: sorted[0] ? { title: sorted[0].title, views: sorted[0].latest.value } : null,
      n: withViews.length,
    }];
  }));

  const attempts = db.get("SELECT COUNT(*) AS total, SUM(CASE WHEN outcome IN ('published', 'uploaded_private', 'scheduled_remote') THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) AS failed FROM publish_attempts WHERE started_at >= ?", new Date(Date.now() - 30 * 86400_000).toISOString());
  const cache = new Map();
  return {
    generatedAt: nowIso(),
    note: 'Metrics are compared only within a platform at ~72 h after publishing. YouTube, Instagram and Facebook define "views" differently and are never summed.',
    // hookChoice is for buildOutcomes (it reads `posts`, not this list): no screen reads it per post, so it stays out of the payload.
    // Results (ui=3) compares topic kinds per video and leaves trial reels out, so it needs `topic` and `trial`.
    posts: postsWithLatest.map(({ unavailable, hookChoice: _hookChoice, ...p }) => ({ ...p, topic: TOPIC_LABELS[topicTypeOf(p)] ?? null, unavailableCount: unavailable.length, unavailable: unavailable.slice(0, 20) })),
    viewsByPlatform,
    outcomes: buildOutcomes(db, posts),
    byPlatform: groupMedians(withData, 'platform', metric),
    bySeries: groupMedians(withData, 'series', metric),
    byPillar: groupMedians(withData, 'pillar', metric),
    byDuration: groupMedians(withData, 'durationBucket', metric),
    byHook: groupMedians(withData, 'hookAngle', metric),
    // Views mean different things on each platform, so each platform's rows stay together (best first inside each).
    byTopic: groupMedians(withData.map((p) => ({ ...p, topic: TOPIC_LABELS[topicTypeOf(p)] })).filter((p) => p.topic), 'topic', 'views')
      .sort((x, y) => PLATFORMS.indexOf(x.group.split(' · ')[0]) - PLATFORMS.indexOf(y.group.split(' · ')[0])),
    // Only Instagram reports a skip rate; the opening fewest people skip comes first.
    byOpening: groupMedians(withData.filter((p) => p.opening), 'opening', 'skip_rate').reverse(),
    ranks,
    experiments: db.all('SELECT * FROM experiments ORDER BY created_at DESC LIMIT 20').map((e) => ({ ...e, variants: parseJson(e.variants_json, []), result: currentResult(db, e, cache) })),
    // `idea`: a video idea was made from this question before, so no screen offers to make a second one.
    audienceQuestions: db.all(`SELECT id, platform, author, text, published_at,
        EXISTS(SELECT 1 FROM topics t WHERE t.origin = 'audience_question' AND CASE WHEN json_valid(t.demand_json) THEN json_extract(t.demand_json, '$.commentId') END = comments.id) AS idea
      FROM comments WHERE category = 'question' AND status IN ('new', 'drafted') ORDER BY fetched_at DESC LIMIT 15`),
    nextTopics: db.all("SELECT id, title, pillar, score, label FROM topics WHERE status = 'candidate' ORDER BY score DESC LIMIT 8"),
    costs: spendSummary(db, settings.publishing.timezone),
    reliability: { attempts30d: attempts.total ?? 0, succeeded: attempts.ok ?? 0, failed: attempts.failed ?? 0, failedJobs7d: db.get("SELECT COUNT(*) AS n FROM jobs WHERE status = 'failed' AND updated_at >= ?", new Date(Date.now() - 7 * 86400_000).toISOString()).n },
    calculatedLabels: CALCULATED_LABELS,
  };
}

// The weekly report is read by the owner, so it is written in simple words.
const PLATFORM_NAMES = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const ACCOUNT_WORDS = Object.freeze({ connected: 'connected', disconnected: 'not connected' });
const platformName = (platform) => PLATFORM_NAMES[platform] ?? platform;

function seriesOf(group) {
  const [platform, ...rest] = group.split(' · ');
  const series = rest.join(' · ');
  const named = series !== '—';
  return { platform: platformName(platform), series: named ? series : 'videos with no series', named };
}

/** Per platform, only when clearly apart: the series watched longest (against the next) and shortest (against the one above). */
function watchedClaims(posts) {
  // A share of 0 is a platform that has not counted yet: no reading is not zero.
  const watched = comparable(posts.filter((p) => p.calc.avg_view_pct > 0), 'avg_view_pct');
  return PLATFORMS.flatMap((platform) => {
    const groups = [...Map.groupBy(watched.filter((p) => p.platform === platform), (p) => p.series ?? '—')]
      .map(([series, list]) => ({ group: `${platform} · ${series}`, values: list.map((p) => p.calc.avg_view_pct) }))
      .filter((g) => g.values.length >= CLAIM_PER_SIDE)
      .sort((a, b) => median(b.values) - median(a.values));
    if (groups.length < 2) return [];
    const ahead = (a, b) => claim(b.values, a.values).leader === 1;
    const [best, next] = groups;
    const [over, worst] = groups.slice(-2);
    return [
      ...(ahead(best, next) ? [{ most: true, first: best, second: next }] : []),
      ...(ahead(over, worst) ? [{ most: false, first: worst, second: over }] : []),
    ];
  });
}

const share = (values) => Math.round(median(values)) || 'less than 1';
function watchedLine({ most, first, second }) {
  const [a, b] = [seriesOf(first.group), seriesOf(second.group)];
  return `On ${a.platform}, people watched ${most ? 'more' : 'less'} of ${a.series} than of ${b.series}: typical video ${share(first.values)}% against ${share(second.values)}% (${first.values.length} and ${second.values.length} videos), after 3 days.`;
}

const TOO_EARLY_SERIES = `Too early to tell which series holds people better. It takes ${CLAIM_PER_SIDE} videos in each of two series on one platform, and a clear difference between them.`;

// What a report saved before this rule claimed: from three posts a side, or "likely better" from four or five.
const OLD_CLAIMS = [/^- (Experiment|Your test) "/, /people watched the (most|least) of/, /kept people watching/, /^- Highest median avg/, /^- Lowest: /,
  /^\d\. Make one more .* and (look again|re-check)/];
const OLD_NOTE = '- This is an older report: what it said was better is left out, because the app now asks for more proof.';

/** A saved weekly report as it may be read today. The stored row is not changed. */
export function shownReport(row) {
  if (row.kind !== 'weekly' || parseJson(row.data_json, {})?.method === CLAIM_METHOD) return row;
  const lines = String(row.body_md).split('\n');
  const kept = lines.filter((line) => !OLD_CLAIMS.some((claimed) => claimed.test(line)));
  if (kept.length === lines.length) return row;
  const at = kept.indexOf('## What appears to be working') + 1;
  return { ...row, body_md: kept.toSpliced(at || kept.length, 0, OLD_NOTE).join('\n') };
}

/** The saved recommendations, without the ones an older weekly report made from too little. */
export const shownRecommendations = (rows) => rows.filter((r) => !(r.kind === 'weekly' && /^Make one more .* and (look again|re-check)/.test(r.body) && parseJson(r.evidence_json, {})?.method !== CLAIM_METHOD));

export function weeklyReport(db, settings, now = new Date()) {
  const tz = settings.publishing.timezone;
  const end = localDate(now, tz);
  const start = addDaysToDateStr(end, -6);
  const summary = dashboardSummary(db, settings);
  const weekPosts = summary.posts.filter((p) => localDate(new Date(p.publishedAt), tz) >= start);
  const withData = weekPosts.filter((p) => Object.keys(p.raw).length);
  const planned = db.get('SELECT COUNT(*) AS n FROM calendar_slots WHERE date BETWEEN ? AND ?', start, end).n;
  const failedJobs = db.all("SELECT type, last_error FROM jobs WHERE status = 'failed' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 10", new Date(now.getTime() - 7 * 86400_000).toISOString());
  const accounts = db.all('SELECT platform, status, last_error FROM accounts');
  const nextWeek = db.all("SELECT date, title, series, pillar, experiment_json FROM calendar_slots WHERE date BETWEEN ? AND ? ORDER BY date", addDaysToDateStr(end, 1), addDaysToDateStr(end, 7));
  const clear = watchedClaims(summary.posts);

  const working = [];
  const improve = [];
  const actions = [];
  let strength = 'insufficient';
  if (!withData.length) {
    working.push('No video posted this week has numbers from after 3 days yet, so this report cannot say what worked. It only covers what was made and what went wrong.');
  } else {
    const ahead = clear.filter((c) => c.most);
    const counted = withData.length === 1 ? '1 post has' : `${withData.length} posts have`;
    working.push(...(ahead.length ? ahead.map(watchedLine) : [`${counted} numbers so far.`, ...(clear.length ? [] : [TOO_EARLY_SERIES])]));
    improve.push(...clear.filter((c) => !c.most).map(watchedLine));
    if (clear.length) strength = 'weak';
    const best = ahead.length ? seriesOf(ahead[0].first.group) : null;
    if (best?.named) actions.push(`Make one more ${best.series} video next week and look again: one clear difference is a hint, not a rule.`);
  }
  for (const e of summary.experiments.filter((x) => x.result)) {
    for (const [pl, r] of Object.entries(e.result.platforms ?? {})) working.push(`Your test "${e.name}" on ${platformName(pl)}: ${r.verdict.text}`);
  }
  if (planned && weekPosts.length < planned) improve.push(`${weekPosts.length} of ${planned} planned posts went out.`);
  const demoNeeded = db.get("SELECT COUNT(*) AS n FROM calendar_slots WHERE date BETWEEN ? AND ? AND assets_needed LIKE 'Real screen recording%'", addDaysToDateStr(end, 1), addDaysToDateStr(end, 7)).n;
  if (demoNeeded) actions.push(`Screen recordings needed next week: ${demoNeeded}. Record them before their dates (see the calendar).`);
  if (accounts.some((a) => a.status !== 'connected') || !accounts.length) actions.push('Connect YouTube and Instagram, or add their numbers from a file, so next week\'s report has real numbers.');
  if (summary.audienceQuestions.length) actions.push(`Answer this question from a viewer in a video: "${summary.audienceQuestions[0].text.slice(0, 90)}".`);
  if (actions.length < 3) actions.push('Change only one thing a week: run the test you planned and leave the rest as it is.');
  if (actions.length < 3) actions.push('Look at the two weakest ideas in the calendar and swap them for stronger ones.');

  const spend = summary.costs;
  const lines = [
    `# Weekly report — ${start} to ${end}`,
    '',
    strength === 'insufficient' ? 'How sure this is: **not enough yet**. Do not change your plan because of this week alone.'
      : 'How sure this is: **a little**. These are hints, so try them again before you rely on them.',
    '',
    '## What appears to be working', ...working.map((w) => `- ${w}`),
    '', '## What needs improvement', ...(improve.length ? improve.map((w) => `- ${w}`) : ['- Nothing stands out yet.']),
    '', '## Three recommended actions', ...actions.slice(0, 3).map((a, i) => `${i + 1}. ${a}`),
    '', '## Next week\'s plan', ...(nextWeek.length ? nextWeek.map((s) => `- ${s.date} · ${s.series ?? s.pillar} · ${s.title}${s.experiment_json ? ` (test: ${parseJson(s.experiment_json).variable} is ${parseJson(s.experiment_json).variant})` : ''}`) : ['- Nothing is planned yet. Add it in the calendar.']),
    '', '## Costs, errors and integrations',
    `- Money spent: $${spend.today.toFixed(3)} today and $${spend.thisMonth.toFixed(2)} this month. Your limits: $${settings.budget.dailyUsd} a day, $${settings.budget.monthlyUsd} a month.`,
    `- Things that failed in the last 7 days: ${failedJobs.length}${failedJobs.length ? `. For example, ${failedJobs[0].type}: ${String(failedJobs[0].last_error).slice(0, 120)}` : ''}.`,
    ...(accounts.length ? accounts.map((a) => `- ${platformName(a.platform)}: ${ACCOUNT_WORDS[a.status] ?? a.status}${a.last_error ? ` (${a.last_error})` : ''}`)
      : ['- No account is connected. Videos can only be saved to this computer.']),
  ];
  const id = newId('rep');
  db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, 'weekly', start, end, lines.join('\n'), JSON.stringify({ strength, posts: weekPosts.length, withData: withData.length, method: CLAIM_METHOD }), nowIso());
  for (const a of actions.slice(0, 3)) {
    db.run('INSERT INTO recommendations (id, kind, title, body, evidence_json, strength, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('rec'), 'weekly', a.slice(0, 120), a, JSON.stringify({ reportId: id, method: CLAIM_METHOD }), strength, nowIso());
  }
  return { id, start, end, body: lines.join('\n') };
}

export function upsertLearning(db, { id = null, title, pattern, evidence = [], status = 'hypothesis' }) {
  if (!title || !pattern) throw invalid('A learning needs a title and the pattern');
  if (!['hypothesis', 'supported', 'refuted', 'retired'].includes(status)) throw invalid('Unknown status');
  if (status === 'supported' && evidence.length < 2) throw invalid('Mark a pattern "supported" only with at least two pieces of evidence (posts or experiments)');
  const now = nowIso();
  if (id) {
    db.run('UPDATE learning_log SET title = ?, pattern = ?, evidence_json = ?, status = ?, updated_at = ? WHERE id = ?', title, pattern, JSON.stringify(evidence), status, now, id);
    return db.get('SELECT * FROM learning_log WHERE id = ?', id);
  }
  const newIdValue = newId('learn');
  db.run('INSERT INTO learning_log (id, title, pattern, evidence_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newIdValue, String(title).slice(0, 120), String(pattern).slice(0, 1000), JSON.stringify(evidence.slice(0, 20)), status, now, now);
  return db.get('SELECT * FROM learning_log WHERE id = ?', newIdValue);
}

export const postingSlotLabel = (iso, tz) => `${localWeekday(new Date(iso), tz)} ${localTime(new Date(iso), tz)}`;
