// P2: HN gate — only AI-lane and consumer-security HN stories pass keepsItem.
// Tests the community branch of keepsItem, which uses channelFit to filter HN items.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepsItem } from '../src/research/collector.js';

const HN_SOURCE = { topics: ['community'], trust_tier: 'community', is_vendor: false };
const SCOPE = 'ai_tech';

// Feed items (safeFetch → parseFeed → feedItem format)
function hnItem(title, url) {
  return { title, link: url ?? `https://news.ycombinator.com/item?id=${Math.random()}`, summary: '', publishedAt: new Date().toISOString() };
}

// Should be DROPPED (off-channel for an AI-first Hinglish tech channel)
const OFF_ITEMS = [
  hnItem('Lua as a Query Language'),
  hnItem('M 5.0 earthquake - 5 km SW of Manhattan Beach, CA'),
  hnItem('Computer Disease (2020)'),
  hnItem('Tilapia are multi-jawed monsters'),
  hnItem('The original Harry Potter movies are leaving streaming'),
  hnItem('How to remove stubborn shower glass stains that won\'t scrub off'),
];

// Should PASS (AI content, or consumer security)
const PASS_ITEMS = [
  hnItem('GGUF LLM Models with Hidden Malware on Hugging Face Reached 1,000 Downloads'),
  hnItem('WhatsApp account takeover via SMS OTP phishing — new wave hitting Indian users'),
  hnItem('AI agents now control part of DeepMind compute for Gemini training'),
  hnItem('4 ways to use Gemini for free that most people don\'t know about'),
];

test('HN gate: off-channel items are dropped at fetch (community source)', () => {
  for (const item of OFF_ITEMS) {
    assert.ok(
      !keepsItem(HN_SOURCE, item, SCOPE),
      `HN item should be dropped: "${item.title}"`
    );
  }
});

test('HN gate: AI-lane and consumer-security items pass', () => {
  for (const item of PASS_ITEMS) {
    assert.ok(
      keepsItem(HN_SOURCE, item, SCOPE),
      `HN item should pass: "${item.title}"`
    );
  }
});

test('HN gate: exactly 4 of 10 items pass in a mixed batch', () => {
  const all = [...OFF_ITEMS, ...PASS_ITEMS];
  const passing = all.filter((item) => keepsItem(HN_SOURCE, item, SCOPE));
  assert.equal(passing.length, PASS_ITEMS.length,
    `expected ${PASS_ITEMS.length} to pass, got ${passing.length}: ${passing.map((i) => i.title).join(', ')}`);
});

test('HN gate: RSS feeds (non-community sources) are unaffected', () => {
  // RSS items from dedicated AI feeds always pass (no channelFit gate on them)
  const aiSource = { topics: ['ai'], trust_tier: 'primary', is_vendor: false };
  const offItem = hnItem('How to remove stubborn shower glass stains that won\'t scrub off');
  // With an AI source, the BUSINESS gate is the only filter — a home how-to passes
  assert.ok(keepsItem(aiSource, offItem, SCOPE),
    'RSS items from dedicated feeds bypass the HN channelFit gate');
});
