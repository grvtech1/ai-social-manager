// Tests for WP-D: India/US-hw scoring changes and pickWeeklyTopics helper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreTopic } from '../src/research/score.js';
import { pickWeeklyTopics, tierOfUrl, whyChips, sameStory, words } from '../public/js/picks.js';

// Minimal evidence fixture (one primary vendor source).
const primaryEv = [{ trust_tier: 'primary', is_vendor: true, publisher: 'OpenAI', status: 'active', published_at: new Date().toISOString(), claims: [] }];

// ─── Scoring: US-only hardware penalty ──────────────────────────────────────

test('US-only hardware topics score lower than Indian-audience topics', () => {
  const usHw = scoreTopic({ title: 'NVIDIA RTX Spark Windows PCs', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });
  const india = scoreTopic({ title: 'Gemini ka naya free feature Indian students ke liye', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });

  assert.ok(
    india.score > usHw.score,
    `India topic (${india.score.toFixed(3)}) should outscore US-hw topic (${usHw.score.toFixed(3)})`,
  );

  // audienceRelevance specifically must carry the penalty/bonus.
  assert.ok(
    india.breakdown.audienceRelevance.value > usHw.breakdown.audienceRelevance.value,
    'India topic audienceRelevance should be higher',
  );
});

test('RTX title gets the US-hw penalty in the audienceRelevance reason', () => {
  const r = scoreTopic({ title: 'RTX 5090 review for gamers', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /US-only hardware/i);
});

test('India-relevant topic gets the India bonus in the audienceRelevance reason', () => {
  const r = scoreTopic({ title: 'UPI se payment kaise kare free mein', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /India-relevant/i);
});

test('GeForce GPU title is penalised', () => {
  const r = scoreTopic({ title: 'New GeForce driver update', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.ok(r.breakdown.audienceRelevance.value < 0.4, `Expected < 0.4, got ${r.breakdown.audienceRelevance.value}`);
});

test('macOS-only title is penalised', () => {
  const r = scoreTopic({ title: 'macOS Sequoia update for MacBook', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.ok(r.breakdown.audienceRelevance.value < 0.4, `Expected < 0.4, got ${r.breakdown.audienceRelevance.value}`);
});

test('Hindi/Bharat in title gives India bonus', () => {
  const r = scoreTopic({ title: 'ChatGPT ab Hindi mein baat karega', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /India-relevant/i);
  assert.ok(r.breakdown.audienceRelevance.value >= 0.65);
});

test('rupee sign in text gives India bonus', () => {
  const r = scoreTopic({ title: 'AI tool jo ₹ mein milta hai India mein', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /India-relevant/i);
});

test('general AI topic without India or US-hw terms is unaffected', () => {
  const r = scoreTopic({ title: 'New AI writing assistant launched', kind: 'time_sensitive' }, primaryEv, { history: [] });
  // No penalty, no bonus; score should stay at base+learner level.
  assert.ok(!r.breakdown.audienceRelevance.reason.includes('US-only'));
  assert.ok(!r.breakdown.audienceRelevance.reason.includes('India-relevant'));
});

test('existing test: practical how-to still outranks corporate PR', () => {
  const howTo = scoreTopic({ title: 'How to use the new study mode for beginners', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });
  const corp = scoreTopic({ title: 'Company announces graduate fellowships and awards', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });
  assert.ok(howTo.score > corp.score, 'practical how-to outranks corporate PR');
});

// ─── 19 Oct: enterprise news down, a live trend up ──────────────────────────

test('vendor enterprise news (two NVIDIA blog posts the picks showed) scores below news viewers use', () => {
  const b2b = ['NVIDIA Advances Agentic Security for Media, From European Public Service Broadcasting to Global Content Production', 'European Cities Deploy NVIDIA-Powered AI Agents to Run Smarter Urban Operations'];
  const used = scoreTopic({ title: 'WhatsApp ka naya AI feature: ab chat ka summary milega', kind: 'time_sensitive' }, primaryEv, { history: [] });
  for (const title of b2b) {
    const r = scoreTopic({ title, kind: 'time_sensitive' }, primaryEv, { history: [] });
    assert.match(r.breakdown.audienceRelevance.reason, /business\/enterprise news/, title);
    assert.ok(r.score < used.score, `${title}: ${r.score} vs ${used.score}`);
  }
  // News his viewers use that shares a word with enterprise news is not marked down.
  const consumer = ['OpenAI deploys a new ChatGPT model for free users', 'Jio brings 5G to 50 more cities in India', 'Government warns of a new WhatsApp scam: how to stay safe', 'Instagram broadcast channels get AI replies', 'Gemini can now run operations on your Google Drive files'];
  for (const title of consumer) {
    assert.doesNotMatch(scoreTopic({ title, kind: 'time_sensitive' }, primaryEv, { history: [] }).breakdown.audienceRelevance.reason, /enterprise/, title);
  }
});

test('a live trend is demand: Google India searches or YouTube India trending; older than 36 h it counts no more', async () => {
  const { demandLabel } = await import('../src/research/score.js');
  const now = new Date('2026-10-19T18:00:00Z');
  const seen = (h) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const settings = { research: { trendingMinHnPoints: 150 } };
  const google = { trend: { source: 'google', query: 'iphone 17 pro', traffic: 20000, trafficLabel: '20K+', seenAt: seen(2) } };
  const g = scoreTopic({ title: 'iPhone 17 Pro price cut in India', kind: 'time_sensitive' }, primaryEv, { history: [], demand: google, now });
  assert.ok(g.breakdown.demand.value >= 0.7, String(g.breakdown.demand.value));
  assert.match(g.breakdown.demand.reason, /Google India: 20K\+ searches/);
  assert.equal(demandLabel(google, settings, now), 'trending');
  const yt = { trend: { source: 'youtube', title: 'iPhone 17 Pro unboxing', rank: 3, views: 900000, seenAt: seen(5) } };
  assert.match(scoreTopic({ title: 'iPhone 17 Pro', kind: 'time_sensitive' }, primaryEv, { history: [], demand: yt, now }).breakdown.demand.reason, /YouTube India trending #3/);
  const stale = { trend: { ...google.trend, seenAt: seen(48) } };
  assert.equal(scoreTopic({ title: 'iPhone 17 Pro price cut in India', kind: 'time_sensitive' }, primaryEv, { history: [], demand: stale, now }).breakdown.demand.value, 0);
  assert.equal(demandLabel(stale, settings, now), 'editorial_recommendation');
  // A trend adds to the demand a topic had; it never takes a stronger one away.
  const both = { available: true, provider: 'youtube_search', medianViews: 5_000_000, matches: 8, windowDays: 14, trend: google.trend };
  const r = scoreTopic({ title: 'iPhone 17 Pro price cut in India', kind: 'time_sensitive' }, primaryEv, { history: [], demand: both, now });
  assert.ok(r.breakdown.demand.value >= 0.9 && /median/.test(r.breakdown.demand.reason) && /Google India/.test(r.breakdown.demand.reason), r.breakdown.demand.reason);
});

// ─── pickWeeklyTopics ────────────────────────────────────────────────────────

const NOW = new Date('2026-10-11T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function makeTopic(overrides) {
  return {
    id: 't1',
    // A title of its own per topic: the picks leave out near-duplicate titles.
    title: `Story about ${overrides.id ?? 't1'}word`,
    status: 'candidate',
    score: 0.5,
    expires_at: null,
    created_at: new Date(NOW.getTime() - DAY).toISOString(),
    updated_at: new Date(NOW.getTime() - DAY).toISOString(),
    ...overrides,
  };
}

test('pickWeeklyTopics returns at most 5 topics', () => {
  const topics = Array.from({ length: 10 }, (_, i) => makeTopic({ id: `t${i}`, score: i * 0.1 }));
  const picks = pickWeeklyTopics(topics, NOW);
  assert.ok(picks.length <= 5, `Expected ≤ 5, got ${picks.length}`);
});

test('pickWeeklyTopics filters out expired topics', () => {
  const expired = makeTopic({ id: 'exp', expires_at: new Date(NOW.getTime() - DAY).toISOString() });
  const active = makeTopic({ id: 'act', expires_at: new Date(NOW.getTime() + DAY).toISOString() });
  const picks = pickWeeklyTopics([expired, active], NOW);
  assert.ok(picks.every((t) => t.id !== 'exp'), 'expired topic must not appear');
  assert.ok(picks.some((t) => t.id === 'act'), 'active topic must appear');
});

test('pickWeeklyTopics filters out dismissed/produced topics', () => {
  const dismissed = makeTopic({ id: 'dis', status: 'dismissed' });
  const candidate = makeTopic({ id: 'cand', status: 'candidate' });
  const picks = pickWeeklyTopics([dismissed, candidate], NOW);
  assert.ok(picks.every((t) => t.id !== 'dis'), 'dismissed topic must not appear');
  assert.equal(picks.length, 1);
});

test('pickWeeklyTopics prefers this-week topics over older ones', () => {
  const old = makeTopic({ id: 'old', score: 0.9, updated_at: new Date(NOW.getTime() - 10 * DAY).toISOString() });
  const fresh = makeTopic({ id: 'fresh', score: 0.3, updated_at: new Date(NOW.getTime() - 2 * DAY).toISOString() });
  const picks = pickWeeklyTopics([old, fresh], NOW);
  // fresh (this week, score 0.3) should appear before old (10 days ago, score 0.9)
  assert.equal(picks[0].id, 'fresh', 'this-week topic should be first even if score is lower');
  assert.equal(picks[1].id, 'old');
});

test('pickWeeklyTopics sorts by score within same recency group', () => {
  const t1 = makeTopic({ id: 't1', score: 0.3, updated_at: new Date(NOW.getTime() - 2 * DAY).toISOString() });
  const t2 = makeTopic({ id: 't2', score: 0.7, updated_at: new Date(NOW.getTime() - 3 * DAY).toISOString() });
  const picks = pickWeeklyTopics([t1, t2], NOW);
  assert.equal(picks[0].id, 't2', 'higher score wins within same week');
});

test('pickWeeklyTopics with no topics returns empty array', () => {
  assert.deepEqual(pickWeeklyTopics([], NOW), []);
});

test('pickWeeklyTopics never mutates input topics', () => {
  const input = [makeTopic({ id: 't1' }), makeTopic({ id: 't2' })];
  const original = JSON.stringify(input);
  pickWeeklyTopics(input, NOW);
  assert.equal(JSON.stringify(input), original, 'input array must not be mutated');
});

test('pickWeeklyTopics: at most 2 from one publisher, never two tellings of one story; the next best fill in', () => {
  const ev = (publisher) => [{ publisher }];
  const nvTitles = ['NVIDIA agentic security for media broadcasting', 'European cities deploy smarter urban agents', 'Omniverse factory digital twins for manufacturers'];
  const nvidia = nvTitles.map((title, i) => makeTopic({ id: `nv${i + 1}`, title, score: 0.9 - i * 0.01, evidence: ev('NVIDIA') }));
  const dupA = makeTopic({ id: 'dupA', title: 'WhatsApp brings usernames to chats in India', score: 0.8, evidence: ev('Mint') });
  const dupB = makeTopic({ id: 'dupB', title: 'WhatsApp usernames in chats: India rollout begins', score: 0.79, evidence: ev('The Indian Express') });
  const rest = [1, 2, 3].map((i) => makeTopic({ id: `r${i}`, score: 0.5 - i * 0.01, evidence: ev(`Pub${i}`) }));
  const ids = pickWeeklyTopics([...nvidia, dupA, dupB, ...rest], NOW).map((t) => t.id);
  assert.deepEqual(ids, ['nv1', 'nv2', 'dupA', 'r1', 'r2']);
});

test('why a pick: a live trend first, then sites, audience, how useful and how fresh, in plain words; at most 4', () => {
  const now = Date.parse('2026-10-19T18:00:00Z');
  const t = {
    demand: { trend: { source: 'google', trafficLabel: '20K+', seenAt: '2026-10-19T16:00:00Z' } },
    evidence: [{ publisher: 'Mint', published_at: '2026-10-19T12:00:00Z' }, { publisher: 'The Indian Express', published_at: '2026-10-19T10:00:00Z' }],
    breakdown: { audienceRelevance: { value: 0.9, reason: 'mentions tools learners use; India-relevant topic (+)' }, practicalUsefulness: { value: 1 } },
  };
  assert.deepEqual(whyChips(t, now).map((c) => c.text), ['🔥 Google India: 20K+ searches', 'Covered by 2 sources', 'India-relevant', 'How-to']);
  assert.equal(whyChips(t, now)[0].hot, true);
  const stale = { ...t, demand: { trend: { ...t.demand.trend, seenAt: '2026-10-17T10:00:00Z' } }, label: 'editorial_recommendation', breakdown: { audienceRelevance: { value: 0.75, reason: '' }, practicalUsefulness: { value: 0.75 } } };
  assert.deepEqual(whyChips(stale, now).map((c) => c.text), ['Covered by 2 sources', 'Relevant to your viewers', 'Useful', '6 hours old']);
  assert.deepEqual(whyChips({}, now), [], 'nothing known: no chips (the card says its takeaway instead)');
  const gnews = { demand: { trend: { source: 'gnews', rank: 3, sites: 2, seenAt: '2026-10-19T16:00:00Z' } } };
  assert.deepEqual(whyChips(gnews, now).map((c) => c.text), ['🔥 Google News India: top story #3']);
});

test('a news link is "reputable" by its web address, never by the name a feed gives it', () => {
  assert.deepEqual(['https://www.livemint.com/technology/x.html', 'https://indianexpress.com/article/x/', 'https://gadgets.ndtv.com/mobiles/x'].map(tierOfUrl), ['reputable', 'reputable', 'reputable']);
  // A look-alike address, an unknown site, and no link at all.
  assert.deepEqual(['https://ndtv.com.evil.example/x', 'https://notlivemint.com/x', 'https://www.gsmarena.com/x', '', 'not a url'].map(tierOfUrl), ['community', 'community', 'community', 'community', 'community']);
});

test('the page and the server agree on how long a trend counts', async () => {
  const server = await import('../src/research/score.js');
  const page = await import('../public/js/picks.js');
  assert.equal(page.TREND_FRESH_HOURS, server.TREND_FRESH_HOURS);
});

test('pickWeeklyTopics accepts a Date object or ISO string as "now"', () => {
  const t = makeTopic({ updated_at: '2026-10-10T00:00:00Z' });
  const r1 = pickWeeklyTopics([t], new Date('2026-10-11T00:00:00Z'));
  const r2 = pickWeeklyTopics([t], '2026-10-11T00:00:00Z');
  assert.equal(r1.length, 1);
  assert.equal(r2.length, 1);
});

// C6: sameStory and words are now exported for use by daily.js.
test('sameStory and words are exported from picks.js (C6)', () => {
  assert.equal(typeof sameStory, 'function', 'sameStory must be an exported function');
  assert.equal(typeof words, 'function', 'words must be an exported function');
  // Verify sameStory behaviour is unchanged: two titles sharing enough words are the same story.
  const a = words('Gemini Tasks ab India mein free');
  const b = words('Gemini Tasks is now free in India');
  assert.ok(sameStory(a, b), 'two Gemini Tasks titles must be the same story');
  const c = words('WhatsApp adds schedule messages feature');
  assert.ok(!sameStory(a, c), 'Gemini Tasks and WhatsApp are different stories');
});
