// D-B: scope tests — business gate on AI feeds, 4-category classifier, keepsItem for all feeds.
// RED: run before implementation to confirm all fail for the right reasons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inScope, contentCategory, indiaSignal } from '../src/research/scope.js';
import { keepsItem } from '../src/research/collector.js';

// ── real audit titles: AI company mentioned but it is finance/legal news ──────────────────
const BUSINESS_AI = [
  'OpenAI working on new $30B raise at $1.25T valuation ahead of IPO',
  'Sam Altman raises another $6.6B in funding for OpenAI',
  'Google DeepMind acquires AI startup for $1.2B',
  'Nvidia stock surges after quarterly earnings call',
  'Judge rules against OpenAI in AI patent lawsuit',
];

// Real consumer-facing AI product news that must still pass
const USEFUL_AI = [
  'Gemini can now edit photos in Google Photos',
  'ChatGPT now available for free in India',
  'OpenAI launches GPT-5 with voice for everyone',
];

test('scope: BUSINESS gate blocks AI-company titles about finance, IPO, funding and lawsuits', () => {
  for (const t of BUSINESS_AI) {
    assert.equal(inScope(t, 'ai'), false, `should be blocked (ai scope): ${t}`);
    assert.equal(inScope(t, 'ai_tech'), false, `should be blocked (ai_tech scope): ${t}`);
  }
  // Consumer AI news must still pass both scopes
  for (const t of USEFUL_AI) {
    assert.ok(inScope(t, 'ai'), `should pass (ai scope): ${t}`);
    assert.ok(inScope(t, 'ai_tech'), `should pass (ai_tech scope): ${t}`);
  }
});

test('contentCategory: maps titles into the 4 target categories and off_scope', () => {
  // Category 1 — AI tools (feature users can use today)
  assert.equal(contentCategory('Gemini can now edit photos in Google Photos'), 'ai_tool',
    'Gemini photo editing → ai_tool');
  assert.equal(contentCategory('ChatGPT now available for free in India'), 'ai_tool',
    'ChatGPT availability → ai_tool');

  // Category 2 — Tech/gadgets
  assert.equal(contentCategory('Samsung Galaxy S25 price in India revealed'), 'tech_gadget',
    'Galaxy price → tech_gadget');
  assert.equal(contentCategory('iPhone 17 Pro camera review: the best yet?'), 'tech_gadget',
    'iPhone review → tech_gadget');

  // Category 3 — AI/Tech news
  assert.equal(contentCategory('OpenAI publishes research on new reasoning model'), 'ai_tech_news',
    'research announcement without availability → ai_tech_news');

  // Category 4 — Workarounds
  assert.equal(contentCategory('How to free up storage on your Android phone'), 'workaround',
    'how-to → workaround');
  assert.equal(contentCategory('Tips to extend your iPhone battery life all day'), 'workaround',
    'tips → workaround');

  // Off-scope (business/finance) — the key bug being fixed
  assert.equal(contentCategory('OpenAI raises $30B ahead of IPO'), 'off_scope',
    'funding item → off_scope');
  assert.equal(contentCategory('Apple stock surges after iPhone sales beat forecasts'), 'off_scope',
    'stock news → off_scope');
});

test('contentCategory: howto source tag forces workaround even without how-to words in title', () => {
  // XDA, How-To Geek etc. are tagged topics:["howto"]; their items should all be workaround
  assert.equal(contentCategory('Enable developer mode on your Pixel 9', '', ['howto']), 'workaround',
    'howto source-tagged item → workaround');
  assert.equal(contentCategory('Best hidden settings on Android 15', '', ['howto']), 'workaround',
    'howto source + no explicit how-to → workaround');
});

test('keepsItem: BUSINESS gate now applies to AI feeds, not just general feeds', () => {
  const aiFeed = { topics: ['ai'] };
  const howtoFeed = { topics: ['howto'] };
  const generalFeed = { topics: ['general', 'india'] };

  // AI feed: funding/IPO item must be blocked (currently passes — this is the bug)
  assert.equal(
    keepsItem(aiFeed, { title: 'OpenAI raises $30B ahead of IPO', summary: '' }, 'ai'),
    false, 'funding item from AI feed must be blocked'
  );
  // AI feed: product launch still passes
  assert.equal(
    keepsItem(aiFeed, { title: 'OpenAI launches GPT-5 with voice', summary: '' }, 'ai'),
    true, 'product launch from AI feed must pass'
  );
  // How-to feed: passes regardless of no AI/tech terms in title
  assert.equal(
    keepsItem(howtoFeed, { title: 'How to screenshot on any Android', summary: '' }, 'ai'),
    true, 'how-to feed item always passes'
  );
  // How-to feed: business item is still blocked
  assert.equal(
    keepsItem(howtoFeed, { title: 'XDA earns $5M in Series A funding', summary: '' }, 'ai'),
    false, 'business item from howto feed must be blocked'
  );
  // General feed: unchanged — still requires scope match
  assert.equal(
    keepsItem(generalFeed, { title: 'Jio launches ₹199 5G plan', summary: '' }, 'ai_tech'),
    true, 'tech item from general feed passes under ai_tech scope'
  );
  assert.equal(
    keepsItem(generalFeed, { title: 'Sensex ends 300 points higher', summary: '' }, 'ai_tech'),
    false, 'market news from general feed is blocked'
  );
});

test('indiaSignal: derives availability from evidence pricing and regions text', () => {
  // India price present → available with price
  assert.deepEqual(
    indiaSignal([{ pricing: 'Available in India at ₹79,999 on Amazon', regions: 'India, US' }]),
    { india: 'available', indiaPrice: '₹79,999' }
  );
  // US-only text → not_in_india
  assert.deepEqual(
    indiaSignal([{ pricing: '$999', regions: 'United States only' }]),
    { india: 'not_in_india' }
  );
  // Nothing → not_stated
  assert.deepEqual(
    indiaSignal([{ pricing: null, regions: null }]),
    { india: 'not_stated' }
  );
  // Empty list → not_stated
  assert.deepEqual(indiaSignal([]), { india: 'not_stated' });
  // India mentioned in regions without explicit price → available with no price
  const noPrice = indiaSignal([{ regions: 'India and US', pricing: null }]);
  assert.equal(noPrice.india, 'available');
  assert.equal(noPrice.indiaPrice, undefined);
});

test('BUSINESS blocks money and company news, never the everyday product verbs (it gates every feed)', async () => {
  const { BUSINESS } = await import('../src/research/scope.js');
  for (const t of ['OpenAI raises $30B at $500B valuation', 'Reliance Jio raised Rs 5,000 crore', 'Netflix shares jump ahead of third-quarter report',
    'Nvidia shares fell 4% after export curbs', "Byju's CEO steps down", 'Paytm Q2 results: loss narrows', 'SoftBank takes 7% stake in Swiggy',
    'Airtel wins 5G spectrum auction bid', 'Infosys board of directors approves buyback', 'Microsoft pulls out of UK data centre deal']) {
    assert.ok(BUSINESS.test(t), `blocked: ${t}`);
  }
  for (const t of ['iPhone 18 Pro raises the bar for mobile photography', 'Samsung shares One UI 9 roadmap for Galaxy phones',
    'Pixel 11 shows across the board improvements', 'Google CEO shows the new Gemini features', 'At stake: your Android privacy settings',
    'Snapdragon covers a wide spectrum of photography', 'This app used a quarter of my battery', 'Apple raises iPhone prices in India by ₹2,000']) {
    assert.ok(!BUSINESS.test(t), `kept: ${t}`);
  }
});
