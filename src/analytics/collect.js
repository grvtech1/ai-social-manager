// Snapshot collection and manual import. Never invents numbers: anything the API does not
// return is recorded as unavailable with the reason.
import { z } from 'zod';
import { youtubeAccessToken, youtubePlaybackLocationSplit, youtubeRetention, youtubeVideoMetrics } from '../publishing/youtube.js';
import { instagramInsights, instagramResolveShortcode, instagramToken } from '../publishing/instagram.js';
import { facebookReelInsights, facebookToken } from '../publishing/facebook.js';
import { getAccount } from '../publishing/oauth.js';
import { invalid, notFound } from '../core/errors.js';
import { hoursBetween, localDate, newId, nowIso, parseJson } from '../core/util.js';
import { createYoutubePublic } from '../research/youtube-public.js';
import { findPost } from './native-import.js';
import { loadSettings } from '../core/settings.js';
import { windowOf } from './snapshots.js';

function recordUnavailable(db, postId, platform, metric, reason) {
  db.run('INSERT OR REPLACE INTO metric_unavailable (post_id, platform, metric, reason, checked_at) VALUES (?, ?, ?, ?, ?)', postId, platform, metric, String(reason).slice(0, 300), nowIso());
}

function insertObservation(db, { postId, platform, metric, value, ageHours, label, source, importId = null, raw = null }) {
  db.run(
    'INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source, import_id, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    postId, platform, metric, value, nowIso(), ageHours, label, source, importId, raw ? JSON.stringify(raw) : null
  );
  db.run('DELETE FROM metric_unavailable WHERE post_id = ? AND metric = ?', postId, metric);
}

/** Public counts of your own YouTube videos with the Data API key (no channel connection needed), or null without a key. */
/**
 * The public-counts lookup: videos.batchGetStats first (its own quota bucket), the old videos.list call when the batch
 * call fails or answers with nothing. The batch call is new (Jun 2026) and unproven on his channel, so it must never
 * cost him the counts; the first fallback of a run is logged so a wrong endpoint does not stay invisible.
 */
export function withBatchFallback(yt, log = () => {}) {
  let said = false;
  return async (ids) => {
    try {
      const got = await yt.batchVideoStats(ids);
      if (got.length) return got;
    } catch (err) {
      if (!said) {
        said = true;
        log(`YouTube batch stats failed, using the normal call (${String(err?.message ?? err).slice(0, 120)})`, null, 'warn');
      }
    }
    return yt.videoStats(ids);
  };
}

async function keyedPublicStats({ db, secrets, settings, log = () => {} }) {
  if (!secrets?.has('youtube_api_key')) return null;
  const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
  // batchVideoStats uses its own quota bucket (10k/day, separate from the main pool) so it does not
  // compete with search, trending and competitor tracking calls. It returns views/likes/comments only
  // (no title) which is all that storePublicCounts needs.
  return withBatchFallback(yt, log);
}

/**
 * A YouTube post's public counts (views, likes, comments) stored as this snapshot's numbers, when the lookup can read
 * them: { got: the names stored, failed: the lookup's own error message or null }. A failing lookup never fails the
 * snapshot; it is logged and its reason kept by the caller. Numbers stored clear an earlier "nothing at all" note.
 */
async function storePublicCounts(db, { post, lookup, age, label, log = () => {} }) {
  if (!lookup) return { got: [], failed: null };
  let counts = null;
  try {
    counts = (await lookup([post.remote_id]))[0] ?? null;
  } catch (err) {
    const failed = String(err?.message ?? err).slice(0, 160);
    log(`YouTube public counts could not be read (${failed})`, null, 'warn');
    return { got: [], failed };
  }
  if (!counts) return { got: [], failed: null };
  const got = ['views', 'likes', 'comments'].filter((m) => Number.isFinite(counts[m]));
  for (const m of got) insertObservation(db, { postId: post.id, platform: 'youtube', metric: m, value: counts[m], ageHours: age, label, source: 'public_api' });
  if (got.length) db.run("DELETE FROM metric_unavailable WHERE post_id = ? AND metric = '*'", post.id);
  return { got, failed: null };
}

/**
 * One snapshot of a post's numbers. Without a connected account, a YouTube post still gets its
 * public counts when a Data API key is set (`publicStats` replaces that lookup in tests); the
 * rest is asked for in Analytics → Numbers due. A connected channel whose YouTube Analytics has no
 * rows yet (it lags by a day or more) also gets the public counts meanwhile.
 */
