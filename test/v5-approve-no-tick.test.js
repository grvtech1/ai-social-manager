// W3.2 S7: with nothing ticked, the new app's Approve never acknowledges a check only he can judge. Real details from the
// offline server on the seeded throw-away folder (test/v5-w32-server-helper.mjs): the four kinds of video (camera, avatar,
// cloned voice, narration) and the old-style warning. Approve stays grey and even the body it would build holds no creator
// check, no screen confirmation and no "I watched this version" tick; after one box, exactly that one creator check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_TICKS, approveModel, bodyOf, freshTicks, tickBox } from '../public/v5/features/approve/approve.model.js';
import { CREATOR_CHECK_IDS } from '../public/v5/features/review/check-ids.js';

const creatorIds = (body) => body.acknowledged.filter((id) => CREATOR_CHECK_IDS.includes(id));

test('nothing ticked: Approve grey, no body, and no creator check in what it would send', { timeout: 120_000 }, async (t) => {
  const { startW32Server, assertNoAttempts } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  const cases = [...['camera', 'avatar', 'clone', 'narration'].map((kind) => [kind, seed.review[kind].open]), ['warning', seed.warning]];
  for (const [name, id] of cases) {
    const d = await server.get(`/api/content/${id}`);
    assert.equal(d.item.state, 'review_required', name);
    const fresh = freshTicks(d, EMPTY_TICKS);
    const m = approveModel(d, fresh);
    assert.ok(m.boxes.length > 0, `${name}: there is something for him to check`);
    assert.ok(m.boxes.every((b) => !b.checked), `${name}: nothing ticked`);
    assert.equal(m.enabled, false, name);
    assert.equal(m.body, null, name);
    const early = bodyOf(d, fresh);
    assert.deepEqual(creatorIds(early), [], `${name}: no creator check without a tick`);
    assert.equal('privacy' in early, false, name);
    assert.equal('accept' in early, false, name);
    assert.ok(early.renderId && early.qcId, `${name}: always names the video file and the checks report`);
    const first = m.boxes.find((b) => CREATOR_CHECK_IDS.includes(b.id));
    if (first) assert.deepEqual(creatorIds(bodyOf(d, tickBox(d, fresh, first.id, true))), [first.id], `${name}: exactly the ticked one`);
  }
  // The old-style warning arrives as a warning, and still needs his own box.
  const warn = await server.get(`/api/content/${seed.warning}`);
  assert.ok(warn.qc.checks.some((c) => c.id === 'creator.voice' && c.status === 'warn'));
  assert.ok(approveModel(warn, EMPTY_TICKS).boxes.some((b) => b.id === 'creator.voice'));
  assertNoAttempts(server.dir);
});
