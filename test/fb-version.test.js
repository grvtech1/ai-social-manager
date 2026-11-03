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

test('droppedPoints: each point the Facebook cut leaves out, by number, with its first words and length (for his OK)', async () => {
  const { droppedPoints } = await import('../src/media/fb-version.js');
  const pkg = { scenes: [{ id: 'hook', narration: 'AI ne police se jhooth bola' }, { id: 'ctx', narration: 'Wahan pe ek tip form tha jisme koi bhi apni jaankari de sakta tha aur police tak pahunch jaati thi' }, { id: 'cta', narration: 'Follow karo' }] };
  const t = { scenes: [{ sceneId: 'hook', start: 0, end: 4 }, { sceneId: 'ctx', start: 4, end: 11.26 }, { sceneId: 'cta', start: 11.26, end: 13 }] };
  assert.deepEqual(droppedPoints(pkg, ['ctx'], t), [{ sceneId: 'ctx', point: 2, seconds: 7.3, words: 'Wahan pe ek tip form tha jisme koi…' }]);
  assert.deepEqual(droppedPoints(pkg, [], t), []);
  assert.deepEqual(droppedPoints(pkg, ['gone'], t), [{ sceneId: 'gone', point: null, seconds: null, words: '' }]);
});

test('facebookVersionCheck: a cut that leaves points out is a warning listing them, never a silent pass', async () => {
  const { facebookVersionCheck } = await import('../src/qc/checks.js');
  const settings = { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } };
  const dropped = { seconds: 86.4, dropped: ['ctx'], droppedPoints: [{ sceneId: 'ctx', point: 2, seconds: 7.3, words: 'Wahan pe ek tip form…' }] };
  const w = facebookVersionCheck({ settings, dur: 104, fb: dropped, fileExists: true });
  assert.equal(w.status, 'warn');
  assert.match(w.detail, /point 2 "Wahan pe ek tip form…" \(7\.3 s\)/);
  assert.match(w.detail, /YouTube and Instagram get the whole video/);
  assert.match(w.fix, /Tick/);
  const all = facebookVersionCheck({ settings, dur: 104, fb: { seconds: 88, dropped: [] }, fileExists: true });
  assert.equal(all.status, 'pass');
  assert.equal(facebookVersionCheck({ settings, dur: 104, fb: null, fileExists: false }).status, 'warn');
  assert.equal(facebookVersionCheck({ settings, dur: 80, fb: null, fileExists: false }), null, 'fits a Reel: no check');
  assert.equal(facebookVersionCheck({ settings: { publishing: { platforms: ['youtube'] } }, dur: 104, fb: null, fileExists: false }), null, 'no Facebook: no check');
});

test('durationCheck: his own target is named as his choice, apart from what the platforms take', async () => {
  const { durationCheck } = await import('../src/qc/checks.js');
  const p = { durationMinSeconds: 20, durationMaxSeconds: 88 };
  assert.equal(durationCheck(70, p).status, 'pass');
  const long = durationCheck(95, p);
  assert.equal(long.status, 'warn');
  assert.match(long.detail, /your 20–88 s target/);
  assert.match(long.detail, /not a platform limit/);
  assert.match(long.detail, /Facebook Reels 90 s/);
  assert.equal(durationCheck(2, p).status, 'fail');
  assert.equal(durationCheck(181, p).status, 'fail');
});
import './helpers.js';

// 4 Nov 2026, security review L2: the cut of a video that came from outside is joined with the local-MP4-only reading.
test('makeFbVersion: outsideSource is passed on to the join; an in-app render keeps the plain join', async () => {
  const seen = [];
  const join = async (opts) => { seen.push(opts); return { file: '/definitely/not/there.mp4', seconds: 80 }; };
  const render = { duration_s: 118, dir: '.', video_path: 'x.mp4' };
  await makeFbVersion({ pkg: PKG, render, timings: { scenes: timings(LENGTHS) }, outsideSource: true, join });
  await makeFbVersion({ pkg: PKG, render, timings: { scenes: timings(LENGTHS) }, join });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].outsideSource, true);
  assert.ok(!seen[1].outsideSource, 'an in-app render is joined exactly as before');
});
