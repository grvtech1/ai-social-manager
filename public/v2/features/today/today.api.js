// R4-V2 P4-B1: Today's data. loadToday() reads what the page needs through the shared query (deduped, aborted when the route changes) and
// the shared app data (videos, counts, problems: ONE snapshot, so Today, the strip and the shell badge cannot disagree). buildToday() is
// pure: it turns those inputs into the page model that today.view.js draws. Pure at import: no DOM, no network; the real api and settings
// are looked up on first use, so this file runs under node --test. Data contract: R4-P4-DATA-CORE-API.md.
import { query } from '../../core/query.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { stage as stageOf, nextAction, daySummary, appCountsDetail, newestFirst, problems as buildProblems } from '../../shared/status-model.js';
import { STRINGS } from '../../strings/en.js';
import { publishContext } from '../videos/publishing.model.js';

const T = STRINGS.today;
export const TODAY_QUERIES = Object.freeze(['today:pulse', 'today:jobs', 'today:accounts', 'today:brief', 'today:mine', 'today:preflight']);
const DETAIL_KEY = 'today:detail:';
const OVERVIEW_TTL_MS = 2_000; // the same key and time the shared app data uses: one request
const EXTRA_TTL_MS = 10_000; // plan, accounts, my videos: a refresh after a job change must not ask them again
const JOBS_TTL_MS = 3_000;
const RECORD_ROWS = 5;
const WORKING_ROWS = 6;
const MINE_ROWS = 4;
const QUEUE_ROWS = 5;
const PLAN_SECTIONS = 5;
const PLAN_LINES = 2;
const PLATFORM_NAME = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const PLATFORM_SHORT = Object.freeze({ youtube: 'YT', instagram: 'IG', facebook: 'FB' });
const IN_APP_HASH = /^#\/[a-z0-9/_-]*(?:\?[\w=&-]*)?$/i;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms) => fmt(forms[n === 1 ? 'one' : 'other'], { n });
const videoHref = (id) => `#/videos/${encodeURIComponent(id)}`;

// ---------- loading ----------
const lazySettings = async () => (await import('../../core/dom.js')).state.settings ?? null;
const lazyAiPause = async () => { try { const m = await import('../settings/settings-a.api.js'); return (await m.loadSettings().catch(() => null))?.aiPause ?? null; } catch { return null; } };

/** An extra that may fail: its absence never blanks the page. A cancelled request (route change) is not an "extra failure". */
async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

function detailOf(d) {
  const checks = d?.qc?.checks;
  return {
    // As v1 counts them (home.js approvedVideo): a red check approved with a reason is accepted too. null = unknown: say nothing about checks.
    warnings: Array.isArray(checks) ? checks.filter((c) => c.status === 'warn' || c.status === 'fail').length : null,
    durationS: Number(d?.render?.duration_s) > 0 ? Number(d.render.duration_s) : null,
    urlsFb: Boolean(d?.urls?.fb),
    fbNeedsReview: Boolean(d?.urls?.fbNeedsReview),
    plannedAt: d?.item?.scheduled_at ?? null, // the time he planned for it: the publish sheet starts from it (as v1 does)
    ...publishContext(d),
  };
}

/**
 * deps (tests replace them): appData (getAppData()), ask (query), api(method, path), settings.
 * Resolves to the inputs of buildToday(). Rejects when the core data (the overview or the video list) cannot be read;
 * every extra (pulse, jobs, accounts, plan, my videos, the lead video's checks) falls back to "unknown".
 */
