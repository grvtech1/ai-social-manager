import { invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { windowOf } from './snapshots.js';
import { recordNumbers } from './manual-numbers.js';
import { recordTrackedNumbers } from './tracked-links.js';

const HOURS = [24, 72, 168];
export const windowFor = windowOf;
const EDITABLE = { youtube: ['shownInFeed', 'stayedPct'], instagram: ['skipRate'] };

// A check-in can display a nearby automated reading, but entry opens at the target age.
const MS_PER_HOUR = 3_600_000;
function postAge(publishedAt, now) {
  return (now - Date.parse(publishedAt)) / MS_PER_HOUR;
}
function currentCheckIn(age) {
  return HOURS.find(hours => age >= hours && age <= windowFor(hours)[1]) ?? null;
}
const METRICS = new Set([
  'views', 'shownInFeed', 'stayedToWatchPct', 'engagedViews', 'averageViewDuration', 'averageViewPercentage',
  'reach', 'reels_skip_rate', 'ig_reels_avg_watch_time', 'shares', 'saved',
]);

/** One post's rows that count at a check-in: inside its window, and a number typed for another check-in stays there. */
export function rowsAt(rows, hours) {
  const [from, to] = windowFor(hours);
  return rows.filter(row => {
    const ageHours = row.post_age_hours;
    if (!Number.isFinite(ageHours) || ageHours < from || ageHours > to || !Number.isFinite(row.value)) return false;
    // An automatic reading that came late counts for the age it was taken at.
    const asked = /^\d+h$/.test(row.snapshot_label ?? '') ? Number.parseInt(row.snapshot_label, 10) : hours;
    return asked === hours || (row.source !== 'manual_form' && ageHours > asked);
  });
}

// Rows arrive in saved order for manual readings and collection order for other sources.
// `metricSet` is the set of metrics to read; Compare keeps its own, outcome-cohorts.js passes a wider one.
export function buildCheckIns(rows, metricSet = METRICS) {
  return HOURS.map(hours => {
    const metrics = {};
    for (const row of rowsAt(rows, hours)) {
      if (!metricSet.has(row.metric)) continue;
      const ageHours = row.post_age_hours;
      const previous = metrics[row.metric];
      if (previous?.source === 'manual_form') continue;
      if (previous && row.source !== 'manual_form' && Math.abs(previous.ageHours - hours) <= Math.abs(ageHours - hours)) continue;
      metrics[row.metric] = { value: row.value, ageHours, source: row.source };
    }
    return { hours, metrics };
  });
}

export const trialType = options => {
  const trial = parseJson(options, {})?.trial;
  return ['MANUAL', 'SS_PERFORMANCE'].includes(trial) ? trial : null;
};

export function comparisonPosts(db) {
  return db.all(`
    SELECT p.id, p.platform, c.title, p.published_at, p.options_json, 0 AS tracked
      FROM posts p JOIN content_items c ON c.id = p.content_id
      WHERE p.platform IN ('youtube','instagram') AND p.state = 'published' AND p.published_at IS NOT NULL
    UNION ALL
    SELECT l.id, l.platform, COALESCE(NULLIF(l.title,''), l.remote_id), l.published_at, NULL, 1
      FROM tracked_links l WHERE l.platform IN ('youtube','instagram') AND l.published_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.platform = l.platform AND p.remote_id = l.remote_id
          AND p.state = 'published' AND p.published_at IS NOT NULL)
    ORDER BY published_at DESC, id
  `).map(row => ({
    id: row.id, title: row.title, platform: row.platform, publishedAt: row.published_at,
    trial: row.platform === 'instagram' ? trialType(row.options_json) : null, tracked: Boolean(row.tracked),
  }));
}

export function postComparison(db, left, right, now = Date.now()) {
  if (!left || !right || left === right) throw invalid('Choose two different posts.');
  const posts = comparisonPosts(db);
  const a = posts.find(post => post.id === left);
  const b = posts.find(post => post.id === right);
  if (!a || !b) throw notFound('Published post');
  if (a.platform !== b.platform) throw invalid('Choose two posts on the same platform.');
  const read = post => {
    const rows = db.all(`
      SELECT metric, value, post_age_hours, snapshot_label, source
      FROM metric_observations
      WHERE post_id = ? AND platform = ? AND metric != 'retention_curve'
      ORDER BY CASE WHEN source = 'manual_form' THEN id END DESC, collected_at DESC, id DESC
    `, post.id, post.platform);
    const age = postAge(post.publishedAt, now);
    return { windows: buildCheckIns(rows), currentHours: currentCheckIn(age), availableHours: HOURS.filter(hours => hours <= age) };
  };
  const aData = read(a);
  const bData = read(b);
  return {
    a: { ...a, currentHours: aData.currentHours, availableHours: aData.availableHours },
    b: { ...b, currentHours: bData.currentHours, availableHours: bData.availableHours },
    checkIns: HOURS.map((hours, index) => ({ hours, a: aData.windows[index].metrics, b: bData.windows[index].metrics })),
  };
}

/** Use the comparison's fixed check-ins for both types of post, even if reminder settings differ. */
export function saveComparisonNumbers(db, id, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Send the check-in numbers as a JSON object.');
  const { hours, readingAgeHours, values } = body;
  const post = comparisonPosts(db).find(item => item.id === id);
  if (!post) throw notFound('Published post');
  if (typeof hours !== 'number') throw invalid('The check-in must be a number of hours: 24, 72 or 168.');
  if (readingAgeHours !== undefined && typeof readingAgeHours !== 'number') throw invalid('Hours after posting must be a number.');
  const now = Date.now();
  const age = postAge(post.publishedAt, now);
  if (!HOURS.includes(hours) || !(age >= hours)) throw invalid('This check-in is not due yet.');
  if (readingAgeHours === undefined && hours !== currentCheckIn(age)) {
    throw invalid('Enter the post age when you got the reading for this past check-in.');
  }
  const observedAge = readingAgeHours === undefined ? age : readingAgeHours;
  const [from, to] = windowFor(hours);
  if (!Number.isFinite(observedAge) || observedAge < from || observedAge > to || observedAge > age) {
    throw invalid(`The reading must be from ${Number(from.toFixed(2))} to ${Number(to.toFixed(2))} hours after posting and cannot be in the future.`);
  }
  if (!values || Array.isArray(values) || typeof values !== 'object'
    || !Object.keys(values).length || Object.keys(values).some(key => !EDITABLE[post.platform].includes(key))) {
    throw invalid('Enter a comparison metric for this platform.');
  }
  if (Object.values(values).every(value => String(value ?? '').trim() === '')) throw invalid('Enter at least one number.');
  const label = `${hours}h`;
  const collectedAt = readingAgeHours === undefined ? new Date(now).toISOString()
    : new Date(Date.parse(post.publishedAt) + Math.round(observedAge * MS_PER_HOUR)).toISOString();
  const observation = { ageHours: observedAge, collectedAt, label };
  return post.tracked
    ? recordTrackedNumbers(db, id, { values }, observation)
    : recordNumbers(db, id, { label, values }, observation);
}
