// shot-guard.test.mjs - P06 "shot profile", step 0: what a NORMAL reel does today, recorded from d23bef5 before any shot code (test/fixtures/shot-guard.golden.json,
// written by a one-off recorder from the unchanged lib). They must stay green to the end: the shot profile may not move a reel's lint result (G1), its bar hash and window
// keys (G2), or its page spec (G3). G4 (isShotSpec is false for every real reel) needs lib/shot-profile.mjs, so it can only go green when that module exists (step 2).
// G2b pins the keys of the RECORDING machine's shared inputs (page files, rig, poses, vendor, fonts, chrome): where those are not the recorded ones (another checkout's line endings,
// another machine, CI) the key part is SKIPPED and names the inputs; in the recording checkout it fails loudly. G2a, G1, G3, G4 are machine-independent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { loadSpec, pageSpec } from '../../src/reels/engine/lib/spec.mjs';
import { windowKeys, sharedInputs } from '../../src/reels/engine/lib/segkey.mjs';
import { barHash } from '../../src/reels/engine/lib/gate.mjs';
import { buildSpec } from '../../src/reels/engine/lib/scaffold.mjs';
import { HERE, FIXTURE } from './helpers.mjs';
import * as SK from '../../src/reels/engine/lib/segkey.mjs';                                  // namespace import: a missing new export fails ITS test with "not a function", not the whole file
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { guardDecision } from './helpers/pageguard.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const FIX = path.join(HERE, 'fixtures');
const RANGE = path.join(FIX, 'range.spec.json'), GATEFAIL = path.join(FIX, 'gatefail.spec.json'), MOUTH = path.join(FIX, 'mouth.json');
const GOLDEN = JSON.parse(fs.readFileSync(path.join(FIX, 'shot-guard.golden.json'), 'utf8'));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('G1 lintSpec of the demo and range reels (errors, warnings, stats) equals the recording, with and without a range', () => {
  assert.deepEqual(lintSpec(loadSpec(FIXTURE)), GOLDEN.lint.demo);
  assert.deepEqual(lintSpec(loadSpec(FIXTURE), { range: [0, 8] }), GOLDEN.lint['demo-range-0-8']);
  assert.deepEqual(lintSpec(loadSpec(RANGE)), GOLDEN.lint.range);
});

test('G2a barHash() is the recorded value (BAR untouched: every cached reel window stays reusable)', () => {
  assert.equal(barHash(), GOLDEN.barHash);
});

test('G2b the window keys of the demo reel equal the recording (3 s and 8 s windows); skipped, with the names, where this machine\'s shared inputs are not the recorded ones', (t) => {
  const now = sharedInputs(), drift = Object.keys(GOLDEN.keys.shared).filter((k) => now[k] !== GOLDEN.keys.shared[k]);
  // L2 (P06 Codex review): the page files are compared first, with the line ends normalised on both sides (the recording holds both digests): a changed page/ FAILS here, whatever else differs
  const page = { golden: GOLDEN.keys.shared.page, goldenLf: GOLDEN.keys.pageLf, now: now.page, nowLf: SK.pageDigest(PAGE_DIR, { lf: true }) }, verdict = guardDecision({ drift, page });
  if (verdict.action === 'fail') assert.fail(verdict.msg);
  // the recording was made in one checkout (CRLF files) with one rig / poses / vendor / chrome. Another checkout of the same bytes (LF files: the live runner, the app's CI) or another
  // machine hashes differently with no code change, so the keys are not comparable there: skip and say why. In the recording checkout this still fails loudly if page/ etc. moved.
  if (verdict.action === 'skip') return t.skip(verdict.msg);
  const S = loadSpec(FIXTURE);
  assert.deepEqual(windowKeys(S, { segS: 3, mouthFile: MOUTH }).map((w) => w.key), GOLDEN.keys['demo-seg3']);
  assert.deepEqual(windowKeys(S, { segS: 8, mouthFile: MOUTH }).map((w) => w.key), GOLDEN.keys['demo-seg8']);
});