export async function loadToday(deps = {}) {
  const { appData = getAppData(), ask = query, api = lazyApi } = deps;
  const get = (key, path, opts = { ttl: EXTRA_TTL_MS }) => ask(key, () => api('GET', path), opts);
  // The extras need neither the overview nor the video list, so they are asked at the same time (5 Dec perf: they
  // waited for both, ~0.4 s more before the page could show). If the core then fails, its error is the one shown.
  const extras = Promise.all([
    soft(get('today:pulse', '/api/ops/pulse'), null),
    soft(get('today:jobs', '/api/jobs?status=running', { ttl: JOBS_TTL_MS }), []),
    soft(get('today:accounts', '/api/accounts'), null),
    soft(get('today:brief', '/api/brief'), null),
    soft(get('today:mine', '/api/my-videos'), null),
    soft(deps.settings === undefined ? lazySettings() : Promise.resolve(deps.settings), null),
    soft(deps.aiPause === undefined ? lazyAiPause() : Promise.resolve(deps.aiPause), null),
    soft(get('today:preflight', '/api/preflight'), null),
  ]);
  extras.catch(() => {}); // awaited below; this only stops a stray "unhandled rejection" when the core fails first
  const [overview] = await Promise.all([get('app:overview', '/api/overview', { ttl: OVERVIEW_TTL_MS }), appData.load()]);
  const shared = appData.store.get();
  if (!shared.snapshot) throw new Error(shared.error || STRINGS.today.loadFailed);
  const [pulse, running, accounts, brief, mine, settings, aiPause, preflight] = await extras;
  const lead = nextAction({ videos: shared.snapshot.videos, overview, accounts, settings });
  const detail = lead.kind === 'ready' && lead.video
    ? await soft(get(`${DETAIL_KEY}${lead.video.id}`, `/api/content/${encodeURIComponent(lead.video.id)}`, { ttl: 0 }).then(detailOf), null)
    : null;
  return { snapshot: shared.snapshot, overview, accounts, settings, aiPause, pulse, running: Array.isArray(running) ? running : [], brief, mine, detail, preflight };
}

// ---------- the preflight (GET /api/preflight) ----------
const PREFLIGHT_SEVERITY = Object.freeze({ block: 'danger', warn: 'warning' });
const preflightRow = (c) => ({ id: `preflight-${c.id}`, severity: PREFLIGHT_SEVERITY[c.level], icon: 'alert', short: String(c.message), detail: String(c.fix ?? ''), button: { label: T.openSystem, href: '#/settings/system' } });

/** The band's rows plus the preflight's warn / block checks (one the overview already reports is not repeated), danger first. */
function withPreflight(rows, preflight) {
  const checks = Array.isArray(preflight?.checks) ? preflight.checks.filter((c) => PREFLIGHT_SEVERITY[c?.level]) : [];
  if (!checks.length) return rows;
  const shown = new Set(rows.map((r) => r.short));
  const all = [...rows, ...checks.map(preflightRow).filter((r) => !shown.has(r.short))];
  const rank = (r) => (r.severity === 'danger' ? 0 : 1);
  return Object.freeze(all.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => Object.freeze(x.r)));
}

// ---------- the lead card ----------
function factsOf(detail) {
  if (!detail) return [];
  const facts = [];
  if (detail.warnings > 0) facts.push({ icon: 'alert', text: plural(detail.warnings, T.facts.warned), tone: 'warn' });
  else if (detail.warnings === 0) facts.push({ icon: 'check', text: T.facts.passed, tone: 'good' });
  if (detail.durationS) facts.push({ icon: 'clock', text: fmt(T.facts.length, { s: Math.round(detail.durationS) }) });
  return facts;
}

const quoted = (video) => `“${video.title}”`;
const withMore = (base, more, n) => (n > 1 ? `${base} ${fmt(more, { n: n - 1 })}` : base);
const lead = (video) => ({ id: video.id, title: video.title, targets: [...video.targets] });

// A phone may stop and pause, but Release and Resume are laptop actions (the server refuses them): there they are shown unavailable, with the reason.
const LAPTOP_ACTIONS = Object.freeze(['release', 'resume']);
const needsLaptop = (button) => ({ ...button, id: `pband-${button.action}`, disabledReason: T.onlyLaptop });
const phoneProblems = (rows) => rows.map((r) => (LAPTOP_ACTIONS.includes(r.button?.action) ? { ...r, button: needsLaptop(r.button) } : r));

