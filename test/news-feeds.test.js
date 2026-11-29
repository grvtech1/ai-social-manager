// D-B: feed source tests — new default sources in config, seedSources behaviour, India price item.
// RED: confirm failures before implementation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { readJsonConfig } from '../src/config.js';
import { seedSources, createSource } from '../src/research/sources.js';
import { parseFeed } from '../src/research/feeds.js';
import { heuristicExtract } from '../src/research/extract.js';
import { indiaSignal } from '../src/research/scope.js';

// ── Verified feed URLs from audit (all live 2026-10-23) ────────────────────────────────────
const REQUIRED_URLS = [
  'https://feeds.feedburner.com/gadgets360-latest', // India tech/gadgets, India pricing (gadgets360.com refuses bots)
  'https://www.xda-developers.com/feed/',         // Workarounds, hidden features
  'https://www.howtogeek.com/feed/',              // How-to tips
  'https://www.androidpolice.com/feed/',          // Android tips
  'https://www.makeuseof.com/feed/',              // How-to productivity
  'https://9to5google.com/feed/',                 // Google/Android news + AI tools
  'https://9to5mac.com/feed/',                    // Apple/iOS workarounds
  'https://news.microsoft.com/feed/',             // Microsoft vendor (Copilot, Edge)
];

// AI-depth feeds added 2026-11-29: deep-dive Gemini guides and XDA AI tag
const AI_DEPTH_URLS = [
  'https://9to5google.com/guides/gemini/feed/',             // 9to5Google Gemini how-to guides
  'https://blog.google/products/gemini/rss/',               // Google blog — Gemini product page
  'https://www.xda-developers.com/feed/tag/artificial-intelligence/', // XDA AI tag
];

test('sources.default.json includes all required new feeds', () => {
  const { sources } = readJsonConfig('sources.default.json');
  const urls = new Set(sources.map((s) => s.url));
  for (const url of REQUIRED_URLS) {
    assert.ok(urls.has(url), `Missing from sources.default.json: ${url}`);
  }
});

test('Microsoft News feed is marked is_vendor=true', () => {
  const { sources } = readJsonConfig('sources.default.json');
  const ms = sources.find((s) => s.url === 'https://news.microsoft.com/feed/');
  assert.ok(ms, 'Microsoft News must be present');
  assert.equal(ms.is_vendor, true, 'Microsoft News must be marked is_vendor');
});

test('workaround feeds are tagged with topics:["howto"] so keepsItem passes them', () => {
  const { sources } = readJsonConfig('sources.default.json');
  const workaroundUrls = [
    'https://www.xda-developers.com/feed/',
    'https://www.howtogeek.com/feed/',
    'https://www.androidpolice.com/feed/',
    'https://www.makeuseof.com/feed/',
  ];
  for (const url of workaroundUrls) {
    const s = sources.find((s) => s.url === url);
    assert.ok(s, `Source not found: ${url}`);
    assert.ok(s.topics.includes('howto'), `${s.name} must have topics:["howto"]`);
  }
});

test('new feeds carry an "added" date so seedSources picks them up on existing installs', () => {
  const { sources } = readJsonConfig('sources.default.json');
  for (const url of REQUIRED_URLS) {
    const s = sources.find((s) => s.url === url);
    assert.ok(s?.added, `${url} must have an "added" date for incremental seeding`);
  }
});

test('seedSources adds new-dated feeds to an existing install without touching edited sources', () => {
  const db = freshDb('feeds-seed');
  settingsFor(db);

  // Simulate existing install: add one original source, set it as "already offered",
  // and manually edit its name.
  const { sources } = readJsonConfig('sources.default.json');
  const originalUrl = 'https://openai.com/news/rss.xml';
  const originalSource = sources.find((s) => s.url === originalUrl);
  createSource(db, originalSource);
  db.run(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    'default_sources_offered',
    JSON.stringify([originalUrl]),
    new Date().toISOString()
  );
  // Edit the name to simulate user customization
  const { id } = db.get('SELECT id FROM sources WHERE url = ?', originalUrl);
  db.run('UPDATE sources SET name = ? WHERE id = ?', 'My Custom OpenAI Feed', id);

  // Now seed — should add new-dated sources but not touch the edited one
  const added = seedSources(db);

  assert.ok(added > 0, 'seedSources should add the new feeds');
  const allUrls = db.all('SELECT url FROM sources').map((r) => r.url);
  assert.ok(allUrls.includes('https://feeds.feedburner.com/gadgets360-latest'), 'Gadgets 360 added');
  assert.ok(allUrls.includes('https://www.xda-developers.com/feed/'), 'XDA added');

  // The user's customisation must be preserved
  const edited = db.get("SELECT name FROM sources WHERE url = ?", originalUrl);
  assert.equal(edited.name, 'My Custom OpenAI Feed', 'edited source name is preserved');

  db.close();
});

