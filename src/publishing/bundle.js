// Weekly bundle: every approved, not-yet-posted video exported into one folder with a dated
// plan, so the whole week can be scheduled natively in ~15 minutes (YouTube Studio and the
// Instagram app both schedule for free, and they publish even when this PC is off).
// Posted links come back through posted_urls.csv → "Import posted links".
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { exportPackage } from './export.js';
import { recordManualPost } from './publisher.js';
import { csvObjects, toCsv } from '../core/csv.js';
import { addDaysToDateStr, localDate, newId, nowIso, slugify } from '../core/util.js';
import { invalid } from '../core/errors.js';

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
const dayLabel = (date) => DAY.format(new Date(`${date}T12:00:00Z`)).replace(/,/g, '').replace(/ /g, '-');

/** Assign each video a day: its calendar date if inside the week, else the first free day. */
export function planWeek(items, start, days = 7) {
  const window = Array.from({ length: days }, (_, i) => addDaysToDateStr(start, i));
  const taken = new Set();
  const own = items.map((it) => {
    const date = it.plannedDate && window.includes(it.plannedDate) && !taken.has(it.plannedDate) ? it.plannedDate : null;
    if (date) taken.add(date);
    return { ...it, date };
  });
  const free = window.filter((d) => !taken.has(d));
  let next = 0;
  const filled = own.map((it) => (it.date || next >= free.length ? it : { ...it, date: free[next++] }));
  return [...filled].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
}

function planMarkdown({ start, end, rows, settings }) {
  const tz = settings.publishing.timezone;
  const { youtube: ytTime, instagram: igTime } = settings.publishing.postTimes;
  const lines = [
    `# Week plan ${start} → ${end}`,
    '',
    `Status: **EXPORTED — NOT PUBLISHED.** Times are ${tz}. Schedule each video natively (free, publishes with this PC off).`,
    '',
    '| # | Day | YouTube | Instagram | Title | Folder |',
    '|---|---|---|---|---|---|',
    ...rows.map((r, i) => `| ${i + 1} | ${r.date ? dayLabel(r.date) : 'spare'} | ${r.date ? ytTime : '—'} | ${r.date ? igTime : '—'} | ${r.title.replace(/\|/g, '/')} | ${r.folder} |`),
    '',
    '## YouTube Studio (desktop): one video ≈ 2 min',
    '1. studio.youtube.com → Create → Upload videos → `video.mp4` from the folder.',
    '2. Title, description, tags: paste from `youtube/`. Audience: not made for kids.',
    '3. Altered/synthetic content: as written in the folder\'s `checklist.md`.',
    `4. Visibility → **Schedule** → the day above at ${ytTime}.`,
    '',
    '## Instagram app (phone): one Reel ≈ 2 min',
    '1. Copy the folder\'s `video.mp4` to the phone (OneDrive/Google Drive/cable).',
    '2. + → Reel → select the video → caption: paste `instagram/caption.txt`.',
    '3. More options → AI label as written in `checklist.md`.',
    `4. More options → **Schedule** → the day above at ${igTime} (Instagram allows up to 75 days ahead).`,
    '',
    '## When they are live',
    'Paste each post link into `posted_urls.csv` (one row per platform), then in the app: Publishing → Import posted links. Analytics starts tracking them.',
    '',
    rows.some((r) => !r.date) ? '_"spare" videos did not fit this week: keep them for gaps or next week._' : '',
  ];
  return lines.join('\n');
}

export async function buildWeeklyBundle({ db, settings, actor = 'scheduler', now = new Date() }) {
  const tz = settings.publishing.timezone;
  const start = addDaysToDateStr(localDate(now, tz), 1);
  const end = addDaysToDateStr(start, 6);
  const candidates = db.all(
    `SELECT c.id, c.title, c.sample, s.date AS plannedDate, a.created_at AS approvedAt
     FROM content_items c
     JOIN approvals a ON a.content_id = c.id AND a.decision = 'approved' AND a.revoked_at IS NULL
     LEFT JOIN calendar_slots s ON s.id = c.slot_id
     WHERE c.state = 'approved' AND c.sample = 0
       AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.content_id = c.id AND p.state IN ('published', 'scheduled', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploaded_private', 'uploaded_unlisted', 'uploading', 'pending'))
     ORDER BY COALESCE(s.date, '9999'), a.created_at`
  );
  const dir = path.join(paths.exports, `week_${start}`);
  fs.mkdirSync(dir, { recursive: true });
  const rows = [];
  const problems = [];
  for (const [i, item] of planWeek(candidates, start).entries()) {
    const folder = `${String(i + 1).padStart(2, '0')}_${item.date ? dayLabel(item.date) : 'spare'}_${slugify(item.title, 36)}`;
    try {
      await exportPackage({ db, settings, contentId: item.id, actor, dir: path.join(dir, folder) });
      rows.push({ ...item, folder });
    } catch (err) {
      problems.push(`${item.title}: ${err.message}`);
    }
  }
  fs.writeFileSync(path.join(dir, 'WEEK_PLAN.md'), planMarkdown({ start, end, rows, settings }), 'utf8');
  fs.writeFileSync(path.join(dir, 'week_plan.csv'), toCsv([
    ['day', 'date', 'youtube_time', 'instagram_time', 'title', 'folder', 'content_id'],
    ...rows.map((r) => [r.date ? dayLabel(r.date) : 'spare', r.date ?? '', settings.publishing.postTimes.youtube, settings.publishing.postTimes.instagram, r.title, r.folder, r.id]),
  ]), 'utf8');
  fs.writeFileSync(path.join(dir, 'posted_urls.csv'), toCsv([
    ['content_id', 'title', 'platform', 'url'],
    ...rows.flatMap((r) => settings.publishing.platforms.map((p) => [r.id, r.title, p, ''])),
  ]), 'utf8');
  const summary = { start, end, dir, videos: rows.length, spare: rows.filter((r) => !r.date).length, problems };
  db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('rep'), 'weekly_bundle', start, end, fs.readFileSync(path.join(dir, 'WEEK_PLAN.md'), 'utf8'), JSON.stringify(summary), nowIso());
  db.audit(actor, 'export.weekly_bundle', null, summary);
  return summary;
}

/** posted_urls.csv (content_id, platform, url) → manual post records; blank rows are skipped. */
export function importPostedUrls(db, csv) {
  const { header, rows } = csvObjects(csv, { maxRows: 500 });
  for (const h of ['content_id', 'platform', 'url']) if (!header.includes(h)) throw invalid(`Column "${h}" is missing (use the posted_urls.csv from the bundle)`);
  const out = { recorded: 0, skipped: 0, errors: [] };
  for (const [i, r] of rows.entries()) {
    if (!r.url) {
      out.skipped += 1;
      continue;
    }
    try {
      recordManualPost(db, r.content_id, { platform: r.platform, url: r.url });
      out.recorded += 1;
    } catch (err) {
      out.errors.push({ line: i + 2, error: err.message });
    }
  }
  return out;
}
