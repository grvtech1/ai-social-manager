// browser tests (take the render lock; one chrome at a time): determinism and seek-order independence on the demo fixture, which has a
// 3D insert (WebGL), a wipe and a crossfade between beats. Frames are compared byte for byte (PNG).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { loadFixture, HERE } from './helpers.mjs';

const S = loadFixture(), MOUTH = path.join(HERE, 'fixtures', 'mouth.json');
const T = [3.2, 4.0, 6.1, 7.6, 10.2];          // card beat, 3D beat, wipe, crossfade, card beat
const run = (fn) => withSession(S, { gpu: 'swiftshader', mouthFile: MOUTH, owner: 'reel engine runner (tests)' }, fn);
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

test('the page boots clean on the fixture (no page error, no 404)', async () => {
  await run(async (s) => { await s.seek(1.0); assert.deepEqual(s.logs.filter((l) => /PAGEERROR|HTTP 4/.test(l)), []); });
});

test('determinism: the same frame twice is byte-identical (also WebGL, wipe and crossfade frames)', async () => {
  await run(async (s) => {
    for (const t of T) { await s.seek(t); const a = await s.shot(); await s.seek(t); const b = await s.shot(); assert.ok(same(a, b), `frame ${t} differs between two renders`); }
  });
});

test('seek-order independence: frame at t after seeking 10 s ahead (and elsewhere) = frame at t after seeking from 0', async () => {
  const fromZero = {}, scattered = {};
  await run(async (s) => { for (const t of [0, ...T]) { await s.seek(t); fromZero[t] = await s.shot(); } });
  await run(async (s) => {
    await s.seek(11.5);
    for (const t of [...T].reverse()) { await s.seek(t + 10 > 12 ? 11.9 : t + 10); await s.seek(t); scattered[t] = await s.shot(); }
  });
  for (const t of T) assert.ok(same(fromZero[t], scattered[t]), `frame ${t}: seeking order changed the pixels`);
});

test('the frame report carries what the gate needs', async () => {
  await run(async (s) => {
    await s.seek(3.2);
    const r = await s.report();
    assert.equal(r.id, 'b3'); assert.equal(r.theme, 'dark');
    assert.ok(r.boxes.some((b) => b.name === 'headline') && r.boxes.some((b) => b.name === 'tracker'));
    assert.ok(r.presenter.box.y2 === 1920 && r.headlineLines.length >= 1);
  });
});