export async function collectSnapshot({ db, secrets, settings, postId, label = 'manual', log = () => {}, publicStats = null }) {
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  if (!post) throw notFound('Post');
  if (!post.published_at) return { skipped: 'not published' };
  const age = hoursBetween(post.published_at, new Date());
  const account = getAccount(db, post.platform);
  if (account.status !== 'connected') {
    const lookup = post.platform === 'youtube' ? publicStats ?? (await keyedPublicStats({ db, secrets, settings, log })) : null;
    const { got, failed } = await storePublicCounts(db, { post, lookup, age, label, log });
    if (got.length) {
      log(`YouTube ${label}: public counts (${got.join(', ')}) at ${age.toFixed(0)}h; watch time is entered in Analytics → Numbers due`);
      return { metrics: got.length, public: true };
    }
    recordUnavailable(db, postId, post.platform, '*', `${post.platform} not connected — enter the numbers in Analytics → Numbers due (or import a CSV)${failed ? `; the public counts could not be read: ${failed}` : ''}`);
    log(`${post.platform} not connected; marked metrics unavailable`, null, 'warn');
    return { unavailable: true };
  }
  if (post.platform === 'youtube') {
    const accessToken = await youtubeAccessToken({ db, secrets });
    const startDate = post.published_at.slice(0, 10);
    const endDate = new Date().toISOString().slice(0, 10);
    const values = await youtubeVideoMetrics({ accessToken, videoId: post.remote_id, startDate, endDate });
    if (!Object.keys(values).length) {
      // YouTube Analytics lags by a day or more: until it has rows, the public counts say how the video is doing.
      const { got, failed } = await storePublicCounts(db, { post, lookup: publicStats ?? (await keyedPublicStats({ db, secrets, settings, log })), age, label, log });
      if (got.length) {
        log(`YouTube ${label}: Analytics has no rows yet; public counts (${got.join(', ')}) at ${age.toFixed(0)}h`);
        return { metrics: got.length, public: true };
      }
      recordUnavailable(db, postId, 'youtube', '*', `YouTube Analytics returned no rows yet (data usually lags by a day or more)${failed ? `; the public counts could not be read: ${failed}` : ''}`);
      return { empty: true };
    }
    for (const [metric, value] of Object.entries(values)) insertObservation(db, { postId, platform: 'youtube', metric, value, ageHours: age, label, source: 'api' });
    // Traffic split by playback location (insightPlaybackLocationType).
    // Stored as individual traffic_LOCATION metrics so whyViews() can read them without a migration.
    // A null result (data not ready yet) is not an error — the split arrives when Analytics has rows.
    try {
      const split = await youtubePlaybackLocationSplit({ accessToken, videoId: post.remote_id, startDate, endDate });
      if (split) {
        for (const [loc, viewCount] of Object.entries(split)) {
          insertObservation(db, { postId, platform: 'youtube', metric: `traffic_${loc}`, value: viewCount, ageHours: age, label, source: 'api' });
        }
      }
    } catch (err) {
      log(`YouTube ${label}: playback location split unavailable (${String(err?.message ?? err).slice(0, 120)})`, null, 'warn');
    }
    try {
      const curve = await youtubeRetention({ accessToken, videoId: post.remote_id, startDate, endDate });
      if (curve.length) insertObservation(db, { postId, platform: 'youtube', metric: 'retention_curve', value: curve.length, ageHours: age, label, source: 'api', raw: curve });
      else recordUnavailable(db, postId, 'youtube', 'retention_curve', 'No retention data returned yet');
    } catch (err) {
      recordUnavailable(db, postId, 'youtube', 'retention_curve', err.message);
    }
    log(`YouTube ${label}: ${Object.keys(values).length} metrics at ${age.toFixed(0)}h`);
    return { metrics: Object.keys(values).length };
  }
  if (post.platform === 'facebook') {
    if (!/^\d+$/.test(String(post.remote_id ?? ''))) {
      recordUnavailable(db, postId, 'facebook', '*', 'This Facebook post has no Reel id the API can read — type its numbers in Analytics → Numbers due');
      return { unavailable: true };
    }
    const fb = await facebookToken({ secrets });
    const { values, unavailable } = await facebookReelInsights({ token: fb.page_token, version: settings.publishing.facebook.graphVersion, videoId: post.remote_id });
    for (const [metric, value] of Object.entries(values)) insertObservation(db, { postId, platform: 'facebook', metric, value, ageHours: age, label, source: 'api' });
    for (const [metric, reason] of Object.entries(unavailable)) recordUnavailable(db, postId, 'facebook', metric, reason);
    log(`Facebook ${label}: ${Object.keys(values).length} metrics, ${Object.keys(unavailable).length} unavailable`);
    return { metrics: Object.keys(values).length };
  }
  const t = await instagramToken({ db, secrets });
  if (!/^\d+$/.test(String(post.remote_id ?? ''))) {
    // Recorded by URL (manual or weekly-bundle post): look the shortcode up in your media list.
    const mediaId = await instagramResolveShortcode({ token: t.access_token, version: settings.publishing.instagram.graphVersion, userId: t.user_id, shortcode: post.remote_id }).catch(() => null);
    if (!mediaId) {
      recordUnavailable(db, postId, 'instagram', '*', "Could not find this Reel in the connected account's recent media (same account?) — import the Meta CSV instead");
      return { unavailable: true };
    }
    db.run('UPDATE posts SET remote_id = ?, updated_at = ? WHERE id = ?', mediaId, nowIso(), postId);
    log(`Instagram: matched the post URL to media ${mediaId}`);
  }
  const mediaId = db.get('SELECT remote_id FROM posts WHERE id = ?', postId).remote_id;
  const { values, unavailable } = await instagramInsights({ token: t.access_token, version: settings.publishing.instagram.graphVersion, mediaId });
  for (const [metric, value] of Object.entries(values)) insertObservation(db, { postId, platform: 'instagram', metric, value, ageHours: age, label, source: 'api' });
  for (const [metric, reason] of Object.entries(unavailable)) recordUnavailable(db, postId, 'instagram', metric, reason);
  db.run('INSERT OR REPLACE INTO metric_unavailable (post_id, platform, metric, reason, checked_at) VALUES (?, ?, ?, ?, ?)', postId, 'instagram', 'retention_curve', 'Instagram does not provide retention curves through the API', nowIso());
  log(`Instagram ${label}: ${Object.keys(values).length} metrics, ${Object.keys(unavailable).length} unavailable`);
  return { metrics: Object.keys(values).length };
}

