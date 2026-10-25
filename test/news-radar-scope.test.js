// news-radar: security-incident scope regression tests.
// RED: confirms PHP2Shell, NorForge, Capcom headlines are now in scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inScope, contentCategory, isSecurityIncident, SECURITY_INCIDENT } from '../src/research/scope.js';
import { keepsItem } from '../src/research/collector.js';
import { parseFeed } from '../src/research/feeds.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── The exact headlines the app missed 20–22 Oct 2026 ──────────────────────────

const PHP2SHELL = [
  'Widespread PHP Flaw May Cause Many Site Outages Today',
  'PHP2Shell: Emergency patches released for two critical CVEs found by AI',
  'Critical PHP vulnerability puts 70% of websites at risk',
  'PHP maintainers tell web devs to prepare for critical security patches',
  'CVE-2026-109618 and CVE-2026-109619: PHP patched for remote code execution',
];

const NORFORGE = [
  'NorForge: AI Agents Linked to Attacks on 100+ Company Websites',
  'AI agents exploited zero-day vulnerability in 100 company websites, researchers say',
];

const CAPCOM = [
  'Capcom confirms data breach affecting 11.7 million accounts',
  'Capcom data breach: 11.77 million records exposed in cyberattack',
];

// These must still be blocked: they are about company finance/business, not incidents
const STILL_BLOCKED = [
  'Capcom Q2 earnings: revenue beats forecast',
  'PHP Foundation raises $1M in new funding round',
];

test('security scope: PHP2Shell headlines pass inScope("ai_tech") after the fix', () => {
  for (const title of PHP2SHELL) {
    assert.ok(inScope(title, 'ai_tech'), `should pass ai_tech scope: "${title}"`);
  }
});

test('security scope: NorForge AI-agents headlines pass inScope("ai_tech")', () => {
  for (const title of NORFORGE) {
    assert.ok(inScope(title, 'ai_tech'), `should pass ai_tech scope: "${title}"`);
  }
});

test('security scope: Capcom data breach passes inScope("ai_tech")', () => {
  for (const title of CAPCOM) {
    assert.ok(inScope(title, 'ai_tech'), `should pass ai_tech scope: "${title}"`);
  }
});

test('security scope: business/finance security headlines are still blocked', () => {
  for (const title of STILL_BLOCKED) {
    assert.equal(inScope(title, 'ai_tech'), false, `should be blocked: "${title}"`);
  }
});

test('SECURITY_INCIDENT regex: exported and matches the right terms', () => {
  // CVE identifiers
  assert.ok(SECURITY_INCIDENT.test('CVE-2026-109618 critical flaw'), 'CVE pattern');
  // vulnerability / vulnerabilities
  assert.ok(SECURITY_INCIDENT.test('critical vulnerability in OpenSSL'), 'vulnerability');
  assert.ok(SECURITY_INCIDENT.test('three vulnerabilities patched'), 'vulnerabilities');
  // exploit
  assert.ok(SECURITY_INCIDENT.test('hackers exploit zero-day in PHP'), 'exploit');
  // zero-day
  assert.ok(SECURITY_INCIDENT.test('zero-day flaw found in Windows'), 'zero-day');
  assert.ok(SECURITY_INCIDENT.test('0-day used in attack'), '0-day');
  // remote code execution
  assert.ok(SECURITY_INCIDENT.test('allows remote code execution on any server'), 'RCE phrase');
  // security advisory
  assert.ok(SECURITY_INCIDENT.test('PHP issues security advisory for critical bug'), 'security advisory');
  // websites offline
  assert.ok(SECURITY_INCIDENT.test('hospital websites go offline after cyberattack'), 'websites offline');
  // cyberattack
  assert.ok(SECURITY_INCIDENT.test('AI agents carry out mass cyberattack on European sites'), 'cyberattack');

  // Should NOT match plain hype
  assert.ok(!SECURITY_INCIDENT.test('Apple shares hit new high after earnings'), 'earnings not a security incident');
  assert.ok(!SECURITY_INCIDENT.test('Google launches new Pixel phone'), 'product launch not a security incident');
});

test('isSecurityIncident: exported helper returns the right answer', () => {
  assert.ok(isSecurityIncident('Critical PHP vulnerability discovered by AI'), 'vulnerability is an incident');
  assert.ok(isSecurityIncident('CVE-2026-109618 exploited in the wild'), 'CVE is an incident');
  assert.ok(!isSecurityIncident('PHP Foundation raises $1M in funding'), 'funding is not an incident');
  assert.ok(!isSecurityIncident(''), 'empty string is not an incident');
});

test('contentCategory: security incidents get their own category', () => {
  assert.equal(contentCategory('Critical PHP vulnerability puts 70% of websites at risk'), 'security_incident');
  assert.equal(contentCategory('Capcom data breach: 11.77M records exposed'), 'security_incident');
  assert.equal(contentCategory('CVE-2026-109618: emergency patch released for PHP'), 'security_incident');
  // AI + security: ai_tech_news (AI_TERMS wins)
  assert.equal(contentCategory('AI discovers PHP zero-day affecting 70% of websites'), 'ai_tech_news');
  // Business gate still applies first
  assert.equal(contentCategory('Capcom Q2 revenue beats forecast'), 'off_scope');
});

test('keepsItem: security feed items always pass (not filtered like general feeds)', () => {
  const securityFeed = { topics: ['security'] };
  // Security incidents pass
  assert.ok(
    keepsItem(securityFeed, { title: 'Critical PHP vulnerability puts 70% of websites at risk', summary: '' }, 'ai_tech'),
    'security feed: vulnerability headline passes'
  );
  // Business items from security feeds are still blocked
  assert.equal(
    keepsItem(securityFeed, { title: 'Cloudflare reports $1B in quarterly revenue', summary: '' }, 'ai_tech'),
    false,
    'security feed: business item still blocked'
  );
});

test('feeds: Krebs PHP2Shell fixture parses and passes scope after fix', () => {
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures/krebs-php2shell.xml'), 'utf8');
  const items = parseFeed(xml);
  assert.ok(items.length >= 1, 'fixture has items');
  const phpItem = items.find((i) => /PHP/i.test(i.title));
  assert.ok(phpItem, 'PHP story found in fixture');
  assert.ok(inScope(phpItem.title, 'ai_tech', phpItem.summary), `PHP2Shell passes scope: "${phpItem.title}"`);
});

test('feeds: Bleeping Computer Capcom fixture parses and passes scope after fix', () => {
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures/bleeping-capcom.xml'), 'utf8');
  const items = parseFeed(xml);
  const capcom = items.find((i) => /capcom/i.test(i.title));
  assert.ok(capcom, 'Capcom story found in fixture');
  assert.ok(inScope(capcom.title, 'ai_tech', capcom.summary), `Capcom passes scope: "${capcom.title}"`);
});
