// Parity of the ported detector with tools/qc/muse-eval.py on the one real reel we have numbers for: Bijli v3
// (PENDING 4 Nov 22:20, measured by muse-eval.py): 71 changes = 52.4 a minute, mean motion 8.89. Skipped when the video is
// not on this PC. It is the one slow test (a real 81 s 1080x1920 video, one decode: 16-38 s measured); the rest are fast.
//
// bijli-full-v3.mp4 is the video with its sound; where only the picture file (bijli-video-only-v3.mp4) is on the PC, that is
// used: both numbers are measured on the picture alone, and muse-eval reads the picture of the full file the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { measuresOf, readSeries } from '../src/qc/media-metrics.js';
import { REVIEW_DIR } from '../scripts/owner-paths.mjs';

const DIR = `${REVIEW_DIR}/196-VOICE-ai-bijli/full`;
const CANDIDATES = [`${DIR}/bijli-full-v3.mp4`, `${DIR}/bijli-video-only-v3.mp4`];
const EXPECTED = { cutsPerMin: 52.4, cutsTol: 2, motionMean: 8.89, motionTol: 0.3 };

test('Bijli v3: changes a minute and mean motion match muse-eval.py', { timeout: 60_000 }, async (t) => {
  const file = CANDIDATES.find((f) => fs.existsSync(f));
  if (!file) return t.skip(`reference video not on this PC (looked for ${CANDIDATES.join(' and ')})`);
  const r = await readSeries(file);
  assert.equal(r.ok, true, r.reason);
  const m = measuresOf(r.series);
  const seen = `${file}: ${m.changeTimes.length} changes = ${m.cutsPerMin}/min, motion mean ${m.motionMean.toFixed(3)}, lowest 2 s ${m.motionLow2s.toFixed(3)}, longest still ${m.stillRunS} s`;
  t.diagnostic(seen);
  assert.ok(Math.abs(m.cutsPerMin - EXPECTED.cutsPerMin) <= EXPECTED.cutsTol, `changes/min ${m.cutsPerMin} vs ${EXPECTED.cutsPerMin} +-${EXPECTED.cutsTol}: ${seen}`);
  assert.ok(Math.abs(m.motionMean - EXPECTED.motionMean) <= EXPECTED.motionTol, `motion mean ${m.motionMean} vs ${EXPECTED.motionMean} +-${EXPECTED.motionTol}: ${seen}`);
});