// ---- L2 (P06 Codex review): G2b may only SKIP for differences that belong to the checkout or the machine; a changed page/ (anything but line endings) must FAIL it ----
const PG = (over = {}) => ({ golden: 'aaa', goldenLf: 'bbb', now: 'aaa', nowLf: 'bbb', ...over });

test('L2 a page/ whose content differs from the recording FAILS the guard, even where rig / poses / vendor differ too; the message holds both digests', () => {
  const d = guardDecision({ drift: ['page', 'rig', 'poses', 'vendor'], page: PG({ now: 'ccc', nowLf: 'ddd' }) });
  assert.equal(d.action, 'fail', JSON.stringify(d));
  assert.match(d.msg, /aaa/, 'the recorded digest'); assert.match(d.msg, /ccc/, 'the digest now');
});

test('L2 a page/ that differs from the recording only in line endings (CRLF vs LF) still skips, and says why', () => {
  const d = guardDecision({ drift: ['page', 'rig'], page: PG({ now: 'ccc', nowLf: 'bbb' }) });
  assert.equal(d.action, 'skip', JSON.stringify(d));
  assert.match(d.msg, /line endings/);
});

test('L2 a machine-only drift (rig, poses ... but the same page/) skips; no drift runs the key checks', () => {
  const skip = guardDecision({ drift: ['rig', 'poses'], page: PG() });
  assert.equal(skip.action, 'skip'); assert.match(skip.msg, /rig, poses/);
  assert.equal(guardDecision({ drift: [], page: PG() }).action, 'run');
});

test('L2 pageDigest(dir, { lf: true }) is the same for CRLF and LF copies of the page files and changes with a one-byte content change; without lf it is the value sharedInputs() keys on', (t) => {
  const copy = (eol) => {
    const d = makeTmp(t, 'page-');
    for (const n of fs.readdirSync(PAGE_DIR)) fs.writeFileSync(path.join(d, n), Buffer.from(fs.readFileSync(path.join(PAGE_DIR, n), 'latin1').replace(/\r\n/g, '\n').replace(/\n/g, eol), 'latin1'));
    return d;
  };
  const crlf = copy('\r\n'), lf = copy('\n'), moved = copy('\n');
  fs.appendFileSync(path.join(moved, 'util.js'), ' ');
  assert.notEqual(SK.pageDigest(crlf), SK.pageDigest(lf), 'the raw digests see the line ends');
  assert.equal(SK.pageDigest(crlf, { lf: true }), SK.pageDigest(lf, { lf: true }));
  assert.notEqual(SK.pageDigest(moved, { lf: true }), SK.pageDigest(lf, { lf: true }), 'one byte of content');
  assert.equal(SK.pageDigest(), sharedInputs().page, 'the default is the digest the window keys use');
});

test('G3 pageSpec of a reel is byte for byte the recording (the shot normalisation touches shots only)', () => {
  assert.equal(JSON.stringify(pageSpec(loadSpec(FIXTURE))), JSON.stringify(GOLDEN.pageSpec.demo));
  assert.equal(JSON.stringify(pageSpec(loadSpec(RANGE))), JSON.stringify(GOLDEN.pageSpec.range));
});

