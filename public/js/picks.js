// Pure helpers for the Ideas page: the weekly topic picks (which five, and why each, in plain words) and how far a
// trend's news link is trusted. No side effects, no imports — safe to use in both the browser view and Node tests.

const PER_PUBLISHER = 2;
// How long a trend counts: score.js TREND_FRESH_HOURS (this file cannot import the server's; a test keeps them equal).
export const TREND_FRESH_HOURS = 36;
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'about', 'into', 'this', 'that', 'your', 'you', 'are', 'was', 'will', 'new', 'now', 'how', 'what', 'why', 'its', 'has', 'have', 'ke', 'ki', 'ka', 'hai', 'mein', 'se', 'aur', 'par', 'ko']);

/** A title's words that tell stories apart. */
function words(title) {
  return new Set(String(title ?? '').toLowerCase().split(/[^a-z0-9ऀ-ॿ]+/).filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** Two titles telling one story: two shared words or more, making up most of the shorter title. */
function sameStory(a, b) {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared >= 2 && shared / Math.min(a.size, b.size) >= 0.6;
}

const publisherOf = (t) => t.evidence?.[0]?.publisher ?? null;

/**
 * @param {Array}  topics  Topic objects as returned by GET /api/topics?status=candidate
 * @param {Date}   now     Reference date (default: current time)
 * @returns {Array} At most 5 topics: this-week topics first (by score), then older ones — at most 2 from one
 *   publisher, and never two tellings of one story (19 Oct: three NVIDIA blog posts could fill the week).
 */
export function pickWeeklyTopics(topics, now = new Date()) {
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const weekMs = 7 * 24 * 60 * 60 * 1000;

  // 1. Keep only valid candidates: not expired, not dismissed/archived/produced.
  const active = topics.filter((t) => {
    if (t.status && t.status !== 'candidate') return false;
    if (t.expires_at && new Date(t.expires_at).getTime() < nowMs) return false;
    return true;
  });

  // 2. Tag each topic as this-week (created or updated within the past 7 days).
  //    We use a parallel array so the original objects are never mutated.
  const tagged = active.map((t) => {
    const ts = t.updated_at || t.created_at;
    const inWeek = Boolean(ts) && nowMs - new Date(ts).getTime() <= weekMs;
    return { topic: t, inWeek, words: words(t.title) };
  });

  // 3. Sort: this-week topics first, then by score descending within each group.
  tagged.sort((a, b) => {
    if (a.inWeek !== b.inWeek) return a.inWeek ? -1 : 1;
    return (b.topic.score ?? 0) - (a.topic.score ?? 0);
  });

  // 4. Best first, skipping a third from one publisher and a story already picked; at most 5 original topic objects.
  const picked = [];
  const perPublisher = new Map();
  for (const x of tagged) {
    if (picked.length >= 5) break;
    const pub = publisherOf(x.topic);
    if (pub && (perPublisher.get(pub) ?? 0) >= PER_PUBLISHER) continue;
    if (picked.some((p) => sameStory(p.words, x.words))) continue;
    picked.push(x);
    if (pub) perPublisher.set(pub, (perPublisher.get(pub) ?? 0) + 1);
  }
  return picked.map(({ topic }) => topic);
}

/**
 * Why a pick is worth making, in plain words (19 Oct): a live trend first (Google India searches, YouTube India),
 * then how many sites reported it, who it is for, whether viewers can act on it, and how fresh it is. At most 4.
 */
export function whyChips(t, now = Date.now()) {
  const chips = [];
  const trend = t.demand?.trend;
  if (trend?.seenAt && now - Date.parse(trend.seenAt) <= TREND_FRESH_HOURS * 3_600_000) {
    const text = trend.source === 'google' ? `🔥 Google India: ${trend.trafficLabel || trend.traffic} searches`
      : trend.source === 'gnews' ? `🔥 Google News India: top story #${trend.rank ?? '?'}`
        : `🔥 YouTube India trending #${trend.rank ?? '?'}`;
    chips.push({ hot: true, text });
  } else if (t.label === 'trending') {
    chips.push({ hot: true, text: '🔥 Trending' });
  }
  const sites = new Set((t.evidence ?? []).map((e) => e.publisher)).size;
  if (sites >= 2) chips.push({ text: `${sites} sites ne likha` });
  const a = t.breakdown?.audienceRelevance;
  if (/India-relevant/.test(a?.reason ?? '')) chips.push({ text: 'India se juda' });
  else if ((a?.value ?? 0) >= 0.7) chips.push({ text: 'Aapke viewers ke kaam ka' });
  const p = t.breakdown?.practicalUsefulness?.value ?? 0;
  if (p >= 1) chips.push({ text: 'How-to' });
  else if (p >= 0.75) chips.push({ text: 'Kaam ki cheez' });
  const newest = (t.evidence ?? []).map((e) => e.published_at).filter(Boolean).sort().at(-1);
  const hours = newest ? Math.round((now - Date.parse(newest)) / 3_600_000) : null;
  if (hours !== null && hours >= 0 && hours < 48) chips.push({ text: hours <= 1 ? 'Abhi aaya' : `${hours} ghante purana` });
  return chips.slice(0, 4);
}

/**
 * "Kyun upar hai: …" (news radar, 25 Oct): one plain line on why this story ranks where it does: how many outlets
 * covered it, Hacker News points, a live trend, the security angle, how fresh, else the strongest score factor.
 */
export function whyUp(t, now = Date.now()) {
  const parts = [];
  const story = t.demand?.story;
  if (story?.label && (story.articles ?? 0) >= 2) {
    const events = Object.keys(story.events ?? {}).filter((e) => e !== 'update');
    parts.push(`${story.label}: ${story.articles} articles${events.length ? ` (${events.join(', ')})` : ''}`);
  }
  if (t.demand?.bigStory) parts.push(`badi khabar: ${t.demand.bigStory.lane}, ${t.demand.bigStory.outlets} trusted outlets in 48 h`);
  const cluster = t.demand?.cluster ?? {};
  const outlets = Array.isArray(cluster.publishers) ? cluster.publishers.length : new Set((t.evidence ?? []).map((e) => e.publisher)).size;
  if (outlets >= 3) parts.push(`${outlets} alag outlets ne cover kiya (badi khabar)`);
  else if (outlets === 2) parts.push('2 outlets ne likha');
  const hn = Number(cluster.hnPoints ?? 0);
  if (hn >= 100) parts.push(`HN pe ${hn.toLocaleString('en-IN')} points`);
  const hot = whyChips(t, now).find((c) => c.hot);
  if (hot) parts.push(hot.text.replace(/^🔥\s*/, ''));
  const category = t.demand?.contentCategory ?? t.breakdown?.contentCategory?.value;
  if (category === 'security_incident') parts.push('security alert: viewers ki sites aur accounts pe asar');
  const newest = (t.evidence ?? []).map((e) => e.published_at).filter(Boolean).sort().at(-1);
  const hours = newest ? Math.round((now - Date.parse(newest)) / 3_600_000) : null;
  if (hours !== null && hours >= 0 && hours < 48) parts.push(hours <= 1 ? 'abhi aayi' : `${hours} ghante purani`);
  if (parts.length < 2) {
    const top = Object.values(t.breakdown ?? {}).filter((f) => f && typeof f.value === 'number' && f.reason).sort((a, b) => b.value * (b.weight ?? 1) - a.value * (a.weight ?? 1))[0];
    if (top) parts.push(top.reason);
  }
  if (!parts.length) parts.push(`score ${Number(t.score ?? 0).toFixed(2)}`);
  return `Kyun upar hai: ${parts.slice(0, 4).join(' · ')}`;
}

/**
 * The big-story lane (25 Oct): stories the research marked big (a personal-AI-agent launch, or since 29 Oct a big
 * lab's AI-model launch, covered by 3+ trusted outlets in 48 h). They show on Ideas whatever their rank, most-covered
 * first.
 */
export function bigStoryLane(topics) {
  return topics
    .filter((t) => t.demand?.bigStory && (!t.status || t.status === 'candidate'))
    .sort((a, b) => (b.demand.bigStory.outlets ?? 0) - (a.demand.bigStory.outlets ?? 0) || (b.score ?? 0) - (a.score ?? 0));
}

// Outlets known to report carefully, by their web address: a link on one starts as "reputable" (he can change it in
// the form). The address, never the name a feed gives: a name can say anything.
const REPUTABLE_HOSTS = ['livemint.com', 'indianexpress.com', 'thehindu.com', 'hindustantimes.com', 'timesofindia.indiatimes.com', 'economictimes.indiatimes.com', 'ndtv.com', 'gadgets360.com', 'indiatoday.in', 'business-standard.com', 'moneycontrol.com', 'reuters.com', 'bbc.com', 'bbc.co.uk', 'theverge.com', 'techcrunch.com', 'arstechnica.com', 'wired.com', 'cnbc.com', 'bloomberg.com', '91mobiles.com'];

/** "reputable" for a link on one of those sites (or a part of one, like gadgets.ndtv.com), else "community". */
export function tierOfUrl(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return 'community';
  }
  return REPUTABLE_HOSTS.some((d) => host === d || host.endsWith(`.${d}`)) ? 'reputable' : 'community';
}
