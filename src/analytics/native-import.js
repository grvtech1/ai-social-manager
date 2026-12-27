// Import the CSV exports the platforms already give you, unchanged:
//  - YouTube Studio → Analytics → Advanced mode → Content → Export current view → CSV
//  - Meta Business Suite → Insights → Content → Export data (Instagram Reels) → CSV
// Column names vary by language, date and export type, so headers are matched loosely and
// anything unknown is ignored (and listed). Rows for videos the app did not make are skipped.
import { csvObjects } from '../core/csv.js';
import { invalid } from '../core/errors.js';
import { hoursBetween, newId } from '../core/util.js';

// "Watch time (hours)" → "watchtimehours", "Average percentage viewed (%)" → "averagepercentageviewed"
const norm = (h) => String(h).toLowerCase().replace(/[^a-z0-9]+/g, '');

function seconds(v) {
  const t = String(v).trim();
  if (/^\d+(:\d{1,2}){1,2}$/.test(t)) return t.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
  return Number(t);
}
const number = (v) => Number(String(v).replace(/[,%\s]/g, ''));

// normalised header → [metric, converter]
const YOUTUBE = {
  views: ['views', number],
  engagedviews: ['engagedViews', number],
  watchtimehours: ['estimatedMinutesWatched', (v) => number(v) * 60],
  watchtimeminutes: ['estimatedMinutesWatched', number],
  averageviewduration: ['averageViewDuration', seconds],
  averagepercentageviewed: ['averageViewPercentage', number],
  likes: ['likes', number],
  comments: ['comments', number],
  commentsadded: ['comments', number],
  shares: ['shares', number],
  subscribersgained: ['subscribersGained', number],
  subscriberslost: ['subscribersLost', number],
};
const INSTAGRAM = {
  views: ['views', number],
  reach: ['reach', number],
  accountsreached: ['reach', number],
  likes: ['likes', number],
  comments: ['comments', number],
  shares: ['shares', number],
  saves: ['saved', number],
  saved: ['saved', number],
  follows: ['follows', number],
  profilevisits: ['profile_visits', number],
  interactions: ['total_interactions', number],
  totalinteractions: ['total_interactions', number],
  averagewatchtime: ['ig_reels_avg_watch_time', (v) => seconds(v) * 1000],
  averagewatchtimems: ['ig_reels_avg_watch_time', number],
  avgwatchtime: ['ig_reels_avg_watch_time', (v) => seconds(v) * 1000],
};
const YT_ID = ['content', 'videoid', 'video'];
const IG_ID = ['permalink', 'postid', 'mediaid', 'link'];

export function detectPlatform(header) {
  const h = header.map(norm);
  if (h.some((x) => IG_ID.includes(x) || x === 'accountusername')) return 'instagram';
  if (h.includes('content') || h.includes('videotitle') || h.includes('videoid')) return 'youtube';
  return null;
}

export function findPost(db, platform, id) {
  if (!id) return null;
  if (platform === 'youtube') return db.get("SELECT * FROM posts WHERE platform = 'youtube' AND remote_id = ? AND published_at IS NOT NULL", id);
  // A permalink matches by shortcode — in remote_id (manual posts) or inside remote_url
  // (after the shortcode was resolved to a media ID).
  const shortcode = String(id).match(/\/(?:reel|reels|p)\/([\w-]+)/)?.[1];
  return db.get(
    "SELECT * FROM posts WHERE platform = 'instagram' AND published_at IS NOT NULL AND (remote_id = ? OR remote_id = ? OR (? != '-' AND remote_url LIKE '%/' || ? || '%'))",
    id, shortcode ?? '-', shortcode ?? '-', shortcode ?? '-'
  );
}

/**
 * A reading that is already there is the same post, metric and value on the same day: the same file read again must not count twice
 * (metric_observations has no unique key). A number that moved, or another day, is a new reading.
 */
export const alreadyThere = (db, postId, metric, value, day) => Boolean(db.get('SELECT 1 FROM metric_observations WHERE post_id = ? AND metric = ? AND value = ? AND substr(collected_at, 1, 10) = ? LIMIT 1', postId, metric, value, day));

/** dryRun: the same reading of the file with nothing written, so he sees what would be added (`found`, one line per matched post). */
export function importNativeCsv(db, { csv, platform: given = null, asOf = null, dryRun = false }) {
  const { header, rows } = csvObjects(csv, { maxRows: 5000 });
  const platform = given ?? detectPlatform(header);
  if (!platform) throw invalid('Could not tell whether this is a YouTube Studio or a Meta export', 'Choose the platform explicitly.');
  const map = platform === 'youtube' ? YOUTUBE : INSTAGRAM;
  const idKeys = platform === 'youtube' ? YT_ID : IG_ID;
  // Every ID-like column is tried, most specific first (a permalink beats a numeric post ID).
  const idCols = idKeys.flatMap((k) => header.filter((h) => norm(h) === k));
  if (!idCols.length) throw invalid(`No ${platform === 'youtube' ? 'video ID ("Content")' : 'post link ("Permalink") or post ID'} column found`);
  const used = header.filter((h) => map[norm(h)]);
  if (!used.length) throw invalid('No metric columns were recognised in this export');
  const at = asOf ? new Date(asOf) : new Date();
  if (Number.isNaN(at.getTime())) throw invalid('"As of" must be a date');
  const importId = newId('imp');
  const out = { importId, platform, matchedPosts: 0, observations: 0, alreadyThere: 0, skippedRows: 0, beforePost: 0, recognisedColumns: used, ignoredColumns: header.filter((h) => !idCols.includes(h) && !map[norm(h)]) };
  const found = [];
  const planned = new Set(); // the same reading twice inside one file
  const day = at.toISOString().slice(0, 10);
  db.tx(() => {
    for (const row of rows) {
      const post = idCols.map((c) => findPost(db, platform, row[c])).find(Boolean);
      if (!post) {
        out.skippedRows += 1; // totals row, or a video not made with this app
        continue;
      }
      const age = hoursBetween(post.published_at, at.toISOString());
      if (age < 0) {
        out.skippedRows += 1;
        out.beforePost += 1;
        continue;
      }
      out.matchedPosts += 1;
      let add = 0;
      let already = 0;
      for (const h of used) {
        const [metric, conv] = map[norm(h)];
        const value = conv(row[h]);
        if (row[h] === '' || !Number.isFinite(value) || value < 0) continue;
        const reading = `${post.id} ${metric} ${value}`;
        if (planned.has(reading) || alreadyThere(db, post.id, metric, value, day)) {
          already += 1;
          continue;
        }
        planned.add(reading);
        add += 1;
        if (dryRun) continue;
        db.run(
          'INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          post.id, platform, metric, value, at.toISOString(), age, 'native_export', `${platform}_native_csv`, importId
        );
      }
      out.observations += add;
      out.alreadyThere += already;
      found.push({ title: db.get('SELECT title FROM content_items WHERE id = ?', post.content_id)?.title ?? '', platform, add, already });
    }
  });
  if (!dryRun) db.audit('owner', 'analytics.native_import', null, out);
  return { ...out, found };
}
