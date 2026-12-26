// The picture plan's pure parts (src/content/plan-approval.js, storyboard-view.js): what an approval covers, when it stops
// counting, the seconds of each scene, the honest check of scene 1, flags, and what approving starts.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { defaultSettings } from '../src/core/settings.js';
import { planApproved, planHash, planHeld, PLAN_WAIT, restampApproval } from '../src/content/plan-approval.js';
import { planView, SHORT_SCENE_SECONDS } from '../src/content/storyboard-view.js';

const base = () => packageFromIdea(getIdea('token-basics'), defaultSettings());
const board = (pkg, approvedAt = null, extra = {}) => ({ ...pkg, storyboard: { madeAt: '2026-12-25T10:00:00.000Z', by: 'rules', approvedAt, ...extra, scenes: pkg.scenes.map((s) => ({ sceneId: s.id, kind: 'face', by: 'rules', why: 'Your face.', notes: [] })) } });
const aiVoice = (pkg, aiClipsEngine = null) => ({ ...pkg, presenter: { mode: 'none', assetId: null }, fullAi: { voiceEngine: 'kokoro', aiClipsEngine, startedAt: '2026-12-25T09:00:00.000Z' } });
const approve = (pkg) => ({ ...pkg, storyboard: { ...pkg.storyboard, approvedAt: '2026-12-25T11:00:00.000Z', approvedHash: planHash(pkg) } });
const wc = (t) => (String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).length;
const withScene = (pkg, i, patch) => ({ ...pkg, scenes: pkg.scenes.map((s, k) => (k === i ? { ...s, ...patch } : s)) });

test('planHash: the same plan hashes the same; a scene, its words, its place or its picture changes it; other things do not', () => {
  const pkg = base();
  assert.equal(planHash(pkg), planHash(structuredClone(pkg)));
  assert.match(planHash(pkg), /^[0-9a-f]{64}$/);
  const h = planHash(pkg);
  assert.notEqual(planHash(withScene(pkg, 1, { narration: `${pkg.scenes[1].narration} more` })), h, 'a word');
  assert.notEqual(planHash(withScene(pkg, 1, { layout: 'split' })), h, 'where it plays');
  assert.notEqual(planHash(withScene(pkg, 2, { shot: 'cutaway' })), h, 'full screen');
  assert.notEqual(planHash(withScene(pkg, 2, { broll: { kind: 'motion', motion: { type: 'big', value: '7', label: 'x' } } })), h, 'the picture');
  assert.notEqual(planHash({ ...pkg, scenes: pkg.scenes.slice(1) }), h, 'a scene taken out');
  assert.notEqual(planHash({ ...pkg, scenes: [pkg.scenes[1], pkg.scenes[0], ...pkg.scenes.slice(2)] }), h, 'moved');
  assert.equal(planHash({ ...pkg, topic: 'Something else', disclosures: { ...pkg.disclosures, syntheticVoice: true }, voice: { engine: 'kokoro' } }), h, 'not part of the plan');
});

test('planApproved: needs an approval AND the same plan; an old approval with no hash stays valid', () => {
  const pkg = board(base());
  assert.equal(planApproved(base()), false, 'no storyboard');
  assert.equal(planApproved(pkg), false, 'not approved');
  assert.equal(planApproved(board(base(), '2026-12-25T11:00:00.000Z')), true, 'made before the hash existed');
  const ok = approve(pkg);
  assert.equal(planApproved(ok), true);
  assert.equal(planApproved(withScene(ok, 1, { layout: 'split' })), false, 'a scene changed after the approval');
  assert.equal(planApproved(withScene(ok, 0, { narration: 'New first line.' })), false, 'the script changed after the approval');
  assert.equal(planApproved({ ...ok, topic: 'x' }), true, 'something outside the plan changed');
});

test('planHeld: only an AI-voice video whose plan is not approved is held', () => {
  const pkg = board(base());
  assert.equal(planHeld(pkg), false, 'a recorded or ordinary video');
  assert.equal(planHeld(aiVoice(pkg)), true);
  assert.equal(planHeld(aiVoice(base())), true, 'no plan yet');
  assert.equal(planHeld(aiVoice(approve(pkg))), false);
  assert.equal(planHeld(aiVoice(board(base(), '2026-12-25T11:00:00.000Z'))), false, 'an approval from before the hash stays');
  assert.equal(planHeld(withScene(aiVoice(approve(pkg)), 2, { layout: 'split' })), true, 'changed after the approval');
  assert.match(PLAN_WAIT, /picture plan/);
});

test('restampApproval: the plan the approval started keeps counting; an unapproved one is left alone', () => {
  const ok = aiVoice(approve(board(base())));
  const attached = withScene(ok, 3, { broll: { kind: 'ai', assetId: 'ast_x', prompt: 'A desk.' } });
  assert.equal(planApproved(attached), false);
  assert.equal(planApproved(restampApproval(ok, attached)), true);
  const unapproved = aiVoice(board(base()));
  assert.equal(restampApproval(unapproved, withScene(unapproved, 3, { layout: 'split' })).storyboard.approvedHash, undefined);
  const old = aiVoice(board(base(), '2026-12-25T11:00:00.000Z'));
  // an approval from before the hash: the clips it started keep counting, and it is hashed from then on
  const back = restampApproval(old, withScene(old, 3, { layout: 'split' }));
  assert.deepEqual([planApproved(back), Boolean(back.storyboard.approvedHash)], [true, true]);
});

const measured = (pkg, each = 4) => ({ measured: true, scenes: pkg.scenes.map((s, i) => ({ id: s.id, start: i * each, end: (i + 1) * each })) });