function heroOf(next, { detail, problemCount, laptop = true }) {
  const video = next.video ? lead(next.video) : null;
  const open = video ? { label: T.hero.ready.open, href: videoHref(video.id) } : null;
  const base = (kind, text, extra) => ({ kind, marker: text.marker, title: text.title, accent: text.accent, context: text.context, video, facts: [], secondary: null, ...extra });
  switch (next.kind) {
    case 'stopped': return base('stopped', T.hero.stopped, { primary: { label: T.hero.stopped.button, action: 'release', ...(laptop ? {} : { disabledReason: T.onlyLaptop }) } });
    case 'account': {
      const names = LIST.format(next.platforms.map((p) => PLATFORM_NAME[p] ?? p));
      return base('account', T.hero.account, { context: fmt(T.hero.account.context, { video: quoted(video), platforms: names }), primary: { label: T.hero.account.button, href: '#/settings/accounts' } });
    }
    case 'ready': return base('ready', T.hero.ready, { context: withMore(fmt(T.hero.ready.context, { video: quoted(video) }), T.hero.ready.more, next.count), facts: factsOf(detail), primary: { label: T.hero.ready.button, action: 'publish' }, secondary: open });
    case 'review': return base('review', T.hero.review, { context: withMore(fmt(T.hero.review.context, { video: quoted(video) }), T.hero.review.more, next.count), primary: { label: T.hero.review.button, href: videoHref(video.id) } });
    case 'record': return base('record', T.hero.record, { context: withMore(fmt(T.hero.record.context, { video: quoted(video) }), T.hero.record.more, next.count), primary: { label: T.hero.record.button, href: videoHref(video.id) } });
    default: return base('none', T.hero.none, { context: problemCount ? T.hero.none.contextProblems : T.hero.none.context, primary: { label: T.hero.none.button, href: '#/ideas' } });
  }
}

// ---------- the lists ----------
const oldestFirst = (a, b) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0);
const brief = (v) => ({ id: v.id, title: v.title });

function recordOf(videos) {
  const waiting = videos.filter((v) => stageOf(v) === 'record').sort(oldestFirst);
  return { count: waiting.length, items: waiting.slice(0, RECORD_ROWS).map((v) => ({ ...brief(v), reason: v.reason })), more: Math.max(0, waiting.length - RECORD_ROWS) };
}

const workingOf = (videos) => videos.map((v) => ({ ...brief(v), stage: stageOf(v) })).filter((v) => v.stage === 'writing' || v.stage === 'editing').slice(0, WORKING_ROWS);

const planOf = (b) => (Array.isArray(b?.sections) ? b.sections.slice(0, PLAN_SECTIONS).map((s) => ({
  key: String(s.key ?? ''), title: String(s.title ?? ''), lines: (Array.isArray(s.lines) ? s.lines : []).slice(0, PLAN_LINES).map(String), href: IN_APP_HASH.test(String(s.href ?? '')) ? s.href : null,
})) : []);

function mineOf(data, tz) {
  const day = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: tz }).format(new Date(iso));
  return (Array.isArray(data?.videos) ? data.videos : []).slice(0, MINE_ROWS).map((v) => ({
    name: String(v.name ?? ''),
    title: String(v.title ?? v.name ?? ''),
    chips: (Array.isArray(v.posts) ? v.posts : []).map((p) => ({ platform: PLATFORM_SHORT[p.platform] ?? String(p.platform), views: p.views == null ? '' : Number(p.views).toLocaleString('en-IN') })),
    when: v.publishedAt ? fmt(T.mine.posted, { date: day(v.publishedAt) }) : v.addedAt ? fmt(T.mine.added, { date: day(v.addedAt) }) : '',
  }));
}

const HOUR_MS = 3_600_000;
/** "just now", "5 hours ago", "3 days ago": how long ago an ISO time was. */
function agoOf(iso, now) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const hours = Math.max(0, Math.floor((now - t) / HOUR_MS));
  if (hours < 1) return T.queue.justNow;
  if (hours < 48) return plural(hours, T.queue.hoursAgo);
  return plural(Math.floor(hours / 24), T.queue.daysAgo);
}

