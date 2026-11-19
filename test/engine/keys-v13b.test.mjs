// keys-v13b.test.mjs - v1.3b page-side batch, node side: the new opt-in options (presenter.props, presenter.idle, motion.chipPop) reach the window key ONLY
// when used (an old spec keeps its page spec and its key formula); the mouth slice in the key spans 1 s at any fps (it was hard-wired to 30 frames);
// a mouth schedule made at another fps is rebuilt (or refused with the fix when it may not be rewritten); the voice mouth is rebuilt when its policy changes;
// the sanitiser checks the new values. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { windowKeys } from '../../src/reels/engine/lib/segkey.mjs';
import { pageSpec, loadSpec, contentHash } from '../../src/reels/engine/lib/spec.mjs';
import { mouthReason } from '../../src/reels/engine/lib/mouthfile.mjs';
import { checkV13 } from '../../src/reels/engine/lib/sanitize-v13.mjs';
import { loadFixture, variant, HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { demoCopy, writeWav, speechLike } from './helpers/v13.mjs';

const MOUTH = path.join(HERE, 'fixtures', 'mouth.json');
const keys = (S, o = {}) => windowKeys(S, { segS: 3, mouthFile: MOUTH, ...o }).map((w) => w.key);

test('an unset or empty presenter / no chipPop leaves the page spec, the content hash and every window key as they were', () => {
  const S = loadFixture();
  const empty = variant((r) => { r.presenter = {}; });
  const noProps = variant((r) => { r.presenter = { props: false, propEvents: [[1, 'bulb']] }; });   // events without props: true draw nothing
  for (const V of [empty, noProps]) {
    assert.equal(JSON.stringify(pageSpec(V)), JSON.stringify(pageSpec(S)));
    assert.deepEqual(keys(V), keys(S));
  }
  assert.ok(!('props' in JSON.parse(JSON.stringify(pageSpec(S)))) && !('idle' in JSON.parse(JSON.stringify(pageSpec(S)))));
  assert.equal(contentHash(empty), contentHash(S));
});

test('presenter.props (with events), presenter.idle and motion.chipPop change the window keys when used', () => {
  const base = keys(loadFixture());
  const props = variant((r) => { r.presenter = { props: true, propEvents: [[1.2, 'bulb'], [4, 'check']] }; });
  const props2 = variant((r) => { r.presenter = { props: true, propEvents: [[1.2, 'bulb'], [4, 'heart']] }; });
  const idle = variant((r) => { r.presenter = { idle: 0.5 }; });
  const pop = variant((r) => { r.motion = { ...(r.motion || {}), chipPop: 'spring' }; });
  assert.deepEqual(pageSpec(props).props, [[1.2, 'bulb'], [4, 'check']]);
  assert.equal(pageSpec(idle).idle, 0.5);
  for (const V of [props, idle, pop]) keys(V).forEach((k, i) => assert.notEqual(k, base[i], `window ${i}`));
  assert.notDeepEqual(keys(props2), keys(props));
});

/** a mouth file with one 10-frame run of state `mid` at [at, at+10), closed elsewhere */
function mouthFile(dir, name, fps, frames, at, mid) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, JSON.stringify({ version: 1, fps, frames, policy: 'fixture', runs: [[0, at, 0], [at, 10, mid], [at + 10, frames - at - 10, 0]] }));
  return f;
}

