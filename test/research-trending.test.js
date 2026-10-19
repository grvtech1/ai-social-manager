// "Abhi trending" (19 Oct, his ask): Google searches in India (the public daily-trends feed), Google News India's top
// Technology stories, and YouTube India's most popular Science & Technology videos, each kept to what the channel
// covers and each saying why it trends; a research topic a trend matches gets it as demand. No network here: the
// feeds are fixtures (trimmed from the real ones of 19 Oct), YouTube a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { namedAfterPage, titleIsOwners } from '../src/research/evidence.js';
import { collectTrending, GNEWS_URL, googleNewsTrending, googleTrending, parseGoogleNewsRss, parseTraffic, parseTrendsRss, trendSlot, trendingView, youtubeTrending } from '../src/research/trending.js';

const XML = fs.readFileSync(new URL('./fixtures/google-trends-in.xml', import.meta.url), 'utf8');
const NEWS = fs.readFileSync(new URL('./fixtures/google-news-tech-in.xml', import.meta.url), 'utf8');
const feed = (xml = XML) => async () => ({ ok: true, status: 200, text: xml });
// Both Google feeds by their address, as the job asks for them.
const feeds = async (url) => ({ ok: true, status: 200, text: url === GNEWS_URL ? NEWS : XML });
const NOW = new Date('2026-10-19T18:00:00Z');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

test('traffic labels read as numbers; the feed parses with its news links, never a non-web link', () => {
  assert.deepEqual(['200+', '20K+', '2.5K+', '1M+', '5,000+', 'lots', null].map(parseTraffic), [200, 20000, 2500, 1000000, 5000, null, null]);
  const items = parseTrendsRss(XML);
  assert.deepEqual(items.map((i) => [i.query, i.traffic]), [['iphone 17 pro', 20000], ['chatgpt down', 5000], ['bigg boss tamil season 10', 200], ['tata electronics shares', 2000]]);
  assert.equal(items[0].startedAt, '2026-10-19T15:40:00.000Z');
  assert.deepEqual(items[0].news.map((n) => n.source), ['Mint'], 'the javascript: link is dropped');
  assert.equal(items[0].news[0].title, 'iPhone 17 Pro gets a price cut in India: new price, offers & how to buy');
});

