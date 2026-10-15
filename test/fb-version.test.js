// The Facebook version of a long video: the points of the Facebook cut, cut out of the finished
// video at their edges and joined (Facebook Reels take 90 s at most). The joining itself is the
// takes' join (test/assemble.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fbParts, makeFbVersion } from '../src/media/fb-version.js';

const say = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const scene = (id, role, claimIds = []) => ({ id, role, narration: say(10), claimIds });
// 115 s of points: the hook, context, a sourced fact, the takeaway, another fact, the ask.
const PKG = { scenes: [scene('hook', 'hook'), scene('ctx', 'context'), scene('fact1', 'explanation', ['c1']), scene('take', 'takeaway'), scene('fact2', 'demo', ['c2']), scene('cta', 'cta')] };
const LENGTHS = { hook: 12, ctx: 31, fact1: 27, take: 23, fact2: 15, cta: 7 };
function timings(lengths) {
  let t = 0;
  return PKG.scenes.map((s) => {
    const out = { sceneId: s.id, start: t, end: t + lengths[s.id] };
    t += lengths[s.id];
    return out;
  });
}

test('fbParts: a video that fits needs no Facebook version', () => {
  assert.equal(fbParts(PKG, timings({ hook: 10, ctx: 20, fact1: 20, take: 15, fact2: 10, cta: 5 }), 80), null);
});

test('fbParts: the kept points in the video\'s order, neighbours joined, under 90 s; the hook from 0, the ask to the end', () => {
  const t = timings(LENGTHS);
  const plan = fbParts(PKG, t, 118); // 3 s of end screen after the ask
  assert.ok(plan.seconds <= 88, `${plan.seconds} s`);
  assert.deepEqual(plan.dropped, ['ctx']);
  assert.deepEqual(plan.parts.map((p) => p.sceneIds), [['hook'], ['fact1', 'take', 'fact2', 'cta']]);
  assert.equal(plan.parts[0].start, 0);
  assert.equal(plan.parts.at(-1).end, 118, 'the end screen stays with the ask');
  assert.equal(plan.parts[1].start, t[2].start);
});

test('makeFbVersion: nothing to make for a video that fits', async () => {
  const r = await makeFbVersion({ pkg: PKG, render: { duration_s: 60, dir: '.', video_path: 'x.mp4' }, timings: { scenes: timings({ hook: 10, ctx: 10, fact1: 10, take: 10, fact2: 10, cta: 10 }) } });
  assert.equal(r, null);
});

test('fbVersionJob: made only for a finished render longer than a Reel, with Facebook among the platforms', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const { fbVersionJob, needsFbVersion } = await import('../src/content/fb-version-job.js');
  const db = freshDb();
  const withFb = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  assert.equal(needsFbVersion(withFb, 118), true);
  assert.equal(needsFbVersion(withFb, 80), false);
  assert.equal(needsFbVersion({ publishing: { platforms: ['youtube'] } }, 118), false);
  assert.deepEqual(await fbVersionJob({ db, settings: withFb, renderId: 'rnd_none' }), { skipped: 'no finished render' });
  db.close();
});