test('the mouth slice in the key spans 1 s of frames: 60 fps sees a change 50 frames before the window, 30 fps keeps the old 30-frame margin', (t) => {
  const d = makeTmp(t, 'k13b-');
  // 60 fps, 3 s windows: window 1 starts at frame 180; a run at [130,140) ends 40 frames before it (inside 60, outside the old 30)
  const S60 = variant((r) => { r.fps = 60; });
  const k60 = (f) => windowKeys(S60, { segS: 3, mouthFile: f })[1].key;
  assert.notEqual(k60(mouthFile(d, 'a60.json', 60, 800, 130, 2)), k60(mouthFile(d, 'b60.json', 60, 800, 130, 4)));
  // 30 fps: window 1 starts at frame 90. A run ending 35 frames before it does not touch the key (as in v1.3a); one ending 25 frames before does
  const S30 = loadFixture(), k30 = (f) => windowKeys(S30, { segS: 3, mouthFile: f })[1].key;
  assert.equal(k30(mouthFile(d, 'a30.json', 30, 400, 45, 2)), k30(mouthFile(d, 'b30.json', 30, 400, 45, 4)));
  assert.notEqual(k30(mouthFile(d, 'c30.json', 30, 400, 55, 2)), k30(mouthFile(d, 'd30.json', 30, 400, 55, 4)));
});

const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
/** a demo copy with a voice and a mouth schedule written by `make(dir, voSha)`; fps of the spec */
function reelWithMouth(t, fps, make, presenter) {
  const spec = demoCopy(t, (raw) => { raw.fps = fps; raw.mouth = { vo: 'vo.wav', schedule: 'mouth-out.json' }; if (presenter) raw.presenter = presenter; });
  const dir = path.dirname(spec);
  writeWav(path.join(dir, 'vo.wav'), speechLike(12, { rate: 4 }));
  fs.writeFileSync(path.join(dir, 'mouth-out.json'), JSON.stringify(make(sha256(path.join(dir, 'vo.wav')))));
  return loadSpec(spec);
}
const opts = (t) => ({ outDir: makeTmp(t, 'k13b-out-'), stateDir: makeTmp(t, 'k13b-st-'), log: () => {} });

test('a mouth schedule made at another fps is rebuilt; a legacy one (no voSha) is refused with the fix; the same fps changes nothing', (t) => {
  const made = (fps) => (voSha) => ({ version: 1, fps, frames: 390, policy: 'MOUTH-POLICY-r7: test', voSha, runs: [[0, 390, 0]] });
  assert.match(mouthReason(reelWithMouth(t, 60, made(30)), opts(t)), /made at 30 fps.*renders at 60 fps/);
  assert.equal(mouthReason(reelWithMouth(t, 30, made(30)), opts(t)), null);
  const legacy = reelWithMouth(t, 60, () => ({ version: 1, fps: 30, frames: 390, policy: 'MOUTH-POLICY-r7: legacy', runs: [[0, 390, 0]] }));
  assert.throws(() => mouthReason(legacy, opts(t)), /made at 30 fps.*not rebuilt automatically.*Fix:/);
});

test('a voice mouth made under an older voice policy (voice-v1, 8 changes/s) is rebuilt', (t) => {
  const S = reelWithMouth(t, 30, (voSha) => ({ version: 1, fps: 30, frames: 390, policy: 'voice-v1: old cap', voSha, runs: [[0, 390, 0]] }), { mouthSource: 'voice' });
  assert.match(mouthReason(S, opts(t)), /voice mouth policy changed/);
});

test('sanitiser: presenter.props is true/false, presenter.idle a number 0-1, motion.chipPop linear|spring', () => {
  assert.deepEqual(checkV13({ presenter: { props: true, idle: 0.4 }, motion: { chipPop: 'spring' } }), []);
  assert.deepEqual(checkV13({ presenter: { idle: 0 }, motion: { chipPop: 'linear' } }), []);
  for (const [raw, field] of [[{ presenter: { props: 'yes' } }, 'presenter.props'], [{ presenter: { idle: 1.5 } }, 'presenter.idle'], [{ presenter: { idle: '1' } }, 'presenter.idle'],
    [{ presenter: { idle: -0.1 } }, 'presenter.idle'], [{ motion: { chipPop: 'bounce' } }, 'motion.chipPop']]) {
    const issues = checkV13(raw);
    assert.equal(issues.length, 1, JSON.stringify(raw)); assert.equal(issues[0].field, field);
  }
});