/** The time a scheduled video goes out: the earliest planned post that is still open. null when no post has a time. */
function goesOutAt(video) {
  const times = video.posts.filter((p) => p.state === 'scheduled' || p.state === 'scheduled_remote' || p.state === 'pending').map((p) => Date.parse(p.scheduledAt ?? '')).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

/**
 * Ready and coming up: EVERY approved video waiting for his publish tap (newest first, so a video approved weeks ago cannot hide today's)
 * and every scheduled one (soonest first, those without a time last). The first ready row is the lead card's video.
 */
function queueOf(videos, { now, tz }) {
  const when = (ms) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(new Date(ms));
  const ready = newestFirst(videos.filter((v) => stageOf(v) === 'ready'));
  const upcoming = videos.filter((v) => stageOf(v) === 'scheduled').map((v) => ({ v, at: goesOutAt(v) }))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return {
    ready: { count: ready.length, items: ready.slice(0, QUEUE_ROWS).map((v, i) => ({ ...brief(v), next: i === 0, since: agoOf(v.updatedAt, now) })), more: Math.max(0, ready.length - QUEUE_ROWS) },
    upcoming: { count: upcoming.length, items: upcoming.slice(0, QUEUE_ROWS).map(({ v, at }) => ({ ...brief(v), when: at == null ? T.queue.noTime : when(at) })), more: Math.max(0, upcoming.length - QUEUE_ROWS) },
  };
}

function jobsLineOf(running, pulse) {
  const failed = (pulse?.types24h ?? []).reduce((sum, t) => sum + (Number(t.failed) || 0), 0);
  return [running.length ? plural(running.length, T.jobs.running) : '', failed ? plural(failed, T.jobs.failed) : ''].filter(Boolean).join(' ');
}

function stripOf(now, tz) {
  const part = (type, parts) => parts.find((p) => p.type === type)?.value ?? '';
  const parts = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }).formatToParts(new Date(now));
  return `${part('weekday', parts)} ${part('day', parts)} ${part('month', parts)}`;
}

/** The page model. Every number in it comes from the one snapshot. `now` and `tz` are parameters (tests); `laptop` false = this is the phone. */
export function buildToday(inputs, { now = Date.now(), tz = 'Asia/Kolkata', laptop = true } = {}) {
  const { snapshot: snap, overview, accounts = null, settings = null, pulse = null, running = [], detail = null, aiPause = null, preflight = null } = inputs;
  const next = nextAction({ videos: snap.videos, overview, accounts, settings });
  const workerPaused = snap.problems.some((r) => r.id === 'worker-paused');
  const base = aiPause ? buildProblems(overview, { videos: snap.videos, workerPaused, aiPause, now }) : snap.problems;
  const rows = withPreflight(base, preflight);
  // Preflight rows count as problems too: the day line, the badge and the hero never say "all clear" beside a preflight block.
  const counted = rows.length > base.length ? { ...snap, problemCount: snap.problemCount + rows.length - base.length } : snap;
  const day = daySummary(counted);
  return Object.freeze({
    status: 'ready',
    strip: stripOf(now, tz),
    snapshot: snap,
    day,
    summary: day.text,
    empty: day.empty,
    badge: appCountsDetail(counted),
    problems: laptop ? rows : phoneProblems(rows),
    jobsLine: jobsLineOf(running, pulse),
    hero: heroOf(next, { detail, problemCount: counted.problemCount, laptop }),
    film: { counts: snap.counts, needsYou: snap.needsYou },
    queue: queueOf(snap.videos, { now, tz }),
    record: recordOf(snap.videos),
    working: workingOf(snap.videos),
    plan: planOf(inputs.brief),
    mine: mineOf(inputs.mine, tz),
  });
}

/** What the publish sheet (shared/publish-sheet.js) takes for the lead video. `posts` null = the sheet loads the posts itself (for the one-a-day check); [] would switch that check off. */
export function publishInput(video, { accounts = null, settings = null, detail = null, posts = null } = {}) {
  const { approvalId, lockedPlatforms } = detail ?? {};
  return {
    video: { id: video.id, title: video.title, targetPlatforms: [...video.targets], ...(approvalId ? { approvalId } : {}), ...(lockedPlatforms ? { lockedPlatforms } : {}), plannedAt: detail?.plannedAt ?? null, durationS: detail?.durationS ?? null, fbReady: Boolean(detail?.urlsFb), fbNeedsReview: Boolean(detail?.fbNeedsReview) },
    accounts, settings, posts,
  };
}
