// Review fix (Slice 1A B2, MEDIUM 2): the critic's static-stretch check does not judge a native 3D render (timings.engineTimeline): its
// picture moves on every frame and its parts are not cuts, so 20 s parts must not read as a 20 s still stretch. Other renders unchanged.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { nativeTimings } from '../src/reels/engine-timeline.js';
import { criticChecks } from '../src/critic/index.js';

const SHA = 'a'.repeat(64);
const DUR = 143;
async function tokenPackage(db, settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  return packageFromIdea(getIdea('token-basics'), settings);
}
const timeline = (ids) => ({
  fps: 30, durationS: DUR, captions: [],
  scenes: ids.map((id, i) => ({ segmentId: id, start: Math.round((i * DUR) / ids.length), end: i === ids.length - 1 ? DUR : Math.round(((i + 1) * DUR) / ids.length) })),
});
function cases(pkg) {
  const ids = pkg.scenes.map((s) => s.id);
  return { id: timeline(ids), position: timeline(ids.map((_, i) => `seg${i + 1}`)), none: timeline(['x1', 'x2']) };
}
const filed = (pkg, tl) => nativeTimings({ timeline: tl, pkgScenes: pkg.scenes, videoSha256: SHA, videoDurationS: DUR, renderId: 'rnd_t' }).timings;

test('critic: a fully animated native 3D render (parts mapped by id, 20 s and longer) gets no static-stretch warning', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-native-'));
  try {
    const video = path.join(dir, 'final.mp4');
    fs.writeFileSync(video, 'x');
    const tools = { levels: async () => ({ lufs: -14.2, truePeak: -1.8, balance: { leftDb: -16.9, rightDb: -16.9, diffDb: 0 } }), decodePcm: async () => [new Float32Array(16000)], greyFrames: async () => Buffer.alloc(72 * 128 * 60, 128) };
    const db = freshDb();
    const pkg = await tokenPackage(db, settingsFor(db));
    for (const which of ['id', 'position', 'none']) {
      const out = await criticChecks({ render: { video_path: video, dir, cover_path: null }, timings: filed(pkg, cases(pkg)[which]), tools });
      assert.ok(!out.some((c) => c.id === 'critic.static_stretch'), `${which}: ${JSON.stringify(out.find((c) => c.id === 'critic.static_stretch'))}`);
    }
    // the check itself still runs for any other render with scene times and no motion (unchanged)
    const still = await criticChecks({ render: { video_path: video, dir, cover_path: null }, timings: { scenes: [{ sceneId: 's1', start: 0, end: 30 }] }, tools });
    assert.equal(still.find((c) => c.id === 'critic.static_stretch')?.status, 'warn');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
