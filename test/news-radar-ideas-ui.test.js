// news-radar: the Ideas card says why a story is at the top ("Kyun upar hai: …") and shows its fact pack (the confirmed
// facts with source + date, the disputed numbers, the refused links) before "Video banao".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { whyUp } from '../public/js/picks.js';
import { factPackRows } from '../public/js/factpack-view.js';
import { buildFactPack } from '../src/research/fact-pack.js';
import { ALL_EVIDENCE, PHP2SHELL_TOPIC, recordedFetch } from './php2shell-fixture.js';

const NOW = Date.parse('2026-10-21T20:00:00Z');

test('"Why trending": a big security story says how many outlets, HN points, the security angle and how fresh', () => {
  const t = {
    title: 'Widespread PHP Flaw May Cause Many Site Outages Today', score: 0.91, label: 'editorial_recommendation',
    demand: { cluster: { publishers: ['Krebs on Security', 'Wiz', 'PHP', 'The Star (Reuters)'], hnPoints: 1200 }, contentCategory: 'security_incident' },
    breakdown: { evidenceStrength: { value: 0.9, weight: 0.3, reason: '4 publisher(s); independent coverage' } },
    evidence: [{ publisher: 'Krebs on Security', published_at: '2026-10-21T14:00:00Z' }, { publisher: 'Wiz', published_at: '2026-10-21T13:59:59Z' }],
  };
  const why = whyUp(t, NOW);
  assert.match(why, /^Why trending: /);
  assert.match(why, /Big story: 4 outlets/);
  assert.match(why, /HN: 1,200 points/);
  assert.match(why, /security/i);
  assert.match(why, /6 hours old/);
});

test('"Why trending": a quiet topic still gets its strongest reason from the score', () => {
  const t = {
    title: 'Gemini ka naya free feature', score: 0.62, label: 'editorial_recommendation', demand: {},
    breakdown: { audienceRelevance: { value: 0.9, weight: 0.25, reason: 'India-relevant: free for students' }, practicalUsefulness: { value: 0.4, weight: 0.2, reason: 'some steps' } },
    evidence: [{ publisher: 'Google', published_at: '2026-10-10T00:00:00Z' }],
  };
  const why = whyUp(t, NOW);
  assert.match(why, /^Why trending: /);
  assert.match(why, /India-relevant: free for students/);
});

test('the fact pack panel lists the confirmed facts with source + date, the disputed numbers and the refused links', async () => {
  const pack = await buildFactPack(PHP2SHELL_TOPIC, ALL_EVIDENCE, { fetchPage: recordedFetch() });
  const rows = factPackRows(pack);
  assert.equal(rows.confirmed.length, pack.facts.filter((f) => f.usable).length);
  for (const f of rows.confirmed) {
    assert.ok(f.quote && f.card && f.also, JSON.stringify(f));
    assert.match(f.card, / · \d{1,2} [A-Z][a-z]{2} 2026$/);
  }
  assert.ok(rows.confirmed.some((f) => f.disputed && /zyaadatar|most/i.test(f.sayInstead)), 'a fact with a disputed number says what to say instead');
  assert.ok(rows.disputes.some((d) => d.context === 'CVSS score' && /critical/.test(d.useInstead)));
  assert.equal(rows.singleSource, pack.facts.filter((f) => f.singleSource).length);
  assert.equal(rows.doNotUse.length, 4);
  assert.ok(rows.doNotUse.every((d) => d.url && d.reason));
  assert.match(rows.summary, /confirmed/);
  assert.match(rows.summary, /won't go into the script/);
});

test('the pick card shows "Why trending" and the fact pack (with its facts) before "Make video"', () => {
  const src = readFileSync(new URL('../public/js/views/research.js', import.meta.url), 'utf8');
  const card = src.slice(src.indexOf('function renderPickCard'), src.indexOf('function renderTopicRow'));
  const why = card.indexOf('whyUp(t)');
  const pack = card.indexOf('ideas-factpack-details');
  const produce = card.indexOf('Make video');
  assert.ok(why > 0 && pack > why && produce > pack, `order: why ${why}, fact pack ${pack}, Make video ${produce}`);
  assert.match(src, /factPackRows\(pack\)/, 'the panel shows the facts themselves, not only counts');
  const row = src.slice(src.indexOf('function renderTopicRow'));
  assert.match(row, /whyUp\(t\)/, 'the full list says it too');
});
