// poseplan.test.mjs - P1.7: the pose planner is deterministic, swaps every 1.5-2.0 s, never repeats a pose, uses >= 10 poses on a long reel, never a pose that
// covers the mouth, only poses with a bbox that fit, count_N only on a beat that says N, picks intent poses on intent words, and the planned spec still passes
// the R3 lint POSE rules. The input spec is never changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { planPoses, applyPlan, planStats, intentOf, allowedPoses, toBeats, INTENTS } from '../../src/reels/engine/lib/poseplan.mjs';
import { lintSpec, poseTable, rigPoses } from '../../src/reels/engine/lib/lint.mjs';
import { POSE_BBOX } from '../../src/reels/engine/page/presenter-plan.js';
import { RIG_POSES } from '../../src/reels/engine/lib/sanitize-v13.mjs';
import { PROP_KINDS } from '../../src/reels/engine/bar-v2.mjs';
import { loadFixture } from './helpers.mjs';
import { run, tool, DEMO } from './helpers/v13.mjs';

const TABLE = { ...POSE_BBOX };                                   // the 15 measured poses: enough for a deterministic test on any machine
/** a 60 s talk: a word every 0.35 s, intent words sprinkled in, beats of 3 s */
function talk() {
  const vocab = ['matlab', 'yeh', 'dekho', 'aap', 'sawaal', 'wow', 'galat', 'done', 'ruko', 'hello', 'kya', 'sab', 'bijli', 'ka', 'hai', 'ek', 'naya'];
  const words = Array.from({ length: 170 }, (_, i) => ({ t: +(0.2 + i * 0.35).toFixed(3), w: vocab[(i * 7) % vocab.length] }));
  const beats = Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, a: i * 3, b: (i + 1) * 3, theme: 'paper', pose: 'rest' }));
  return { words, beats, dur: 60, rigPoses: [...RIG_POSES], table: TABLE };
}

test('deterministic: the same input gives the same plan', () => {
  assert.deepEqual(planPoses(talk()), planPoses(talk()));
});

test('rules: swaps 1.5-2.0 s apart, no repeat in a row, >= 10 distinct, no silent pose, only poses with a bbox, count_N only where N is said', () => {
  const inp = talk(), p = planPoses(inp);
  const gaps = p.schedule.slice(1).map((s, i) => s[0] - p.schedule[i][0]);
  assert.ok(gaps.every((g) => g >= 1.5 - 1e-6 && g <= 2.0 + 1e-6), `gaps ${Math.min(...gaps)}-${Math.max(...gaps)}`);
  assert.ok(p.schedule.slice(1).every((s, i) => s[1] !== p.schedule[i][1]), 'no repeat in a row');
  const used = new Set(p.schedule.map((s) => s[1]));
  assert.ok(used.size >= 10, `${used.size} distinct`);
  for (const pose of used) { assert.ok(TABLE[pose], `${pose} has a bbox`); assert.ok(!['facepalm', 'finger_lips'].includes(pose), pose); }
  // "ek" is said in this talk but the digit 1 never is: no count_1
  assert.ok(!used.has('count_1'));
  const raw = applyPlan({ beats: inp.beats }, p), st = planStats(raw);
  assert.equal(st.repeats, 0); assert.ok(st.minGap >= 1.5 - 1e-6 && st.maxGap <= 2.0 + 0.05 + 1e-6, JSON.stringify(st));
});

test('intent words win their pose when the spacing allows (think on "sawaal", shock on "wow", point on "dekho")', () => {
  const p = planPoses(talk());
  const why = p.schedule.map((s) => s[2]);
  assert.ok(why.some((w) => w.startsWith('think:')) && why.some((w) => w.startsWith('shock:') || w.startsWith('oops:')) && why.some((w) => w.startsWith('point:')), why.join(' '));
  for (const s of p.schedule.filter((x) => x[2].includes(':'))) { const it = s[2].split(':')[0]; assert.ok(INTENTS[it].poses.includes(s[1]), s.join(' ')); }
  assert.equal(intentOf('Sawaal?'), 'think'); assert.equal(intentOf('bijli'), null);
});

test('count_N is used on a beat that says the digit N', () => {
  const inp = talk(); inp.words[30] = { t: inp.words[30].t, w: '2' };
  const p = planPoses(inp);
  assert.ok(p.schedule.some((s) => s[1] === 'count_2' && s[2].startsWith('count2')), 'count_2 on the spoken 2');
});

test('allowedPoses drops silent poses and poses without a bbox; toBeats keeps poseEvents strictly inside each beat', () => {
  const a = allowedPoses([...RIG_POSES], TABLE);
  assert.ok(!a.includes('facepalm') && !a.includes('laptop') && a.includes('wave'));
  const beats = [{ id: 'x', a: 0, b: 3 }, { id: 'y', a: 3, b: 6 }];
  assert.deepEqual(toBeats([[0, 'wave', ''], [1.6, 'rest', ''], [3.02, 'stop', ''], [5.97, 'thumbs_up', '']], beats),
    [{ id: 'x', pose: 'wave', poseEvents: [[1.6, 'rest']] }, { id: 'y', pose: 'stop', poseEvents: [] }]);
  assert.throws(() => planPoses({ ...talk(), table: { rest: TABLE.rest, wave: TABLE.wave } }), /usable poses/);
});

test('props: only with --props, and only names of the closed prop list', () => {
  const p = planPoses(talk());
  assert.ok(p.props.length > 0 && p.props.every(([t, k]) => Number.isFinite(t) && PROP_KINDS.includes(k)));
  assert.equal(applyPlan({ beats: [] }, p).presenter, undefined);
  assert.deepEqual(applyPlan({ beats: [] }, p, { props: true }).presenter.propEvents, p.props);
});

test('the demo fixture planned by the CLI still passes the R3 lint POSE rules; the input file is not changed; --out writes a new spec', async () => {
  const before = fs.readFileSync(DEMO, 'utf8');
  const r = await run(tool('pose-plan.mjs'), [DEMO]);
  assert.match(r.out, /pose-plan: \d+ distinct poses/);
  assert.match(r.out, /R3 lint: \d+ error\(s\) \(\d+ pose\)/);           // a 12 s demo has room for ~7 swaps: the reel-wide ">= 8 distinct" rule may fire; per-pose rules are checked below
  assert.equal(fs.readFileSync(DEMO, 'utf8'), before);
  const S = loadFixture(), p = planPoses({ words: S.timeline.caps.flatMap((u) => u.words), beats: S.raw.beats, dur: 12, rigPoses: rigPoses(), table: poseTable() });
  const lint = lintSpec({ ...S, raw: applyPlan(S.raw, p) }, { scanScenes: false });
  assert.ok(!lint.errors.some((e) => e.code === 'POSE' && !/distinct poses/.test(e.msg)), JSON.stringify(lint.errors));
});
