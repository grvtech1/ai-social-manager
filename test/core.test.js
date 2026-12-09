import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, defaultSettings } from './helpers.js';
import { canTransition, transition } from '../src/content/states.js';
import { createContentItem } from '../src/content/store.js';
import { deepMerge, validateSettings, updateSettings, getOps, updateOps } from '../src/core/settings.js';
import { assertBudget, recordCost, llmRates } from '../src/core/costs.js';
import { BudgetExceededError, MissingRequirementError } from '../src/core/errors.js';
import { redact, redactString } from '../src/core/logger.js';
import { canonicalJson, zonedTimeToUtc, localDate, safeFilename, htmlToText, isHttpUrl } from '../src/core/util.js';

test('state machine allows the documented path and rejects shortcuts', () => {
  for (const [a, b] of [['idea', 'researched'], ['researched', 'scripted'], ['scripted', 'rendered'], ['rendered', 'review_required'], ['review_required', 'approved'], ['approved', 'scheduled'], ['scheduled', 'uploading'], ['uploading', 'published']]) {
    assert.ok(canTransition(a, b), `${a} → ${b}`);
  }
  for (const [a, b] of [['idea', 'approved'], ['scripted', 'published'], ['review_required', 'published'], ['published', 'approved'], ['rejected', 'approved']]) {
    assert.ok(!canTransition(a, b), `${a} ↛ ${b}`);
  }
  const db = freshDb();
  const item = createContentItem(db, { title: 'T', series: 'ai-in-30', pillar: 'tutorial' });
  assert.throws(() => transition(db, item.id, 'approved'), /Cannot move content/);
  transition(db, item.id, 'scripted');
  assert.equal(db.get('SELECT state FROM content_items WHERE id = ?', item.id).state, 'scripted');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM state_transitions WHERE content_id = ?', item.id).n, 2);
});

test('settings validate mix totals and time zones; deepMerge does not mutate', () => {
  const base = defaultSettings();
  const copy = structuredClone(base);
  const merged = deepMerge(base, { brand: { name: 'X' } });
  assert.deepEqual(base, copy);
  assert.equal(merged.brand.name, 'X');
  assert.equal(merged.brand.colors.primary, base.brand.colors.primary);
  assert.throws(() => validateSettings(deepMerge(base, { contentMix: { tutorial: 50, news: 25, experiment: 15 } })), /add up to 100/);
  assert.throws(() => validateSettings(deepMerge(base, { publishing: { timezone: 'Mars/Olympus' } })), /invalid/i);
  const db = freshDb();
  updateSettings(db, { publishing: { mode: 'publish_approved' } });
  assert.equal(settingsFor(db).publishing.mode, 'publish_approved');
  updateOps(db, { paused: { publishing: true } });
  assert.equal(getOps(db).paused.publishing, true);
  assert.equal(getOps(db).emergencyStop, false);
});

test('budget gate enforces per-job, daily and monthly limits and the pause switch', () => {
  const db = freshDb();
  const settings = settingsFor(db, { budget: { dailyUsd: 1, monthlyUsd: 2, perJobMaxUsd: 0.5 } });
  const ops = getOps(db);
  assert.doesNotThrow(() => assertBudget(db, settings, ops, 0.2));
  assert.throws(() => assertBudget(db, settings, ops, 0.6), BudgetExceededError);
  recordCost(db, settings, { provider: 'anthropic', operation: 'script', estimatedUsd: 0.4, actualUsd: 0.9 });
  assert.throws(() => assertBudget(db, settings, ops, 0.2), /Daily limit/);
  assert.throws(() => assertBudget(db, settings, { ...ops, paused: { ...ops.paused, paidGeneration: true } }, 0.01), /paused/);
  assert.doesNotThrow(() => assertBudget(db, settings, ops, 0), 'free work is never blocked');
  assert.throws(() => llmRates(settings, 'anthropic', 'unknown-model'), MissingRequirementError);
  assert.throws(() => llmRates(settings, 'openai_compatible', 'm'), /prices/);
});

test('logs never contain secrets', () => {
  const out = redact({ authorization: 'Bearer abc.def.ghi', nested: { api_key: 'x', note: 'key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV and ya29.a0AfH6SMBxxxxxxxxxxxxxxxxxxxxxx' } });
  assert.equal(out.authorization, '[REDACTED]');
  assert.equal(out.nested.api_key, '[REDACTED]');
  assert.ok(!JSON.stringify(out).includes('sk-ant-api03'));
  assert.ok(!JSON.stringify(out).includes('ya29.'));
  assert.equal(redactString('token IGAAxxxxxxxxxxxxxxxxxxxxxxxxxxxx here'), 'token [REDACTED] here');
});

test('utilities: canonical JSON, time zones, sanitising', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
  const utc = zonedTimeToUtc('2026-10-05', '18:30', 'Asia/Kolkata');
  assert.equal(utc.toISOString(), '2026-10-05T13:00:00.000Z');
  assert.equal(localDate(new Date('2026-10-05T19:00:00Z'), 'Asia/Kolkata'), '2026-10-06');
  assert.equal(safeFilename('..\\..\\evil<>.mp4'), 'evil_.mp4');
  assert.equal(htmlToText('<p>Hi&nbsp;<b>there</b></p><script>alert(1)</script>'), 'Hi there');
  assert.ok(!isHttpUrl('javascript:alert(1)'));
  assert.ok(!isHttpUrl('https://user:pass@example.com'));
  assert.ok(isHttpUrl('https://openai.com/news/rss.xml'));
});

test('the logger hides a temporary share link token (/share/<token>), keeping the rest of the line', () => {
  const token = 'Ab_-1234567890123456789012345678901234567890xyz';
  const line = redactString(`fetching https://quiet-fox.trycloudflare.com/share/${token}.mp4 failed`);
  assert.ok(!line.includes(token), line);
  assert.match(line, /^fetching https:\/\/quiet-fox\.trycloudflare\.com\/share\/\[REDACTED\]\.mp4 failed$/);
  assert.ok(!JSON.stringify(redact({ url: `/share/${token}` })).includes(token));
});

test('the logger also hides a percent-encoded share link token (%2Fshare%2F<token>), in any letter case', () => {
  const token = 'Abc123_def-GHI456xyz';
  for (const enc of ['%2Fshare%2F', '%2fshare%2f']) {
    const line = redactString(`redirect=https%3A%2F%2Fquiet-fox.trycloudflare.com${enc}${token}.mp4 failed`);
    assert.ok(!line.includes(token), line);
    assert.match(line, /\[REDACTED\]\.mp4 failed$/);
  }
});
