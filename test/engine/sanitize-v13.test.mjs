// sanitize-v13.test.mjs - plan 9.3 #5: every new agent-written string is checked (closed enums for types / poses / props, /^[a-z0-9-]{1,24}$/ for names),
// in the style of the app's reels-engine-spec.test.js: one accepted and at least one refused value per field, and the lint turns refusals into V13 errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkV13, RIG_POSES } from '../../src/reels/engine/lib/sanitize-v13.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { MUSE_DIR, WORK } from '../../src/reels/engine/lib/paths.mjs';
import { loadFixture, variant } from './helpers.mjs';

const fields = (raw) => checkV13(raw).map((i) => i.field);
const beat = (extra) => ({ beats: [{ id: 'b1', a: 0, b: 1, ...extra }] });

test('a spec without v1.3 options gives no issue (demo fixture, and the Bijli spec when it is on this machine)', () => {
  assert.deepEqual(checkV13(loadFixture().raw), []);
  const bijli = path.join(WORK, 'reels/ai-bijli/reel.spec.json');
  if (fs.existsSync(bijli)) assert.deepEqual(checkV13(JSON.parse(fs.readFileSync(bijli, 'utf8'))), []);
  assert.deepEqual(checkV13(null), []); assert.deepEqual(checkV13([]), []);
});

test('RIG_POSES is the pose list of the Muse rig', (t) => {
  const f = path.join(MUSE_DIR, 'muse-rig.json');
  if (!fs.existsSync(f)) { t.skip('muse-rig.json not on this machine'); return; }
  assert.deepEqual([...RIG_POSES].sort(), Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).poses).sort());
});

const CASES = [
  // [field, accepted raw, refused raws]
  ['lint.profile', { lint: { profile: 'v2' } }, [{ lint: { profile: 'v3' } }, { lint: { profile: 'V2' } }, { lint: { profile: 2 } }]],
  ['lint.promise', { lint: { promise: '0.24' } }, [{ lint: { promise: '../x' } }, { lint: { promise: 'two words' } }, { lint: { promise: '' } }, { lint: { promise: 'a'.repeat(25) } }]],
  ['presenter.mouthSource', { presenter: { mouthSource: 'voice' } }, [{ presenter: { mouthSource: 'Voice' } }, { presenter: { mouthSource: 'file:///c/x.json' } }, { presenter: { mouthSource: null } }]],
  ['presenter.propEvents', { presenter: { propEvents: [[1.2, 'bulb'], [3, 'check']] } }, [{ presenter: { propEvents: [[1, 'bomb']] } }, { presenter: { propEvents: [['x', 'bulb']] } }, { presenter: { propEvents: 'bulb' } }, { presenter: { propEvents: [[1]] } }, { presenter: { propEvents: [[-1, 'bulb']] } }]],
  ['transition.type', { transition: { type: 'crossfade' } }, [{ transition: { type: 'throw' } }, { transition: { type: '<script>' } }]],
  ['beats[0].in.type', beat({ in: { type: 'wipe' } }), [beat({ in: { type: 'carry' } })]],
  ['beats[0].poseEvents', beat({ poseEvents: [[0.5, 'wave']] }), [beat({ poseEvents: [[0.5, 'dance']] }), beat({ poseEvents: [[0.5]] }), beat({ poseEvents: 'wave' }), beat({ poseEvents: [[0.5, '../rest']] })]],
  ['beats[0].carry', beat({ carry: 'hero-card' }), [beat({ carry: 'Hero Card' }), beat({ carry: 'a'.repeat(25) }), beat({ carry: '<b>' }), beat({ carry: 7 })]],
  ['beats[0].hero', beat({ hero: true }), [beat({ hero: 'BULB' }), beat({ hero: 1 }), beat({ hero: {} })]],
  ['beats[0].reveal', beat({ reveal: false }), [beat({ reveal: 'yes please' }), beat({ reveal: [] })]],
  ['beats[0].cta', beat({ cta: true }), [beat({ cta: 'x y' })]],
  ['beats[0].params.shot', { assets: { 'shots/app.png': 'img/app.png' }, ...beat({ params: { shot: 'shots/app.png' } }) },
    [{ assets: { 'shots/app.png': 'x' }, ...beat({ params: { shot: '../reel.spec.json' } }) }, beat({ params: { shot: 'shots/app.png' } }), beat({ params: { shot: 7 } }), { assets: { toString: 'x' }, ...beat({ params: { shot: 'constructor' } }) }]],
];

for (const [field, ok, bad] of CASES) {
  test(`sanitize ${field}: accepted value passes, refused values are named`, () => {
    assert.deepEqual(checkV13(ok), [], JSON.stringify(ok));
    for (const raw of bad) assert.ok(fields(raw).some((f) => f.startsWith(field)), `${JSON.stringify(raw)} -> ${JSON.stringify(checkV13(raw))}`);
  });
}

test('beat flags accept a plain name (hero: "bulb")', () => assert.deepEqual(checkV13(beat({ hero: 'bulb', proof: true, rehook: false, payoff: true })), []));

test('lintSpec turns every refusal into a V13 error; the demo fixture has none', () => {
  const clean = lintSpec(loadFixture(), { scanScenes: false });
  assert.ok(!clean.errors.some((e) => e.code === 'V13'));
  const bad = lintSpec(variant((raw) => { raw.lint = { profile: 'v9' }; raw.presenter = { mouthSource: 'tts' }; raw.beats[1].carry = 'Bad Name'; }), { scanScenes: false });
  const v13 = bad.errors.filter((e) => e.code === 'V13').map((e) => e.msg);
  assert.equal(v13.length, 3, v13.join(' | '));
  assert.ok(v13.some((m) => m.startsWith('lint.profile')) && v13.some((m) => m.startsWith('presenter.mouthSource')) && v13.some((m) => m.startsWith('beats[1].carry')));
});
