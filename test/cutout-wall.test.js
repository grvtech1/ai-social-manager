// The empty wall of a drawn recording: found in its own process, kept for the next video, and after the encode of his
// picture it lies exactly behind him, as filmed and with the punch-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultSettings } from '../src/core/settings.js';
import { judge, ON_COPY } from '../src/media/cutout/check.js';
import { himFor, WALL_SHOT } from '../src/media/cutout/him.js';
import { openWall } from '../src/media/cutout/light.js';
import { runWorker } from '../src/media/cutout/process.js';
import { cutRun, FINDER } from '../src/media/cutout/run.js';
import { wallOfTake } from '../src/media/cutout/wall.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { LOW_MEMORY } from '../src/media/footage-render.js';
import { frameReader } from '../src/media/footage-render-frames.js';
import { encodePresenter } from '../src/media/split.js';
import { draw, drawnNets, oneByOne, SIZE } from './cutout-helpers.js';

const FULL = { width: 1080, height: 1920 };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-wall-'));
const root = path.join(dir, 'kept');
const nets = fileURLToPath(new URL('./cutout-drawn-nets.mjs', import.meta.url));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

/** A recording of drawn pictures, three a second. */
function recording(name, pictures) {
  const file = path.join(dir, name);
  const run = spawnSync(locateFfmpeg().ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${SIZE.width}x${SIZE.height}`, '-r', '3', '-i', '-',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_range', 'tv', file],
  { input: Buffer.concat(pictures.map((p) => p.picture)) });
  assert.equal(run.status, 0, String(run.stderr));
  return file;
}
async function frameOf(file, n, size = FULL) {
  const reader = frameReader(file, { first: n, count: 1, ...size });
  try { return await reader.next(); } finally { await reader.stop(); }
}
/** The mean difference of two pictures left of him, as far down as the check looks. */
function besideHim(a, b) {
  let [sum, count] = [0, 0];
  for (let y = 0; y < FULL.height * 0.6; y += 3) for (let x = 0; x < 200; x += 3) for (let p = 0; p < 3; p += 1) { const i = (y * FULL.width + x) * 4 + p; sum += Math.abs(a[i] - b[i]); count += 1; }
  return sum / count;
}
const look = (file, more = {}) => wallOfTake({ file, root, nets, models: async () => ({ finding: 'not used', matting: 'not used' }), freeMb: async () => 16_000, ...more });

const take = recording('take.mp4', Array.from({ length: 11 }, (_, n) => draw({ him: n > 4, side: n, seed: n + 1 })));

test('the wall of a recording: the empty room before he sits down, behind him in the finished picture too', async () => {
  const shot = { dir, settings: { ...defaultSettings(), presenter: { ...defaultSettings().presenter, jumpZoom: true } }, pkg: { presenter: { mode: 'camera', focusY: 0.3 } }, asset: { path: take }, frame: { presH: 1920 }, faceAt: 0.33 };
  const presenter = await encodePresenter({ ...shot, sceneStarts: [0, 1.7], total: 3.6 });
  let job = null;
  const him = himFor({
    db: { get: () => ({ id: 't1', path: take, sha256: 'aa' }) }, contentId: 'c1', effects: [{ id: 'fx1', anchor: { takeId: 't1' } }], presenter, zooms: [], ownRoom: true, log: () => {}, models: async () => ({}),
    encode: (file, out, more) => encodePresenter({ ...shot, ...WALL_SHOT, sourceFile: file, out, ...more }),
    find: () => look(take), cut: async (asked) => { job = asked; return {}; },
  });
  await him({ part: { id: 'fx1' }, first: 60, count: 1 });
  const { wall } = job;
  assert.deepEqual([wall.wallKnown, wall.known], [100, null]);
  const [plain, near] = [await frameOf(wall.file, 0), await frameOf(wall.file, wall.zoomedAt)];
  const [asFilmed, punched] = [await frameOf(presenter, 48), await frameOf(presenter, 95)]; // he sits in both
  assert.ok(besideHim(asFilmed, plain) < 3, `as filmed: ${besideHim(asFilmed, plain)}`);
  assert.ok(besideHim(punched, near) < 3, `with the punch-in: ${besideHim(punched, near)}`);
  assert.ok(besideHim(punched, plain) > 5, `the two differ: ${besideHim(punched, plain)}`);
});

test('the wall of a recording: his face is high and his picture was pushed down, the wall still fits, with the punch-in too', async () => {
  const shot = { dir, settings: { ...defaultSettings(), presenter: { ...defaultSettings().presenter, jumpZoom: true } }, pkg: { presenter: { mode: 'camera', focusY: 0.32 } }, asset: { path: take }, frame: { presH: 1920 }, faceAt: 0.56, shift: 460 };
  const presenter = await encodePresenter({ ...shot, sceneStarts: [0, 1.7], total: 3.6, out: 'pushed.mp4' });
  let wall = null;
  const him = himFor({
    db: { get: () => ({ id: 't2', path: take, sha256: 'aa' }) }, contentId: 'c1', effects: [{ id: 'fx1', anchor: { takeId: 't2' } }], presenter, zooms: [], shift: shot.shift, ownRoom: true, log: () => {}, models: async () => ({}),
    encode: (file, out, more) => encodePresenter({ ...shot, ...WALL_SHOT, sourceFile: file, out, ...more }),
    find: () => look(take), cut: async (asked) => { wall = asked.wall; return {}; },
  });
  await him({ part: { id: 'fx1' }, first: 60, count: 1 });
  const verdict = async (frame, still, top, place = null) => {
    const empty = openWall(await frameOf(wall.file, still), FULL, null, top);
    return judge((await cutRun({ pictures: oneByOne([await frameOf(presenter, frame)]), count: 1, size: FULL, place, wallOf: () => empty, nets: drawnNets(FULL, FINDER), keep: () => {} })).rows);
  };
  assert.deepEqual(await verdict(50, 0, wall.tops.plain), { ok: true, over: {}, reason: null });
  assert.deepEqual(await verdict(95, wall.zoomedAt, wall.tops.near), { ok: true, over: {}, reason: null });
  assert.equal((await verdict(50, 0, undefined)).ok, false, 'the soft copy of him above the picture');
  // a word on the soft copy: beside him there it can stay, over him it is told where to go
  assert.equal((await verdict(50, 0, wall.tops.plain, { left: 0, top: 120, right: 240, bottom: 420 })).ok, true);
  assert.equal((await verdict(50, 0, wall.tops.plain, { left: 360, top: 300, right: 720, bottom: 480 })).reason, ON_COPY);
});

test('the wall of a recording: looked for once, and again only for another recording', async () => {
  process.env.CUTOUT_TEST = 'broken';
  try {
    const kept = await look(take, { hash: null });
    assert.equal(kept.from, 'the empty room');
    await assert.rejects(look(take, { hash: 'another' }), /the model file is broken/);
  } finally { delete process.env.CUTOUT_TEST; }
  assert.deepEqual(await look(take, { hash: 'another', freeMb: async () => 500, memoryWaitMs: 10, memoryPollMs: 5 }), { failed: LOW_MEMORY, lowMemory: true });
  assert.deepEqual(await look(take, { hash: 'another', models: async () => ({ failed: 'not here' }) }), { failed: 'not here' });
});

test('the wall of a recording: he is in every picture, so only a part of it is known, and that is said', async () => {
  const always = recording('always.mp4', Array.from({ length: 6 }, (_, n) => draw({ side: n % 2 ? 60 : -60, seed: n + 1 })));
  // the process itself, on the small pictures: full size has nothing more to say here
  const found = await runWorker({ task: 'wall', take: always, chain: 'null', seconds: 2, ...SIZE, out: dir, nets }, { needMb: 1, timeoutMs: 300_000 });
  assert.equal(found.from, 'the pictures he sits in');
  assert.ok(found.wallKnown > 0 && found.wallKnown < 100, `${found.wallKnown} percent`);
  const known = await frameOf(path.join(dir, 'known.mp4'), 0, SIZE);
  assert.deepEqual([known[(100 * SIZE.width + 20) * 4] > 200, known[(433 * SIZE.width + 180) * 4] < 50], [true, true], 'the wall beside him is known, behind his body it is not');
});
