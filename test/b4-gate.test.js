// B4 gate on generated media (scripts/acceptance/b4-gate-lib.mjs): the decoded sound of real renders at the gain
// settings the controls allow, and caption pixels against a face-like and a busy-screen picture. The full matrix, with
// the cases that do not pass yet, is printed by scripts/acceptance/b4-gate-real.mjs.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captionFaults, captionFrame, LAYOUTS, PLACES, renderSound } from '../scripts/acceptance/b4-gate-lib.mjs';
import { defaultSettings } from '../src/core/settings.js';
import { buildAss } from '../src/media/captions.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderSettings } from '../src/media/render.js';
import { splitFrame } from '../src/media/slides.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';

const NEEDS_FFMPEG = { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 300_000 };

function assertOnBar(r) {
  assert.ok(Math.abs(r.lufs + 14) <= 0.5, `loudness ${r.lufs} LUFS`);
  assert.ok(r.truePeak <= -1, `true peak ${r.truePeak} dBTP`);
  assert.equal(r.clipped, 0, 'clipped samples');
}

test('sound: default music ducks under the voice and the file is on the loudness bar', NEEDS_FFMPEG, async () => {
  const r = await renderSound();
  assertOnBar(r);
  assert.ok(r.duck >= 6, `duck ${r.duck} dB`);
  assert.ok(r.over >= 12, `voice over music ${r.over} dB`);
});

test('sound: with the editor at voice quietest and music loudest the voice is still above the music', NEEDS_FFMPEG, async () => {
  const r = await renderSound({ mix: { voiceDb: -6, musicDb: 6 } });
  assertOnBar(r);
  assert.ok(r.over > 0, `voice over music ${r.over} dB`);
});

test('sound: a clipped full-scale take with the voice at +6 and effects stays under the true-peak ceiling', NEEDS_FFMPEG, async () => {
  assertOnBar(await renderSound({ voiceDbfs: 0, voiceShape: 'square', mix: { voiceDb: 6 }, sfx: true }));
});

test('sound: music off leaves no music in the file', NEEDS_FFMPEG, async () => {
  const r = await renderSound({ musicOn: false });
  assertOnBar(r);
  assert.ok(r.musicUnder < -70, `music tone ${r.musicUnder} dBFS`);
});

test('sound: a quiet take with the clean-up off is not buried by the music', NEEDS_FFMPEG, async () => {
  const r = await renderSound({ voiceDbfs: -31, cleanup: false });
  assertOnBar(r);
  assert.ok(r.duck >= 6, `duck ${r.duck} dB`);
  assert.ok(r.over >= 12, `voice over music ${r.over} dB`);
});

test('captions: every place, on every layout, stays in the frame and off the face and the split screen', NEEDS_FFMPEG, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b4-captions-'));
  const failed = [];
  try {
    for (const layout of Object.keys(LAYOUTS)) {
      for (const place of PLACES) {
        for (const [name, build] of [['chunk', undefined], ['kinetic', buildKineticAss]]) {
          const faults = captionFaults(await captionFrame(dir, { layout, place, build }));
          if (faults.length) failed.push(`${layout} / ${place} / ${name}: ${faults.join('; ')}`);
        }
      }
    }
    assert.deepEqual(failed, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('captions: a chosen place beside the seam of a split video stays at one height from word to word', () => {
  const s = defaultSettings();
  s.production.captions.kinetic = { ...s.production.captions.kinetic, variant: 'word' };
  const frame = splitFrame(s, 'faceTop');
  const cue = { start: 0, end: 4, text: 'a BILLION rupees gone now' };
  for (let y = 0.38; y <= 0.5; y += 0.005) {
    s.production.captions.position = { x: 0.5, y, scale: 1 };
    for (const build of [buildAss, buildKineticAss]) {
      const heights = new Set([...build([cue], { settings: s, frame, keyTerms: new Set(['billion']) }).ass.matchAll(/\\pos\([\d.]+,([\d.]+)\)/g)].map((m) => m[1]));
      assert.equal(heights.size, 1, `y ${y.toFixed(3)}: ${[...heights]}`);
    }
  }
});

test('a render made before these two fixes is not reused where they change it; every other fingerprint is as it was', () => {
  const s = defaultSettings();
  const keys = (pkg) => Object.keys(renderSettings(s, null, pkg));
  const split = { presenter: { mode: 'camera', layout: 'split' }, scenes: [] };
  assert.ok(!keys(split).includes('quietVoiceLift') && !keys(split).includes('splitSeam'), 'defaults: no new key');
  s.production.music = { ...s.production.music, enabled: true };
  assert.ok(keys(split).includes('quietVoiceLift'), 'music on');
  s.production.captions = { ...s.production.captions, position: { x: 0.5, y: 1, scale: 1 } };
  assert.ok(keys(split).includes('splitSeam'), 'a chosen place in a split video');
  assert.ok(!keys({ ...split, presenter: { mode: 'camera', layout: 'face' } }).includes('splitSeam'), 'not face-first');
  assert.ok(!keys({ presenter: { mode: 'none' }, scenes: [] }).includes('splitSeam'), 'not without a presenter');
});
