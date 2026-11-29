// Explainable topic score. Each factor is 0..1 with a stated reason; the total is a weighted sum.
import { clamp, hoursBetween, jaccard, keywords } from '../core/util.js';
import { contentCategory } from './scope.js';
import { clusterLabel } from './radar.js';

// P1 (29 Nov 2026): channelFit added at 0.30; other weights rescaled to sum to 1.00.
// Sum: 0.30+0.08+0.14+0.10+0.10+0.12+0.05+0.06+0.02+0.03 = 1.00
export const WEIGHTS = Object.freeze({
  channelFit: 0.30,
  audienceRelevance: 0.08,
  evidenceStrength: 0.14,
  practicalUsefulness: 0.10,
  freshness: 0.10,
  demand: 0.12,
  visualPotential: 0.05,
  originalAngle: 0.06,
  productionEffort: 0.02,
  shelfLife: 0.03,
});

const LEARNER_TERMS = /\b(free|app|feature|available|learn|education|study|productivity|chatgpt|gemini|claude|copilot|assistant|voice|image|video|search|translate|writing|notebook|agent|mobile|phone|android|iphone|whatsapp|india|small business)\b/i;
const HOW_TO = /\b(for beginners|how to|how-to|tutorial|guide|tips?|step[- ]by[- ]step|you can now|now available|available today|rolling out|workflows?)\b/i;
const LOW_RELEVANCE = /\b(earnings|revenue|funding|raises|valuation|acquir\w*|lawsuit|sues|ipo|stock|board|ceo|executive|data ?cent(er|re)s?|chips?|gpu cluster|kernel|cuda|benchmark leaderboard|quarter|fellowships?|awards?|grants?|hiring|partnership|partners with|customer story|case study|reimagin\w*|summit|conference|keynote|politic\w*|election|congress|senator|tariffs?)\b/i;
// US-only hardware / platform: relevant almost exclusively to US gamers or Apple users; not useful for
// Indian learners on phones or budget PCs. Penalty is applied to the topic title only (evidence may
// describe it; the title is what the creator sees first).
const US_ONLY_HW = /\b(rtx\s*\d*|geforce|radeon\s*(rx\s*\d*)?|windows[ -]?(?:pc|\d{2})|mac\s*os|apple[ -]?silicon|m[1-4][ -]?(?:chip|max|pro|ultra|series)|macbook|imac)\b/i;
// India-relevant signals: language, currency, locale, popular services. A topic that mentions any of
// these is more likely to resonate with a Hinglish-speaking Indian audience.
const INDIA_TERMS = /₹|\b(rupees?|india[n]?|hindi|bharat|upi|jio|paytm|aadhaar|aadhar|hinglish|desi)\b/i;
const USEFUL = /\b(how to|now available|available today|rolling out|free|new feature|you can now|update|launch(es|ed)?|tool|template|guide)\b/i;
const VISUAL = /\b(app|feature|image|video|voice|interface|demo|canvas|editor|screen|chat|search|notebook|agent)\b/i;
const RESEARCH_HEAVY = /\b(paper|arxiv|theorem|preprint|architecture|training run|parameters|tokens per second)\b/i;
// Vendor enterprise news: what companies, cities and broadcasters buy, not what his viewers use (19 Oct: two NVIDIA
// blog posts, "Agentic Security for Media … Public Service Broadcasting" and "European Cities Deploy … Urban
// Operations", were in his week's five picks).
// Left out, as consumer headlines use them too: "customers" ("Airtel customers get free data"), "deploys" ("OpenAI
// deploys … to ChatGPT"), "cities" ("Jio 5G in 50 more cities"), one "government" ("Government warns of a WhatsApp
// scam"), "broadcast" ("Instagram broadcast channels"), and "operations" or "infrastructure" alone.
const ENTERPRISE = /\b(enterprises?|b2b|industr(y|ies|ial)|manufactur\w*|telcos|broadcasters?|public service|governments|smart cit(y|ies)|municipal\w*|urban|supply chain|logistics|data platforms?|(ai|cloud|data|it|network) infrastructure|sovereign|workloads?)\b/i;
// Deals and discount round-ups are shopping, not news (29 Oct 2026: "Deals: Pixel Watch 5 up to $150 off" sat at #9).
const DEALS = /\b(?:deals?|discounts?|\d+% off|[$₹]\s?[\d,]+\s+off|price cut|coupons?|freebies|sale\b)/i;
// News ages (29 Oct 2026): freshness weighs 0.12, so a 10-day-old how-to kept 0.91 and sat above Genie 4 and Gemini 4
// Carbon. A time-sensitive topic keeps its full score for its first day, then halves every three days, down to 30%.
export const NEWS_FULL_HOURS = 24;
export const NEWS_HALF_LIFE_HOURS = 72;
export const NEWS_FLOOR = 0.3;
/** How much of its score a news topic keeps at this age (hours since its newest source). */
export const newsRecency = (ageH) => (ageH <= NEWS_FULL_HOURS ? 1 : clamp(0.5 ** ((ageH - NEWS_FULL_HOURS) / NEWS_HALF_LIFE_HOURS), NEWS_FLOOR, 1));

