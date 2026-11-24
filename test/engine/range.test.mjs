// range.test.mjs - the exact-range contract of the 3D runner (Slice 1A, B1), the same contract as the Stage engine's render/range.mjs (Slice 0):
// whole frames [round(a*fps), round(b*fps)) end-exclusive; the audio is cut to the same snapped interval (atrim + asetpts + apad) or taken as pretrimmed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRange, snapDur, frameTime, frameCountProblem, audioMode, audioFilter, AUDIO_MODES } from '../../src/reels/engine/lib/range.mjs';

test('range: no --range is the whole reel on the frame grid', () => {
  const r = resolveRange(undefined, { dur: 22.6, fps: 30 });
  assert.deepEqual({ f0: r.f0, f1: r.f1, frames: r.frames, start: r.start, end: r.end }, { f0: 0, f1: 678, frames: 678, start: 0, end: 22.6 });
  assert.ok(Object.isFrozen(r));
});

test('range: 20:28 at 30 fps = frames 600..839 (240 frames); first picture at 20 s, last at 27.967 s', () => {
  const r = resolveRange('20:28', { dur: 63.82, fps: 30 });
  assert.equal(r.f0, 600); assert.equal(r.f1, 840); assert.equal(r.frames, 240);
  assert.equal(r.start, 20); assert.equal(r.end, 28);
  assert.equal(frameTime(r, 0, 30), 20);
  assert.ok(Math.abs(frameTime(r, r.frames - 1, 30) - 839 / 30) < 1e-12);
});

test('range: an off-grid start snaps to the nearest frame, and the audio uses that same snapped start', () => {
  const r = resolveRange('1.01:2', { dur: 10, fps: 30 });
  assert.equal(r.f0, 30); assert.equal(r.start, 1);
  assert.equal(audioFilter(r, 'full'), 'atrim=start=1.000000:end=2.000000,asetpts=PTS-STARTPTS,apad');
});

for (const [bad, why] of [['28:20', /end .* after the start/], ['3:3', /end .* after the start/], ['-1:2', /number of seconds/], ['0:999', /beyond the reel/],
  ['NaN:3', /number of seconds/], ['abc', /a:b/], ['1:x', /number of seconds/], ['3', /a:b/], ['1:2:3', /a:b/], ['', /a:b/], [true, /a:b/], ['0:0.01', /shorter than one frame/], ['1e1:20', /number of seconds/]]) {
  test(`range: ${JSON.stringify(bad)} is refused with a clear message`, () => {
    assert.throws(() => resolveRange(bad, { dur: 30, fps: 30 }), (e) => /--range/.test(e.message) && why.test(e.message));
  });
}

test('range: the end may equal the duration exactly (a range to the last frame)', () => {
  assert.equal(resolveRange('20:22.6', { dur: 22.6, fps: 30 }).f1, 678);
});

test('audio mode: default "full", "pretrimmed" explicit, anything else refused; a mode without an audio file refused', () => {
  assert.deepEqual(AUDIO_MODES, ['full', 'pretrimmed']);
  assert.equal(audioMode(undefined, 'a.wav'), 'full');
  assert.equal(audioMode('pretrimmed', 'a.wav'), 'pretrimmed');
  assert.equal(audioMode('full', 'a.wav'), 'full');
  assert.equal(audioMode(undefined, null), null);
  assert.throws(() => audioMode('bogus', 'a.wav'), /--audio-mode bogus/);
  assert.throws(() => audioMode('pretrimmed', null), /--audio-mode needs --audio/);
});

test('audio filter: full = atrim to the snapped range + pts from 0 + pad; pretrimmed = pad only', () => {
  const r = resolveRange('20:28', { dur: 63.82, fps: 30 });
  assert.equal(audioFilter(r, 'full'), 'atrim=start=20.000000:end=28.000000,asetpts=PTS-STARTPTS,apad');
  assert.equal(audioFilter(r, 'pretrimmed'), 'apad');
});

test('frame grid: snapDur puts the reel length on whole frames; a range to the last grid frame is accepted, past it refused', () => {
  const dur = snapDur(63.82, 30);
  assert.equal(dur, 1915 / 30);
  assert.equal(resolveRange('60:63.8333', { dur, fps: 30 }).f1, 1915);
  assert.throws(() => resolveRange('60:63.84', { dur, fps: 30 }), /beyond the reel/);
  assert.throws(() => snapDur(0, 30), /not a positive number/);
});

test('frame count check: null when equal, else the message', () => {
  assert.equal(frameCountProblem(36, 36), null);
  assert.equal(frameCountProblem(35, 36), 'frame count 35 != 36');
});
