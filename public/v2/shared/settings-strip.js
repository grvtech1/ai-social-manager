// Phase 1 (settings-ux): pure rule-strip builders for Calendar, Ideas, the publish sheet and Home.
// Each function takes a settings object and returns a frozen { text, href, tone } describing the active rule.
// No DOM, no network. Uses fieldHref from settings-index.js so the link is always a validated deep link.
// Immutable: inputs are never mutated; a new frozen object is returned every call.
import { fieldHref } from '../features/settings/settings-index.js';
import { STRINGS } from '../strings/en.js';

const C = STRINGS.context.strip;
const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : _));

// ---------- postingStrip ----------
const PLATFORM_NAMES = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });

function platformPhrase(platforms) {
  const p = Array.isArray(platforms) ? platforms.filter((x) => PLATFORM_NAMES[x]) : [];
  if (p.length === 0) return C.posting.platforms.none;
  if (p.length === 1) return C.posting.platforms[p[0]] ?? `on ${PLATFORM_NAMES[p[0]]}`;
  if (p.length >= 3) return C.posting.platforms.three;
  const key = p.slice().sort().join('');
  if (key === 'facebookyoutube' || key === 'youtubefacebook') return C.posting.platforms.youtubeFacebook;
  if (key === 'facebookinstagram' || key === 'instagramfacebook') return C.posting.platforms.instagramFacebook;
  return C.posting.platforms.youtubeInstagram;
}

/** "18:30" -> "6:30 PM" (a value that is not HH:MM is shown as it is). */
export function clock(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return String(hhmm ?? '');
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}
const zoneName = (tz) => (/^Asia\/(Kolkata|Calcutta)$/.test(tz) ? C.indiaTime : tz);

function missedText(policy, strings) {
  if (policy === 'publish_if_within_window') return strings.missedWindow;
  if (policy === 'skip') return strings.missedSkip;
  return strings.missedHold; // hold_for_review or unknown
}

/**
 * Calendar: the posting time strip.
 * Returns { text, href, tone } describing when posts go out.
 */
export function postingStrip(settings) {
  // No settings loaded: say nothing rather than a made-up time (the same rule for every strip below).
  if (!settings?.publishing) return null;
  const pub = settings.publishing;
  const time = pub.postTimes?.youtube ?? '';
  const tz = pub.timezone ?? '';
  const platforms = pub.platforms ?? [];
  const missed = missedText(pub.missedPolicy, C.posting);
  const platPhrase = platformPhrase(platforms);
  const timePart = time ? `${C.posting.prefix} ${clock(time)}${tz ? ` ${zoneName(tz)}` : ''}` : C.posting.prefix;
  const text = platPhrase ? `${timePart} ${platPhrase}. ${missed}` : `${timePart}. ${missed}`;
  return Object.freeze({ text: text.trim(), href: fieldHref('publishing.postTimes.youtube'), tone: 'info', link: C.posting.changeText });
}

// ---------- planStrip ----------
/**
 * Calendar 30-day fold: the plan rules strip.
 * Returns { text, href, tone } describing videos-per-day, content mix and draft lead.
 */
export function planStrip(settings) {
  if (!settings?.production) return null;
  const prod = settings.production;
  const mix = settings?.contentMix ?? {};
  const n = prod.ideasPerDay ?? 1;
  const ahead = prod.autoDraftDaysAhead ?? 0;
  const videoLine = n === 1 ? C.plan.video.one : fill(C.plan.video.other, { n });
  const mixLine = fill(C.plan.mix, { tutorial: mix.tutorial ?? 0, news: mix.news ?? 0, experiment: mix.experiment ?? 0 });
  const draftLine = ahead > 1 ? fill(C.plan.draft.other, { n: ahead }) : ahead === 1 ? C.plan.draft.one : C.plan.draft.off;
  const text = `${videoLine} ${mixLine} ${draftLine}`;
  return Object.freeze({ text: text.trim(), href: fieldHref('production.ideasPerDay'), tone: 'info', link: C.plan.changeText });
}

// ---------- researchStrip ----------
/**
 * Ideas actions row: the research rules strip.
 * Returns { text, href, tone } describing research scope, news age and blocked topics.
 */
export function researchStrip(settings) {
  if (!settings?.research) return null;
  const research = settings.research;
  const days = research.newsMaxAgeDays ?? 7;
  const time = research.dailyTime ?? '';
  const excluded = Array.isArray(research.excludeTopics) ? research.excludeTopics.filter(Boolean) : [];
  const scope = C.research.scopes[research.scope ?? ''] ?? C.research.scopes.default;
  const textTpl = days === 1 ? C.research.text.one : C.research.text.other;
  let text = fill(textTpl, { scope, days, time: clock(time) });
  if (excluded.length > 0) {
    const blockedTpl = excluded.length === 1 ? C.research.blocked.one : fill(C.research.blocked.other, { n: excluded.length });
    text = `${text} ${blockedTpl}`;
  }
  return Object.freeze({ text: text.trim(), href: fieldHref('research.newsMaxAgeDays'), tone: 'info', link: C.research.changeText });
}

// ---------- publishDefaultsStrip ----------
/**
 * Publish sheet: the defaults line.
 * Returns { text, href, tone } — tone 'warn' when mode is export_only.
 */
export function publishDefaultsStrip(settings) {
  if (!settings?.publishing) return null;
  const pub = settings.publishing;
  const mode = pub.mode ?? 'publish_approved';
  const missed = missedText(pub.missedPolicy, C.publishDefaults);
  let text;
  if (mode === 'export_only') {
    text = C.publishDefaults.exportOnly;
  } else if (mode === 'auto') {
    text = `${C.publishDefaults.auto} ${missed}`;
  } else {
    text = `${C.publishDefaults.approved} ${missed}`;
  }
  const tone = mode === 'export_only' ? 'warn' : 'info';
  return Object.freeze({ text: text.trim(), href: fieldHref('publishing.mode'), tone, link: C.publishDefaults.changeText });
}

// ---------- aiPauseRow ----------
/**
 * Home problems banner: the AI paused row (returned only when the pause is still active).
 * Returns frozen { text, href, tone } when now < aiPause.until, else null.
 * aiPause = { model, reason, until } (from GET /api/settings aiPause field).
 */
export function aiPauseRow(aiPause, now) {
  if (!aiPause || !aiPause.until) return null;
  const untilMs = new Date(aiPause.until).getTime();
  if (Number.isNaN(untilMs) || untilMs <= (now ?? Date.now())) return null;
  const text = fill(C.aiPause.text, { model: aiPause.model ?? '', reason: aiPause.reason ?? '' });
  return Object.freeze({ text, href: '#/settings/ai?tab=ai&field=ai.provider', tone: 'warn' });
}