test('Google India, kept to the channel: AI and tech trends in, film, cricket and shares out; AI only keeps AI', async () => {
  const both = await googleTrending({ fetchImpl: feed(), scope: 'ai_tech' });
  assert.equal(both.ok, true);
  assert.deepEqual(both.items.map((i) => i.query), ['iphone 17 pro', 'chatgpt down']);
  assert.equal(both.total, 4);
  const ai = await googleTrending({ fetchImpl: feed(), scope: 'ai' });
  assert.deepEqual(ai.items.map((i) => i.query), ['chatgpt down']);
  const down = await googleTrending({ fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND trends.google.com'); }, scope: 'ai_tech' });
  assert.deepEqual([down.ok, down.items.length], [false, 0]);
  assert.match(down.error, /ENOTFOUND/);
});

test('YouTube India, Science & Technology: rank, views and views an hour; AI only keeps AI titles', async () => {
  const yt = { trendingVideos: async () => [
    { rank: 1, videoId: 'a1', title: 'iPhone 17 Pro unboxing in Hindi', channel: 'Tech Burner', views: 900000, publishedAt: hoursAgo(30) },
    { rank: 2, videoId: 'b2', title: 'ChatGPT ka naya feature jo sabko chahiye', channel: 'AI Wala', views: 120000, publishedAt: hoursAgo(10) },
  ] };
  const both = await youtubeTrending({ yt, scope: 'ai_tech', now: NOW });
  assert.equal(both.ok, true);
  assert.deepEqual(both.items.map((i) => [i.rank, i.perHour, i.url]), [[1, 30000, 'https://www.youtube.com/watch?v=a1'], [2, 12000, 'https://www.youtube.com/watch?v=b2']]);
  assert.deepEqual((await youtubeTrending({ yt, scope: 'ai', now: NOW })).items.map((i) => i.videoId), ['b2']);
  const off = await youtubeTrending({ yt: null, scope: 'ai_tech', now: NOW });
  assert.match(off.skipped, /YouTube Data API key/);
});

/** A research topic with evidence from `pubs` publishers, published `ageH` hours before NOW. */
function seed(db, title, pubs, ageH, extra = {}) {
  const ids = pubs.map((publisher) => {
    const id = newId('ev');
    db.run(`INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, trust_tier, status, claims_json)
      VALUES (?, NULL, ?, ?, ?, 'summary', ?, ?, 'reputable', 'active', '[]')`, id, `https://${publisher.toLowerCase().replace(/\W/g, '')}.example.com/${id}`, publisher, title, hoursAgo(ageH), nowIso());
    return id;
  });
  const id = newId('top');
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, score, label, evidence_ids_json, origin, expires_at, created_at, updated_at)
    VALUES (?, ?, 'news', 'ai-news', 'time_sensitive', ?, 0.5, 'editorial_recommendation', ?, 'research', ?, ?, ?)`,
  id, title, extra.status ?? 'candidate', JSON.stringify(ids), new Date(NOW.getTime() + 5 * 86_400_000).toISOString(), hoursAgo(ageH), hoursAgo(ageH));
  return id;
}

test('Google News India top tech stories: headline without its outlet, how many sites carry it, word games and business out', async () => {
  const all = parseGoogleNewsRss(NEWS);
  assert.equal(all.length, 6);
  assert.deepEqual([all[0].title, all[0].source, all[0].sites], ['Galaxy F70 5G Price: Rs 17,999 vs Rs 19,999 Explained', 'tech-insider.org', 4]);
  assert.deepEqual(all[0].outlets, ['tech-insider.org', 'GSMArena.com', 'FoneArena.com', 'TelecomTalk']);
  assert.match(all[0].url, /^https:\/\/news\.google\.com\/rss\/articles\//);
  const both = await googleNewsTrending({ fetchImpl: feeds, scope: 'ai_tech', now: NOW });
  assert.equal(both.ok, true);
  // In: the phone (4 sites), the leak that "hints" at a design (not a word game), the AI story. Out: NYT Strands
  // hints, Apple's stock, and a story four days old.
  assert.deepEqual(both.items.map((s) => [s.rank, s.title.slice(0, 22)]), [[1, 'Galaxy F70 5G Price: R'], [2, 'Samsung Galaxy S27 Ult'], [3, 'Gemini 4 Argon comes f']]);
  assert.deepEqual((await googleNewsTrending({ fetchImpl: feeds, scope: 'ai', now: NOW })).items.map((s) => s.title), ['Gemini 4 Argon comes free to students in India']);
  const down = await googleNewsTrending({ fetchImpl: async () => ({ ok: false, status: 503, text: '' }), scope: 'ai_tech', now: NOW });
  assert.deepEqual([down.ok, down.error], [false, 'HTTP 503']);
});

test('collect: a topic a trend matches gets it as demand (score up, label trending); the view keeps only live topics', async () => {
  const db = freshDb('trending-collect');
  try {
    const settings = settingsFor(db, {});
    const iphone = seed(db, 'Apple iPhone 17 Pro price cut in India: new price and offers', ['Mint'], 8);
    const other = seed(db, 'Some unrelated AI research paper on proteins', ['Mint'], 8);
    const before = db.get('SELECT score FROM topics WHERE id = ?', iphone).score;
    const yt = { trendingVideos: async () => [{ rank: 1, videoId: 'a1', title: 'iPhone 17 Pro unboxing', channel: 'Tech', views: 500000, publishedAt: hoursAgo(20) }] };
    const argon = seed(db, 'Google gives students in India free Gemini 4 Argon', ['Mint'], 6);
    const r = await collectTrending({ db, settings, fetchImpl: feeds, yt, now: NOW });
    assert.deepEqual([r.google, r.gnews, r.youtube, r.matched], [2, 3, 1, 2]);
    const a = parseJson(db.get('SELECT demand_json FROM topics WHERE id = ?', argon).demand_json, {});
    assert.deepEqual([a.trend.source, a.trend.rank, a.trend.sites], ['gnews', 3, 2], 'the Google News top story is its trend');
    assert.match(parseJson(db.get('SELECT score_breakdown_json FROM topics WHERE id = ?', argon).score_breakdown_json, {}).demand.reason, /Google News India: top tech story #3 \(2 sites\)/);
    const t = db.get('SELECT * FROM topics WHERE id = ?', iphone);
    const demand = parseJson(t.demand_json, {});
    assert.deepEqual([demand.trend.source, demand.trend.query, demand.trend.traffic], ['google', 'iphone 17 pro', 20000]);
    assert.equal(t.label, 'trending');
    assert.ok(t.score > before, `score ${before} -> ${t.score}`);
    assert.match(parseJson(t.score_breakdown_json, {}).demand.reason, /Google India: 20K\+ searches/);
    assert.equal(db.get('SELECT label FROM topics WHERE id = ?', other).label, 'editorial_recommendation', 'no trend, no change');
    const view = trendingView(db, { settings, now: NOW });
    assert.equal(view.scope, 'ai_tech');
    assert.deepEqual(view.google.items.map((i) => [i.query, i.topicId ?? null]), [['iphone 17 pro', iphone], ['chatgpt down', null]]);
    assert.equal(view.youtube.items[0].topicId, iphone, 'the unboxing matches the same topic');
    assert.deepEqual(view.gnews.items.map((i) => i.topicId ?? null), [null, null, argon]);
    // Dismissed: the trend still shows, without a link to a topic that is gone.
    db.run("UPDATE topics SET status = 'dismissed' WHERE id = ?", iphone);
    assert.equal(trendingView(db, { settings, now: NOW }).google.items[0].topicId ?? null, null);
  } finally {
    db.close();
  }
});

test('collect: Google down and no YouTube key are said plainly, the rest still works; nothing before the first run', async () => {
  const db = freshDb('trending-down');
  try {
    const settings = settingsFor(db, {});
    assert.equal(trendingView(db, { settings, now: NOW }).fetchedAt, null);
    const r = await collectTrending({ db, settings, fetchImpl: async () => { throw new Error('timed out'); }, yt: null, now: NOW });
    assert.deepEqual([r.google, r.gnews], [0, 0]);
    const view = trendingView(db, { settings, now: NOW });
    assert.equal(view.google.ok, false);
    assert.match(view.google.error, /timed out/);
    assert.match(view.gnews.error, /timed out/);
    assert.match(view.youtube.skipped, /YouTube Data API key/);
    assert.ok(view.fetchedAt);
  } finally {
    db.close();
  }
});

test('a trend no longer seen cools down: past 36 h its topic is scored again, label and score back to its own', async () => {
  const db = freshDb('trending-cool');
  try {
    const settings = settingsFor(db, {});
    const id = seed(db, 'Nothing Phone 4 launch date in India', ['Mint'], 70);
    const old = { trend: { source: 'google', query: 'nothing phone 4', traffic: 50000, trafficLabel: '50K+', seenAt: hoursAgo(48) } };
    db.run("UPDATE topics SET demand_json = ?, label = 'trending', score = 0.9 WHERE id = ?", JSON.stringify(old), id);
    const r = await collectTrending({ db, settings, fetchImpl: feeds, yt: null, now: NOW });
    assert.equal(r.cooled, 1);
    const t = db.get('SELECT label, score, demand_json FROM topics WHERE id = ?', id);
    assert.equal(t.label, 'editorial_recommendation');
    assert.ok(t.score < 0.9, String(t.score));
    assert.equal(parseJson(t.demand_json, {}).trend, undefined, 'the stale trend leaves the topic');
    // Cooled once: the next run leaves it alone (a rescore would mark it updated, as if it were this week's).
    assert.equal((await collectTrending({ db, settings, fetchImpl: feeds, yt: null, now: NOW })).cooled, 0);
  } finally {
    db.close();
  }
});

test('hostile feed text cannot stall the app: a megabyte of it parses at once; a link too long to be real is dropped', () => {
  const t0 = Date.now();
  assert.equal(parseTraffic(`${' '.repeat(1_000_000)}x`), null);
  assert.equal(parseTraffic(`20K${' '.repeat(1_000_000)}+`), null);
  const story = (link, description) => `<rss><channel><item><title>Galaxy F70 explained - GSMArena.com</title><link>${link}</link><description><![CDATA[${description}]]></description><source url="https://www.gsmarena.com">GSMArena.com</source></item></channel></rss>`;
  const [s] = parseGoogleNewsRss(story('https://news.google.com/rss/articles/x', '<font '.repeat(200_000)));
  assert.deepEqual([s.title, s.sites], ['Galaxy F70 explained', 1]);
  assert.deepEqual(parseGoogleNewsRss(story(`https://news.google.com/rss/articles/${'a'.repeat(5000)}`, '')), []);
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
});

test('a topic "Research karo" makes is named after the page it read: a prompt gets it as page text, and it skips no review', () => {
  assert.equal(titleIsOwners({ origin: 'manual', cluster_key: null }), true, 'an idea he typed');
  assert.equal(titleIsOwners({ origin: 'idea_bank' }), true);
  assert.equal(titleIsOwners({ origin: 'manual', cluster_key: 'ev:ev_1' }), false, '"URL add karo": the page title');
  assert.equal(titleIsOwners({ origin: 'research', cluster_key: 'ev:ev_1' }), false);
  assert.equal(titleIsOwners(null), false);
  assert.deepEqual([namedAfterPage({ origin: 'manual', cluster_key: 'ev:ev_1' }), namedAfterPage({ origin: 'research' }), namedAfterPage({ origin: 'manual' }), namedAfterPage(null)], [true, true, false, false]);
});

test('refreshes: 08:00, 12:00, 16:00 and 20:00, one slot at a time (the latest one passed)', () => {
  assert.deepEqual(['07:59', '08:00', '11:59', '13:30', '19:00', '23:10'].map(trendSlot), [null, '08:00', '08:00', '12:00', '16:00', '20:00']);
});
