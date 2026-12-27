// "Aaj ka plan" (20 Oct, his ask: "app ko super intelligent smart banao"): one morning brief from what the app already
// knows — how the last video did and why (why-views.js), what to make today (a researched topic trending now, else the
// best one), which side of the hook prayog the next script gets (experiments-live.js), the approved videos waiting
// (news ages fast), when to post (one a day), numbers missing, rules waiting for his haan, and comments. No AI: the same
// data always gives the same brief, at ₹0. On Home all day; at 09:00 on Telegram too (Setup: notifications.dailyBrief).
import { newId, nowIso, parseJson } from '../core/util.js';
import { whyViews } from '../analytics/why-views.js';
import { numbersMissing } from '../analytics/snapshots.js';
import { trendIsFresh } from '../research/score.js';
import { pickDaily, whyLine } from '../research/daily.js';
import { nextAssignedSide } from '../learning/experiments-live.js';
import { anyConfirmed } from '../learning/rules.js';
// The one-a-day spacing the Publish pop-up uses (a pure module the browser and Node share).
import { SPACING_HOURS } from '../../public/js/publish-spacing.js';

const HOUR = 3_600_000;
// A news video approved this many days ago is getting old: post it today or let it go.
const STALE_NEWS_DAYS = 2;

// Days by his calendar, not by hours: a video posted at 23:45 is yesterday's at 09:30.
const dayOf = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
const daysAgo = (iso, now, tz) => Math.round((Date.parse(dayOf(now, tz)) - Date.parse(dayOf(new Date(iso), tz))) / (24 * HOUR));
// "18:30" (the setting) as the app says a time: "6:30 pm".
const clock12 = (hhmm) => String(hhmm).replace(/^(\d{1,2}):(\d{2})$/, (_, h, m) => `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'am' : 'pm'}`);
const clock24 = (d, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const timeIn = (iso, tz) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** Why a topic is trending, in a few words, from its stored trend (trending.js), or null. */
function trendWhy(demand, now) {
  const t = demand?.trend;
  if (!trendIsFresh(t, now)) return null;
  if (t.source === 'google') return `Google India: ${t.trafficLabel || t.traffic} searches`;
  if (t.source === 'gnews') return `Google News India: top story #${t.rank}`;
  return `YouTube India trending #${t.rank}`;
}

/** The last video: how it did and what its numbers say. */
function lastVideo(db, now, tz) {
  const [v] = whyViews(db).videos;
  if (!v || now.getTime() - Date.parse(v.publishedAt) < 2 * HOUR) return null;
  const days = daysAgo(v.publishedAt, now, tz);
  const when = days === 0 ? "Today's video" : days === 1 ? "Yesterday's video" : `Last video (${days} day${days === 1 ? '' : 's'} ago)`;
  const views = ['youtube', 'instagram', 'facebook'].map((p) => (Number.isFinite(v.platforms[p]?.views) ? `${{ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' }[p]} ${v.platforms[p].views}` : null)).filter(Boolean).join(', ');
  return { key: 'last', icon: '📊', title: when, lines: [`"${v.title}"${views ? `: ${views}` : ''}`, v.verdict.text], href: '#/analytics' };
}

/** What to make today: a researched topic trending now, else the best one (problem → fix first once he confirmed that). */
function makeToday(db, now) {
  const evergreenFirst = anyConfirmed(db, ['topic.problem_fix']);
  const rows = db.all(`SELECT id, title, score, kind, demand_json, created_at FROM topics WHERE status = 'candidate' AND (expires_at IS NULL OR expires_at > ?)
    ORDER BY score DESC LIMIT 60`, now.toISOString());
  const decoded = rows.map((t) => ({ ...t, demand: parseJson(t.demand_json, {}), evidence: [] }));

  // C6: if lane-aware topics exist (demand.fit.lane set by rescoreTopic), use pickDaily top-3.
  const laneAware = decoded.filter((t) => t.demand?.fit?.lane);
  if (laneAware.length > 0) {
    const daily = pickDaily(laneAware, { n: 3, now });
    if (daily.length > 0) {
      return { key: 'make', icon: '🎬', title: 'What to make today', lines: daily.map((t) => `${t.title} · ${whyLine(t, now)}`), href: '#/research' };
    }
  }

  // Fallback: existing trending-first logic (topics without lane data, or no lane-aware picks).
  const scored = decoded.map((t) => ({ ...t, why: trendWhy(t.demand, now) }));
  const trending = scored.filter((t) => t.why);
  const pool = trending.length ? trending : evergreenFirst ? [...scored.filter((t) => t.kind === 'evergreen'), ...scored.filter((t) => t.kind !== 'evergreen')] : scored;
  const picks = pool.slice(0, 2);
  if (!picks.length) return null;
  return { key: 'make', icon: '🎬', title: 'What to make today', lines: picks.map((t) => `${t.title}${t.why ? ` (${t.why})` : ''}`), href: '#/research' };
}

/** The approved videos waiting to go out: news ages fast. */
function waiting(db, now, tz) {
  const rows = db.all(`SELECT c.title, c.updated_at, c.pillar, t.kind FROM content_items c LEFT JOIN topics t ON t.id = c.topic_id
    WHERE c.state = 'approved' AND c.sample = 0 ORDER BY c.updated_at`);
  if (!rows.length) return null;
  const lines = rows.slice(0, 4).map((r) => {
    const days = daysAgo(r.updated_at, now, tz);
    const age = days === 0 ? 'approved today' : `approved ${days} day${days === 1 ? '' : 's'} ago`;
    // News by its topic; a video made outside research (the reels engine) has none: its own pillar says news.
    const news = r.kind ? r.kind === 'time_sensitive' : r.pillar === 'news';
    return `${r.title} (${age}${news && days >= STALE_NEWS_DAYS ? ': news is getting old — post today or drop it' : ''})`;
  });
  return { key: 'waiting', icon: '⏳', title: `Approved, not posted yet (${rows.length})`, lines, href: '#/studio' };
}

/** When to post: one a day, at his usual time. */
function postWhen(db, settings, now) {
  const tz = settings.publishing.timezone;
  const last = db.get("SELECT MAX(published_at) AS at FROM posts WHERE state = 'published'")?.at;
  const usual = settings.publishing.postTimes?.youtube ?? '18:30';
  if (last && now.getTime() - Date.parse(last) < SPACING_HOURS * HOUR) {
    const after = new Date(Date.parse(last) + SPACING_HOURS * HOUR).toISOString();
    return { key: 'when', icon: '🕖', title: 'When to post', lines: [`Last video went out ${timeIn(last, tz)}: next after ${timeIn(after, tz)} (one a day).`] };
  }
  const day = clock24(now, tz) < usual.padStart(5, '0') ? 'Today' : 'Tomorrow';
  return { key: 'when', icon: '🕖', title: 'When to post', lines: [`${day} around ${clock12(usual)} (your usual time), one video.`] };
}

/** Posts of the last ten days with no number where one should be by now. */
function missingNumbers(db, now) {
  const since = new Date(now.getTime() - 10 * 24 * HOUR).toISOString();
  const posts = db.all("SELECT p.id, p.published_at FROM posts p WHERE p.state = 'published' AND p.published_at >= ?", since);
  const none = { views: null, likes: null };
  const missing = posts.filter((p) => numbersMissing(p.published_at, none, now)
    && !db.get("SELECT 1 FROM metric_observations WHERE post_id = ? AND metric IN ('views', 'likes') LIMIT 1", p.id));
  return missing.length ? { key: 'numbers', icon: '⚠', title: 'Numbers not in yet', lines: [`${missing.length} post${missing.length === 1 ? '' : 's'} ha${missing.length === 1 ? 's' : 've'} no numbers yet: the app is already asking again; pull now on Home via ⟳.`], href: '#/home' } : null;
}

/** The prayog side of the next script, and rules waiting for his haan. */
function learning(db) {
  const lines = [];
  const side = nextAssignedSide(db);
  if (side) lines.push(`Next new script: ${side.label} (experiment "${side.name}").`);
  const waitingRules = db.all("SELECT key FROM learned_rules WHERE status = 'candidate'").length;
  if (waitingRules) lines.push(`${waitingRules} rule${waitingRules === 1 ? '' : 's'} waiting for your go-ahead: Results → Experiments.`);
  return lines.length ? { key: 'learn', icon: '🧪', title: 'Learning', lines, href: '#/analytics' } : null;
}

/** Comments: off (his switch), or the ones not answered yet. */
function comments(db, settings) {
  if (!settings.community.fetchComments) return { key: 'comments', icon: '💬', title: 'Comments', lines: ['Comments are off: Setup (⚙) → Advanced → turn on "Fetch comments twice a day" (then reconnect Instagram). Replying in the first hour boosts reach.'], href: '#/setup' };
  const open = db.get("SELECT COUNT(*) AS n FROM comments WHERE status = 'new'").n;
  return open ? { key: 'comments', icon: '💬', title: 'Comments', lines: [`${open} comment${open === 1 ? '' : 's'} awaiting a reply: Community.`], href: '#/community' } : null;
}

/**
 * Today's brief: { date, sections: [{ key, icon, title, lines, href? }], problems: [{ part, error }] } — only the parts
 * with something to say. A part that fails is left out and named in `problems`; the other parts still come.
 */
export function dailyBrief(db, settings, { now = new Date() } = {}) {
  const tz = settings.publishing.timezone;
  const problems = [];
  const part = (key, build) => {
    try {
      return build();
    } catch (err) {
      problems.push({ part: key, error: String(err?.message ?? err).slice(0, 200) });
      return null;
    }
  };
  const sections = [
    part('last', () => lastVideo(db, now, tz)), part('make', () => makeToday(db, now)), part('learn', () => learning(db)),
    part('waiting', () => waiting(db, now, tz)), part('when', () => postWhen(db, settings, now)), part('numbers', () => missingNumbers(db, now)),
    part('comments', () => comments(db, settings)),
  ].filter(Boolean);
  return { date: dayOf(now, tz), sections, problems };
}

/** Job 'brief.daily' (09:00): the brief kept as a report, which the Telegram loop sends when he wants it. */
export function dailyBriefJob({ db, settings, now = new Date(), log = () => {} }) {
  const brief = dailyBrief(db, settings, { now });
  for (const p of brief.problems) log(`brief: the "${p.part}" part could not be made: ${p.error}`, null, 'warn');
  db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rep'), 'daily_brief', brief.date, brief.date, brief.sections.map((s) => `${s.icon} ${s.title}\n${s.lines.map((l) => `- ${l}`).join('\n')}`).join('\n\n'), JSON.stringify(brief), nowIso());
  return { sections: brief.sections.length };
}