test('planView: seconds of each scene are measured when the voice is this script\'s, else marked approx from the words', () => {
  const pkg = aiVoice(board(base()));
  const a = planView({ pkg, versionId: 'ver_1', voice: measured(pkg), wordsPerSecond: 2.6 });
  assert.equal(a.versionId, 'ver_1');
  assert.deepEqual(a.scenes.map((s) => [s.seconds, s.approx, s.start]), pkg.scenes.map((_, i) => [4, false, i * 4]));
  assert.deepEqual([a.totalSeconds, a.approx], [24, false]);
  const b = planView({ pkg, versionId: 'ver_1', voice: { measured: false, scenes: [] }, wordsPerSecond: 2 });
  assert.equal(b.scenes[0].seconds, wc(pkg.scenes[0].narration) / 2, 'words at 2 words a second');
  assert.ok(b.scenes.every((s) => s.approx === true));
  assert.equal(b.scenes[1].start, b.scenes[0].seconds, 'starts where the one before ends');
  assert.deepEqual([b.approx, b.totalSeconds], [true, Math.round(pkg.scenes.reduce((n, sc) => n + wc(sc.narration) / 2, 0) * 100) / 100]);
  assert.equal(planView({ pkg, versionId: 'v', voice: null }).scenes[0].approx, true, 'no voice at all');
});

test('planView: approval state in the answer; a plan changed after its approval says so', () => {
  const ok = aiVoice(approve(board(base())));
  assert.deepEqual([planView({ pkg: ok, versionId: 'v' }).approved, planView({ pkg: ok, versionId: 'v' }).outdated], [true, false]);
  const changed = withScene(ok, 2, { layout: 'split' });
  assert.deepEqual([planView({ pkg: changed, versionId: 'v' }).approved, planView({ pkg: changed, versionId: 'v' }).outdated], [false, true]);
  assert.deepEqual([planView({ pkg: board(base()), versionId: 'v' }).approved, planView({ pkg: board(base()), versionId: 'v' }).outdated], [false, false]);
});

test('planView: a scene under 1.5 seconds is flagged, with the reading flags of the plan notes', () => {
  const pkg = aiVoice(board(base()));
  const voice = { measured: true, scenes: pkg.scenes.map((s, i) => ({ id: s.id, start: i * 4, end: i * 4 + (i === 2 ? 1.2 : 4) })) };
  const v = planView({ pkg, versionId: 'v', voice });
  assert.equal(SHORT_SCENE_SECONDS, 1.5);
  assert.deepEqual(v.scenes[2].flags.map((f) => f.id), ['scene.too-short']);
  assert.deepEqual(v.scenes[1].flags.map((f) => f.id), ['visual.proof-late'], 'no real screen early in a video with no face');
  const cards = [1, 2, 3].reduce((p, i) => withScene(p, i, { broll: { kind: 'motion', motion: { type: 'big', value: String(i), label: 'x' } } }), pkg);
  const repeated = planView({ pkg: cards, versionId: 'v', voice: measured(cards) });
  assert.ok(repeated.scenes[1].flags.some((f) => f.id === 'visual.repeated-cards'), 'three cards in a row');
  assert.ok(repeated.scenes.every((s) => s.flags.every((f) => typeof f.message === 'string' && f.message)));
  const silent = withScene(pkg, 4, { narration: '' });
  assert.deepEqual(planView({ pkg: silent, versionId: 'v', voice: { measured: false, scenes: [] } }).scenes[4].flags.map((f) => f.id), [], 'a scene with no words is not "too short"');
});

test('planView: the check of scene 1 is the hook checks plus the opening notes', () => {
  const pkg = aiVoice(board(base()));
  const v = planView({ pkg, versionId: 'v' });
  assert.equal(v.opening.sceneId, 'hook');
  assert.deepEqual(v.opening.checks.map((c) => c.id).sort(), ['hook.early_value', 'hook.formula', 'hook.length', 'hook.opener_style']);
  assert.ok(v.opening.checks.every((c) => ['pass', 'warn'].includes(c.status)));
  assert.deepEqual(v.opening.notes, []);
  const ai = planView({ pkg: withScene(pkg, 0, { broll: { kind: 'ai', assetId: 'ast_1' } }), versionId: 'v' });
  assert.deepEqual(ai.opening.notes.map((n) => n.id), ['opening.ai-clip']);
  const card = planView({ pkg: withScene(pkg, 0, { broll: { kind: 'motion', motion: { type: 'big', value: '9', label: 'x' } } }), versionId: 'v' });
  assert.deepEqual(card.opening.notes.map((n) => n.id), ['opening.no-face-card']);
});

test('planView: what approving starts', () => {
  const pkg = aiVoice(board(base()));
  assert.deepEqual(planView({ pkg, versionId: 'v' }).afterApprove, { renders: true, aiClips: null, waitsFor: null });
  assert.deepEqual(planView({ pkg, versionId: 'v', waitsFor: 'your voice recording' }).afterApprove, { renders: false, aiClips: null, waitsFor: 'your voice recording' });
  const clips = { engine: 'ltx', label: 'LTX-2.5', count: 3, minutes: 45, left: 1200 };
  assert.deepEqual(planView({ pkg: aiVoice(board(base()), 'ltx'), versionId: 'v', step: 'clips', clips }).afterApprove, { renders: false, aiClips: { engine: 'ltx', label: 'LTX-2.5', count: 3, leavesPc: true, minutes: 45, left: 1200 }, waitsFor: null });
  assert.deepEqual(planView({ pkg: aiVoice(board(base()), 'ltx'), versionId: 'v', step: 'wait', waits: 'visuals', clips: { ...clips, count: 0, minutes: 0, left: null, stuck: true } }).afterApprove, { renders: false, aiClips: { engine: 'ltx', label: 'LTX-2.5', count: 0, leavesPc: true, minutes: 0, left: null }, waitsFor: 'visuals' });
});