// ---- G4: no real reel, and no shot with one reel field added back, is taken for a shot ----
const APP = json(path.join(FIX, 'shot', 'app.spec.json'));
const withBeatOf = (r, extra) => ({ ...r, beats: [{ ...r.beats[0], ...extra }] });
const REPAIR = {                                                                  // the reel of browser.repair.test.mjs (one beat, but with chapters, counter, headline, pose)
  version: 1, title: 'repair3d fixture', fps: 30, duration: 5, size: [1080, 1920], mouth: { schedule: 'mouth.json' }, scenes: { rp: 'scenes/rp.js' },
  chapters: [{ id: 'one', a: 0, b: 5, label: '// 01 - repair' }], counter: [{ t: 0, text: 'REPAIR 1' }], transition: { type: 'cut', dur: 0 },
  beats: [{ id: 'r1', a: 0, b: 5, theme: 'paper', scene: 'rp', params: { seatT: 2.5, color: '#E8590C' }, events: [2.5],
    headline: { words: [{ w: 'slide', t: 0.1, key: true }, { w: 'and', t: 0.5 }, { w: 'latch', t: 0.9 }] }, pose: 'point_viewer', poseEvents: [[0.5, 'thumbs_up'], [1.0, 'count_1']] }],
};
const ONE_UNIT = { fps: 30, dur: 3, segs: { main: [0, 3] }, ev: {}, caps: [{ a: 0, b: 3, text: 'mera pehla seedha sawaal yahi hai', unit: 'u0',
  words: ['mera', 'pehla', 'seedha', 'sawaal', 'yahi', 'hai'].map((w, k) => ({ t: +(0.25 + k * 0.45).toFixed(3), w })) }] };
const scaffolded = buildSpec(ONE_UNIT, { title: 'one beat scaffold' });

const REELS = [['demo', json(FIXTURE)], ['range', json(RANGE)], ['gatefail (one beat)', json(GATEFAIL)], ['buildSpec of a one-unit timeline (one beat)', scaffolded], ['the repair3d reel (one beat)', REPAIR]];
const ADDED_BACK = [
  ['chapters', (r) => ({ ...r, chapters: [{ id: 'c', a: 0, b: 8, label: '// 01 - x' }] })],
  ['counter', (r) => ({ ...r, counter: [{ t: 0, text: 'X 1' }] })],
  ['tracker', (r) => ({ ...r, tracker: { slots: [] } })],
  ['timeline', (r) => ({ ...r, timeline: 'timeline.json' })],
  ['audio', (r) => ({ ...r, audio: { mix: 'mix.wav' } })],
  ['mouth.vo', (r) => ({ ...r, mouth: { vo: 'vo.wav' } })],
  ['lint.profile v2', (r) => ({ ...r, lint: { profile: 'v2' } })],
  ['lint.profile v1', (r) => ({ ...r, lint: { profile: 'v1' } })],
  ['a second beat', (r) => ({ ...r, beats: [{ ...r.beats[0], b: 4 }, { ...r.beats[0], id: 'b2', a: 4, b: 8 }] })],
  ['headline', (r) => withBeatOf(r, { headline: { words: [{ w: 'a', t: 0.1 }, { w: 'b', t: 0.5 }] } })],
  ['pose', (r) => withBeatOf(r, { pose: 'rest' })],
  ['poseEvents', (r) => withBeatOf(r, { poseEvents: [[1, 'wave']] })],
  ['chips', (r) => withBeatOf(r, { chips: [{ v: '1', s: 'x' }] })],
];

test('G4 isShotSpec is false for every real reel (demo, range, gatefail, a scaffolded one-beat reel, the repair3d reel)', async () => {
  const { isShotSpec } = await import('../../src/reels/engine/lib/shot-profile.mjs');
  assert.equal(scaffolded.beats.length, 1, 'the scaffold case must be a ONE-beat reel to mean anything');
  for (const [name, raw] of REELS) assert.equal(isShotSpec(raw), false, name);
});

test('G4 the app spec is a shot, and adding back ONE reel field to it makes it a reel again', async () => {
  const { isShotSpec } = await import('../../src/reels/engine/lib/shot-profile.mjs');
  assert.equal(isShotSpec(APP), true, 'the base of the table must be a shot');
  assert.equal(isShotSpec(withBeatOf(APP, { events: [3] })), true, 'events are allowed on a shot beat (repair3d seatT)');
  for (const [name, make] of ADDED_BACK) assert.equal(isShotSpec(make(APP)), false, name);
});
