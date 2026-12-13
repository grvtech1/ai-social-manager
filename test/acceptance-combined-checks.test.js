// Editor acceptance case D (a 1.25x section with changed sound levels): the pure pass rules, no render.
import test from 'node:test';
import assert from 'node:assert/strict';
import { combinedChecks } from '../scripts/acceptance/combined-checks.mjs';

const good = { lufs: -14.1, truePeak: -1.6, frames: 240, planFrames: 240, spedParts: 1, balanceMoved: 12.5 };

test('combined checks: a section that holds everything passes every check', () => {
  assert.deepEqual(combinedChecks(good), { combinedLoudness: true, combinedTruePeak: true, combinedFrames: true, combinedSped: true, combinedBalance: true });
});

test('combined checks: loudness must be -14 +/- 0.5 (not +/- 1)', () => {
  assert.equal(combinedChecks({ ...good, lufs: -14.5 }).combinedLoudness, true);
  assert.equal(combinedChecks({ ...good, lufs: -13.4 }).combinedLoudness, false);
  assert.equal(combinedChecks({ ...good, lufs: -14.6 }).combinedLoudness, false);
  assert.equal(combinedChecks({ ...good, lufs: Number.NaN }).combinedLoudness, false);
});

test('combined checks: true peak must be -1.0 dBFS or lower, and a missing reading fails', () => {
  assert.equal(combinedChecks({ ...good, truePeak: -1 }).combinedTruePeak, true);
  assert.equal(combinedChecks({ ...good, truePeak: -0.9 }).combinedTruePeak, false);
  assert.equal(combinedChecks({ ...good, truePeak: Number.NaN }).combinedTruePeak, false);
});

test('combined checks: the frame count must equal the plan exactly, one frame off fails', () => {
  assert.equal(combinedChecks({ ...good, frames: 241 }).combinedFrames, false);
  assert.equal(combinedChecks({ ...good, frames: 239 }).combinedFrames, false);
  assert.equal(combinedChecks({ ...good, frames: Number.NaN, planFrames: Number.NaN }).combinedFrames, false);
});

test('combined checks: at least one sped part must sit in the section, and the balance must move 10 dB', () => {
  assert.equal(combinedChecks({ ...good, spedParts: 0 }).combinedSped, false);
  assert.equal(combinedChecks({ ...good, balanceMoved: 9.9 }).combinedBalance, false);
  assert.equal(combinedChecks({ ...good, balanceMoved: 10 }).combinedBalance, true);
});
