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
import { fingerprintFixes, renderSettings } from '../src/media/render.js';
import { splitFrame } from '../src/media/slides.js';
import { canonicalJson, sha256 } from '../src/core/util.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';

const NEEDS_FFMPEG = { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 300_000 };

function assertOnBar(r) {
  assert.ok(Math.abs(r.lufs + 14) <= 0.5, `loudness ${r.lufs} LUFS`);
  assert.ok(r.truePeak <= -1, `true peak ${r.truePeak} dBTP`);
  assert.equal(r.clipped, 0, 'clipped samples');
}

const HELD = /music held \d+(\.\d)? dB under the level set/;

test('sound: default music ducks under the voice and the file is on the loudness bar', NEEDS_FFMPEG, async () => {
  const r = await renderSound();
  assertOnBar(r);
  assert.ok(r.duck >= 6, `duck ${r.duck} dB`);
  assert.ok(r.over >= 12, `voice over music ${r.over} dB`);
  assert.ok(!r.logs.some((line) => HELD.test(line)), 'the default is not held, so nothing says so');
});

const extremes = { voiceDb: -6, musicDb: 6 };
for (const [name, options] of [
  ['the editor at voice quietest and music loudest', { mix: extremes }],
  ['Setup music at its loudest (-6)', { volumeDb: -6 }],
  ['Setup -6 and both editor extremes', { volumeDb: -6, mix: extremes }],
  ['a full-scale bed with every setting at its extreme', { volumeDb: -6, mix: extremes, musicDbfs: -0.1 }],
]) {
  test(`sound: with ${name} the voice stays at least 6 dB above the music while speaking`, NEEDS_FFMPEG, async () => {
    const r = await renderSound(options);
    assertOnBar(r);
    assert.ok(r.over >= 6, `voice over music ${r.over} dB`);
    assert.equal(r.logs.filter((line) => HELD.test(line)).length, 1, 'one render log line says the bed was held');
  });
}

test('sound: two beds 20 dB apart in loudness come out at the same level', NEEDS_FFMPEG, async () => {
  const loud = await renderSound({ musicDbfs: -6 });
  const quiet = await renderSound({ musicDbfs: -26 });
  for (const key of ['musicUnder', 'musicPause']) assert.ok(Math.abs(loud[key] - quiet[key]) <= 0.5, `${key}: ${loud[key]} and ${quiet[key]} dBFS`);
});

test('sound: a bed is matched by the part that is heard, not by the rest of its file', NEEDS_FFMPEG, async () => {
  const steady = await renderSound();
  for (const bed of [{ musicDbfs: -6, musicRestDbfs: -18 }, { musicDbfs: -26, musicRestDbfs: -6 }]) {
    const r = await renderSound(bed);
    for (const key of ['musicUnder', 'musicPause']) {
      assert.ok(Math.abs(r[key] - steady[key]) <= 0.5, `opening ${bed.musicDbfs}, rest ${bed.musicRestDbfs}: ${key} ${r[key]}, want ${steady[key]} dBFS`);
    }
  }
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

// Values printed by this same call on 9fbf6bb7, before the two fixes. A deliberate change of Setup's defaults moves them.
// The split video's moved once with release 7, on purpose: the framing changes at every cut, so EDITING in src/media/render.js has a new name (with the
// old name this call still prints 0dc91ad3…). Both moved on 28 Dec, on purpose: the captions break by a new rule (CAPTION_LAYOUT_VERSION 4; with 3 this call still
// prints 93f980ef… and fc360b35…).
const BEFORE = {
  'no presenter, music off': '76b0a9daca736b7f9d5a89cdd14c783265d15567e65b7f79f8da4366dfc1da69',
  'split video, music off': '60bbb56fb4066db274967e3e1a3da5960135ee7c3561292022b9921e0bcc2ad8',
};

test('music renders, and split videos whose chosen place reaches your half, render fresh once; every other fingerprint is as it was', () => {
  const settings = defaultSettings();
  const split = { presenter: { mode: 'camera', layout: 'split' }, scenes: [] };
  const printOf = (pkg, fixes) => sha256(canonicalJson(renderSettings(settings, null, pkg, null, null, null, false, null, null, fixes)));
  assert.equal(printOf({ presenter: { mode: 'none' }, scenes: [] }), BEFORE['no presenter, music off']);
  assert.equal(printOf(split), BEFORE['split video, music off']);
  assert.notEqual(printOf(split, { music: true }), BEFORE['split video, music off']);
  assert.notEqual(printOf(split, { splitSeam: true }), BEFORE['split video, music off']);

  const db = { get: (_sql, id) => (id === 'ast_bed' ? { id } : undefined) };
  const fixes = ({ music = false, assetId = '', position = 'lower', layout = 'split', splitOrder = 'faceTop' }) => {
    const s = defaultSettings();
    s.production.music = { ...s.production.music, enabled: music, assetId };
    s.production.captions = { ...s.production.captions, position };
    return fingerprintFixes(db, s, { presenter: { splitOrder } }, layout);
  };
  const at = (y) => ({ x: 0.5, y, scale: 1 });
  assert.deepEqual(fixes({}), { music: false, splitSeam: false });
  assert.equal(fixes({ music: true, assetId: 'ast_bed' }).music, true);
  assert.equal(fixes({ music: true }).music, false, 'music on with no bed chosen');
  assert.equal(fixes({ music: true, assetId: 'ast_gone' }).music, false, 'a bed that is gone');
  assert.equal(fixes({ position: at(0.34) }).splitSeam, true, 'Top reaches you in the top half');
  assert.equal(fixes({ position: at(1) }).splitSeam, false, 'Bottom is on the screen half there');
  assert.equal(fixes({ position: at(1), splitOrder: 'clipTop' }).splitSeam, true);
  assert.equal(fixes({ position: at(0.34), splitOrder: 'clipTop' }).splitSeam, false);
  assert.equal(fixes({ position: at(0.34), layout: 'face' }).splitSeam, false);
  // The clip on top and his head measured: the seam stands higher than in the renders made before.
  const head = { headTop: 0.28, faceY: 0.4, neck: 0.58 };
  const measured = { get: (_sql, id) => (id === 'ast_him' ? { id, meta_json: JSON.stringify({ head }) } : undefined) };
  const seamHead = (splitOrder, layout) => fingerprintFixes(measured, defaultSettings(), { presenter: { splitOrder, assetId: 'ast_him' }, scenes: [] }, layout).seamHead;
  assert.deepEqual([seamHead('clipTop', 'split'), seamHead('clipTop', 'mixed'), seamHead('faceTop', 'split'), seamHead('clipTop', 'full')], [head, head, undefined, undefined]);
});
