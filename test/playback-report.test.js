// v2.2 P05 Performance rule: the one JSON result and the one short summary of scripts/acceptance/playback-measure.mjs.
// Pure: it only puts the statistics together and words them. Numbers that never landed are said so, never shown as 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSeeks, summarizeDrops } from '../scripts/acceptance/playback-stats.mjs';
import { buildResult, formatSummary, RULE_TEXT } from '../scripts/acceptance/playback-report.mjs';

const landed = (ms) => ({ ok: true, ms, seekedMs: ms - 4 });
const seeks = (n, ms) => Array.from({ length: n }, () => landed(ms));
const section = { ok: true, dropped: 1, total: 300, presented: 299, mediaSeconds: 10, wallMs: 10020, skips: 0 };
const parts = (over = {}) => ({
  now: '2026-12-25T10:00:00.000Z',
  environment: { browser: 'HeadlessChrome/1', node: 'v24', os: 'win32 10', cpu: 'cpu x', memoryMb: 16000, appCommit: 'abc1234' },
  fixture: { width: 1080, height: 1920, fps: 30, seconds: 60, bytes: 1000, sha256: 'ff' },
  source: { kind: 'proxy', width: 540, height: 960 },
  seed: 1,
  cold: summarizeSeeks(seeks(5, 90), { planned: 5 }),
  warmup: summarizeSeeks(seeks(10, 60), { planned: 10 }),
  seeks: summarizeSeeks(seeks(50, 40), { planned: 50 }),
  seekPositions: Array.from({ length: 50 }, (_, i) => i + 1),
  seekSamples: seeks(50, 40),
  sections: summarizeDrops([section, section, section]),
  sectionRuns: [section, section, section],
  seekedOnly: summarizeSeeks(seeks(50, 36), { planned: 50 }),
  scratchBytes: 5_000_000,
  ...over,
});

test('the rule text names the limits that are written, and says what this script does not measure', () => {
  assert.match(RULE_TEXT.quote, /Measure 50 warm seeks and three 10-second section runs/);
  assert.match(RULE_TEXT.quote, /250 ms/);
  assert.match(RULE_TEXT.notMeasured, /median preview/i);
});

test('buildResult: all passing gives PASS and carries the pieces a reader needs to repeat the run', () => {
  const r = buildResult(parts());
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.schema, 1);
  assert.equal(r.seeks.verdict, 'PASS');
  assert.equal(r.sections.verdict, 'PASS');
  assert.equal(r.seed, 1);
  assert.equal(r.limits.seekP95Ms, 250);
  assert.equal(r.limits.dropShare, 0.02);
  assert.equal(r.source.kind, 'proxy');
  assert.equal(r.fixture.sha256, 'ff');
  assert.equal(r.seekSamples.length, 50);
  assert.equal(r.rule.notMeasured, RULE_TEXT.notMeasured);
});

test('buildResult: the original (no proxy) source or an unsupported counter never gives a PASS', () => {
  assert.equal(buildResult(parts({ sections: summarizeDrops([{ ok: true }]) })).verdict, 'INCOMPLETE');
  const r = buildResult(parts({ source: { kind: 'original', width: 1080, height: 1920 } }));
  assert.equal(r.verdict, 'PASS'); // the number is real; the note says what was measured
  assert.match(r.notes.join(' '), /original/);
});

test('buildResult: a failed seek or a slow p95 fails the whole result', () => {
  const slow = buildResult(parts({ seeks: summarizeSeeks(seeks(50, 400), { planned: 50 }) }));
  assert.equal(slow.verdict, 'FAIL');
  const lost = buildResult(parts({ seeks: summarizeSeeks([...seeks(49, 10), { ok: false, reason: 'timeout' }], { planned: 50 }) }));
  assert.equal(lost.verdict, 'FAIL');
});

test('buildResult: cold seeks and warm-up are reported but have no limit and do not change the verdict', () => {
  const r = buildResult(parts({ cold: summarizeSeeks(seeks(5, 5000), { planned: 5 }) }));
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.cold.p95Ms, 5000);
});

test('buildResult: a run that stopped early (fewer seeks than planned) carries the missing ones as failures', () => {
  const r = buildResult(parts({ seeks: summarizeSeeks(seeks(30, 20), { planned: 50 }) }));
  assert.equal(r.seeks.failed, 20);
  assert.equal(r.verdict, 'FAIL');
});

test('buildResult: an error that ended the run is kept in the result and the verdict is not a pass', () => {
  const r = buildResult({ now: '2026-12-25T10:00:00.000Z', environment: {}, fixture: {}, source: null, seed: 1, error: 'the browser closed' });
  assert.equal(r.verdict, 'INCOMPLETE');
  assert.equal(r.error, 'the browser closed');
  assert.equal(r.seeks.verdict, 'NO DATA');
  assert.equal(r.sections.verdict, 'NO DATA');
});

test('buildResult does not change what it is given', () => {
  const p = parts();
  const frozen = JSON.stringify(p);
  buildResult(p);
  assert.equal(JSON.stringify(p), frozen);
});

test('the result is plain JSON: no Infinity, NaN or undefined survives a round trip', () => {
  const r = buildResult(parts({ seeks: summarizeSeeks([...seeks(40, 10), ...Array.from({ length: 10 }, () => ({ ok: false, reason: 'timeout' }))], { planned: 50 }) }));
  const back = JSON.parse(JSON.stringify(r));
  assert.equal(back.seeks.p95Ms, null);
  assert.equal(back.seeks.maxMs, null);
});

test('formatSummary: one short block with the numbers, the limits and the verdicts', () => {
  const text = formatSummary(buildResult(parts()), { file: 'out.json' });
  assert.ok(text.split('\n').length <= 9, text);
  assert.match(text, /PASS/);
  assert.match(text, /warm seeks: 50 .*p50 40 ms.*p95 40 ms.*max 40 ms/);
  assert.match(text, /limit p95 <= 250 ms/);
  assert.match(text, /dropped 3 of 900 frames \(0\.33%\)/);
  assert.match(text, /limit under 2%/);
  assert.match(text, /source: proxy/);
  assert.match(text, /out\.json/);
});

test('formatSummary: a seek that never landed is said in words, not shown as a number', () => {
  const r = buildResult(parts({ seeks: summarizeSeeks([...seeks(40, 10), ...Array.from({ length: 10 }, () => ({ ok: false, reason: 'timeout' }))], { planned: 50 }) }));
  const text = formatSummary(r, { file: 'out.json' });
  assert.match(text, /10 never landed/);
  assert.match(text, /p95 never landed/);
  assert.doesNotMatch(text, /NaN|Infinity|null|undefined/);
  assert.match(text, /FAIL/);
});

test('formatSummary: no counters is "not available", and an error is on the first line', () => {
  const text = formatSummary(buildResult(parts({ sections: summarizeDrops([{ ok: true }, { ok: true }, { ok: true }]) })), { file: 'o.json' });
  assert.match(text, /dropped frames: not available/);
  assert.match(text, /INCOMPLETE/);
  const err = formatSummary(buildResult({ now: 'x', environment: {}, fixture: {}, source: null, seed: 1, error: 'boom' }), { file: 'o.json' });
  assert.match(err.split('\n')[0], /INCOMPLETE.*boom/);
});