// P1 (29 Nov 2026): ai_trick / ai_use / tech_fix topics age more slowly — tricks are evergreen-ish.
// Full score for the first 72 h, then 7-day half-life, floor 0.6.
export const TRICK_FULL_HOURS = 72;
export const TRICK_HALF_LIFE_HOURS = 168; // 7 days
export const TRICK_FLOOR = 0.6;
/** How much of its score an ai_trick / ai_use / tech_fix topic keeps at this age. */
export const trickRecency = (ageH) => (ageH <= TRICK_FULL_HOURS ? 1 : clamp(0.5 ** ((ageH - TRICK_FULL_HOURS) / TRICK_HALF_LIFE_HOURS), TRICK_FLOOR, 1));

/** Lanes whose topics age slowly (like evergreen tricks). */
const TRICK_LANES = new Set(['ai_trick', 'ai_use', 'tech_fix']);
// A trend counts as demand this long after it was last seen (trending.js refreshes it four times a day).
export const TREND_FRESH_HOURS = 36;

/** Whether a stored trend (demand.trend) was seen recently enough to count. */
export const trendIsFresh = (trend, now = new Date()) => Boolean(trend?.seenAt) && hoursBetween(trend.seenAt, now) <= TREND_FRESH_HOURS;

/**
 * A live trend as demand: { value, reason }. Google searches: 200 0.6, 2K 0.7, 20K 0.8, 200K 0.9; a Google News India
 * top tech story: 0.75 down by rank; YouTube India: 0.8 down by rank.
 */
function trendDemand(trend) {
  if (trend.source === 'google') {
    const value = clamp(0.6 + 0.1 * (Math.log10(Math.max(1, trend.traffic ?? 200)) - Math.log10(200)), 0.6, 1);
    return { value, reason: `Google India: ${trend.trafficLabel || trend.traffic} searches ("${trend.query}")` };
  }
  if (trend.source === 'gnews') {
    return { value: clamp(0.75 - 0.02 * ((trend.rank ?? 1) - 1), 0.6, 0.75), reason: `Google News India: top tech story #${trend.rank ?? '?'}${trend.sites > 1 ? ` (${trend.sites} sites)` : ''}` };
  }
  return { value: clamp(0.8 - 0.02 * ((trend.rank ?? 1) - 1), 0.6, 0.8), reason: `YouTube India trending #${trend.rank ?? '?'} (Science & Technology)` };
}
const TRUST = { primary: 1, reputable: 0.7, community: 0.4 };

/**
 * @param topic {title, kind}
 * @param evidence array of evidence rows (with trust_tier, is_vendor, publisher, published_at, status, confidence)
 * @param ctx {now, demand, history (array of keyword arrays), excludeTopics, needsDemo}
 */
