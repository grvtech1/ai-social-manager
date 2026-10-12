// "Numbers bharne ka time": every evening, the check-ins that are open (app posts and posts made
// outside the app) and not reminded yet become one report; the Telegram alerts loop sends it like
// the weekly bundle. Each check-in is reminded once.
import { newId, nowIso } from '../core/util.js';
import { fieldLabel, numbersDue, trackedNumbersDue } from './manual-numbers.js';
import { trackedRefreshSources } from './tracked-links.js';

const REMEMBER_DAYS = 30;
const PLATFORM = { youtube: 'YouTube', instagram: 'Instagram' };

function remindedKeys(db) {
  const since = new Date(Date.now() - REMEMBER_DAYS * 86_400_000).toISOString();
  const keys = new Set();
  for (const r of db.all("SELECT data_json FROM reports WHERE kind = 'numbers_due' AND created_at >= ?", since)) {
    for (const k of JSON.parse(r.data_json).keys ?? []) keys.add(k);
  }
  return keys;
}

// Numbers the daily refresh brings by itself are never asked for.
function autoMetrics(db, secrets) {
  const src = trackedRefreshSources(db, secrets);
  return {
    youtube: [...(src.youtubeKey || src.youtubeConnected ? ['views'] : []), ...(src.youtubeConnected ? ['averageViewPercentage'] : [])],
    instagram: src.instagramConnected ? ['views', 'ig_reels_avg_watch_time'] : [],
  };
}

/** The daily job: { queued } = how many new check-ins went into this reminder. */
export function numbersReminderJob({ db, settings, secrets = null, now = new Date() }) {
  // An app post can have two open check-ins at once (24 h until 72 h, 72 h from 72 h): remind only
  // the latest, like posts made outside the app.
  const latest = new Map();
  for (const d of numbersDue(db, settings, now)) {
    const prev = latest.get(d.postId);
    if (!prev || Number.parseInt(d.label, 10) > Number.parseInt(prev.label, 10)) latest.set(d.postId, d);
  }
  const due = [
    ...[...latest.values()].map((d) => ({ key: `${d.postId}:${d.label}`, title: d.title, platform: d.platform, label: d.label, missing: d.missing.map((m) => fieldLabel(d.platform, m)), url: d.url, where: 'Results → Numbers due' })),
    ...trackedNumbersDue(db, settings, now, { auto: autoMetrics(db, secrets) }).map((d) => ({ key: `${d.trackedId}:${d.label}`, title: d.title, platform: d.platform, label: d.label, missing: d.missingLabels, url: d.url, where: 'Results → Published links → Numbers…' })),
  ];
  const seen = remindedKeys(db);
  const fresh = due.filter((d) => !seen.has(d.key));
  if (!fresh.length) return { queued: 0 };
  const items = fresh.map(({ key, ...item }) => ({ ...item, platform: PLATFORM[item.platform] ?? item.platform }));
  const today = now.toISOString().slice(0, 10);
  db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rep'), 'numbers_due', today, today, items.map((i) => `- ${i.title} (${i.platform}, ${i.label}): ${i.missing.join(', ')}`).join('\n'), JSON.stringify({ items, keys: fresh.map((d) => d.key) }), nowIso());
  return { queued: fresh.length };
}