// What is wrong with a line is said in plain words: the page shows it beside the line's number.
const NOT_A_NUMBER = 'The value must be a number, 0 or more.';
const NOT_A_DAY = 'Write the day as year-month-day, like 2026-12-20.';
const NO_LINK = 'The post column needs the link to the post.';
const LATER_DAY = 'This day is after today. Check the year.';
const LATER_TIME = 'This time is later than now. Check the day and time.';
const TOO_MANY_CELLS = 'This line has more cells than the first line. Write numbers without commas.';
const OPEN_QUOTE = 'This line has a quote that is never closed.';
// "1,200" or "1,00,000" cut in two by the table: the value and the cells after it read as one grouped number.
const CUT_NUMBER = /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?(,|$)/;

/** The cells of one line; a comma inside quotes stays in its cell. null: a quote is never closed. */
function cellsOf(text) {
  const parts = text.split('"');
  if (parts.length % 2 === 0) return null;
  return parts.map((part, i) => (i % 2 ? part.replaceAll(',', '\0') : part)).join('"').split(',').map((c) => c.replaceAll('\0', ',').trim().replace(/^"|"$/g, '').trim());
}
const importRow = z.object({
  platform: z.enum(['youtube', 'instagram', 'facebook'], { error: 'The platform must be youtube, instagram or facebook.' }),
  post: z.string({ error: NO_LINK }).trim().min(3, NO_LINK).max(300, NO_LINK),
  metric: z.string({ error: 'The metric column is empty.' }).trim().min(2, 'The metric column is empty.').max(60, 'The metric column is too long.'),
  value: z.string({ error: NOT_A_NUMBER }).trim().min(1, NOT_A_NUMBER).pipe(z.coerce.number({ error: NOT_A_NUMBER }).finite(NOT_A_NUMBER).min(0, NOT_A_NUMBER)),
  // Year first only: 05/12 could be May or December.
  as_of: z.string({ error: NOT_A_DAY }).trim().refine((v) => /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$/.test(v) && !Number.isNaN(Date.parse(v)), NOT_A_DAY)
    .refine((v) => !(Date.parse(`${v.slice(0, 10)}T00:00:00`) > Date.now()), LATER_DAY)
    .refine((v) => v.length === 10 || !(Date.parse(v) > Date.now()), LATER_TIME),
});
const PLATFORM_NAMES = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const YOUTUBE_ID = /(?:shorts\/|[?&]v=|youtu\.be\/)([\w-]{11})/;