export function scoreTopic(topic, evidence, ctx) {
  const now = ctx.now ?? new Date();
  const text = `${topic.title} ${evidence.map((e) => e.summary ?? '').join(' ')}`.slice(0, 4000);
  const f = {};
  const r = {};

  // P1 (29 Nov): channelFit factor — how well the title fits the AI-first Hinglish channel.
  // Computed by rescoreTopic and passed in as ctx.fit; 0.5 neutral when not provided.
  const fitResult = ctx.fit ?? null;
  const fitLane = fitResult?.lane ?? null;
  const isTrickLane = TRICK_LANES.has(fitLane);
  if (fitResult) {
    f.channelFit = Math.max(0, Math.min(1, fitResult.fit * fitResult.mult));
    r.channelFit = `${fitResult.laneLabel ?? fitLane} (fit ${fitResult.fit.toFixed(2)}, mult x${fitResult.mult.toFixed(2)})${fitResult.why?.length ? '; ' + fitResult.why.join(', ') : ''}`;
  } else {
    f.channelFit = 0.5;
    r.channelFit = 'no fit info (using neutral 0.5)';
  }

  const excluded = (ctx.excludeTopics ?? []).find((t) => t && text.toLowerCase().includes(t.toLowerCase()));
  if (excluded) {
    f.audienceRelevance = 0;
    r.audienceRelevance = `Matches excluded topic "${excluded}"`;
  } else {
    const learner = LEARNER_TERMS.test(text) ? 0.3 : 0;
    const howTo = HOW_TO.test(topic.title) ? 0.25 : 0;
    const low = LOW_RELEVANCE.test(topic.title) ? -0.4 : 0;
    const research = RESEARCH_HEAVY.test(topic.title) ? -0.15 : 0;
    const usHw = US_ONLY_HW.test(topic.title) ? -0.35 : 0;
    const india = INDIA_TERMS.test(text) ? 0.25 : 0;
    const b2b = ENTERPRISE.test(topic.title) ? -0.3 : 0;
    const deals = DEALS.test(topic.title) ? -0.3 : 0;
    f.audienceRelevance = clamp(0.4 + learner + howTo + low + research + usHw + india + b2b + deals, 0, 1);
    r.audienceRelevance = [
      learner && 'mentions tools learners use',
      howTo && 'practical how-to',
      low && 'industry/corporate/political news (less useful to learners)',
      b2b && 'business/enterprise news (less useful to viewers)',
      deals && 'a deals/discount post (shopping, not news)',
      research && 'research-heavy',
      usHw && 'US-only hardware/platform (less useful to Indian learners)',
      india && 'India-relevant topic (+)',
    ].filter(Boolean).join('; ') || 'general topic';
  }

  const active = evidence.filter((e) => e.status === 'active' || e.status === 'changed');
  const bestTrust = Math.max(0, ...active.map((e) => TRUST[e.trust_tier] ?? 0.3));
  const publishers = new Set(active.map((e) => e.publisher));
  const hasPrimary = active.some((e) => e.trust_tier === 'primary');
  const hasIndependent = active.some((e) => !e.is_vendor);
  const corroboration = publishers.size >= 2 && hasPrimary && hasIndependent ? 0.2 : publishers.size >= 2 ? 0.1 : 0;
  const rumor = active.some((e) => (e.claims ?? []).some((c) => c.type === 'rumor')) ? -0.4 : 0;
  // D-B fix: vendor-only evidence gets a 0.25 penalty — a company announcing its own product is
  // not the same signal as independent press corroborating it. Still counted, just weighted less.
  const vendorPenalty = hasIndependent ? 0 : -0.25;
  f.evidenceStrength = clamp(bestTrust * 0.8 + corroboration + rumor + vendorPenalty, 0, 1);
  // news-radar (25 Oct): show cluster label ("4 outlets · HN 900 pts") when demand_json.cluster is set.
  const cluster = ctx.demand?.cluster;
  const clusterBadge = cluster
    ? ` [${clusterLabel(Array.isArray(cluster.publishers) ? cluster.publishers.length : publishers.size, Number(cluster.hnPoints ?? 0))}]`
    : '';
  r.evidenceStrength = [
    `${publishers.size} publisher(s)`,
    hasPrimary ? 'primary source present' : 'no primary source',
    hasIndependent ? 'independent coverage' : 'vendor-only: no independent coverage',
    rumor ? 'contains rumour' : null,
    publishers.size >= 2 ? `sources: ${[...publishers].join(', ')}` : null,
  ].filter(Boolean).join('; ') + clusterBadge;

  if (topic.kind === 'evergreen') {
    f.freshness = 0.6;
    r.freshness = 'evergreen topic';
  } else {
    const newest = active.map((e) => e.published_at).filter(Boolean).sort().pop();
    const ageH = newest ? hoursBetween(newest, now) : 999;
    if (isTrickLane) {
      // Trick / use-case / fix: 72 h full, then 7-day half-life, floor 0.6 — these age slowly.
      f.freshness = clamp(ageH <= TRICK_FULL_HOURS ? 1 : 0.5 ** ((ageH - TRICK_FULL_HOURS) / TRICK_HALF_LIFE_HOURS), TRICK_FLOOR, 1);
      r.freshness = newest ? `newest source ${Math.round(ageH)}h old (7-day half-life for trick/use/fix lane)` : 'no publication date';
    } else {
      f.freshness = clamp(0.5 ** (ageH / 72), 0, 1);
      r.freshness = newest ? `newest source ${Math.round(ageH)}h old (3-day half-life)` : 'no publication date';
    }
  }

  if (ctx.demand?.available && ctx.demand.provider === 'youtube_search') {
    f.demand = clamp(Math.log10(1 + (ctx.demand.medianViews ?? 0)) / 6, 0, 1);
    r.demand = `YouTube: median ${(ctx.demand.medianViews ?? 0).toLocaleString('en-IN')} views across ${ctx.demand.matches} recent matching shorts (${ctx.demand.windowDays} days)`;
  } else if (ctx.demand?.available) {
    const pts = ctx.demand.points ?? 0;
    const comments = ctx.demand.comments ?? 0;
    f.demand = clamp(Math.log10(1 + pts + comments * 2) / 3, 0, 1);
    r.demand = `Hacker News: ${pts} points, ${comments} comments in matching stories (developer-skewed signal)`;
  } else if (ctx.demand?.audienceQuestions) {
    f.demand = clamp(ctx.demand.audienceQuestions / 5, 0, 1);
    r.demand = `${ctx.demand.audienceQuestions} audience question(s) on this topic`;
  } else {
    f.demand = 0;
    r.demand = 'no demand signal available — editorial recommendation only';
  }
  // A live trend (trending.js) adds to the demand a topic has; it never takes a stronger signal away.
  if (trendIsFresh(ctx.demand?.trend, now)) {
    const t = trendDemand(ctx.demand.trend);
    r.demand = f.demand > 0 ? `${r.demand}; ${t.reason}` : t.reason;
    f.demand = Math.max(f.demand, t.value);
  }

  const actionable = DEALS.test(topic.title) ? 0.35 : HOW_TO.test(topic.title) ? 1 : USEFUL.test(text) && !LOW_RELEVANCE.test(topic.title) ? 0.75 : 0.35;
  f.practicalUsefulness = actionable;
  r.practicalUsefulness = actionable === 1 ? 'a how-to viewers can follow' : actionable > 0.5 ? 'something viewers can act on' : DEALS.test(topic.title) ? 'a shopping deal' : 'informational';

  f.visualPotential = VISUAL.test(text) ? 0.8 : 0.4;
  r.visualPotential = VISUAL.test(text) ? 'can be shown on screen' : 'mostly abstract; needs diagrams';

  const kw = keywords(topic.title);
  const maxSim = Math.max(0, ...(ctx.history ?? []).map((h) => jaccard(kw, h)));
  f.originalAngle = clamp(1 - maxSim * 1.5, 0, 1);
  r.originalAngle = maxSim > 0.3 ? `similar to an earlier video (${Math.round(maxSim * 100)}% keyword overlap)` : 'not covered recently';

  f.productionEffort = ctx.needsDemo ? 0.4 : 0.8;
  r.productionEffort = ctx.needsDemo ? 'needs a real screen recording' : 'diagrams and narration are enough';

  f.shelfLife = topic.kind === 'evergreen' ? 1 : 0.3;
  r.shelfLife = topic.kind === 'evergreen' ? 'evergreen' : 'time-sensitive';

  const total = Object.entries(WEIGHTS).reduce((sum, [k, w]) => sum + w * (f[k] ?? 0), 0);

  // D-B fix: apply a small penalty for topics whose publisher+category combination has been
  // dismissed before ("Galat hai" feedback). 0.1 per dismissal, floor at 0.5 of score (never more
  // than halving). ctx.dismissCounts = { 'Publisher:category': count }.
  let penalizedTotal = total;
  if (ctx.dismissCounts && Object.keys(ctx.dismissCounts).length > 0 && active.length > 0) {
    const primaryPublisher = active[0].publisher ?? '';
    const category = contentCategory(topic.title);
    const dismissCount = ctx.dismissCounts[`${primaryPublisher}:${category}`] ?? 0;
    if (dismissCount > 0) {
      const factor = Math.max(0.5, 1 - dismissCount * 0.1);
      penalizedTotal = total * factor;
    }
  }

  // C5: apply signals from his selection/dismissal history.
  // pubPrior: trusted publisher history (0.8–1.2 × penalizedTotal).
  // likeDismissed: similar to a dismissed title → x0.8.
  // coveredBy: already covered recently → x0.5.
  // interest: an AI entity he keeps covering → +0.03 (never when covered).
  if (ctx.signals && active.length > 0) {
    const { pubPrior, likeDismissed, coveredBy, interest } = ctx.signals;
    const primaryPublisher = active[0].publisher ?? '';
    penalizedTotal *= pubPrior(primaryPublisher);
    if (likeDismissed(topic.title)) penalizedTotal *= 0.8;
    if (coveredBy(topic.title)) penalizedTotal *= 0.5;
    penalizedTotal = Math.min(1, penalizedTotal + interest(topic.title));
  }

  // Coverage (25 Oct 2026): a story many trusted outlets report outranks any single article (Muse, with 25 articles,
  // sat under one-article topics). Each independent trusted outlet past the first adds 0.05, up to 0.25. A big story
  // (src/research/story.js: a personal-AI-agent launch, 3+ trusted outlets in 48 h) is at least BIG_STORY_SCORE.
  const trustedOutlets = new Set(active.filter((e) => (e.trust_tier === 'primary' || e.trust_tier === 'reputable') && !e.is_vendor).map((e) => e.publisher)).size;
  const coverage = clamp(COVERAGE_STEP * (trustedOutlets - 1), 0, COVERAGE_MAX);
  // News ages (see newsRecency); evergreen ideas do not.
  const newestNews = topic.kind === 'evergreen' ? null : active.map((e) => e.published_at).filter(Boolean).sort().pop() ?? null;
  const ageHRecency = newestNews ? hoursBetween(newestNews, now) : null;
  // P1: lane-aware recency — tricks age slowly; news uses the original curve.
  const recency = ageHRecency === null ? 1 : (isTrickLane ? trickRecency(ageHRecency) : newsRecency(ageHRecency));
  // P1: off-lane topics get x0.25 on their final score (they stay discoverable under "All" but never win the daily list).
  const offMult = fitLane === 'off' ? 0.25 : 1;
  // A big story is at least BIG_STORY_SCORE while it is news: up to three days after its busiest window ends.
  // P1: deals clusters can't form bigStory (story.js GENERIC includes "black", "cyber", "prime", etc.)
  // so this floor only fires for genuine AI-launch stories regardless of topic title lane.
  const big = ctx.bigStory ?? null;
  const bigFresh = big && (!big.to || hoursBetween(big.to, now) <= BIG_STORY_FRESH_HOURS);
  const final = clamp(Math.max((penalizedTotal + coverage) * recency * offMult, bigFresh ? BIG_STORY_SCORE : 0), 0, 1);
  const breakdown = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, { value: Math.round((f[k] ?? 0) * 100) / 100, weight: WEIGHTS[k], reason: r[k] }]));
  if (coverage > 0 || big) {
    const lane = big ? `; badi khabar lane (${big.lane}): ${big.outlets} trusted outlets within 48 h${bigFresh ? `, score at least ${BIG_STORY_SCORE}` : ''}` : '';
    breakdown.coverage = { value: Math.round(coverage * 100) / 100, weight: 1, reason: `${trustedOutlets} trusted outlets reported it (+${coverage.toFixed(2)})${lane}` };
  }
  if (recency < 1) {
    breakdown.recency = { value: Math.round(recency * 100) / 100, weight: 1, reason: `newest source ${Math.round(ageHRecency)}h old: news past its first day counts less (x${recency.toFixed(2)})` };
  }
  return { score: Math.round(final * 1000) / 1000, breakdown };
}

export const COVERAGE_STEP = 0.05;
export const COVERAGE_MAX = 0.25;
// 29 Oct 2026: 0.75 left Gemini 4 Carbon, a badi-khabar story, tenth among the picks; it is the biggest news there is.
export const BIG_STORY_SCORE = 0.85;
export const BIG_STORY_FRESH_HOURS = 72;

export function demandLabel(demand, settings, now = new Date()) {
  if (trendIsFresh(demand?.trend, now)) return 'trending';
  if (demand?.available && demand.provider === 'youtube_search') return demand.medianViews >= 100_000 ? 'trending' : 'editorial_recommendation';
  if (demand?.available && (demand.points ?? 0) >= settings.research.trendingMinHnPoints) return 'trending';
  if (demand?.audienceQuestions >= 3) return 'audience_requested';
  return 'editorial_recommendation';
}
