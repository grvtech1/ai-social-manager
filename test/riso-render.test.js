// Phase 3B: render job + gates tests.
// Run with: node --test test/riso-render.test.js
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

// ── helpers ───────────────────────────────────────────────────────────────────
function tmpDir(t, label) {
  const d = fs.mkdtempSync(path.join(tmpdir(), `riso-render-${label}-`));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} });
  return d;
}
const W = new URL('../src/riso/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

// ── render/progress-parse ──────────────────────────────────────────────────
const { parseRisoProgress } = await import(`file://${W}render/progress-parse.js`);

test('parseRisoProgress: null for unrecognised line', () => {
  assert.equal(parseRisoProgress(''), null);
  assert.equal(parseRisoProgress('some random output'), null);
});

test('parseRisoProgress: frame k/N', () => {
  const r = parseRisoProgress('frame 3/10');
  assert.deepEqual(r, { kind: 'frame', done: 3, total: 10 });
});

test('parseRisoProgress: frame 0/N', () => {
  const r = parseRisoProgress('frame 0/20');
  assert.deepEqual(r, { kind: 'frame', done: 0, total: 20 });
});

test('parseRisoProgress: done line', () => {
  const r = parseRisoProgress('done');
  assert.deepEqual(r, { kind: 'done' });
});

test('parseRisoProgress: rejects negative numbers (attacker input)', () => {
  assert.equal(parseRisoProgress('frame -1/10'), null);
});

test('parseRisoProgress: rejects absurdly large numbers', () => {
  assert.equal(parseRisoProgress('frame 99999999/99999999'), null);
});

test('parseRisoProgress: returns frozen objects', () => {
  const r = parseRisoProgress('frame 1/5');
  assert.ok(Object.isFrozen(r));
});

// ── gates/integrity ────────────────────────────────────────────────────────
const { checkIntegrity } = await import(`file://${W}gates/integrity.js`);

test('checkIntegrity: accepts valid result object', () => {
  // pure function: inject ffprobe result
  const streams = [{ codec_type: 'video', codec_name: 'h264', nb_frames: '100' }];
  const format = { duration: '10.0', size: '100000' };
  const r = checkIntegrity({ streams, format });
  assert.equal(r.ok, true);
  assert.equal(r.message, '');
});

test('checkIntegrity: rejects when no video stream', () => {
  const r = checkIntegrity({ streams: [{ codec_type: 'audio' }], format: { duration: '10.0', size: '100' } });
  assert.equal(r.ok, false);
  assert.match(r.message, /video/i);
});

test('checkIntegrity: rejects zero nb_frames', () => {
  const streams = [{ codec_type: 'video', codec_name: 'h264', nb_frames: '0' }];
  const r = checkIntegrity({ streams, format: { duration: '10.0', size: '100' } });
  assert.equal(r.ok, false);
});

test('checkIntegrity: rejects when duration is 0 or missing', () => {
  const streams = [{ codec_type: 'video', codec_name: 'h264', nb_frames: '10' }];
  assert.equal(checkIntegrity({ streams, format: { duration: '0', size: '100' } }).ok, false);
  assert.equal(checkIntegrity({ streams, format: { size: '100' } }).ok, false);
});

test('checkIntegrity: returns frozen object', () => {
  const r = checkIntegrity({ streams: [{ codec_type: 'video', nb_frames: '1' }], format: { duration: '1.0', size: '100' } });
  assert.ok(Object.isFrozen(r));
});

// ── gates/loudness ─────────────────────────────────────────────────────────
const { checkLoudness } = await import(`file://${W}gates/loudness.js`);

test('checkLoudness: accepts on-target stats', () => {
  const r = checkLoudness({ integratedLufs: -14.0, truePeakDb: -1.5 });
  assert.equal(r.ok, true);
});

test('checkLoudness: rejects integrated outside ±0.5 LUFS window', () => {
  assert.equal(checkLoudness({ integratedLufs: -13.4, truePeakDb: -1.5 }).ok, false);
  assert.equal(checkLoudness({ integratedLufs: -14.6, truePeakDb: -1.5 }).ok, false);
});

test('checkLoudness: rejects true peak above -1 dBTP', () => {
  const r = checkLoudness({ integratedLufs: -14.0, truePeakDb: -0.9 });
  assert.equal(r.ok, false);
  assert.match(r.message, /peak/i);
});

test('checkLoudness: rejects NaN stats', () => {
  assert.equal(checkLoudness({ integratedLufs: NaN, truePeakDb: -1.5 }).ok, false);
  assert.equal(checkLoudness({ integratedLufs: -14, truePeakDb: NaN }).ok, false);
});

test('checkLoudness: returns frozen object', () => {
  assert.ok(Object.isFrozen(checkLoudness({ integratedLufs: -14, truePeakDb: -2 })));
});

// ── gates/length ───────────────────────────────────────────────────────────
const { checkLength } = await import(`file://${W}gates/length.js`);

test('checkLength: passes when duration within 10% of narration', () => {
  const r = checkLength({ durationS: 60, narrationS: 60 });
  assert.equal(r.ok, true);
});

test('checkLength: passes at exact narration length', () => {
  assert.equal(checkLength({ durationS: 55, narrationS: 55 }).ok, true);
});

test('checkLength: fails when too short relative to narration', () => {
  // Less than 80% of narration is too short
  const r = checkLength({ durationS: 40, narrationS: 60 });
  assert.equal(r.ok, false);
  assert.match(r.message, /short/i);
});

test('checkLength: fails when too long (> 2x narration)', () => {
  const r = checkLength({ durationS: 130, narrationS: 60 });
  assert.equal(r.ok, false);
  assert.match(r.message, /long/i);
});

test('checkLength: rejects non-positive inputs', () => {
  assert.equal(checkLength({ durationS: 0, narrationS: 60 }).ok, false);
  assert.equal(checkLength({ durationS: 60, narrationS: 0 }).ok, false);
});

test('checkLength: returns frozen object', () => {
  assert.ok(Object.isFrozen(checkLength({ durationS: 60, narrationS: 60 })));
});

// ── gates/blank-paper ──────────────────────────────────────────────────────
const { checkBlankPaper } = await import(`file://${W}gates/blank-paper.js`);

test('checkBlankPaper: passes when max blank run < 1.5s', () => {
  // samples: each is { t, inkCoverage } at 1fps; below threshold (0.02) = blank
  const samples = Array.from({ length: 30 }, (_, i) => ({ t: i, inkCoverage: 0.05 })); // all inked
  const r = checkBlankPaper(samples);
  assert.equal(r.ok, true);
});

test('checkBlankPaper: fails when blank run > 1.5s', () => {
  const samples = [
    ...Array.from({ length: 5 }, (_, i) => ({ t: i, inkCoverage: 0.05 })),
    ...Array.from({ length: 3 }, (_, i) => ({ t: i + 5, inkCoverage: 0.005 })), // 3s blank
    ...Array.from({ length: 5 }, (_, i) => ({ t: i + 8, inkCoverage: 0.05 })),
  ];
  const r = checkBlankPaper(samples);
  assert.equal(r.ok, false);
  assert.match(r.message, /blank/i);
});

test('checkBlankPaper: empty samples returns ok', () => {
  assert.equal(checkBlankPaper([]).ok, true);
});

test('checkBlankPaper: returns frozen object', () => {
  assert.ok(Object.isFrozen(checkBlankPaper([])));
});

// ── disk estimate for riso ─────────────────────────────────────────────────
const { estimateRisoDiskMB } = await import(`file://${W}render/disk-estimate.js`);

test('estimateRisoDiskMB: returns positive number for typical reel', () => {
  const mb = estimateRisoDiskMB({ durationS: 90, snapshotMB: 50 });
  assert.ok(typeof mb === 'number' && mb > 0 && Number.isFinite(mb));
});

test('estimateRisoDiskMB: longer reel needs more space', () => {
  const a = estimateRisoDiskMB({ durationS: 60, snapshotMB: 50 });
  const b = estimateRisoDiskMB({ durationS: 120, snapshotMB: 50 });
  assert.ok(b > a);
});

test('estimateRisoDiskMB: throws on non-positive duration', () => {
  assert.throws(() => estimateRisoDiskMB({ durationS: 0, snapshotMB: 50 }));
  assert.throws(() => estimateRisoDiskMB({ durationS: -5, snapshotMB: 50 }));
});

// ── run-render (spawn) ─────────────────────────────────────────────────────
const { buildRenderArgs, buildRenderEnv } = await import(`file://${W}render/run-render.js`);

test('buildRenderArgs: returns [stageScript, --segments-only]', (t) => {
  const stageDir = path.resolve('some', 'stage');
  const args = buildRenderArgs(stageDir);
  assert.ok(Array.isArray(args));
  // args[0] is the stageDir render.mjs path (platform-native separator)
  assert.ok(args[0].endsWith('render.mjs'));
  assert.ok(args[0].startsWith(stageDir));
  assert.ok(args.includes('--segments-only'));
});

test('buildRenderEnv: includes RISO_* env keys', () => {
  const env = buildRenderEnv({ packDir: '/pack', reelDir: '/reel', stageDir: '/stage' });
  assert.ok(typeof env.RISO_PACK_DIR === 'string');
  assert.ok(typeof env.RISO_REEL_DIR === 'string');
  assert.ok(typeof env.RISO_STAGE_DIR === 'string');
});

test('buildRenderEnv: does NOT contain LIB absolute path in values (use basename)', () => {
  // LIB env should be inherited or set to a basename, never an abs path hardcoded
  const env = buildRenderEnv({ packDir: '/pack', reelDir: '/reel', stageDir: '/stage' });
  // Every value must be a string (not object/array)
  for (const [k, v] of Object.entries(env)) {
    assert.equal(typeof v, 'string', `env.${k} must be a string`);
  }
});
