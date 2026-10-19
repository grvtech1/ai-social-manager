// What the channel covers (19 Oct, his ask: "AI and tech as well, related news, even in Ideas"): research.scope
// 'ai' keeps AI only; 'ai_tech' (the default) also keeps the tech his viewers use — phones, apps, telecom, payments,
// cyber safety, gadgets — from the newspaper tech feeds. Business and policy news that names neither stays out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { inScope, newsBadge, SCOPES } from '../src/research/scope.js';
import { keepsItem } from '../src/research/collector.js';

const AI = ['OpenAI models hacked a crypto wallet', 'Oppo ColorOS 17 launched with new AI features', 'Gemini can now draft Gmail replies'];
const TECH = ['Jio launches a ₹199 5G plan', 'iPhone 18 Pro battery lasts 45 hours', 'UPI fraud: new scam steals OTPs', 'Fitbit Edge tracker launches in India', 'WhatsApp brings usernames to chats'];
const NEITHER = ['Sensex ends 300 points higher', 'Startup raises $20 million in Series B', 'Monsoon session of Parliament begins',
  // Real headlines of 19 Oct that name a tech company but are business or policy news, not tech people use.
  'Netflix faces questions on user engagement ahead of third-quarter report', 'Microsoft pulls out of UK data centre deal with Nscale: Report',
  'UK competition regulator targets Microsoft’s business software grip', 'Zerodha Launches US Stock Investing, Offers Access To 2,000 Stocks'];
// ...and real ones of the same day that are: the tech his viewers use.
const USED = ['WhatsApp tests new Android navigation bar design: What is changing and how will it help users?', 'Best smartphones under ₹45,000: Top picks from OnePlus, Vivo, Samsung, Motorola and Nothing',
  'Apple iPad A16 gets a price cut on Amazon: How to buy it for under ₹43,250', 'Great Indian Festival deals on iPhone 17 and Galaxy S26', 'Pixel 11 back in stock in India'];

test('scope: AI only, or AI and the tech his viewers use; news naming neither stays out', () => {
  assert.deepEqual(SCOPES, ['ai', 'ai_tech']);
  for (const t of AI) assert.ok(inScope(t, 'ai') && inScope(t, 'ai_tech'), t);
  for (const t of [...TECH, ...USED]) assert.ok(!inScope(t, 'ai') && inScope(t, 'ai_tech'), t);
  for (const t of NEITHER) assert.ok(!inScope(t, 'ai_tech'), t);
  assert.equal(newsBadge('Gemini can now draft Gmail replies'), 'AI NEWS');
  assert.equal(newsBadge('Jio launches a ₹199 5G plan'), 'TECH NEWS');
});

test('an agent is AI only as an AI agent: a game character, a travel agent or a power transformer is not', () => {
  const notAi = ['Riot Games Reveals New Valorant Agent Hush, the Duelist Who Bends Reality', 'Travel agents in India get new GST rules', 'Transformer blast cuts power in Noida', 'FBI agent arrested in spy case'];
  for (const t of notAi) assert.ok(!inScope(t, 'ai'), t);
  const ai = ['Your AI Agent Activates Capabilities Without Your Knowledge', 'ChatGPT agent mode now books tickets in India', 'New coding agents write whole apps from one prompt', 'Agentic browsers are here', 'Stable Diffusion 4 makes images on your phone'];
  for (const t of ai) assert.ok(inScope(t, 'ai'), t);
  // A Google News headline with no tech word, for the tech scope too.
  assert.equal(inScope(notAi[0], 'ai_tech'), false);
});

test('research keeps a newspaper tech item by the scope; an AI feed keeps all it carries', () => {
  const general = { topics: ['general', 'india'] };
  const jio = { title: TECH[0], summary: 'Prepaid users get unlimited data.' };
  assert.equal(keepsItem(general, jio, 'ai'), false);
  assert.equal(keepsItem(general, jio, 'ai_tech'), true);
  assert.equal(keepsItem(general, { title: NEITHER[0], summary: 'Markets rose on bank stocks.' }, 'ai_tech'), false);
  assert.equal(keepsItem({ topics: ['ai'] }, { title: 'A model card update', summary: '' }, 'ai'), true);
  // A tech word only in the summary is not a tech story; an AI word anywhere still is (as before).
  assert.equal(keepsItem(general, { title: 'Curious case of the missing invoices', summary: 'An app was used.' }, 'ai_tech'), false);
  assert.equal(keepsItem(general, { title: 'A new tool for farmers', summary: 'It uses generative AI.' }, 'ai_tech'), true);
});

test('a new install covers AI and tech; AI only stays a choice in Settings', () => {
  const db = freshDb('research-scope');
  try {
    assert.equal(settingsFor(db, {}).research.scope, 'ai_tech');
    assert.equal(settingsFor(db, { research: { scope: 'ai' } }).research.scope, 'ai');
  } finally {
    db.close();
  }
});