/** A day alone is its end (the numbers were read during that day), never later than now. */
const readAt = (asOf) => (asOf.length === 10 ? new Date(Math.min(new Date(`${asOf}T23:59:00`).getTime(), Date.now())) : new Date(asOf));

/** The published post a line names: by its link or id, and a copied link by the video's id inside it. */
function postNamed(db, platform, name) {
  const exact = db.get('SELECT * FROM posts WHERE platform = ? AND (remote_id = ? OR remote_url = ? OR id = ?) AND published_at IS NOT NULL', platform, name, name, name);
  if (exact || platform === 'facebook') return exact;
  return findPost(db, platform, platform === 'youtube' ? name.match(YOUTUBE_ID)?.[1] : name);
}

/** A reading already there, by his own day: the stored time is UTC, which is the day before until the morning. */
const alreadyRead = (db, postId, metric, value, day, timeZone) => db
  .all('SELECT collected_at FROM metric_observations WHERE post_id = ? AND metric = ? AND value = ?', postId, metric, value)
  .some((row) => localDate(new Date(row.collected_at), timeZone) === day);

/**
 * CSV columns: platform,post,metric,value,as_of (post = post URL or remote ID). A reading already there is left out.
 * `dryRun`: the same checks with nothing written; `found` has one line per post the numbers belong to.
 */
