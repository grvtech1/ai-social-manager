// A whole run of the cut-out on drawn pictures, without files and without models: the wall is found in the take, brought
// into each picture's light, and what comes out is the figure as it was drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { judge, ON_COPY } from '../src/media/cutout/check.js';
import { openWall } from '../src/media/cutout/light.js';
import { cutRun, FINDER } from '../src/media/cutout/run.js';
import { packer, unpack } from '../src/media/cutout/store.js';
import { findWall } from '../src/media/cutout/wall-find.js';
import { draw, drawnNets, oneByOne, SIZE } from './cutout-helpers.js';

const nets = drawnNets(SIZE, FINDER);
const count = SIZE.width * SIZE.height;
const apart = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
/** He sits, sways a little, the lamp gets warmer and the camera was nudged. */
const shot = (k) => draw({ side: k, camera: [1.6, -0.7], light: [1.02, 0.96 - k * 0.004, 0.9], seed: 30 + k });

test('cut-out run: each picture is cut out in its own light, checked with its neighbours, and one picture is held at a time', async () => {
  const shots = Array.from({ length: 6 }, (_, k) => shot(k));
  const wall = openWall(draw({ him: false, seed: 9 }).picture, SIZE);
  const kept = [];
  const progress = [];
  let open = 0;
  const pictures = async function* pictures() { for (const s of shots) { open += 1; assert.equal(open, 1); yield s.picture; open -= 1; } };
  const made = await cutRun({ pictures: pictures(), lead: 1, count: 4, size: SIZE, wallOf: () => wall, nets, keep: (i, alpha) => kept.push([i, alpha]), progress: (n) => progress.push(n) });
  assert.deepEqual(kept.map(([i]) => i), [0, 1, 2, 3]);
  assert.deepEqual(progress, [1, 2, 3, 4]);
  kept.forEach(([i, alpha]) => {
    assert.equal(alpha.length, count);
    assert.ok(apart(alpha, shots[i + 1].truth) < 2, `picture ${i} is ${apart(alpha, shots[i + 1].truth)} away`);
    assert.ok(apart(alpha, shots[i].truth) > apart(alpha, shots[i + 1].truth), 'it is this picture, not the one before');
  });
  assert.equal(made.rows.length, 4);
  assert.deepEqual(judge(made.rows), { ok: true, over: {}, reason: null }, JSON.stringify(made.rows));
  // the wall as the first picture sees it: her light, and wall also where he stands
  const bare = draw({ him: false, camera: [1.6, -0.7], light: [1.02, 0.956, 0.9], noise: 0 }).picture;
  assert.ok(apart(made.wall, bare) < 2.5, `the wall is ${apart(made.wall, bare)} away`);
});

test('cut-out run: above a picture that was pushed down he is never cut out, and the soft copy there spoils nothing', async () => {
  const [copied, mixed] = [150, 190]; // his head begins at 131; above 150 there is a dark, blurred copy with him in it
  const pushed = ({ picture }, him) => {
    for (let i = 0; i < copied * SIZE.width; i += 1) for (let p = 0; p < 3; p += 1) picture[i * 4 + p] = him && Math.abs((i % SIZE.width) - 180) < 70 ? 40 : 150;
    return picture;
  };
  const wall = openWall(pushed(draw({ him: false, noise: 0 }), false), SIZE, null, { copied, mixed });
  const shots = [0, 1, 2].map((k) => pushed(draw({ side: k / 2, light: [1.04, 1, 0.95], seed: 40 + k }), true));
  const kept = [];
  const run = (more) => cutRun({ pictures: oneByOne(shots), count: 3, size: SIZE, wallOf: () => wall, nets, keep: (_, alpha) => kept.push(alpha), ...more });
  const { rows } = await run();
  assert.deepEqual(judge(rows), { ok: true, over: {}, reason: null }, JSON.stringify(rows));
  assert.ok(kept[1].subarray(0, copied * SIZE.width).every((v) => v === 0));
  assert.equal(kept[1][300 * SIZE.width + 180], 255);
  assert.equal(judge((await run({ place: { left: 120, top: 60, right: 240, bottom: 120 } })).rows).reason, ON_COPY);
});

test('cut-out run: a video that ends too early says so, one that ends with the part does not need a picture after it', async () => {
  const wall = openWall(draw({ him: false }).picture, SIZE);
  const job = (n, want) => cutRun({ pictures: oneByOne(Array.from({ length: n }, (_, k) => () => shot(k).picture)), count: want, size: SIZE, wallOf: () => wall, nets, keep: () => {} });
  assert.equal((await job(2, 2)).rows.length, 2);
  await assert.rejects(job(1, 2), /shorter than this effect needs/);
});

test('cut-out wall: the empty room before he sits down is taken, without the pictures right beside him', async () => {
  const asked = [];
  const look = (window) => {
    asked.push(window);
    // half a second by the phone, five empty pictures (in the last one his arm is there), then he sits
    const list = [shot(0), ...Array.from({ length: 5 }, (_, k) => draw({ him: false, camera: [k * 0.4, 0], seed: 60 + k })), shot(1)];
    list[5].picture.fill(20, 0, 4 * SIZE.width * 90);
    return oneByOne([...list.map((s) => s.picture), () => assert.fail('it looked on although the room was found')]);
  };
  const found = await findWall({ look, seconds: 60, size: SIZE, nets: { find: async (input) => (await nets.find(input)) } });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].from, 0);
  assert.equal(found.from, 'the empty room');
  assert.equal(found.wallKnown, 100);
  assert.equal(found.known, null);
  assert.ok(apart(found.picture, draw({ him: false, camera: [0.8, 0], noise: 0 }).picture) < 1.6, 'the middle value has less grain than one picture');
});

test('cut-out wall: when he is in every picture, only what he uncovers is known, and it is told how much that is', async () => {
  const look = ({ perSecond }) => oneByOne(perSecond > 1 ? [shot(0).picture] : Array.from({ length: 9 }, (_, k) => () => draw({ side: (k - 4) * 22, seed: 80 + k }).picture));
  const found = await findWall({ look, seconds: 60, size: SIZE, nets });
  assert.equal(found.from, 'the pictures he sits in');
  assert.ok(found.wallKnown > 20 && found.wallKnown < 100, `known ${found.wallKnown}`);
  assert.equal(found.known[600 * SIZE.width + 180], 0, 'behind his middle nothing was ever seen');
  assert.equal(found.known[200 * SIZE.width + 20], 1);
  const bare = draw({ him: false, noise: 0 }).picture;
  let [sum, n] = [0, 0];
  for (let i = 0; i < count; i += 1) if (found.known[i]) { sum += Math.abs(found.picture[i * 4] - bare[i * 4]); n += 1; }
  assert.ok(sum / n < 2, `where it is known it is the wall: ${sum / n}`);
});

test('cut-out store: any picture is read back as it was written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-store-'));
  try {
    const file = path.join(dir, 'him.bin');
    const pack = packer(file);
    const list = [0, 1, 2].map((k) => Uint8Array.from({ length: 500 }, (_, i) => (i * (k + 3)) % 251));
    list.forEach((p) => pack.add(p));
    const at = pack.end();
    assert.equal(at.length, 4);
    for (const k of [2, 0, 1]) assert.deepEqual(new Uint8Array(unpack(file, at, k)), list[k]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
