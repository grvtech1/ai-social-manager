// P08 S12d: after a clip from one of his reels is saved to a 3D line, the Make answer says the second of the reel it starts at, read from the SAVED manifest
// (origin.stage.range.f0 of the shot row), not from what he typed. A Paper drawing has no start. Real FFmpeg for the files, as test/looks-shot-reuse.test.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { callRoute, real, routesOf } from './looks-master-helpers.js';
import { callPick, fixtureFile, reuseWorld, stageTimeline } from './looks-reuse-helpers.js';

function world(t) {
  const w = reuseWorld(t);
  const router = routesOf(w);
  const make = async () => (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const pick = (lineId, over) => callPick(router, w, lineId, over);
  const shot = async (lineId, look) => (await make()).shots.find((s) => s.lineId === lineId && s.look === look);
  return { ...w, make, pick, shot };
}

test('a saved clip pick says where it starts: 1.5 s typed, 1.5 s read back from the saved frame range; 0 is 0, not missing', real, async (t) => {
  const f = world(t);
  const clip = await fixtureFile('clip');
  assert.equal((await f.pick('s1', { kind: 'clip', file: clip, timeline: stageTimeline(), fromS: 1.5 })).status, 200);
  const picked = await f.shot('s1', '3d');
  assert.deepEqual([picked.pick.route, picked.pick.from], ['stage-range', 1.5]);
  assert.equal((await f.pick('s1', { kind: 'clip', file: clip, timeline: stageTimeline(), fromS: 0 })).status, 200);
  assert.equal((await f.shot('s1', '3d')).pick.from, 0, 'a start at the very beginning is said too');
});

test('the start is a tenth of a second, from the frame the clip was cut at (30 frames a second)', real, async (t) => {
  const f = world(t);
  assert.equal((await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline(), fromS: 1.23 })).status, 200);
  assert.equal((await f.shot('s1', '3d')).pick.from, 1.2);
});

test('a Paper drawing pick has no start, and a line with no pick has no pick at all', real, async (t) => {
  const f = world(t);
  assert.equal((await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') })).status, 200);
  const drawing = await f.shot('s2', 'riso');
  assert.equal(drawing.pick.route, 'riso-still');
  assert.equal(Object.hasOwn(drawing.pick, 'from'), false);
  assert.equal(Object.hasOwn(await f.shot('s1', '3d'), 'pick'), false);
});