export function importMetricsCsv(db, csvText, { dryRun = false } = {}) {
  const lines = String(csvText ?? '').split(/\r?\n/).map((l, i) => ({ text: l.trim(), at: i + 1 })).filter((l) => l.text.replace(/[,;"\s]/g, ''));
  if (lines.length < 2) throw invalid('CSV needs a header row and at least one data row');
  const header = (cellsOf(lines[0].text) ?? []).map((h) => h.toLowerCase()); // a spreadsheet quotes them
  const required = ['platform', 'post', 'metric', 'value', 'as_of'];
  if (!required.every((h) => header.includes(h))) throw invalid(`Header must contain: ${required.join(', ')}`);
  if (lines.length > 5001) throw invalid('Import at most 5000 rows at a time');
  const importId = newId('imp');
  const timeZone = loadSettings(db).settings.publishing.timezone;
  const valueAt = header.indexOf('value');
  const cutCanHide = !required.includes(header[valueAt + 1]); // a checked column after the value would refuse the second part itself
  const errors = [];
  const found = new Map();
  const planned = new Set(); // the same reading twice inside one table
  let imported = 0;
  let already = 0;
  db.tx(() => {
    for (const { text, at: line } of lines.slice(1)) {
      const refuse = (error) => errors.push({ line, error });
      const cells = cellsOf(text);
      if (!cells) { refuse(OPEN_QUOTE); continue; }
      // "1,200" would be read as 1: said, not guessed. Empty cells at the end are a spreadsheet's and harm nothing.
      if (cells.slice(header.length).some(Boolean) || (cutCanHide && CUT_NUMBER.test(cells.slice(valueAt).join(',')))) { refuse(TOO_MANY_CELLS); continue; }
      const parsed = importRow.safeParse(Object.fromEntries(header.map((h, j) => [h, cells[j]])));
      if (!parsed.success) { refuse(parsed.error.issues[0].message); continue; }
      const r = parsed.data;
      const name = PLATFORM_NAMES[r.platform];
      if (!db.get('SELECT metric FROM metric_definitions WHERE platform = ? AND metric = ?', r.platform, r.metric)) { refuse(`${name} has no number called "${r.metric}".`); continue; }
      const post = postNamed(db, r.platform, r.post);
      if (!post) { refuse(`No video posted from the app on ${name} has this link.`); continue; }
      const read = readAt(r.as_of);
      const age = hoursBetween(post.published_at, read.toISOString());
      if (age < 0) { refuse('The day is before the post went up.'); continue; }
      const entry = found.get(post.id) ?? { title: db.get('SELECT title FROM content_items WHERE id = ?', post.content_id)?.title ?? '', platform: r.platform, add: 0, already: 0 };
      const day = localDate(read, timeZone);
      const reading = `${post.id} ${r.metric} ${r.value} ${day}`;
      if (planned.has(reading) || alreadyRead(db, post.id, r.metric, r.value, day, timeZone)) {
        already += 1;
        found.set(post.id, { ...entry, already: entry.already + 1 });
        continue;
      }
      planned.add(reading);
      imported += 1;
      found.set(post.id, { ...entry, add: entry.add + 1 });
      if (dryRun) continue;
      db.run(
        'INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        post.id, r.platform, r.metric, r.value, read.toISOString(), age, 'manual', 'manual_import', importId
      );
    }
  });
  return { importId, imported, alreadyThere: already, errors: errors.slice(0, 50), rejected: errors.length, found: [...found.values()] };
}

/** Value of each metric closest to (and not before) the target age, within ±35%. */
export function snapshotAt(db, postId, targetHours) {
  const rows = db.all('SELECT id, metric, value, post_age_hours, source FROM metric_observations WHERE post_id = ? AND metric != ? ORDER BY post_age_hours', postId, 'retention_curve');
  return pickSnapshot(rows, targetHours);
}

/** snapshotAt for every published post in one statement: Map of post id → snapshot (a post with no reading near the age is not in it). */
export function snapshotsAt(db, targetHours) {
  // The window is cut in SQL too (pickSnapshot still checks it); the order is the one snapshotAt gets: age, then metric, then id.
  const rows = db.all(
    `SELECT id, post_id, metric, value, post_age_hours, source FROM metric_observations
     WHERE post_id IN (SELECT id FROM posts WHERE state = 'published') AND metric != ? AND (post_age_hours IS NULL OR post_age_hours BETWEEN ? AND ?)
     ORDER BY post_age_hours, metric, id`,
    'retention_curve', ...windowOf(targetHours)
  );
  const byPost = new Map();
  for (const r of rows) {
    const list = byPost.get(r.post_id);
    if (list) list.push(r);
    else byPost.set(r.post_id, [r]);
  }
  return new Map([...byPost].map(([postId, list]) => [postId, pickSnapshot(list, targetHours)]));
}

const CORRECTED_WITHIN_HOURS = 1; // a number typed again this soon corrects the first one, it is no new reading

/**
 * Whether reading `r` is taken over `prev`: the one nearest to the target age (of two equally near, the first). Of two for
 * the same moment the one saved later, as it corrects the other; an automatic reading never corrects a typed one.
 */
function takenOver(r, prev, targetHours) {
  const [typed, prevTyped] = [r, prev].map((x) => x.source === 'manual_form');
  const same = r.post_age_hours === prev.post_age_hours;
  if (same && typed !== prevTyped) return typed;
  if (same || (typed && prevTyped && Math.abs(r.post_age_hours - prev.post_age_hours) < CORRECTED_WITHIN_HOURS)) return r.id > prev.id;
  return Math.abs(r.post_age_hours - targetHours) < Math.abs(prev.post_age_hours - targetHours);
}

function pickSnapshot(rows, targetHours) {
  const [from, to] = windowOf(targetHours);
  const taken = {};
  for (const r of rows) {
    if (r.post_age_hours < from || r.post_age_hours > to) continue;
    if (!taken[r.metric] || takenOver(r, taken[r.metric], targetHours)) taken[r.metric] = r;
  }
  const picked = Object.values(taken);
  return { values: Object.fromEntries(picked.map((r) => [r.metric, r.value])), meta: Object.fromEntries(picked.map((r) => [r.metric, { age: r.post_age_hours, source: r.source }])) };
}

export function unavailableFor(db, postId) {
  return db.all('SELECT metric, reason, checked_at FROM metric_unavailable WHERE post_id = ?', postId);
}

/** unavailableFor for every published post in one statement: Map of post id → rows (a post with none is not in it). */
export function unavailableForPublished(db) {
  const rows = db.all("SELECT post_id, metric, reason, checked_at FROM metric_unavailable WHERE post_id IN (SELECT id FROM posts WHERE state = 'published') ORDER BY platform, metric");
  const byPost = new Map();
  for (const row of rows) {
    const postId = row.post_id;
    delete row.post_id; // the rows are this query's own, and now look as unavailableFor's do
    const list = byPost.get(postId);
    if (list) list.push(row);
    else byPost.set(postId, [row]);
  }
  return byPost;
}

export function retentionCurve(db, postId) {
  const row = db.get("SELECT raw_json, collected_at FROM metric_observations WHERE post_id = ? AND metric = 'retention_curve' ORDER BY collected_at DESC LIMIT 1", postId);
  return row ? { points: parseJson(row.raw_json, []), collectedAt: row.collected_at } : null;
}
