// Who is cut out of what: the take of the effect's words, its empty wall through the same encode as his own picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { himFor, WALL_SHOT } from '../src/media/cutout/him.js';
import { LOW_MEMORY } from '../src/media/footage-render.js';
import { FPS } from '../src/footage-fx/frames.js';
import { INTERMEDIATE } from '../src/media/render-files.js';
import { punchBoundaries, punchRanges } from '../src/media/split.js';

const here = fileURLToPath(import.meta.url); // any file that is there
const TAKES = { t1: { id: 't1', path: here, sha256: 'aa' }, t2: { id: 't2', path: here, sha256: 'bb' }, gone: { id: 'gone', path: `${here}.gone`, sha256: 'cc' } };
const ZOOMS = [{ startFrame: 60, frames: 30 }];
const effects = [['fx1', 't1'], ['fx2', 't1'], ['fx3', 't2'], ['fx4', 'gone'], ['fx5', 'other video']].map(([id, takeId]) => ({ id, anchor: { takeId } }));

function made({ found = {}, files = { finding: 'a', matting: 'b' }, ...more } = {}) {
  const calls = { models: 0, found: [], encoded: [], cut: [] };
  const him = himFor({
    db: { get: (_, id, contentId) => (contentId === 'c1' ? TAKES[id] : undefined) }, contentId: 'c1', effects, presenter: 'him.mp4', zooms: ZOOMS, ownRoom: true, log: () => {},
    encode: async (file, out, options) => { calls.encoded.push([file, out, options]); return `encoded ${out}`; },
    models: async () => { calls.models += 1; return files; },
    find: async ({ hash }) => { calls.found.push(hash); return found.failed ? found : { file: 'wall.mp4', known: 'known.mp4', wallKnown: 96, ...found }; },
    cut: async (job) => { calls.cut.push(job); return { at: () => null }; },
    ...more,
  });
  return { calls, ask: (id, first = 10, count = 5, inputs = {}) => him({ part: { id, inputs }, first, count }) };
}

test('cut-out of him: the wall of the take behind the words, encoded as his picture was, once a take', async () => {
  const { calls, ask } = made();
  await ask('fx1');
  await ask('fx2+fx1', 40, 2);
  await ask('fx3');
  assert.deepEqual(calls.found, ['aa', 'bb']);
  for (const [, out] of calls.encoded) assert.match(out, INTERMEDIATE, 'not left behind after the render');
  assert.deepEqual(calls.encoded.slice(0, 2), [['wall.mp4', 'presenter_wall_t1.mp4', {}], ['known.mp4', 'presenter_known_t1.mp4', { alpha: true }]]);
  const [first, second] = calls.cut;
  assert.deepEqual([first.source, first.frames, second.frames], ['him.mp4', { first: 10, count: 5 }, { first: 40, count: 2 }]);
  assert.deepEqual({ ...first.wall, zoomedAt: 0 }, { file: 'encoded presenter_wall_t1.mp4', known: 'encoded presenter_known_t1.mp4', wallKnown: 96, zoomedAt: 0, zooms: ZOOMS, tops: null });
});

test('cut-out of him: the encoded wall is as filmed on its first frame and has the punch-in on the other one', async () => {
  const { calls, ask } = made();
  await ask('fx1');
  const [[from, to]] = punchRanges(punchBoundaries(WALL_SHOT.sceneStarts, WALL_SHOT.cutTimes), WALL_SHOT.total);
  const { zoomedAt } = calls.cut[0].wall;
  assert.ok(from > 0 && zoomedAt / FPS > from && (zoomedAt + 1) / FPS < to, `${zoomedAt} in ${from} to ${to}`);
});

test('cut-out of him: the place of the effect goes along, and where his picture was pushed down', async () => {
  const { calls, ask } = made({ stand: { shift: 460, faceAt: 0.56 } });
  const box = { x: 90, y: 700, width: 400, height: 200 };
  await ask('fx1', 10, 5, { him: { frames: 'part', box } });
  assert.deepEqual(calls.cut[0].box, box);
  // the punch-in grows around the row of his face, 1075 of 1920: the wall that goes on above him ends higher there, and there is no soft edge between the two
  assert.deepEqual(calls.cut[0].wall.tops, { plain: { copied: 460, mixed: 460 }, near: { copied: 387, mixed: 387 } });
});

test('cut-out of him: all cut-outs of a video have one hour together, so that the video itself is made in time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const minutes = (n) => t.mock.timers.tick(n * 60_000);
  const walls = [];
  const { calls, ask } = made({ find: async ({ totalMs }) => { walls.push(totalMs / 60_000); minutes(10); return { file: 'wall.mp4', known: null, wallKnown: 100 }; } });
  await ask('fx1');
  minutes(25);
  await ask('fx3');
  minutes(20);
  await ask('fx2');
  assert.deepEqual(walls, [60, 25]);
  assert.deepEqual(calls.cut.map((job) => job.totalMs / 60_000), [50, 15, -5], 'the last one is still asked for: it may be kept');
});

test('cut-out of him: a wall that was seen whole has no second video', async () => {
  const { calls, ask } = made({ found: { known: null } });
  await ask('fx1');
  assert.equal(calls.encoded.length, 1);
  assert.equal(calls.cut[0].wall.known, null);
});

test('cut-out of him: another room, a take that is not here, no memory: a sentence, and nothing is encoded', async () => {
  const other = made({ ownRoom: false });
  assert.match((await other.ask('fx1')).failed, /your own wall/);
  const { calls, ask } = made();
  assert.match((await ask('fx4')).failed, /not on this computer/);
  assert.match((await ask('fx5')).failed, /not on this computer/);
  const low = made({ found: { failed: LOW_MEMORY, lowMemory: true } });
  assert.deepEqual(await low.ask('fx1'), { failed: LOW_MEMORY, lowMemory: true });
  await low.ask('fx1');
  assert.equal(low.calls.found.length, 1, 'the memory is waited for once');
  for (const c of [other.calls, calls, low.calls]) assert.deepEqual([c.encoded, c.cut], [[], []]);
});

test('cut-out of him: the models are asked for once and before the wall, the cut-out gets their files', async () => {
  const none = made({ files: { failed: 'not here' } });
  assert.deepEqual([await none.ask('fx1'), await none.ask('fx3')], [{ failed: 'not here' }, { failed: 'not here' }]);
  assert.deepEqual(none.calls, { models: 1, found: [], encoded: [], cut: [] });
  const { calls, ask } = made();
  await ask('fx1');
  await ask('fx3');
  assert.equal(calls.models, 1);
  assert.deepEqual(await calls.cut[1].models(), { finding: 'a', matting: 'b' });
});

test('cut-out of him: a wall that was never seen goes on without an encode, the cut-out says why', async () => {
  const { calls, ask } = made({ found: { file: null, wallKnown: 0 } });
  await ask('fx1');
  assert.deepEqual(calls.encoded, []);
  assert.equal(calls.cut[0].wall.file, null);
});
