// QC advice on the recording itself: what limits the picture and sound before any editing,
// and what to do differently on the next take.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { recordingAdvice, recordingCheck } from '../src/qc/recording.js';

// Measured on the first two real recordings.
const HAZY_QUIET = { dark: 77, rawLufs: -40.3, speechDb: -35.9, floorDb: -51.6, youLuma: 119, roomLuma: 232 };
const NORMAL = { dark: 30, rawLufs: -27, speechDb: -24, floorDb: -52, youLuma: 110, roomLuma: 70 };

test('a hazy, quiet, backlit, noisy recording gets four pieces of advice', () => {
  const advice = recordingAdvice(HAZY_QUIET);
  assert.deepEqual(advice.map((a) => a.id), ['haze', 'backlight', 'quiet', 'noise']);
  for (const a of advice) assert.ok(a.issue.length > 10 && a.fix.length > 10);
  const check = recordingCheck(HAZY_QUIET);
  assert.equal(check.id, 'recording.quality');
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /washed out/);
  assert.match(check.fix, /lens/i);
});

test('a normal recording passes with its numbers', () => {
  assert.deepEqual(recordingAdvice(NORMAL), []);
  const check = recordingCheck(NORMAL);
  assert.equal(check.status, 'pass');
  assert.match(check.detail, /-27/);
});

test('missing measurements are skipped, and no measurements means no check', () => {
  assert.deepEqual(recordingAdvice({ rawLufs: -41 }).map((a) => a.id), ['quiet']);
  assert.deepEqual(recordingAdvice({ dark: Number.NaN, youLuma: null, roomLuma: 200 }), []);
  assert.equal(recordingCheck(null), null);
  assert.equal(recordingCheck({}), null);
  assert.equal(recordingCheck({ dark: null, rawLufs: null }), null);
  const incomplete = recordingCheck({ rawLufs: -27 });
  assert.equal(incomplete.status, 'skipped', 'not measured is no fault (28 Dec: the walk read it as one)');
  assert.match(incomplete.detail, /^Not measured: a haze over the picture, the light on your face, the noise of the room/);
  assert.doesNotMatch(recordingCheck(NORMAL).detail, /Nothing holds this recording back/);
});

test('a studio cut-out of a shirt the colour of the wall is named, with the original room as the fix', async () => {
  const { recordingAdvice } = await import('../src/qc/recording.js');
  const advice = recordingAdvice({ shirtWallClose: true, shirtWallDe: 9 });
  assert.deepEqual(advice.map((a) => a.id), ['shirt_wall']);
  assert.match(advice[0].issue, /ΔE 9/);
  assert.match(advice[0].fix, /original room/);
  assert.deepEqual(recordingAdvice({ shirtWallClose: false, shirtWallDe: 40 }), []);
});
