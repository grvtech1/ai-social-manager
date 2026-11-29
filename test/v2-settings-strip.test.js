// Phase 1: settings-strip.js — pure strip builders for Calendar, Ideas, publish sheet and Home.
// Tests: { text, href, tone } frozen; correct text; export_only → tone warn; plural; aiPauseRow null when expired.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = globalThis.document ?? { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis.window ?? globalThis;
globalThis.localStorage = globalThis.localStorage ?? { getItem: () => null, setItem() {} };

const S = await import('../public/v2/shared/settings-strip.js');

test('no settings loaded: no strip states a rule (never a made-up default like "7 days" or a posting time)', () => {
  for (const missing of [null, undefined, {}]) {
    assert.equal(S.postingStrip(missing), null, 'posting');
    assert.equal(S.planStrip(missing), null, 'plan');
    assert.equal(S.researchStrip(missing), null, 'research');
    assert.equal(S.publishDefaultsStrip(missing), null, 'publish defaults');
  }
});

const defaults = () => ({
  publishing: {
    mode: 'publish_approved',
    platforms: ['youtube', 'instagram', 'facebook'],
    timezone: 'Asia/Kolkata',
    postTimes: { youtube: '18:00', instagram: '18:00', facebook: '18:00' },
    missedPolicy: 'hold_for_review',
  },
  production: { ideasPerDay: 1, autoDraftDaysAhead: 1 },
  contentMix: { tutorial: 60, news: 25, experiment: 15 },
  research: { scope: 'ai_tech', newsMaxAgeDays: 7, dailyTime: '07:30', excludeTopics: [] },
});

// ---------- postingStrip ----------
test('postingStrip returns a frozen { text, href, tone }', () => {
  const strip = S.postingStrip(defaults());
  assert.ok(Object.isFrozen(strip), 'result must be frozen');
  assert.ok(typeof strip.text === 'string' && strip.text.length > 0, 'text must be non-empty');
  assert.ok(typeof strip.href === 'string', 'href must be a string');
  assert.ok(typeof strip.tone === 'string', 'tone must be a string');
});

test('postingStrip: the posting time in 12-hour words, India time for Asia/Kolkata, and a short link label', () => {
  const strip = S.postingStrip(defaults());
  assert.match(strip.text, /Posts go out at 6:00 PM India time/, strip.text);
  assert.ok(!/Asia\/Kolkata|18:00/.test(strip.text));
  assert.equal(strip.link, 'Change posting time');
  const other = S.postingStrip({ ...defaults(), publishing: { ...defaults().publishing, timezone: 'Europe/London', postTimes: { youtube: '09:05' } } });
  assert.match(other.text, /9:05 AM Europe\/London/);
});

test('clock: HH:MM to 12-hour words; anything else is kept', () => {
  assert.deepEqual(['00:15', '07:30', '12:00', '18:30', '23:59', 'soon'].map(S.clock), ['12:15 AM', '7:30 AM', '12:00 PM', '6:30 PM', '11:59 PM', 'soon']);
});

test('every strip carries its link label; research time in 12-hour words', () => {
  assert.equal(S.planStrip(defaults()).link, 'Change plan rules');
  assert.equal(S.publishDefaultsStrip(defaults()).link, 'Change defaults');
  const r = S.researchStrip(defaults());
  assert.equal(r.link, 'Research settings');
  assert.match(r.text, /checked daily at 7:30 AM/);
});