test('seedSources is idempotent when called twice on the same DB', () => {
  const db = freshDb('feeds-seed-idem');
  settingsFor(db);
  seedSources(db);
  const after1 = db.get('SELECT COUNT(*) AS n FROM sources').n;

  const second = seedSources(db);
  assert.equal(second, 0, 'second call adds nothing');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM sources').n, after1, 'count unchanged');
  db.close();
});

// ── India signal from a Gadgets 360-style RSS item ────────────────────────────────────────
const GADGETS360_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Gadgets 360</title>
    <item>
      <title>Samsung Galaxy S25 Ultra Price in India Revealed at Rs. 1,29,999</title>
      <link>https://gadgets360.com/mobiles/news/samsung-galaxy-s25-ultra-price-india-12345</link>
      <pubDate>Fri, 24 Oct 2026 06:00:00 +0000</pubDate>
      <description>Samsung Galaxy S25 Ultra will go on sale in India at a starting price of ₹1,29,999. The phone launches on November 1 across online and offline stores.</description>
    </item>
  </channel>
</rss>`;

test('parseFeed reads a Gadgets 360 RSS item with India price', () => {
  const items = parseFeed(GADGETS360_RSS);
  assert.equal(items.length, 1);
  assert.ok(items[0].title.includes('Samsung Galaxy S25'), 'title parsed');
  assert.ok(items[0].summary.includes('₹1,29,999'), 'India price present in summary');
});

test('heuristicExtract finds India pricing from Gadgets360 item', () => {
  const item = {
    publisher: 'Gadgets 360',
    title: 'Samsung Galaxy S25 Ultra Price in India Revealed at Rs. 1,29,999',
    summary: 'Samsung Galaxy S25 Ultra will go on sale in India at ₹1,29,999.',
    is_vendor: false,
    trust_tier: 'reputable',
  };
  const result = heuristicExtract(item);
  assert.ok(result.pricing?.includes('₹'), 'India price extracted to pricing field');
  // After fix: reputable press → medium confidence
  assert.equal(result.confidence, 'medium', 'reputable press → medium confidence');
});

test('indiaSignal: Gadgets 360 evidence → india:available with price', () => {
  const gadgetsEvidence = [{
    title: 'Samsung Galaxy S25 Ultra Price in India Revealed',
    summary: 'Starting at ₹1,29,999 in India.',
    regions: 'India',
    pricing: 'Starting at ₹1,29,999',
  }];
  const result = indiaSignal(gadgetsEvidence);
  assert.equal(result.india, 'available');
  assert.ok(result.indiaPrice?.includes('₹'), 'indiaPrice should contain rupee symbol');
});

test('Inc42 trust is community so business gate catches most items via score LOW_RELEVANCE', () => {
  // Inc42 stays community trust — low trust_tier means it never drives confidence.
  // Its business-heavy items are caught by the BUSINESS gate in keepsItem.
  const { sources } = readJsonConfig('sources.default.json');
  const inc42 = sources.find((s) => s.url === 'https://inc42.com/feed/');
  assert.ok(inc42, 'Inc42 must still be present (not deleted, just narrowed)');
  assert.equal(inc42.trust_tier, 'community', 'Inc42 stays community trust');
});

// ── AI-depth feeds (added 2026-11-29) ─────────────────────────────────────────────────────
test('sources.default.json includes all 3 AI-depth feeds with an "added" date', () => {
  const { sources } = readJsonConfig('sources.default.json');
  const urls = new Set(sources.map((s) => s.url));
  for (const url of AI_DEPTH_URLS) {
    assert.ok(urls.has(url), `Missing AI-depth feed: ${url}`);
    const s = sources.find((s) => s.url === url);
    assert.ok(s.added, `${url} must carry an "added" date for incremental seeding`);
    assert.ok(s.topics.includes('ai'), `${url} must be tagged topics:["ai"]`);
  }
});

test('seedSources inserts the 3 AI-depth feeds on an existing install exactly once and not again', () => {
  const db = freshDb('feeds-ai-depth');
  settingsFor(db);

  // Simulate an existing install that has already seen all original sources but NOT the new AI-depth feeds.
  const { sources } = readJsonConfig('sources.default.json');
  const oldUrls = sources
    .filter((s) => !AI_DEPTH_URLS.includes(s.url))
    .map((s) => s.url);
  db.run(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    'default_sources_offered', JSON.stringify(oldUrls), new Date().toISOString()
  );

  // First seed: should insert the 3 new feeds
  const first = seedSources(db);
  assert.equal(first, 3, `expected 3 new AI-depth feeds inserted; got ${first}`);
  const rows = db.all('SELECT url FROM sources').map((r) => r.url);
  for (const url of AI_DEPTH_URLS) {
    assert.ok(rows.includes(url), `${url} must be in the DB after first seed`);
  }

  // Second seed: idempotent — adds nothing
  const second = seedSources(db);
  assert.equal(second, 0, 'second seed must add nothing (idempotent)');
  assert.equal(db.all('SELECT url FROM sources').length, rows.length, 'row count unchanged');

  db.close();
});