test('postingStrip: href links to posting time field in rules', () => {
  const strip = S.postingStrip(defaults());
  assert.match(strip.href, /^#\/settings\/rules\?tab=publishing&field=publishing\.postTimes\.youtube$/);
});

test('postingStrip: the input settings object is not mutated', () => {
  const s = defaults();
  const timeBefore = s.publishing.postTimes.youtube;
  S.postingStrip(s);
  assert.equal(s.publishing.postTimes.youtube, timeBefore);
});

// ---------- planStrip ----------
test('planStrip returns a frozen { text, href, tone }', () => {
  const strip = S.planStrip(defaults());
  assert.ok(Object.isFrozen(strip));
  assert.ok(typeof strip.text === 'string' && strip.text.length > 0);
  assert.match(strip.href, /^#\/settings\/voice\?tab=video&field=production\.ideasPerDay$/);
  assert.equal(strip.tone, 'info');
});

test('planStrip: text says "1 video a day" for ideasPerDay=1', () => {
  const strip = S.planStrip(defaults());
  assert.match(strip.text, /1 video a day/i);
});

test('planStrip: plural "videos" for ideasPerDay > 1', () => {
  const s = { ...defaults(), production: { ideasPerDay: 2, autoDraftDaysAhead: 0 } };
  const strip = S.planStrip(s);
  assert.match(strip.text, /2 videos a day/i);
});

// ---------- researchStrip ----------
test('researchStrip returns a frozen { text, href, tone }', () => {
  const strip = S.researchStrip(defaults());
  assert.ok(Object.isFrozen(strip));
  assert.ok(typeof strip.text === 'string' && strip.text.length > 0);
  assert.match(strip.href, /^#\/settings\/system\?tab=research&field=research\.newsMaxAgeDays$/);
  assert.equal(strip.tone, 'info');
});

test('researchStrip: text includes the news max age days', () => {
  const strip = S.researchStrip(defaults());
  assert.match(strip.text, /7 day/);
});

test('researchStrip: singular "topic" for 1 excluded topic', () => {
  const s = { ...defaults(), research: { ...defaults().research, excludeTopics: ['crypto'] } };
  const strip = S.researchStrip(s);
  assert.match(strip.text, /1 topic/);
});

test('researchStrip: plural "topics" for multiple excluded topics', () => {
  const s = { ...defaults(), research: { ...defaults().research, excludeTopics: ['a', 'b', 'c'] } };
  const strip = S.researchStrip(s);
  assert.match(strip.text, /3 topic/);
});

// ---------- publishDefaultsStrip ----------
test('publishDefaultsStrip returns a frozen { text, href, tone }', () => {
  const strip = S.publishDefaultsStrip(defaults());
  assert.ok(Object.isFrozen(strip));
  assert.ok(typeof strip.text === 'string' && strip.text.length > 0);
  assert.match(strip.href, /^#\/settings\/rules\?tab=publishing/);
});

test('publishDefaultsStrip: export_only mode gives tone "warn"', () => {
  const s = { ...defaults(), publishing: { ...defaults().publishing, mode: 'export_only' } };
  const strip = S.publishDefaultsStrip(s);
  assert.equal(strip.tone, 'warn');
});

test('publishDefaultsStrip: publish_approved mode gives tone "info"', () => {
  const strip = S.publishDefaultsStrip(defaults());
  assert.equal(strip.tone, 'info');
});

// ---------- aiPauseRow ----------
test('aiPauseRow: returns a frozen row when now is before until', () => {
  const until = new Date(Date.now() + 60_000).toISOString();
  const row = S.aiPauseRow({ model: 'Gemini', reason: 'daily limit reached', until }, Date.now());
  assert.ok(Object.isFrozen(row), 'result must be frozen');
  assert.ok(typeof row.text === 'string' && row.text.length > 0);
  assert.match(row.text, /Gemini/, 'text must mention the model name');
  assert.equal(row.href, '#/settings/ai?tab=ai&field=ai.provider');
  assert.equal(row.tone, 'warn');
});

test('aiPauseRow: returns null when now is after until (pause expired)', () => {
  const until = new Date(Date.now() - 1000).toISOString();
  assert.equal(S.aiPauseRow({ model: 'Gemini', reason: 'limit', until }, Date.now()), null);
});

test('aiPauseRow: returns null when aiPause is null, missing or has no until', () => {
  assert.equal(S.aiPauseRow(null, Date.now()), null);
  assert.equal(S.aiPauseRow({}, Date.now()), null);
  assert.equal(S.aiPauseRow({ model: 'Gemini' }, Date.now()), null);
});

test('aiPauseRow: the input aiPause object is not mutated', () => {
  const until = new Date(Date.now() + 60_000).toISOString();
  const aiPause = Object.freeze({ model: 'Gemini', reason: 'daily limit', until });
  assert.doesNotThrow(() => S.aiPauseRow(aiPause, Date.now()));
});
